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

import type { StudentResumeDraft } from '@/lib/api/types'

/** Local snapshot comparison only; this is not the server's SHA-256 fingerprint. */
export function serializeStudentDraftSnapshot(
  draft: StudentResumeDraft
): string {
  return JSON.stringify(draft, (_key, value: unknown) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(
        Object.entries(value).sort(([left], [right]) =>
          left < right ? -1 : left > right ? 1 : 0
        )
      )
    }
    return value
  })
}

export interface StudentConversationSession {
  message: string
  attachments?: File[]
  attachmentError?: string
}

const MAX_SESSIONS = 3
const SESSION_TTL_MS = 2 * 60 * 60 * 1_000
const sessions = new Map<
  string,
  { updatedAt: number; value: StudentConversationSession }
>()
const scopeVersions = new Map<string, number>()

function copySession(
  value: StudentConversationSession
): StudentConversationSession {
  const { attachments, message, attachmentError } = value
  // Browser File objects are immutable; retain their references without copying
  // up to 30 MiB of binary data or relying on non-browser File cloning support.
  return {
    message,
    ...(attachments ? { attachments: [...attachments] } : {}),
    ...(attachmentError ? { attachmentError } : {}),
  }
}

function pruneSessions(): void {
  const cutoff = Date.now() - SESSION_TTL_MS
  for (const [scope, record] of sessions) {
    if (record.updatedAt < cutoff) sessions.delete(scope)
  }
}

/** Tab-memory only: never put conversations or pending candidates on disk. */
export function readStudentConversationSession(
  scopeKey: string
): StudentConversationSession | null {
  pruneSessions()
  const record = sessions.get(scopeKey)
  return record ? copySession(record.value) : null
}

export function studentConversationScopeVersion(scopeKey: string): number {
  return scopeVersions.get(scopeKey) ?? 0
}

export function rememberStudentConversationSession(
  scopeKey: string,
  value: StudentConversationSession,
  expectedScopeVersion = studentConversationScopeVersion(scopeKey)
): void {
  if (
    !scopeKey ||
    expectedScopeVersion !== studentConversationScopeVersion(scopeKey)
  )
    return
  pruneSessions()
  sessions.delete(scopeKey)
  sessions.set(scopeKey, {
    updatedAt: Date.now(),
    value: copySession(value),
  })
  while (sessions.size > MAX_SESSIONS) {
    const oldest = sessions.keys().next().value
    if (oldest === undefined) break
    sessions.delete(oldest)
  }
}

export function clearStudentConversationSession(scopeKey: string): void {
  scopeVersions.set(scopeKey, studentConversationScopeVersion(scopeKey) + 1)
  sessions.delete(scopeKey)
}
