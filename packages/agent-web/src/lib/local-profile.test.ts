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

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LOCAL_PROFILE_STORAGE_PREFIX,
  loadLocalProfile,
  localProfileStorageKey,
  saveLocalProfile,
} from '@/lib/local-profile'

const SUPPORTED = {
  formats: ['yaml', 'html'],
  styles: ['ats-compact'],
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('local single-user profile storage', () => {
  it('keeps profiles separate by backend and excludes URL credentials and query data from the key', async () => {
    const firstBaseUrl =
      'https://viewer:secret@example.test/api///?token=private#section'
    const equivalentBaseUrl = 'https://example.test/api'
    const profile = {
      resumeYaml:
        'content:\n  basics:\n    name: Sample Candidate\n  education: []\n',
      preferences: {
        styles: ['ats-compact' as const],
        formats: ['yaml' as const],
      },
    }

    expect(await saveLocalProfile(firstBaseUrl, profile)).toEqual({
      kind: 'ok',
    })
    expect(localProfileStorageKey(firstBaseUrl)).not.toContain('secret')
    expect(localProfileStorageKey(firstBaseUrl)).not.toContain('private')
    expect(localProfileStorageKey(firstBaseUrl)).toBe(
      localProfileStorageKey(equivalentBaseUrl)
    )
    expect(loadLocalProfile(equivalentBaseUrl, SUPPORTED)).toMatchObject({
      kind: 'found',
      profile,
    })
    expect(
      loadLocalProfile('https://other.example.test/api', SUPPORTED)
    ).toEqual({ kind: 'empty' })
  }, 30_000)

  it('does not retain URL credentials in the key for an invalid backend URL', () => {
    const invalidBaseUrl =
      'https://viewer:credential-marker@example.test:not-a-port/api?token=private'
    const key = localProfileStorageKey(invalidBaseUrl)

    expect(key).toContain(LOCAL_PROFILE_STORAGE_PREFIX)
    expect(key).not.toContain('viewer')
    expect(key).not.toContain('credential-marker')
    expect(key).not.toContain('private')
  })

  it('drops defaults that the active backend cannot use', () => {
    const key = localProfileStorageKey('')
    localStorage.setItem(
      key,
      JSON.stringify({
        resumeYaml: 'content: {}',
        preferences: { styles: ['removed-style'], formats: ['pdf'] },
      })
    )

    expect(loadLocalProfile('', SUPPORTED)).toMatchObject({
      kind: 'found',
      profile: { resumeYaml: 'content: {}', preferences: null, materials: [] },
    })
  })

  it('does not delete an unreadable record when loading fails', () => {
    const key = localProfileStorageKey('')
    localStorage.setItem(key, '{invalid')

    expect(loadLocalProfile('', SUPPORTED)).toMatchObject({ kind: 'error' })
    expect(localStorage.getItem(key)).toBe('{invalid')
  })

  it('returns a save error so the caller can keep the in-memory draft', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota exceeded')
      },
    })

    expect(
      await saveLocalProfile('', {
        resumeYaml: 'plain text',
        preferences: null,
      })
    ).toMatchObject({ kind: 'error' })
  })

  it('rejects a project without startDate without overwriting the saved resume', async () => {
    const baseUrl = ''
    const validResume =
      'content:\n  basics:\n    name: Sample Candidate\n  education: []\n'
    expect(
      await saveLocalProfile(baseUrl, {
        resumeYaml: validResume,
        preferences: null,
      })
    ).toEqual({ kind: 'ok' })
    const key = localProfileStorageKey(baseUrl)
    const previous = localStorage.getItem(key)

    const result = await saveLocalProfile(baseUrl, {
      resumeYaml:
        'content:\n  basics:\n    name: Sample Candidate\n  education: []\n  projects:\n    - name: Demo\n      summary: A project without dates.\n',
      preferences: null,
    })

    expect(result.kind).toBe('error')
    if (result.kind === 'error') {
      expect(result.message).toContain('projects.0.startDate')
    }
    expect(localStorage.getItem(key)).toBe(previous)
  })

  it('uses a dedicated namespace that clearLocalData can remove', () => {
    expect(localProfileStorageKey('')).toContain(LOCAL_PROFILE_STORAGE_PREFIX)
  })
})
