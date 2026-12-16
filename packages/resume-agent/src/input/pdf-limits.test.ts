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

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { extractArtifact } from './artifacts'

const pdf = vi.hoisted(() => ({
  numPages: 101,
  getPage: vi.fn(async () => ({
    getTextContent: async () => ({ items: [{ str: 'Complete source page.' }] }),
  })),
  cleanup: vi.fn(),
}))
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  getDocument: () => ({ promise: Promise.resolve(pdf) }),
}))

beforeEach(() => {
  pdf.numPages = 101
  pdf.getPage.mockClear()
  pdf.cleanup.mockClear()
})

describe('PDF material work budget', () => {
  it('rejects an over-budget PDF before extracting any page, with a useful split-file instruction', async () => {
    const buffer = await readFile(join(__dirname, 'fixtures', 'text.pdf'))
    await expect(
      extractArtifact({
        filename: 'portfolio.pdf',
        contentBase64: buffer.toString('base64'),
      })
    ).rejects.toMatchObject({
      code: 'document_limit_exceeded',
      message: expect.stringContaining('100'),
    })
    expect(pdf.getPage).not.toHaveBeenCalled()
    expect(pdf.cleanup).toHaveBeenCalledTimes(1)
  })

  it('accepts exactly the page limit and keeps the last page rather than silently clipping it', async () => {
    pdf.numPages = 100
    const buffer = await readFile(join(__dirname, 'fixtures', 'text.pdf'))
    const result = await extractArtifact({
      filename: 'portfolio.pdf',
      contentBase64: buffer.toString('base64'),
    })
    expect(pdf.getPage).toHaveBeenCalledTimes(100)
    expect(pdf.getPage).toHaveBeenLastCalledWith(100)
    expect(result.text?.split('\n\n')).toHaveLength(100)
    expect(pdf.cleanup).toHaveBeenCalledTimes(1)
  })
})
