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
import { createReviewStore } from '@/lib/review-store'

describe('private per-workspace review state', () => {
  it('keeps unsaved personal material isolated and never changes the saved baseline', () => {
    const first = createReviewStore('original-one')
    const second = createReviewStore('original-two')
    first.getState().edit('private-draft')
    expect(first.getState().draft).toBe('private-draft')
    expect(first.getState().saved).toBe('original-one')
    expect(second.getState().draft).toBe('original-two')
    expect(first.getState().confirmed).toBe(false)
  })
})

describe('paragraph rewrite lifecycle', () => {
  const source = {
    content: {
      basics: { name: 'Demo', summary: 'Original profile summary.' },
      work: [{ name: 'Northwind', summary: 'Original work summary.' }],
      projects: [
        { name: 'Compiler', description: 'Original project description.' },
      ],
    },
  }
  const yaml = stringify(source)
  function readyStore(path = '/content/basics/summary') {
    const store = createReviewStore(yaml, 'run-1')
    const target = {
      path: path as '/content/basics/summary',
      label:
        path === '/content/work/0/summary'
          ? '工作经历'
          : path === '/content/projects/0/description'
            ? '项目描述'
            : '个人简介',
      originalText:
        path === '/content/work/0/summary'
          ? 'Original work summary.'
          : path === '/content/projects/0/description'
            ? 'Original project description.'
            : 'Original profile summary.',
    }
    store.getState().selectRewriteTarget(target)
    store.getState().setRewriteInstruction('Emphasize the outcome.')
    const ticket = store.getState().beginRewrite()
    if (!ticket) throw new Error('Expected a rewrite request ticket')
    store.getState().resolveRewrite(ticket, {
      targetPath: path,
      originalText: target.originalText,
      suggestedText: 'Led a measured reliability improvement.',
      explanation: 'Makes the result easier to scan.',
      evidenceIds: ['candidate.projects.0'],
      warnings: [],
    })
    return { store, ticket }
  }

  it('ignores late results after document edits or version switches', () => {
    const store = createReviewStore(yaml, 'run-1')
    store.getState().selectRewriteTarget({
      path: '/content/basics/summary',
      label: '个人简介',
      originalText: 'Original profile summary.',
    })
    store.getState().setRewriteInstruction('Focus on delivery.')
    const editedTicket = store.getState().beginRewrite()
    if (!editedTicket) throw new Error('Expected a rewrite request ticket')
    store.getState().edit(
      stringify({
        ...source,
        content: {
          ...source.content,
          basics: { ...source.content.basics, name: 'Edited Candidate' },
        },
      })
    )
    expect(
      store.getState().resolveRewrite(editedTicket, {
        targetPath: editedTicket.targetPath,
        originalText: editedTicket.originalText,
        suggestedText: 'Late result must not win.',
        explanation: '',
        evidenceIds: [],
        warnings: [],
      })
    ).toBe(false)
    expect(store.getState().rewrite.status).toBe('editing')

    store.getState().setRewriteInstruction('Focus on delivery.')
    const switchedTicket = store.getState().beginRewrite()
    if (!switchedTicket) throw new Error('Expected a rewrite request ticket')
    store.getState().open('user-2', yaml)
    expect(
      store.getState().resolveRewrite(switchedTicket, {
        targetPath: switchedTicket.targetPath,
        originalText: switchedTicket.originalText,
        suggestedText: 'Old version result.',
        explanation: '',
        evidenceIds: [],
        warnings: [],
      })
    ).toBe(false)
    expect(store.getState().rewrite.status).toBe('idle')
    expect(store.getState().acceptedRewrites).toEqual([])
  })

  it('accepts only a matching, non-empty suggestion into the draft', () => {
    const { store, ticket } = readyStore()
    expect(store.getState().saved).toBe(yaml)
    expect(store.getState().acceptRewrite()).toEqual({ kind: 'accepted' })
    const current = parse(store.getState().draft)
    expect(current.content.basics.summary).toBe(
      'Led a measured reliability improvement.'
    )
    expect(current.content.work).toEqual(source.content.work)
    expect(store.getState().saved).toBe(yaml)
    expect(store.getState().confirmed).toBe(false)
    expect(store.getState().acceptedRewrites).toHaveLength(1)

    const empty = createReviewStore(yaml, 'run-1')
    empty.getState().selectRewriteTarget({
      path: '/content/basics/summary',
      label: '个人简介',
      originalText: 'Original profile summary.',
    })
    empty.getState().setRewriteInstruction('Make it clearer.')
    const emptyTicket = empty.getState().beginRewrite()
    if (!emptyTicket) throw new Error('Expected a rewrite request ticket')
    expect(
      empty.getState().resolveRewrite(emptyTicket, {
        targetPath: emptyTicket.targetPath,
        originalText: emptyTicket.originalText,
        suggestedText: '  ',
        explanation: '',
        evidenceIds: [],
        warnings: [],
      })
    ).toBe(false)
    expect(empty.getState().rewrite.status).toBe('error')
    expect(empty.getState().acceptRewrite()).toEqual({ kind: 'not_ready' })
    expect(store.getState().rewrite.suggestion?.targetPath).toBe(
      ticket.targetPath
    )
  })

  it('preserves unrelated manual edits when accepting and undoing a rewrite', () => {
    const { store } = readyStore('/content/projects/0/description')
    expect(store.getState().acceptRewrite()).toEqual({ kind: 'accepted' })
    store.getState().edit(
      stringify({
        content: {
          ...parse(store.getState().draft).content,
          basics: { name: 'Updated Name', summary: 'A hand-edited summary.' },
        },
      })
    )
    const undo = store.getState().undoRewrite()
    expect(undo).toMatchObject({ kind: 'undone', label: '项目描述' })
    const current = parse(store.getState().draft)
    expect(current.content.basics.name).toBe('Updated Name')
    expect(current.content.basics.summary).toBe('A hand-edited summary.')
    expect(current.content.projects[0].description).toBe(
      'Original project description.'
    )
    expect(store.getState().acceptedRewrites).toHaveLength(0)
  })

  it('asks before undoing when later edits changed the accepted paragraph', () => {
    const { store } = readyStore('/content/work/0/summary')
    expect(store.getState().acceptRewrite()).toEqual({ kind: 'accepted' })
    store.getState().edit(
      stringify({
        ...source,
        content: {
          ...source.content,
          work: [
            {
              ...source.content.work[0],
              summary: 'Later manual edit that must be disclosed.',
            },
          ],
        },
      })
    )
    const confirmation = store.getState().undoRewrite()
    expect(confirmation).toEqual({
      kind: 'confirmation_required',
      label: '工作经历',
      currentText: 'Later manual edit that must be disclosed.',
    })
    expect(parse(store.getState().draft).content.work[0].summary).toBe(
      'Later manual edit that must be disclosed.'
    )

    store.getState().edit(
      stringify({
        ...source,
        content: {
          ...source.content,
          work: [
            {
              ...source.content.work[0],
              summary: 'An even newer edit during confirmation.',
            },
          ],
        },
      })
    )
    expect(
      store.getState().undoRewrite('Later manual edit that must be disclosed.')
    ).toEqual({
      kind: 'changed_again',
      label: '工作经历',
      currentText: 'An even newer edit during confirmation.',
    })
    expect(
      store.getState().undoRewrite('An even newer edit during confirmation.')
    ).toMatchObject({ kind: 'undone' })
    expect(parse(store.getState().draft).content.work[0].summary).toBe(
      'Original work summary.'
    )
  })

  it('invalidates pending suggestions when another paragraph or branch is selected', () => {
    const store = createReviewStore(yaml, 'run-1')
    store.getState().selectRewriteTarget({
      path: '/content/basics/summary',
      label: '个人简介',
      originalText: 'Original profile summary.',
    })
    store.getState().setRewriteInstruction('Focus on scale.')
    const ticket = store.getState().beginRewrite()
    if (!ticket) throw new Error('Expected a rewrite request ticket')
    store.getState().selectRewriteTarget({
      path: '/content/projects/0/description',
      label: '项目描述',
      originalText: 'Original project description.',
    })
    expect(
      store.getState().resolveRewrite(ticket, {
        targetPath: ticket.targetPath,
        originalText: ticket.originalText,
        suggestedText: 'Late response.',
        explanation: '',
        evidenceIds: [],
        warnings: [],
      })
    ).toBe(false)
    store.getState().branch('user-2')
    expect(store.getState().rewrite.status).toBe('idle')
  })
})
