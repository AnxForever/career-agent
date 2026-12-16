/**
 * MIT License
 *
 * Copyright (c) 2025 ShadcnStore
 * Copyright (c) 2025 Bytedance Ltd. and/or its affiliates
 * Copyright (c) 2025-2026 DeerFlow Authors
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

import { Settings, TriangleAlert, UserRound } from 'lucide-react'
import { MotionConfig } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AuthView, readResetToken } from '@/components/auth/auth-view'
import { WorkspaceContainer } from '@/components/deerflow/workspace-container'
import {
  WorkspaceHeader,
  WorkspaceSidebarTrigger,
} from '@/components/deerflow/workspace-header'
import {
  type JobRunHistoryEntry,
  JobWorkspace,
} from '@/components/jobs/job-workspace'
import {
  type LauncherSessionDraft,
  type LauncherSubmitPayload,
  LauncherView,
} from '@/components/launcher/launcher'
import {
  type RunHistoryDeleteResult,
  RunHistoryView,
} from '@/components/launcher/run-history-view'
import { type ShellView, Sidebar } from '@/components/launcher/sidebar'
import { CapabilityPlaza } from '@/components/plaza/capability-plaza'
import { ProfileView } from '@/components/profile/profile-view'
import { SettingsDialog } from '@/components/settings/settings-dialog'
import { StudentResumeWorkspace } from '@/components/student-resume/workspace'
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { WorkbenchView } from '@/components/workbench/workbench'
import {
  AgentApiClient,
  type AgentCapabilities,
  type ApiFailure,
  type ApiResult,
  type AuthUser,
} from '@/lib/api/client'
import {
  loadLocalProfile,
  saveLocalProfile as persistLocalProfile,
} from '@/lib/local-profile'
import { availablePresets } from '@/lib/presets'
import {
  EMPTY_PROFILE,
  normalizeProfile,
  type ProfileDraft,
  type SupportedOptions,
} from '@/lib/profile'
import {
  loadRunIndex,
  type RunIndexScope,
  removeRunIndexEntry,
  updateRunStatus,
  upsertRunIndexEntry,
} from '@/lib/runs-index'
import {
  type AppSettings,
  defaultSettings,
  LOCAL_DATA_CLEARED_EVENT,
  loadSettings,
  saveSettings,
} from '@/lib/settings'

const SHELL_VIEWS: ShellView[] = [
  'resume',
  'jobs',
  'new',
  'plaza',
  'runs',
  'profile',
]

const RUN_STATUS_LABELS: Record<string, string> = {
  lost: '记录已删除',
  queued: '排队中',
  running: '执行中',
  needs_input: '等待补充',
  completed: '已完成',
  failed: '失败',
}

function runStatusLabel(status: string): string {
  return RUN_STATUS_LABELS[status] ?? '执行中'
}

function viewFromHash(hash: string): ShellView | null {
  const value = hash.replace(/^#/, '')
  return (SHELL_VIEWS as string[]).includes(value) ? (value as ShellView) : null
}

/**
 * A `#reset=<token>` link is handled before anything else: it must reach the
 * reset form even while the app is still resolving the session, and even for a
 * signed-in user who is resetting a password on a shared machine.
 */
function resetTokenFromHash(hash: string): string | null {
  return readResetToken(hash)
}

function runIdFromHash(hash: string): string | null {
  const match = hash.match(/^#run\/([^/]+)$/)
  return match?.[1] ? decodeURIComponent(match[1]) : null
}

type CapabilitiesState =
  | { kind: 'loading' }
  | { kind: 'ready'; data: AgentCapabilities }
  | { kind: 'error'; message: string }

function runIndexScopeFor(
  backendUrl: string,
  authState: 'pending' | 'anonymous' | 'authenticated' | 'disabled',
  userId: string | undefined
): RunIndexScope | null {
  if (authState === 'disabled') {
    return { backendUrl }
  }
  if (authState === 'authenticated' && userId) {
    return { backendUrl, userId }
  }
  return null
}

function sameRunIndexScope(
  left: RunIndexScope | null,
  right: RunIndexScope | null
): boolean {
  return (
    left !== null &&
    right !== null &&
    left.backendUrl === right.backendUrl &&
    left.userId === right.userId
  )
}

/**
 * Discriminated on `kind`, not `ok`: this package inherits `strict: false`
 * from the repository tsconfig, which turns off `strictNullChecks` and with it
 * boolean-literal narrowing.
 */
export type SubmitRunResult =
  | { kind: 'ok'; runId: string }
  | { kind: 'error'; error: ApiFailure }

export function AppShell() {
  const [mobileNavigation, setMobileNavigation] = useState(false)
  const unsavedReview = useRef(false)
  const acceptedHash = useRef('')
  const reportUnsaved = useCallback((dirty: boolean) => {
    unsavedReview.current = dirty
  }, [])
  const [view, setView] = useState<ShellView>('resume')
  const [activeRunId, setActiveRunId] = useState<string | null>(null)
  const runBackView = useRef<ShellView>('runs')
  const runBackJob = useRef<{
    jobId: string
    tab: 'details' | 'assistant'
  } | null>(null)
  const [settings, setSettings] = useState<AppSettings>(defaultSettings)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [capabilities, setCapabilities] = useState<CapabilitiesState>({
    kind: 'loading',
  })
  const [recentRuns, setRecentRuns] = useState<
    Array<{ id: string; title: string; subtitle: string }>
  >([])
  const [logoutError, setLogoutError] = useState(false)
  const [logoutBusy, setLogoutBusy] = useState(false)
  const logoutInProgress = useRef(false)
  const [authUser, setAuthUser] = useState<AuthUser | null>(null)
  /**
   * `pending` until `/v1/auth/me` answers, then either the resolved identity
   * or `disabled` when this server has no auth configured. Treating a disabled
   * server as "not signed in" would strand every user on a login form whose
   * every request 503s, with no way past it.
   */
  const [authState, setAuthState] = useState<
    'pending' | 'anonymous' | 'authenticated' | 'disabled'
  >('pending')
  const [resetToken, setResetToken] = useState<string | null>(null)
  const [profileDraft, setProfileDraft] = useState<ProfileDraft>(EMPTY_PROFILE)
  const [localProfile, setLocalProfile] = useState<ProfileDraft | null>(null)
  const [localProfileLoadError, setLocalProfileLoadError] = useState<
    string | null
  >(null)
  const [launcherSessionDraft, setLauncherSessionDraft] =
    useState<LauncherSessionDraft | null>(null)
  const [launcherResetVersion, setLauncherResetVersion] = useState(0)
  const previousProfileStorageMode = useRef<'local' | 'server' | null>(null)
  const resolvedUserId = useRef<string | null>(null)
  const runIndexScope = runIndexScopeFor(
    settings.baseUrl,
    authState,
    authUser?.id
  )
  const runIndexScopeRef = useRef<RunIndexScope | null>(runIndexScope)
  runIndexScopeRef.current = runIndexScope
  const clientRef = useRef<AgentApiClient | null>(null)
  /**
   * Every profile report — a load on the profile page, or a save — bumps this
   * counter. A `GET` that was already in flight when a report arrived must
   * not overwrite it: the draft the user is looking at, possibly one they
   * just saved, is newer than any fetch started before it.
   */
  const profileReportGeneration = useRef(0)
  const reportProfile = useCallback((draft: ProfileDraft) => {
    profileReportGeneration.current += 1
    setProfileDraft(draft)
  }, [])

  // Settings live in localStorage, which is only available after mount.
  useEffect(() => {
    setSettings(loadSettings())
  }, [])

  useEffect(() => {
    const protectUnsavedWork = (event: BeforeUnloadEvent) => {
      if (!unsavedReview.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', protectUnsavedWork)
    return () => window.removeEventListener('beforeunload', protectUnsavedWork)
  }, [])

  // Restore only the current backend/identity's run index. A pending or
  // anonymous auth state has no safe history scope, and the old global index
  // must never be assigned to an account during upgrade.
  useEffect(() => {
    const scope = runIndexScopeFor(settings.baseUrl, authState, authUser?.id)
    if (!scope) {
      setRecentRuns([])
      return
    }
    setRecentRuns(
      loadRunIndex(scope).map((entry) => ({
        id: entry.id,
        title: entry.title,
        subtitle: `${new Date(entry.createdAt).toLocaleString('zh-CN')} · ${runStatusLabel(entry.lastStatus)}`,
      }))
    )
  }, [authState, authUser?.id, settings.baseUrl])

  // Deep-link the active view via the URL hash so a refresh keeps the view and
  // #plaza / #runs / #run/<id> are shareable.
  useEffect(() => {
    const applyHash = () => {
      const rawHash = window.location.hash
      if (
        rawHash &&
        !runIdFromHash(rawHash) &&
        !viewFromHash(rawHash) &&
        !resetTokenFromHash(rawHash)
      )
        return
      if (
        unsavedReview.current &&
        !window.confirm('当前有未保存的修改。离开会放弃这些修改，是否继续？')
      ) {
        window.history.replaceState(
          null,
          '',
          window.location.pathname +
            window.location.search +
            acceptedHash.current
        )
        return
      }
      unsavedReview.current = false
      acceptedHash.current = window.location.hash
      setResetToken(resetTokenFromHash(window.location.hash))
      const runId = runIdFromHash(window.location.hash)
      if (runId) {
        setActiveRunId(runId)
        return
      }
      const next =
        viewFromHash(window.location.hash) ??
        (window.location.hash === '' ? 'resume' : null)
      if (next) {
        setView(next)
        setActiveRunId(null)
      }
    }
    applyHash()
    window.addEventListener('hashchange', applyHash)
    return () => window.removeEventListener('hashchange', applyHash)
  }, [])

  const selectView = useCallback((next: ShellView) => {
    if (
      unsavedReview.current &&
      !window.confirm('当前有未保存的修改。离开会放弃这些修改，是否继续？')
    )
      return
    unsavedReview.current = false
    setMobileNavigation(false)
    setView(next)
    setActiveRunId(null)
    if (typeof window !== 'undefined') {
      window.location.hash = next === 'resume' ? '' : next
    }
  }, [])

  const clearUserTransientData = useCallback(() => {
    setLauncherSessionDraft(null)
    setLauncherResetVersion((version) => version + 1)
    setProfileDraft(EMPTY_PROFILE)
    setLocalProfile(null)
    setLocalProfileLoadError(null)
  }, [])

  const resetRunViewForScopeChange = useCallback(() => {
    unsavedReview.current = false
    runBackView.current = 'runs'
    runBackJob.current = null
    selectView('resume')
    clearUserTransientData()
  }, [clearUserTransientData, selectView])

  const openRun = useCallback(
    (
      runId: string,
      backTo: ShellView = 'runs',
      jobContext?: { jobId: string; tab: 'details' | 'assistant' }
    ) => {
      if (
        unsavedReview.current &&
        !window.confirm(
          '当前有未保存的修改。切换运行会放弃这些修改，是否继续？'
        )
      )
        return
      unsavedReview.current = false
      runBackView.current = backTo
      runBackJob.current = backTo === 'jobs' ? (jobContext ?? null) : null
      setMobileNavigation(false)
      setActiveRunId(runId)
      if (typeof window !== 'undefined') {
        window.location.hash = `run/${encodeURIComponent(runId)}`
      }
    },
    []
  )

  const handleAuthenticated = useCallback(
    (user: AuthUser) => {
      if (resolvedUserId.current && resolvedUserId.current !== user.id) {
        resetRunViewForScopeChange()
      } else {
        clearUserTransientData()
      }
      resolvedUserId.current = user.id
      setAuthUser(user)
      setAuthState('authenticated')
    },
    [clearUserTransientData, resetRunViewForScopeChange]
  )

  useEffect(() => {
    clientRef.current = new AgentApiClient({ baseUrl: settings.baseUrl })
    // Re-resolve the identity whenever the backend address changes; the cached
    // session belongs to the previous server.
    setAuthState('pending')
    let cancelled = false
    void clientRef.current.me().then((result) => {
      if (cancelled) {
        return
      }
      if (result.kind === 'ok') {
        if (
          resolvedUserId.current &&
          resolvedUserId.current !== result.data.id
        ) {
          resetRunViewForScopeChange()
        }
        resolvedUserId.current = result.data.id
        setAuthUser(result.data)
        setAuthState('authenticated')
        return
      }
      // A server with auth switched off answers 503 on every /v1/auth route.
      // That is "no accounts here", not "you are signed out" — showing the
      // login screen would be a dead end no credentials could pass.
      if (result.error.code === 'authentication_disabled') {
        if (resolvedUserId.current) {
          resetRunViewForScopeChange()
        }
        resolvedUserId.current = null
        setAuthUser(null)
        setAuthState('disabled')
        return
      }
      if (resolvedUserId.current) {
        resetRunViewForScopeChange()
      }
      resolvedUserId.current = null
      setAuthUser(null)
      setAuthState('anonymous')
    })
    return () => {
      cancelled = true
    }
  }, [resetRunViewForScopeChange, settings.baseUrl])

  // Capabilities drive every launcher option: styles, formats and file limits
  // come from the backend, never from hard-coded lists (integration rule #1).
  // `settings.baseUrl` is an intentional dependency: the effect must re-fetch
  // capabilities when the backend address changes, even though it reads the
  // client from a ref rather than from `settings` directly.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refetch on baseUrl change
  useEffect(() => {
    const client = clientRef.current
    if (!client) {
      return undefined
    }
    let cancelled = false
    const fetchCapabilities = async () => {
      setCapabilities({ kind: 'loading' })
      const result = await client.capabilities()
      if (cancelled) {
        return
      }
      if (result.kind === 'ok') {
        setCapabilities({ kind: 'ready', data: result.data })
      } else {
        setCapabilities({ kind: 'error', message: result.error.message })
      }
    }
    void fetchCapabilities()
    return () => {
      cancelled = true
    }
  }, [settings.baseUrl])

  /**
   * Manual retry after a capabilities failure. Uses a generation counter so
   * an effect-driven fetch and a button-driven retry can both run without
   * clobbering each other.
   */
  const capabilitiesRetry = useRef(0)
  const retryCapabilities = useCallback(() => {
    const client = clientRef.current
    if (!client) {
      return
    }
    const generation = capabilitiesRetry.current + 1
    capabilitiesRetry.current = generation
    setCapabilities({ kind: 'loading' })
    void client.capabilities().then((result) => {
      if (capabilitiesRetry.current !== generation) {
        return
      }
      if (result.kind === 'ok') {
        setCapabilities({ kind: 'ready', data: result.data })
      } else {
        setCapabilities({ kind: 'error', message: result.error.message })
      }
    })
  }, [])

  const capabilitiesReady =
    capabilities.kind === 'ready' && clientRef.current !== null

  /**
   * The profile block of the capability payload. Its absence means this
   * deployment predates `/v1/profile`, which the page has to say out loud
   * rather than offer an editor whose saves would go nowhere.
   */
  const profileCapability =
    capabilities.kind === 'ready' ? (capabilities.data.profile ?? null) : null

  /** Browser-only profiles are limited to explicitly unauthenticated instances. */
  const localProfileMode =
    capabilities.kind === 'ready' &&
    authState === 'disabled' &&
    profileCapability === null

  const profileStorageMode =
    capabilities.kind !== 'ready' || authState === 'pending'
      ? null
      : localProfileMode
        ? 'local'
        : 'server'

  useEffect(() => {
    if (profileStorageMode === null) {
      return
    }
    const previous = previousProfileStorageMode.current
    previousProfileStorageMode.current = profileStorageMode
    if (previous === null || previous === profileStorageMode) {
      return
    }
    setLauncherSessionDraft(null)
    setLauncherResetVersion((version) => version + 1)
  }, [profileStorageMode])

  useEffect(() => {
    const clearTransientData = () => {
      setLauncherSessionDraft(null)
      setLauncherResetVersion((version) => version + 1)
      setLocalProfile(null)
      setLocalProfileLoadError(null)
      setRecentRuns([])
      if (localProfileMode) {
        reportProfile(EMPTY_PROFILE)
      }
    }
    window.addEventListener(LOCAL_DATA_CLEARED_EVENT, clearTransientData)
    return () =>
      window.removeEventListener(LOCAL_DATA_CLEARED_EVENT, clearTransientData)
  }, [localProfileMode, reportProfile])

  useEffect(() => {
    if (!localProfileMode) {
      setLocalProfile(null)
      setLocalProfileLoadError(null)
      if (
        authState === 'anonymous' ||
        authState === 'disabled' ||
        (authState === 'authenticated' && profileCapability === null)
      ) {
        reportProfile(EMPTY_PROFILE)
      }
      return
    }

    const supported: SupportedOptions = {
      formats: capabilities.data.output?.formats ?? [],
      styles: (capabilities.data.output?.styles ?? []).map((style) => style.id),
    }
    const result = loadLocalProfile(settings.baseUrl, supported)
    if (result.kind === 'found') {
      setLocalProfile(result.profile)
      setLocalProfileLoadError(null)
      reportProfile(result.profile)
      return
    }
    setLocalProfile(null)
    setLocalProfileLoadError(result.kind === 'error' ? result.message : null)
    reportProfile(EMPTY_PROFILE)
  }, [
    authState,
    capabilities,
    localProfileMode,
    profileCapability,
    reportProfile,
    settings.baseUrl,
  ])

  const saveBrowserProfile = useCallback(
    async (draft: ProfileDraft) => {
      if (!localProfileMode) {
        return {
          kind: 'error' as const,
          message: '本机档案保存只在无认证单用户模式下可用。',
        }
      }
      const profile = { ...draft, materials: [] }
      const result = await persistLocalProfile(settings.baseUrl, profile)
      if (result.kind === 'ok') {
        setLocalProfile(profile)
        setLocalProfileLoadError(null)
        reportProfile(profile)
      }
      return result
    },
    [localProfileMode, reportProfile, settings.baseUrl]
  )

  /**
   * Fetch the saved profile as soon as the session resolves.
   *
   * The launcher used to claim "档案里还没有基础简历" until the user first
   * opened the profile page, because only `ProfileView` ever fetched the
   * profile: a run started directly after login went out with an empty
   * candidate input even though the account already had a resume. The
   * feature's core promise is that the profile is the default input of
   * every run, so the shell — which owns the run submission — has to know
   * about it from the moment there is a session.
   *
   * A GET in flight when the profile page reports its own load or save is
   * dropped rather than applied: the newer draft wins.
   */
  useEffect(() => {
    if (authState !== 'authenticated' || profileCapability === null) {
      return undefined
    }
    const client = clientRef.current
    if (!client) {
      return undefined
    }
    let cancelled = false
    const generation = profileReportGeneration.current
    const supported: SupportedOptions = {
      formats:
        capabilities.kind === 'ready'
          ? (capabilities.data.output?.formats ?? [])
          : [],
      styles:
        capabilities.kind === 'ready'
          ? (capabilities.data.output?.styles ?? []).map((style) => style.id)
          : [],
    }
    void client.getProfile().then((result) => {
      if (cancelled || result.kind !== 'found') {
        return
      }
      if (profileReportGeneration.current !== generation) {
        return
      }
      setProfileDraft(normalizeProfile(result.profile, supported))
    })
    return () => {
      cancelled = true
    }
  }, [authState, profileCapability, capabilities])

  /** Signing out clears transient workbench/profile drafts, not the saved profile. */
  const logout = useCallback(async () => {
    if (logoutInProgress.current) return
    if (
      unsavedReview.current &&
      !window.confirm('当前有尚未保存的修改。退出会放弃这些修改，是否继续？')
    )
      return
    logoutInProgress.current = true
    setLogoutBusy(true)
    setLogoutError(false)
    try {
      const client = clientRef.current
      if (!client) {
        setLogoutError(true)
        return
      }
      const result = await client.logout()
      if (result.kind === 'error') {
        setLogoutError(true)
        return
      }
    } catch {
      setLogoutError(true)
      return
    } finally {
      logoutInProgress.current = false
      setLogoutBusy(false)
    }
    resetRunViewForScopeChange()
    resolvedUserId.current = null
    setAuthUser(null)
    setAuthState('anonymous')
  }, [resetRunViewForScopeChange])

  const submitRun = useCallback(
    async (payload: LauncherSubmitPayload): Promise<SubmitRunResult> => {
      const scope = runIndexScopeFor(settings.baseUrl, authState, authUser?.id)
      const client = clientRef.current
      if (!client) {
        return {
          kind: 'error',
          error: {
            code: 'network_error',
            message: '客户端未初始化',
            requestId: 'local',
          },
        }
      }
      const result = await client.createRunMultipart({
        jobDescription: payload.jobDescription,
        candidateYaml: payload.candidateYaml,
        preferences: payload.preferences,
        jobFiles: payload.jobFiles,
        candidateFiles: payload.candidateFiles,
      })
      if (result.kind !== 'ok') {
        return { kind: 'error', error: result.error }
      }
      const run = result.data
      if (scope) {
        const index = upsertRunIndexEntry(
          {
            id: run.id,
            title: payload.title,
            createdAt: run.createdAt,
            lastStatus: run.status,
          },
          loadRunIndex(scope),
          scope
        )
        // Re-read the whole index so an earlier run is not pushed off the
        // list, but don't show it if the viewer switched backend or account
        // while the run request was in flight.
        if (sameRunIndexScope(scope, runIndexScopeRef.current)) {
          setRecentRuns(
            index.map((entry) => ({
              id: entry.id,
              title: entry.title,
              subtitle: `${new Date(entry.createdAt).toLocaleString('zh-CN')} · ${runStatusLabel(entry.lastStatus)}`,
            }))
          )
        }
      }
      return { kind: 'ok', runId: run.id }
    },
    [authState, authUser?.id, settings.baseUrl]
  )

  const rememberJobRuns = useCallback(
    (runs: JobRunHistoryEntry[]) => {
      const scope = runIndexScopeFor(settings.baseUrl, authState, authUser?.id)
      if (!scope || runs.length === 0) return
      const byId = new Map(
        loadRunIndex(scope).map((entry) => [entry.id, entry])
      )
      for (const entry of runs) {
        const status =
          entry.run.runStatus ??
          (entry.run.state === 'missing' ? 'lost' : 'queued')
        byId.set(entry.run.runId, {
          id: entry.run.runId,
          title: entry.company
            ? `${entry.title} · ${entry.company}`
            : entry.title,
          createdAt: entry.run.createdAt,
          lastStatus: status,
        })
      }
      let index: ReturnType<typeof loadRunIndex> = []
      for (const entry of [...byId.values()].sort((left, right) =>
        left.createdAt.localeCompare(right.createdAt)
      )) {
        index = upsertRunIndexEntry(entry, index, scope)
      }
      if (sameRunIndexScope(scope, runIndexScopeRef.current)) {
        setRecentRuns(
          index.map((entry) => ({
            id: entry.id,
            title: entry.title,
            subtitle: `${new Date(entry.createdAt).toLocaleString('zh-CN')} · ${runStatusLabel(entry.lastStatus)}`,
          }))
        )
      }
    },
    [authState, authUser?.id, settings.baseUrl]
  )

  const handleRunStatusChange = useCallback(
    (runId: string, status: string) => {
      const scope = runIndexScopeFor(settings.baseUrl, authState, authUser?.id)
      if (!scope || status === 'idle') {
        return
      }
      const current = loadRunIndex(scope)
      const existing = current.find((entry) => entry.id === runId)
      if (!existing || existing.lastStatus === status) {
        return
      }
      const updated = updateRunStatus(runId, status, current, scope)
      if (sameRunIndexScope(scope, runIndexScopeRef.current)) {
        setRecentRuns(
          updated.map((entry) => ({
            id: entry.id,
            title: entry.title,
            subtitle: `${new Date(entry.createdAt).toLocaleString('zh-CN')} · ${runStatusLabel(entry.lastStatus)}`,
          }))
        )
      }
    },
    [authState, authUser?.id, settings.baseUrl]
  )

  const deleteRun = useCallback(
    async (runId: string): Promise<RunHistoryDeleteResult> => {
      const scope = runIndexScopeFor(settings.baseUrl, authState, authUser?.id)
      const client = clientRef.current
      if (!scope || !client) {
        return {
          kind: 'error',
          message: '无法确认当前账号与服务，请刷新后重试。',
        }
      }

      let result: ApiResult<null>
      try {
        result = await client.deleteRun(runId)
      } catch {
        return {
          kind: 'error',
          message: '暂时无法确认删除状态。记录仍在列表中，请检查连接后重试。',
        }
      }

      if (
        result.kind === 'error' &&
        result.error.code !== 'run_not_found' &&
        result.error.status !== 404
      ) {
        if (result.error.code === 'run_not_deletable') {
          return { kind: 'not_deletable' }
        }
        return {
          kind: 'error',
          message: '删除未完成，记录仍在列表中。请检查连接后重试。',
        }
      }

      const remaining = removeRunIndexEntry(runId, loadRunIndex(scope), scope)
      const stillCurrentScope = sameRunIndexScope(
        scope,
        runIndexScopeRef.current
      )
      if (stillCurrentScope) {
        setRecentRuns(
          remaining.map((entry) => ({
            id: entry.id,
            title: entry.title,
            subtitle: `${new Date(entry.createdAt).toLocaleString('zh-CN')} · ${runStatusLabel(entry.lastStatus)}`,
          }))
        )
      }

      if (stillCurrentScope && activeRunId === runId) {
        unsavedReview.current = false
        setActiveRunId(null)
        setView('runs')
        if (typeof window !== 'undefined') window.location.hash = 'runs'
      }

      return result.kind === 'error'
        ? { kind: 'not_found' }
        : { kind: 'deleted' }
    },
    [activeRunId, authState, authUser?.id, settings.baseUrl]
  )

  function handleSaveSettings(next: AppSettings) {
    if (settings.baseUrl !== next.baseUrl) {
      if (
        unsavedReview.current &&
        !window.confirm(
          '岗位助手有未发送的消息。切换后端会离开当前账号和会话，是否继续？'
        )
      ) {
        return
      }
      resetRunViewForScopeChange()
    }
    setSettings(next)
    saveSettings(next)
  }

  const launcherKey = `${activeRunId ?? view}:${launcherResetVersion}`

  if (resetToken && clientRef.current) {
    return (
      <AuthView
        client={clientRef.current}
        resetToken={resetToken}
        oauthProviders={
          capabilities.kind === 'ready'
            ? (capabilities.data.runtime?.oauthProviders ?? [])
            : []
        }
        registration={
          capabilities.kind === 'ready'
            ? (capabilities.data.runtime?.registration ?? 'open')
            : 'open'
        }
        onAuthenticated={(user) => {
          handleAuthenticated(user)
        }}
      />
    )
  }
  if (authState === 'pending' || !clientRef.current) {
    return (
      <div className="bg-background-muted text-foreground-muted flex min-h-screen items-center justify-center text-sm">
        正在连接账户…
      </div>
    )
  }
  if (authState === 'anonymous') {
    return (
      <AuthView
        client={clientRef.current}
        oauthProviders={
          capabilities.kind === 'ready'
            ? (capabilities.data.runtime?.oauthProviders ?? [])
            : []
        }
        registration={
          capabilities.kind === 'ready'
            ? (capabilities.data.runtime?.registration ?? 'open')
            : 'open'
        }
        onAuthenticated={(user) => {
          handleAuthenticated(user)
        }}
      />
    )
  }

  const navigation = (
    <Sidebar
      activeItem={activeRunId ? runBackView.current : view}
      recentRuns={recentRuns}
      onSelectItem={selectView}
      onSelectRun={openRun}
      onOpenSettings={() => {
        setMobileNavigation(false)
        setSettingsOpen(true)
      }}
      userEmail={authUser?.email}
      // Absent unless there is a session: `/v1/auth/logout` 503s on a server
      // with auth disabled, so the control must not exist there.
      onLogout={authState === 'authenticated' ? () => void logout() : undefined}
    />
  )

  return (
    <MotionConfig reducedMotion="user">
      <SidebarProvider
        openMobile={mobileNavigation}
        onOpenMobileChange={setMobileNavigation}
        className="h-dvh min-h-0 overflow-hidden"
        style={
          {
            '--sidebar-width': '16rem',
            '--sidebar-width-icon': '3rem',
            '--header-height': 'calc(var(--spacing) * 12)',
          } as React.CSSProperties
        }
      >
        {navigation}
        <SidebarInset className="min-h-0 min-w-0 overflow-hidden">
          <WorkspaceContainer className="h-dvh min-h-0">
            {activeRunId || view !== 'resume' ? (
              <WorkspaceHeader>
                <WorkspaceSidebarTrigger className="md:hidden" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
                  {activeRunId
                    ? '定制工作区'
                    : (
                        {
                          resume: '我的简历',
                          jobs: '求职看板',
                          new: '新建定制',
                          plaza: '使用指南',
                          runs: '运行记录',
                          profile: '个人主页',
                        } as Record<ShellView, string>
                      )[view]}
                </span>

                <div className="ml-auto flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="个人主页"
                    onClick={() => selectView('profile')}
                  >
                    <UserRound />
                    <span className="hidden sm:inline">个人主页</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="设置"
                    onClick={() => setSettingsOpen(true)}
                  >
                    <Settings />
                  </Button>
                </div>
              </WorkspaceHeader>
            ) : null}
            <div
              id="content"
              className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto"
            >
              {logoutError ? (
                <div className="px-4 pt-4 lg:px-6">
                  <Alert>
                    <TriangleAlert />
                    <AlertTitle>暂时无法确认注销状态。</AlertTitle>
                    <AlertDescription>
                      当前仍保持登录，请检查连接后重试。
                    </AlertDescription>
                    <AlertAction>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        aria-label="重试退出登录"
                        disabled={logoutBusy}
                        onClick={() => void logout()}
                      >
                        {logoutBusy ? '正在退出…' : '重试'}
                      </Button>
                    </AlertAction>
                  </Alert>
                </div>
              ) : null}
              {activeRunId ? (
                clientRef.current ? (
                  <WorkbenchView
                    key={activeRunId}
                    runId={activeRunId}
                    client={clientRef.current}
                    onBack={() => selectView(runBackView.current)}
                    backLabel={
                      runBackView.current === 'jobs'
                        ? '返回求职看板'
                        : '返回运行记录'
                    }
                    onStartNew={() => selectView('new')}
                    onRunStatusChange={handleRunStatusChange}
                    onUnsavedChange={reportUnsaved}
                    styleOptions={
                      capabilities.kind === 'ready'
                        ? (capabilities.data.output?.styles ?? [])
                        : []
                    }
                  />
                ) : null
              ) : view === 'resume' ? (
                <StudentResumeWorkspace
                  key={`${settings.baseUrl}:${authState}:${authUser?.id ?? 'local'}`}
                  scopeKey={`${settings.baseUrl}:${authState}:${authUser?.id ?? 'local'}`}
                  client={clientRef.current}
                  onUnsavedChange={reportUnsaved}
                />
              ) : view === 'jobs' ? (
                <JobWorkspace
                  key={`${settings.baseUrl}:${authState}:${authUser?.id ?? 'local'}`}
                  client={clientRef.current}
                  initialSelectedJobId={runBackJob.current?.jobId}
                  initialTab={runBackJob.current?.tab}
                  runPreferences={
                    profileDraft.preferences ??
                    (capabilities.kind === 'ready'
                      ? (availablePresets(capabilities.data)[0]?.preferences ??
                        null)
                      : null)
                  }
                  onRunsObserved={rememberJobRuns}
                  onOpenRun={(runId, jobId, tab) =>
                    openRun(runId, 'jobs', { jobId, tab })
                  }
                  onGoToResume={() => selectView('resume')}
                  onUnsavedChange={reportUnsaved}
                />
              ) : view === 'profile' ? (
                <ProfileView
                  client={clientRef.current}
                  user={authUser}
                  // The capability payload is the only thing that says whether this
                  // deployment serves the profile routes at all; without it the page
                  // would offer an editor whose saves silently go nowhere.
                  supportsProfile={
                    capabilitiesReady && profileCapability !== null
                  }
                  localProfileMode={localProfileMode}
                  localProfile={localProfile}
                  localProfileLoadError={localProfileLoadError}
                  onSaveLocalProfile={saveBrowserProfile}
                  styleOptions={
                    capabilities.kind === 'ready'
                      ? (capabilities.data.output?.styles ?? [])
                      : []
                  }
                  formatOptions={
                    capabilities.kind === 'ready'
                      ? (capabilities.data.output?.formats ?? [])
                      : []
                  }
                  maxMaterials={profileCapability?.materials ?? 0}
                  onProfileChange={reportProfile}
                  onUnsavedChange={reportUnsaved}
                  onLogout={logout}
                />
              ) : view === 'new' ? (
                <LauncherView
                  key={launcherKey}
                  capabilities={capabilities}
                  onSubmitRun={submitRun}
                  onSubmitted={(runId) => openRun(runId)}
                  onRetryCapabilities={retryCapabilities}
                  onOpenSettings={() => setSettingsOpen(true)}
                  client={clientRef.current}
                  profileResume={profileDraft.resumeYaml}
                  profilePreferences={profileDraft.preferences}
                  onOpenProfile={() => selectView('profile')}
                  initialDraft={launcherSessionDraft}
                  onDraftChange={setLauncherSessionDraft}
                />
              ) : view === 'plaza' ? (
                <CapabilityPlaza
                  onOpenCapability={(target) =>
                    selectView(
                      target === 'profile' ||
                        target === 'resume' ||
                        target === 'jobs'
                        ? target
                        : 'new'
                    )
                  }
                />
              ) : (
                <RunHistoryView
                  runs={recentRuns}
                  onOpenRun={openRun}
                  onDeleteRun={deleteRun}
                  runStore={
                    capabilities.kind === 'ready'
                      ? capabilities.data.runtime?.runStore
                      : undefined
                  }
                />
              )}
            </div>
          </WorkspaceContainer>
        </SidebarInset>

        <SettingsDialog
          open={settingsOpen}
          settings={settings}
          onClose={() => setSettingsOpen(false)}
          onSave={handleSaveSettings}
        />
      </SidebarProvider>
    </MotionConfig>
  )
}
