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
import { JobWorkspace } from '@/components/jobs/job-workspace'
import type { AgentApiClient } from '@/lib/api/client'
import type {
  JobAssistantTurn,
  JobFields,
  JobRecord,
  StartJobRunResponse,
  StudentResumeDocument,
} from '@/lib/api/types'

const JOB_FIELDS: JobFields = {
  title: '前端开发实习生',
  company: '示例科技',
  location: '杭州',
  sourceUrl: 'https://example.com/jobs/1',
  jobDescription: '负责 React 页面开发，参与组件维护。',
  status: 'saved',
  notes: '',
  appliedOn: null,
  nextActionOn: null,
}

const JOB: JobRecord = {
  id: 'job-1',
  revision: 3,
  createdAt: '2026-10-31T08:00:00.000Z',
  updatedAt: '2026-11-01T08:00:00.000Z',
  ...JOB_FIELDS,
  runs: [],
}

const STUDENT_RESUME: StudentResumeDocument = {
  id: 'resume-1',
  revision: 4,
  createdAt: '2026-10-30T08:00:00.000Z',
  updatedAt: '2026-11-01T08:00:00.000Z',
  draft: {
    schemaVersion: 1,
    template: 'campus-clean',
    basics: {
      name: '测试候选人',
      email: '',
      phone: '',
      headline: '',
      url: '',
      location: '',
      summary: '',
    },
    education: [],
    internships: [],
    projects: [],
    campusActivities: [],
    awards: [],
    skills: [],
  },
}

const STARTED_RUN: StartJobRunResponse = {
  jobId: JOB.id,
  runId: 'run-1',
  state: 'started',
  runStatus: 'queued',
  createdAt: '2026-11-01T09:00:00.000Z',
  resumeId: STUDENT_RESUME.id,
  resumeRevision: 4,
  jobRevision: 3,
}

function ok<T>(data: T) {
  return Promise.resolve({ kind: 'ok' as const, data })
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((accept) => {
    resolve = accept
  })
  return { promise, resolve }
}

function makeClient(overrides: Record<string, unknown> = {}) {
  return {
    getJobs: vi.fn(async () => ok({ jobs: [JOB] })),
    getJob: vi.fn(async () => ok({ job: JOB })),
    createJob: vi.fn(async () => ok({ job: JOB })),
    updateJob: vi.fn(async () => ok({ job: { ...JOB, revision: 4 } })),
    deleteJob: vi.fn(async () => ok(null)),
    getCurrentStudentResume: vi.fn(async () => ok(STUDENT_RESUME)),
    getJobAssistant: vi.fn(async () =>
      ok({ session: null, mode: 'offline' as const })
    ),
    sendJobAssistantMessage: vi.fn(async () =>
      ok({ session: null, mode: 'offline' as const })
    ),
    retryJobAssistantTurn: vi.fn(async () =>
      ok({ session: null, mode: 'offline' as const })
    ),
    cancelJobAssistantTurn: vi.fn(async () =>
      ok({ session: null, mode: 'offline' as const })
    ),
    confirmJobAssistantTurn: vi.fn(async () =>
      ok({ session: null, mode: 'offline' as const })
    ),
    deleteJobAssistant: vi.fn(async () => ok(null)),
    startJobRun: vi.fn(async () => ok(STARTED_RUN)),
    retryJobRun: vi.fn(async () => ok(STARTED_RUN)),
    ...overrides,
  } as unknown as AgentApiClient & Record<string, ReturnType<typeof vi.fn>>
}

const runPreferences = {
  styles: ['ats-compact' as const],
  formats: ['yaml' as const, 'pdf' as const],
}

function assistantRunTurn(
  runStatus: 'queued' | 'completed' = 'queued'
): JobAssistantTurn {
  return {
    id: 'turn-with-run-reference',
    idempotencyKey: 'assistant-turn-key',
    message: '打开这份岗位定制简历',
    reply: '这份岗位定制任务已记录。',
    needsInput: false,
    status: 'completed',
    mode: 'model',
    steps: [
      {
        id: 'step-run-reference',
        tool: 'run_reference',
        status: 'succeeded',
        summary: '已创建定制任务。',
        result: {
          kind: 'run_reference',
          runId: 'run-from-assistant',
          runStatus,
          createdAt: '2026-11-01T09:01:00.000Z',
          jobRevision: JOB.revision,
          resumeId: STUDENT_RESUME.id,
          resumeRevision: STUDENT_RESUME.revision,
        },
      },
    ],
    jobRevision: JOB.revision,
    resumeId: STUDENT_RESUME.id,
    resumeRevision: STUDENT_RESUME.revision,
    createdAt: '2026-11-01T09:00:00.000Z',
    updatedAt: '2026-11-01T09:01:00.000Z',
    usage: { modelCalls: 1, durationMs: 200, transportAttempts: 1 },
  }
}

function assistantSession(turn: JobAssistantTurn) {
  return {
    id: 'session-1',
    jobId: JOB.id,
    status: 'active' as const,
    revision: 1,
    createdAt: turn.createdAt,
    updatedAt: turn.updatedAt,
    turns: [turn],
  }
}

describe('JobWorkspace', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
  })

  it('restores server jobs and associated custom resumes without browser job storage', async () => {
    const client = makeClient()
    render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onGoToResume={vi.fn()}
      />
    )

    expect(await screen.findAllByText(/示例科技/)).toHaveLength(2)
    expect(screen.getByText('负责 React 页面开发，参与组件维护。')).toBeTruthy()
    expect(client.getJobs).toHaveBeenCalledOnce()
    expect(localStorage.length).toBe(0)
  })

  it('preserves a saved resume revision when starting a job analysis run', async () => {
    const client = makeClient()
    const onOpenRun = vi.fn()
    render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={onOpenRun}
        onGoToResume={vi.fn()}
      />
    )

    fireEvent.click(
      await screen.findByRole('button', { name: '匹配并生成定制简历' })
    )

    await waitFor(() => expect(client.startJobRun).toHaveBeenCalledOnce())
    expect(client.startJobRun).toHaveBeenCalledWith(
      JOB.id,
      expect.objectContaining({
        expectedJobRevision: JOB.revision,
        expectedResumeId: STUDENT_RESUME.id,
        expectedResumeRevision: STUDENT_RESUME.revision,
        preferences: runPreferences,
      })
    )
    expect(onOpenRun).toHaveBeenCalledWith('run-1', JOB.id, 'details')
    expect(client.updateJob).not.toHaveBeenCalled()
  })

  it('saves a collected job to the server without writing the JD to browser storage', async () => {
    const createdJob: JobRecord = {
      ...JOB,
      id: 'job-new',
      revision: 1,
      title: '后端开发实习生',
      company: '新公司',
      jobDescription: '参与 API 开发和服务端测试。',
    }
    const createJob = vi.fn(async () => ok({ job: createdJob }))
    const client = makeClient({
      getJobs: vi.fn(async () => ok({ jobs: [] })),
      createJob,
    })
    render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onGoToResume={vi.fn()}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '收藏岗位' }))
    fireEvent.change(await screen.findByLabelText(/岗位名称/), {
      target: { value: '后端开发实习生' },
    })
    fireEvent.change(screen.getByLabelText('公司'), {
      target: { value: '新公司' },
    })
    fireEvent.change(screen.getByLabelText(/岗位说明/), {
      target: { value: '参与 API 开发和服务端测试。' },
    })
    fireEvent.click(screen.getByRole('button', { name: '保存岗位' }))

    await waitFor(() => expect(createJob).toHaveBeenCalledOnce())
    expect(createJob).toHaveBeenCalledWith({
      id: expect.any(String),
      job: {
        ...JOB_FIELDS,
        title: '后端开发实习生',
        company: '新公司',
        location: '',
        sourceUrl: '',
        jobDescription: '参与 API 开发和服务端测试。',
      },
    })
    expect(await screen.findAllByText('后端开发实习生')).toHaveLength(2)
    expect(localStorage.length).toBe(0)
  })

  it('records application stages and follow-up dates only after an explicit save', async () => {
    const updateJob = vi.fn(
      async (
        _jobId: string,
        payload: { expectedRevision: number; job: JobFields }
      ) => ok({ job: { ...JOB, ...payload.job, revision: 4 } })
    )
    const client = makeClient({ updateJob })
    render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onGoToResume={vi.fn()}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '编辑岗位' }))
    fireEvent.click(screen.getByRole('combobox', { name: '投递阶段' }))
    const appliedOption = await screen.findByRole('option', { name: '已投递' })
    fireEvent.pointerDown(appliedOption, { pointerType: 'mouse' })
    fireEvent.click(appliedOption)
    fireEvent.change(screen.getByLabelText('投递日期'), {
      target: { value: '2026-11-01' },
    })
    fireEvent.change(screen.getByLabelText('下次跟进日期'), {
      target: { value: '2026-11-05' },
    })
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }))

    await waitFor(() => expect(updateJob).toHaveBeenCalledOnce())
    expect(updateJob).toHaveBeenCalledWith(JOB.id, {
      expectedRevision: JOB.revision,
      job: {
        ...JOB_FIELDS,
        status: 'applied',
        appliedOn: '2026-11-01',
        nextActionOn: '2026-11-05',
      },
    })
    expect(screen.getAllByText('已投递').length).toBeGreaterThan(0)
  })

  it('retries an uncertain create with the same id and original content', async () => {
    const createJob = vi
      .fn()
      .mockResolvedValueOnce({
        kind: 'error',
        error: { code: 'network_error', message: 'Connection lost.' },
      })
      .mockResolvedValueOnce(ok({ job: JOB }))
    const client = makeClient({
      getJobs: vi.fn(async () => ok({ jobs: [] })),
      createJob,
    })
    render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onGoToResume={vi.fn()}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '收藏岗位' }))
    fireEvent.change(await screen.findByLabelText(/岗位名称/), {
      target: { value: JOB_FIELDS.title },
    })
    fireEvent.change(screen.getByLabelText(/岗位说明/), {
      target: { value: JOB_FIELDS.jobDescription },
    })
    fireEvent.click(screen.getByRole('button', { name: '保存岗位' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '用相同内容重试' })
    )

    await waitFor(() => expect(createJob).toHaveBeenCalledTimes(2))
    expect(createJob.mock.calls[1]?.[0]).toEqual(createJob.mock.calls[0]?.[0])
  })

  it('allows saving a job before its JD is ready but blocks starting a match', async () => {
    const emptyDescriptionJob = { ...JOB, id: 'job-no-jd', jobDescription: '' }
    const client = makeClient({
      getJobs: vi.fn(async () => ok({ jobs: [] })),
      createJob: vi.fn(async () => ok({ job: emptyDescriptionJob })),
    })
    render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onGoToResume={vi.fn()}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '收藏岗位' }))
    fireEvent.change(await screen.findByLabelText(/岗位名称/), {
      target: { value: JOB_FIELDS.title },
    })
    fireEvent.click(screen.getByRole('button', { name: '保存岗位' }))

    const start = await screen.findByRole('button', {
      name: '匹配并生成定制简历',
    })
    expect(start).toHaveProperty('disabled', true)
    expect(screen.getByText(/至少 20 个字的岗位说明/)).toBeTruthy()
    expect(client.startJobRun).not.toHaveBeenCalled()
  })

  it('does not turn an unsafe saved URL into a clickable link', async () => {
    const unsafeJob = {
      ...JOB,
      sourceUrl: 'javascript:alert(1)',
    }
    const client = makeClient({
      getJobs: vi.fn(async () => ok({ jobs: [unsafeJob] })),
    })
    render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onGoToResume={vi.fn()}
      />
    )

    await screen.findByText('岗位说明')
    expect(screen.queryByRole('link', { name: /查看来源/ })).toBeNull()
  })

  it('filters the server list by the user query', async () => {
    render(
      <JobWorkspace
        client={makeClient()}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onGoToResume={vi.fn()}
      />
    )

    fireEvent.change(await screen.findByLabelText('搜索职位'), {
      target: { value: '不存在的公司' },
    })

    expect(await screen.findByText('没有找到符合条件的岗位。')).toBeTruthy()
    expect(screen.getByText('示例科技 · 杭州')).toBeTruthy()
  })

  it('opens the persisted conversation for the selected job', async () => {
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: null, mode: 'offline' as const })
      ),
    })
    render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onGoToResume={vi.fn()}
      />
    )

    fireEvent.click(await screen.findByRole('tab', { name: '岗位助手' }))

    expect(await screen.findByText('规则演示')).toBeTruthy()
    expect(client.getJobAssistant).toHaveBeenCalledWith(JOB.id)
    expect(
      screen.getByRole('textbox', { name: '发给岗位助手的消息' })
    ).toBeTruthy()
  })

  it('keeps a completed server Run status when restoring an older queued assistant reference', async () => {
    const completedRun = {
      runId: 'run-from-assistant',
      state: 'started' as const,
      runStatus: 'completed' as const,
      createdAt: '2026-11-01T09:01:00.000Z',
      resumeId: STUDENT_RESUME.id,
      resumeRevision: STUDENT_RESUME.revision,
      jobRevision: JOB.revision,
    }
    const client = makeClient({
      getJobs: vi.fn(async () =>
        ok({ jobs: [{ ...JOB, runs: [completedRun] }] })
      ),
      getJobAssistant: vi.fn(async () =>
        ok({
          session: assistantSession(assistantRunTurn('queued')),
          mode: 'model',
        })
      ),
    })
    const onRunsObserved = vi.fn()

    render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onRunsObserved={onRunsObserved}
        onGoToResume={vi.fn()}
      />
    )
    fireEvent.click(await screen.findByRole('tab', { name: '岗位助手' }))

    expect(await screen.findByText(/状态：已完成/)).toBeTruthy()
    expect(screen.queryByText(/状态：排队中/)).toBeNull()
    expect(client.startJobRun).not.toHaveBeenCalled()
    expect(onRunsObserved).toHaveBeenLastCalledWith([
      expect.objectContaining({
        title: JOB.title,
        run: expect.objectContaining({
          runId: completedRun.runId,
          state: 'started',
          runStatus: 'completed',
        }),
      }),
    ])
  })

  it('does not restore a missing server Run from an older assistant reference', async () => {
    const missingRun = {
      runId: 'run-from-assistant',
      state: 'missing' as const,
      runStatus: null,
      createdAt: '2026-11-01T09:01:00.000Z',
      resumeId: STUDENT_RESUME.id,
      resumeRevision: 4,
      jobRevision: JOB.revision,
    }
    const client = makeClient({
      getJobs: vi.fn(async () =>
        ok({ jobs: [{ ...JOB, runs: [missingRun] }] })
      ),
      getJobAssistant: vi.fn(async () =>
        ok({
          session: assistantSession(assistantRunTurn('queued')),
          mode: 'model',
        })
      ),
    })
    const onRunsObserved = vi.fn()

    render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onRunsObserved={onRunsObserved}
        onGoToResume={vi.fn()}
      />
    )
    fireEvent.click(await screen.findByRole('tab', { name: '岗位助手' }))

    expect(await screen.findByText('这份定制记录已删除。')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '查看匹配与简历' })).toBeNull()
    expect(client.startJobRun).not.toHaveBeenCalled()
    expect(onRunsObserved).toHaveBeenLastCalledWith([
      expect.objectContaining({
        run: expect.objectContaining({
          runId: missingRun.runId,
          state: 'missing',
          runStatus: null,
        }),
      }),
    ])
  })

  it('confirms a tailor proposal, records its Run and returns from Workbench to that job conversation', async () => {
    const proposal: JobAssistantTurn = {
      id: 'turn-tailor',
      idempotencyKey: 'assistant-turn-key',
      message: '为这个岗位生成定制简历',
      reply: '我会使用基础简历第4版和当前岗位信息。',
      status: 'awaiting_confirmation',
      needsInput: false,
      mode: 'model',
      steps: [
        {
          id: 'step-tailor',
          tool: 'tailor_resume',
          status: 'awaiting_confirmation',
          summary: '准备生成一份岗位定制简历。',
          result: {
            kind: 'tailor_proposal',
            action: 'generate_tailored_resume',
            jobTitle: JOB.title,
            summary: '突出岗位需要的React项目证据。',
            jobRevision: JOB.revision,
            resumeId: STUDENT_RESUME.id,
            resumeRevision: STUDENT_RESUME.revision,
            preferences: runPreferences,
          },
        },
      ],
      jobRevision: JOB.revision,
      resumeId: STUDENT_RESUME.id,
      resumeRevision: STUDENT_RESUME.revision,
      createdAt: '2026-11-01T09:00:00.000Z',
      updatedAt: '2026-11-01T09:00:00.000Z',
      usage: { modelCalls: 1, durationMs: 200, transportAttempts: 1 },
    }
    const runReference = {
      kind: 'run_reference' as const,
      runId: 'run-from-assistant',
      runStatus: 'queued' as const,
      createdAt: '2026-11-01T09:01:00.000Z',
      jobRevision: JOB.revision,
      resumeId: STUDENT_RESUME.id,
      resumeRevision: STUDENT_RESUME.revision,
    }
    const approvedTurn: JobAssistantTurn = {
      ...proposal,
      status: 'completed',
      steps: [
        ...proposal.steps,
        {
          id: 'step-run-reference',
          tool: 'run_reference',
          status: 'succeeded',
          summary: '已创建定制任务。',
          result: runReference,
        },
      ],
    }
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({
          session: {
            id: 'session-1',
            jobId: JOB.id,
            status: 'active',
            revision: 1,
            createdAt: proposal.createdAt,
            updatedAt: proposal.updatedAt,
            turns: [proposal],
          },
          mode: 'model',
        })
      ),
      confirmJobAssistantTurn: vi.fn(async () =>
        ok({
          session: {
            id: 'session-1',
            jobId: JOB.id,
            status: 'active',
            revision: 2,
            createdAt: proposal.createdAt,
            updatedAt: approvedTurn.updatedAt,
            turns: [approvedTurn],
          },
          mode: 'model',
        })
      ),
    })
    const onOpenRun = vi.fn()
    const onRunsObserved = vi.fn()
    render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={onOpenRun}
        onRunsObserved={onRunsObserved}
        onGoToResume={vi.fn()}
      />
    )

    fireEvent.click(await screen.findByRole('tab', { name: '岗位助手' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '确认生成定制简历' })
    )

    await waitFor(() =>
      expect(onOpenRun).toHaveBeenCalledWith(
        runReference.runId,
        JOB.id,
        'assistant'
      )
    )
    expect(onRunsObserved).toHaveBeenCalledWith([
      {
        title: JOB.title,
        company: JOB.company,
        run: {
          runId: runReference.runId,
          state: 'started',
          runStatus: runReference.runStatus,
          createdAt: runReference.createdAt,
          resumeId: runReference.resumeId,
          resumeRevision: runReference.resumeRevision,
          jobRevision: runReference.jobRevision,
        },
      },
    ])
  })

  it('keeps an unsent assistant message on the selected job when job switching is cancelled', async () => {
    const secondJob: JobRecord = {
      ...JOB,
      id: 'job-2',
      title: '后端开发实习生',
      company: '另一家公司',
    }
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(
      <JobWorkspace
        client={makeClient({
          getJobs: vi.fn(async () => ok({ jobs: [JOB, secondJob] })),
        })}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onGoToResume={vi.fn()}
      />
    )

    fireEvent.click(await screen.findByRole('tab', { name: '岗位助手' }))
    expect(await screen.findByText('规则演示')).toBeTruthy()
    const composer = await screen.findByRole('textbox', {
      name: '发给岗位助手的消息',
    })
    fireEvent.change(composer, {
      target: { value: '帮我看一下这段岗位要求' },
    })
    fireEvent.click(screen.getByRole('button', { name: /后端开发实习生/ }))

    expect(window.confirm).toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: JOB.title })).toBeTruthy()
    expect(
      screen.getByRole('textbox', { name: '发给岗位助手的消息' })
    ).toHaveProperty('value', '帮我看一下这段岗位要求')
  })

  it('shows Chinese stage labels in the filter instead of stored enum values', async () => {
    const appliedJob: JobRecord = {
      ...JOB,
      id: 'job-applied',
      title: '已投递的岗位',
      status: 'applied',
    }
    render(
      <JobWorkspace
        client={makeClient({
          getJobs: vi.fn(async () => ok({ jobs: [JOB, appliedJob] })),
        })}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onGoToResume={vi.fn()}
      />
    )

    const filter = await screen.findByRole('combobox', { name: '筛选阶段' })
    expect(
      filter.querySelector('[data-slot="select-value"]')?.textContent
    ).toBe('全部阶段')
    fireEvent.click(filter)
    const appliedOption = await screen.findByRole('option', { name: '已投递' })
    fireEvent.pointerDown(appliedOption, { pointerType: 'mouse' })
    fireEvent.click(appliedOption)

    expect(
      filter.querySelector('[data-slot="select-value"]')?.textContent
    ).toBe('已投递')
    const savedJobs = screen.getByRole('region', { name: '已收藏岗位' })
    expect(within(savedJobs).queryByText(JOB.title)).toBeNull()
    expect(within(savedJobs).getByText(appliedJob.title)).toBeTruthy()
  })

  it('sends a pending saved run through server-side recovery and reopens it', async () => {
    const pendingJob = {
      ...JOB,
      runs: [
        {
          runId: 'run-pending',
          state: 'pending' as const,
          runStatus: 'queued' as const,
          createdAt: '2026-11-01T09:00:00.000Z',
          resumeId: STUDENT_RESUME.id,
          resumeRevision: 4,
          jobRevision: 3,
        },
      ],
    }
    const client = makeClient({
      getJobs: vi.fn(async () => ok({ jobs: [pendingJob] })),
      retryJobRun: vi.fn(async () =>
        ok({ ...STARTED_RUN, runId: 'run-pending' })
      ),
    })
    const onOpenRun = vi.fn()
    render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={onOpenRun}
        onGoToResume={vi.fn()}
      />
    )

    fireEvent.click(
      await screen.findByRole('button', { name: '继续生成这份简历' })
    )

    await waitFor(() =>
      expect(client.retryJobRun).toHaveBeenCalledWith(JOB.id, 'run-pending')
    )
    expect(onOpenRun).toHaveBeenCalledWith('run-pending', JOB.id, 'details')
  })

  it('distinguishes multiple custom resumes created on the same day', async () => {
    const client = makeClient({
      getJobs: vi.fn(async () =>
        ok({
          jobs: [
            {
              ...JOB,
              runs: [
                {
                  runId: 'run-morning',
                  state: 'started' as const,
                  runStatus: 'completed' as const,
                  createdAt: '2026-11-01T01:00:00.000Z',
                  resumeId: STUDENT_RESUME.id,
                  resumeRevision: 4,
                  jobRevision: 3,
                },
                {
                  runId: 'run-evening',
                  state: 'started' as const,
                  runStatus: 'completed' as const,
                  createdAt: '2026-11-01T09:00:00.000Z',
                  resumeId: STUDENT_RESUME.id,
                  resumeRevision: 4,
                  jobRevision: 3,
                },
              ],
            },
          ],
        })
      ),
    })
    render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onGoToResume={vi.fn()}
      />
    )

    expect(await screen.findByText(/第 1 次定制 · .+\d\d:\d\d/)).toBeTruthy()
    expect(screen.getByText(/第 2 次定制 · .+\d\d:\d\d/)).toBeTruthy()
  })

  it('does not start an old account run after its resume check resolves post-scope-change', async () => {
    const pendingResumeCheck = deferred<{
      kind: 'ok'
      data: StudentResumeDocument | null
    }>()
    const getCurrentStudentResume = vi
      .fn()
      .mockResolvedValueOnce({ kind: 'ok', data: STUDENT_RESUME })
      .mockImplementationOnce(() => pendingResumeCheck.promise)
    const client = makeClient({ getCurrentStudentResume })
    const onOpenRun = vi.fn()
    const view = render(
      <JobWorkspace
        key="account-a"
        client={client}
        runPreferences={runPreferences}
        onOpenRun={onOpenRun}
        onGoToResume={vi.fn()}
      />
    )

    fireEvent.click(
      await screen.findByRole('button', { name: '匹配并生成定制简历' })
    )
    await waitFor(() =>
      expect(getCurrentStudentResume).toHaveBeenCalledTimes(2)
    )
    view.rerender(
      <JobWorkspace
        key="account-b"
        client={makeClient()}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onGoToResume={vi.fn()}
      />
    )
    await act(async () => {
      pendingResumeCheck.resolve({ kind: 'ok', data: STUDENT_RESUME })
    })

    expect(client.startJobRun).not.toHaveBeenCalled()
    expect(onOpenRun).not.toHaveBeenCalled()
  })

  it('does not open a recovered run after the job workspace unmounts', async () => {
    const pendingJob = {
      ...JOB,
      runs: [
        {
          runId: 'run-pending',
          state: 'pending' as const,
          runStatus: 'queued' as const,
          createdAt: '2026-11-01T09:00:00.000Z',
          resumeId: STUDENT_RESUME.id,
          resumeRevision: 4,
          jobRevision: 3,
        },
      ],
    }
    const pendingRetry = deferred<{
      kind: 'ok'
      data: StartJobRunResponse
    }>()
    const client = makeClient({
      getJobs: vi.fn(async () => ok({ jobs: [pendingJob] })),
      retryJobRun: vi.fn(() => pendingRetry.promise),
    })
    const onOpenRun = vi.fn()
    const view = render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={onOpenRun}
        onGoToResume={vi.fn()}
      />
    )

    fireEvent.click(
      await screen.findByRole('button', { name: '继续生成这份简历' })
    )
    await waitFor(() => expect(client.retryJobRun).toHaveBeenCalledOnce())
    view.unmount()
    await act(async () => {
      pendingRetry.resolve({
        kind: 'ok',
        data: { ...STARTED_RUN, runId: 'run-pending' },
      })
    })

    expect(onOpenRun).not.toHaveBeenCalled()
  })

  it('routes users to their resume when no saved base resume exists', async () => {
    const client = makeClient({
      getCurrentStudentResume: vi.fn(async () => ok(null)),
    })
    const onGoToResume = vi.fn()
    render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onGoToResume={onGoToResume}
      />
    )

    expect(
      await screen.findByText('先保存一份基础简历，再开始岗位匹配。')
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '去我的简历' }))
    expect(onGoToResume).toHaveBeenCalledOnce()
    expect(client.startJobRun).not.toHaveBeenCalled()
  })

  it('keeps the form content after a revision conflict instead of overwriting it', async () => {
    const latestJob = { ...JOB, revision: 4, notes: '服务端已经更新' }
    const client = makeClient({
      updateJob: vi.fn(async () => ({
        kind: 'error',
        error: {
          code: 'job_revision_conflict',
          message: '岗位已在其他页面更新。',
          status: 409,
          requestId: 'req-conflict',
        },
      })),
      getJob: vi.fn(async () => ok({ job: latestJob })),
    })
    render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onGoToResume={vi.fn()}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '编辑岗位' }))
    const notes = screen.getByLabelText('备注')
    fireEvent.change(notes, { target: { value: '我本地补充的跟进内容' } })
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }))

    expect(
      await screen.findByText('岗位已在其他页面更新。你的修改仍保留在此处。')
    ).toBeTruthy()
    expect(screen.getByLabelText('备注')).toHaveProperty(
      'value',
      '我本地补充的跟进内容'
    )
    fireEvent.click(screen.getByRole('button', { name: '重新读取服务器版本' }))
    expect(await screen.findByLabelText('备注')).toHaveProperty(
      'value',
      '服务端已经更新'
    )
    expect(client.updateJob).toHaveBeenCalledWith(JOB.id, {
      expectedRevision: JOB.revision,
      job: { ...JOB_FIELDS, notes: '我本地补充的跟进内容' },
    })
  })

  it('requires confirmation before deleting a job and explains resume records remain', async () => {
    const client = makeClient()
    render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onGoToResume={vi.fn()}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '删除岗位' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/助手对话和工具结果/)).toBeTruthy()
    expect(within(dialog).getByText(/运行记录仅保留最近/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: '删除岗位' }))

    await waitFor(() =>
      expect(client.deleteJob).toHaveBeenCalledWith(JOB.id, JOB.revision)
    )
    expect(await screen.findByText('这个阶段还没有岗位。')).toBeTruthy()
  })

  it('keeps a missing run visible as unavailable instead of presenting it as retryable', async () => {
    const missingJob = {
      ...JOB,
      runs: [
        {
          runId: 'run-missing',
          state: 'missing' as const,
          runStatus: null,
          createdAt: '2026-11-01T09:00:00.000Z',
          resumeId: STUDENT_RESUME.id,
          resumeRevision: 4,
          jobRevision: 3,
        },
      ],
    }
    const client = makeClient({
      getJobs: vi.fn(async () => ok({ jobs: [missingJob] })),
    })
    render(
      <JobWorkspace
        client={client}
        runPreferences={runPreferences}
        onOpenRun={vi.fn()}
        onGoToResume={vi.fn()}
      />
    )

    expect(await screen.findByText('这份定制记录已删除。')).toBeTruthy()
    expect(
      screen.queryByRole('button', { name: '继续生成这份简历' })
    ).toBeNull()
  })
})
