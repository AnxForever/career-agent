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

import { readdir, readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cases } from '../examples/rag-cases'
import { createBm25Index } from '../src/rag/bm25'
import { chunkDocument } from '../src/rag/chunk'
import {
  evaluateRetrieval,
  evaluateTokenOverlapBaseline,
  formatReport,
} from '../src/rag/eval'
import type { KnowledgeChunk } from '../src/rag/types'

/**
 * Build the teaching corpus from examples/knowledge, then either print the
 * chunk inventory (useful when writing labels) or score BM25 against a
 * bag-of-words baseline.
 */

const knowledgeDir = fileURLToPath(
  new URL('../examples/knowledge/', import.meta.url)
)

async function loadChunks(): Promise<KnowledgeChunk[]> {
  const files = (await readdir(knowledgeDir))
    .filter((file) => extname(file) === '.md')
    .sort()
  const chunks: KnowledgeChunk[] = []
  for (const file of files) {
    const text = await readFile(`${knowledgeDir}/${file}`, 'utf8')
    chunks.push(...chunkDocument(file, text))
  }
  return chunks
}

const chunks = await loadChunks()
const index = createBm25Index(chunks)

if (process.argv.includes('--list')) {
  for (const chunk of chunks) {
    const preview = chunk.text.replace(/\s+/g, ' ').slice(0, 48)
    console.log(
      `${chunk.id}  ${chunk.heading ?? '(preamble)'}  L${chunk.startLine}-${chunk.endLine}  ${preview}`
    )
  }
  console.log(`\n${chunks.length} chunks from ${knowledgeDir}`)
} else {
  const k = 3
  const bm25 = evaluateRetrieval(index, cases, k)
  const baseline = evaluateTokenOverlapBaseline(chunks, cases, k)
  console.log(formatReport(bm25))
  console.log('')
  console.log(formatReport(baseline))
  console.log('')
  console.log(
    `delta recall ${(bm25.recall - baseline.recall).toFixed(3)} · delta mrr ${(bm25.mrr - baseline.mrr).toFixed(3)}`
  )
}
