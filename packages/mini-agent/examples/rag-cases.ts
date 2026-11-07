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

import type { RetrievalCase } from '../src/rag/eval'

/**
 * Labelled queries for the teaching corpus in examples/knowledge.
 * Each query names every chunk that could reasonably answer it.
 */
export const cases: RetrievalCase[] = [
  { query: '模型为什么需要循环', expectedChunkIds: ['agent-loop.md#0'] },
  { query: '最大步数限制是什么', expectedChunkIds: ['agent-loop.md#1'] },
  {
    query: 'completed 和预算耗尽有什么区别',
    expectedChunkIds: ['agent-loop.md#2'],
  },
  {
    query: '工具结果怎么回填给模型',
    expectedChunkIds: ['agent-loop.md#3'],
  },
  { query: '工具参数用什么描述', expectedChunkIds: ['tool-design.md#0'] },
  {
    query: '工具失败会不会中断循环',
    expectedChunkIds: ['tool-design.md#1'],
  },
  { query: '调用超时怎么处理', expectedChunkIds: ['tool-design.md#2'] },
  {
    query: '文件读取如何防止越界',
    expectedChunkIds: ['tool-design.md#3'],
  },
  { query: '为什么按标题切分文档', expectedChunkIds: ['rag-basics.md#0'] },
  { query: '中文分词怎么做', expectedChunkIds: ['rag-basics.md#1'] },
  { query: '引用格式是什么', expectedChunkIds: ['rag-basics.md#2'] },
  { query: 'Recall@k 是什么意思', expectedChunkIds: ['rag-basics.md#3'] },
  { query: '未知工具会返回什么', expectedChunkIds: ['tool-design.md#1'] },
  { query: 'MRR 衡量什么', expectedChunkIds: ['rag-basics.md#3'] },
  {
    query: '观测为什么要截断',
    expectedChunkIds: ['agent-loop.md#3', 'tool-design.md#2'],
  },
]
