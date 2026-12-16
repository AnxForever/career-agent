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

import type { Resume } from '@yamlresume/core'

import type { ExtractedArtifact, FollowUpQuestion } from '@/contracts'
import type { MaterialConflict, MaterialConflictValue } from '@/input/conflicts'
import {
  materialConflictId,
  materialConflictQuestions,
} from '@/input/conflicts'
import { canonicalEntryScope } from '@/input/question-ids'
import { asRecord } from '@/resume-sections'

/** A fact that one uploaded file states more than once with different values. */
export interface IntraFileConflictReport {
  artifactId: string
  field: string
  values: string[]
}

const MAX_OPTION_VALUE_LENGTH = 500
const MAX_FIELD_LENGTH = 500
const MAX_REASON_LENGTH = 2_000
const FIELD_PATTERN = /^content\.[A-Za-z0-9_.]+$/

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/gu, ' ').toLocaleLowerCase()
}

function readField(root: unknown, field: string): unknown {
  let current = root
  for (const segment of field.split('.')) {
    if (Array.isArray(current)) {
      if (!/^(0|[1-9]\d*)$/.test(segment)) return undefined
      current = current[Number(segment)]
      continue
    }
    const record = asRecord(current)
    if (!record || !Object.hasOwn(record, segment)) return undefined
    current = record[segment]
  }
  return current
}

/**
 * Identity of the entry an indexed path addresses, when the section has one.
 *
 * It uses the same scope as `question-ids` — identity keys first, then the
 * entry's other facts — so a conflict about the entry's own identity key keeps
 * a usable id. The scope joins the conflict signature, so two different entries
 * that happen to hold the same set of values do not share a question id.
 */
function entryIdentity(resume: Resume, field: string): string | undefined {
  const segments = field.split('.')
  if (segments[0] !== 'content' || segments.length <= 3) return undefined
  const section = segments[1]
  const indexSegment = segments[2]
  if (section === undefined || indexSegment === undefined) return undefined
  if (!/^(0|[1-9]\d*)$/.test(indexSegment)) return undefined
  return canonicalEntryScope(resume, section, indexSegment, segments[3])
}

/**
 * Turn model-reported intra-file contradictions into blocking questions.
 *
 * A per-file extraction returns the model's reconciled view of that file, so
 * two different phone numbers inside one PDF would already have collapsed to
 * one. The normalization response therefore also reports facts a single file
 * states more than once; this function asks about them with the same
 * interaction shape as a cross-material conflict.
 *
 * Only a fact that exists in the normalized profile is asked about: an
 * interaction answer updates an existing field and cannot create one. Reports
 * that cannot be verified that way are counted and surfaced as a warning
 * instead of being silently dropped.
 */
export function intraFileConflictQuestions(
  normalized: Resume,
  artifacts: ExtractedArtifact[],
  reports: IntraFileConflictReport[]
): { questions: FollowUpQuestion[]; warnings: string[] } {
  if (reports.length === 0) return { questions: [], warnings: [] }

  const byId = new Map(artifacts.map((artifact) => [artifact.id, artifact]))
  const byFilename = new Map(
    artifacts.map((artifact) => [artifact.filename, artifact])
  )
  const grouped = new Map<string, Map<string, MaterialConflictValue>>()
  const sources = new Map<string, Set<string>>()
  let ignored = 0

  for (const report of reports) {
    const artifact =
      byId.get(report.artifactId) ?? byFilename.get(report.artifactId)
    const field = report.field.trim()
    if (
      !artifact ||
      field.length === 0 ||
      field.length > MAX_FIELD_LENGTH ||
      !FIELD_PATTERN.test(field)
    ) {
      ignored += 1
      continue
    }
    const current = readField(normalized, field)
    if (typeof current !== 'string' || current.trim().length === 0) {
      ignored += 1
      continue
    }
    const reported = report.values
      .map((value) => value.trim())
      .filter((value) => value.length > 0)
    // A contradiction exists when the file really states two different things;
    // a value too long to offer as an option is dropped from the options but
    // does not erase the contradiction.
    if (new Set(reported.map(normalizeText)).size < 2) {
      ignored += 1
      continue
    }
    const values = reported.filter(
      (value) => value.length <= MAX_OPTION_VALUE_LENGTH
    )

    const valuesByKey =
      grouped.get(field) ?? new Map<string, MaterialConflictValue>()
    for (const value of values) {
      const key = normalizeText(value)
      if (valuesByKey.has(key)) continue
      valuesByKey.set(key, {
        value,
        sourceId: artifact.id,
        sourceLabel: artifact.filename,
      })
    }
    grouped.set(field, valuesByKey)
    const fieldSources = sources.get(field) ?? new Set<string>()
    fieldSources.add(artifact.filename)
    sources.set(field, fieldSources)
  }

  const questions: FollowUpQuestion[] = []
  for (const [field, valuesByKey] of grouped) {
    const current = readField(normalized, field)
    if (typeof current !== 'string') {
      ignored += 1
      continue
    }
    // The saved value stays an option so the user can keep it; it is not a
    // claim made by the file.
    if (
      !valuesByKey.has(normalizeText(current)) &&
      current.length <= MAX_OPTION_VALUE_LENGTH
    ) {
      valuesByKey.set(normalizeText(current), {
        value: current,
        sourceId: 'normalized',
        sourceLabel: 'normalized profile',
      })
    }
    if (valuesByKey.size < 2) {
      ignored += 1
      continue
    }

    const identity = entryIdentity(normalized, field)
    const conflict: MaterialConflict = {
      id: materialConflictId(field, identity),
      field,
      section: field.split('.')[1] ?? 'basics',
      ...(identity ? { identity } : {}),
      values: [...valuesByKey.values()],
      defaultValue: current,
    }
    const [question] = materialConflictQuestions([conflict])
    if (!question) {
      ignored += 1
      continue
    }
    const labels = [...(sources.get(field) ?? [])].join(', ')
    questions.push({
      ...question,
      reason: truncate(
        `An uploaded file states this fact more than once with different values (files: ${labels}); the saved value is kept unless you choose another.`,
        MAX_REASON_LENGTH
      ),
    })
  }

  return {
    questions,
    warnings:
      ignored === 0
        ? []
        : [
            `Some contradictions reported inside a single uploaded file could not be verified against the normalized profile and were not asked about (${ignored}).`,
          ],
  }
}

function truncate(value: string, length: number): string {
  return value.length <= length ? value : `${value.slice(0, length - 1)}…`
}
