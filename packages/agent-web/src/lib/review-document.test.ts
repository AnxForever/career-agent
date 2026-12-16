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
import { parse, stringify } from 'yaml'
import {
  readRewriteTarget,
  reorderReviewSections,
  replaceRewriteTarget,
  reviewDocument,
} from '@/lib/review-document'

describe('resume chapter ordering', () => {
  const document = {
    content: {
      basics: { name: 'Demo' },
      education: [],
      projects: [{ name: 'API', startDate: '2024', summary: 'Original facts' }],
    },
  }
  it('updates all output layouts without changing any candidate facts', () => {
    const yaml = stringify(document)
    const order = ['projects', 'basics', 'education']
    const changed = parse(reorderReviewSections(yaml, order))
    expect(changed.content).toEqual(document.content)
    expect(changed.layouts.map((layout) => layout.sections.order)).toEqual([
      order,
      order,
    ])
    expect(reviewDocument(stringify(changed))?.sections).toEqual(order)
  })
  it('rejects malformed YAML and incomplete or duplicate section permutations', () => {
    expect(reviewDocument('content: [')).toBeNull()
    expect(() =>
      reorderReviewSections(stringify(document), ['projects', 'projects'])
    ).toThrow('章节顺序无效')
  })
})

describe('paragraph rewrite targets', () => {
  const document = {
    content: {
      basics: { name: 'Demo', summary: 'Profile summary.' },
      work: [
        {
          name: 'Northwind',
          summary: 'Improved reliability.',
          description: 'Owned the API service.',
        },
      ],
      projects: [
        {
          name: 'Compiler',
          summary: 'Built a compiler.',
          description: 'Implemented parsing and rendering.',
        },
      ],
      education: [{ institution: 'Example University', summary: 'Research.' }],
    },
    layouts: [{ engine: 'html', advanced: { fontSize: 10 } }],
  }

  it('reads only the supported summary and description fields', () => {
    const yaml = stringify(document)
    expect(readRewriteTarget(yaml, '/content/basics/summary')).toBe(
      'Profile summary.'
    )
    expect(readRewriteTarget(yaml, '/content/work/0/summary')).toBe(
      'Improved reliability.'
    )
    expect(readRewriteTarget(yaml, '/content/work/0/description')).toBeNull()
    expect(readRewriteTarget(yaml, '/content/projects/0/summary')).toBe(
      'Built a compiler.'
    )
    expect(readRewriteTarget(yaml, '/content/projects/0/description')).toBe(
      'Implemented parsing and rendering.'
    )
    expect(readRewriteTarget(yaml, '/content/education/0/summary')).toBeNull()
    expect(readRewriteTarget(yaml, '/layouts/0/advanced/fontSize')).toBeNull()
    expect(readRewriteTarget(yaml, '/content/work/00/summary')).toBeNull()
  })

  it('replaces the selected prose while preserving every unrelated field', () => {
    const result = replaceRewriteTarget(
      stringify(document),
      '/content/projects/0/summary',
      'Built a compiler.',
      'Designed and shipped a compiler used by 4 teams.'
    )
    expect(result.kind).toBe('updated')
    if (result.kind !== 'updated') return
    const updated = parse(result.yaml)
    expect(updated.content.projects[0].summary).toBe(
      'Designed and shipped a compiler used by 4 teams.'
    )
    expect(updated.content.projects[0].description).toBe(
      document.content.projects[0].description
    )
    expect(updated.content.work).toEqual(document.content.work)
    expect(updated.content.education).toEqual(document.content.education)
    expect(updated.layouts).toEqual(document.layouts)
  })

  it('does not apply a response to changed, unsupported, or malformed source', () => {
    const yaml = stringify(document)
    expect(
      replaceRewriteTarget(
        yaml,
        '/content/work/0/summary',
        'Old summary.',
        'Replacement.'
      )
    ).toEqual({ kind: 'stale' })
    expect(
      replaceRewriteTarget(
        yaml,
        '/content/work/0/name',
        'Northwind',
        'Another company'
      )
    ).toEqual({ kind: 'unsupported_target' })
    expect(
      replaceRewriteTarget('content: [', '/content/basics/summary', '', 'Text')
    ).toEqual({ kind: 'invalid_document' })
  })

  it('allows an empty target to receive a suggestion and removes it on undo', () => {
    const yaml = stringify({
      content: { basics: { name: 'Demo', summary: '' }, projects: [] },
    })
    const applied = replaceRewriteTarget(
      yaml,
      '/content/basics/summary',
      '',
      'A grounded profile summary.'
    )
    expect(applied.kind).toBe('updated')
    if (applied.kind !== 'updated') return
    const undone = replaceRewriteTarget(
      applied.yaml,
      '/content/basics/summary',
      'A grounded profile summary.',
      ''
    )
    expect(undone.kind).toBe('updated')
    if (undone.kind !== 'updated') return
    expect(readRewriteTarget(undone.yaml, '/content/basics/summary')).toBe('')
  })
})
