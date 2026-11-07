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

import { createBm25Index, tokenize } from './bm25'
import type { KnowledgeChunk } from './types'

function chunk(id: string, heading: string, text: string): KnowledgeChunk {
  return {
    id,
    docId: id.split('#')[0] ?? id,
    heading,
    text,
    startLine: 1,
    endLine: 2,
  }
}

const chunks = [
  chunk('budget.md#0', '预算', '最大步数与工具调用次数是硬约束'),
  chunk(
    'tokenizer.md#0',
    '分词',
    '中文用字符二元组，例如预算控制切成预算、算控、控制'
  ),
  chunk('english.md#0', 'Ranking', 'BM25 ranks documents by term frequency'),
]

describe('tokenize', () => {
  it('emits CJK bigrams and lowercase ASCII words', () => {
    expect(tokenize('预算控制 BM25 Ranking')).toEqual([
      '预算',
      '算控',
      '控制',
      'bm25',
      'ranking',
    ])
  })

  it('keeps a single CJK character as a token', () => {
    expect(tokenize('词')).toEqual(['词'])
  })
})

describe('createBm25Index', () => {
  it('ranks the chunk that matches the query terms first', () => {
    const index = createBm25Index(chunks)
    const hits = index.search('中文分词', 3)

    expect(hits[0]?.chunk.id).toBe('tokenizer.md#0')
    expect(hits.length).toBeGreaterThan(0)
  })

  it('ignores ASCII case', () => {
    const index = createBm25Index(chunks)

    expect(index.search('RANKING')[0]?.chunk.id).toBe('english.md#0')
  })

  it('honours the result limit', () => {
    const index = createBm25Index(chunks)

    expect(index.search('预算 分词 ranking', 1)).toHaveLength(1)
    expect(index.search('预算 分词 ranking', 0)).toEqual([])
  })

  it('returns nothing for an empty query or an empty index', () => {
    expect(createBm25Index(chunks).search('', 3)).toEqual([])
    expect(createBm25Index([]).search('anything', 3)).toEqual([])
  })

  it('scores the heading as part of the chunk', () => {
    const index = createBm25Index([
      chunk('a.md#0', '预算控制', '无关正文'),
      chunk('b.md#0', '其他', '预算只是正文里的一个词'),
    ])

    expect(index.search('预算控制')[0]?.chunk.id).toBe('a.md#0')
  })
})
