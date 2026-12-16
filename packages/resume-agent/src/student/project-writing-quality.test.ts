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

import { findProjectWritingOverlap } from './project-writing-quality'

const responsibility =
  '使用 Python 和 SQLite 整理公开资料并记录每份文件的原始来源'

function overlap(description: string, summary: string) {
  return findProjectWritingOverlap({
    name: '资料助手',
    description,
    summary,
    keywords: 'Python, SQLite',
  })
}

describe('high-confidence project writing overlap', () => {
  it('locates a complete responsibility repeated from background into a bullet', () => {
    expect(
      overlap(`个人项目，${responsibility}。`, `- ${responsibility}。`)
    ).toBe(responsibility)
  })

  it('finds a complete repeated clause alongside additional responsibilities', () => {
    expect(
      overlap(
        `${responsibility}，提供关键词查询。`,
        `• ${responsibility}。\n• 提供关键词查询。`
      )
    ).toBe(responsibility)
  })

  it('matches the same statement despite list, whitespace, case and punctuation', () => {
    expect(
      overlap(
        'Implemented interactive search screens and handled empty results using React.',
        '* implemented  interactive search screens, and handled empty results using react!'
      )
    ).not.toBeNull()
  })

  it('checks containment in either field without mutating the input', () => {
    const project = {
      name: '资料助手',
      description: responsibility,
      summary: `课程任务，${responsibility}，另行整理项目说明。`,
    }
    const before = structuredClone(project)

    expect(findProjectWritingOverlap(project)).toBe(responsibility)
    expect(project).toEqual(before)
  })

  it.each([
    ['', responsibility],
    [responsibility, ''],
    ['课程团队项目，我负责搜索页面。', '- 使用 React 实现搜索页面。'],
    ['基于 React 的课程项目。', '- 使用 React 完成任务列表与状态筛选。'],
    ['负责前端开发。', '- 负责前端开发。'],
  ])(
    'allows empty fields, shared technologies and short phrases (%s)',
    (description, summary) => {
      expect(overlap(description, summary)).toBeNull()
    }
  )

  it('does not treat a long repeated project name as a responsibility', () => {
    const name = '校园公开文档资料检索与整理辅助平台'

    expect(
      findProjectWritingOverlap({
        name,
        description: name,
        summary: `- ${name}`,
      })
    ).toBeNull()
  })

  it('does not treat long technology lists as prose', () => {
    const technologies =
      'Python, React, TypeScript, SQLite, Java, C++, C#, .NET'

    expect(overlap(technologies, technologies)).toBeNull()
    expect(
      findProjectWritingOverlap({
        name: 'Custom tool',
        keywords: 'Alpha, Bravo, Charlie, Delta, Echo, Foxtrot, Golf',
        description: 'Alpha Bravo Charlie Delta Echo Foxtrot Golf',
        summary: '- Alpha Bravo Charlie Delta Echo Foxtrot Golf',
      })
    ).toBeNull()
  })

  it.each([
    ['Java', 'JavaScript'],
    ['API', 'GraphQLAPI'],
    ['C++', 'C#'],
    ['C++', 'C'],
    ['.NET', 'NET'],
  ])(
    'preserves technology and word boundaries for %s versus %s',
    (before, after) => {
      expect(
        overlap(
          `Implemented interactive search screens and robust empty result states using ${before}.`,
          `- Implemented interactive search screens and robust empty result states using ${after}.`
        )
      ).toBeNull()
    }
  )

  it.each([
    [`未${responsibility}`, responsibility],
    [responsibility, `尚未${responsibility}`],
    [
      'Never implemented interactive search screens and robust empty result states.',
      'Implemented interactive search screens and robust empty result states.',
    ],
    [
      '为公开文档资料整理并核对了 200 条文件来源记录。',
      '- 为公开文档资料整理并核对了 20 条文件来源记录。',
    ],
    [
      'Processed 50% of the public documents and recorded their original sources.',
      'Processed 50 of the public documents and recorded their original sources.',
    ],
  ])(
    'does not erase negation or changed numeric claims (%s)',
    (description, summary) => {
      expect(overlap(description, summary)).toBeNull()
    }
  )

  it('does not infer semantic duplication from a paraphrase', () => {
    expect(
      overlap(
        '使用 Python 整理公开资料并记录每份文件的原始来源。',
        '- 利用 Python 对公开文档进行归档，同时保留对应的出处信息。'
      )
    ).toBeNull()
  })
})
