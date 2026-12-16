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

import { Buffer } from 'node:buffer'
import { createHash, webcrypto } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import canonicalFixture from '../../../../../docs/examples/pdf-inspection-v1.json'
import {
  MAX_STUDENT_PDF_BYTES,
  parseStudentPdfInspection,
  readStudentPdfBytes,
  verifyStudentPdfBytes,
} from './pdf-inspection'
import type { StudentResumeTemplate } from './types'

const pdf = new TextEncoder().encode('%PDF-1.7\nsynthetic local fixture')
const hash = createHash('sha256').update(pdf).digest('hex')
const binding = { revision: 3, template: 'campus-clean' as const, sha256: hash }

function report(overrides: Record<string, unknown> = {}) {
  const value = {
    schemaVersion: 1,
    inspectionVersion: 'pdf-text-v1',
    revision: 3,
    template: 'campus-clean',
    pdfSha256: hash,
    coverage: 'complete',
    actualPages: 1,
    pages: [{ page: 1, textRows: 8, textBandCoverage: 0.3, textChars: 150 }],
    checks: [
      { id: 'page_count', status: 'passed', code: 'pages_measured', count: 1 },
      { id: 'extractable_text', status: 'passed', code: 'text_extracted' },
      { id: 'short_last_page', status: 'passed', code: 'single_page' },
      {
        id: 'key_text',
        status: 'passed',
        code: 'key_text_retained',
        fields: ['basics.name'],
        count: 1,
      },
      { id: 'glyphs', status: 'not_checked', code: 'glyph_review_required' },
      {
        id: 'provenance',
        status: 'not_checked',
        code: 'provenance_review_required',
      },
    ] as Array<Record<string, unknown>>,
    ...overrides,
  }
  if (value.coverage !== 'complete') {
    for (
      let index = value.coverage === 'partial' ? 1 : 0;
      index < 4;
      index += 1
    ) {
      const check = value.checks[index]
      if (!check) throw new Error('Missing fixture check')
      value.checks[index] = {
        id: check.id,
        status: 'not_checked',
        code:
          value.coverage === 'partial'
            ? 'inspection_partial'
            : 'inspection_unavailable',
      }
    }
  }
  return value
}

function header(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

beforeEach(() => vi.stubGlobal('crypto', webcrypto))
afterEach(() => vi.unstubAllGlobals())

describe('actual PDF byte integrity', () => {
  it('verifies the complete actual byte array rather than the hash format', async () => {
    expect(await verifyStudentPdfBytes(pdf.buffer, hash)).toBe('verified')
    const changed = new TextEncoder().encode('%PDF-1.7\ntampered local fixture')
    expect(await verifyStudentPdfBytes(changed.buffer, hash)).toBe('mismatch')
  })

  it('reports unavailable or failed browser crypto as not verified', async () => {
    vi.stubGlobal('crypto', undefined)
    expect(await verifyStudentPdfBytes(pdf.buffer, hash)).toBe('not_verified')
    vi.stubGlobal('crypto', {
      subtle: {
        digest: vi.fn().mockRejectedValue(new Error('private crypto detail')),
      },
    })
    expect(await verifyStudentPdfBytes(pdf.buffer, hash)).toBe('not_verified')
  })
})

describe('bound inspection summary', () => {
  it('accepts the versioned report bound to the same revision, template and bytes hash', () => {
    expect(parseStudentPdfInspection(header(report()), binding)).toEqual(
      report()
    )
  })

  it('accepts the canonical backend fixture without importing backend runtime code', () => {
    const value = canonicalFixture
    expect(
      parseStudentPdfInspection(header(value), {
        revision: value.revision,
        template: value.template as StudentResumeTemplate,
        sha256: value.pdfSha256,
      })
    ).toEqual(value)
  })

  it.each(['complete', 'partial', 'not_checked'] as const)(
    'retains the reported %s coverage without turning it into a pass',
    (coverage) => {
      expect(
        parseStudentPdfInspection(header(report({ coverage })), binding)
          ?.coverage
      ).toBe(coverage)
    }
  )

  it.each([
    [1, 'passed', 'text_extracted'],
    [1, 'warning', 'no_extractable_text'],
    [3, 'blocking', 'key_text_missing'],
    [1, 'not_checked', 'inspection_partial'],
  ] as const)('preserves the %s check with %s state', (index, status, code) => {
    const value = report()
    const check = value.checks[index]
    if (!check) throw new Error('Missing fixture check')
    value.checks[index] = {
      id: check.id,
      status,
      code,
      ...(status === 'blocking' ? { fields: ['basics.name'] } : {}),
    }
    expect(
      parseStudentPdfInspection(header(value), binding)?.checks[index]?.status
    ).toBe(status)
  })

  it.each([
    { revision: 4 },
    { template: 'creative-sidebar' },
    { pdfSha256: 'b'.repeat(64) },
    { schemaVersion: 2 },
    { inspectionVersion: 'future-parser' },
    { privateText: 'must not be accepted' },
  ])('discards unknown shape or binding %j', (override) => {
    expect(
      parseStudentPdfInspection(header(report(override)), binding)
    ).toBeUndefined()
  })

  it.each([
    undefined,
    null,
    '',
    'x'.repeat(4097),
    'a=',
    'a',
    '###',
    'e30=',
    'e30\n',
  ])('ignores a missing or noncanonical/oversized header', (value) => {
    expect(parseStudentPdfInspection(value, binding)).toBeUndefined()
  })

  it('rejects unknown codes, missing/reordered checks and fake glyph passes', () => {
    const unknown = report()
    unknown.checks[0] = {
      id: 'page_count',
      status: 'passed',
      code: 'unknown_check',
    }
    expect(parseStudentPdfInspection(header(unknown), binding)).toBeUndefined()
    const missing = report()
    missing.checks.pop()
    expect(parseStudentPdfInspection(header(missing), binding)).toBeUndefined()
    const reordered = report()
    reordered.checks.reverse()
    expect(
      parseStudentPdfInspection(header(reordered), binding)
    ).toBeUndefined()
    const glyphPass = report()
    glyphPass.checks[4] = {
      id: 'glyphs',
      status: 'passed',
      code: 'glyph_review_required',
    }
    expect(
      parseStudentPdfInspection(header(glyphPass), binding)
    ).toBeUndefined()
  })

  it('rejects out-of-budget metrics, private field values and extra nested keys', () => {
    const outOfBounds = report({
      pages: [
        { page: 1, textRows: 100001, textBandCoverage: 0.5, textChars: 10 },
      ],
    })
    expect(
      parseStudentPdfInspection(header(outOfBounds), binding)
    ).toBeUndefined()
    const privateField = report()
    privateField.checks[3] = {
      id: 'key_text',
      status: 'blocking',
      code: 'key_text_missing',
      fields: ['person@example.test'],
    }
    expect(
      parseStudentPdfInspection(header(privateField), binding)
    ).toBeUndefined()
    const nested = report({
      pages: [
        {
          page: 1,
          textRows: 8,
          textBandCoverage: 0.3,
          textChars: 150,
          text: 'private',
        },
      ],
    })
    expect(parseStudentPdfInspection(header(nested), binding)).toBeUndefined()
    const pathIndex = report()
    pathIndex.checks[3] = {
      id: 'key_text',
      status: 'blocking',
      code: 'key_text_missing',
      fields: ['projects.30.name'],
    }
    expect(
      parseStudentPdfInspection(header(pathIndex), binding)
    ).toBeUndefined()
  })

  it('requires actual page evidence, semantic status pairs and literal coverage values', () => {
    expect(
      parseStudentPdfInspection(
        header(report({ actualPages: undefined })),
        binding
      )
    ).toBeUndefined()
    expect(
      parseStudentPdfInspection(header(report({ actualPages: 2 })), binding)
    ).toBeUndefined()
    expect(
      parseStudentPdfInspection(
        header(report({ coverage: ['not_checked'] })),
        binding
      )
    ).toBeUndefined()
    const inventedPass = report({ coverage: 'partial' })
    inventedPass.checks[1] = {
      id: 'extractable_text',
      status: 'passed',
      code: 'text_extracted',
    }
    expect(
      parseStudentPdfInspection(header(inventedPass), binding)
    ).toBeUndefined()
    const outsideFile = report()
    outsideFile.checks[0] = {
      id: 'page_count',
      status: 'passed',
      code: 'pages_measured',
      pages: [2],
    }
    expect(
      parseStudentPdfInspection(header(outsideFile), binding)
    ).toBeUndefined()
    const badPair = report()
    badPair.checks[1] = {
      id: 'extractable_text',
      status: 'passed',
      code: 'key_text_retained',
    }
    expect(parseStudentPdfInspection(header(badPair), binding)).toBeUndefined()
    const fakeProvenance = report()
    fakeProvenance.checks[5] = {
      id: 'provenance',
      status: 'passed',
      code: 'provenance_review_required',
    }
    expect(
      parseStudentPdfInspection(header(fakeProvenance), binding)
    ).toBeUndefined()
  })
})

describe('bounded PDF body reading', () => {
  it('reads the same bytes without requiring Content-Length', async () => {
    const result = await readStudentPdfBytes(new Response(pdf))
    expect(result.kind).toBe('ok')
    if (result.kind === 'ok')
      expect([...new Uint8Array(result.bytes)]).toEqual([...pdf])
  })

  it('rejects an oversized declared body before reading it', async () => {
    const response = new Response(pdf, {
      headers: { 'Content-Length': String(MAX_STUDENT_PDF_BYTES + 1) },
    })
    const read = vi.spyOn(response, 'arrayBuffer')
    const body = response.body
    if (!body) throw new Error('Expected stream')
    const streamRead = vi.spyOn(body, 'getReader')
    expect(await readStudentPdfBytes(response)).toEqual({ kind: 'too_large' })
    expect(read).not.toHaveBeenCalled()
    expect(streamRead).not.toHaveBeenCalled()
  })

  it('cancels an overflowing stream rather than buffering the rest', async () => {
    const cancel = vi.fn()
    const chunk = new Uint8Array(8 * 1024 * 1024)
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(chunk)
          controller.enqueue(chunk)
        },
        cancel,
      })
    )
    expect(await readStudentPdfBytes(response)).toEqual({ kind: 'too_large' })
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('classifies a broken response body without exposing parser or network details', async () => {
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new Error('private stream detail'))
        },
      })
    )
    expect(await readStudentPdfBytes(response)).toEqual({
      kind: 'network_error',
    })
  })
})
