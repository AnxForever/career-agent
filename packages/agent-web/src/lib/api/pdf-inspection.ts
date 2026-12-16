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

import { isStudentResumeTemplate } from '@/lib/student-templates'
import type { StudentPdfInspection, StudentResumeTemplate } from './types'

export const MAX_STUDENT_PDF_BYTES = 12 * 1024 * 1024
export const MAX_PDF_INSPECTION_HEADER_LENGTH = 4096

export interface StudentPdfInspectionBinding {
  revision: number
  template: StudentResumeTemplate
  sha256: string
}

const CHECK_IDS = [
  'page_count',
  'extractable_text',
  'short_last_page',
  'key_text',
  'glyphs',
  'provenance',
] as const
const CODES = new Set([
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
const UNCHECKED_CODES = new Set([
  'inspection_partial',
  'inspection_unavailable',
  'inspection_limit',
  'geometry_not_supported',
  'no_expected_keys',
])
const PASSED_CODES = new Set([
  'pages_measured',
  'text_extracted',
  'no_short_last_page',
  'single_page',
  'key_text_retained',
])
const CODES_BY_CHECK: Record<string, Set<string>> = {
  page_count: new Set([
    'pages_measured',
    'inspection_partial',
    'inspection_unavailable',
    'inspection_limit',
  ]),
  extractable_text: new Set([
    'text_extracted',
    'no_extractable_text',
    'inspection_partial',
    'inspection_unavailable',
    'inspection_limit',
  ]),
  short_last_page: new Set([
    'short_last_page',
    'no_short_last_page',
    'single_page',
    'geometry_not_supported',
    'no_extractable_text',
    'inspection_partial',
    'inspection_unavailable',
    'inspection_limit',
  ]),
  key_text: new Set([
    'key_text_retained',
    'key_text_missing',
    'no_expected_keys',
    'no_extractable_text',
    'inspection_partial',
    'inspection_unavailable',
    'inspection_limit',
  ]),
  glyphs: new Set(['glyph_review_required']),
  provenance: new Set(['provenance_review_required']),
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function shape(
  value: Record<string, unknown>,
  required: string[],
  optional: string[] = []
): boolean {
  return (
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every(
      (key) => required.includes(key) || optional.includes(key)
    )
  )
}

function integer(value: unknown, min: number, max: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= min &&
    value <= max
  )
}

function uniqueList(
  value: unknown,
  max: number,
  item: (entry: unknown) => boolean
): value is unknown[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= max &&
    new Set(value).size === value.length &&
    value.every(item)
  )
}

function fieldPath(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.length <= 64 &&
    /^(?:basics\.(?:name|email|phone)|(?:education\.(?:[0-9]|[12][0-9])\.institution|(?:internships|projects|skills)\.(?:[0-9]|[12][0-9])\.name|campusActivities\.(?:[0-9]|[12][0-9])\.organization|awards\.(?:[0-9]|[12][0-9])\.title))$/u.test(
      value
    )
  )
}

function validCheck(value: unknown, index: number): boolean {
  if (
    !record(value) ||
    !shape(value, ['id', 'status', 'code'], ['pages', 'fields', 'count']) ||
    value.id !== CHECK_IDS[index] ||
    typeof value.code !== 'string' ||
    !CODES.has(value.code) ||
    !CODES_BY_CHECK[String(value.id)]?.has(value.code) ||
    typeof value.status !== 'string' ||
    !['passed', 'warning', 'blocking', 'not_checked'].includes(value.status)
  )
    return false
  if (
    value.pages !== undefined &&
    !uniqueList(value.pages, 10, (page) => integer(page, 1, 1_000_000))
  )
    return false
  if (value.fields !== undefined && !uniqueList(value.fields, 12, fieldPath))
    return false
  if (value.count !== undefined && !integer(value.count, 0, 183)) return false
  if (PASSED_CODES.has(value.code) && value.status !== 'passed') return false
  if (UNCHECKED_CODES.has(value.code) && value.status !== 'not_checked')
    return false
  if (value.code === 'short_last_page' && value.status !== 'warning')
    return false
  if (
    value.code === 'key_text_missing' &&
    value.status !== 'warning' &&
    value.status !== 'blocking'
  )
    return false
  if (
    value.code === 'key_text_missing' &&
    value.status === 'blocking' &&
    (!Array.isArray(value.fields) || !value.fields.includes('basics.name'))
  )
    return false
  if (
    value.code === 'no_extractable_text' &&
    value.status !==
      (value.id === 'extractable_text' ? 'warning' : 'not_checked')
  )
    return false
  if (
    (value.id === 'glyphs' || value.id === 'provenance') &&
    value.status !== 'not_checked'
  )
    return false
  return true
}

function validReport(
  value: unknown,
  binding: StudentPdfInspectionBinding
): value is StudentPdfInspection {
  if (
    !record(value) ||
    !shape(
      value,
      [
        'schemaVersion',
        'inspectionVersion',
        'revision',
        'template',
        'pdfSha256',
        'coverage',
        'checks',
      ],
      ['actualPages', 'pages']
    )
  )
    return false
  if (
    value.schemaVersion !== 1 ||
    value.inspectionVersion !== 'pdf-text-v1' ||
    !integer(value.revision, 1, Number.MAX_SAFE_INTEGER) ||
    value.revision !== binding.revision ||
    !isStudentResumeTemplate(value.template) ||
    value.template !== binding.template ||
    typeof value.pdfSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/u.test(value.pdfSha256) ||
    value.pdfSha256 !== binding.sha256 ||
    typeof value.coverage !== 'string' ||
    !['complete', 'partial', 'not_checked'].includes(value.coverage) ||
    !Array.isArray(value.checks) ||
    value.checks.length !== CHECK_IDS.length ||
    !value.checks.every(validCheck)
  )
    return false
  if (
    value.actualPages !== undefined &&
    !integer(value.actualPages, 1, 1_000_000)
  )
    return false
  if (value.coverage === 'complete' && value.actualPages === undefined)
    return false
  if (
    value.pages !== undefined &&
    (!Array.isArray(value.pages) ||
      value.pages.length > 10 ||
      !value.pages.every(
        (page) =>
          record(page) &&
          shape(page, ['page', 'textRows', 'textBandCoverage', 'textChars']) &&
          integer(page.page, 1, 1_000_000) &&
          integer(page.textRows, 0, 100_000) &&
          integer(page.textChars, 0, 1_000_000) &&
          typeof page.textBandCoverage === 'number' &&
          Number.isFinite(page.textBandCoverage) &&
          page.textBandCoverage >= 0 &&
          page.textBandCoverage <= 1
      ) ||
      new Set(value.pages.map((page) => (page as Record<string, unknown>).page))
        .size !== value.pages.length)
  )
    return false
  if (Array.isArray(value.pages)) {
    const numbers = value.pages.map(
      (page) => (page as Record<string, unknown>).page as number
    )
    const actualPages = value.actualPages
    if (
      typeof actualPages === 'number' &&
      numbers.some((page) => page > actualPages)
    )
      return false
    if (
      value.coverage === 'complete' &&
      (numbers.length !== value.actualPages ||
        numbers.some((page, index) => page !== index + 1))
    )
      return false
  }
  for (let index = 0; index < value.checks.length; index += 1) {
    const check = value.checks[index] as Record<string, unknown>
    if (
      check.status === 'passed' &&
      check.id === 'page_count' &&
      value.actualPages === undefined
    )
      return false
    if (
      index > 0 &&
      index < 4 &&
      (check.status === 'passed' ||
        check.code === 'key_text_missing' ||
        check.code === 'short_last_page') &&
      value.coverage !== 'complete'
    )
      return false
    if (check.code === 'single_page' && value.actualPages !== 1) return false
    const actualPages = value.actualPages
    if (
      typeof actualPages === 'number' &&
      Array.isArray(check.pages) &&
      check.pages.some((page) => Number(page) > actualPages)
    )
      return false
  }
  return true
}

/** Invalid optional summaries never turn a valid PDF into a failed download. */
export function parseStudentPdfInspection(
  header: string | null | undefined,
  binding: StudentPdfInspectionBinding
): StudentPdfInspection | undefined {
  if (
    !header ||
    header.length > MAX_PDF_INSPECTION_HEADER_LENGTH ||
    header.length % 4 === 1 ||
    !/^[A-Za-z0-9_-]+$/u.test(header)
  )
    return undefined
  try {
    const binary = atob(
      header.replaceAll('-', '+').replaceAll('_', '/') +
        '='.repeat((4 - (header.length % 4)) % 4)
    )
    if (
      [...binary].some((char) => char.charCodeAt(0) > 0x7f) ||
      btoa(binary)
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/u, '') !== header
    )
      return undefined
    const value: unknown = JSON.parse(binary)
    return validReport(value, binding) ? value : undefined
  } catch {
    return undefined
  }
}

export async function verifyStudentPdfBytes(
  bytes: ArrayBuffer,
  expectedSha256: string
): Promise<'verified' | 'not_verified' | 'mismatch'> {
  try {
    if (typeof globalThis.crypto?.subtle?.digest !== 'function')
      return 'not_verified'
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
    if (digest.byteLength !== 32) return 'not_verified'
    const actual = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
    return actual === expectedSha256 ? 'verified' : 'mismatch'
  } catch {
    return 'not_verified'
  }
}

type PdfReadResult =
  | { kind: 'ok'; bytes: ArrayBuffer }
  | { kind: 'too_large' | 'network_error' }

/** The response is bounded even when a proxy omits or understates Content-Length. */
export async function readStudentPdfBytes(
  response: Response
): Promise<PdfReadResult> {
  const length = response.headers.get('Content-Length')
  if (
    length &&
    /^\d+$/u.test(length) &&
    Number(length) > MAX_STUDENT_PDF_BYTES
  ) {
    void response.body?.cancel().catch(() => undefined)
    return { kind: 'too_large' }
  }
  const body = response.body
  if (!body || typeof body.getReader !== 'function') {
    try {
      const bytes = await response.arrayBuffer()
      return bytes.byteLength > MAX_STUDENT_PDF_BYTES
        ? { kind: 'too_large' }
        : { kind: 'ok', bytes }
    } catch {
      return { kind: 'network_error' }
    }
  }
  const reader = body.getReader()
  let buffer = new Uint8Array(0)
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!ArrayBuffer.isView(value)) return { kind: 'network_error' }
      const nextTotal = total + value.byteLength
      if (nextTotal > MAX_STUDENT_PDF_BYTES) {
        void reader.cancel().catch(() => undefined)
        return { kind: 'too_large' }
      }
      // Capacity is bounded regardless of how finely a server splits chunks.
      if (nextTotal > buffer.byteLength) {
        const expanded = new Uint8Array(
          Math.min(
            MAX_STUDENT_PDF_BYTES,
            Math.max(nextTotal, buffer.byteLength * 2, 64 * 1024)
          )
        )
        expanded.set(buffer)
        buffer = expanded
      }
      buffer.set(value, total)
      total = nextTotal
    }
    return { kind: 'ok', bytes: buffer.buffer.slice(0, total) }
  } catch {
    return { kind: 'network_error' }
  } finally {
    reader.releaseLock()
  }
}
