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
import { describe, expect, it, vi } from 'vitest'
import type { AgentApiClient, ApiResult } from '@/lib/api/client'
import type {
  StudentResumeContinuation,
  StudentResumeDraft,
  StudentResumeInterviewRequest,
  StudentResumeInterviewResponse,
  StudentResumeMaterialRequest,
  StudentResumeTaskView,
} from '@/lib/api/types'
import {
  clearStudentConversationSession,
  serializeStudentDraftSnapshot,
} from '@/lib/student-conversation-session'
import {
  type ConversationWorkflowState,
  type StudentCandidateAcceptance,
  type StudentCandidateSaveReceipt,
  type StudentInterviewSnapshot,
  StudentResumeConversation,
} from './conversation'

const EMPTY_DRAFT: StudentResumeDraft = {
  schemaVersion: 1,
  template: 'campus-clean',
  basics: {
    name: '',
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
}

const RESPONSE: StudentResumeInterviewResponse = {
  mode: 'model',
  requestId: 'request-0001',
  draftRevision: 4,
  reply: '先把项目名称和你的职责整理成候选。',
  candidates: [
    {
      proposalId: 'request-0001:1',
      collection: 'projects',
      entryId: 'project-new',
      isNewEntry: true,
      fields: [
        {
          field: 'name',
          value: '课程选课系统',
          source: {
            messageId: 'turn-user-1',
            quote: '我做过课程选课系统',
          },
        },
        {
          field: 'summary',
          value: '负责前端页面',
          source: {
            messageId: 'turn-user-1',
            quote: '我主要负责前端页面',
          },
        },
      ],
    },
  ],
  nextQuestion: {
    collection: 'projects',
    field: 'startDate',
    question: '这项课程项目大约是什么时候完成的？',
    reason: '时间能帮助整理教育阶段内的经历。',
    optional: true,
    canSkip: true,
  },
  status: 'continue',
  warnings: [],
}

function composeContinuation(
  status: StudentResumeContinuation['status'] = 'ready'
): StudentResumeContinuation {
  return {
    id: 'continuation-synthetic',
    requestId: 'compose-request-synthetic',
    confirmationId: 'confirmation-synthetic',
    sourceRequestId: RESPONSE.requestId,
    documentId: 'resume-synthetic',
    draftRevision: 4,
    draftFingerprint: 'a'.repeat(64),
    status,
  }
}

function projectBackgroundReview() {
  const summary = '负责课程页面实现与接口联调'
  const draft: StudentResumeDraft = {
    ...EMPTY_DRAFT,
    projects: [
      {
        id: 'project-existing',
        name: '课程选课系统',
        description: '负责课程页面实现与接口联调，完成前端页面',
        summary,
        url: '',
        startDate: '',
        endDate: '',
        keywords: '',
      },
    ],
  }
  const source = {
    messageId: 'draft:projects:project-existing',
    quote: summary,
  }
  const response: StudentResumeInterviewResponse = {
    ...RESPONSE,
    candidateOperation: 'compose_resume',
    candidates: [
      {
        proposalId: 'professional-clear',
        collection: 'projects',
        entryId: 'project-existing',
        isNewEntry: false,
        fields: [
          { operation: 'clear', field: 'description', value: '', source },
          { field: 'summary', value: summary, source },
        ],
      },
    ],
    nextQuestion: null,
  }
  return { draft, response }
}

describe('professional project background review', () => {
  it('shows the clear action and retained responsibilities before durable professional confirmation', async () => {
    const { draft, response } = projectBackgroundReview()
    const { applyAllCandidates, client } = renderConversation({
      sessionKey: 'project-background-review',
      draft,
      response,
    })
    const confirm = await send()
    const proposal = screen.getByRole('article', { name: '待确认的项目经历' })
    fireEvent.click(within(proposal).getByText('课程选课系统'))
    expect(
      within(proposal).getByText(draft.projects[0].description)
    ).toBeTruthy()
    expect(within(proposal).getByText('清空项目背景')).toBeTruthy()
    expect(within(proposal).getByText(/职责保持不变，供核对/)).toBeTruthy()
    expect(applyAllCandidates).not.toHaveBeenCalled()
    const request = vi.mocked(client.interviewStudentResume).mock.calls[0][0]
    if (!client.getStudentResumeTask) throw new Error('Missing task client')
    vi.mocked(client.getStudentResumeTask).mockResolvedValueOnce({
      kind: 'ok',
      data: taskView({
        response: {
          ...response,
          requestId: request.requestId,
          candidates: response.candidates.map((item) => ({
            ...item,
            fields: item.fields.map(({ source, ...field }) => ({
              source: { quote: source.quote, messageId: source.messageId },
              ...field,
            })),
          })),
        },
      }),
    })
    fireEvent.click(confirm)
    await waitFor(() => expect(applyAllCandidates).toHaveBeenCalledOnce())
    expect(client.getStudentResumeTask).toHaveBeenCalledTimes(2)
    expect(applyAllCandidates).toHaveBeenCalledWith(
      response.candidates,
      serializeStudentDraftSnapshot(draft),
      expect.objectContaining({
        afterApply: 'save-and-preview',
        followUp: expect.objectContaining({ kind: 'accept_professional' }),
        sourceResponse: expect.objectContaining({
          mode: 'model',
          candidateOperation: 'compose_resume',
        }),
      })
    )
  })

  it.each(['old-client', 'guided', 'collect', 'legacy-origin'] as const)(
    'refuses clear from %s without invoking the parent apply path',
    async (kind) => {
      const { draft, response } = projectBackgroundReview()
      if (kind === 'guided') response.mode = 'guided'
      if (kind === 'collect') response.candidateOperation = 'collect_facts'
      if (kind === 'legacy-origin') delete response.candidateOperation
      const { applyAllCandidates } = renderConversation({
        sessionKey: kind === 'old-client' ? undefined : `clear-${kind}`,
        draft,
        response,
      })
      if (kind === 'collect') {
        fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
          target: { value: '请检查项目背景' },
        })
        await waitFor(() =>
          expect(
            screen
              .getByRole('button', { name: '发送' })
              .hasAttribute('disabled')
          ).toBe(false)
        )
        fireEvent.click(screen.getByRole('button', { name: '发送' }))
        fireEvent.click(
          await screen.findByRole('button', { name: '确认经历并生成专业初稿' })
        )
      } else {
        fireEvent.click(await send())
      }
      await screen.findByText(/清空项目背景需要核对已保存的专业候选/)
      expect(applyAllCandidates).not.toHaveBeenCalled()
    }
  )

  it.each(['guided', 'collect', 'changed-candidates'] as const)(
    'rejects a persisted %s response even with the same request id and revision',
    async (kind) => {
      const { draft, response } = projectBackgroundReview()
      const { applyAllCandidates, client } = renderConversation({
        sessionKey: `clear-persisted-${kind}`,
        draft,
        response,
      })
      const confirm = await send()
      const request = vi.mocked(client.interviewStudentResume).mock.calls[0][0]
      const persisted = structuredClone(response)
      persisted.requestId = request.requestId
      if (kind === 'guided') persisted.mode = 'guided'
      if (kind === 'collect') persisted.candidateOperation = 'collect_facts'
      if (kind === 'changed-candidates') persisted.candidates[0].fields.pop()
      if (!client.getStudentResumeTask) throw new Error('Missing task client')
      vi.mocked(client.getStudentResumeTask).mockResolvedValueOnce({
        kind: 'ok',
        data: taskView({ response: persisted }),
      })
      fireEvent.click(confirm)
      await screen.findByText(/专业候选与已保存的对话不一致/)
      expect(applyAllCandidates).not.toHaveBeenCalled()
    }
  )
})

describe('durable fact confirmation', () => {
  it('compares snapshot values and array order while ignoring object property order', () => {
    const first: StudentResumeDraft = {
      ...EMPTY_DRAFT,
      skills: [
        {
          id: 'skill-a',
          name: 'TypeScript',
          level: 'Intermediate',
          keywords: '',
        },
        { id: 'skill-b', name: 'Python', level: 'Beginner', keywords: '' },
      ],
    }
    const reordered = {
      ...first,
      skills: first.skills.map(({ id, ...fields }) => ({ ...fields, id })),
    }
    expect(serializeStudentDraftSnapshot(first)).toBe(
      serializeStudentDraftSnapshot(reordered)
    )
    expect(serializeStudentDraftSnapshot(first)).not.toBe(
      serializeStudentDraftSnapshot({
        ...first,
        skills: [...first.skills].reverse(),
      })
    )
    expect(serializeStudentDraftSnapshot(first)).not.toBe(
      serializeStudentDraftSnapshot({
        ...first,
        basics: { ...first.basics, name: 'another value' },
      })
    )
  })

  it('awaits exact saved facts, ignores duplicate confirm and preserves pending input and file errors', async () => {
    let resolveSave:
      | ((receipt: StudentCandidateSaveReceipt) => void)
      | undefined
    const pending = new Promise<StudentCandidateSaveReceipt>((resolve) => {
      resolveSave = resolve
    })
    const { client, applyAllCandidates } = renderConversation({
      sessionKey: 'durable-facts-input-preservation',
      response: { ...RESPONSE, candidateOperation: 'collect_facts' },
      accept: () => pending,
      interview: async (request) =>
        interviewSuccess(request, {
          ...RESPONSE,
          candidateOperation:
            request.intent === 'compose' ? 'compose_resume' : 'collect_facts',
        }),
    })
    await waitFor(() =>
      expect(screen.queryByText('正在恢复简历任务…')).toBeNull()
    )
    fireEvent.click(screen.getByRole('button', { name: '课程项目' }))
    const confirm = await screen.findByRole('button', {
      name: '确认经历并生成专业初稿',
    })
    const input = screen.getByLabelText('写下你做过的事情')
    fireEvent.change(input, { target: { value: '下一段尚未发送的经历' } })
    const upload = document.querySelector('input[type="file"]')
    if (!upload) throw new Error('missing file input')
    const file = new File(['next material'], 'next.txt', { type: 'text/plain' })
    fireEvent.change(upload, {
      target: { files: [file, new File(['x'], 'bad.exe')] },
    })
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    await waitFor(() => expect(applyAllCandidates).toHaveBeenCalledOnce())
    expect(client.interviewStudentResume).toHaveBeenCalledOnce()
    await act(async () =>
      resolveSave?.({
        kind: 'saved',
        snapshot: { draft: EMPTY_DRAFT, revision: 4 },
        fingerprint: serializeStudentDraftSnapshot(EMPTY_DRAFT),
        continuation: composeContinuation(),
      })
    )
    await waitFor(() =>
      expect(client.interviewStudentResume).toHaveBeenCalledTimes(2)
    )
    expect(
      vi.mocked(client.interviewStudentResume).mock.calls[1]?.[0]
    ).toMatchObject({
      requestId: 'compose-request-synthetic',
      continuationId: 'continuation-synthetic',
      intent: 'compose',
      draftRevision: 4,
    })
    expect(input).toHaveProperty('value', '下一段尚未发送的经历')
    expect(screen.getByText('next.txt')).toBeTruthy()
    expect(screen.getByText(/bad.exe：暂不支持/)).toBeTruthy()
    expect(client.importStudentResumeMaterials).not.toHaveBeenCalled()
  })

  it.each(['ready', 'running', 'unknown'] as const)(
    'restores %s without a paid request and only ready continues the same operation',
    async (status) => {
      const { client } = renderConversation({
        loadTask: async () => ({
          kind: 'ok',
          data: taskView({
            response: null,
            continuation: composeContinuation(status),
            status: status === 'running' ? 'running' : 'interrupted',
          }),
        }),
      })
      await waitFor(() =>
        expect(screen.queryByText('正在恢复简历任务…')).toBeNull()
      )
      expect(client.interviewStudentResume).not.toHaveBeenCalled()
      if (status === 'ready') {
        fireEvent.click(screen.getByRole('button', { name: '继续生成初稿' }))
        await waitFor(() =>
          expect(client.interviewStudentResume).toHaveBeenCalledOnce()
        )
        expect(
          vi.mocked(client.interviewStudentResume).mock.calls[0]?.[0]
        ).toMatchObject({
          requestId: 'compose-request-synthetic',
          continuationId: 'continuation-synthetic',
        })
      } else if (status === 'running') {
        fireEvent.click(screen.getByRole('button', { name: '查询生成状态' }))
        await waitFor(() =>
          expect(client.getStudentResumeTask).toHaveBeenCalledTimes(2)
        )
        expect(client.interviewStudentResume).not.toHaveBeenCalled()
      } else {
        expect(screen.getAllByText(/结果尚不确定/).length).toBeGreaterThan(0)
        expect(
          screen.getByRole('button', { name: '重新尝试生成初稿' })
        ).toBeTruthy()
      }
    }
  )

  it.each(['guided', 'empty-material', 'legacy', 'professional'] as const)(
    'does not automatically compose when confirming %s candidates',
    async (kind) => {
      const response: StudentResumeInterviewResponse = {
        ...RESPONSE,
        mode: kind === 'guided' ? 'guided' : 'model',
        ...(kind === 'legacy'
          ? {}
          : {
              candidateOperation:
                kind === 'professional' ? 'compose_resume' : 'collect_facts',
            }),
        ...(kind === 'empty-material'
          ? {
              candidates: RESPONSE.candidates.map((candidate) => ({
                ...candidate,
                fields: candidate.fields.filter(
                  (field) => field.field === 'name'
                ),
              })),
            }
          : {}),
      }
      const { client, applyAllCandidates } = renderConversation({
        sessionKey: `no-auto-${kind}`,
        response,
      })
      await send()
      fireEvent.click(
        screen.getByRole('button', { name: '确认并填入全部（1 组）' })
      )
      await screen.findByText(
        '已将已确认的内容写入草稿。你可以继续补充其他经历。'
      )
      expect(client.interviewStudentResume).toHaveBeenCalledOnce()
      expect(applyAllCandidates).toHaveBeenCalledWith(
        response.candidates,
        serializeStudentDraftSnapshot(EMPTY_DRAFT),
        expect.objectContaining({
          afterApply:
            kind === 'professional' ? 'save-and-preview' : 'save-only',
          followUp: expect.objectContaining({
            kind:
              kind === 'professional' ? 'accept_professional' : 'save_facts',
          }),
        })
      )
    }
  )

  it('preserves file validation errors and immutable File references across navigation', async () => {
    const sessionKey = 'durable-attachment-errors'
    const first = renderConversation({ sessionKey })
    await waitFor(() =>
      expect(screen.queryByText('正在恢复简历任务…')).toBeNull()
    )
    const file = new File(['material'], 'pending.txt', { type: 'text/plain' })
    fireEvent.change(screen.getByLabelText('选择简历或经历材料'), {
      target: { files: [file, new File(['x'], 'invalid.exe')] },
    })
    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '尚未发送' },
    })
    first.unmount()
    const next = renderConversation({ sessionKey })
    await waitFor(() =>
      expect(screen.queryByText('正在恢复简历任务…')).toBeNull()
    )
    expect(screen.getByText(/invalid.exe：暂不支持/)).toBeTruthy()
    expect(screen.getByLabelText('写下你做过的事情')).toHaveProperty(
      'value',
      '尚未发送'
    )
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() =>
      expect(next.client.importStudentResumeMaterials).toHaveBeenCalledOnce()
    )
    expect(
      vi.mocked(next.client.importStudentResumeMaterials).mock.calls[0]?.[1][0]
    ).toBe(file)
  })
})

function interviewSuccess(
  request: StudentResumeInterviewRequest,
  response: StudentResumeInterviewResponse
): ApiResult<StudentResumeInterviewResponse> {
  return {
    kind: 'ok',
    data: {
      ...response,
      requestId: request.requestId,
      draftRevision: request.draftRevision,
    },
  }
}

const SERVER_TASKS = new Map<string, StudentResumeTaskView>()

function taskView(
  overrides: Partial<StudentResumeTaskView> = {}
): StudentResumeTaskView {
  return {
    taskId: 'task-restored',
    revision: 3,
    draftRevision: 4,
    draftFingerprint: 'a'.repeat(64),
    goal: '制作专业简历',
    history: [
      { id: 'saved-user', role: 'user', content: '之前上传的项目资料' },
      { id: 'saved-assistant', role: 'assistant', content: RESPONSE.reply },
    ],
    response: RESPONSE,
    status: 'needs_review',
    materials: [],
    stale: false,
    createdAt: '2026-11-14T00:00:00Z',
    updatedAt: '2026-11-14T00:00:00Z',
    ...overrides,
  }
}

interface RenderOptions {
  sessionKey?: string
  active?: boolean
  presentation?: 'start' | 'workspace'
  onWorkflowStateChange?: (state: ConversationWorkflowState) => void
  draft?: StudentResumeDraft
  revision?: number
  prepareInterview?: () => Promise<StudentInterviewSnapshot>
  interview?: (
    request: StudentResumeInterviewRequest,
    signal?: AbortSignal
  ) => Promise<ApiResult<StudentResumeInterviewResponse>>
  importMaterials?: (
    request: StudentResumeMaterialRequest,
    files: File[],
    signal?: AbortSignal
  ) => Promise<ApiResult<StudentResumeInterviewResponse>>
  loadTask?: (
    signal?: AbortSignal
  ) => Promise<ApiResult<StudentResumeTaskView | null>>
  response?: StudentResumeInterviewResponse
  onEdit?: () => void
  onPreview?: () => void
  onApplyTemplate?: (template: StudentResumeDraft['template']) => void
  accept?: (
    candidates: StudentResumeInterviewResponse['candidates'],
    fingerprint: string,
    acceptance: StudentCandidateAcceptance
  ) => Promise<StudentCandidateSaveReceipt>
}

function renderConversation(options: RenderOptions = {}) {
  let latestDraft = options.draft ?? EMPTY_DRAFT
  const snapshot = vi.fn(
    options.prepareInterview ??
      (async (): Promise<StudentInterviewSnapshot> => ({
        draft: latestDraft,
        revision: options.revision ?? 4,
      }))
  )
  const applyAllCandidates = vi.fn(
    options.accept ??
      (async (): Promise<StudentCandidateSaveReceipt> => ({
        kind: 'saved',
        snapshot: { draft: latestDraft, revision: options.revision ?? 4 },
        fingerprint: serializeStudentDraftSnapshot(latestDraft),
      }))
  )
  let localTask: StudentResumeTaskView | null = null
  const rememberServerTask = (
    request: StudentResumeMaterialRequest,
    response: StudentResumeInterviewResponse
  ) => {
    const previous = options.sessionKey
      ? SERVER_TASKS.get(options.sessionKey)
      : localTask
    localTask = {
      taskId: 'synthetic-task',
      revision: (previous?.revision ?? 0) + 1,
      draftRevision: request.draftRevision,
      draftFingerprint: 'a'.repeat(64),
      goal: '制作专业简历',
      history: [
        ...(previous?.history ?? []),
        {
          id: `${request.requestId}:user`,
          role: 'user',
          content: request.message || '已上传材料',
        },
        {
          id: `${request.requestId}:assistant`,
          role: 'assistant',
          content: response.reply,
        },
      ],
      response,
      status: response.candidates.length ? 'needs_review' : 'needs_input',
      materials: (response.materials ?? []).map((material) => ({
        id: material.id,
        filename: material.filename,
        mediaType: material.mediaType,
        requiresReupload: material.mediaType.startsWith('image/'),
        characterCount: 30,
      })),
      stale: false,
      createdAt: '2026-11-14T00:00:00Z',
      updatedAt: '2026-11-14T00:00:00Z',
    }
    if (options.sessionKey) SERVER_TASKS.set(options.sessionKey, localTask)
  }
  const getStudentResumeTask = vi.fn(
    async (callOptions?: {
      signal?: AbortSignal
    }): Promise<ApiResult<StudentResumeTaskView | null>> =>
      options.loadTask
        ? options.loadTask(callOptions?.signal)
        : {
            kind: 'ok',
            data: options.sessionKey
              ? (SERVER_TASKS.get(options.sessionKey) ?? null)
              : localTask,
          }
  )
  const interviewStudentResume = vi.fn(
    async (
      request: StudentResumeInterviewRequest,
      callOptions?: { signal?: AbortSignal }
    ): Promise<ApiResult<StudentResumeInterviewResponse>> => {
      const result: ApiResult<StudentResumeInterviewResponse> =
        options.interview
          ? await options.interview(request, callOptions?.signal)
          : {
              kind: 'ok',
              data: {
                ...(options.response ?? RESPONSE),
                requestId: request.requestId,
                draftRevision: request.draftRevision,
              },
            }
      if (result.kind === 'ok') rememberServerTask(request, result.data)
      return result
    }
  )
  const importStudentResumeMaterials = vi.fn(
    async (
      request: StudentResumeMaterialRequest,
      files: File[],
      callOptions?: { signal?: AbortSignal }
    ): Promise<ApiResult<StudentResumeInterviewResponse>> => {
      const result: ApiResult<StudentResumeInterviewResponse> =
        options.importMaterials
          ? await options.importMaterials(request, files, callOptions?.signal)
          : {
              kind: 'ok',
              data: {
                ...RESPONSE,
                requestId: request.requestId,
                draftRevision: request.draftRevision,
                materials: files.map((file, index) => ({
                  id: `material:${index}`,
                  filename: file.name,
                  mediaType: file.type || 'text/plain',
                  status: 'ready',
                })),
                candidates: RESPONSE.candidates.map((candidate) => ({
                  ...candidate,
                  fields: candidate.fields.map((field) => ({
                    ...field,
                    source: { ...field.source, messageId: 'material:0' },
                  })),
                })),
              },
            }
      if (result.kind === 'ok') rememberServerTask(request, result.data)
      return result
    }
  )
  const client: Pick<
    AgentApiClient,
    'interviewStudentResume' | 'importStudentResumeMaterials'
  > &
    Partial<Pick<AgentApiClient, 'getStudentResumeTask'>> = {
    interviewStudentResume,
    importStudentResumeMaterials,
    ...(options.sessionKey || options.loadTask ? { getStudentResumeTask } : {}),
  }

  const view = render(
    <StudentResumeConversation
      sessionKey={options.sessionKey}
      active={options.active}
      presentation={options.presentation}
      onWorkflowStateChange={options.onWorkflowStateChange}
      client={client}
      draft={latestDraft}
      revision={options.revision ?? 4}
      prepareInterview={snapshot}
      applyAllCandidates={applyAllCandidates}
      onEdit={options.onEdit}
      onPreview={options.onPreview}
      onApplyTemplate={options.onApplyTemplate}
    />
  )

  return {
    ...view,
    applyAllCandidates,
    client,
    interviewStudentResume,
    prepareInterview: snapshot,
    getStudentResumeTask,
    rerenderWithDraft(draft: StudentResumeDraft, revision: number) {
      latestDraft = draft
      view.rerender(
        <StudentResumeConversation
          sessionKey={options.sessionKey}
          active={options.active}
          presentation={options.presentation}
          onWorkflowStateChange={options.onWorkflowStateChange}
          client={client}
          draft={draft}
          revision={revision}
          prepareInterview={snapshot}
          applyAllCandidates={applyAllCandidates}
          onEdit={options.onEdit}
          onPreview={options.onPreview}
          onApplyTemplate={options.onApplyTemplate}
        />
      )
    },
  }
}

async function send(message = '我做过课程选课系统，主要负责前端页面。') {
  fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
    target: { value: message },
  })
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: '发送' }).hasAttribute('disabled')
    ).toBe(false)
  )
  fireEvent.click(screen.getByRole('button', { name: '发送' }))
  return screen.findByRole('button', { name: '确认并填入全部（1 组）' })
}

describe('StudentResumeConversation', () => {
  it('reports actual material, request and review state and clears stale review', async () => {
    const onWorkflowStateChange = vi.fn()
    const { rerenderWithDraft } = renderConversation({ onWorkflowStateChange })
    await waitFor(() =>
      expect(onWorkflowStateChange).toHaveBeenLastCalledWith({
        busy: false,
        hasConversation: false,
        hasMaterials: false,
        hasPendingReview: false,
      })
    )
    fireEvent.change(screen.getByLabelText('选择简历或经历材料'), {
      target: {
        files: [new File(['经历'], '项目.txt', { type: 'text/plain' })],
      },
    })
    expect(onWorkflowStateChange).toHaveBeenLastCalledWith({
      busy: false,
      hasConversation: false,
      hasMaterials: true,
      hasPendingReview: false,
    })
    await send()
    expect(onWorkflowStateChange.mock.calls.some(([state]) => state.busy)).toBe(
      true
    )
    expect(onWorkflowStateChange).toHaveBeenLastCalledWith({
      busy: false,
      hasConversation: true,
      hasMaterials: true,
      hasPendingReview: true,
    })
    rerenderWithDraft(
      {
        ...EMPTY_DRAFT,
        basics: { ...EMPTY_DRAFT.basics, name: '已手动修改' },
      },
      5
    )
    await waitFor(() =>
      expect(onWorkflowStateChange.mock.lastCall?.[0].hasPendingReview).toBe(
        false
      )
    )
  })

  it('preserves the same controlled composer and pending files when the document stage opens', async () => {
    const options: RenderOptions = { presentation: 'start' }
    const { rerenderWithDraft, client } = renderConversation(options)
    const input = screen.getByLabelText('写下你做过的事情')
    await waitFor(() => expect(input.hasAttribute('disabled')).toBe(false))
    fireEvent.change(input, { target: { value: '还没发出的经历' } })
    fireEvent.change(screen.getByLabelText('选择简历或经历材料'), {
      target: {
        files: [new File(['经历'], '项目.txt', { type: 'text/plain' })],
      },
    })
    options.presentation = 'workspace'
    rerenderWithDraft(EMPTY_DRAFT, 4)
    expect(screen.getByLabelText('写下你做过的事情')).toBe(input)
    expect((input as HTMLTextAreaElement).value).toBe('还没发出的经历')
    expect(screen.getByRole('button', { name: '移除 项目.txt' })).toBeTruthy()
    expect(client.interviewStudentResume).not.toHaveBeenCalled()
  })

  it('summarizes closed review entries, expands evidence, and only writes with batch confirmation', async () => {
    const { applyAllCandidates } = renderConversation()
    const confirm = await send()
    const candidate = screen.getByRole('article', { name: '待确认的项目经历' })
    const summary = within(candidate).getByRole('button', {
      name: /课程选课系统/,
    })
    expect(summary.getAttribute('aria-expanded')).toBe('false')
    expect(summary.textContent).toContain('2 项内容')
    expect(
      screen.getAllByRole('button', { name: '确认并填入全部（1 组）' })
    ).toHaveLength(1)
    expect(applyAllCandidates).not.toHaveBeenCalled()
    fireEvent.click(summary)
    expect(summary.getAttribute('aria-expanded')).toBe('true')
    const evidenceSummary = within(candidate).getByRole('button', {
      name: '查看经历描述的依据',
    })
    expect(evidenceSummary.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(evidenceSummary)
    expect(evidenceSummary.getAttribute('aria-expanded')).toBe('true')
    expect(
      within(candidate).getByText('用户原话：“我主要负责前端页面”')
    ).toBeTruthy()
    expect(applyAllCandidates).not.toHaveBeenCalled()
    fireEvent.click(confirm)
    expect(applyAllCandidates).toHaveBeenCalledTimes(1)
    await screen.findByText(
      '已将已确认的内容写入草稿。你可以继续补充其他经历。'
    )
  })

  it('restores review candidates and the next question from the server without a model call', async () => {
    const { client, getStudentResumeTask } = renderConversation({
      loadTask: async () => ({ kind: 'ok', data: taskView() }),
    })
    await screen.findByRole('button', { name: '确认并填入全部（1 组）' })
    expect(screen.getByRole('region', { name: '后续问题' })).toBeTruthy()
    expect(getStudentResumeTask).toHaveBeenCalledWith(
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(client.interviewStudentResume).not.toHaveBeenCalled()
  })

  it('restores only history from a stale task and explains that stored images require reupload', async () => {
    const { applyAllCandidates } = renderConversation({
      loadTask: async () => ({
        kind: 'ok',
        data: taskView({
          status: 'stale',
          stale: true,
          response: null,
          materials: [
            {
              id: 'material:old-image',
              filename: '项目截图.png',
              mediaType: 'image/png',
              requiresReupload: true,
              characterCount: 0,
            },
          ],
        }),
      }),
    })
    await screen.findByText('之前上传的项目资料')
    expect(
      screen.queryByRole('button', { name: '确认并填入全部（1 组）' })
    ).toBeNull()
    expect(screen.getByText(/图片原件未存储/)).toBeTruthy()
    expect(screen.getByText(/旧候选不会恢复或写入/)).toBeTruthy()
    expect(applyAllCandidates).not.toHaveBeenCalled()
  })

  it('offers a read-only recovery retry without losing typed text after a task read failure', async () => {
    const loadTask = vi
      .fn()
      .mockResolvedValueOnce({
        kind: 'error',
        error: { code: 'network_error', message: '恢复连接暂时失败' },
      })
      .mockResolvedValueOnce({ kind: 'ok', data: taskView() })
    const { client } = renderConversation({ loadTask })
    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '还没有发送的补充要求' },
    })
    fireEvent.click(await screen.findByRole('button', { name: '重试恢复对话' }))
    await screen.findByRole('button', { name: '确认并填入全部（1 组）' })
    expect(screen.getByLabelText('写下你做过的事情')).toHaveProperty(
      'value',
      '还没有发送的补充要求'
    )
    expect(client.interviewStudentResume).not.toHaveBeenCalled()
  })

  it('ignores a late restored task after the account scope has changed', async () => {
    let resolveOld:
      | ((result: ApiResult<StudentResumeTaskView | null>) => void)
      | undefined
    const pending = new Promise<ApiResult<StudentResumeTaskView | null>>(
      (resolve) => {
        resolveOld = resolve
      }
    )
    let signal: AbortSignal | undefined
    const first = renderConversation({
      sessionKey: 'server-old-owner',
      loadTask: async (requestSignal) => {
        signal = requestSignal
        return pending
      },
    })
    await waitFor(() =>
      expect(first.getStudentResumeTask).toHaveBeenCalledOnce()
    )
    first.unmount()
    const next = renderConversation({
      sessionKey: 'server-new-owner',
      loadTask: async () => ({ kind: 'ok', data: null }),
    })
    await waitFor(() =>
      expect(next.getStudentResumeTask).toHaveBeenCalledOnce()
    )
    await act(async () => {
      resolveOld?.({ kind: 'ok', data: taskView() })
      await pending
    })
    expect(signal?.aborted).toBe(true)
    expect(screen.queryByText('之前上传的项目资料')).toBeNull()
    expect(
      screen.queryByRole('button', { name: '确认并填入全部（1 组）' })
    ).toBeNull()
  })

  it('retains original image files and text when parsing succeeded but the Agent failed with HTTP 200', async () => {
    const { client, applyAllCandidates } = renderConversation({
      importMaterials: async (request) => ({
        kind: 'ok',
        data: {
          ...RESPONSE,
          requestId: request.requestId,
          draftRevision: request.draftRevision,
          candidates: [],
          nextQuestion: null,
          materials: [
            {
              id: 'material:image-failure',
              filename: '经历.png',
              mediaType: 'image/png',
              status: 'ready',
            },
          ],
          agent: {
            status: 'failed',
            steps: [
              {
                id: 'failure-step',
                tool: 'collect_facts',
                status: 'failed',
                summary: '材料已读取，但本轮整理未能完成。',
              },
            ],
          },
        },
      }),
    })
    const image = new File(['synthetic-image'], '经历.png', {
      type: 'image/png',
    })
    fireEvent.change(screen.getByLabelText('选择简历或经历材料'), {
      target: { files: [image] },
    })
    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '请按图片中的经历整理' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await screen.findByText('本轮未完成')
    expect(screen.getByRole('button', { name: '移除 经历.png' })).toBeTruthy()
    expect(screen.getByLabelText('写下你做过的事情')).toHaveProperty(
      'value',
      '请按图片中的经历整理'
    )
    expect(client.importStudentResumeMaterials).toHaveBeenCalledOnce()
    expect(applyAllCandidates).not.toHaveBeenCalled()
  })

  it('shows executed resume tools and applies a suggested layout only after an explicit action', async () => {
    const onApplyTemplate = vi.fn()
    const { client, applyAllCandidates } = renderConversation({
      onApplyTemplate,
      response: {
        ...RESPONSE,
        candidates: [],
        nextQuestion: null,
        status: 'complete',
        agent: {
          status: 'completed',
          steps: [
            {
              id: 'read-1',
              tool: 'read_resume',
              status: 'succeeded',
              summary: '已检查当前简历中已确认的资料。',
            },
            {
              id: 'assess-1',
              tool: 'assess_resume',
              status: 'succeeded',
              summary: '已核对基础信息和项目描述。',
            },
            {
              id: 'style-1',
              tool: 'recommend_style',
              status: 'succeeded',
              summary: '项目较多，建议将技能与主体经历分栏。',
            },
          ],
          styleRecommendation: {
            template: 'creative-sidebar',
            reason: '项目与技能较多，双栏便于对照。',
          },
        },
      },
    })
    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '给我推荐适合的排版' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    const action = await screen.findByRole('button', { name: '应用该风格' })
    expect(
      screen.getByRole('region', { name: 'Agent 本轮处理结果' })
    ).toBeTruthy()
    expect(screen.getByText('项目与技能较多，双栏便于对照。')).toBeTruthy()
    expect(screen.getByText('已检查当前简历中已确认的资料。')).toBeTruthy()
    expect(onApplyTemplate).not.toHaveBeenCalled()
    expect(applyAllCandidates).not.toHaveBeenCalled()
    fireEvent.click(action)
    expect(onApplyTemplate).toHaveBeenCalledWith('creative-sidebar')
    expect(client.interviewStudentResume).toHaveBeenCalledOnce()
  })

  it('keeps style advice available after confirmation and guides collected facts toward professional writing', async () => {
    const onApplyTemplate = vi.fn()
    const { client } = renderConversation({
      onApplyTemplate,
      response: {
        ...RESPONSE,
        nextQuestion: null,
        agent: {
          status: 'needs_review',
          steps: [
            {
              id: 'collect-1',
              tool: 'collect_facts',
              status: 'succeeded',
              summary: '已整理一组需要确认的项目经历。',
            },
          ],
          styleRecommendation: {
            template: 'technical-compact',
            reason: '教育和项目优先，先采用单栏。',
          },
        },
      },
    })
    await send()
    expect(
      screen
        .getByRole('button', { name: '应用该风格' })
        .hasAttribute('disabled')
    ).toBe(true)
    fireEvent.click(
      screen.getByRole('button', { name: '确认并填入全部（1 组）' })
    )
    expect(
      await screen.findByRole('button', { name: '生成专业简历' })
    ).toBeTruthy()
    expect(
      screen
        .getByRole('button', { name: '应用该风格' })
        .hasAttribute('disabled')
    ).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '生成专业简历' }))
    await waitFor(() =>
      expect(client.interviewStudentResume).toHaveBeenCalledTimes(2)
    )
    expect(
      vi.mocked(client.interviewStudentResume).mock.calls[1]?.[0].intent
    ).toBe('compose')
  })

  it('guides confirmed professional writing to preview without automatically calling the model again', async () => {
    const onPreview = vi.fn()
    const { client } = renderConversation({
      onPreview,
      response: {
        ...RESPONSE,
        nextQuestion: null,
        agent: {
          status: 'needs_review',
          steps: [
            {
              id: 'compose-1',
              tool: 'compose_resume',
              status: 'succeeded',
              summary: '已根据确认资料提出专业表述。',
            },
          ],
        },
      },
    })
    await send('请帮我把经历写得更专业')
    fireEvent.click(
      screen.getByRole('button', { name: '确认并填入全部（1 组）' })
    )
    fireEvent.click(await screen.findByRole('button', { name: '预览并下载' }))
    expect(onPreview).toHaveBeenCalledOnce()
    expect(client.interviewStudentResume).toHaveBeenCalledOnce()
  })

  it('accepts an existing material before form fields and imports only when the user sends it', async () => {
    const { client, applyAllCandidates, prepareInterview } =
      renderConversation()
    const material = new File(
      ['我做过课程选课系统，主要负责前端页面。'],
      '经历.md',
      { type: 'text/markdown' }
    )
    fireEvent.change(screen.getByLabelText('选择简历或经历材料'), {
      target: { files: [material] },
    })
    expect(screen.getByRole('button', { name: '移除 经历.md' })).toBeTruthy()
    expect(client.importStudentResumeMaterials).not.toHaveBeenCalled()
    expect(
      screen.getByRole('button', { name: '发送' }).hasAttribute('disabled')
    ).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await screen.findByRole('button', { name: '确认并填入全部（1 组）' })
    expect(prepareInterview).toHaveBeenCalledOnce()
    expect(client.importStudentResumeMaterials).toHaveBeenCalledWith(
      expect.objectContaining({
        draftRevision: 4,
        message: '',
        recentHistory: [],
      }),
      [material],
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(client.interviewStudentResume).not.toHaveBeenCalled()
    expect(
      screen.getByText('材料「经历.md」（待核对）：“我做过课程选课系统”')
    ).toBeTruthy()
    expect(screen.getByRole('region', { name: '材料处理结果' })).toBeTruthy()
    expect(applyAllCandidates).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: '移除 经历.md' })).toBeNull()
  })

  it('rejects unsupported, oversized and excessive files before sending anything', () => {
    const { client } = renderConversation()
    const picker = screen.getByLabelText('选择简历或经历材料')
    fireEvent.change(picker, {
      target: { files: [new File(['x'], 'program.exe')] },
    })
    expect(screen.getByRole('alert').textContent).toContain('暂不支持这个格式')
    const oversized = new File(['x'], 'large.pdf')
    Object.defineProperty(oversized, 'size', { value: 12 * 1024 * 1024 + 1 })
    fireEvent.change(picker, { target: { files: [oversized] } })
    expect(screen.getByRole('alert').textContent).toContain(
      '单个文件不能超过 12 MB'
    )
    fireEvent.change(picker, {
      target: {
        files: Array.from(
          { length: 13 },
          (_, index) => new File(['x'], `${index}.txt`)
        ),
      },
    })
    expect(screen.getByRole('alert').textContent).toContain(
      '一次最多添加 12 份'
    )
    const largeFiles = Array.from({ length: 3 }, (_, index) => {
      const file = new File(['x'], `${index}.pdf`)
      Object.defineProperty(file, 'size', { value: 11 * 1024 * 1024 })
      return file
    })
    fireEvent.change(picker, { target: { files: largeFiles } })
    expect(screen.getByRole('alert').textContent).toContain(
      '材料合计不能超过 30 MB'
    )
    expect(client.importStudentResumeMaterials).not.toHaveBeenCalled()
    expect(
      screen.getByRole('button', { name: '发送' }).hasAttribute('disabled')
    ).toBe(true)
  })

  it('lets a user remove a queued material without changing the confirmed draft', () => {
    const { client, applyAllCandidates } = renderConversation()
    fireEvent.change(screen.getByLabelText('选择简历或经历材料'), {
      target: { files: [new File(['x'], '项目.txt')] },
    })
    fireEvent.click(screen.getByRole('button', { name: '移除 项目.txt' }))
    expect(screen.queryByLabelText('待整理的材料')).toBeNull()
    expect(
      screen.getByRole('button', { name: '发送' }).hasAttribute('disabled')
    ).toBe(true)
    expect(client.importStudentResumeMaterials).not.toHaveBeenCalled()
    expect(applyAllCandidates).not.toHaveBeenCalled()
  })

  it('keeps files and the description after an upload failure so the user can retry', async () => {
    const { client } = renderConversation({
      importMaterials: async () => ({
        kind: 'error',
        error: {
          code: 'material_unavailable',
          message: '材料读取暂时失败，请重试。',
        },
      }),
    })
    const file = new File(['经历'], '简历.txt')
    fireEvent.change(screen.getByLabelText('选择简历或经历材料'), {
      target: { files: [file] },
    })
    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '我想投 AI 应用岗' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await screen.findByRole('alert')
    expect(screen.getByRole('button', { name: '移除 简历.txt' })).toBeTruthy()
    expect(screen.getByLabelText('写下你做过的事情')).toHaveProperty(
      'value',
      '我想投 AI 应用岗'
    )
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() =>
      expect(client.importStudentResumeMaterials).toHaveBeenCalledTimes(2)
    )
  })

  it('stops material processing and retains the attachment queue without applying a result', async () => {
    let signal: AbortSignal | undefined
    const { client, applyAllCandidates } = renderConversation({
      importMaterials: async (_request, _files, requestSignal) => {
        signal = requestSignal
        return new Promise(() => {})
      },
    })
    fireEvent.change(screen.getByLabelText('选择简历或经历材料'), {
      target: { files: [new File(['经历'], '附件.txt')] },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() =>
      expect(client.importStudentResumeMaterials).toHaveBeenCalledOnce()
    )
    fireEvent.click(screen.getByRole('button', { name: '停止当前采访' }))
    expect(signal?.aborted).toBe(true)
    expect(screen.getByRole('button', { name: '移除 附件.txt' })).toBeTruthy()
    expect(applyAllCandidates).not.toHaveBeenCalled()
  })

  it('retains queued File objects only in the same in-memory conversation scope', async () => {
    const first = renderConversation({ sessionKey: 'material-memory-scope' })
    const file = new File(['经历'], '待发送.txt')
    fireEvent.change(screen.getByLabelText('选择简历或经历材料'), {
      target: { files: [file] },
    })
    first.unmount()
    const second = renderConversation({ sessionKey: 'material-memory-scope' })
    expect(screen.getByRole('button', { name: '移除 待发送.txt' })).toBeTruthy()
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: '发送' }).hasAttribute('disabled')
      ).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() =>
      expect(second.client.importStudentResumeMaterials).toHaveBeenCalledOnce()
    )
    expect(
      vi.mocked(second.client.importStudentResumeMaterials).mock
        .calls[0]?.[1][0]
    ).toBe(file)
  })

  it('offers explicit professional writing from confirmed material without applying it automatically', async () => {
    const draft: StudentResumeDraft = {
      ...EMPTY_DRAFT,
      basics: { ...EMPTY_DRAFT.basics, name: '林同学' },
      projects: [
        {
          id: 'project-existing',
          name: '选课系统',
          description: '课程项目',
          url: '',
          startDate: '',
          endDate: '',
          keywords: 'React',
          summary: '负责选课页面和接口联调。',
        },
      ],
    }
    const { client, applyAllCandidates } = renderConversation({
      draft,
      response: {
        ...RESPONSE,
        nextQuestion: null,
        candidates: [
          {
            proposalId: 'compose-project',
            collection: 'projects',
            entryId: 'project-existing',
            isNewEntry: false,
            fields: [
              {
                field: 'summary',
                value: '实现选课页面并完成接口联调。',
                source: {
                  messageId: 'draft:projects:project-existing',
                  quote: '负责选课页面和接口联调。',
                },
              },
            ],
          },
        ],
      },
    })
    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '稍后继续补充的一句话' },
    })
    fireEvent.click(screen.getByRole('button', { name: '润色现有内容' }))
    await screen.findByRole('button', { name: '确认并填入全部（1 组）' })
    expect(client.interviewStudentResume).toHaveBeenCalledWith(
      expect.objectContaining({ intent: 'compose', currentDraft: draft }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(
      screen.getByText('已确认草稿：“负责选课页面和接口联调。”')
    ).toBeTruthy()
    expect(screen.getByLabelText('写下你做过的事情')).toHaveProperty(
      'value',
      '稍后继续补充的一句话'
    )
    expect(applyAllCandidates).not.toHaveBeenCalled()
    fireEvent.click(
      screen.getByRole('button', { name: '确认并填入全部（1 组）' })
    )
    expect(applyAllCandidates).toHaveBeenCalledOnce()
    await screen.findByText(
      '已将已确认的内容写入草稿。你可以继续补充其他经历。'
    )
  })

  it('restores the conversation, review candidates and unsent input after leaving the workspace', async () => {
    const first = renderConversation({ sessionKey: 'session-navigation-test' })
    await send()
    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '还有一个项目没有说完' },
    })
    first.unmount()
    const second = renderConversation({ sessionKey: 'session-navigation-test' })
    expect(
      await screen.findByRole('button', { name: '确认并填入全部（1 组）' })
    ).toBeTruthy()
    expect(screen.getByLabelText('写下你做过的事情')).toHaveProperty(
      'value',
      '还有一个项目没有说完'
    )
    expect(screen.getAllByRole('article', { name: '你的描述' })).toHaveLength(1)
    expect(second.client.interviewStudentResume).not.toHaveBeenCalled()
  })

  it('does not restore an already sent message as new composer input when returning to the server task', async () => {
    const first = renderConversation({
      sessionKey: 'local:resume:user:test-sent-text',
    })
    await send('这条经历已经发送并处理')
    first.unmount()
    renderConversation({ sessionKey: 'local:resume:user:test-sent-text' })
    await screen.findByRole('button', { name: '确认并填入全部（1 组）' })
    expect(screen.getByLabelText('写下你做过的事情')).toHaveProperty(
      'value',
      ''
    )
  })

  it('restores typed input but discards prior candidates when the saved draft changed while away', async () => {
    const first = renderConversation({ sessionKey: 'session-changed-draft' })
    await send()
    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '我还想补充课程' },
    })
    first.unmount()
    renderConversation({
      sessionKey: 'session-changed-draft',
      revision: 5,
      draft: {
        ...EMPTY_DRAFT,
        basics: { ...EMPTY_DRAFT.basics, name: '新姓名' },
      },
    })
    await screen.findByText(/旧候选不会恢复或写入/)
    expect(
      screen.queryByRole('button', { name: '确认并填入全部（1 组）' })
    ).toBeNull()
    expect(screen.getByLabelText('写下你做过的事情')).toHaveProperty(
      'value',
      '我还想补充课程'
    )
  })

  it('never restores another account or API scope conversation', async () => {
    const first = renderConversation({ sessionKey: 'account-one-private' })
    await send()
    first.unmount()
    renderConversation({ sessionKey: 'account-two-private' })
    await waitFor(() =>
      expect(screen.queryByText('正在恢复简历任务…')).toBeNull()
    )
    expect(screen.queryByRole('article', { name: '你的描述' })).toBeNull()
    expect(
      screen.queryByRole('button', { name: '确认并填入全部（1 组）' })
    ).toBeNull()
    expect(screen.getByLabelText('写下你做过的事情')).toHaveProperty(
      'value',
      ''
    )
  })

  it('does not resurrect cleared candidates when the old component subsequently unmounts', async () => {
    const first = renderConversation({ sessionKey: 'cleared-before-unmount' })
    await send()
    clearStudentConversationSession('cleared-before-unmount')
    SERVER_TASKS.delete('cleared-before-unmount')
    first.unmount()
    renderConversation({ sessionKey: 'cleared-before-unmount' })
    await waitFor(() =>
      expect(screen.queryByText('正在恢复简历任务…')).toBeNull()
    )
    expect(screen.queryByRole('article', { name: '你的描述' })).toBeNull()
    expect(
      screen.queryByRole('button', { name: '确认并填入全部（1 组）' })
    ).toBeNull()
  })

  it('returns the submitted message to the composer after leaving an unfinished request', async () => {
    let requestSignal: AbortSignal | undefined
    const first = renderConversation({
      sessionKey: 'unfinished-navigation',
      interview: async (_request, signal) => {
        requestSignal = signal
        return new Promise(() => {})
      },
    })
    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '我还在等待这份课程项目的整理' },
    })
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: '发送' }).hasAttribute('disabled')
      ).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() =>
      expect(first.client.interviewStudentResume).toHaveBeenCalledOnce()
    )
    first.unmount()
    expect(requestSignal?.aborted).toBe(true)
    renderConversation({ sessionKey: 'unfinished-navigation' })
    await waitFor(() =>
      expect(screen.queryByText('正在恢复简历任务…')).toBeNull()
    )
    expect(screen.getByLabelText('写下你做过的事情')).toHaveProperty(
      'value',
      '我还在等待这份课程项目的整理'
    )
    expect(screen.queryByRole('button', { name: '停止当前采访' })).toBeNull()
  })

  it('keeps a long description available on the next turn within the history message contract', async () => {
    const { client } = renderConversation()
    const description = `${'项目经历。'.repeat(500)}结尾事实`
    await send(description)
    await send('请继续整理')
    const history =
      vi.mocked(client.interviewStudentResume).mock.calls[1]?.[0]
        .recentHistory ?? []
    expect(history.every((turn) => turn.content.length <= 2_000)).toBe(true)
    expect(
      history
        .filter((turn) => turn.role === 'user')
        .map((turn) => turn.content)
        .join('')
    ).toBe(description)
  })

  it('starts with guidance and an available composer without sending a model request', () => {
    const { interviewStudentResume, prepareInterview } = renderConversation()

    expect(
      screen.getByRole('heading', { name: '你好，欢迎回来！' })
    ).toBeTruthy()
    expect(
      screen.getByRole('textbox', { name: '写下你做过的事情' })
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: '课程项目' })).toBeTruthy()
    expect(interviewStudentResume).not.toHaveBeenCalled()
    expect(prepareInterview).not.toHaveBeenCalled()
  })

  it('renders assistant Markdown while preserving user text and explicit candidate approval', async () => {
    const { applyAllCandidates } = renderConversation({
      response: {
        ...RESPONSE,
        reply:
          '## 整理建议\n\n请核对 **个人贡献**。\n\n- 补充项目链接\n- 保留真实结果',
        nextQuestion: null,
      },
    })
    await send('**我提供的原始说明**，请帮我整理项目。')

    const assistant = screen.getByRole('article', { name: 'Agent 回复' })
    expect(
      within(assistant).getByRole('heading', { name: '整理建议' })
    ).toBeTruthy()
    expect(within(assistant).getAllByRole('listitem')).toHaveLength(2)
    expect(
      assistant.querySelector('[data-streamdown="strong"]')?.textContent
    ).toBe('个人贡献')
    const user = screen.getByRole('article', { name: '你的描述' })
    expect(user.textContent).toContain('**我提供的原始说明**')
    expect(user.querySelector('[data-streamdown="strong"]')).toBeNull()
    expect(
      screen.getByRole('button', { name: '确认并填入全部（1 组）' })
    ).toBeTruthy()
    expect(applyAllCandidates).not.toHaveBeenCalled()
  })

  it('prepares the current draft, asks one model-backed turn and shows quoted candidates', async () => {
    const { interviewStudentResume, client, prepareInterview } =
      renderConversation()
    await send()

    expect(screen.getByText('先把项目名称和你的职责整理成候选。')).toBeTruthy()
    expect(screen.getByText('用户原话：“我主要负责前端页面”')).toBeTruthy()
    expect(client.interviewStudentResume).toHaveBeenCalledTimes(1)
    expect(prepareInterview.mock.invocationCallOrder[0]).toBeLessThan(
      interviewStudentResume.mock.invocationCallOrder[0]
    )
    expect(interviewStudentResume.mock.calls[0][0].recentHistory).toEqual([])
    expect(interviewStudentResume.mock.calls[0][0].intent).toBe('agent')
    expect(interviewStudentResume.mock.calls[0][0].message).toBe(
      '我做过课程选课系统，主要负责前端页面。'
    )
    expect(screen.getByRole('button', { name: '跳过此问题' })).toBeTruthy()
  })

  it('shows an existing value next to its proposed change and source quote', async () => {
    const draft: StudentResumeDraft = {
      ...EMPTY_DRAFT,
      projects: [
        {
          id: 'project-001',
          name: '课程系统',
          description: '完成课程选课系统',
          url: '',
          startDate: '',
          endDate: '',
          keywords: '',
          summary: '负责页面设计',
        },
      ],
    }
    const response: StudentResumeInterviewResponse = {
      ...RESPONSE,
      candidates: [
        {
          ...RESPONSE.candidates[0],
          entryId: 'project-001',
          isNewEntry: false,
          fields: [
            {
              field: 'summary',
              value: '负责前端页面和交互',
              source: {
                messageId: 'turn-user-1',
                quote: '我负责页面和交互',
              },
            },
          ],
        },
      ],
      nextQuestion: null,
    }
    renderConversation({ draft, response })
    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '我负责页面和交互。' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    const candidate = await screen.findByRole('article', {
      name: '待确认的项目经历',
    })
    fireEvent.click(within(candidate).getByText('课程系统'))
    expect(
      within(
        within(candidate).getByRole('region', { name: '原有内容' })
      ).getByText('负责页面设计')
    ).toBeTruthy()
    expect(
      within(
        within(candidate).getByRole('region', { name: '建议内容' })
      ).getByText('负责前端页面和交互')
    ).toBeTruthy()
    fireEvent.click(within(candidate).getByText('查看经历描述的依据'))
    expect(screen.getByText('用户原话：“我负责页面和交互”')).toBeTruthy()
  })

  it('sends the actual follow-up question as assistant history before a short answer', async () => {
    const question = '这个项目大约在什么时候完成？'
    const firstResponse: StudentResumeInterviewResponse = {
      ...RESPONSE,
      reply: '课程系统这段经历我先记下了。',
      candidates: [],
      nextQuestion: {
        collection: 'projects',
        field: 'startDate',
        question,
        reason: '时间有助于说明经历顺序。',
        optional: true,
        canSkip: true,
      },
    }
    const secondResponse: StudentResumeInterviewResponse = {
      ...RESPONSE,
      reply: '好的，我记下了这个时间。',
      candidates: [],
      nextQuestion: null,
    }
    const interview = vi.fn(async (request: StudentResumeInterviewRequest) =>
      interviewSuccess(
        request,
        request.message === '2022年9月' ? secondResponse : firstResponse
      )
    )
    renderConversation({ interview })

    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '我做过课程选课系统。' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(await screen.findByText(firstResponse.reply)).toBeTruthy()
    expect(screen.getAllByText(question)).toHaveLength(1)
    expect(screen.queryByRole('button', { name: '本科' })).toBeNull()

    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '2022年9月' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(interview).toHaveBeenCalledTimes(2))

    expect(
      interview.mock.calls[1][0].recentHistory.some(
        (message) =>
          message.role === 'assistant' && message.content === question
      )
    ).toBe(true)
    expect(await screen.findByText(secondResponse.reply)).toBeTruthy()
    expect(screen.getAllByText(question)).toHaveLength(1)
    expect(screen.getAllByText(firstResponse.reply)).toHaveLength(1)
  })

  it('keeps a follow-up visible after accepting candidates and includes it in the next turn', async () => {
    const question = '这段教育经历预计什么时候毕业？'
    const firstResponse: StudentResumeInterviewResponse = {
      ...RESPONSE,
      reply: '我先整理了你的教育背景。',
      nextQuestion: {
        collection: 'education',
        field: 'endDate',
        question,
        reason: '预计毕业时间能让教育经历保持完整。',
        optional: false,
        canSkip: true,
      },
    }
    const secondResponse: StudentResumeInterviewResponse = {
      ...RESPONSE,
      reply: '好的，我记下了预计毕业时间。',
      candidates: [],
      nextQuestion: null,
    }
    const interview = vi.fn(async (request: StudentResumeInterviewRequest) =>
      interviewSuccess(
        request,
        request.message === '预计2027年6月毕业' ? secondResponse : firstResponse
      )
    )
    const { applyAllCandidates } = renderConversation({ interview })

    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '我在示例大学读计算机专业。' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await screen.findByRole('button', { name: '确认并填入全部（1 组）' })
    expect(screen.getAllByText(question)).toHaveLength(1)

    fireEvent.click(
      screen.getByRole('button', { name: '确认并填入全部（1 组）' })
    )
    expect(
      await screen.findByText(
        '已将已确认的内容写入草稿。你可以继续补充其他经历。'
      )
    ).toBeTruthy()
    expect(screen.getAllByText(question)).toHaveLength(1)

    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '预计2027年6月毕业' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(interview).toHaveBeenCalledTimes(2))

    expect(
      interview.mock.calls[1][0].recentHistory.some(
        (message) =>
          message.role === 'assistant' && message.content === question
      )
    ).toBe(true)
    expect(await screen.findByText(secondResponse.reply)).toBeTruthy()
    expect(applyAllCandidates).toHaveBeenCalledOnce()
    expect(screen.getAllByText(question)).toHaveLength(1)
  })

  it('sends a degree quick answer as user text and still requires candidate confirmation', async () => {
    const questionResponse: StudentResumeInterviewResponse = {
      ...RESPONSE,
      reply: '我们先补齐教育背景。',
      candidates: [],
      nextQuestion: {
        collection: 'education',
        field: 'degree',
        question: '你的最高学历是什么？',
        reason: '学历是教育经历的一部分。',
        optional: true,
        canSkip: true,
      },
    }
    const interview = vi.fn(async (request: StudentResumeInterviewRequest) => {
      if (request.message !== '我的学历是本科') {
        return interviewSuccess(request, questionResponse)
      }
      return interviewSuccess(request, {
        ...RESPONSE,
        candidates: [
          {
            proposalId: `${request.requestId}:degree`,
            collection: 'education',
            entryId: 'education-new',
            isNewEntry: true,
            fields: [
              {
                field: 'degree',
                value: 'Bachelor',
                source: {
                  messageId: request.requestId,
                  quote: '我的学历是本科',
                },
              },
            ],
          },
        ],
        nextQuestion: null,
      })
    })
    const { applyAllCandidates } = renderConversation({ interview })
    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '我想完善教育经历。' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(await screen.findByText('你的最高学历是什么？')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '本科' }))
    await screen.findByRole('button', { name: '确认并填入全部（1 组）' })

    expect(interview.mock.calls[1][0].message).toBe('我的学历是本科')
    expect(applyAllCandidates).not.toHaveBeenCalled()
    expect(screen.getByText('本科')).toBeTruthy()
    expect(screen.queryByText('Bachelor')).toBeNull()
    expect(screen.getByText('用户原话：“我的学历是本科”')).toBeTruthy()
  })

  it('offers the manual editor when interview is running in guided mode', async () => {
    const onEdit = vi.fn()
    const guidedResponse: StudentResumeInterviewResponse = {
      ...RESPONSE,
      mode: 'guided',
      reply: '我可以先用基础问题陪你梳理。',
      candidates: [],
    }
    renderConversation({ response: guidedResponse, onEdit })
    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '我做过课程选课系统。' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    expect(
      await screen.findByText(
        '这次使用基础问题引导。你的回答不会自动变成简历字段，可以继续手动填写。'
      )
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '改用手动填写' }))
    expect(onEdit).toHaveBeenCalledOnce()
  })

  it('accepts the batch but keeps the assistant reply and composer visible', async () => {
    const { applyAllCandidates } = renderConversation()
    await send()
    fireEvent.click(
      await screen.findByRole('button', { name: '确认并填入全部（1 组）' })
    )

    expect(applyAllCandidates).toHaveBeenCalledWith(
      RESPONSE.candidates,
      serializeStudentDraftSnapshot(EMPTY_DRAFT),
      expect.objectContaining({
        afterApply: 'save-only',
        signal: expect.any(AbortSignal),
      })
    )
    expect(
      await screen.findByText(
        '已将已确认的内容写入草稿。你可以继续补充其他经历。'
      )
    ).toBeTruthy()
    expect(
      screen.getByRole('textbox', { name: '写下你做过的事情' })
    ).toBeTruthy()
  })

  it('retains history and unsent text while switching to manual editing and back', async () => {
    const view = renderConversation()
    await send()
    const unsent = screen.getByLabelText('写下你做过的事情')
    fireEvent.change(unsent, { target: { value: '我还有另一段项目经历。' } })

    const activeProps = {
      active: false,
      client: view.client,
      draft: EMPTY_DRAFT,
      revision: 4,
      prepareInterview: async () => ({ draft: EMPTY_DRAFT, revision: 4 }),
      applyAllCandidates: view.applyAllCandidates,
    }
    view.rerender(<StudentResumeConversation {...activeProps} />)
    expect(
      view.container
        .querySelector('[aria-label="简历经历对话"]')
        ?.getAttribute('aria-hidden')
    ).toBe('true')
    expect(screen.getByLabelText('写下你做过的事情')).toHaveProperty(
      'value',
      '我还有另一段项目经历。'
    )

    view.rerender(
      <StudentResumeConversation
        {...activeProps}
        active
        client={view.client}
        prepareInterview={async () => ({ draft: EMPTY_DRAFT, revision: 4 })}
      />
    )
    expect(screen.getByText('先把项目名称和你的职责整理成候选。')).toBeTruthy()
    expect(screen.getByLabelText('写下你做过的事情')).toHaveProperty(
      'value',
      '我还有另一段项目经历。'
    )
  })

  it('discards a response when the saved draft changed while the model was thinking', async () => {
    let resolveInterview:
      | ((result: ApiResult<StudentResumeInterviewResponse>) => void)
      | undefined
    const { interviewStudentResume, rerenderWithDraft } = renderConversation({
      interview: () =>
        new Promise((resolve) => {
          resolveInterview = resolve
        }),
    })
    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '我做过课程选课系统。' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(interviewStudentResume).toHaveBeenCalledOnce())
    rerenderWithDraft(
      { ...EMPTY_DRAFT, basics: { ...EMPTY_DRAFT.basics, name: '林同学' } },
      5
    )

    await act(async () => {
      resolveInterview?.({
        kind: 'ok',
        data: { ...RESPONSE, requestId: 'request-0001', draftRevision: 4 },
      })
    })

    expect(
      screen.queryByRole('button', { name: '确认并填入全部（1 组）' })
    ).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain(
      '等待期间简历内容发生变化'
    )
  })

  it('prevents duplicate requests from rapid form submissions', async () => {
    const prepareInterview = vi.fn(
      () => new Promise<StudentInterviewSnapshot>(() => undefined)
    )
    const view = renderConversation({ prepareInterview })
    const input = screen.getByLabelText('写下你做过的事情')
    fireEvent.change(input, { target: { value: '我做过课程选课系统。' } })

    await act(async () => {
      fireEvent.submit(input.closest('form') as HTMLFormElement)
      fireEvent.submit(input.closest('form') as HTMLFormElement)
    })

    expect(prepareInterview).toHaveBeenCalledOnce()
    view.unmount()
  })

  it('keeps the submitted message when saving the draft fails before the request', async () => {
    const { interviewStudentResume } = renderConversation({
      prepareInterview: vi
        .fn()
        .mockRejectedValue(new Error('草稿保存失败，请重试。')),
    })
    const input = screen.getByLabelText('写下你做过的事情')
    fireEvent.change(input, { target: { value: '我做过课程选课系统。' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    expect((await screen.findByRole('alert')).textContent).toContain(
      '草稿保存失败，请重试。'
    )
    expect(interviewStudentResume).not.toHaveBeenCalled()
    expect(input).toHaveProperty('value', '我做过课程选课系统。')
  })

  it('keeps an interview running while the panel is hidden', async () => {
    let resolveInterview:
      | ((result: ApiResult<StudentResumeInterviewResponse>) => void)
      | undefined
    let observedSignal: AbortSignal | undefined
    let request: StudentResumeInterviewRequest | undefined
    const view = renderConversation({
      interview: (currentRequest, signal) => {
        request = currentRequest
        observedSignal = signal
        return new Promise((resolve) => {
          resolveInterview = resolve
        })
      },
    })
    const input = screen.getByLabelText('写下你做过的事情')
    fireEvent.change(input, { target: { value: '我做过课程选课系统。' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(request).toBeDefined())

    const props = {
      client: view.client,
      draft: EMPTY_DRAFT,
      revision: 4,
      prepareInterview: view.prepareInterview,
      applyAllCandidates: view.applyAllCandidates,
    }
    view.rerender(<StudentResumeConversation {...props} active={false} />)
    expect(observedSignal?.aborted).toBe(false)
    expect(view.container.querySelector('textarea')).toHaveProperty(
      'disabled',
      true
    )

    await act(async () => {
      resolveInterview?.({
        kind: 'ok',
        data: {
          ...RESPONSE,
          requestId: request?.requestId ?? '',
          draftRevision: request?.draftRevision ?? 0,
        },
      })
    })
    view.rerender(<StudentResumeConversation {...props} active />)

    expect(
      await screen.findByText('先把项目名称和你的职责整理成候选。')
    ).toBeTruthy()
    expect(screen.getByLabelText('写下你做过的事情')).toHaveProperty(
      'value',
      ''
    )
  })

  it('keeps a failed message in the composer so the user can retry without retyping', async () => {
    const { interviewStudentResume } = renderConversation({
      interview: vi
        .fn()
        .mockResolvedValueOnce({
          kind: 'error',
          error: {
            code: 'student_resume_interview_failed',
            message: 'AI 暂时不可用，请重试。',
          },
        })
        .mockImplementationOnce(
          async (request: StudentResumeInterviewRequest) => ({
            kind: 'ok' as const,
            data: {
              ...RESPONSE,
              requestId: request.requestId,
              draftRevision: request.draftRevision,
            },
          })
        ),
    })
    const input = screen.getByLabelText('写下你做过的事情')
    fireEvent.change(input, { target: { value: '我做过课程选课系统。' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await screen.findByRole('alert')
    expect(interviewStudentResume).toHaveBeenCalledOnce()
    expect(input).toHaveProperty('value', '我做过课程选课系统。')
    expect(interviewStudentResume.mock.calls[0][0].recentHistory).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(
      await screen.findByText('先把项目名称和你的职责整理成候选。')
    ).toBeTruthy()
    expect(interviewStudentResume).toHaveBeenCalledTimes(2)
    expect(interviewStudentResume.mock.calls[1][0].recentHistory).toEqual([])
    expect(input).toHaveProperty('value', '')
  })

  it('keeps a quick-start message available to retry after a failed request', async () => {
    const { interviewStudentResume } = renderConversation({
      interview: vi.fn().mockResolvedValue({
        kind: 'error',
        error: { code: 'network_error', message: '连接中断，请重试。' },
      }),
    })
    fireEvent.click(screen.getByRole('button', { name: '课程项目' }))

    await screen.findByRole('alert')
    const input = screen.getByLabelText('写下你做过的事情')
    expect(input).toHaveProperty('value', '我做过一个课程项目。')
    expect(interviewStudentResume).toHaveBeenCalledOnce()
  })

  it('does not send Enter while the user is composing Chinese text', async () => {
    const { interviewStudentResume } = renderConversation()
    const input = screen.getByLabelText('写下你做过的事情')
    fireEvent.change(input, { target: { value: '我做过课程选课系统。' } })
    fireEvent.compositionStart(input)
    fireEvent.keyDown(input, {
      key: 'Enter',
      keyCode: 13,
      isComposing: true,
    })

    expect(interviewStudentResume).not.toHaveBeenCalled()
    expect(input).toHaveProperty('value', '我做过课程选课系统。')

    fireEvent.compositionEnd(input)
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 })
    expect(interviewStudentResume).not.toHaveBeenCalled()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60))
    })
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 })
    await screen.findByText('先把项目名称和你的职责整理成候选。')
    expect(interviewStudentResume).toHaveBeenCalledOnce()
  })

  it('aborts an in-flight interview when the user stops it', async () => {
    let observedSignal: AbortSignal | undefined
    const { interviewStudentResume } = renderConversation({
      interview: (_request, signal) =>
        new Promise((resolve) => {
          if (!signal) throw new Error('AbortSignal is unavailable')
          observedSignal = signal
          signal.addEventListener(
            'abort',
            () =>
              resolve({
                kind: 'error',
                error: { code: 'cancelled', message: 'Cancelled' },
              }),
            { once: true }
          )
        }),
    })
    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '我做过课程选课系统。' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await screen.findByText('正在整理你提供的信息…')
    await waitFor(() => expect(observedSignal).toBeDefined())
    expect(interviewStudentResume).toHaveBeenCalledTimes(1)
    const stop = await screen.findByRole('button', { name: '停止当前采访' })
    fireEvent.click(stop)

    expect(observedSignal?.aborted).toBe(true)
    expect(
      screen.queryByRole('button', { name: '确认并填入全部（1 组）' })
    ).toBeNull()
    expect(
      screen.getByText(
        '本轮已停止。已确认的事实会保留，生成结果可稍后查询，不会自动重试。'
      )
    ).toBeTruthy()
    expect(interviewStudentResume).toHaveBeenCalledOnce()
  })

  it('aborts the active interview when the conversation unmounts', async () => {
    let observedSignal: AbortSignal | undefined
    const view = renderConversation({
      interview: (_request, signal) =>
        new Promise((resolve) => {
          observedSignal = signal
          signal?.addEventListener(
            'abort',
            () =>
              resolve({
                kind: 'error',
                error: { code: 'cancelled', message: '已停止' },
              }),
            { once: true }
          )
        }),
    })
    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '我做过课程选课系统。' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(observedSignal).toBeDefined())

    view.unmount()

    expect(observedSignal?.aborted).toBe(true)
  })
})
