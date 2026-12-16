/**
 * MIT License
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
 * of the Software, and to permit persons to whom the Software is furnished to
 * do so, subject to the following conditions:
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
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  MAX_INSPECTION_PDF_BYTES,
  measurePdfInspection,
} from './pdf-inspection-measure'

// A real, intentionally small PDF with text operators, byte offsets and xref.
// An empty page has no text operators; no parser or PDF.js method is mocked.
function pdfFixture(pages: string[][], rotated = false, height = 842): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  for (const [index, lines] of pages.entries()) {
    const stream = lines
      .map((line, row) => {
        const escaped = line
          .replaceAll('\\', '\\\\')
          .replaceAll('(', '\\(')
          .replaceAll(')', '\\)')
        return `BT /F1 10 Tf 48 ${height - 52 - row * 15} Td (${escaped}) Tj ET`
      })
      .join('\n')
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 ${height}] ${rotated ? '/Rotate 90 ' : ''}/Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`
    )
  }
  let body = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body))
    body += `${index + 1} 0 obj\n${object}\nendobj\n`
  })
  const xref = Buffer.byteLength(body)
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  body += offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join('')
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body)
}

const latexSamples = [
  'academic-classic',
  'campus-clean',
  'creative-sidebar',
  'editorial-modern',
  'executive-serif',
  'modern-professional',
  'technical-compact',
]
const formSamples = ['rr-bronzor', 'rr-leafish', 'rr-pikachu']

describe('final PDF measurement with real PDF.js', () => {
  it.each([
    ...latexSamples.map((id) => ['professional', id]),
    ...formSamples.map((id) => ['reactive', id]),
  ])('reads the actual one-page %s/%s gallery PDF', async (folder, id) => {
    const bytes = await readFile(
      path.resolve(
        __dirname,
        '../../../agent-web/public/resume-templates',
        folder,
        `${id}.pdf`
      )
    )
    const result = await measurePdfInspection(bytes, [])
    expect(result.coverage).toBe('complete')
    expect(result.actualPages).toBe(1)
    expect(result.pages).toHaveLength(1)
    expect(result.pages[0].textChars).toBeGreaterThan(500)
    expect(result.pages[0].textRows).toBeGreaterThan(20)
    expect(result.pages[0].geometrySupported).toBe(true)
    expect(result.pages[0].textBandCoverage).toBeGreaterThan(0.2)
  })

  it('measures every real page, and a short last page stays visible as evidence', async () => {
    const lines = Array.from({ length: 25 }, (_, i) => `Evidence line ${i + 1}`)
    const result = await measurePdfInspection(
      pdfFixture([lines, lines, ['Final evidence']]),
      []
    )
    expect(result.coverage).toBe('complete')
    expect(result.actualPages).toBe(3)
    expect(result.pages.map((page) => page.textRows)).toEqual([25, 25, 1])
    expect(result.pages[2].textBandCoverage).toBeLessThan(
      result.pages[1].textBandCoverage / 10
    )
  })

  it('returns zero extractable text for a genuinely blank fixture without certifying visual quality', async () => {
    const result = await measurePdfInspection(pdfFixture([[]]), [])
    expect(result.coverage).toBe('complete')
    expect(result.actualPages).toBe(1)
    expect(result.pages[0]).toMatchObject({
      textChars: 0,
      textRows: 0,
      textBandCoverage: 0,
    })
  })

  it('matches typed keys across text chunks and returns paths/page numbers without private values', async () => {
    const result = await measurePdfInspection(
      pdfFixture([
        [
          'Candidate Name',
          'FIRST.LAST@',
          'example.invalid',
          '+86 139-0000-0000',
        ],
        ['Project Alpha'],
      ]),
      [
        { path: 'basics.name', value: 'Candidate Name', kind: 'text' },
        {
          path: 'basics.email',
          value: 'first.last@example.invalid',
          kind: 'email',
        },
        { path: 'basics.phone', value: '+8613900000000', kind: 'phone' },
        { path: 'projects.0.name', value: 'Project Alpha', kind: 'text' },
        {
          path: 'education.0.institution',
          value: 'Missing University',
          kind: 'text',
        },
      ]
    )
    expect(result.keys).toEqual({
      checked: 5,
      total: 5,
      missing: ['education.0.institution'],
      hits: [
        { path: 'basics.name', page: 1 },
        { path: 'basics.email', page: 1 },
        { path: 'basics.phone', page: 1 },
        { path: 'projects.0.name', page: 2 },
      ],
    })
    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain('Candidate Name')
    expect(serialized).not.toContain('Missing University')
    expect(serialized).not.toContain('FIRST.LAST')
  })

  it('keeps actual page count on a page budget failure without inferring missing keys', async () => {
    const result = await measurePdfInspection(
      pdfFixture([['First'], ['Second'], ['Third']]),
      [{ path: 'basics.name', value: 'Third', kind: 'text' }],
      { limits: { maxPages: 2 } }
    )
    expect(result).toMatchObject({
      coverage: 'partial',
      code: 'page_limit_exceeded',
      actualPages: 3,
      pages: [],
      keys: { checked: 0, total: 1, missing: [], hits: [] },
    })
  })

  it('cancels text streaming at a small item budget and never reports truncated evidence as complete', async () => {
    const result = await measurePdfInspection(
      pdfFixture([['First'], ['Second', 'Third']]),
      [
        { path: 'basics.name', value: 'First', kind: 'text' },
        { path: 'projects.0.name', value: 'Absent', kind: 'text' },
      ],
      { limits: { maxItemsPerPage: 1 } }
    )
    expect(result).toMatchObject({
      coverage: 'partial',
      code: 'text_limit_exceeded',
      actualPages: 2,
    })
    expect(result.pages.map((page) => page.page)).toEqual([1])
    expect(result.keys).toEqual({
      checked: 1,
      total: 2,
      missing: [],
      hits: [{ path: 'basics.name', page: 1 }],
    })
  })

  it('respects global text and character budgets across otherwise acceptable pages', async () => {
    const bytes = pdfFixture([['First'], ['Second']])
    const items = await measurePdfInspection(bytes, [], {
      limits: { maxTotalItems: 1 },
    })
    const chars = await measurePdfInspection(bytes, [], {
      limits: { maxCharsPerPage: 2 },
    })
    expect(items).toMatchObject({
      coverage: 'partial',
      code: 'text_limit_exceeded',
    })
    expect(chars).toMatchObject({
      coverage: 'partial',
      code: 'text_limit_exceeded',
    })
  })

  it('bounds per-page and global stream chunks without materializing all text', async () => {
    const many = pdfFixture(
      [Array.from({ length: 250 }, (_, index) => `Chunk evidence ${index}`)],
      false,
      5_000
    )
    const perPage = await measurePdfInspection(many, [], {
      limits: { maxChunksPerPage: 1 },
    })
    const global = await measurePdfInspection(
      pdfFixture([['First'], ['Second']]),
      [],
      { limits: { maxTotalChunks: 1 } }
    )
    expect(perPage).toMatchObject({
      coverage: 'partial',
      code: 'text_limit_exceeded',
      pages: [],
    })
    expect(global).toMatchObject({
      coverage: 'partial',
      code: 'text_limit_exceeded',
    })
    expect(global.pages.map((page) => page.page)).toEqual([1])
  })

  it('destroys a real loading task on in-flight cancellation without leaking raw errors', async () => {
    const controller = new AbortController()
    const pending = measurePdfInspection(
      pdfFixture([['Private candidate'], ['More text']]),
      [],
      { signal: controller.signal }
    )
    controller.abort()
    const result = await pending
    expect(result).toMatchObject({
      coverage: 'not_checked',
      code: 'inspection_cancelled',
      pages: [],
    })
    expect(JSON.stringify(result)).not.toContain('Private')
  })

  it('retains text on rotated pages while marking unsupported density geometry', async () => {
    const result = await measurePdfInspection(
      pdfFixture([['Candidate']], true),
      [{ path: 'basics.name', value: 'Candidate', kind: 'text' }]
    )
    expect(result.coverage).toBe('complete')
    expect(result.keys.hits).toEqual([{ path: 'basics.name', page: 1 }])
    expect(result.pages[0]).toMatchObject({
      geometrySupported: false,
      textRows: 0,
      textBandCoverage: 0,
    })
  })

  it('uses safe not_checked codes for malformed, over-size and already-cancelled inputs', async () => {
    expect(
      await measurePdfInspection(
        Buffer.from('%PDF-1.4\nPrivate broken content'),
        []
      )
    ).toMatchObject({ coverage: 'not_checked', code: 'pdf_invalid', pages: [] })
    expect(
      await measurePdfInspection(Buffer.alloc(MAX_INSPECTION_PDF_BYTES + 1), [])
    ).toMatchObject({ coverage: 'not_checked', code: 'input_limit_exceeded' })
    const controller = new AbortController()
    controller.abort()
    expect(
      await measurePdfInspection(pdfFixture([['Text']]), [], {
        signal: controller.signal,
      })
    ).toMatchObject({ coverage: 'not_checked', code: 'inspection_cancelled' })
  })

  it('rejects ambiguous key metadata without echoing it to the output', async () => {
    const result = await measurePdfInspection(pdfFixture([['Text']]), [
      { path: 'basics.name', value: 'Private A', kind: 'text' },
      { path: 'basics.name', value: 'Private B', kind: 'text' },
    ])
    expect(result).toMatchObject({
      coverage: 'not_checked',
      code: 'input_limit_exceeded',
      keys: { checked: 0, missing: [], hits: [] },
    })
    expect(JSON.stringify(result)).not.toContain('Private')
  })
})
