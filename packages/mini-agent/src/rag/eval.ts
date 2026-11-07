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

import type { Bm25Index } from './bm25'
import { tokenize } from './bm25'
import type { KnowledgeChunk } from './types'

/**
 * Retrieval evaluation: a labelled query set is the only honest way to say a
 * retriever improved. Recall@k answers "did we find it at all"; MRR answers
 * "how high did it rank".
 */

export interface RetrievalCase {
  query: string
  /** One or more acceptable chunks; any of them counts as a hit. */
  expectedChunkIds: readonly string[]
}

export interface CaseResult {
  query: string
  expectedChunkIds: readonly string[]
  retrievedChunkIds: string[]
  /** 1-based rank of the first expected chunk, or null. */
  rank: number | null
  reciprocalRank: number
}

export interface RetrievalReport {
  strategy: string
  k: number
  caseCount: number
  /** Share of queries with at least one expected chunk in the top k. */
  recall: number
  /** Mean of 1/rank; 0 when nothing was found. */
  mrr: number
  results: CaseResult[]
}

export function evaluateRetrieval(
  index: Bm25Index,
  cases: readonly RetrievalCase[],
  k = 3
): RetrievalReport {
  return scoreCases('bm25', cases, k, (query) =>
    index.search(query, k).map((hit) => hit.chunk.id)
  )
}

export function evaluateTokenOverlapBaseline(
  chunks: readonly KnowledgeChunk[],
  cases: readonly RetrievalCase[],
  k = 3
): RetrievalReport {
  // A plain bag-of-words retriever: count matching query terms per chunk, no
  // IDF and no length normalisation. This isolates what BM25's weighting adds.
  const chunkTerms = chunks.map(
    (chunk) => new Set(tokenize(`${chunk.heading ?? ''} ${chunk.text}`))
  )
  return scoreCases('token-overlap-baseline', cases, k, (query) => {
    const terms = new Set(tokenize(query))
    return chunks
      .map((chunk, index) => {
        const haystack = chunkTerms[index] as Set<string>
        let score = 0
        for (const term of terms) if (haystack.has(term)) score += 1
        return { chunk, score }
      })
      .filter((entry) => entry.score > 0)
      .sort((left, right) => {
        if (right.score !== left.score) return right.score - left.score
        return left.chunk.id.localeCompare(right.chunk.id)
      })
      .slice(0, Math.max(0, Math.floor(k)))
      .map((entry) => entry.chunk.id)
  })
}

export function formatReport(report: RetrievalReport): string {
  const lines = [
    `${report.strategy} · Recall@${report.k} ${(report.recall * 100).toFixed(1)}% · MRR ${report.mrr.toFixed(3)} · ${report.caseCount} cases`,
  ]
  for (const result of report.results) {
    const mark = result.rank === null ? 'MISS' : `rank ${result.rank}`
    lines.push(`- ${mark}  ${result.query}`)
  }
  return lines.join('\n')
}

function scoreCases(
  strategy: string,
  cases: readonly RetrievalCase[],
  k: number,
  retrieve: (query: string) => string[]
): RetrievalReport {
  const limit = Math.max(0, Math.floor(k))
  const results = cases.map((testCase): CaseResult => {
    const retrievedChunkIds = retrieve(testCase.query)
    const rank = firstRank(retrievedChunkIds, testCase.expectedChunkIds)
    return {
      query: testCase.query,
      expectedChunkIds: testCase.expectedChunkIds,
      retrievedChunkIds,
      rank,
      reciprocalRank: rank === null ? 0 : 1 / rank,
    }
  })
  const recall =
    results.length === 0
      ? 0
      : results.filter((result) => result.rank !== null).length / results.length
  const mrr =
    results.length === 0
      ? 0
      : results.reduce((sum, result) => sum + result.reciprocalRank, 0) /
        results.length
  return {
    strategy,
    k: limit,
    caseCount: results.length,
    recall,
    mrr,
    results,
  }
}

function firstRank(
  retrieved: readonly string[],
  expected: readonly string[]
): number | null {
  const wanted = new Set(expected)
  for (let index = 0; index < retrieved.length; index += 1) {
    const id = retrieved[index]
    if (id !== undefined && wanted.has(id)) return index + 1
  }
  return null
}
