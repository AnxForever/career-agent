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

import type { RoleKey, TargetAudience } from '@/types'

const DRAFT_KEY = 'xhs-resume-checkup:draft'

const TARGETS: TargetAudience[] = [
  'campus',
  'experienced',
  'intern',
  'career-change',
]

const ROLES: RoleKey[] = [
  'general',
  'tech',
  'product',
  'marketing',
  'design',
  'finance',
  'consulting',
  'education',
  'medical-legal',
]

export interface Draft {
  text: string
  jd: string
  target: TargetAudience
  role: RoleKey
}

function isTarget(value: unknown): value is TargetAudience {
  return (
    typeof value === 'string' && TARGETS.indexOf(value as TargetAudience) >= 0
  )
}

function isRole(value: unknown): value is RoleKey {
  return typeof value === 'string' && ROLES.indexOf(value as RoleKey) >= 0
}

function fromRecord(value: Record<string, unknown>): Draft | null {
  const text = typeof value.text === 'string' ? value.text : ''
  const jd = typeof value.jd === 'string' ? value.jd : ''
  if (text.length === 0 && jd.length === 0) {
    return null
  }
  return {
    text,
    jd,
    target: isTarget(value.target) ? value.target : 'campus',
    role: isRole(value.role) ? value.role : 'general',
  }
}

export function loadDraft(): Draft | null {
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(DRAFT_KEY)
  } catch {
    return null
  }
  if (!raw) {
    return null
  }

  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return fromRecord(parsed as Record<string, unknown>)
    }
  } catch {
    // Older versions stored plain text; fall through to the legacy path.
  }

  return {
    text: raw,
    jd: '',
    target: 'campus',
    role: 'general',
  }
}

export function saveDraft(draft: Draft): void {
  try {
    if (draft.text.length === 0 && draft.jd.length === 0) {
      window.localStorage.removeItem(DRAFT_KEY)
      return
    }
    window.localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        text: draft.text,
        jd: draft.jd,
        target: draft.target,
        role: draft.role,
      })
    )
  } catch {
    // Storage can be unavailable in a private window; the tool still works.
  }
}
