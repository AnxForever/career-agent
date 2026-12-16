/**
 * MIT License
 *
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to
 * deal in the Software without restriction, including without limitation the
 * rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
 * sell copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
 * FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
 * IN THE SOFTWARE.
 */

import { createHash } from 'node:crypto'

import type { FollowUpQuestion } from '@/contracts'
import {
  ENTRY_SCOPED_CONFLICT_ID_PREFIX,
  MATERIAL_CONFLICT_ID_PREFIX,
} from '@/input/conflicts'
import {
  asRecord,
  asRecords,
  getResumeEntryIdentity,
  RESUME_SECTION_IDENTITIES,
} from '@/resume-sections'

/**
 * Id prefix for a model-normalization question that was given a stable id by
 * this module. The model never supplies it: the id is derived from the
 * question the model produced, so a model cannot name an id of its choosing.
 */
export const MODEL_QUESTION_ID_PREFIX = 'question:'

/**
 * Id prefix for a model question about one entry of an array section, where
 * the id is derived from the entry's identity rather than its list position.
 */
export const ENTRY_SCOPED_QUESTION_ID_PREFIX = 'question:e:'

/** Ids that are records of a question, not a list position. */
export function isStableQuestionId(id: string): boolean {
  return (
    id.startsWith(MATERIAL_CONFLICT_ID_PREFIX) ||
    id.startsWith(MODEL_QUESTION_ID_PREFIX)
  )
}

/** Ids that survive a reordering of the section's entries. */
export function isEntryScopedQuestionId(id: string): boolean {
  return id.startsWith(ENTRY_SCOPED_QUESTION_ID_PREFIX)
}

/**
 * Any answer id scoped by an entry's identity rather than a list position:
 * `question:e:` and `conflict:e:`. Such a decision may be applied to the
 * entry's current index as long as the trailing field is unchanged.
 */
export function isEntryScopedAnswerId(id: string): boolean {
  return (
    isEntryScopedQuestionId(id) ||
    id.startsWith(ENTRY_SCOPED_CONFLICT_ID_PREFIX)
  )
}

const INDEXED_SEGMENT = /^(0|[1-9]\d*)$/

/**
 * Rewrite an indexed `content.*` path so it names the entry by identity
 * instead of by list position, e.g. `content.work.0.position` becomes
 * `content.work[acme].position`.
 *
 * The scope is chosen from the section's identity keys, preferring a key the
 * question is not itself about: answering `position` must not rewrite the
 * company name that scopes the id. Candidate scopes are tried in order — the
 * first identity key alone, then the full key set, then the remaining single
 * keys — and the first one that names exactly one entry wins. A duplicate name
 * therefore falls back to `name · position` instead of losing the scope, and a
 * question about the company name can still be scoped by the position. When
 * the only identity key is the field being answered, the entry's remaining
 * facts form a content fingerprint instead, so the id can still survive the
 * answer as long as those facts stay the same.
 *
 * Returns the field unchanged for a non-indexed path. Returns `undefined` when
 * an indexed path cannot be scoped safely (unknown section, missing entry, no
 * identity value, every candidate scope shared by two entries, or an answered
 * identity key with no other fact to fingerprint): such a question keeps a
 * field-based id and takes no part in decision reuse.
 */
export function canonicalQuestionField(
  resume: unknown,
  field: string
): string | undefined {
  const segments = field.split('.')
  if (segments[0] !== 'content' || segments.length <= 3) return field
  const section = segments[1]
  const indexSegment = segments[2]
  if (section === undefined || indexSegment === undefined) return undefined
  if (!INDEXED_SEGMENT.test(indexSegment)) return field

  const scope = canonicalEntryScope(resume, section, indexSegment, segments[3])
  if (scope === undefined) return undefined
  return ['content', `${section}[${scope}]`, ...segments.slice(3)].join('.')
}

/**
 * The scope that names one entry of `section`, without the field path.
 *
 * `canonicalQuestionField` uses it to rewrite a question's path; conflict
 * producers use it as the identity in a conflict question id, so a conflict
 * about the entry's own identity key is not invalidated by the answer.
 */
export function canonicalEntryScope(
  resume: unknown,
  section: string,
  indexSegment: string,
  answeredField: string | undefined
): string | undefined {
  const keys = RESUME_SECTION_IDENTITIES[section]?.keys
  if (!keys || keys.length === 0) return undefined

  const entries = asRecords(asRecord(asRecord(resume)?.content)?.[section])
  const entry = entries[Number(indexSegment)]
  if (!entry) return undefined

  for (const keySet of entryScopeCandidates(keys, answeredField)) {
    const identity = getResumeEntryIdentity(entry, keySet)
    if (!identity) continue
    const scope = normalizeIdentity(identity)
    const shared = entries.filter(
      (candidate) =>
        normalizeIdentity(getResumeEntryIdentity(candidate, keySet)) === scope
    )
    if (shared.length > 1) continue
    return scope
  }

  // Last resort: name the entry by its other facts. This keeps a question
  // about the only identity key reusable, because the answered field is not
  // part of the fingerprint. An entry without any other fact stays positional.
  const fields = [
    ...keys,
    ...(RESUME_SECTION_IDENTITIES[section]?.factKeys ?? []),
  ]
  const fingerprint = entryFingerprint(entry, fields, answeredField)
  if (fingerprint !== undefined) {
    const shared = entries.filter(
      (candidate) =>
        entryFingerprint(candidate, fields, answeredField) === fingerprint
    )
    if (shared.length === 1) return fingerprint
  }

  return undefined
}

/**
 * Content fingerprint used only when no identity-key scope is available.
 *
 * It lists the entry's other normalized values, sorted by field name. Naming
 * the entry by what it says rather than by the field being answered means an
 * answer to the only identity key does not change the id by itself. A
 * fingerprint two entries share is ambiguous and is refused like any other
 * candidate scope.
 */
function entryFingerprint(
  entry: Record<string, unknown>,
  fields: string[],
  answeredField: string | undefined
): string | undefined {
  const parts: string[] = []
  for (const field of [...new Set(fields)].sort()) {
    if (field === answeredField) continue
    const value = entry[field]
    if (typeof value !== 'string') continue
    const normalized = normalizeIdentity(value)
    if (!normalized) continue
    parts.push(`${field}=${normalized}`)
  }
  return parts.length > 0 ? `#${parts.join('|')}` : undefined
}

/** Identity-key sets to try, strongest and most stable first. */
function entryScopeCandidates(
  keys: string[],
  answeredField: string | undefined
): string[][] {
  const usable = keys.filter((key) => key !== answeredField)
  const candidates: string[][] = []
  const primary = usable[0]
  if (primary !== undefined) candidates.push([primary])
  if (usable.length > 1) candidates.push(usable)
  for (const key of usable.slice(1)) candidates.push([key])
  return candidates
}

function normalizeIdentity(identity: string | undefined): string {
  return (identity ?? '').trim().replace(/\s+/gu, ' ').toLowerCase()
}

/**
 * Whether a stable-id answer may be re-applied after re-ingestion.
 *
 * A conflict id names the fact and, once an entry has an identity, drops the
 * list index (`conflict:e:`), so it is always safe to reuse. An entry-scoped
 * model question id embeds the entry's identity, so it is safe even when the
 * entry moves to another index. A plain model question is tied to the field
 * path, and the same indexed path on a later ingest may address a different
 * entry, so only non-indexed paths (`content.basics.*`, `content.location.*`)
 * are reused there.
 */
export function isReusableAnswerId(id: string, field: string): boolean {
  if (id.startsWith(MATERIAL_CONFLICT_ID_PREFIX)) return true
  if (isEntryScopedQuestionId(id)) return true
  if (!id.startsWith(MODEL_QUESTION_ID_PREFIX)) return false
  return field.split('.').every((segment) => !INDEXED_SEGMENT.test(segment))
}

/**
 * Derive a stable id for a model-normalization question.
 *
 * The signature covers the field, the control kind, the option values and the
 * normalized prompt text. Re-ingesting the same material usually makes the
 * model ask the same thing again, so the id matches and the user's earlier
 * answer can be reused. A different question for the same field (a new control
 * type, a different option set, reworded prompt) gets a different id and is
 * asked again instead of inheriting an answer it never received.
 *
 * `canonicalField` is the identity-scoped path from `canonicalQuestionField`.
 * Passing it marks the id as entry-scoped: the entry may move to another index
 * without changing the id. The field itself is hashed rather than embedded:
 * model-supplied field paths are free text and may contain characters the
 * interaction id pattern forbids.
 */
export function modelQuestionId(
  question: FollowUpQuestion,
  canonicalField?: string
): string {
  const control = question.control
  const signature = createHash('sha256')
    .update(
      JSON.stringify({
        field: canonicalField ?? question.field,
        question: question.question.trim().replace(/\s+/gu, ' '),
        control: control
          ? {
              type: control.type,
              options:
                'options' in control
                  ? control.options.map((option) => option.value).sort()
                  : undefined,
            }
          : null,
      })
    )
    .digest('hex')
    .slice(0, 12)
  return `${
    canonicalField === undefined
      ? MODEL_QUESTION_ID_PREFIX
      : ENTRY_SCOPED_QUESTION_ID_PREFIX
  }${signature}`
}
