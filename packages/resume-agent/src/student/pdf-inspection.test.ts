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

import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { PdfInspectionMeasurement } from '@/rendering/pdf-inspection-measure'
import { StudentResumeDraftSchema } from './contracts'
import {
  buildPdfInspectionSummary,
  encodeInspectionHeader,
  getExpectedPdfKeys,
  PdfInspectionSummarySchema,
} from './pdf-inspection'

const binding = {
  revision: 6,
  template: 'rr-bronzor' as const,
  pdfSha256: 'a'.repeat(64),
}

function measured(
  overrides: Partial<PdfInspectionMeasurement> = {}
): PdfInspectionMeasurement {
  return {
    coverage: 'complete',
    actualPages: 1,
    pages: [
      {
        page: 1,
        textRows: 32,
        textChars: 900,
        textBandCoverage: 0.44,
        geometrySupported: true,
      },
    ],
    keys: {
      checked: 2,
      total: 2,
      missing: [],
      hits: [
        { path: 'basics.name', page: 1 },
        { path: 'projects.0.name', page: 1 },
      ],
    },
    ...overrides,
  }
}

function check(measurement: PdfInspectionMeasurement | undefined, id: string) {
  const report = buildPdfInspectionSummary(measurement, binding)
  return report.checks.find((entry) => entry.id === id)
}

describe('PDF delivery inspection summary', () => {
  it('binds measured facts to the exact file and leaves glyph and provenance review unknown', () => {
    const report = buildPdfInspectionSummary(measured(), binding)
    expect(PdfInspectionSummarySchema.parse(report)).toEqual(report)
    expect(report).toMatchObject({
      ...binding,
      schemaVersion: 1,
      inspectionVersion: 'pdf-text-v1',
      coverage: 'complete',
      actualPages: 1,
    })
    expect(report.checks.map((entry) => [entry.id, entry.status])).toEqual([
      ['page_count', 'passed'],
      ['extractable_text', 'passed'],
      ['short_last_page', 'passed'],
      ['key_text', 'passed'],
      ['glyphs', 'not_checked'],
      ['provenance', 'not_checked'],
    ])
  })

  it('blocks missing copyable name only after a complete extraction with other text', () => {
    const m = measured({
      keys: {
        checked: 2,
        total: 2,
        missing: ['basics.name'],
        hits: [{ path: 'projects.0.name', page: 1 }],
      },
    })
    expect(check(m, 'key_text')).toMatchObject({
      status: 'blocking',
      code: 'key_text_missing',
      fields: ['basics.name'],
      count: 1,
    })
    const noText = measured({
      pages: [
        {
          page: 1,
          textRows: 0,
          textChars: 0,
          textBandCoverage: 0,
          geometrySupported: true,
        },
      ],
      keys: {
        checked: 2,
        total: 2,
        missing: ['basics.name', 'projects.0.name'],
        hits: [],
      },
    })
    expect(check(noText, 'extractable_text')).toMatchObject({
      status: 'warning',
      code: 'no_extractable_text',
    })
    expect(check(noText, 'key_text')).toMatchObject({
      status: 'not_checked',
      code: 'no_extractable_text',
    })
    expect(check(noText, 'key_text')).not.toHaveProperty('fields')
  })

  it('warns about other missing key text without printing expected values', () => {
    const m = measured({
      keys: {
        checked: 2,
        total: 2,
        missing: ['projects.0.name'],
        hits: [{ path: 'basics.name', page: 1 }],
      },
    })
    const report = buildPdfInspectionSummary(m, binding)
    expect(report.checks[3]).toMatchObject({
      status: 'warning',
      code: 'key_text_missing',
      fields: ['projects.0.name'],
      count: 1,
    })
    expect(JSON.stringify(report)).not.toContain('value')
  })

  it('does not infer missing facts or full extraction from partial pages', () => {
    const m = measured({
      coverage: 'partial',
      code: 'text_limit_exceeded',
      actualPages: 2,
      keys: {
        checked: 1,
        total: 2,
        missing: [],
        hits: [{ path: 'basics.name', page: 1 }],
      },
    })
    const report = buildPdfInspectionSummary(m, binding)
    expect(report.coverage).toBe('partial')
    expect(report.checks[0].status).toBe('passed')
    for (const c of report.checks.slice(1, 4))
      expect(c.status).toBe('not_checked')
    expect(report.checks[3]).not.toHaveProperty('fields')
  })

  it('warns only when a multi-page final page has both very few rows and low text-band coverage', () => {
    const m = measured({
      actualPages: 2,
      pages: [
        {
          page: 1,
          textRows: 40,
          textChars: 1200,
          textBandCoverage: 0.5,
          geometrySupported: true,
        },
        {
          page: 2,
          textRows: 3,
          textChars: 45,
          textBandCoverage: 0.04,
          geometrySupported: true,
        },
      ],
    })
    expect(check(m, 'short_last_page')).toMatchObject({
      status: 'warning',
      code: 'short_last_page',
      pages: [2],
    })
    const manyRows = structuredClone(m)
    manyRows.pages[1].textRows = 20
    expect(check(manyRows, 'short_last_page')?.status).toBe('passed')
    const highCoverage = structuredClone(m)
    highCoverage.pages[1].textBandCoverage = 0.3
    expect(check(highCoverage, 'short_last_page')?.status).toBe('passed')
    expect(check(measured(), 'short_last_page')).toMatchObject({
      status: 'passed',
      code: 'single_page',
    })
  })

  it('does not confuse unsupported geometry or a page without text with visual whitespace', () => {
    const m = measured({
      actualPages: 2,
      pages: [
        {
          page: 1,
          textRows: 40,
          textChars: 1200,
          textBandCoverage: 0.5,
          geometrySupported: true,
        },
        {
          page: 2,
          textRows: 0,
          textChars: 45,
          textBandCoverage: 0,
          geometrySupported: false,
        },
      ],
    })
    expect(check(m, 'short_last_page')).toMatchObject({
      status: 'not_checked',
      code: 'geometry_not_supported',
    })
    m.pages[1] = {
      page: 2,
      textRows: 0,
      textChars: 0,
      textBandCoverage: 0,
      geometrySupported: true,
    }
    expect(check(m, 'short_last_page')).toMatchObject({
      status: 'not_checked',
      code: 'no_extractable_text',
    })
  })

  it('returns honest bounded fallbacks for unavailable, limited and invalid measurements', () => {
    const missing = buildPdfInspectionSummary(undefined, binding)
    expect(missing.coverage).toBe('not_checked')
    expect(missing.checks.every((c) => c.status === 'not_checked')).toBe(true)
    const limited = measured({
      coverage: 'not_checked',
      code: 'input_limit_exceeded',
      actualPages: undefined,
      pages: [],
      keys: { checked: 0, total: 183, missing: [], hits: [] },
    })
    expect(check(limited, 'extractable_text')).toMatchObject({
      status: 'not_checked',
      code: 'inspection_limit',
    })
    const invalid = measured()
    invalid.pages[0].textBandCoverage = Number.NaN
    expect(buildPdfInspectionSummary(invalid, binding).coverage).toBe(
      'not_checked'
    )
  })

  it('strictly rejects extra raw data, wrong order, unknown fields and fake glyph passes', () => {
    const report = buildPdfInspectionSummary(measured(), binding)
    expect(
      PdfInspectionSummarySchema.safeParse({ ...report, rawText: 'private' })
        .success
    ).toBe(false)
    const wrongOrder = structuredClone(report)
    ;[wrongOrder.checks[0], wrongOrder.checks[1]] = [
      wrongOrder.checks[1],
      wrongOrder.checks[0],
    ] as never
    expect(PdfInspectionSummarySchema.safeParse(wrongOrder).success).toBe(false)
    const fakeGlyph = structuredClone(report) as unknown as {
      checks: Array<{ status: string }>
    }
    fakeGlyph.checks[4].status = 'passed'
    expect(PdfInspectionSummarySchema.safeParse(fakeGlyph).success).toBe(false)
    const unknownField = structuredClone(report) as unknown as {
      checks: Array<{ fields?: string[] }>
    }
    unknownField.checks[3].fields = ['basics.姓名']
    expect(PdfInspectionSummarySchema.safeParse(unknownField).success).toBe(
      false
    )
  })

  it('accepts the shared canonical fixture and keeps its four-state semantics', async () => {
    const path = resolve(
      process.cwd(),
      '../../docs/examples/pdf-inspection-v1.json'
    )
    const fixture = JSON.parse(await readFile(path, 'utf8'))
    const report = PdfInspectionSummarySchema.parse(fixture)
    expect(new Set(report.checks.map((c) => c.status))).toEqual(
      new Set(['passed', 'warning', 'blocking', 'not_checked'])
    )
  })
})

describe('inspection header transport', () => {
  it('uses only bounded base64url ASCII and preserves the tuple', () => {
    const report = buildPdfInspectionSummary(measured(), binding)
    const encoded = encodeInspectionHeader(report)
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/u)
    expect(encoded?.length).toBeLessThanOrEqual(4096)
    expect(
      JSON.parse(Buffer.from(encoded ?? '', 'base64url').toString('utf8'))
    ).toEqual(report)
  })

  it('compacts large valid detail while preserving blocking severity and finding counts', () => {
    const report = buildPdfInspectionSummary(
      measured({
        actualPages: 10,
        pages: Array.from({ length: 10 }, (_, i) => ({
          page: i + 1,
          textRows: 100000,
          textChars: 1000000,
          textBandCoverage: 0.999999999999,
          geometrySupported: true,
        })),
        keys: {
          checked: 12,
          total: 12,
          missing: [
            'basics.name',
            ...Array.from(
              { length: 11 },
              (_, i) => `campusActivities.${i}.organization`
            ),
          ],
          hits: [],
        },
      }),
      binding
    )
    const fields = [
      'basics.name',
      ...Array.from(
        { length: 11 },
        (_, i) => `campusActivities.${i}.organization`
      ),
    ]
    for (const c of report.checks.slice(0, 4))
      Object.assign(c, {
        fields,
        pages: Array.from({ length: 10 }, (_, i) => i + 1),
        count: 12,
      })
    expect(
      Buffer.from(JSON.stringify(report)).toString('base64url').length
    ).toBeGreaterThan(4096)
    const encoded = encodeInspectionHeader(report)
    expect(encoded?.length).toBeLessThanOrEqual(4096)
    const compact = PdfInspectionSummarySchema.parse(
      JSON.parse(Buffer.from(encoded ?? '', 'base64url').toString('utf8'))
    )
    expect(compact.checks[3]).toMatchObject({
      status: 'blocking',
      code: 'key_text_missing',
      count: 12,
    })
    expect(compact.checks[3].fields).toContain('basics.name')
    expect(compact.pdfSha256).toBe(binding.pdfSha256)
  })

  it('falls back without leaking malformed payloads and omits an invalid binding', () => {
    const report = buildPdfInspectionSummary(measured(), binding)
    const encoded = encodeInspectionHeader({
      ...report,
      rawText: 'private material',
    })
    const fallback = JSON.parse(
      Buffer.from(encoded ?? '', 'base64url').toString('utf8')
    )
    expect(fallback.coverage).toBe('not_checked')
    expect(JSON.stringify(fallback)).not.toContain('private material')
    expect(
      encodeInspectionHeader({ ...report, pdfSha256: 'bad' })
    ).toBeUndefined()
  })
})

describe('expected PDF identity keys', () => {
  it('collects only nonempty identities and stable entry names without selecting arbitrary summaries', () => {
    const draft = StudentResumeDraftSchema.parse({
      basics: {
        name: ' 林同学 ',
        email: 'student@example.invalid',
        phone: '13800000000',
        summary: 'Do not select this sentence.',
      },
      projects: [
        { id: 'empty' },
        { id: 'project-1', name: '资料助手', summary: 'Not an identity key.' },
      ],
    })
    expect(getExpectedPdfKeys(draft)).toEqual([
      { path: 'basics.name', value: '林同学', kind: 'text' },
      { path: 'basics.email', value: 'student@example.invalid', kind: 'email' },
      { path: 'basics.phone', value: '13800000000', kind: 'phone' },
      { path: 'projects.1.name', value: '资料助手', kind: 'text' },
    ])
  })

  it('does not silently truncate the 183 valid draft identities into an apparent complete check', () => {
    const entries = Array.from({ length: 30 }, (_, i) => ({ id: String(i) }))
    const draft = StudentResumeDraftSchema.parse({
      basics: { name: 'Synthetic', email: 's@example.invalid', phone: '123' },
      education: entries.map((r) => ({
        ...r,
        id: `e${r.id}`,
        institution: 'School',
      })),
      internships: entries.map((r) => ({ ...r, id: `i${r.id}`, name: 'Work' })),
      projects: entries.map((r) => ({ ...r, id: `p${r.id}`, name: 'Project' })),
      campusActivities: entries.map((r) => ({
        ...r,
        id: `c${r.id}`,
        organization: 'Org',
      })),
      awards: entries.map((r) => ({ ...r, id: `a${r.id}`, title: 'Award' })),
      skills: entries.map((r) => ({ ...r, id: `s${r.id}`, name: 'Skill' })),
    })
    const keys = getExpectedPdfKeys(draft)
    expect(keys).toHaveLength(183)
    expect(keys.at(-1)?.path).toBe('skills.29.name')
    expect(getExpectedPdfKeys(StudentResumeDraftSchema.parse({}))).toEqual([])
  })
})
