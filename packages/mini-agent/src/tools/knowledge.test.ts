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

import { createBm25Index } from '../rag/bm25'
import type { KnowledgeChunk } from '../rag/types'
import { ToolRegistry } from '../tools'
import { createSearchKnowledgeTool, formatHits } from './knowledge'

const chunks: KnowledgeChunk[] = [
  {
    id: 'budget.md#0',
    docId: 'budget.md',
    heading: '预算',
    text: '最大步数与工具调用次数是硬约束。',
    startLine: 3,
    endLine: 8,
  },
  {
    id: 'tokenizer.md#0',
    docId: 'tokenizer.md',
    heading: '分词',
    text: '中文用字符二元组切分。',
    startLine: 9,
    endLine: 14,
  },
]

describe('formatHits', () => {
  it('renders the citation header and score', () => {
    const index = createBm25Index(chunks)
    const text = formatHits(index.search('预算', 1))

    expect(text).toMatch(/^\[budget\.md:3-8\] \(score \d+\.\d{2}\)\n/)
    expect(text).toContain('最大步数')
  })

  it('says so when nothing matches', () => {
    expect(formatHits([])).toContain('No knowledge chunk matched')
  })
})

describe('createSearchKnowledgeTool', () => {
  it('searches the index it was built with', async () => {
    const tool = createSearchKnowledgeTool(createBm25Index(chunks))

    const text = await tool.execute({ query: '中文分词', topK: 1 })

    expect(text).toContain('[tokenizer.md:9-14]')
  })

  it('is validated by the registry, including the topK bound', async () => {
    const registry = new ToolRegistry().register(
      createSearchKnowledgeTool(createBm25Index(chunks))
    )
    const observation = await registry.invoke({
      id: 'call-1',
      name: 'search_knowledge',
      arguments: JSON.stringify({ query: '预算', topK: 99 }),
    })

    expect(observation.ok).toBe(false)
    expect(observation.content).toContain('topK')
  })

  it('returns a usable observation for a normal call', async () => {
    const registry = new ToolRegistry().register(
      createSearchKnowledgeTool(createBm25Index(chunks))
    )
    const observation = await registry.invoke({
      id: 'call-2',
      name: 'search_knowledge',
      arguments: JSON.stringify({ query: '预算' }),
    })

    expect(observation.ok).toBe(true)
    expect(observation.content).toContain('[budget.md:3-8]')
  })
})
