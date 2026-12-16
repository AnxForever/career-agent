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

import type { TailorPreferences } from '@/lib/api/types'
import {
  EMPTY_PROFILE,
  normalizePreferences,
  type ProfileDraft,
  type SupportedOptions,
} from '@/lib/profile'
import { readResumeText } from '@/lib/resume-overview'
import { LOCAL_PROFILE_STORAGE_PREFIX } from '@/lib/settings'
export { LOCAL_PROFILE_STORAGE_PREFIX }

/**
 * This namespace is only for an explicitly saved, unauthenticated local
 * profile. Authenticated profiles continue to use the encrypted API store.
 */
export interface LocalProfileRecord {
  resumeYaml: string
  preferences: TailorPreferences | null
}

export type LocalProfileLoadResult =
  | { kind: 'found'; profile: ProfileDraft }
  | { kind: 'empty' }
  | { kind: 'error'; message: string }

export type LocalProfileSaveResult =
  | { kind: 'ok' }
  | { kind: 'error'; message: string }

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Use the API origin/path to keep local-only profiles separate when a viewer
 * switches backends. Credentials, query strings and fragments never enter a
 * storage key. The browser origin already partitions a same-origin API.
 */
function backendScope(baseUrl: string): string {
  const trimmed = baseUrl.trim()
  if (!trimmed) {
    return 'same-origin'
  }
  try {
    const base =
      typeof window === 'undefined'
        ? 'http://same-origin.invalid'
        : window.location.origin
    const url = new URL(trimmed, base)
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
  } catch {
    // Invalid input may still contain URL userinfo; never copy raw settings
    // into a localStorage key when parsing fails.
    return 'invalid-backend'
  }
}

export function localProfileStorageKey(baseUrl: string): string {
  return `${LOCAL_PROFILE_STORAGE_PREFIX}${encodeURIComponent(backendScope(baseUrl))}`
}

export function loadLocalProfile(
  baseUrl: string,
  supported: SupportedOptions
): LocalProfileLoadResult {
  const store = storage()
  if (!store) {
    return {
      kind: 'error',
      message: '无法访问此浏览器的本机存储。',
    }
  }

  let raw: string | null
  try {
    raw = store.getItem(localProfileStorageKey(baseUrl))
  } catch {
    return {
      kind: 'error',
      message: '无法读取此浏览器保存的本机档案；已有内容未更改。',
    }
  }
  if (raw === null) {
    return { kind: 'empty' }
  }

  try {
    const parsed = JSON.parse(raw) as unknown
    if (!isRecord(parsed) || typeof parsed.resumeYaml !== 'string') {
      return {
        kind: 'error',
        message: '本机档案格式无法识别；已有内容未更改。',
      }
    }
    return {
      kind: 'found',
      profile: {
        ...EMPTY_PROFILE,
        resumeYaml: parsed.resumeYaml,
        preferences: normalizePreferences(parsed.preferences, supported),
      },
    }
  } catch {
    return {
      kind: 'error',
      message: '本机档案格式无法读取；已有内容未更改。',
    }
  }
}

/** Save only when the user presses the profile page's explicit Save button. */
export async function saveLocalProfile(
  baseUrl: string,
  profile: Pick<ProfileDraft, 'resumeYaml' | 'preferences'>
): Promise<LocalProfileSaveResult> {
  const parsed = readResumeText(profile.resumeYaml)
  const yamlErrors = parsed.issues.filter((issue) => issue.severity === 'error')
  if (yamlErrors.length > 0) {
    const detail = yamlErrors
      .slice(0, 3)
      .map((issue) => {
        const location =
          issue.line === null ? '' : `${issue.line}:${issue.column ?? 1} `
        return `${location}${issue.message}`
      })
      .join('；')
    return {
      kind: 'error',
      message: `简历 YAML 无法解析：${detail}。草稿仍保留在页面中，尚未保存。`,
    }
  }

  if (parsed.document) {
    let schema: typeof import('@yamlresume/core/schema').ResumeSchema
    try {
      const module = await import('@yamlresume/core/schema')
      schema = module.ResumeSchema
    } catch {
      return {
        kind: 'error',
        message: '无法加载 ResumeSchema 校验，档案未保存。草稿仍保留在页面中。',
      }
    }
    const validation = schema.safeParse(parsed.document)
    if (!validation.success) {
      const detail = validation.error.issues
        .slice(0, 4)
        .map((issue) => {
          const path = issue.path.map(String).join('.')
          return path ? `${path}: ${issue.message}` : issue.message
        })
        .join('；')
      return {
        kind: 'error',
        message: `简历未通过 ResumeSchema 校验：${detail}。请补全真实信息后再保存。`,
      }
    }
  }

  const store = storage()
  if (!store) {
    return {
      kind: 'error',
      message: '无法访问本机存储。当前编辑内容仍留在页面中。',
    }
  }
  try {
    const record: LocalProfileRecord = {
      resumeYaml: profile.resumeYaml,
      preferences: profile.preferences,
    }
    store.setItem(localProfileStorageKey(baseUrl), JSON.stringify(record))
    return { kind: 'ok' }
  } catch {
    return {
      kind: 'error',
      message: '浏览器未能保存本机档案。当前编辑内容仍留在页面中。',
    }
  }
}
