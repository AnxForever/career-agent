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
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  JobAssistantPanel,
  type JobAssistantPanelProps,
  type JobAssistantPendingMessage,
} from '@/components/jobs/job-assistant'
import type { AgentApiClient } from '@/lib/api/client'
import type {
  JobAssistantAnswerSubmission,
  JobAssistantInterviewFeedback,
  JobAssistantResponse,
  JobAssistantSession,
  JobAssistantTurn,
  JobRecord,
  MatchReport,
  StudentResumeDocument,
} from '@/lib/api/types'

const JOB: JobRecord = {
  id: 'job-1',
  revision: 3,
  createdAt: '2026-10-31T08:00:00.000Z',
  updatedAt: '2026-11-01T08:00:00.000Z',
  title: '前端开发实习生',
  company: '示例科技',
  location: '杭州',
  sourceUrl: 'https://example.com/jobs/1',
  jobDescription: '负责 React 页面和组件维护，并参与自动化测试。',
  status: 'saved',
  notes: '',
  appliedOn: null,
  nextActionOn: null,
  runs: [],
}

const RESUME: StudentResumeDocument = {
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

const JOB_SPEC = {
  targetTitle: '前端开发实习生',
  seniority: 'intern' as const,
  company: '示例科技',
  summary: '参与招聘产品前端开发。',
  requirements: [],
  keywords: ['React'],
}

const MATCH_REPORT: MatchReport = {
  score: 0.5,
  matchedRequirements: [
    {
      requirementId: 'react',
      requirement: 'React 开发经验',
      status: 'matched',
      evidenceIds: ['resume.projects.0.summary'],
      rationale: '课程项目记录了 React 页面开发。',
    },
  ],
  missingRequirements: [
    {
      requirementId: 'tests',
      requirement: '自动化测试经验',
      status: 'missing',
      evidenceIds: [],
      rationale: '目前简历没有对应材料。',
    },
  ],
  selectedEvidenceIds: ['resume.projects.0.summary'],
}

function turn(overrides: Partial<JobAssistantTurn> = {}): JobAssistantTurn {
  return {
    id: 'turn-1',
    idempotencyKey: 'turn-key-1',
    message: '看看我和这个岗位的差距',
    reply: '我先对照岗位要求和已保存的简历材料。',
    status: 'completed',
    needsInput: false,
    mode: 'model',
    steps: [],
    jobRevision: JOB.revision,
    resumeId: RESUME.id,
    resumeRevision: RESUME.revision,
    createdAt: '2026-11-01T09:00:00.000Z',
    updatedAt: '2026-11-01T09:01:00.000Z',
    error: undefined,
    usage: {
      modelCalls: 1,
      durationMs: 1200,
      transportAttempts: 1,
      provider: 'synthetic',
      model: 'test-model',
    },
    ...overrides,
  }
}

function session(
  turns: JobAssistantTurn[] = [],
  overrides: Partial<JobAssistantSession> = {}
): JobAssistantSession {
  return {
    id: 'session-1',
    jobId: JOB.id,
    status: 'active',
    revision: 1,
    createdAt: '2026-11-01T09:00:00.000Z',
    updatedAt: '2026-11-01T09:00:00.000Z',
    turns,
    ...overrides,
  }
}

function runReferenceTurn(
  runStatus: 'queued' | 'completed' = 'queued'
): JobAssistantTurn {
  return turn({
    id: 'turn-with-run-reference',
    message: '打开这份岗位定制简历',
    reply: '这份岗位定制任务已记录。',
    steps: [
      {
        id: 'step-run-reference',
        tool: 'run_reference',
        status: 'succeeded',
        summary: '已创建定制任务。',
        result: {
          kind: 'run_reference',
          runId: 'run-created',
          runStatus,
          createdAt: '2026-11-01T09:01:00.000Z',
          jobRevision: JOB.revision,
          resumeId: RESUME.id,
          resumeRevision: RESUME.revision,
        },
      },
    ],
  })
}

function interviewQuestionTurn(
  overrides: Partial<JobAssistantTurn> = {}
): JobAssistantTurn {
  return turn({
    id: 'turn-interview',
    message: '准备这个岗位的面试问题',
    reply: '我根据已保存的岗位要求和经历整理了问题。',
    steps: [
      {
        id: 'step-interview',
        tool: 'prepare_interview',
        status: 'succeeded',
        summary: '根据已确认的岗位匹配结果整理了面试问题。',
        result: {
          kind: 'interview_preparation',
          questions: [
            {
              id: 'question-1',
              question: '请介绍你在 React 项目中负责的工作。',
              requirementId: 'react',
              evidenceIds: ['resume.projects.0.summary'],
              sourceLabel: 'resume_evidence',
            },
          ],
          sourceRequirements: [
            {
              requirementId: 'react',
              text: '参与 React 页面与组件维护。',
              sourceLabel: 'saved_job_description',
            },
          ],
          evidence: [
            {
              id: 'resume.projects.0.summary',
              path: 'resume.projects.0.summary',
              section: '项目经历',
              text: '使用 React 实现课程项目页面与交互。',
            },
          ],
        },
      },
    ],
    ...overrides,
  })
}

function interviewFeedbackTurn({
  id = 'turn-answer-1',
  answer = '我负责登录页的交互改造，补了组件测试。',
  sourceTurnId = 'turn-interview',
  questionId = 'question-1',
  previousAttemptTurnId,
}: {
  id?: string
  answer?: string
  sourceTurnId?: string
  questionId?: string
  previousAttemptTurnId?: string
} = {}): JobAssistantTurn {
  const feedback: JobAssistantInterviewFeedback = {
    kind: 'interview_feedback',
    sourceTurnId,
    questionId,
    questionText: '请介绍你在 React 项目中负责的工作。',
    sourceJobRevision: JOB.revision,
    sourceResumeId: RESUME.id,
    sourceResumeRevision: RESUME.revision,
    sourceRequirement: {
      requirementId: 'react',
      text: '参与 React 页面与组件维护。',
      sourceLabel: 'saved_job_description',
    },
    evidence: [
      {
        id: 'resume.projects.0.summary',
        path: 'resume.projects.0.summary',
        section: '项目经历',
        text: '使用 React 实现课程项目页面与交互。',
      },
    ],
    summary: '回答回应了岗位要求；可以再说明测试覆盖和结果。',
    dimensions: [
      {
        dimension: 'relevance',
        status: 'clear',
        feedback: '明确回应了页面交互相关工作。',
        answerQuotes: ['我负责登录页的交互改造'],
        evidenceIds: ['resume.projects.0.summary'],
      },
      {
        dimension: 'structure',
        status: 'partial',
        feedback: '可以按背景、行动和结果展开。',
        answerQuotes: ['补了组件测试'],
        evidenceIds: [],
      },
      {
        dimension: 'specificity',
        status: 'partial',
        feedback: '还可以说明你具体负责的组件或方案。',
        answerQuotes: ['我负责登录页'],
        evidenceIds: [],
      },
      {
        dimension: 'evidence',
        status: 'missing',
        feedback: '当前回答没有说明可验证的结果。',
        answerQuotes: [],
        evidenceIds: [],
      },
    ],
    improvements: ['补充测试覆盖范围和验证结果。'],
    followUps: ['你如何验证这次改造没有影响原有登录流程？'],
    claimsToVerify: [
      {
        quote: '用户转化率提升了 80%',
        reason: '当前保存的经历材料没有提供这个数字的依据。',
      },
    ],
    ...(previousAttemptTurnId ? { previousAttemptTurnId } : {}),
  }
  return turn({
    id,
    message: answer,
    reply: feedback.summary,
    practice: {
      sourceTurnId,
      questionId,
      questionText: feedback.questionText,
      sourceJobRevision: feedback.sourceJobRevision,
      sourceResumeId: feedback.sourceResumeId,
      sourceResumeRevision: feedback.sourceResumeRevision,
      ...(previousAttemptTurnId ? { previousAttemptTurnId } : {}),
    },
    steps: [
      {
        id: `step-feedback-${id}`,
        tool: 'review_interview_answer',
        status: 'succeeded',
        summary: '已依据岗位要求和保存的经历检查这次回答。',
        result: feedback,
      },
    ],
  })
}

function ok(data: JobAssistantResponse) {
  return Promise.resolve({ kind: 'ok' as const, data })
}

function makeClient(overrides: Record<string, unknown> = {}) {
  return {
    getJobAssistant: vi.fn(async () =>
      ok({ session: null, mode: 'model' as const })
    ),
    sendJobAssistantMessage: vi.fn(async () =>
      ok({ session: session([turn()]), mode: 'model' as const })
    ),
    retryJobAssistantTurn: vi.fn(async () =>
      ok({ session: session([turn()]), mode: 'model' as const })
    ),
    cancelJobAssistantTurn: vi.fn(async () =>
      ok({
        session: session([turn({ status: 'cancelled' })], { revision: 2 }),
        mode: 'model' as const,
      })
    ),
    confirmJobAssistantTurn: vi.fn(async () =>
      ok({ session: session([turn()]), mode: 'model' as const })
    ),
    deleteJobAssistant: vi.fn(async () => ({
      kind: 'ok' as const,
      data: null,
    })),
    ...overrides,
  } as unknown as AgentApiClient & Record<string, ReturnType<typeof vi.fn>>
}

interface HarnessProps {
  client: AgentApiClient
  job?: JobRecord
  currentResume?: Pick<StudentResumeDocument, 'id' | 'revision'> | null
  draft?: string
  pendingMessage?: JobAssistantPendingMessage | null
  practiceSelection?: JobAssistantAnswerSubmission | null
  onDraftChange?: (value: string) => void
  onPendingMessageChange?: (pending: JobAssistantPendingMessage | null) => void
  onPracticeSelectionChange?: (
    selection: JobAssistantAnswerSubmission | null
  ) => void
  onRefreshContext?: () => void
  onMessageSent?: () => void
  onOpenRun?: (runId: string, jobId: string) => void
  onRunCreated?: JobAssistantPanelProps['onRunCreated']
}

function renderAssistant(props: HarnessProps) {
  function Harness() {
    const [draft, setDraft] = useState(props.draft ?? '')
    const [pendingMessage, setPendingMessage] =
      useState<JobAssistantPendingMessage | null>(props.pendingMessage ?? null)
    const [practiceSelection, setPracticeSelection] = useState(
      props.practiceSelection ?? null
    )
    return (
      <JobAssistantPanel
        key={props.job?.id ?? JOB.id}
        client={props.client}
        job={props.job ?? JOB}
        currentResume={
          props.currentResume === undefined
            ? { id: RESUME.id, revision: RESUME.revision }
            : props.currentResume
        }
        messageDraft={draft}
        pendingMessage={pendingMessage}
        practiceSelection={practiceSelection}
        onMessageDraftChange={(value) => {
          setDraft(value)
          props.onDraftChange?.(value)
        }}
        onPendingMessageChange={(value) => {
          setPendingMessage(value)
          props.onPendingMessageChange?.(value)
        }}
        onPracticeSelectionChange={(value) => {
          setPracticeSelection(value)
          props.onPracticeSelectionChange?.(value)
        }}
        onRefreshContext={props.onRefreshContext ?? vi.fn()}
        onMessageSent={() => {
          setDraft('')
          setPendingMessage(null)
          props.onMessageSent?.()
        }}
        onOpenRun={props.onOpenRun ?? vi.fn()}
        onRunCreated={props.onRunCreated}
      />
    )
  }
  return render(<Harness />)
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((accept) => {
    resolve = accept
  })
  return { promise, resolve }
}

describe('JobAssistantPanel', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('loads the current job session and labels offline mode as a rule demo', async () => {
    const offlineSession = session([
      turn({ mode: 'offline', reply: '我可以按岗位要求整理现有材料。' }),
    ])
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: offlineSession, mode: 'offline' })
      ),
    })

    renderAssistant({ client })

    expect(await screen.findAllByText('规则演示')).toHaveLength(2)
    expect(screen.getByText('看看我和这个岗位的差距')).toBeTruthy()
    expect(screen.getByText('我可以按岗位要求整理现有材料。')).toBeTruthy()
    expect(client.getJobAssistant).toHaveBeenCalledWith(JOB.id)
    expect(localStorage.length).toBe(0)
  })

  it('explains that the conversation can continue after refresh', async () => {
    const client = makeClient()

    renderAssistant({ client })

    expect(await screen.findByText('对话会保存，刷新后可以继续。')).toBeTruthy()
    expect(screen.queryByText('会话会保存在当前账号')).toBeNull()
  })

  it('bounds the panel and keeps only the conversation region scrollable', async () => {
    renderAssistant({ client: makeClient() })

    const panel = await screen.findByRole('region', { name: '岗位助手' })
    const header = panel.querySelector('header')
    const conversation = screen.getByRole('region', {
      name: '岗位助手会话',
    })
    const composer = screen
      .getByRole('textbox', {
        name: '发给岗位助手的消息',
      })
      .closest('form')

    expect(panel.className).toContain('h-full')
    expect(panel.className).toContain('min-h-0')
    expect(panel.className).toContain('overflow-hidden')
    expect(header?.className).toContain('shrink-0')
    expect(conversation.className).toContain('min-h-0')
    expect(conversation.className).toContain('overflow-y-auto')
    expect(composer?.className).toContain('shrink-0')
  })

  it('keeps the execution mode attached to each historical turn', async () => {
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({
          session: session([
            turn({
              id: 'turn-offline',
              mode: 'offline',
              reply: '旧规则演示回复。',
            }),
            turn({ id: 'turn-model', mode: 'model', reply: '新模型回复。' }),
          ]),
          mode: 'model',
        })
      ),
    })
    renderAssistant({ client })

    expect(await screen.findByText('旧规则演示回复。')).toBeTruthy()
    expect(screen.getAllByText('规则演示')).toHaveLength(1)
    expect(screen.getAllByText('模型协作')).toHaveLength(1)
  })

  it('shows a clarification as a user question without inventing a tool step', async () => {
    const clarification = turn({
      status: 'completed',
      needsInput: true,
      reply: '你想先了解岗位要求，还是开始准备面试？',
      steps: [],
    })
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: session([clarification]), mode: 'model' })
      ),
    })
    renderAssistant({ client })

    expect(
      await screen.findByText('你想先了解岗位要求，还是开始准备面试？')
    ).toBeTruthy()
    expect(screen.getByText('还需要你补充信息后，助手才能继续。')).toBeTruthy()
    expect(screen.queryByLabelText(/真实操作/)).toBeNull()
    expect(
      screen.getByRole('textbox', { name: '发给岗位助手的消息' })
    ).toHaveProperty('disabled', false)
  })

  it('ignores a delayed session response after switching to another job', async () => {
    const delayedSession = deferred<{
      kind: 'ok'
      data: JobAssistantResponse
    }>()
    const otherJob: JobRecord = {
      ...JOB,
      id: 'job-2',
      title: '后端开发实习生',
      company: '另一家公司',
    }
    const getJobAssistant = vi
      .fn()
      .mockImplementationOnce(() => delayedSession.promise)
      .mockResolvedValueOnce(
        ok({
          session: session(
            [
              turn({
                id: 'turn-new-job',
                message: '查看新岗位',
                reply: '已切换到新岗位会话。',
              }),
            ],
            { jobId: otherJob.id }
          ),
          mode: 'model',
        })
      )
    const onRunCreated = vi.fn()
    const client = makeClient({ getJobAssistant })
    const view = renderAssistant({ client })
    await waitFor(() => expect(getJobAssistant).toHaveBeenCalledTimes(1))

    view.rerender(
      <JobAssistantPanel
        key={otherJob.id}
        client={client}
        job={otherJob}
        currentResume={RESUME}
        messageDraft=""
        pendingMessage={null}
        practiceSelection={null}
        onPracticeSelectionChange={vi.fn()}
        onRefreshContext={vi.fn()}
        onMessageDraftChange={vi.fn()}
        onPendingMessageChange={vi.fn()}
        onMessageSent={vi.fn()}
        onOpenRun={vi.fn()}
        onRunCreated={onRunCreated}
      />
    )
    expect(await screen.findByText('已切换到新岗位会话。')).toBeTruthy()
    await act(async () => {
      delayedSession.resolve({
        kind: 'ok',
        data: {
          session: session([
            turn({
              id: 'turn-old-job',
              message: '旧岗位的私密内容',
              reply: '旧岗位助手回复',
            }),
          ]),
          mode: 'model',
        },
      })
    })

    expect(screen.queryByText('旧岗位的私密内容')).toBeNull()
    expect(screen.queryByText('旧岗位助手回复')).toBeNull()
    expect(onRunCreated).not.toHaveBeenCalled()
  })

  it('renders the real analysis result and clearly identifies missing experience', async () => {
    const analysisTurn = turn({
      steps: [
        {
          id: 'step-match',
          tool: 'match_resume',
          status: 'succeeded',
          summary: '对照岗位要求与已保存的经历。',
          result: {
            kind: 'resume_match',
            jobSpec: JOB_SPEC,
            matchReport: MATCH_REPORT,
            evidence: [
              {
                id: 'resume.projects.0.summary',
                path: 'projects.0.summary',
                section: 'projects',
                text: '使用 React 制作课程展示页面。',
              },
            ],
          },
        },
      ],
    })
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: session([analysisTurn]), mode: 'model' })
      ),
    })
    renderAssistant({ client })

    expect(
      await screen.findByRole('button', { name: '展开匹配分析报告' })
    ).toBeTruthy()
    expect(screen.queryByText('岗位需求与经历证据')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '展开匹配分析报告' }))
    expect(await screen.findByText('岗位需求与经历证据')).toBeTruthy()
    expect(screen.getByText('有经历证据')).toBeTruthy()
    expect(screen.getByText('待补充内容')).toBeTruthy()
    expect(screen.getByText(/示例科技/)).toBeTruthy()
    expect(screen.getByText('对照岗位要求与已保存的经历。')).toBeTruthy()
  })

  it('keeps a prior analysis card visible when the next turn prepares interviews', async () => {
    const previousMatchTurn = turn({
      id: 'turn-match',
      message: '看看我和这个岗位的差距',
      reply: '目前有一条已有证据，也有一项待补充。',
      steps: [
        {
          id: 'step-match',
          tool: 'match_resume',
          status: 'succeeded',
          summary: '岗位需求与经历证据已整理。',
          result: {
            kind: 'resume_match',
            jobSpec: JOB_SPEC,
            matchReport: MATCH_REPORT,
            evidence: [],
          },
        },
      ],
    })
    const interviewTurn = turn({
      id: 'turn-interview',
      message: '帮我根据缺少的测试经验准备面试',
      reply: '我根据刚才的匹配结果整理了一个问题。',
      steps: [
        {
          id: 'step-interview',
          tool: 'prepare_interview',
          status: 'succeeded',
          summary: '基于现有匹配报告生成面试问题。',
          result: {
            kind: 'interview_preparation',
            questions: [
              {
                id: 'question-tests',
                question: '你如何设计组件的自动化测试？',
                requirementId: 'tests',
                evidenceIds: [],
                sourceLabel: 'job_requirement_without_evidence',
              },
            ],
            sourceRequirements: [
              {
                requirementId: 'tests',
                text: '参与组件自动化测试的设计与维护。',
                sourceLabel: 'saved_job_description',
              },
            ],
            evidence: [],
          },
        },
      ],
    })
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({
          session: session([previousMatchTurn, interviewTurn], { revision: 2 }),
          mode: 'model',
        })
      ),
    })
    renderAssistant({ client })

    expect(
      await screen.findByRole('button', { name: '展开匹配分析报告' })
    ).toBeTruthy()
    expect(screen.queryByText('岗位需求与经历证据')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '展开匹配分析报告' }))
    expect(await screen.findByText('岗位需求与经历证据')).toBeTruthy()
    expect(screen.getByText('基于现有匹配报告生成面试问题。')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '面试准备问题（1）' }))
    expect(screen.getByText(/你如何设计组件的自动化测试/)).toBeTruthy()
  })

  it('sends the saved session revision and clears only after the server accepts the message', async () => {
    const currentSession = session([], { revision: 5 })
    const updatedSession = session(
      [turn({ message: '看看我和这个岗位的差距' })],
      {
        revision: 6,
      }
    )
    const sendJobAssistantMessage = vi.fn(async () =>
      ok({ session: updatedSession, mode: 'model' })
    )
    const onDraftChange = vi.fn()
    const onMessageSent = vi.fn()
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: currentSession, mode: 'model' })
      ),
      sendJobAssistantMessage,
    })

    renderAssistant({
      client,
      draft: '看看我和这个岗位的差距',
      onDraftChange,
      onMessageSent,
    })
    fireEvent.click(
      await screen.findByRole('button', { name: '发送给岗位助手' })
    )

    await waitFor(() => expect(sendJobAssistantMessage).toHaveBeenCalledOnce())
    expect(sendJobAssistantMessage).toHaveBeenCalledWith(JOB.id, {
      idempotencyKey: expect.any(String),
      message: '看看我和这个岗位的差距',
      expectedRevision: 5,
      expectedSessionId: currentSession.id,
    })
    expect(onMessageSent).toHaveBeenCalledOnce()
    expect(localStorage.length).toBe(0)
    expect(
      await screen.findByText('我先对照岗位要求和已保存的简历材料。')
    ).toBeTruthy()
  })

  it('retries an unconfirmed message with the same idempotency key and preserves the draft', async () => {
    const sendJobAssistantMessage = vi
      .fn()
      .mockResolvedValueOnce({
        kind: 'error',
        error: { code: 'network_error', message: 'Connection lost.' },
      })
      .mockResolvedValueOnce(ok({ session: session([turn()]), mode: 'model' }))
    const onMessageSent = vi.fn()
    const client = makeClient({
      sendJobAssistantMessage,
    })
    renderAssistant({
      client,
      draft: '看看我的经历',
      onMessageSent,
    })
    const send = await screen.findByRole('button', {
      name: '发送给岗位助手',
    })

    fireEvent.click(send)
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(
      screen.getByRole('textbox', { name: '发给岗位助手的消息' })
    ).toHaveProperty('value', '看看我的经历')
    fireEvent.click(send)

    await waitFor(() =>
      expect(sendJobAssistantMessage).toHaveBeenCalledTimes(2)
    )
    expect(sendJobAssistantMessage.mock.calls[1]?.[1]).toEqual(
      sendJobAssistantMessage.mock.calls[0]?.[1]
    )
    expect(onMessageSent).toHaveBeenCalledOnce()
  })

  it('reconciles a message accepted before a lost response without resending it', async () => {
    let acceptedKey = ''
    const getJobAssistant = vi.fn(async () => {
      if (!acceptedKey)
        return {
          kind: 'ok' as const,
          data: { session: null, mode: 'model' as const },
        }
      return ok({
        session: session([
          turn({
            idempotencyKey: acceptedKey,
            message: '看看我的经历',
            status: 'running',
          }),
        ]),
        mode: 'model' as const,
      })
    })
    const sendJobAssistantMessage = vi.fn(
      async (_jobId: string, request: { idempotencyKey: string }) => {
        acceptedKey = request.idempotencyKey
        return {
          kind: 'error' as const,
          error: { code: 'network_error', message: 'Connection lost.' },
        }
      }
    )
    const onMessageSent = vi.fn()
    const client = makeClient({ getJobAssistant, sendJobAssistantMessage })
    renderAssistant({ client, draft: '看看我的经历', onMessageSent })

    await screen.findByText('你想先了解或准备什么？')
    const send = await screen.findByRole('button', { name: '发送给岗位助手' })
    fireEvent.click(send)
    await waitFor(() => expect(sendJobAssistantMessage).toHaveBeenCalledOnce())
    fireEvent.click(screen.getByRole('button', { name: '重新读取岗位助手' }))

    expect(
      await screen.findByText('我先对照岗位要求和已保存的简历材料。')
    ).toBeTruthy()
    expect(sendJobAssistantMessage).toHaveBeenCalledOnce()
    expect(onMessageSent).toHaveBeenCalledOnce()
  })

  it('keeps an unsent message and asks the user to review when another tab replaces the session', async () => {
    const previous = session([], { id: 'session-old', revision: 4 })
    const replacement = session([], { id: 'session-new', revision: 1 })
    const client = makeClient({
      getJobAssistant: vi
        .fn()
        .mockResolvedValueOnce(ok({ session: previous, mode: 'model' }))
        .mockResolvedValueOnce(ok({ session: replacement, mode: 'model' })),
    })
    renderAssistant({ client, draft: '请继续分析我的经历' })
    await screen.findByRole('button', { name: '清除岗位对话' })

    fireEvent.click(screen.getByRole('button', { name: '重新读取岗位助手' }))

    expect(
      await screen.findByText(/会话已在其他页面清除或重新创建/)
    ).toBeTruthy()
    expect(
      screen.getByRole('textbox', { name: '发给岗位助手的消息' })
    ).toHaveProperty('value', '请继续分析我的经历')
    expect(client.sendJobAssistantMessage).not.toHaveBeenCalled()
  })

  it('requires an explicit decision before creating a tailored resume Run', async () => {
    const proposalTurn = turn({
      status: 'awaiting_confirmation',
      steps: [
        {
          id: 'step-tailor',
          tool: 'tailor_resume',
          status: 'awaiting_confirmation',
          summary: '准备为这个岗位生成定制简历。',
          result: {
            kind: 'tailor_proposal',
            action: 'generate_tailored_resume',
            jobTitle: JOB.title,
            summary: '突出项目中的React页面和现有课程经历。',
            jobRevision: JOB.revision,
            resumeId: RESUME.id,
            resumeRevision: RESUME.revision,
            preferences: { styles: ['ats-compact'], formats: ['yaml', 'pdf'] },
          },
        },
      ],
    })
    const pendingSession = session([proposalTurn], { revision: 7 })
    const runReference: JobAssistantTurn = {
      ...proposalTurn,
      status: 'completed',
      steps: [
        ...proposalTurn.steps,
        {
          id: 'step-run-reference',
          tool: 'run_reference',
          status: 'succeeded',
          summary: '已启动该岗位的定制任务。',
          result: {
            kind: 'run_reference',
            runId: 'run-created',
            runStatus: 'queued',
            createdAt: '2026-11-01T10:00:00.000Z',
            jobRevision: JOB.revision,
            resumeId: RESUME.id,
            resumeRevision: RESUME.revision,
          },
        },
      ],
    }
    const confirmJobAssistantTurn = vi.fn(async () =>
      ok({ session: session([runReference], { revision: 8 }), mode: 'model' })
    )
    const onOpenRun = vi.fn()
    const onRunCreated = vi.fn()
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: pendingSession, mode: 'model' })
      ),
      confirmJobAssistantTurn,
    })

    renderAssistant({ client, onOpenRun, onRunCreated })
    expect(await screen.findByText('准备为这个岗位生成定制简历。')).toBeTruthy()
    expect(screen.queryByText('还需要你补充信息后，助手才能继续。')).toBeNull()
    expect(screen.getByText(/基础简历第 4 版/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '确认生成定制简历' }))

    await waitFor(() => expect(confirmJobAssistantTurn).toHaveBeenCalledOnce())
    expect(confirmJobAssistantTurn).toHaveBeenCalledWith(
      JOB.id,
      proposalTurn.id,
      {
        expectedSessionId: pendingSession.id,
        expectedRevision: pendingSession.revision,
        decision: 'approve',
      }
    )
    expect(onRunCreated).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'run_reference', runId: 'run-created' })
    )
    expect(onOpenRun).toHaveBeenCalledWith('run-created', JOB.id)
  })

  it('does not offer assistant cancellation while an approved Run is starting', async () => {
    const confirmingTurn = turn({
      status: 'running',
      reply: '已确认，正在为这个岗位启动定制任务。',
      steps: [
        {
          id: 'step-tailor',
          tool: 'tailor_resume',
          status: 'running',
          summary: '正在启动定制简历任务。',
          result: {
            kind: 'tailor_proposal',
            action: 'generate_tailored_resume',
            jobTitle: JOB.title,
            summary: '突出项目中的 React 页面和现有课程经历。',
            jobRevision: JOB.revision,
            resumeId: RESUME.id,
            resumeRevision: RESUME.revision,
            preferences: { styles: ['ats-compact'], formats: ['yaml', 'pdf'] },
          },
        },
      ],
    })
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: session([confirmingTurn]), mode: 'model' })
      ),
    })

    renderAssistant({ client })

    expect(
      await screen.findByText('已确认，正在为这个岗位启动定制任务。')
    ).toBeTruthy()
    expect(screen.getByText('已确认，正在启动简历任务。')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '停止助手本轮' })).toBeNull()
    expect(screen.getByText('正在启动定制简历任务。')).toBeTruthy()
  })

  it('rejects a tailor proposal without opening or creating a Run', async () => {
    const proposalTurn = turn({
      status: 'awaiting_confirmation',
      steps: [
        {
          id: 'step-tailor',
          tool: 'tailor_resume',
          status: 'awaiting_confirmation',
          summary: '准备生成定制简历。',
          result: {
            kind: 'tailor_proposal',
            action: 'generate_tailored_resume',
            jobTitle: JOB.title,
            summary: '展示简历改动范围。',
            jobRevision: JOB.revision,
            resumeId: RESUME.id,
            resumeRevision: RESUME.revision,
            preferences: { styles: ['ats-compact'], formats: ['yaml', 'pdf'] },
          },
        },
      ],
    })
    const rejectJobAssistantTurn = vi.fn(async () =>
      ok({
        session: session([turn({ status: 'completed' })], { revision: 2 }),
        mode: 'model',
      })
    )
    const onOpenRun = vi.fn()
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: session([proposalTurn]), mode: 'model' })
      ),
      confirmJobAssistantTurn: rejectJobAssistantTurn,
    })
    renderAssistant({ client, onOpenRun })

    fireEvent.click(await screen.findByRole('button', { name: '暂不生成' }))

    await waitFor(() => expect(rejectJobAssistantTurn).toHaveBeenCalledOnce())
    expect(rejectJobAssistantTurn).toHaveBeenCalledWith(
      JOB.id,
      proposalTurn.id,
      {
        expectedSessionId: 'session-1',
        expectedRevision: 1,
        decision: 'reject',
      }
    )
    expect(onOpenRun).not.toHaveBeenCalled()
  })

  it('shows prepared interview questions with their grounded source', async () => {
    const preparationTurn = turn({
      steps: [
        {
          id: 'step-interview',
          tool: 'prepare_interview',
          status: 'succeeded',
          summary: '根据岗位要求整理了面试问题。',
          result: {
            kind: 'interview_preparation',
            questions: [
              {
                id: 'question-1',
                question: '请介绍你在React项目中负责的部分。',
                requirementId: 'react',
                evidenceIds: ['resume.projects.0.summary'],
                sourceLabel: 'resume_evidence',
              },
            ],
            sourceRequirements: [
              {
                requirementId: 'react',
                text: '参与 React 页面与组件维护。',
                sourceLabel: 'saved_job_description',
              },
            ],
            evidence: [
              {
                id: 'resume.projects.0.summary',
                path: 'resume.projects.0.summary',
                section: '项目经历',
                text: '使用 React 实现课程项目页面与交互。',
              },
            ],
          },
        },
      ],
    })
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: session([preparationTurn]), mode: 'model' })
      ),
    })
    renderAssistant({ client })

    fireEvent.click(
      await screen.findByRole('button', { name: '面试准备问题（1）' })
    )
    expect(screen.getByText(/请介绍你在React项目中负责的部分/)).toBeTruthy()
    expect(
      screen.getByText('对应岗位要求：参与 React 页面与组件维护。')
    ).toBeTruthy()
    expect(screen.getByText('已保存经历参考：')).toBeTruthy()
    expect(screen.getByText(/使用 React 实现课程项目页面与交互。/)).toBeTruthy()
  })

  it('selects a current saved question and submits only the answer with its source reference', async () => {
    const preparation = interviewQuestionTurn()
    const answer = '我负责登录页的交互改造，补了组件测试。'
    const response = session([preparation, interviewFeedbackTurn({ answer })], {
      revision: 2,
    })
    const sendJobAssistantMessage = vi.fn<
      AgentApiClient['sendJobAssistantMessage']
    >(async () => ok({ session: response, mode: 'model' as const }))
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: session([preparation]), mode: 'model' as const })
      ),
      sendJobAssistantMessage,
    })
    renderAssistant({ client })

    fireEvent.click(
      await screen.findByRole('button', { name: '面试准备问题（1）' })
    )
    fireEvent.click(await screen.findByRole('button', { name: '练习这题' }))

    expect(
      screen.getByText(/正在练习：请介绍你在 React 项目中负责的工作。/)
    ).toBeTruthy()
    expect(
      screen.getAllByText(/岗位第 3 版 · 基础简历第 4 版/).length
    ).toBeGreaterThan(0)
    const composer = screen.getByRole('textbox', { name: '面试题目回答' })
    fireEvent.change(composer, { target: { value: answer } })
    fireEvent.click(screen.getByRole('button', { name: '提交面试回答' }))

    await waitFor(() => expect(sendJobAssistantMessage).toHaveBeenCalledOnce())
    expect(sendJobAssistantMessage).toHaveBeenCalledWith(
      JOB.id,
      expect.objectContaining({
        message: answer,
        expectedSessionId: 'session-1',
        expectedRevision: 1,
        answerSubmission: {
          sourceTurnId: 'turn-interview',
          questionId: 'question-1',
        },
      })
    )
    const submitted = sendJobAssistantMessage.mock.calls[0]?.[1]
    expect(submitted?.message).not.toContain(
      '请介绍你在 React 项目中负责的工作。'
    )
    expect(submitted).not.toHaveProperty('questionText')
    expect(submitted).not.toHaveProperty('evidence')
    expect(localStorage.length).toBe(0)
  })

  it('keeps an unsent answer and selected question when leaving practice is cancelled', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: session([interviewQuestionTurn()]), mode: 'model' })
      ),
    })
    renderAssistant({ client })
    fireEvent.click(
      await screen.findByRole('button', { name: '面试准备问题（1）' })
    )
    fireEvent.click(await screen.findByRole('button', { name: '练习这题' }))
    const answer = '我在课程项目中负责页面交互。'
    fireEvent.change(screen.getByRole('textbox', { name: '面试题目回答' }), {
      target: { value: answer },
    })

    fireEvent.click(screen.getByRole('button', { name: '返回普通对话' }))

    expect(confirm).toHaveBeenCalledOnce()
    expect(
      screen.getByRole('textbox', { name: '面试题目回答' })
    ).toHaveProperty('value', answer)
    expect(
      screen.getByText(/正在练习：请介绍你在 React 项目中负责的工作。/)
    ).toBeTruthy()
    expect(client.sendJobAssistantMessage).not.toHaveBeenCalled()
  })

  it('asks before replacing a normal unsent message with a selected question', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: session([interviewQuestionTurn()]), mode: 'model' })
      ),
    })
    renderAssistant({ client, draft: '我原本准备问岗位要求' })
    fireEvent.click(
      await screen.findByRole('button', { name: '面试准备问题（1）' })
    )

    fireEvent.click(await screen.findByRole('button', { name: '练习这题' }))

    expect(confirm).toHaveBeenCalledOnce()
    expect(
      screen.getByRole('textbox', { name: '发给岗位助手的消息' })
    ).toHaveProperty('value', '我原本准备问岗位要求')
    expect(screen.queryByText(/正在练习：/)).toBeNull()
    expect(client.sendJobAssistantMessage).not.toHaveBeenCalled()
  })

  it('does not let an old question silently use updated job or resume sources', async () => {
    const staleQuestion = interviewQuestionTurn({
      jobRevision: JOB.revision - 1,
      resumeRevision: RESUME.revision - 1,
    })
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: session([staleQuestion]), mode: 'model' })
      ),
    })
    renderAssistant({ client })
    fireEvent.click(
      await screen.findByRole('button', { name: '面试准备问题（1）' })
    )

    expect(screen.getByText(/题目来源已更新/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: '练习这题' })).toBeNull()
    fireEvent.click(
      screen.getByRole('button', { name: '重新准备当前版本的问题' })
    )

    expect(
      screen.getByRole('textbox', { name: '发给岗位助手的消息' })
    ).toHaveProperty('value', '请按当前保存的岗位和基础简历重新准备面试问题。')
    expect(client.sendJobAssistantMessage).not.toHaveBeenCalled()
  })

  it('preserves the answer and refreshes source context when the server rejects a stale pin', async () => {
    const answer = '我负责登录页的交互改造。'
    const onRefreshContext = vi.fn()
    const sendJobAssistantMessage = vi.fn(async () => ({
      kind: 'error' as const,
      error: {
        code: 'assistant_context_stale',
        message: '岗位或基础简历已变化。',
        status: 409,
      },
    }))
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: session([interviewQuestionTurn()]), mode: 'model' })
      ),
      sendJobAssistantMessage,
    })
    renderAssistant({ client, onRefreshContext })
    fireEvent.click(
      await screen.findByRole('button', { name: '面试准备问题（1）' })
    )
    fireEvent.click(await screen.findByRole('button', { name: '练习这题' }))
    fireEvent.change(screen.getByRole('textbox', { name: '面试题目回答' }), {
      target: { value: answer },
    })

    fireEvent.click(screen.getByRole('button', { name: '提交面试回答' }))

    expect(await screen.findByText(/这次答案没有提交。答案仍保留/)).toBeTruthy()
    expect(
      screen.getByRole('textbox', { name: '面试题目回答' })
    ).toHaveProperty('value', answer)
    expect(onRefreshContext).toHaveBeenCalledOnce()
    expect(sendJobAssistantMessage).toHaveBeenCalledWith(
      JOB.id,
      expect.objectContaining({
        message: answer,
        answerSubmission: {
          sourceTurnId: 'turn-interview',
          questionId: 'question-1',
        },
      })
    )
  })

  it('shows sourced descriptive feedback and exposes the previous answer for comparison', async () => {
    const preparation = interviewQuestionTurn()
    const previous = interviewFeedbackTurn({
      id: 'turn-answer-1',
      answer: '我负责登录页的交互改造。',
    })
    const latest = interviewFeedbackTurn({
      id: 'turn-answer-2',
      answer: '我负责登录页的交互改造，并补了组件测试。',
      previousAttemptTurnId: previous.id,
    })
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({
          session: session([preparation, previous, latest], { revision: 3 }),
          mode: 'model',
        })
      ),
    })
    renderAssistant({ client })

    expect(
      (
        await screen.findAllByText(
          '回答回应了岗位要求；可以再说明测试覆盖和结果。'
        )
      ).length
    ).toBeGreaterThan(1)
    const feedbackReports = screen.getAllByRole('region', {
      name: '真实操作：回顾面试回答',
    })
    expect(feedbackReports).toHaveLength(2)
    const latestReport = feedbackReports.at(-1)
    if (!latestReport)
      throw new Error('The latest saved feedback is unavailable')
    const latestFeedback = within(latestReport)
    expect(latestFeedback.getByText('是否回应岗位问题')).toBeTruthy()
    expect(latestFeedback.getByText('表达结构')).toBeTruthy()
    expect(latestFeedback.getByText('个人行动')).toBeTruthy()
    expect(latestFeedback.getByText('证据与结果')).toBeTruthy()
    expect(latestFeedback.getByText('“我负责登录页的交互改造”')).toBeTruthy()
    expect(
      latestFeedback.getByText(/项目经历：使用 React 实现课程项目页面与交互。/)
    ).toBeTruthy()
    expect(latestFeedback.getByText('待核实说法')).toBeTruthy()
    expect(latestFeedback.getByText('“用户转化率提升了 80%”')).toBeTruthy()
    expect(screen.queryByText(/录用概率|综合评分/)).toBeNull()

    const compare = latestFeedback.getByText('对比上一版回答', {
      selector: 'summary',
    })
    const comparison = compare.closest('details')
    if (!comparison) throw new Error('The comparison disclosure is unavailable')
    fireEvent.click(compare)
    expect(comparison).toHaveProperty('open', true)
    expect(
      within(comparison).getByText('我负责登录页的交互改造。')
    ).toBeTruthy()
    expect(within(comparison).getByText('上一版反馈')).toBeTruthy()
    expect(
      latestFeedback.getByRole('button', { name: '再答一次' })
    ).toBeTruthy()
  })

  it('reuses the question reference with a new idempotency key when re-answering', async () => {
    const preparation = interviewQuestionTurn()
    const previous = interviewFeedbackTurn({
      id: 'turn-answer-1',
      answer: '我负责登录页的交互改造。',
    })
    const nextAnswer = '我负责登录页交互，并通过组件测试核对了流程。'
    const nextAttempt = interviewFeedbackTurn({
      id: 'turn-answer-2',
      answer: nextAnswer,
      previousAttemptTurnId: previous.id,
    })
    const sendJobAssistantMessage = vi.fn<
      AgentApiClient['sendJobAssistantMessage']
    >(async () =>
      ok({
        session: session([preparation, previous, nextAttempt], { revision: 4 }),
        mode: 'model' as const,
      })
    )
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({
          session: session([preparation, previous], { revision: 2 }),
          mode: 'model',
        })
      ),
      sendJobAssistantMessage,
    })
    renderAssistant({ client })

    fireEvent.click(await screen.findByRole('button', { name: '再答一次' }))
    fireEvent.change(screen.getByRole('textbox', { name: '面试题目回答' }), {
      target: { value: nextAnswer },
    })
    fireEvent.click(screen.getByRole('button', { name: '提交面试回答' }))

    await waitFor(() => expect(sendJobAssistantMessage).toHaveBeenCalledOnce())
    const [, request] = sendJobAssistantMessage.mock.calls[0] ?? []
    expect(request?.message).toBe(nextAnswer)
    expect(request?.answerSubmission).toEqual({
      sourceTurnId: 'turn-interview',
      questionId: 'question-1',
    })
    expect(request?.idempotencyKey).not.toBe(previous.idempotencyKey)
    await waitFor(() =>
      expect(
        screen.getAllByRole('region', { name: '真实操作：回顾面试回答' })
      ).toHaveLength(2)
    )
    const [previousReport, latestReport] = screen.getAllByRole('region', {
      name: '真实操作：回顾面试回答',
    })
    if (!previousReport || !latestReport)
      throw new Error('Both saved answer attempts must remain visible')
    for (const [report, expectedAnswer] of [
      [previousReport, previous.message],
      [latestReport, nextAnswer],
    ] as const) {
      const disclosure = within(report).getByText('查看回答原文', {
        selector: 'summary',
      })
      const answerBody = disclosure.closest('details')
      if (!answerBody)
        throw new Error('The saved answer disclosure is unavailable')
      fireEvent.click(disclosure)
      expect(answerBody).toHaveProperty('open', true)
      expect(within(answerBody).getByText(expectedAnswer)).toBeTruthy()
    }
  })

  it('retries an uncertain answer with its original idempotency key and question reference', async () => {
    const preparation = interviewQuestionTurn()
    const answer = '我负责登录页的交互改造。'
    const sendJobAssistantMessage = vi
      .fn()
      .mockResolvedValueOnce({
        kind: 'error' as const,
        error: {
          code: 'server_error',
          message: '请求结果尚未确认。',
          status: 503,
        },
      })
      .mockResolvedValueOnce(
        ok({
          session: session([preparation, interviewFeedbackTurn({ answer })], {
            revision: 2,
          }),
          mode: 'model',
        })
      )
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: session([preparation]), mode: 'model' })
      ),
      sendJobAssistantMessage,
    })
    renderAssistant({ client })
    fireEvent.click(
      await screen.findByRole('button', { name: '面试准备问题（1）' })
    )
    fireEvent.click(await screen.findByRole('button', { name: '练习这题' }))
    fireEvent.change(screen.getByRole('textbox', { name: '面试题目回答' }), {
      target: { value: answer },
    })
    fireEvent.click(screen.getByRole('button', { name: '提交面试回答' }))

    expect(await screen.findByText(/请求结果尚未确认/)).toBeTruthy()
    expect(
      screen.getByRole('textbox', { name: '面试题目回答' })
    ).toHaveProperty('value', answer)
    const retry = screen.getByRole('button', { name: '提交面试回答' })
    await waitFor(() => expect(retry.textContent).toContain('重试提交面试回答'))
    expect(retry.hasAttribute('disabled')).toBe(false)
    fireEvent.click(retry)

    await waitFor(() =>
      expect(sendJobAssistantMessage).toHaveBeenCalledTimes(2)
    )
    const firstRequest = sendJobAssistantMessage.mock.calls[0]?.[1]
    const retryRequest = sendJobAssistantMessage.mock.calls[1]?.[1]
    expect(retryRequest).toEqual(firstRequest)
    expect(retryRequest?.answerSubmission).toEqual({
      sourceTurnId: 'turn-interview',
      questionId: 'question-1',
    })
  })

  it('shows the current job run status instead of a stale session snapshot', async () => {
    const jobWithCompletedRun: JobRecord = {
      ...JOB,
      runs: [
        {
          runId: 'run-created',
          state: 'started',
          runStatus: 'completed',
          createdAt: '2026-11-01T09:01:00.000Z',
          resumeId: RESUME.id,
          resumeRevision: RESUME.revision,
          jobRevision: JOB.revision,
        },
      ],
    }
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: session([runReferenceTurn('queued')]), mode: 'model' })
      ),
    })

    renderAssistant({ client, job: jobWithCompletedRun })

    expect(await screen.findByText(/状态：已完成/)).toBeTruthy()
    expect(screen.queryByText(/状态：排队中/)).toBeNull()
    expect(screen.getByRole('button', { name: '查看匹配与简历' })).toBeTruthy()
  })

  it('does not reopen a run that the current job summary marks missing', async () => {
    const jobWithMissingRun: JobRecord = {
      ...JOB,
      runs: [
        {
          runId: 'run-created',
          state: 'missing',
          runStatus: null,
          createdAt: '2026-11-01T09:01:00.000Z',
          resumeId: RESUME.id,
          resumeRevision: RESUME.revision,
          jobRevision: JOB.revision,
        },
      ],
    }
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: session([runReferenceTurn('queued')]), mode: 'model' })
      ),
    })

    renderAssistant({ client, job: jobWithMissingRun })

    expect(await screen.findByText('这份定制记录已删除。')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '查看匹配与简历' })).toBeNull()
    expect(screen.queryByText(/状态：排队中/)).toBeNull()
  })

  it('uses the server cancel endpoint and keeps the thread available for another turn', async () => {
    const runningTurn = turn({ status: 'running', reply: '正在分析岗位要求。' })
    const cancelled = session([turn({ status: 'cancelled' })], { revision: 2 })
    const cancelJobAssistantTurn = vi.fn(async () =>
      ok({ session: cancelled, mode: 'model' })
    )
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: session([runningTurn]), mode: 'model' })
      ),
      cancelJobAssistantTurn,
    })
    renderAssistant({ client })

    fireEvent.click(await screen.findByRole('button', { name: '停止助手本轮' }))

    await waitFor(() => expect(cancelJobAssistantTurn).toHaveBeenCalledOnce())
    expect(cancelJobAssistantTurn).toHaveBeenCalledWith(
      JOB.id,
      runningTurn.id,
      {
        expectedSessionId: 'session-1',
        expectedRevision: 1,
      }
    )
    expect(
      await screen.findByText('本轮已停止，岗位会话仍可继续。')
    ).toBeTruthy()
  })

  it('retries only a persisted failed turn', async () => {
    const failedTurn = turn({ status: 'failed', reply: '这次分析没有完成。' })
    const retriedSession = session([turn({ status: 'running' })], {
      revision: 2,
    })
    const retryJobAssistantTurn = vi.fn(async () =>
      ok({ session: retriedSession, mode: 'model' })
    )
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: session([failedTurn]), mode: 'model' })
      ),
      retryJobAssistantTurn,
    })
    renderAssistant({ client })

    fireEvent.click(await screen.findByRole('button', { name: '重试助手本轮' }))

    await waitFor(() => expect(retryJobAssistantTurn).toHaveBeenCalledOnce())
    expect(retryJobAssistantTurn).toHaveBeenCalledWith(JOB.id, failedTurn.id, {
      expectedSessionId: 'session-1',
      expectedRevision: 1,
    })
  })

  it('deletes only this job conversation after confirmation', async () => {
    const client = makeClient({
      getJobAssistant: vi.fn(async () =>
        ok({ session: session([turn()]), mode: 'model' })
      ),
    })
    renderAssistant({ client })

    fireEvent.click(await screen.findByRole('button', { name: '清除岗位对话' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(
      within(dialog).getByText(/不会删除岗位、基础简历或已生成的定制结果/)
    ).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: '清除会话' }))

    await waitFor(() =>
      expect(client.deleteJobAssistant).toHaveBeenCalledWith(JOB.id, {
        expectedSessionId: 'session-1',
        expectedRevision: 1,
        confirmed: true,
      })
    )
    expect(await screen.findByText('你想先了解或准备什么？')).toBeTruthy()
  })
})
