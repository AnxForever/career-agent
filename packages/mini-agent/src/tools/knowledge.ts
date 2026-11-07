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

import { z } from 'zod'

import type { ToolDefinition } from '../contracts'
import type { Bm25Index } from '../rag/bm25'
import { DEFAULT_TOP_K } from '../rag/bm25'
import type { RetrievalHit } from '../rag/types'

/**
 * The retrieval tool. Observations carry a citation header the prompt can
 * ask the model to repeat, so an answer can be traced back to a document and
 * line range instead of trusting the model's memory.
 */

const searchKnowledgeParameters = z.object({
  query: z.string().min(1).max(200).describe('What to look up'),
  topK: z
    .number()
    .int()
    .min(1)
    .max(10)
    .default(DEFAULT_TOP_K)
    .describe('Number of chunks to return'),
})

export type SearchKnowledgeInput = z.output<typeof searchKnowledgeParameters>

export function formatHits(hits: readonly RetrievalHit[]): string {
  if (hits.length === 0) {
    return 'No knowledge chunk matched this query. Try different keywords.'
  }
  return hits
    .map(
      ({ chunk, score }) =>
        `[${chunk.docId}:${chunk.startLine}-${chunk.endLine}] (score ${score.toFixed(2)})\n${chunk.text}`
    )
    .join('\n\n---\n\n')
}

export function createSearchKnowledgeTool(
  index: Bm25Index
): ToolDefinition<typeof searchKnowledgeParameters> {
  return {
    name: 'search_knowledge',
    description:
      'Search the local knowledge base. Returns chunks prefixed with ' +
      '[docId:startLine-endLine]. Cite those headers in the answer; do not ' +
      'invent a citation that is not in the observation.',
    parameters: searchKnowledgeParameters,
    execute: (input) => formatHits(index.search(input.query, input.topK)),
  }
}
