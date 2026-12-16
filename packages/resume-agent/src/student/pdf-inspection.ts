/**
 * MIT License
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

import { z } from 'zod'
import type {
  PdfInspectionKey,
  PdfInspectionMeasurement,
} from '@/rendering/pdf-inspection-measure'
import {
  type StudentResumeDraft,
  StudentResumeTemplateSchema,
} from './contracts'

export const PDF_INSPECTION_VERSION = 'pdf-text-v1' as const
export const PDF_INSPECTION_HEADER_MAX_LENGTH = 4096
const MAX_ACTUAL_PAGES = 1_000_000
const MAX_PAGE_DETAILS = 10
const MAX_IDENTITY_KEYS = 183
const MAX_FIELD_DETAILS = 12
const SHORT_LAST_PAGE_MAX_ROWS = 8
const SHORT_LAST_PAGE_MAX_BAND_COVERAGE = 0.12

export const PdfInspectionCheckIdSchema = z.enum([
  'page_count',
  'extractable_text',
  'short_last_page',
  'key_text',
  'glyphs',
  'provenance',
])
export const PdfInspectionStatusSchema = z.enum([
  'passed',
  'warning',
  'blocking',
  'not_checked',
])
export const PdfInspectionCodeSchema = z.enum([
  'pages_measured',
  'text_extracted',
  'no_extractable_text',
  'short_last_page',
  'no_short_last_page',
  'single_page',
  'geometry_not_supported',
  'key_text_retained',
  'key_text_missing',
  'no_expected_keys',
  'glyph_review_required',
  'provenance_review_required',
  'inspection_partial',
  'inspection_unavailable',
  'inspection_limit',
])

const index = '(?:[0-9]|[12][0-9])'
export const PdfInspectionFieldPathSchema = z
  .string()
  .max(64)
  .regex(
    new RegExp(
      `^(?:basics\\.(?:name|email|phone)|education\\.${index}\\.institution|internships\\.${index}\\.name|projects\\.${index}\\.name|campusActivities\\.${index}\\.organization|awards\\.${index}\\.title|skills\\.${index}\\.name)$`
    )
  )
const pageNumber = z.number().int().min(1).max(MAX_ACTUAL_PAGES)
const fieldDetails = z
  .array(PdfInspectionFieldPathSchema)
  .min(1)
  .max(MAX_FIELD_DETAILS)
const pageDetails = z.array(pageNumber).min(1).max(MAX_PAGE_DETAILS)
const checkFields = {
  status: PdfInspectionStatusSchema,
  pages: pageDetails.optional(),
  fields: fieldDetails.optional(),
  count: z.number().int().min(0).max(MAX_IDENTITY_KEYS).optional(),
}
const fallbackCodes = [
  'inspection_partial',
  'inspection_unavailable',
  'inspection_limit',
] as const
const pageCountCheck = z.strictObject({
  ...checkFields,
  id: z.literal('page_count'),
  code: z.enum(['pages_measured', ...fallbackCodes]),
})
const extractableCheck = z.strictObject({
  ...checkFields,
  id: z.literal('extractable_text'),
  code: z.enum(['text_extracted', 'no_extractable_text', ...fallbackCodes]),
})
const lastPageCheck = z.strictObject({
  ...checkFields,
  id: z.literal('short_last_page'),
  code: z.enum([
    'short_last_page',
    'no_short_last_page',
    'single_page',
    'no_extractable_text',
    'geometry_not_supported',
    ...fallbackCodes,
  ]),
})
const keyTextCheck = z.strictObject({
  ...checkFields,
  id: z.literal('key_text'),
  code: z.enum([
    'key_text_retained',
    'key_text_missing',
    'no_expected_keys',
    'no_extractable_text',
    ...fallbackCodes,
  ]),
})
const glyphCheck = z.strictObject({
  ...checkFields,
  id: z.literal('glyphs'),
  status: z.literal('not_checked'),
  code: z.literal('glyph_review_required'),
})
const provenanceCheck = z.strictObject({
  ...checkFields,
  id: z.literal('provenance'),
  status: z.literal('not_checked'),
  code: z.literal('provenance_review_required'),
})

export const PdfInspectionCheckSchema = z.discriminatedUnion('id', [
  pageCountCheck,
  extractableCheck,
  lastPageCheck,
  keyTextCheck,
  glyphCheck,
  provenanceCheck,
])
export const PdfInspectionBindingSchema = z.strictObject({
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  template: StudentResumeTemplateSchema,
  pdfSha256: z.string().regex(/^[a-f0-9]{64}$/u),
})
export const PdfInspectionPageSummarySchema = z.strictObject({
  page: pageNumber,
  textRows: z.number().int().min(0).max(100_000),
  textBandCoverage: z.number().finite().min(0).max(1),
  textChars: z.number().int().min(0).max(1_000_000),
})

const passedCodes = new Set([
  'pages_measured',
  'text_extracted',
  'no_short_last_page',
  'single_page',
  'key_text_retained',
])
const unmeasuredCodes = new Set([
  ...fallbackCodes,
  'geometry_not_supported',
  'no_expected_keys',
  'glyph_review_required',
  'provenance_review_required',
])

export const PdfInspectionSummarySchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    inspectionVersion: z.literal(PDF_INSPECTION_VERSION),
    ...PdfInspectionBindingSchema.shape,
    coverage: z.enum(['complete', 'partial', 'not_checked']),
    actualPages: pageNumber.optional(),
    pages: z
      .array(PdfInspectionPageSummarySchema)
      .max(MAX_PAGE_DETAILS)
      .optional(),
    checks: z
      .tuple([
        pageCountCheck,
        extractableCheck,
        lastPageCheck,
        keyTextCheck,
        glyphCheck,
        provenanceCheck,
      ])
      .rest(z.never()),
  })
  .superRefine((summary, context) => {
    const problem = (path: PropertyKey[]) =>
      context.addIssue({
        code: 'custom',
        path,
        message: 'Invalid inspection evidence or status.',
      })
    if (summary.coverage === 'complete' && summary.actualPages === undefined)
      problem(['actualPages'])
    if (summary.pages) {
      const numbers = summary.pages.map((p) => p.page)
      if (new Set(numbers).size !== numbers.length) problem(['pages'])
      if (
        summary.actualPages !== undefined &&
        numbers.some((n) => n > (summary.actualPages ?? 0))
      )
        problem(['pages'])
      if (
        summary.coverage === 'complete' &&
        (summary.pages.length !== summary.actualPages ||
          numbers.some((n, i) => n !== i + 1))
      )
        problem(['pages'])
    }
    summary.checks.forEach((check, i) => {
      if (passedCodes.has(check.code) && check.status !== 'passed')
        problem(['checks', i, 'status'])
      if (unmeasuredCodes.has(check.code) && check.status !== 'not_checked')
        problem(['checks', i, 'status'])
      if (check.code === 'short_last_page' && check.status !== 'warning')
        problem(['checks', i, 'status'])
      if (
        check.code === 'key_text_missing' &&
        check.status !== 'warning' &&
        check.status !== 'blocking'
      )
        problem(['checks', i, 'status'])
      if (
        check.status === 'blocking' &&
        (check.id !== 'key_text' ||
          check.code !== 'key_text_missing' ||
          !check.fields?.includes('basics.name'))
      )
        problem(['checks', i, 'status'])
      if (
        check.code === 'no_extractable_text' &&
        check.status !==
          (check.id === 'extractable_text' ? 'warning' : 'not_checked')
      )
        problem(['checks', i, 'status'])
      if (
        check.status === 'passed' &&
        check.id === 'page_count' &&
        summary.actualPages === undefined
      )
        problem(['checks', i, 'status'])
      if (
        i > 0 &&
        i < 4 &&
        (check.status === 'passed' ||
          check.code === 'key_text_missing' ||
          check.code === 'short_last_page') &&
        summary.coverage !== 'complete'
      )
        problem(['checks', i, 'status'])
      if (check.code === 'single_page' && summary.actualPages !== 1)
        problem(['checks', i, 'code'])
      for (const key of ['pages', 'fields'] as const) {
        const values = check[key]
        if (values && new Set<string | number>(values).size !== values.length)
          problem(['checks', i, key])
      }
      if (
        summary.actualPages !== undefined &&
        check.pages?.some((n) => n > (summary.actualPages ?? 0))
      )
        problem(['checks', i, 'pages'])
    })
  })

export type PdfInspectionBinding = z.infer<typeof PdfInspectionBindingSchema>
export type PdfInspectionCheck = z.infer<typeof PdfInspectionCheckSchema>
export type PdfInspectionCheckId = z.infer<typeof PdfInspectionCheckIdSchema>
export type PdfInspectionStatus = z.infer<typeof PdfInspectionStatusSchema>
export type PdfInspectionCode = z.infer<typeof PdfInspectionCodeSchema>
export type PdfInspectionSummary = z.infer<typeof PdfInspectionSummarySchema>

const MeasurementSchema = z
  .strictObject({
    coverage: z.enum(['complete', 'partial', 'not_checked']),
    code: z
      .enum([
        'pdf_invalid',
        'input_limit_exceeded',
        'page_limit_exceeded',
        'text_limit_exceeded',
        'inspection_cancelled',
        'inspection_timeout',
        'inspection_failed',
        'inspection_unavailable',
      ])
      .optional(),
    actualPages: pageNumber.optional(),
    pages: z
      .array(
        PdfInspectionPageSummarySchema.extend({
          geometrySupported: z.boolean(),
        })
      )
      .max(MAX_PAGE_DETAILS),
    keys: z.strictObject({
      checked: z.number().int().min(0).max(MAX_IDENTITY_KEYS),
      total: z.number().int().min(0).max(MAX_IDENTITY_KEYS),
      missing: z.array(PdfInspectionFieldPathSchema).max(MAX_IDENTITY_KEYS),
      hits: z
        .array(
          z.strictObject({
            path: PdfInspectionFieldPathSchema,
            page: pageNumber,
          })
        )
        .max(MAX_IDENTITY_KEYS),
    }),
  })
  .superRefine((m, context) => {
    const invalid = () =>
      context.addIssue({
        code: 'custom',
        message: 'Incomplete measurement evidence.',
      })
    const pages = m.pages.map((p) => p.page)
    const hitPaths = m.keys.hits.map((h) => h.path)
    if (
      m.keys.checked > m.keys.total ||
      new Set(hitPaths).size !== hitPaths.length ||
      new Set(m.keys.missing).size !== m.keys.missing.length ||
      m.keys.missing.some((p) => hitPaths.includes(p))
    )
      invalid()
    if (
      new Set(pages).size !== pages.length ||
      (m.actualPages !== undefined &&
        pages.some((p) => p > (m.actualPages ?? 0)))
    )
      invalid()
    if (
      m.actualPages !== undefined &&
      m.keys.hits.some((h) => h.page > (m.actualPages ?? 0))
    )
      invalid()
    if (
      m.coverage === 'complete' &&
      (m.code !== undefined ||
        m.actualPages === undefined ||
        m.pages.length !== m.actualPages ||
        pages.some((p, i) => p !== i + 1) ||
        m.keys.checked !== m.keys.total ||
        m.keys.missing.length + m.keys.hits.length !== m.keys.total)
    )
      invalid()
    if (
      m.coverage === 'partial' &&
      (m.keys.missing.length > 0 || m.keys.checked !== m.keys.hits.length)
    )
      invalid()
    if (
      m.coverage === 'not_checked' &&
      (m.keys.checked > 0 ||
        m.keys.hits.length > 0 ||
        m.keys.missing.length > 0)
    )
      invalid()
  })

type FallbackCode = (typeof fallbackCodes)[number]

function unmeasured(
  binding: PdfInspectionBinding,
  code: FallbackCode
): PdfInspectionSummary {
  return {
    schemaVersion: 1,
    inspectionVersion: PDF_INSPECTION_VERSION,
    ...binding,
    coverage: 'not_checked',
    checks: [
      { id: 'page_count', status: 'not_checked', code },
      { id: 'extractable_text', status: 'not_checked', code },
      { id: 'short_last_page', status: 'not_checked', code },
      { id: 'key_text', status: 'not_checked', code },
      { id: 'glyphs', status: 'not_checked', code: 'glyph_review_required' },
      {
        id: 'provenance',
        status: 'not_checked',
        code: 'provenance_review_required',
      },
    ],
  }
}

/** Values belong only to the bounded inspector input, never the wire report. */
export function getExpectedPdfKeys(
  draft: StudentResumeDraft
): PdfInspectionKey[] {
  const keys: PdfInspectionKey[] = []
  const add = (
    path: string,
    value: string,
    kind: PdfInspectionKey['kind'] = 'text'
  ) => {
    if (value.trim()) keys.push({ path, value: value.trim(), kind })
  }
  add('basics.name', draft.basics.name)
  add('basics.email', draft.basics.email, 'email')
  add('basics.phone', draft.basics.phone, 'phone')
  draft.education.forEach((row, i) =>
    add(`education.${i}.institution`, row.institution)
  )
  draft.internships.forEach((row, i) => add(`internships.${i}.name`, row.name))
  draft.projects.forEach((row, i) => add(`projects.${i}.name`, row.name))
  draft.campusActivities.forEach((row, i) =>
    add(`campusActivities.${i}.organization`, row.organization)
  )
  draft.awards.forEach((row, i) => add(`awards.${i}.title`, row.title))
  draft.skills.forEach((row, i) => add(`skills.${i}.name`, row.name))
  // Do not truncate the expected identities to make a bounded inspection pass.
  // The worker must report not_checked if its own input budget is exceeded.
  return keys
}

export function buildPdfInspectionSummary(
  measurement: PdfInspectionMeasurement | null | undefined,
  value: PdfInspectionBinding
): PdfInspectionSummary {
  const binding = PdfInspectionBindingSchema.parse(value)
  const parsed = MeasurementSchema.safeParse(measurement)
  if (!parsed.success) return unmeasured(binding, 'inspection_unavailable')
  const m = parsed.data
  const fallbackCode = m.code?.endsWith('_limit_exceeded')
    ? 'inspection_limit'
    : 'inspection_unavailable'
  const report = unmeasured(binding, fallbackCode)
  report.coverage = m.coverage
  if (m.actualPages !== undefined) {
    report.actualPages = m.actualPages
    report.checks[0] = {
      id: 'page_count',
      status: 'passed',
      code: 'pages_measured',
    }
  }
  if (m.pages.length)
    report.pages = m.pages.map(({ geometrySupported: _, ...page }) => page)
  if (m.coverage !== 'complete') {
    if (m.coverage === 'partial') {
      for (const i of [1, 2, 3] as const)
        report.checks[i].code = 'inspection_partial'
    }
    return PdfInspectionSummarySchema.parse(report)
  }
  const textPages = m.pages.filter((page) => page.textChars > 0)
  const emptyPages = m.pages
    .filter((page) => page.textChars === 0)
    .map((p) => p.page)
  report.checks[1] = emptyPages.length
    ? {
        id: 'extractable_text',
        status: 'warning',
        code: 'no_extractable_text',
        pages: emptyPages,
        count: emptyPages.length,
      }
    : { id: 'extractable_text', status: 'passed', code: 'text_extracted' }
  const last = m.pages.at(-1)
  const previous = m.pages
    .slice(0, -1)
    .filter((p) => p.geometrySupported && p.textChars > 0)
  if (m.actualPages === 1) {
    report.checks[2] = {
      id: 'short_last_page',
      status: 'passed',
      code: 'single_page',
    }
  } else if (!last || last.textChars === 0) {
    report.checks[2] = {
      id: 'short_last_page',
      status: 'not_checked',
      code: 'no_extractable_text',
      ...(last ? { pages: [last.page] } : {}),
    }
  } else if (!last.geometrySupported || previous.length === 0) {
    report.checks[2] = {
      id: 'short_last_page',
      status: 'not_checked',
      code: 'geometry_not_supported',
    }
  } else {
    const sparse =
      last.textRows <= SHORT_LAST_PAGE_MAX_ROWS &&
      last.textBandCoverage <= SHORT_LAST_PAGE_MAX_BAND_COVERAGE &&
      previous.some(
        (p) =>
          p.textRows > last.textRows * 2 &&
          p.textBandCoverage > last.textBandCoverage * 2
      )
    report.checks[2] = sparse
      ? {
          id: 'short_last_page',
          status: 'warning',
          code: 'short_last_page',
          pages: [last.page],
        }
      : { id: 'short_last_page', status: 'passed', code: 'no_short_last_page' }
  }
  if (textPages.length === 0) {
    report.checks[3] = {
      id: 'key_text',
      status: 'not_checked',
      code: 'no_extractable_text',
    }
  } else if (m.keys.total === 0) {
    report.checks[3] = {
      id: 'key_text',
      status: 'not_checked',
      code: 'no_expected_keys',
    }
  } else if (m.keys.missing.length) {
    const fields = [...m.keys.missing].sort((a, b) =>
      a === 'basics.name' ? -1 : b === 'basics.name' ? 1 : a.localeCompare(b)
    )
    report.checks[3] = {
      id: 'key_text',
      status: fields.includes('basics.name') ? 'blocking' : 'warning',
      code: 'key_text_missing',
      fields: fields.slice(0, MAX_FIELD_DETAILS),
      count: fields.length,
    }
  } else {
    report.checks[3] = {
      id: 'key_text',
      status: 'passed',
      code: 'key_text_retained',
      count: m.keys.checked,
    }
  }
  return PdfInspectionSummarySchema.parse(report)
}

/** At most 4096 ASCII bytes; compaction never removes a known severe outcome. */
export function encodeInspectionHeader(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return undefined
  const input = value as Record<string, unknown>
  const bound = PdfInspectionBindingSchema.safeParse({
    revision: input.revision,
    template: input.template,
    pdfSha256: input.pdfSha256,
  })
  if (!bound.success) return undefined
  const parsed = PdfInspectionSummarySchema.safeParse(value)
  const report = parsed.success
    ? parsed.data
    : unmeasured(bound.data, 'inspection_unavailable')
  const encode = (summary: PdfInspectionSummary) =>
    Buffer.from(JSON.stringify(summary), 'utf8').toString('base64url')
  let result = encode(report)
  if (result.length <= PDF_INSPECTION_HEADER_MAX_LENGTH) return result
  const compact = structuredClone(report)
  delete compact.pages
  result = encode(compact)
  if (result.length <= PDF_INSPECTION_HEADER_MAX_LENGTH) return result
  for (const check of compact.checks) {
    if (check.fields) {
      const fields =
        check.status === 'blocking'
          ? [
              'basics.name',
              ...check.fields.filter((field) => field !== 'basics.name'),
            ]
          : check.fields
      check.fields = fields.slice(0, 6)
    }
  }
  result = encode(compact)
  if (result.length <= PDF_INSPECTION_HEADER_MAX_LENGTH) return result
  for (const check of compact.checks) {
    delete check.pages
    if (check.status === 'blocking') check.fields = ['basics.name']
    else delete check.fields
  }
  result = encode(compact)
  return result.length <= PDF_INSPECTION_HEADER_MAX_LENGTH ? result : undefined
}
