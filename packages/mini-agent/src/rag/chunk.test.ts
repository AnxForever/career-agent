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

import { describe, expect, it } from 'vitest'

import { chunkDocument } from './chunk'

const document = `# Title
intro line

## First
alpha line

## Second
beta line
`

describe('chunkDocument', () => {
  it('splits on headings and keeps 1-based line ranges', () => {
    const chunks = chunkDocument('doc.md', document)

    expect(chunks.map((chunk) => chunk.heading)).toEqual([
      'Title',
      'First',
      'Second',
    ])
    expect(chunks[0]).toMatchObject({
      id: 'doc.md#0',
      startLine: 1,
      endLine: 3,
    })
    expect(chunks[1]).toMatchObject({ startLine: 4, endLine: 6 })
    expect(chunks[2]).toMatchObject({ startLine: 7, endLine: 9 })
  })

  it('drops a heading that has no body of its own', () => {
    const chunks = chunkDocument('doc.md', '# Title\n\n## First\ncontent\n')

    expect(chunks).toHaveLength(1)
    expect(chunks[0]?.heading).toBe('First')
    expect(chunks[0]?.text).toContain('content')
  })

  it('returns no chunks for empty input', () => {
    expect(chunkDocument('empty.md', '')).toEqual([])
    expect(chunkDocument('blank.md', '\n\n \n')).toEqual([])
  })

  it('hard-splits a single line longer than the cap', () => {
    const chunks = chunkDocument('long.md', 'x'.repeat(1300), {
      maxChars: 600,
    })

    expect(chunks).toHaveLength(3)
    expect(chunks.every((chunk) => chunk.text.length <= 600)).toBe(true)
    expect(chunks.every((chunk) => chunk.startLine === 1)).toBe(true)
    expect(chunks.map((chunk) => chunk.text).join('')).toBe('x'.repeat(1300))
  })

  it('normalises CRLF without shifting line numbers', () => {
    const chunks = chunkDocument(
      'crlf.md',
      '# Title\r\n\r\n## Section\r\nbody\r\n'
    )

    expect(chunks).toHaveLength(1)
    expect(chunks[0]).toMatchObject({
      heading: 'Section',
      startLine: 3,
      endLine: 5,
    })
  })

  it('rejects a non-positive cap', () => {
    expect(() => chunkDocument('doc.md', 'body', { maxChars: 0 })).toThrow(
      /maxChars/
    )
  })
})
