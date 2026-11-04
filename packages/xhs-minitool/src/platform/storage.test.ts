/**
 * MIT License
 *
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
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

import { afterEach, describe, expect, it, vi } from 'vitest'

import { loadDraft, saveDraft } from './storage'

const DRAFT_KEY = 'xhs-resume-checkup:draft'

interface StorageMock {
  data: Record<string, string>
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

function withStorage(): StorageMock {
  const data: Record<string, string> = {}
  const storage: StorageMock = {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value
    },
    removeItem: (key) => {
      delete data[key]
    },
  }
  vi.stubGlobal('window', { localStorage: storage })
  return storage
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('storage', () => {
  it('returns null when no draft exists', () => {
    withStorage()
    expect(loadDraft()).toBeNull()
  })

  it('round-trips text, jd, target and role', () => {
    const storage = withStorage()
    saveDraft({
      text: '张三',
      jd: '熟悉 React',
      target: 'experienced',
      role: 'tech',
    })

    expect(loadDraft()).toEqual({
      text: '张三',
      jd: '熟悉 React',
      target: 'experienced',
      role: 'tech',
    })
    expect(storage.data[DRAFT_KEY]).toContain('"role":"tech"')
  })

  it('falls back to plain text written by older versions', () => {
    const storage = withStorage()
    storage.data[DRAFT_KEY] = '旧版本保存的简历'

    expect(loadDraft()).toEqual({
      text: '旧版本保存的简历',
      jd: '',
      target: 'campus',
      role: 'general',
    })
  })

  it('repairs unknown target and role values', () => {
    const storage = withStorage()
    storage.data[DRAFT_KEY] = JSON.stringify({
      text: '张三',
      jd: '',
      target: 'unknown',
      role: 'unknown',
    })

    expect(loadDraft()).toEqual({
      text: '张三',
      jd: '',
      target: 'campus',
      role: 'general',
    })
  })

  it('ignores a JSON draft without any text', () => {
    const storage = withStorage()
    storage.data[DRAFT_KEY] = JSON.stringify({ target: 'campus' })

    expect(loadDraft()).toBeNull()
  })

  it('clears the draft when everything is empty', () => {
    const storage = withStorage()
    storage.data[DRAFT_KEY] = '旧草稿'
    saveDraft({ text: '', jd: '', target: 'campus', role: 'general' })

    expect(storage.data[DRAFT_KEY]).toBeUndefined()
  })

  it('degrades gracefully when storage is unavailable', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('denied')
        },
        setItem: () => {
          throw new Error('denied')
        },
        removeItem: () => {
          throw new Error('denied')
        },
      },
    })

    expect(loadDraft()).toBeNull()
    expect(() =>
      saveDraft({ text: '张三', jd: '', target: 'campus', role: 'general' })
    ).not.toThrow()
  })
})
