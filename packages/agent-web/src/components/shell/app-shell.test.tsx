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

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  JobAssistantResponse,
  JobAssistantTurn,
  JobRecord,
} from '@/lib/api/types'
import { loadRunIndex, runIndexStorageKey } from '@/lib/runs-index'
import { RUNS_STORAGE_KEY, SETTINGS_STORAGE_KEY } from '@/lib/settings'

async function requestLogout() {
  fireEvent.click(screen.getByRole('button', { name: '账户菜单' }))
  const action = await screen.findByRole('menuitem', { name: '退出登录' })
  await act(async () => {
    fireEvent.click(action)
  })
}

async function openStudentManualEditor() {
  if (!screen.queryByRole('button', { name: '手动编辑' })) {
    fireEvent.click(screen.getByRole('button', { name: '简历预览' }))
  }
  fireEvent.click(await screen.findByRole('button', { name: '手动编辑' }))
}

interface TestCapabilities {
  output: {
    formats: string[]
    styles: Array<{
      id: string
      label: string
      description: string
      template: string
    }>
  }
  runtime: {
    authentication: 'enabled' | 'disabled'
    providerConfigured?: boolean
    runStore?: 'memory' | 'sqlite'
  }
  profile?: { materials: number }
}

const CAPABILITIES: TestCapabilities = {
  output: {
    formats: ['yaml', 'html', 'pdf'],
    styles: [
      {
        id: 'ats-compact',
        label: 'ATS',
        description: '',
        template: 'jake',
      },
    ],
  },
  runtime: {
    authentication: 'enabled',
    providerConfigured: true,
    runStore: 'sqlite',
  },
  profile: { materials: 50 },
}

const LOCAL_CAPABILITIES = {
  output: CAPABILITIES.output,
  runtime: {
    authentication: 'disabled' as const,
    providerConfigured: true,
    runStore: 'sqlite' as const,
  },
}

const AUTH_USER = {
  id: 'u1',
  email: 'shell@example.com',
  createdAt: '2026-09-17T12:00:00.000Z',
}

const SECOND_USER = {
  id: 'u2',
  email: 'other@example.com',
  createdAt: '2026-09-18T12:00:00.000Z',
}
let currentLoginUser = AUTH_USER

let currentMeResult:
  | { kind: 'ok'; data: typeof AUTH_USER }
  | {
      kind: 'error'
      error: {
        code: string
        message: string
        requestId?: string
        status?: number
      }
    } = { kind: 'ok', data: AUTH_USER }
let currentCapabilities: TestCapabilities = CAPABILITIES
let currentJobs: JobRecord[] = []
let currentJobAssistant: JobAssistantResponse = {
  session: null,
  mode: 'offline',
}
let assistantAfterConfirm: JobAssistantResponse = {
  session: null,
  mode: 'offline',
}

const PROFILE = {
  resumeYaml: 'content:\n  basics:\n    name: 包安心\n',
  preferences: {},
  materials: [],
  createdAt: '2026-09-17T12:00:00.000Z',
  updatedAt: '2026-09-17T12:00:00.000Z',
  payload: '{}',
}

const getProfile = vi.fn(async () => ({
  kind: 'found' as const,
  profile: PROFILE,
}))

const NEW_YAML =
  'content:\n  basics:\n    name: 包安心\n  education:\n    - institution: 某大学\n'

const putProfile = vi.fn(async () => ({
  kind: 'ok' as const,
  data: {
    createdAt: '2026-09-17T12:00:00.000Z',
    updatedAt: '2026-09-17T13:00:00.000Z',
  },
}))

const createRunMultipart = vi.fn(async () => ({
  kind: 'ok' as const,
  data: {
    id: 'local-run',
    createdAt: '2026-09-17T13:00:00.000Z',
    status: 'queued',
  },
}))

const chat = vi.fn(async () => ({
  kind: 'ok' as const,
  data: { reply: '收到。', readyToGenerate: true },
}))

const login = vi.fn(async () => ({
  kind: 'ok' as const,
  data: { user: currentLoginUser },
}))
type FakeApiResult =
  | { kind: 'ok'; data: null }
  | {
      kind: 'error'
      error: {
        code: string
        message: string
        status?: number
        requestId?: string
      }
    }
const logout = vi.fn<() => Promise<FakeApiResult>>(async () => ({
  kind: 'ok',
  data: null,
}))
const deleteRunRequest = vi.fn<() => Promise<FakeApiResult>>(async () => ({
  kind: 'ok',
  data: null,
}))

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>()
  class FakeAgentApiClient {
    me = vi.fn(async () => currentMeResult)
    login = login
    capabilities = vi.fn(async () => ({
      kind: 'ok' as const,
      data: currentCapabilities,
    }))
    getProfile = getProfile
    getJobs = vi.fn(async () => ({
      kind: 'ok' as const,
      data: { jobs: currentJobs },
    }))
    getCurrentStudentResume = vi.fn(async () => ({
      kind: 'ok' as const,
      data: null,
    }))
    getJobAssistant = vi.fn(async () => ({
      kind: 'ok' as const,
      data: currentJobAssistant,
    }))
    sendJobAssistantMessage = vi.fn(async () => ({
      kind: 'ok' as const,
      data: { session: null, mode: 'offline' as const },
    }))
    retryJobAssistantTurn = vi.fn(async () => ({
      kind: 'ok' as const,
      data: { session: null, mode: 'offline' as const },
    }))
    cancelJobAssistantTurn = vi.fn(async () => ({
      kind: 'ok' as const,
      data: { session: null, mode: 'offline' as const },
    }))
    confirmJobAssistantTurn = vi.fn(async () => {
      currentJobAssistant = assistantAfterConfirm
      return { kind: 'ok' as const, data: assistantAfterConfirm }
    })
    deleteJobAssistant = vi.fn(async () => ({
      kind: 'ok' as const,
      data: null,
    }))
    putProfile = putProfile
    deleteProfile = vi.fn(async () => ({ kind: 'ok' as const, data: null }))
    deleteRun = (...args: Parameters<typeof deleteRunRequest>) =>
      deleteRunRequest(...args)
    createRunMultipart = createRunMultipart
    chat = chat
    getRun = vi.fn(async () => ({ kind: 'not_found' as const }))
    logout = logout
  }
  return { ...actual, AgentApiClient: FakeAgentApiClient }
})

const { AppShell } = await import('@/components/shell/app-shell')

describe('AppShell · profile wiring', () => {
  beforeEach(() => {
    getProfile.mockClear()
    putProfile.mockClear()
    createRunMultipart.mockClear()
    chat.mockClear()
    localStorage.clear()
    currentMeResult = { kind: 'ok', data: AUTH_USER }
    currentLoginUser = AUTH_USER
    currentCapabilities = CAPABILITIES
    currentJobs = []
    currentJobAssistant = { session: null, mode: 'offline' }
    assistantAfterConfirm = { session: null, mode: 'offline' }
    logout.mockReset()
    logout.mockResolvedValue({ kind: 'ok', data: null })
    deleteRunRequest.mockReset()
    deleteRunRequest.mockResolvedValue({ kind: 'ok', data: null })
    window.history.replaceState(null, '', '/#new')
  })

  it('opens a blank student resume by default without a JD or model run', async () => {
    window.history.replaceState(null, '', '/')
    currentCapabilities = LOCAL_CAPABILITIES
    currentMeResult = {
      kind: 'error',
      error: {
        code: 'authentication_disabled',
        message: 'disabled',
        status: 503,
      },
    }
    render(<AppShell />)
    await screen.findByRole('textbox', { name: '写下你做过的事情' })
    await openStudentManualEditor()
    expect(await screen.findByLabelText('姓名')).toHaveProperty('value', '')
    expect(screen.getByRole('button', { name: '我的简历' })).toBeTruthy()
    expect(createRunMultipart).not.toHaveBeenCalled()
  })

  it('opens the server-backed job workspace from its deep link', async () => {
    window.history.replaceState(null, '', '/#jobs')
    currentCapabilities = LOCAL_CAPABILITIES
    currentMeResult = {
      kind: 'error',
      error: {
        code: 'authentication_disabled',
        message: 'disabled',
        status: 503,
      },
    }

    render(<AppShell />)

    expect(
      await screen.findByRole('heading', { name: '求职看板' })
    ).toBeTruthy()
    expect(await screen.findByText('这个阶段还没有岗位。')).toBeTruthy()
  })

  it('returns from an assistant-created Run to the same job and assistant tab', async () => {
    const job: JobRecord = {
      id: 'job-assistant-back',
      revision: 2,
      createdAt: '2026-11-01T08:00:00.000Z',
      updatedAt: '2026-11-01T09:00:00.000Z',
      title: '前端开发实习生',
      company: '示例科技',
      location: '杭州',
      sourceUrl: '',
      jobDescription: '参与React页面和组件维护。',
      status: 'saved',
      notes: '',
      appliedOn: null,
      nextActionOn: null,
      runs: [],
    }
    const proposal: JobAssistantTurn = {
      id: 'assistant-turn-1',
      idempotencyKey: 'assistant-turn-key-1',
      message: '为这个岗位准备定制简历',
      reply: '我会使用已保存的基础简历。',
      status: 'awaiting_confirmation',
      needsInput: false,
      mode: 'model',
      steps: [
        {
          id: 'tailor-proposal',
          tool: 'tailor_resume',
          status: 'awaiting_confirmation',
          summary: '准备创建岗位定制任务。',
          result: {
            kind: 'tailor_proposal',
            action: 'generate_tailored_resume',
            jobTitle: job.title,
            summary: '根据岗位要求整理一份可审阅的简历。',
            jobRevision: job.revision,
            resumeId: 'resume-1',
            resumeRevision: 2,
            preferences: { styles: ['ats-compact'], formats: ['yaml', 'pdf'] },
          },
        },
      ],
      jobRevision: job.revision,
      resumeId: 'resume-1',
      resumeRevision: 2,
      createdAt: '2026-11-01T09:00:00.000Z',
      updatedAt: '2026-11-01T09:00:00.000Z',
      usage: { modelCalls: 1, durationMs: 500, transportAttempts: 1 },
    }
    const runReference = {
      kind: 'run_reference' as const,
      runId: 'assistant-run-1',
      runStatus: 'queued' as const,
      createdAt: '2026-11-01T09:01:00.000Z',
      jobRevision: job.revision,
      resumeId: 'resume-1',
      resumeRevision: 2,
    }
    const completedTurn: JobAssistantTurn = {
      ...proposal,
      status: 'completed',
      reply: '简历定制已就绪。你可以查看匹配依据和继续审阅。',
      steps: [
        ...proposal.steps,
        {
          id: 'run-reference-step',
          tool: 'run_reference',
          status: 'succeeded',
          summary: '已创建岗位定制任务。',
          result: runReference,
        },
      ],
    }
    const assistantSession = {
      id: 'assistant-session-1',
      jobId: job.id,
      status: 'active' as const,
      revision: 1,
      createdAt: proposal.createdAt,
      updatedAt: proposal.updatedAt,
      turns: [proposal],
    }
    currentJobs = [job]
    currentCapabilities = LOCAL_CAPABILITIES
    currentMeResult = {
      kind: 'error',
      error: {
        code: 'authentication_disabled',
        message: 'disabled',
        status: 503,
      },
    }
    window.history.replaceState(null, '', '/#jobs')
    currentJobAssistant = { session: assistantSession, mode: 'model' }
    assistantAfterConfirm = {
      session: {
        ...assistantSession,
        revision: 2,
        turns: [completedTurn],
        updatedAt: completedTurn.updatedAt,
      },
      mode: 'model',
    }

    render(<AppShell />)
    fireEvent.click(await screen.findByRole('tab', { name: '岗位助手' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '确认生成定制简历' })
    )

    fireEvent.click(await screen.findByRole('button', { name: '返回求职看板' }))

    expect(await screen.findByRole('heading', { name: job.title })).toBeTruthy()
    expect(
      await screen.findByText('简历定制已就绪。你可以查看匹配依据和继续审阅。')
    ).toBeTruthy()
    expect(
      screen
        .getByRole('tab', { name: '岗位助手' })
        .getAttribute('aria-selected')
    ).toBe('true')
  })

  it('keeps an unsent assistant message when the user cancels a backend switch', async () => {
    currentJobs = [
      {
        id: 'job-unsent',
        revision: 1,
        createdAt: '2026-11-01T08:00:00.000Z',
        updatedAt: '2026-11-01T08:00:00.000Z',
        title: '前端开发实习生',
        company: '示例科技',
        location: '杭州',
        sourceUrl: '',
        jobDescription: '参与React页面开发。',
        status: 'saved',
        notes: '',
        appliedOn: null,
        nextActionOn: null,
        runs: [],
      },
    ]
    currentCapabilities = LOCAL_CAPABILITIES
    currentMeResult = {
      kind: 'error',
      error: {
        code: 'authentication_disabled',
        message: 'disabled',
        status: 503,
      },
    }
    currentJobAssistant = { session: null, mode: 'offline' }
    window.history.replaceState(null, '', '/#jobs')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<AppShell />)

    fireEvent.click(await screen.findByRole('tab', { name: '岗位助手' }))
    await screen.findByText('规则演示')
    const composer = await screen.findByRole('textbox', {
      name: '发给岗位助手的消息',
    })
    fireEvent.change(composer, { target: { value: '继续看看我的项目经历' } })
    await waitFor(() => expect(confirm).not.toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    fireEvent.change(screen.getByLabelText('后端地址'), {
      target: { value: 'https://other.example' },
    })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    expect(confirm).toHaveBeenCalledOnce()
    expect(
      await screen.findByRole('textbox', { name: '发给岗位助手的消息' })
    ).toHaveProperty('value', '继续看看我的项目经历')
  })

  it('warns before a browser refresh would discard an unsent assistant message', async () => {
    currentJobs = [
      {
        id: 'job-unsent-refresh',
        revision: 1,
        createdAt: '2026-11-01T08:00:00.000Z',
        updatedAt: '2026-11-01T08:00:00.000Z',
        title: '前端开发实习生',
        company: '示例科技',
        location: '杭州',
        sourceUrl: '',
        jobDescription: '参与React页面开发。',
        status: 'saved',
        notes: '',
        appliedOn: null,
        nextActionOn: null,
        runs: [],
      },
    ]
    currentCapabilities = LOCAL_CAPABILITIES
    currentMeResult = {
      kind: 'error',
      error: {
        code: 'authentication_disabled',
        message: 'disabled',
        status: 503,
      },
    }
    currentJobAssistant = { session: null, mode: 'offline' }
    window.history.replaceState(null, '', '/#jobs')
    render(<AppShell />)

    fireEvent.click(await screen.findByRole('tab', { name: '岗位助手' }))
    await screen.findByText('规则演示')
    fireEvent.change(
      await screen.findByRole('textbox', { name: '发给岗位助手的消息' }),
      { target: { value: '这段经历和岗位匹配吗？' } }
    )
    const beforeUnload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(beforeUnload)

    expect(beforeUnload.defaultPrevented).toBe(true)
  })

  it('adds job-linked runs to the current owner history index', async () => {
    const backendUrl = 'http://127.0.0.1:8877'
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ baseUrl: backendUrl })
    )
    currentJobs = [
      {
        id: 'job-1',
        revision: 1,
        createdAt: '2026-10-31T08:00:00.000Z',
        updatedAt: '2026-11-01T08:00:00.000Z',
        title: '前端开发实习生',
        company: '示例科技',
        location: '杭州',
        sourceUrl: '',
        jobDescription: '负责 React 页面开发。',
        status: 'saved',
        notes: '',
        appliedOn: null,
        nextActionOn: null,
        runs: [
          {
            runId: 'job-run-1',
            state: 'started',
            runStatus: 'completed',
            createdAt: '2026-11-01T09:00:00.000Z',
            resumeId: 'resume-1',
            resumeRevision: 1,
            jobRevision: 1,
          },
        ],
      },
    ]
    window.history.replaceState(null, '', '/#jobs')
    currentCapabilities = CAPABILITIES
    currentMeResult = { kind: 'ok', data: AUTH_USER }

    render(<AppShell />)
    expect(
      await screen.findByRole('heading', { name: '求职看板' })
    ).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: '运行记录' }))

    expect(
      await screen.findByRole('heading', { name: '运行记录' })
    ).toBeTruthy()
    expect(
      await screen.findAllByText('前端开发实习生 · 示例科技')
    ).toHaveLength(2)
    expect(
      loadRunIndex({ backendUrl, userId: AUTH_USER.id }).map(
        (entry) => entry.id
      )
    ).toContain('job-run-1')
    expect(loadRunIndex({ backendUrl, userId: SECOND_USER.id })).toEqual([])
    const browserStorage = Array.from(
      { length: localStorage.length },
      (_, index) => localStorage.getItem(localStorage.key(index) ?? '') ?? ''
    ).join('\n')
    expect(browserStorage).not.toContain('负责 React 页面开发。')
  })
  it('keeps a just-edited student draft when the user cancels signing out', async () => {
    window.history.replaceState(null, '', '/')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const view = render(<AppShell />)
    await screen.findByRole('textbox', { name: '写下你做过的事情' })
    await openStudentManualEditor()
    fireEvent.change(screen.getByRole('textbox', { name: '姓名' }), {
      target: { value: '尚未保存的姓名' },
    })
    await requestLogout()
    expect(confirm).toHaveBeenCalled()
    expect(logout).not.toHaveBeenCalled()
    expect(screen.getByRole('textbox', { name: '姓名' })).toHaveProperty(
      'value',
      '尚未保存的姓名'
    )
    view.unmount()
    confirm.mockRestore()
  })

  it('shows the saved profile as the run input right after login', async () => {
    // The launcher used to claim "档案里还没有基础简历" until the user visited
    // the profile page, because only ProfileView ever fetched the profile. A
    // run started directly after login therefore silently ran without the
    // resume the account already had.
    render(<AppShell />)

    await waitFor(() => {
      expect(screen.getByText(/本次会以个人主页的基础简历/)).toBeTruthy()
    })
    expect(getProfile).toHaveBeenCalled()
  })

  it('shows readable labels for restored run statuses', async () => {
    const backendUrl = 'http://127.0.0.1:8877'
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ baseUrl: backendUrl })
    )
    localStorage.setItem(
      runIndexStorageKey({ backendUrl, userId: AUTH_USER.id }),
      JSON.stringify(
        [
          'queued',
          'running',
          'needs_input',
          'completed',
          'failed',
          'other',
        ].map((lastStatus) => ({
          id: lastStatus,
          title: `${lastStatus}-run`,
          createdAt: '2026-10-20T00:00:00.000Z',
          lastStatus,
        }))
      )
    )

    render(<AppShell />)

    await waitFor(() => {
      expect(screen.getByText(/排队中/)).toBeTruthy()
      expect(screen.getByText(/等待补充/)).toBeTruthy()
      expect(screen.getByText(/已完成/)).toBeTruthy()
      expect(screen.getByText(/失败/)).toBeTruthy()
      expect(screen.getAllByText(/执行中/)).toHaveLength(2)
    })
    expect(screen.queryByText(/· queued$/)).toBeNull()
    expect(screen.queryByText(/· needs_input$/)).toBeNull()
  })

  it('keeps a first-load run deep link but clears the active run on backend change', async () => {
    const backendOne = 'http://127.0.0.1:8877'
    const backendTwo = 'http://127.0.0.1:8878'
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ baseUrl: backendOne })
    )
    localStorage.setItem(
      runIndexStorageKey({ backendUrl: backendOne, userId: AUTH_USER.id }),
      JSON.stringify([
        {
          id: 'backend-one-run',
          title: 'backend-one-run',
          createdAt: '2026-10-20T00:00:00.000Z',
          lastStatus: 'completed',
        },
      ])
    )
    localStorage.setItem(
      runIndexStorageKey({ backendUrl: backendTwo, userId: AUTH_USER.id }),
      JSON.stringify([
        {
          id: 'backend-two-run',
          title: 'backend-two-run',
          createdAt: '2026-10-20T00:00:00.000Z',
          lastStatus: 'completed',
        },
      ])
    )
    window.history.replaceState(null, '', '/#run/first-load-run')
    render(<AppShell />)

    await waitFor(() => {
      expect(screen.queryByText('正在连接账户…')).toBeNull()
      expect(screen.getByText('backend-one-run')).toBeTruthy()
    })
    expect(window.location.hash).toBe('#run/first-load-run')

    fireEvent.click(screen.getByLabelText('设置'))
    fireEvent.change(screen.getByLabelText('后端地址'), {
      target: { value: 'http://127.0.0.1:8878' },
    })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(window.location.hash).toBe('')
    })
    expect(screen.queryByText('backend-one-run')).toBeNull()
    expect(
      await screen.findByRole('textbox', { name: '写下你做过的事情' })
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '新建定制' }))
    expect(await screen.findByText('backend-two-run')).toBeTruthy()
  })

  it('does not migrate legacy global run history into an authenticated account', async () => {
    localStorage.setItem(
      RUNS_STORAGE_KEY,
      JSON.stringify([
        {
          id: 'legacy-global-run',
          title: 'legacy-global-run',
          createdAt: '2026-10-20T00:00:00.000Z',
          lastStatus: 'completed',
        },
      ])
    )

    render(<AppShell />)
    await waitFor(() => {
      expect(screen.queryByText('正在连接账户…')).toBeNull()
    })

    expect(screen.queryByText('legacy-global-run')).toBeNull()
  })

  it('switches run history scopes when a different account signs in', async () => {
    const backendUrl = 'http://127.0.0.1:8877'
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ baseUrl: backendUrl })
    )
    const runEntry = (id: string) => ({
      id,
      title: id,
      createdAt: '2026-10-20T00:00:00.000Z',
      lastStatus: 'completed',
    })
    localStorage.setItem(
      runIndexStorageKey({ backendUrl, userId: AUTH_USER.id }),
      JSON.stringify([runEntry('first-account-run')])
    )
    localStorage.setItem(
      runIndexStorageKey({ backendUrl, userId: SECOND_USER.id }),
      JSON.stringify([runEntry('second-account-run')])
    )

    render(<AppShell />)
    await waitFor(() => {
      expect(screen.getByText('first-account-run')).toBeTruthy()
    })
    expect(screen.queryByText('second-account-run')).toBeNull()

    await requestLogout()
    await screen.findByLabelText('邮箱')
    currentLoginUser = SECOND_USER
    fireEvent.change(screen.getByLabelText('邮箱'), {
      target: { value: SECOND_USER.email },
    })
    fireEvent.change(screen.getByLabelText('密码'), {
      target: { value: 'a-valid-password-2026' },
    })
    const loginButtons = screen.getAllByRole('button', { name: '登录' })
    const loginButton = loginButtons.at(-1)
    if (!loginButton) throw new Error('Expected a login button')
    fireEvent.click(loginButton)

    await screen.findByRole('textbox', { name: '写下你做过的事情' })
    fireEvent.click(screen.getByRole('button', { name: '新建定制' }))
    await waitFor(() => {
      expect(screen.getByText('second-account-run')).toBeTruthy()
    })
    expect(screen.queryByText('first-account-run')).toBeNull()
    expect(login).toHaveBeenCalled()
  })

  it('keeps the session visible and offers a retry when server logout fails', async () => {
    logout.mockResolvedValueOnce({
      kind: 'error',
      error: {
        code: 'network_error',
        message: 'the network disconnected',
        requestId: 'req-logout',
      },
    })
    render(<AppShell />)

    await screen.findByText('运行记录')
    await requestLogout()

    expect((await screen.findByRole('alert')).textContent).toContain(
      '暂时无法确认注销状态'
    )
    expect(screen.getByRole('button', { name: '账户菜单' })).toBeTruthy()
    expect(screen.queryByLabelText('邮箱')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '重试退出登录' }))

    expect(await screen.findByLabelText('邮箱')).toBeTruthy()
    expect(logout).toHaveBeenCalledTimes(2)
  })

  it('deletes only the confirmed run from the current backend and user index', async () => {
    const backendUrl = 'http://127.0.0.1:8877'
    const currentScope = { backendUrl, userId: AUTH_USER.id }
    const otherScope = { backendUrl, userId: SECOND_USER.id }
    const entry = (id: string) => ({
      id,
      title: id === 'target-run' ? 'Target Role' : id,
      createdAt: '2026-10-20T00:00:00.000Z',
      lastStatus: 'completed',
    })
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ baseUrl: backendUrl })
    )
    localStorage.setItem(
      runIndexStorageKey(currentScope),
      JSON.stringify([entry('target-run'), entry('keep-run')])
    )
    localStorage.setItem(
      runIndexStorageKey(otherScope),
      JSON.stringify([entry('target-run')])
    )

    render(<AppShell />)
    await screen.findByText('Target Role')
    fireEvent.click(screen.getByRole('button', { name: '运行记录' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '删除定制：Target Role' })
    )

    expect(deleteRunRequest).not.toHaveBeenCalled()
    expect(screen.getByText(/账号、个人档案和其他定制会保留/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '删除这次定制' }))

    await waitFor(() => {
      expect(deleteRunRequest).toHaveBeenCalledWith('target-run')
      expect(screen.queryByText('Target Role')).toBeNull()
    })
    expect(loadRunIndex(currentScope)).toEqual([entry('keep-run')])
    expect(loadRunIndex(otherScope)).toEqual([entry('target-run')])
  })

  it('keeps the history entry when the server says the run is still active', async () => {
    const backendUrl = 'http://127.0.0.1:8877'
    const scope = { backendUrl, userId: AUTH_USER.id }
    const activeEntry = {
      id: 'active-run',
      title: 'Active Role',
      createdAt: '2026-10-20T00:00:00.000Z',
      lastStatus: 'running',
    }
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ baseUrl: backendUrl })
    )
    localStorage.setItem(
      runIndexStorageKey(scope),
      JSON.stringify([activeEntry])
    )
    deleteRunRequest.mockResolvedValueOnce({
      kind: 'error',
      error: {
        code: 'run_not_deletable',
        message: 'Run is still active.',
        status: 409,
      },
    })

    render(<AppShell />)
    fireEvent.click(await screen.findByRole('button', { name: '运行记录' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '删除定制：Active Role' })
    )
    fireEvent.click(screen.getByRole('button', { name: '删除这次定制' }))

    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getAllByText('Active Role')).toHaveLength(2)
    expect(loadRunIndex(scope)).toEqual([activeEntry])
  })

  it('cleans a stale local run index entry when the server returns 404', async () => {
    const backendUrl = 'http://127.0.0.1:8877'
    const scope = { backendUrl, userId: AUTH_USER.id }
    const staleEntry = {
      id: 'missing-run',
      title: 'Missing Role',
      createdAt: '2026-10-20T00:00:00.000Z',
      lastStatus: 'completed',
    }
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ baseUrl: backendUrl })
    )
    localStorage.setItem(
      runIndexStorageKey(scope),
      JSON.stringify([staleEntry])
    )
    deleteRunRequest.mockResolvedValueOnce({
      kind: 'error',
      error: {
        code: 'run_not_found',
        message: 'Run not found.',
        status: 404,
      },
    })

    render(<AppShell />)
    fireEvent.click(await screen.findByRole('button', { name: '运行记录' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '删除定制：Missing Role' })
    )
    fireEvent.click(screen.getByRole('button', { name: '删除这次定制' }))

    expect(await screen.findByRole('status')).toBeTruthy()
    expect(loadRunIndex(scope)).toEqual([])
    expect(screen.queryByText('Missing Role')).toBeNull()
  })

  it('follows the profile page: a save updates what the launcher submits', async () => {
    // The profile page reports every load and save; the launcher must see
    // the newest one, including a GET that is still in flight when the
    // report arrives.
    render(<AppShell />)
    await waitFor(() => {
      expect(screen.getByText(/本次会以个人主页的基础简历/)).toBeTruthy()
    })

    fireEvent.click(screen.getByLabelText('个人主页'))
    await screen.findByRole('button', { name: '编辑' })
    fireEvent.click(screen.getByRole('button', { name: '编辑' }))
    fireEvent.change(screen.getByPlaceholderText(/content:/), {
      target: { value: NEW_YAML },
    })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => {
      expect(putProfile).toHaveBeenCalled()
    })
    await screen.findByText('已保存')

    fireEvent.click(screen.getByRole('button', { name: '新建定制' }))
    await waitFor(() => {
      expect(
        screen.getByText(
          new RegExp(
            `基础简历（${NEW_YAML.trim().length.toLocaleString('zh-CN')}`
          )
        )
      ).toBeTruthy()
    })
  })

  it('explicitly saves and reloads a local profile when auth and server profiles are disabled', async () => {
    currentMeResult = {
      kind: 'error',
      error: {
        code: 'authentication_disabled',
        message: 'Authentication is disabled',
        requestId: 'auth-disabled',
        status: 503,
      },
    }
    currentCapabilities = LOCAL_CAPABILITIES

    const first = render(<AppShell />)
    fireEvent.click(await screen.findByLabelText('个人主页'))

    expect(await screen.findByText('仅保存在此浏览器')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '粘贴简历' }))
    fireEvent.change(screen.getByLabelText(/YAMLResume 文档/), {
      target: {
        value:
          'content:\n  basics:\n    name: Test Candidate\n  education: []\n',
      },
    })
    fireEvent.click(screen.getByRole('button', { name: '设置默认偏好' }))
    expect(screen.getByText('有未保存的改动')).toBeTruthy()

    expect(
      Object.keys(localStorage).some((key) =>
        key.startsWith('career-agent:local-profile:single-user:v1:')
      )
    ).toBe(false)
    expect(getProfile).not.toHaveBeenCalled()
    expect(putProfile).not.toHaveBeenCalled()
    putProfile.mockClear()

    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    let profileStored = false
    let saveFailure: string | null = null
    await waitFor(
      () => {
        profileStored = Object.keys(localStorage).some((key) =>
          key.startsWith('career-agent:local-profile:single-user:v1:')
        )
        saveFailure = screen.queryByRole('alert')?.textContent ?? null
        expect(profileStored || saveFailure).toBeTruthy()
      },
      { timeout: 30_000 }
    )
    if (!profileStored) {
      throw new Error(`Local profile save failed: ${saveFailure}`)
    }
    expect(getProfile).not.toHaveBeenCalled()
    expect(putProfile).not.toHaveBeenCalled()

    first.unmount()
    render(<AppShell />)
    fireEvent.click(await screen.findByLabelText('个人主页'))
    expect(await screen.findByText(/本机档案已保存/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '编辑' }))
    expect(screen.getByLabelText(/YAMLResume 文档/)).toHaveProperty(
      'value',
      'content:\n  basics:\n    name: Test Candidate\n  education: []\n'
    )

    fireEvent.click(screen.getByRole('button', { name: '新建定制' }))
    expect(await screen.findByText(/本次会以个人主页的基础简历/)).toBeTruthy()
    fireEvent.click(screen.getByLabelText('个人主页'))
    await screen.findByLabelText('目标岗位')
    expect(screen.queryByRole('button', { name: '设置默认偏好' })).toBeNull()
    expect(screen.getByRole('button', { name: '清除默认值' })).toBeTruthy()
    expect(getProfile).not.toHaveBeenCalled()
    expect(putProfile).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '新建定制' }))
    fireEvent.change(screen.getByLabelText('输入消息'), {
      target: { value: '负责构建 TypeScript 后端服务和 AI 应用。' },
    })
    fireEvent.click(screen.getByRole('button', { name: '开始定制简历' }))
    await waitFor(() => expect(createRunMultipart).toHaveBeenCalled())
    expect(createRunMultipart).toHaveBeenCalledWith(
      expect.objectContaining({
        jobDescription: '负责构建 TypeScript 后端服务和 AI 应用。',
        candidateYaml:
          'content:\n  basics:\n    name: Test Candidate\n  education: []\n',
        preferences: {
          styles: ['ats-compact'],
          formats: ['yaml', 'html', 'pdf'],
        },
      })
    )

    fireEvent.click(screen.getByLabelText('设置'))
    fireEvent.click(
      within(screen.getByRole('dialog', { name: '设置' })).getByRole('button', {
        name: '本地数据',
      })
    )
    fireEvent.click(screen.getByRole('button', { name: '清除本地数据' }))
    expect(screen.getByText('已清除本地数据')).toBeTruthy()
    expect(
      Object.keys(localStorage).some((key) =>
        key.startsWith('career-agent:local-profile:single-user:v1:')
      )
    ).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    fireEvent.click(screen.getByRole('button', { name: '新建定制' }))
    expect(await screen.findByText(/档案里还没有基础简历/)).toBeTruthy()
  }, 30_000)

  it('does not use a local profile when an authenticated server lacks profile routes', async () => {
    localStorage.setItem(
      'career-agent:local-profile:single-user:v1:same-origin',
      JSON.stringify({
        resumeYaml: 'content:\n  basics:\n    name: Local Only\n',
        preferences: null,
      })
    )
    currentCapabilities = {
      output: CAPABILITIES.output,
      runtime: { authentication: 'enabled' as const },
    }

    render(<AppShell />)
    fireEvent.click(await screen.findByLabelText('个人主页'))

    expect(await screen.findByText('这台服务器还没有档案功能')).toBeTruthy()
    expect(screen.queryByText('仅保存在此浏览器')).toBeNull()
    expect(getProfile).not.toHaveBeenCalled()
    expect(putProfile).not.toHaveBeenCalled()
  })
})
