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

import type { Resume } from '@yamlresume/core'

import type { FollowUpQuestion } from '@/contracts'
import { asRecord, asRecords } from '@/resume-sections'
import {
  CandidateValidationError,
  parseCandidateResume,
} from '@/validation/resume'

/**
 * One candidate material that can be read without a model call: the saved
 * canonical profile and any uploaded YAML/JSON resume.
 */
export interface CandidateMaterial {
  id: string
  label: string
  resume: Resume
}

export interface MaterialConflictValue {
  value: string
  sourceId: string
  sourceLabel: string
}

export interface MaterialConflict {
  id: string
  field: string
  section: string
  /**
   * Scope that names the entry inside its section: its normalized pairing key,
   * or (when the conflict is about that key itself) another identity key or a
   * content fingerprint. It is part of the question id so a decision cannot be
   * applied to a different entry that happens to hold the same conflicting
   * values after entries shift, and it lets the id drop the list index.
   */
  identity?: string
  values: MaterialConflictValue[]
  defaultValue: string
}

export interface MaterialMergeResult {
  resume: Resume
  conflicts: MaterialConflict[]
  warnings: string[]
  sourceIds: string[]
}

/**
 * Sections compared field by field instead of entry by entry.
 */
const SCALAR_SECTIONS = ['basics', 'location'] as const

const SECTION_ORDER = [
  'basics',
  'location',
  'education',
  'work',
  'projects',
  'volunteer',
  'skills',
  'languages',
  'profiles',
  'certificates',
  'awards',
  'publications',
  'references',
  'interests',
] as const

/**
 * The key used to recognise the same entry across materials.
 *
 * It is deliberately narrower than `RESUME_SECTION_IDENTITIES`: a changed job
 * title is a conflict a human should settle, not a second employer. A key that
 * appears twice in one material is never used for pairing, because guessing
 * which of two stints at the same company matches would attach one entry's
 * dates to the other one's role.
 */
const SECTION_PAIRING_KEYS: Record<string, string> = {
  awards: 'title',
  certificates: 'name',
  education: 'institution',
  interests: 'name',
  languages: 'language',
  profiles: 'network',
  projects: 'name',
  publications: 'name',
  references: 'name',
  skills: 'name',
  volunteer: 'organization',
  work: 'name',
}

/** Fields whose wording is allowed to differ between materials. */
const NARRATIVE_FIELDS = new Set(['summary', 'description'])

/** Fields where `null` means an open end rather than a missing value. */
const DATE_FIELDS = new Set(['startDate', 'endDate', 'date', 'releaseDate'])

/**
 * Interaction choice values are capped at 500 characters by
 * `InteractionChoiceOptionSchema`. Conflicting facts come from resumes that
 * passed `ResumeSchema`, whose string fields are shorter, so the cap only
 * matters for a conflict built outside a schema-validated merge; it is
 * enforced where the options are built (see `materialConflictQuestions`).
 */
const MAX_OPTION_VALUE_LENGTH = 500
const MAX_OPTION_DESCRIPTION_LENGTH = 500
const MAX_OPTION_LABEL_LENGTH = 200
const MAX_OPTIONS = 5

interface MaterialEntry {
  materialIndex: number
  entry: Record<string, unknown>
}

interface EntryGroup {
  entries: MaterialEntry[]
}

interface FieldValue {
  value: string
  materialIndex: number
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/gu, ' ').toLocaleLowerCase()
}

function normalizeKey(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const normalized = normalizeText(value)
  return normalized.length > 0 ? normalized : undefined
}

function hasValue(value: unknown): boolean {
  if (typeof value === 'string') return value.trim().length > 0
  if (Array.isArray(value)) return value.length > 0
  return typeof value === 'number' || typeof value === 'boolean'
}

function sectionRecords(
  resume: Resume,
  section: string
): Record<string, unknown> | undefined {
  return asRecord(asRecord(resume.content)?.[section])
}

function sectionEntries(
  resume: Resume,
  section: string
): Record<string, unknown>[] {
  return asRecords(asRecord(resume.content)?.[section])
}

function conflictValues(
  values: FieldValue[],
  materials: CandidateMaterial[]
): MaterialConflictValue[] {
  const seen = new Map<string, MaterialConflictValue>()
  for (const { value, materialIndex } of values) {
    const normalized = normalizeText(value)
    if (seen.has(normalized)) continue
    const material = materials[materialIndex]
    seen.set(normalized, {
      value,
      sourceId: material?.id ?? `material-${materialIndex + 1}`,
      sourceLabel: material?.label ?? `Material ${materialIndex + 1}`,
    })
  }
  return [...seen.values()]
}

function unionStrings(values: unknown[]): string[] {
  const union: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    if (!Array.isArray(value)) continue
    for (const item of value) {
      if (typeof item !== 'string') continue
      const normalized = normalizeText(item)
      if (!normalized || seen.has(normalized)) continue
      seen.add(normalized)
      union.push(item)
    }
  }
  return union
}

/**
 * Merge `basics`/`location` field by field.
 *
 * The first material that supplies a value wins; a second, different value is
 * recorded as a conflict instead of overwriting anything.
 */
function mergeScalarSection(
  section: string,
  materials: CandidateMaterial[],
  content: Record<string, unknown>,
  conflicts: MaterialConflict[]
): void {
  const records = materials.map((material) =>
    sectionRecords(material.resume, section)
  )
  if (!records.some((record) => record !== undefined)) return

  const merged: Record<string, unknown> = { ...(records[0] ?? {}) }
  delete merged.computed
  const fields = new Set<string>()
  for (const record of records) {
    if (!record) continue
    for (const field of Object.keys(record)) fields.add(field)
  }

  for (const field of [...fields].sort()) {
    if (field === 'computed') continue
    // `null` is the schema's representation of "not provided" for optional
    // basic/location fields, so it is filled from another material like an
    // absent value rather than treated as a conflicting claim.
    const values: FieldValue[] = []
    records.forEach((record, materialIndex) => {
      const value = record?.[field]
      if (typeof value === 'string' && hasValue(value)) {
        values.push({ value, materialIndex })
      }
    })
    if (values.length === 0) continue

    const [first] = values
    if (!first) continue
    merged[field] = first.value

    const distinct = conflictValues(values, materials)
    if (distinct.length < 2 || NARRATIVE_FIELDS.has(field)) continue
    conflicts.push(
      conflictFor(`content.${section}.${field}`, section, distinct, first.value)
    )
  }

  content[section] = merged
}

/**
 * Group entries that represent the same fact across materials.
 *
 * An entry whose pairing key is missing, or whose key repeats inside one
 * material, becomes its own group so no entry is dropped and no pairing is
 * guessed.
 */
function groupEntries(
  section: string,
  materials: CandidateMaterial[],
  warnings: string[]
): EntryGroup[] {
  const pairingKey = SECTION_PAIRING_KEYS[section]
  const perMaterial = materials.map((material) =>
    sectionEntries(material.resume, section)
  )
  if (perMaterial.every((entries) => entries.length === 0)) return []

  const ambiguous = new Set<string>()
  for (const entries of perMaterial) {
    const counts = new Map<string, number>()
    for (const entry of entries) {
      const key = pairingKey ? normalizeKey(entry[pairingKey]) : undefined
      if (!key) continue
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    for (const [key, count] of counts) {
      if (count > 1) ambiguous.add(key)
    }
  }

  const groups: EntryGroup[] = []
  const byKey = new Map<string, EntryGroup>()
  perMaterial.forEach((entries, materialIndex) => {
    for (const entry of entries) {
      const key = pairingKey ? normalizeKey(entry[pairingKey]) : undefined
      if (key && !ambiguous.has(key)) {
        const existing = byKey.get(key)
        if (existing) {
          existing.entries.push({ materialIndex, entry })
          continue
        }
        const group: EntryGroup = { entries: [{ materialIndex, entry }] }
        groups.push(group)
        byKey.set(key, group)
        continue
      }
      groups.push({ entries: [{ materialIndex, entry }] })
    }
  })

  if (ambiguous.size > 0) {
    warnings.push(
      `Some ${section} entries could not be matched across materials because one identifier appears more than once in the same material; those entries were kept separately.`
    )
  }
  return groups
}

/**
 * Prefix of every interaction id produced by the deterministic material merge.
 * The run service uses it to record a user decision that survives re-ingestion.
 */
export const MATERIAL_CONFLICT_ID_PREFIX = 'conflict:'

/**
 * Prefix for a conflict about one entry of an array section whose id is
 * derived from the entry's identity instead of its list position.
 *
 * The interaction id pattern allows only `[A-Za-z0-9._:-]`, so the identity is
 * not embedded: it enters the signature (`materialConflictQuestionId`), and the
 * path part just drops the index. That keeps the id stable when entries are
 * re-read in another order.
 */
export const ENTRY_SCOPED_CONFLICT_ID_PREFIX = 'conflict:e:'

const INDEXED_SEGMENT = /^(0|[1-9]\d*)$/

/**
 * Build the id of a conflict.
 *
 * A conflict about an indexed entry carries the entry's identity, so the list
 * index is dropped: two ingests of the same material set may order entries
 * differently, and the same conflict must keep the same id. Without an identity
 * the index is the only thing that distinguishes two same-valued conflicts, so
 * it is kept and the id is never reused across a reordering.
 */
export function materialConflictId(field: string, identity?: string): string {
  const segments = field.split('.')
  if (
    identity !== undefined &&
    segments.length >= 4 &&
    segments[0] === 'content' &&
    INDEXED_SEGMENT.test(segments[2] ?? '')
  ) {
    return `${ENTRY_SCOPED_CONFLICT_ID_PREFIX}${[
      'content',
      segments[1],
      ...segments.slice(3),
    ].join('.')}`
  }
  return `${MATERIAL_CONFLICT_ID_PREFIX}${field}`
}

function conflictFor(
  field: string,
  section: string,
  values: MaterialConflictValue[],
  defaultValue: string,
  identity?: string
): MaterialConflict {
  return {
    id: materialConflictId(field, identity),
    field,
    section,
    ...(identity ? { identity } : {}),
    values,
    defaultValue,
  }
}

/**
 * Stable question id for a conflict.
 *
 * The digest covers the normalized conflicting values, so a later material
 * that introduces a new value produces a different id. A stored decision that
 * no longer matches is therefore not applied blindly; the conflict is asked
 * again.
 */
export function materialConflictQuestionId(conflict: MaterialConflict): string {
  const signature = createHash('sha256')
    .update(
      JSON.stringify({
        identity: conflict.identity ?? null,
        values: conflict.values
          .map((value) => normalizeText(value.value))
          .sort(),
      })
    )
    .digest('hex')
    .slice(0, 12)
  return `${conflict.id}:${signature}`
}

/**
 * Merge one group of entries into the entry supplied by the highest-priority
 * material, filling gaps and recording disagreements.
 */
function mergeGroup(
  group: EntryGroup,
  section: string,
  outputIndex: number,
  materials: CandidateMaterial[],
  conflicts: MaterialConflict[],
  warnings: string[]
): Record<string, unknown> {
  const [base] = group.entries
  if (!base) return {}
  const merged: Record<string, unknown> = structuredClone(base.entry)
  delete merged.computed

  const pairingKey = SECTION_PAIRING_KEYS[section]
  const identity = pairingKey ? normalizeKey(base.entry[pairingKey]) : undefined

  const fields = new Set<string>()
  for (const { entry } of group.entries) {
    for (const field of Object.keys(entry)) fields.add(field)
  }

  for (const field of [...fields].sort()) {
    if (field === 'computed') continue
    const supplied = group.entries
      .map(({ entry, materialIndex }) => ({
        value: entry[field],
        materialIndex,
      }))
      .filter(({ value }) => value !== undefined)

    if (supplied.length === 0) continue
    const fieldPath = `content.${section}.${outputIndex}.${field}`

    // Arrays are additive: a keyword only one material mentions is still true.
    const arrayValues = supplied
      .map(({ value }) => value)
      .filter((value) => Array.isArray(value))
    if (arrayValues.length > 0) {
      merged[field] = unionStrings(arrayValues)
      continue
    }

    // An open end date is a fact ("Present"), not a missing value. It has no
    // string answer, so a dated value must not replace it without saying so.
    if (
      DATE_FIELDS.has(field) &&
      supplied.some(({ value }) => value === null)
    ) {
      const current = merged[field]
      const dated = supplied.some(
        ({ value }) => typeof value === 'string' && hasValue(value)
      )
      if ((current === null || current === undefined) && dated) {
        warnings.push(
          `The value for ${fieldPath} is open-ended in one material and dated in another; the open-ended saved value was kept.`
        )
        continue
      }
      if (typeof current === 'string' && dated) {
        warnings.push(
          `The value for ${fieldPath} is dated in one material and open-ended in another; the saved value was kept.`
        )
      }
    }

    const values: FieldValue[] = []
    for (const { value, materialIndex } of supplied) {
      if (typeof value !== 'string' || !hasValue(value)) continue
      values.push({ value, materialIndex })
    }
    const [first] = values
    if (!first) continue
    merged[field] = first.value

    const distinct = conflictValues(values, materials)
    if (distinct.length < 2 || NARRATIVE_FIELDS.has(field)) continue

    if (
      distinct.some((value) => value.value.length > MAX_OPTION_VALUE_LENGTH)
    ) {
      // An answer must be one of the suggested values verbatim and an option
      // value is capped at 500 characters. Materials that came through
      // `ResumeSchema` never reach this branch; it guards a direct caller that
      // passes an unvalidated `Resume`. The saved value is kept and the
      // question builder drops the unrepresentable values.
      warnings.push(
        `The value for ${fieldPath} differs across materials but is too long to confirm as a choice; the saved resume value was kept.`
      )
    }
    conflicts.push(
      conflictFor(fieldPath, section, distinct, first.value, identity)
    )
  }

  return merged
}

/**
 * Merge every parseable candidate material deterministically.
 *
 * Precedence is array order: the canonical resume first, then uploads in the
 * order they were provided. Nothing is discarded and nothing is overwritten
 * without a recorded conflict; callers turn conflicts into confirmation
 * questions.
 */
export function mergeCandidateMaterials(
  materials: CandidateMaterial[]
): MaterialMergeResult {
  const [base] = materials
  if (!base) {
    throw new CandidateValidationError(
      'At least one candidate material is required to merge',
      'candidate_normalization'
    )
  }

  const warnings: string[] = []
  const conflicts: MaterialConflict[] = []
  const content = structuredClone(asRecord(base.resume.content) ?? {})

  for (const section of SECTION_ORDER) {
    if ((SCALAR_SECTIONS as readonly string[]).includes(section)) {
      mergeScalarSection(section, materials, content, conflicts)
      continue
    }

    const groups = groupEntries(section, materials, warnings)
    if (groups.length === 0) continue
    content[section] = groups.map((group, index) =>
      mergeGroup(group, section, index, materials, conflicts, warnings)
    )
  }

  let resume: Resume
  try {
    resume = parseCandidateResume({
      resume: { ...base.resume, content },
    })
  } catch (error) {
    if (error instanceof CandidateValidationError) {
      throw new CandidateValidationError(
        error.message,
        'candidate_normalization'
      )
    }
    throw error
  }

  return {
    resume,
    conflicts,
    warnings,
    sourceIds: materials.map((material) => material.id),
  }
}

function describeField(field: string): string {
  return field
    .split('.')
    .slice(1)
    .map((segment) =>
      /^(0|[1-9]\d*)$/.test(segment) ? `entry ${Number(segment) + 1}` : segment
    )
    .join(' ')
}

function truncate(value: string, maxLength: number): string {
  const normalized = value.trim().replace(/\s+/gu, ' ')
  return normalized.length > maxLength
    ? `${normalized.slice(0, maxLength - 1)}…`
    : normalized
}

/**
 * Turn conflicts into blocking choices.
 *
 * Every option is a value that can be written back verbatim; the saved value
 * is listed first and marked recommended, and custom input stays available so
 * the user can supply a value no material contains.
 */
export function materialConflictQuestions(
  conflicts: MaterialConflict[]
): FollowUpQuestion[] {
  const questions: FollowUpQuestion[] = []
  for (const conflict of conflicts) {
    // A single value is not a choice; `single_choice` requires at least two.
    // Values above the option cap cannot be offered verbatim, so they are not
    // listed at all rather than truncated into a value the user never wrote.
    // Under the current `ResumeSchema` every conflict value is shorter, so this
    // filter only applies to conflicts built by a direct caller.
    const values = conflict.values.filter(
      (value) => value.value.length <= MAX_OPTION_VALUE_LENGTH
    )
    if (values.length < 2) continue
    const shown = values.slice(0, MAX_OPTIONS)
    const labels = values.map((value) => value.sourceLabel).join(', ')
    const overflow =
      values.length > MAX_OPTIONS
        ? ` ${values.length} different values were found; only the first ${MAX_OPTIONS} are listed, so enter the correct one if it is missing.`
        : ''
    questions.push({
      id: materialConflictQuestionId(conflict),
      field: conflict.field,
      question: `Which value is correct for ${describeField(conflict.field)}?`,
      reason: truncate(
        `The uploaded materials disagree (sources: ${labels}). The saved value is used unless you choose another; nothing was overwritten silently.${overflow}`,
        2_000
      ),
      severity: 'blocking',
      control: {
        type: 'single_choice',
        options: shown.map((value, index) => ({
          value: value.value,
          label: truncate(
            `${value.value} — ${value.sourceLabel}`,
            MAX_OPTION_LABEL_LENGTH
          ),
          description: truncate(
            `From ${value.sourceLabel}`,
            MAX_OPTION_DESCRIPTION_LENGTH
          ),
          ...(index === 0 ? { recommended: true } : {}),
        })),
        allowCustom: true,
      },
    })
  }
  return questions
}
