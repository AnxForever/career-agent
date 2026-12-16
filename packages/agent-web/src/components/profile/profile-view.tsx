/**
 * MIT License
 *
 * Copyright (c) 2025 Bytedance Ltd. and/or affiliates.
 * Copyright (c) 2025-2026 DeerFlow Authors.
 *
 * Copyright (c) 2025 ShadcnStore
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

'use client'

// Settings navigation/content composition: DeerFlow workspace/settings/settings-dialog.tsx,
// a68dc2a1a01d776e45cee10b600105beef44f059 (MIT). Existing anchors and save owner retained.

import { Files, FileText, SlidersHorizontal, UserRound } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/deerflow/ui/button'
import { ProfileAccount } from '@/components/profile/profile-account'
import { ProfileMaterials } from '@/components/profile/profile-materials'
import { ProfilePreferences } from '@/components/profile/profile-preferences'
import { ProfileResume } from '@/components/profile/profile-resume'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Toc, TocItem, TocLink, TocList } from '@/components/ui/toc'
import type { AgentApiClient, AuthUser } from '@/lib/api/client'
import type { ProfileSummary } from '@/lib/api/types'
import type { LocalProfileSaveResult } from '@/lib/local-profile'
import {
  clearLegacyResume,
  EMPTY_PROFILE,
  normalizeProfile,
  type ProfileDraft,
  readLegacyResume,
} from '@/lib/profile'

const SECTIONS = [
  { id: 'profile-resume', label: '档案', icon: FileText },
  { id: 'profile-preferences', label: '偏好', icon: SlidersHorizontal },
  { id: 'profile-materials', label: '材料', icon: Files },
  { id: 'profile-account', label: '账户', icon: UserRound },
] as const

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'error'; message: string; requestId?: string }

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

export interface ProfileViewProps {
  client: AgentApiClient
  user: AuthUser | null
  /**
   * Whether this deployment serves the profile routes. An older API answers
   * 404 to all three verbs, and the page must say so instead of offering an
   * editor whose saves silently go nowhere.
   */
  supportsProfile: boolean
  /** Local browser storage is enabled only for the explicit no-auth mode. */
  localProfileMode?: boolean
  /** Last explicitly saved local profile; null means nothing is persisted yet. */
  localProfile?: ProfileDraft | null
  localProfileLoadError?: string | null
  onSaveLocalProfile?: (
    draft: ProfileDraft
  ) => LocalProfileSaveResult | Promise<LocalProfileSaveResult>
  /** Styles and formats from `GET /v1/capabilities`; never a hard-coded list. */
  styleOptions: Array<{ id: string; label: string; description: string }>
  formatOptions: string[]
  maxMaterials: number
  /** Lifted so the launcher can use the saved profile as a run's default. */
  onProfileChange: (draft: ProfileDraft) => void
  onLogout?: (() => void) | undefined
  onUnsavedChange?: (dirty: boolean) => void
}

export function ProfileView({
  client,
  user,
  supportsProfile,
  localProfileMode = false,
  localProfile = null,
  localProfileLoadError = null,
  onSaveLocalProfile,
  styleOptions,
  formatOptions,
  maxMaterials,
  onProfileChange,
  onLogout,
  onUnsavedChange,
}: ProfileViewProps) {
  const [load, setLoad] = useState<LoadState>({ kind: 'loading' })
  const [draft, setDraft] = useState<ProfileDraft>(EMPTY_PROFILE)
  const [saved, setSaved] = useState<ProfileDraft>(EMPTY_PROFILE)
  const [summary, setSummary] = useState<ProfileSummary | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [legacy, setLegacy] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [activeSection, setActiveSection] = useState('profile-resume')

  const supported = {
    formats: formatOptions,
    styles: styleOptions.map((style) => style.id),
  }
  /**
   * `supported` is a fresh object every render, so the loader reads it through
   * a ref instead of taking it as a dependency. Listing the arrays directly
   * would re-fetch the profile every time the parent passed a new array —
   * and the narrowing only matters for the one normalization at load time.
   */
  const supportedRef = useRef(supported)
  const sections = localProfileMode ? SECTIONS.slice(0, 2) : SECTIONS
  useEffect(() => {
    supportedRef.current = supported
  })

  const loadProfile = useCallback(async () => {
    setLoad({ kind: 'loading' })
    const result = await client.getProfile()
    if (result.kind === 'error') {
      setLoad({
        kind: 'error',
        message: result.error.message,
        ...(result.error.requestId
          ? { requestId: result.error.requestId }
          : {}),
      })
      return
    }
    if (result.kind === 'not_found') {
      setDraft(EMPTY_PROFILE)
      setSaved(EMPTY_PROFILE)
      setSummary(null)
      setLoad({ kind: 'ready' })
      onProfileChange(EMPTY_PROFILE)
      // Only offer to migrate when there is something to migrate, and only
      // while this account has nothing of its own to overwrite.
      setLegacy(readLegacyResume())
      return
    }
    const next = normalizeProfile(result.profile, supportedRef.current)
    setDraft(next)
    setSaved(next)
    setSummary({
      createdAt: result.profile.createdAt,
      updatedAt: result.profile.updatedAt,
    })
    setLegacy(null)
    setLoad({ kind: 'ready' })
    onProfileChange(next)
  }, [client, onProfileChange])

  useEffect(() => {
    if (localProfileMode) {
      const next = localProfile ?? EMPTY_PROFILE
      setDraft(next)
      setSaved(next)
      setSummary(null)
      setLegacy(null)
      setLoad({ kind: 'ready' })
      onProfileChange(next)
      return
    }
    if (!supportsProfile) {
      setLoad({ kind: 'ready' })
      return
    }
    void loadProfile()
  }, [
    loadProfile,
    localProfile,
    localProfileMode,
    onProfileChange,
    supportsProfile,
  ])

  const dirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(saved),
    [draft, saved]
  )

  useEffect(() => {
    onUnsavedChange?.(dirty)
    const prevent = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    if (dirty) window.addEventListener('beforeunload', prevent)
    return () => {
      window.removeEventListener('beforeunload', prevent)
      onUnsavedChange?.(false)
    }
  }, [dirty, onUnsavedChange])

  async function handleSave() {
    setSaveState('saving')
    setSaveError(null)
    if (localProfileMode) {
      let result: LocalProfileSaveResult
      try {
        result = await (onSaveLocalProfile?.(draft) ?? {
          kind: 'error',
          message: '本机档案保存不可用。当前编辑内容仍留在页面中。',
        })
      } catch {
        result = {
          kind: 'error',
          message: '本机档案保存失败。当前编辑内容仍留在页面中。',
        }
      }
      if (result.kind === 'error') {
        setSaveState('error')
        setSaveError(result.message)
        return
      }
      setSaved(draft)
      setSummary(null)
      setSaveState('saved')
      onProfileChange(draft)
      return
    }
    const result = await client.putProfile({
      resumeYaml: draft.resumeYaml,
      preferences: draft.preferences,
      materials: draft.materials,
    })
    if (result.kind === 'error') {
      setSaveState('error')
      setSaveError(
        result.error.requestId
          ? `${result.error.message}（requestId: ${result.error.requestId}）`
          : result.error.message
      )
      return
    }
    setSummary(result.data)
    setSaved(draft)
    setSaveState('saved')
    setLegacy(null)
    onProfileChange(draft)
  }

  async function handleDelete() {
    setDeleting(true)
    const result = await client.deleteProfile()
    setDeleting(false)
    if (result.kind === 'error') {
      setSaveState('error')
      setSaveError(result.error.message)
      return
    }
    setDraft(EMPTY_PROFILE)
    setSaved(EMPTY_PROFILE)
    setSummary(null)
    setSaveState('idle')
    onProfileChange(EMPTY_PROFILE)
  }

  function handleMigrate() {
    if (!legacy) {
      return
    }
    setDraft({ ...draft, resumeYaml: legacy })
    setLegacy(null)
  }

  if (!supportsProfile && !localProfileMode) {
    return (
      <main className="flex flex-col gap-6 px-4 py-4 lg:px-6">
        <h1 className="text-2xl font-bold tracking-tight">个人主页</h1>
        <div className="rounded-lg border p-6">
          <p className="text-foreground-strong text-sm font-medium">
            这台服务器还没有档案功能
          </p>
          <p className="text-foreground-muted mt-1.5 text-sm leading-relaxed">
            它响应不了
            `/v1/profile`，所以这里暂时没有可以保存的东西。升级后端之后这个页面就会可用。
          </p>
        </div>
      </main>
    )
  }

  return (
    <main className="flex min-h-0 w-full flex-1 flex-col gap-4 p-4 md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-semibold">个人主页</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {localProfileMode ? '单用户模式' : (user?.email ?? '未登录')}
            {localProfileMode
              ? localProfile
                ? ' · 本机档案已保存'
                : ' · 尚未保存'
              : summary
                ? ' · 档案已保存'
                : ' · 尚未建立档案'}
          </p>
        </div>
        {load.kind === 'ready' ? (
          <div className="flex shrink-0 items-center gap-3">
            <span aria-live="polite" className="text-muted-foreground text-xs">
              {saveState === 'saving'
                ? '正在保存…'
                : saveState === 'saved' && !dirty
                  ? '已保存'
                  : dirty
                    ? '有未保存的改动'
                    : ''}
            </span>
            <Button
              variant="default"
              size="sm"
              disabled={!dirty || saveState === 'saving'}
              onClick={() => void handleSave()}
            >
              保存
            </Button>
          </div>
        ) : null}
      </header>

      <div
        className={
          load.kind === 'ready'
            ? 'grid min-h-0 flex-1 gap-4 md:grid-cols-[220px_minmax(0,1fr)]'
            : 'min-h-0 flex-1'
        }
      >
        {load.kind === 'ready' ? (
          <Toc
            className="bg-sidebar min-h-0 overflow-y-auto rounded-lg border p-2"
            rootMargin="-80px 0px -60% 0px"
          >
            <TocList className="space-y-1 pr-1">
              {sections.map((section) => (
                <TocItem key={section.id}>
                  <TocLink
                    href={`#${section.id}`}
                    aria-current={
                      activeSection === section.id ? 'location' : undefined
                    }
                    onClick={() => setActiveSection(section.id)}
                    className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                      activeSection === section.id
                        ? 'bg-primary text-primary-foreground shadow-sm'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    }`}
                  >
                    <section.icon aria-hidden="true" className="size-4" />
                    {section.label}
                  </TocLink>
                </TocItem>
              ))}
            </TocList>
          </Toc>
        ) : null}
        <div className="h-full min-h-0 overflow-y-auto rounded-lg border">
          <div className="space-y-8 p-6">
            {localProfileMode ? (
              <div className="rounded-lg border bg-muted/50 p-4" role="note">
                <p className="text-foreground-strong text-sm font-medium">
                  仅保存在此浏览器
                </p>
                <p className="text-foreground-muted mt-1.5 text-xs leading-relaxed">
                  单用户模式下，档案只会在你点击“保存”后写入本机浏览器，不会上传到服务器。它没有服务端加密，同一浏览器配置文件的其他使用者或同源脚本可能读取；清除本站数据或更换浏览器后无法恢复。
                </p>
                {localProfileLoadError ? (
                  <p className="text-error-emphasis mt-2 text-xs" role="alert">
                    {localProfileLoadError}
                  </p>
                ) : null}
              </div>
            ) : null}

            {load.kind === 'loading' ? (
              <p className="text-foreground-muted mt-8 text-sm">
                正在读取档案…
              </p>
            ) : null}

            {load.kind === 'error' ? (
              <Alert variant="destructive" className="mt-6">
                <AlertTitle>没能读到档案</AlertTitle>
                <AlertDescription>
                  {load.message}
                  {load.requestId ? `（requestId: ${load.requestId}）` : ''}
                </AlertDescription>
                <div className="mt-3">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void loadProfile()}
                  >
                    重试
                  </Button>
                </div>
              </Alert>
            ) : null}

            {load.kind === 'ready' ? (
              <>
                {!localProfileMode && legacy ? (
                  <Alert className="mt-6">
                    <AlertTitle>发现一份保存在本机的旧简历</AlertTitle>
                    <AlertDescription>
                      它来自还没有账户档案的版本，只存在这台浏览器里、退出登录也不会清除。
                      搬进账户后会写入服务器并删掉本机那份。
                    </AlertDescription>
                    <div className="mt-3 flex gap-2">
                      <Button
                        variant="default"
                        size="sm"
                        onClick={handleMigrate}
                      >
                        搬进档案
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          clearLegacyResume()
                          setLegacy(null)
                        }}
                      >
                        不要了，删掉
                      </Button>
                    </div>
                  </Alert>
                ) : null}

                {saveState === 'error' && saveError ? (
                  <Alert variant="destructive" className="mt-6">
                    <AlertTitle>保存失败</AlertTitle>
                    <AlertDescription>{saveError}</AlertDescription>
                  </Alert>
                ) : null}

                <div className="space-y-8">
                  <ProfileResume
                    resumeYaml={draft.resumeYaml}
                    onChange={(resumeYaml) =>
                      setDraft({ ...draft, resumeYaml })
                    }
                  />
                  <ProfilePreferences
                    preferences={draft.preferences}
                    styleOptions={styleOptions}
                    formatOptions={formatOptions}
                    onChange={(preferences) =>
                      setDraft({ ...draft, preferences })
                    }
                  />
                  {!localProfileMode ? (
                    <>
                      <ProfileMaterials
                        materials={draft.materials}
                        maxMaterials={maxMaterials}
                        onChange={(materials) =>
                          setDraft({ ...draft, materials })
                        }
                      />
                      <ProfileAccount
                        user={user}
                        createdAt={summary?.createdAt}
                        onLogout={onLogout}
                        deleting={deleting}
                        onDelete={() => void handleDelete()}
                      />
                    </>
                  ) : null}
                </div>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </main>
  )
}
