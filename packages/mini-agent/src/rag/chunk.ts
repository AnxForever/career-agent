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

import type { KnowledgeChunk } from './types'

/**
 * Split a Markdown document into retrievable chunks.
 *
 * Headings are the author's own semantic boundaries, so they start a new
 * chunk. Line numbers are kept because the model's citations must point at
 * something a human can open and verify.
 */

export interface ChunkOptions {
  /** Hard cap for one chunk; a single longer line is split at this size. */
  maxChars?: number
}

const DEFAULT_MAX_CHARS = 600

const HEADING = /^(#{1,6})\s+(.+?)\s*$/

export function chunkDocument(
  docId: string,
  text: string,
  options: ChunkOptions = {}
): KnowledgeChunk[] {
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS
  if (!Number.isFinite(maxChars) || maxChars < 1) {
    throw new Error('maxChars must be a positive number')
  }

  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const chunks: KnowledgeChunk[] = []
  let heading: string | null = null
  let body: string[] = []
  let startLine = 1

  const flush = (endLine: number): void => {
    const value = body.join('\n').trim()
    if (value.length === 0) {
      body = []
      return
    }
    const contentLines = body.filter((line) => line.trim().length > 0)
    // A heading with no body yet is not a useful result on its own: its text
    // is repeated in the `heading` field of the next chunk.
    if (contentLines.length === 1 && HEADING.test(contentLines[0] ?? '')) {
      body = []
      return
    }
    chunks.push({
      id: `${docId}#${chunks.length}`,
      docId,
      heading,
      text: value,
      startLine,
      endLine,
    })
    body = []
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const lineNumber = index + 1
    const match = HEADING.exec(line)

    if (match) {
      flush(lineNumber - 1)
      heading = match[2] ?? null
      startLine = lineNumber
      body = [line]
      continue
    }

    const candidate = [...body, line].join('\n')
    if (body.length > 0 && candidate.length > maxChars) {
      flush(lineNumber - 1)
      startLine = lineNumber
      body = []
    }

    if (body.length === 0) startLine = lineNumber
    for (const piece of splitLongLine(line, maxChars)) {
      body.push(piece)
      if (body.join('\n').length >= maxChars) flush(lineNumber)
    }
  }

  flush(lines.length)
  return chunks
}

function splitLongLine(line: string, maxChars: number): string[] {
  if (line.length <= maxChars) return [line]
  const pieces: string[] = []
  for (let offset = 0; offset < line.length; offset += maxChars) {
    pieces.push(line.slice(offset, offset + maxChars))
  }
  return pieces
}
