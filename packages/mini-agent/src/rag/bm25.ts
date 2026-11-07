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

import type { KnowledgeChunk, RetrievalHit } from './types'

/**
 * Deterministic BM25 over chunks.
 *
 * ASCII text is split on word boundaries. CJK has no spaces, so a run of CJK
 * characters is indexed as character bigrams ("预算控制" -> 预算, 算控, 控制).
 * This keeps the index dependency-free and explainable; a dictionary
 * tokenizer or embeddings can be compared later on the same labelled set.
 */

export interface Bm25Options {
  /** Term-frequency saturation. */
  k1?: number
  /** Length normalisation. */
  b?: number
}

export interface Bm25Index {
  readonly size: number
  readonly chunks: readonly KnowledgeChunk[]
  readonly averageLength: number
  search(query: string, k?: number): RetrievalHit[]
}

interface Posting {
  chunkIndex: number
  termFrequency: number
}

const DEFAULT_K1 = 1.2
const DEFAULT_B = 0.75
export const DEFAULT_TOP_K = 5

const ASCII_WORD = /[a-z0-9]/
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/

export function tokenize(text: string): string[] {
  const tokens: string[] = []
  let word = ''
  let run: string[] = []

  const flushWord = (): void => {
    if (word.length > 0) tokens.push(word)
    word = ''
  }
  const flushRun = (): void => {
    if (run.length === 1) tokens.push(run[0] as string)
    for (let index = 0; index + 1 < run.length; index += 1) {
      tokens.push(`${run[index]}${run[index + 1]}`)
    }
    run = []
  }

  for (const char of text.toLowerCase()) {
    if (ASCII_WORD.test(char)) {
      flushRun()
      word += char
      continue
    }
    if (CJK.test(char)) {
      flushWord()
      run.push(char)
      continue
    }
    flushWord()
    flushRun()
  }
  flushWord()
  flushRun()
  return tokens
}

export function createBm25Index(
  chunks: readonly KnowledgeChunk[],
  options: Bm25Options = {}
): Bm25Index {
  const k1 = options.k1 ?? DEFAULT_K1
  const b = options.b ?? DEFAULT_B
  const lengths: number[] = []
  const postings = new Map<string, Posting[]>()

  chunks.forEach((chunk, chunkIndex) => {
    const tokens = tokenize(`${chunk.heading ?? ''} ${chunk.text}`)
    lengths.push(tokens.length)
    const frequencies = new Map<string, number>()
    for (const token of tokens) {
      frequencies.set(token, (frequencies.get(token) ?? 0) + 1)
    }
    for (const [term, termFrequency] of frequencies) {
      const list = postings.get(term)
      if (list) list.push({ chunkIndex, termFrequency })
      else postings.set(term, [{ chunkIndex, termFrequency }])
    }
  })

  const total = chunks.length
  const averageLength =
    total === 0 ? 0 : lengths.reduce((sum, value) => sum + value, 0) / total

  return {
    size: total,
    chunks,
    averageLength,
    search(query: string, k: number = DEFAULT_TOP_K): RetrievalHit[] {
      if (total === 0) return []
      const limit = Math.max(0, Math.floor(k))
      if (limit === 0) return []
      const terms = new Set(tokenize(query))
      if (terms.size === 0) return []

      const scores = new Map<number, number>()
      for (const term of terms) {
        const list = postings.get(term)
        if (!list) continue
        const documentFrequency = list.length
        const idf = Math.log(
          1 + (total - documentFrequency + 0.5) / (documentFrequency + 0.5)
        )
        for (const { chunkIndex, termFrequency } of list) {
          const length = lengths[chunkIndex] ?? 0
          const normalisation =
            averageLength === 0 ? 1 : 1 - b + (b * length) / averageLength
          const score =
            idf *
            ((termFrequency * (k1 + 1)) / (termFrequency + k1 * normalisation))
          scores.set(chunkIndex, (scores.get(chunkIndex) ?? 0) + score)
        }
      }

      return [...scores.entries()]
        .filter(([, score]) => score > 0)
        .sort((left, right) => {
          if (right[1] !== left[1]) return right[1] - left[1]
          return (chunks[left[0]]?.id ?? '').localeCompare(
            chunks[right[0]]?.id ?? ''
          )
        })
        .slice(0, limit)
        .map(([chunkIndex, score]) => ({
          chunk: chunks[chunkIndex] as KnowledgeChunk,
          score,
        }))
    },
  }
}
