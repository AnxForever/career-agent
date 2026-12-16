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

/**
 * Per-viewer settings, persisted in localStorage.
 *
 * Every access is wrapped: localStorage can throw (private windows, blocked
 * site data) or be absent (SSR), and the app must render correctly with
 * defaults in that case. This settings key contains only lightweight values.
 * The separate local-profile key is used only after explicit Save in
 * unauthenticated single-user mode; JD text and attachments are never stored.
 */

import { configuredBaseUrl } from '@/lib/api/client'

export interface AppSettings {
  baseUrl: string
}

export const SETTINGS_STORAGE_KEY = 'career-agent:settings:v1'
export const DRAFT_STORAGE_PREFIX = 'career-agent:draft:'
export const RUNS_STORAGE_KEY = 'career-agent:runs:v1'
export const RUNS_STORAGE_PREFIX = `${RUNS_STORAGE_KEY}:scope:`
export const LOCAL_PROFILE_STORAGE_PREFIX =
  'career-agent:local-profile:single-user:v1:'
export const LOCAL_DATA_CLEARED_EVENT = 'career-agent:local-data-cleared'

export function defaultSettings(): AppSettings {
  // Empty means same-origin, which is the correct default for a deployment and
  // a perfectly usable one (relative URLs) anywhere the API is proxied.
  return { baseUrl: configuredBaseUrl() }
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
    // Ignore: a viewer with storage disabled still gets a working session,
    // just without persistence.
  }
}

export function loadSettings(): AppSettings {
  const raw = safeGetItem(SETTINGS_STORAGE_KEY)
  if (!raw) {
    return defaultSettings()
  }
  try {
    const parsed = JSON.parse(raw) as Partial<AppSettings>
    const storedBaseUrl =
      typeof parsed.baseUrl === 'string' ? parsed.baseUrl.trim() : ''
    if (backendUrlError(storedBaseUrl)) {
      try {
        localStorage.removeItem(SETTINGS_STORAGE_KEY)
      } catch {
        /* storage may be blocked */
      }
      return defaultSettings()
    }

    // A browser can retain the development setting (localhost:8787) when the
    // same profile later opens the deployed app. In production that points at
    // the viewer's machine and looks like a refresh-time backend disconnect.
    // Keep explicitly configured remote URLs, but migrate loopback addresses
    // back to the deployment's same-origin default.
    if (storedBaseUrl && process.env.NODE_ENV === 'production') {
      try {
        const hostname = new URL(storedBaseUrl).hostname
        if (
          hostname === 'localhost' ||
          hostname === '127.0.0.1' ||
          hostname === '::1'
        ) {
          return { baseUrl: configuredBaseUrl() }
        }
      } catch {
        // Invalid persisted values are handled by the default below.
      }
    }

    return { baseUrl: storedBaseUrl || configuredBaseUrl() }
  } catch {
    return defaultSettings()
  }
}

export function saveSettings(settings: AppSettings): void {
  if (backendUrlError(settings.baseUrl)) return
  safeSetItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings))
}

export function backendUrlError(value: string): string | null {
  const input = value.trim()
  if (!input) return null
  if (
    !/^https?:\/\//i.test(input) &&
    !(input.startsWith('/') && !input.startsWith('//'))
  )
    return '请填写 HTTP(S) 服务地址，或留空使用本站地址。'
  try {
    const url = new URL(input, 'https://same-origin.invalid')
    if (url.username || url.password || url.search || url.hash)
      return '地址中不能包含账号、密码、查询参数或片段。模型密钥只配置在后端。'
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
      return '仅支持 HTTP(S) 服务地址。'
    return null
  } catch {
    return '服务地址格式无效，请检查主机与端口。'
  }
}

/**
 * Trailing slashes are dropped. An empty value is preserved as "same origin"
 * rather than being replaced by a localhost address that would be meaningless
 * on a server.
 */
export function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

/**
 * Remove every Career Agent key from localStorage, including local-only
 * single-user profiles. Used by the "clear local data" control.
 */
export function clearLocalData(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      const keys: string[] = []
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i)
        if (
          key &&
          (key === SETTINGS_STORAGE_KEY ||
            key === RUNS_STORAGE_KEY ||
            key.startsWith(RUNS_STORAGE_PREFIX) ||
            key.startsWith(DRAFT_STORAGE_PREFIX) ||
            key.startsWith(LOCAL_PROFILE_STORAGE_PREFIX))
        ) {
          keys.push(key)
        }
      }
      for (const key of keys) {
        localStorage.removeItem(key)
      }
    }
  } catch {
    // Nothing to clear if storage is unavailable.
  }
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(LOCAL_DATA_CLEARED_EVENT))
    }
  } catch {
    // The caller still gets a best-effort storage clear in restricted viewers.
  }
}
