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

import { RUNS_STORAGE_KEY, RUNS_STORAGE_PREFIX } from '@/lib/settings'

/**
 * Local run index: only enough metadata to list and reopen runs.
 *
 * Deliberately NOT the run results — full resumes, evidence and artifacts live
 * on the backend snapshot, and are never persisted in the browser (the
 * in-memory `RunStore` already drops them on restart; the frontend must not
 * create its own result history behind the product's retention story).
 */
export interface RunIndexEntry {
  id: string
  title: string
  createdAt: string
  lastStatus: string
}

export interface RunIndexScope {
  backendUrl: string
  userId?: string
}

function normalizedBackendScope(backendUrl: string): string {
  const trimmed = backendUrl.trim()
  if (!trimmed) return 'same-origin'

  const baseOrigin =
    typeof window !== 'undefined'
      ? window.location.origin
      : 'http://same-origin.invalid'
  try {
    const parsed = new URL(trimmed, baseOrigin)
    const pathname = parsed.pathname.replace(/\/+$/, '')
    if (parsed.origin === 'http://same-origin.invalid') {
      return `same-origin${pathname}`
    }
    return `${parsed.origin}${pathname}`
  } catch {
    // Never put an invalid raw URL into a localStorage key: it could contain
    // credentials or query parameters.
    return 'invalid-backend'
  }
}

export function runIndexStorageKey(scope?: RunIndexScope): string {
  if (!scope) return RUNS_STORAGE_KEY

  const userId = scope.userId?.trim()
  const identity = userId ? `user:${userId}` : 'anonymous'
  const scopedValue = `${normalizedBackendScope(scope.backendUrl)}|${identity}`
  return `${RUNS_STORAGE_PREFIX}${encodeURIComponent(scopedValue)}`
}

function safeGetItem(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') {
      return null
    }
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeSetItem(key: string, value: string): void {
  try {
    localStorage?.setItem(key, value)
  } catch {
    // Storage-disabled viewers get an in-memory-only list.
  }
}

export function loadRunIndex(scope?: RunIndexScope): RunIndexEntry[] {
  const raw = safeGetItem(runIndexStorageKey(scope))
  if (!raw) {
    return []
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) {
      return []
    }
    return parsed.filter(
      (entry): entry is RunIndexEntry =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as RunIndexEntry).id === 'string' &&
        typeof (entry as RunIndexEntry).createdAt === 'string'
    )
  } catch {
    return []
  }
}

export function upsertRunIndexEntry(
  entry: RunIndexEntry,
  existing?: RunIndexEntry[],
  scope?: RunIndexScope
): RunIndexEntry[] {
  const current = existing ?? loadRunIndex(scope)
  const next = [
    entry,
    ...current.filter((currentEntry) => currentEntry.id !== entry.id),
  ].slice(0, 50)
  safeSetItem(runIndexStorageKey(scope), JSON.stringify(next))
  return next
}

export function updateRunStatus(
  id: string,
  lastStatus: string,
  existing?: RunIndexEntry[],
  scope?: RunIndexScope
): RunIndexEntry[] {
  const current = existing ?? loadRunIndex(scope)
  const next = current.map((entry) =>
    entry.id === id ? { ...entry, lastStatus } : entry
  )
  safeSetItem(runIndexStorageKey(scope), JSON.stringify(next))
  return next
}

/** Remove a single server-confirmed or server-missing run from one viewer's index. */
export function removeRunIndexEntry(
  id: string,
  existing?: RunIndexEntry[],
  scope?: RunIndexScope
): RunIndexEntry[] {
  const current = existing ?? loadRunIndex(scope)
  const next = current.filter((entry) => entry.id !== id)
  if (next.length !== current.length) {
    safeSetItem(runIndexStorageKey(scope), JSON.stringify(next))
  }
  return next
}
