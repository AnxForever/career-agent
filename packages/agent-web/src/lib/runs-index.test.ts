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

import { describe, expect, it, vi } from 'vitest'

const store = new Map<string, string>()

vi.stubGlobal('localStorage', {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => {
    store.set(key, value)
  },
  removeItem: (key: string) => {
    store.delete(key)
  },
  key: (index: number) => [...store.keys()][index] ?? null,
  get length() {
    return store.size
  },
})

import {
  loadRunIndex,
  type RunIndexEntry,
  removeRunIndexEntry,
  runIndexStorageKey,
  updateRunStatus,
  upsertRunIndexEntry,
} from '@/lib/runs-index'
import { RUNS_STORAGE_KEY, RUNS_STORAGE_PREFIX } from '@/lib/settings'

function entry(
  id: string,
  overrides: Partial<RunIndexEntry> = {}
): RunIndexEntry {
  return {
    id,
    title: `Run ${id}`,
    createdAt: '2026-09-16T00:00:00.000Z',
    lastStatus: 'queued',
    ...overrides,
  }
}

describe('run index', () => {
  it('starts empty when nothing is stored', () => {
    store.clear()
    expect(loadRunIndex()).toEqual([])
  })

  it('returns an empty list for corrupt storage', () => {
    store.set(RUNS_STORAGE_KEY, '{ nope')
    expect(loadRunIndex()).toEqual([])
  })

  it('drops non-entry values from a stored array', () => {
    store.set(RUNS_STORAGE_KEY, JSON.stringify([42, 'x', entry('a')]))
    expect(loadRunIndex()).toEqual([entry('a')])
  })

  it('puts the newest run first and dedupes by id', () => {
    store.clear()
    const first = upsertRunIndexEntry(entry('a'))
    const second = upsertRunIndexEntry(
      entry('a', { lastStatus: 'completed' }),
      first
    )
    const third = upsertRunIndexEntry(entry('b'), second)

    expect(third.map((run) => run.id)).toEqual(['b', 'a'])
    expect(third[1]?.lastStatus).toBe('completed')
    expect(loadRunIndex()).toEqual(third)
  })

  it('updates a run status in place', () => {
    store.clear()
    const index = upsertRunIndexEntry(entry('a'))
    const updated = updateRunStatus('a', 'failed', index)

    expect(updated).toEqual([{ ...entry('a'), lastStatus: 'failed' }])
    expect(loadRunIndex()[0]?.lastStatus).toBe('failed')
  })

  it('removes only the requested run in the selected backend and user scope', () => {
    store.clear()
    const ada = { backendUrl: 'https://api.example/v1', userId: 'ada' }
    const grace = { backendUrl: 'https://api.example/v1', userId: 'grace' }
    upsertRunIndexEntry(entry('shared-visible-id'), undefined, ada)
    upsertRunIndexEntry(entry('other-ada-run'), undefined, ada)
    upsertRunIndexEntry(entry('shared-visible-id'), undefined, grace)

    const remaining = removeRunIndexEntry('shared-visible-id', undefined, ada)

    expect(remaining).toEqual([entry('other-ada-run')])
    expect(loadRunIndex(ada)).toEqual(remaining)
    expect(loadRunIndex(grace)).toEqual([entry('shared-visible-id')])
  })

  it('leaves unknown run ids untouched', () => {
    store.clear()
    const index = upsertRunIndexEntry(entry('a'))
    expect(updateRunStatus('missing', 'failed', index)).toEqual(index)
  })

  it('strips credentials, query, and fragment from scoped storage keys', () => {
    const first = runIndexStorageKey({
      backendUrl: 'https://alice:secret@api.example/v1/?token=private#section',
      userId: 'user/42',
    })
    const second = runIndexStorageKey({
      backendUrl: 'https://api.example/v1',
      userId: 'user/42',
    })

    expect(first).toBe(second)
    expect(first.startsWith(RUNS_STORAGE_PREFIX)).toBe(true)
    expect(first).not.toContain('alice')
    expect(first).not.toContain('secret')
    expect(first).not.toContain('private')
    expect(first).not.toContain('section')
  })

  it('uses separate scoped keys for backend paths and viewer identities', () => {
    const base = { backendUrl: 'https://api.example/v1' }
    const anonymous = runIndexStorageKey(base)

    expect(runIndexStorageKey({ ...base, userId: 'ada' })).not.toBe(anonymous)
    expect(runIndexStorageKey({ ...base, userId: 'grace' })).not.toBe(
      runIndexStorageKey({ ...base, userId: 'ada' })
    )
    expect(
      runIndexStorageKey({ backendUrl: 'https://api.example/v2' })
    ).not.toBe(anonymous)
    expect(
      runIndexStorageKey({ backendUrl: 'https://other.example/v1' })
    ).not.toBe(anonymous)
  })

  it('does not migrate the legacy global index into a scoped viewer', () => {
    store.clear()
    const legacy = [entry('legacy-run')]
    store.set(RUNS_STORAGE_KEY, JSON.stringify(legacy))
    const scope = { backendUrl: 'https://api.example/v1', userId: 'ada' }

    expect(loadRunIndex()).toEqual(legacy)
    expect(loadRunIndex(scope)).toEqual([])

    const scoped = upsertRunIndexEntry(entry('scoped-run'), undefined, scope)
    expect(scoped).toEqual([entry('scoped-run')])
    expect(loadRunIndex(scope)).toEqual(scoped)
    expect(loadRunIndex()).toEqual(legacy)
  })

  it('reads, upserts, and updates only the selected backend and user scope', () => {
    store.clear()
    const ada = { backendUrl: 'https://api.example/v1', userId: 'ada' }
    const grace = { backendUrl: 'https://api.example/v1', userId: 'grace' }
    upsertRunIndexEntry(entry('ada-run'), undefined, ada)
    upsertRunIndexEntry(entry('grace-run'), undefined, grace)

    const updatedAda = updateRunStatus('ada-run', 'completed', undefined, ada)
    expect(updatedAda).toEqual([
      { ...entry('ada-run'), lastStatus: 'completed' },
    ])
    expect(loadRunIndex(grace)).toEqual([entry('grace-run')])
  })
})
