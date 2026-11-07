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

import type { Bm25Index } from './bm25'
import {
  evaluateRetrieval,
  evaluateTokenOverlapBaseline,
  formatReport,
  type RetrievalCase,
} from './eval'
import type { KnowledgeChunk, RetrievalHit } from './types'

function knowledge(id: string, text: string): KnowledgeChunk {
  return {
    id,
    docId: id.split('#')[0] ?? id,
    heading: null,
    text,
    startLine: 1,
    endLine: 2,
  }
}

function fakeIndex(answers: Record<string, string[]>): Bm25Index {
  return {
    size: 3,
    chunks: [],
    averageLength: 0,
    search(query: string, k = 5): RetrievalHit[] {
      return (answers[query] ?? [])
        .slice(0, k)
        .map((id) => ({ chunk: knowledge(id, ''), score: 1 }))
    },
  }
}

const cases: RetrievalCase[] = [
  { query: 'first', expectedChunkIds: ['a#0'] },
  { query: 'second', expectedChunkIds: ['b#0'] },
]

describe('evaluateRetrieval', () => {
  it('computes recall and mean reciprocal rank', () => {
    const index = fakeIndex({
      first: ['a#0', 'b#0'],
      second: ['c#0', 'b#0'],
    })

    const report = evaluateRetrieval(index, cases, 3)

    expect(report.recall).toBe(1)
    expect(report.mrr).toBeCloseTo(0.75)
    expect(report.results.map((result) => result.rank)).toEqual([1, 2])
  })

  it('accepts any of the labelled chunks', () => {
    const index = fakeIndex({ q: ['x#0', 'y#0'] })

    const report = evaluateRetrieval(
      index,
      [{ query: 'q', expectedChunkIds: ['y#0', 'z#0'] }],
      2
    )

    expect(report.results[0]?.rank).toBe(2)
    expect(report.recall).toBe(1)
  })

  it('records a miss when nothing matches', () => {
    const index = fakeIndex({ q: ['x#0'] })

    const report = evaluateRetrieval(
      index,
      [{ query: 'q', expectedChunkIds: ['nope#0'] }],
      3
    )

    expect(report.results[0]?.rank).toBeNull()
    expect(report.recall).toBe(0)
    expect(report.mrr).toBe(0)
  })

  it('returns zeroed metrics for an empty case set', () => {
    expect(evaluateRetrieval(fakeIndex({}), [], 3)).toMatchObject({
      recall: 0,
      mrr: 0,
      caseCount: 0,
    })
  })

  it('formats a readable report', () => {
    const text = formatReport(
      evaluateRetrieval(
        fakeIndex({ first: ['a#0'] }),
        [cases[0] as RetrievalCase],
        3
      )
    )

    expect(text).toContain('Recall@3 100.0%')
    expect(text).toContain('rank 1')
  })
})

describe('evaluateTokenOverlapBaseline', () => {
  it('prefers the chunk that covers more query terms', () => {
    const chunks = [
      knowledge('full.md#0', '预算控制是硬约束'),
      knowledge('partial.md#0', '预算只是一个词'),
    ]

    const report = evaluateTokenOverlapBaseline(
      chunks,
      [{ query: '预算控制', expectedChunkIds: ['full.md#0'] }],
      2
    )

    expect(report.results[0]?.retrievedChunkIds[0]).toBe('full.md#0')
    expect(report.recall).toBe(1)
  })
})
