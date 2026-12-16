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
  render as renderBase,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SidebarProvider } from '@/components/ui/sidebar'
import type { AgentApiClient } from '@/lib/api/client'
import type {
  StudentPdfInspection,
  StudentResumeDocument,
  StudentResumeDraft,
  StudentResumeInterviewCandidate,
  StudentResumeInterviewResponse,
  StudentResumePdf,
  StudentResumeSaveRequest,
  StudentResumeTaskView,
} from '@/lib/api/types'
import { clearStudentConversationSession } from '@/lib/student-conversation-session'
import { StudentResumeWorkspace } from './workspace'

function render(ui: ReactElement) {
  return renderBase(<SidebarProvider>{ui}</SidebarProvider>)
}

const SHA256 = 'a'.repeat(64)

function inspectedPdf(revision: number, blocking = false): StudentResumePdf {
  const pdf = makePdf(revision)
  const inspection: StudentPdfInspection = {
    schemaVersion: 1,
    inspectionVersion: 'pdf-text-v1',
    revision,
    template: pdf.template,
    pdfSha256: pdf.sha256,
    coverage: 'complete',
    actualPages: 1,
    checks: [
      { id: 'page_count', status: 'passed', code: 'pages_measured' },
      { id: 'extractable_text', status: 'passed', code: 'text_extracted' },
      { id: 'short_last_page', status: 'passed', code: 'single_page' },
      blocking
        ? {
            id: 'key_text',
            status: 'blocking',
            code: 'key_text_missing',
            fields: ['basics.name'],
            count: 1,
          }
        : {
            id: 'key_text',
            status: 'passed',
            code: 'key_text_retained',
            count: 1,
          },
      { id: 'glyphs', status: 'not_checked', code: 'glyph_review_required' },
      {
        id: 'provenance',
        status: 'not_checked',
        code: 'provenance_review_required',
      },
    ],
  }
  return { ...pdf, integrity: 'verified', inspection }
}

function makeEmptyDraftForTest(): StudentResumeDraft {
  return {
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
}

function makeInterviewResponse(
  draftRevision: number,
  requestId: string,
  overrides: Partial<StudentResumeInterviewResponse> = {}
): StudentResumeInterviewResponse {
  return {
    mode: 'model',
    draftRevision,
    requestId,
    reply: '我先根据你提供的内容整理一个可确认的条目。',
    candidates: [
      {
        proposalId: 'proposal-project-1',
        collection: 'projects',
        entryId: 'project-candidate-1',
        isNewEntry: true,
        fields: [
          {
            field: 'name',
            value: '课程选课系统',
            source: { messageId: 'turn-user-1', quote: '我做过课程选课系统' },
          },
          {
            field: 'summary',
            value: '负责前端页面',
            source: { messageId: 'turn-user-1', quote: '我主要负责前端页面' },
          },
        ],
      },
    ],
    nextQuestion: {
      collection: 'projects',
      field: 'summary',
      question: '你具体负责了哪些页面或交互？',
      reason: '进一步明确你的个人贡献。',
      optional: true,
      canSkip: true,
    },
    status: 'continue',
    warnings: [],
    ...overrides,
  }
}

function candidate(
  input: Pick<
    StudentResumeInterviewCandidate,
    'proposalId' | 'collection' | 'entryId' | 'isNewEntry'
  > &
    Pick<StudentResumeInterviewCandidate, 'fields'>
): StudentResumeInterviewCandidate {
  return input
}

function makePdf(
  revision = 1,
  template: StudentResumePdf['template'] = 'campus-clean'
): StudentResumePdf {
  return {
    blob: new Blob(['%PDF-1.7 student test'], { type: 'application/pdf' }),
    revision,
    template,
    sha256: SHA256,
    filename: 'student-resume.pdf',
  }
}

function confirmationDocument(
  payload: StudentResumeSaveRequest
): StudentResumeDocument {
  if (!payload.followUp) throw new Error('Expected durable confirmation')
  return {
    id: 'resume-1',
    revision: payload.expectedRevision + 1,
    draft: payload.draft,
    createdAt: '2026-11-14T00:00:00Z',
    updatedAt: '2026-11-14T00:00:00Z',
    metadata: { stage: 'facts_confirmed' },
    continuation: {
      id: 'continuation-reconciled',
      requestId: 'compose-reconciled',
      confirmationId: payload.followUp.confirmationId,
      sourceRequestId: payload.followUp.sourceRequestId,
      documentId: 'resume-1',
      draftRevision: payload.expectedRevision + 1,
      draftFingerprint: SHA256,
      status: 'ready',
    },
  }
}

function projectBackgroundReview() {
  const saved = makeEmptyDraftForTest()
  saved.basics.name = '合成同学'
  saved.projects.push({
    id: 'existing-project',
    name: '课程选课系统',
    description: '负责课程页面实现与接口联调',
    summary: '负责前端页面',
    url: '',
    startDate: '',
    endDate: '',
    keywords: '',
  })
  const source = {
    messageId: 'draft:projects:existing-project',
    quote: saved.projects[0].description,
  }
  const proposal = candidate({
    proposalId: 'professional-clear',
    collection: 'projects',
    entryId: 'existing-project',
    isNewEntry: false,
    fields: [
      { operation: 'clear', field: 'description', value: '', source },
      { field: 'summary', value: source.quote, source },
    ],
  })
  return { saved, proposal }
}

function setup(
  options: {
    saved?: StudentResumeDraft | null
    metadata?: StudentResumeDocument['metadata']
    durable?: boolean
    load?: () => Promise<unknown>
    save?: (payload: StudentResumeSaveRequest) => Promise<unknown>
    remove?: () => Promise<unknown>
    interview?: (
      request: Parameters<AgentApiClient['interviewStudentResume']>[0]
    ) => Promise<unknown>
    render?: (revision: number) => Promise<unknown>
  } = {}
) {
  let savedTemplate: StudentResumeDraft['template'] =
    options.saved?.template ?? 'campus-clean'
  let task: StudentResumeTaskView | null = null
  const client = {
    getCurrentStudentResume: vi.fn(async () =>
      options.load
        ? options.load()
        : {
            kind: 'ok' as const,
            data: options.saved
              ? {
                  id: 'resume-1',
                  revision: 4,
                  createdAt: '2026-10-28T00:00:00.000Z',
                  updatedAt: '2026-10-28T00:00:00.000Z',
                  draft: options.saved,
                  ...(options.metadata ? { metadata: options.metadata } : {}),
                }
              : null,
          }
    ),
    saveCurrentStudentResume: vi.fn(
      async (payload: StudentResumeSaveRequest) => {
        const { draft, expectedRevision, followUp } = payload
        savedTemplate = draft.template
        if (options.save) {
          return options.save(payload)
        }
        return {
          kind: 'ok' as const,
          data: {
            id: 'resume-1',
            revision: expectedRevision + 1,
            createdAt: '2026-10-28T00:00:00.000Z',
            updatedAt: '2026-10-28T00:01:00.000Z',
            draft,
            ...(options.durable
              ? {
                  metadata: {
                    stage:
                      followUp?.kind === 'accept_professional'
                        ? 'professional'
                        : 'facts_confirmed',
                  },
                  ...(followUp?.kind === 'compose'
                    ? {
                        continuation: {
                          id: 'compose-continuation',
                          requestId: 'compose-request-0001',
                          confirmationId: followUp.confirmationId,
                          sourceRequestId: followUp.sourceRequestId,
                          documentId: 'resume-1',
                          draftRevision: expectedRevision + 1,
                          draftFingerprint: SHA256,
                          status: 'ready',
                        },
                      }
                    : {}),
                }
              : {}),
          },
        }
      }
    ),
    deleteCurrentStudentResume: vi.fn(async () => {
      if (options.remove) return options.remove()
      return { kind: 'ok' as const, data: null }
    }),
    renderCurrentStudentResumePdf: vi.fn(
      async ({ expectedRevision }: { expectedRevision: number }) => {
        if (options.render) return options.render(expectedRevision)
        return {
          kind: 'ok' as const,
          data: makePdf(expectedRevision, savedTemplate),
        }
      }
    ),
    interviewStudentResume: vi.fn(
      async (
        request: Parameters<AgentApiClient['interviewStudentResume']>[0]
      ) => {
        const result = options.interview
          ? await options.interview(request)
          : {
              kind: 'ok' as const,
              data: makeInterviewResponse(
                request.draftRevision,
                request.requestId,
                options.durable
                  ? {
                      candidateOperation:
                        request.intent === 'compose'
                          ? 'compose_resume'
                          : 'collect_facts',
                      ...(request.intent === 'compose'
                        ? {
                            candidates: [
                              {
                                proposalId: 'professional-proposal',
                                collection: 'projects',
                                entryId: 'project-candidate-1',
                                isNewEntry: false,
                                fields: [
                                  {
                                    field: 'summary',
                                    value:
                                      '负责课程选课系统前端页面实现，并完成页面交互与接口联调。',
                                    source: {
                                      messageId: 'turn-user-1',
                                      quote: '我主要负责前端页面',
                                    },
                                  },
                                ],
                              },
                            ],
                          }
                        : {}),
                    }
                  : {}
              ),
            }
        if (options.durable && (result as { kind: string }).kind === 'ok') {
          task = {
            taskId: 'task-auto',
            revision: (task?.revision ?? 0) + 1,
            draftRevision: request.draftRevision,
            draftFingerprint: SHA256,
            goal: '专业简历',
            history: [],
            response: (result as { data: StudentResumeInterviewResponse }).data,
            status: 'needs_review',
            materials: [],
            stale: false,
            createdAt: '2026-11-14T00:00:00Z',
            updatedAt: '2026-11-14T00:00:00Z',
          }
        }
        return result
      }
    ),
    ...(options.durable
      ? {
          getStudentResumeTask: vi.fn(async () => ({ kind: 'ok', data: task })),
        }
      : {}),
  } as unknown as AgentApiClient

  const unsavedChanges = vi.fn()
  const rendered = render(
    <StudentResumeWorkspace
      client={client}
      scopeKey="local"
      onUnsavedChange={unsavedChanges}
    />
  )
  return {
    client,
    unsavedChanges,
    unmount: rendered.unmount,
    rerenderScope(
      scopeKey: string,
      nextClient: Parameters<typeof StudentResumeWorkspace>[0]['client']
    ) {
      rendered.rerender(
        <SidebarProvider>
          <StudentResumeWorkspace
            client={nextClient}
            scopeKey={scopeKey}
            onUnsavedChange={unsavedChanges}
          />
        </SidebarProvider>
      )
    },
  }
}

function clickAgentStart(): void {
  const button = screen.queryByRole('button', { name: '对话' })
  if (button) fireEvent.click(button)
}

async function openManual(): Promise<void> {
  if (!screen.queryByRole('button', { name: '手动编辑' })) {
    fireEvent.click(screen.getByRole('button', { name: '简历预览' }))
  }
  fireEvent.click(await screen.findByRole('button', { name: '手动编辑' }))
}

async function waitUntilLoaded(): Promise<void> {
  await screen.findByRole('textbox', { name: '写下你做过的事情' })
  await openManual()
  await screen.findByRole('heading', { name: '基本信息' })
}

async function fillMinimumResume(): Promise<void> {
  fireEvent.change(screen.getByLabelText('姓名'), {
    target: { value: '林同学' },
  })
  const addEducation = screen.getAllByRole('button', { name: '添加' })[0]
  if (!addEducation) throw new Error('Education add button is unavailable')
  fireEvent.click(addEducation)
  fireEvent.change(screen.getByLabelText('学校'), {
    target: { value: '示例大学' },
  })
  fireEvent.change(screen.getByLabelText('学历'), {
    target: { value: 'Bachelor' },
  })
  fireEvent.change(screen.getByLabelText('专业'), {
    target: { value: '软件工程' },
  })
  fireEvent.change(screen.getByLabelText('开始时间'), {
    target: { value: '2022-09' },
  })
  await waitFor(() =>
    expect(screen.getAllByText('已保存').length).toBeGreaterThan(0)
  )
}

describe('StudentResumeWorkspace', () => {
  it('saves explicit professional background clear and responsibilities together, then restores both with undo', async () => {
    const { saved, proposal } = projectBackgroundReview()
    const { client } = setup({
      saved,
      durable: true,
      metadata: { stage: 'facts_confirmed' },
      interview: async (request) => ({
        kind: 'ok',
        data: makeInterviewResponse(request.draftRevision, request.requestId, {
          candidateOperation: 'compose_resume',
          candidates: [proposal],
          nextQuestion: null,
        }),
      }),
    })
    await waitUntilLoaded()
    clickAgentStart()
    fireEvent.click(screen.getByRole('button', { name: '课程项目' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '确认并填入全部（1 组）' })
    )
    await waitFor(() =>
      expect(client.saveCurrentStudentResume).toHaveBeenCalledOnce()
    )
    const payload = vi.mocked(client.saveCurrentStudentResume).mock.calls[0][0]
    expect(payload.followUp).toMatchObject({
      kind: 'accept_professional',
      expectedDocumentId: 'resume-1',
      expectedTaskId: 'task-auto',
    })
    expect(payload.draft.projects[0]).toMatchObject({
      description: '',
      summary: saved.projects[0].description,
    })
    await waitFor(() =>
      expect(client.renderCurrentStudentResumePdf).toHaveBeenCalledWith({
        expectedRevision: 5,
      })
    )
    fireEvent.click(screen.getByRole('button', { name: '撤销本次填入' }))
    await waitFor(() =>
      expect(client.saveCurrentStudentResume).toHaveBeenCalledTimes(2)
    )
    expect(
      vi.mocked(client.saveCurrentStudentResume).mock.calls[1][0]
    ).toMatchObject({
      expectedRevision: 5,
      draft: { projects: saved.projects },
    })
    expect(saved.projects[0].description).not.toBe('')
  })

  it.each([
    'collection',
    'new-entry',
    'set-empty',
    'clear-only',
    'clear-field',
    'unknown-operation',
  ] as const)(
    'rejects the entire candidate batch when clear has invalid %s',
    async (kind) => {
      const { saved, proposal } = projectBackgroundReview()
      if (kind === 'collection') {
        saved.internships.push({
          id: 'existing-internship',
          name: '合成实习',
          position: '前端实习生',
          summary: '负责前端页面',
          startDate: '',
          endDate: '',
          url: '',
          keywords: '',
        })
        proposal.collection = 'internships'
        proposal.entryId = 'existing-internship'
      }
      if (kind === 'new-entry') {
        proposal.entryId = 'new-project'
        proposal.isNewEntry = true
      }
      if (kind === 'set-empty')
        proposal.fields[0] = {
          field: 'description',
          value: '',
          source: proposal.fields[0].source,
        }
      if (kind === 'clear-only') proposal.fields.pop()
      if (kind === 'clear-field' || kind === 'unknown-operation') {
        proposal.fields[0] = {
          ...proposal.fields[0],
          ...(kind === 'clear-field'
            ? { field: 'name' }
            : { operation: 'delete' }),
        } as unknown as StudentResumeInterviewCandidate['fields'][number]
      }
      const { client } = setup({
        saved,
        durable: true,
        metadata: { stage: 'facts_confirmed' },
        interview: async (request) => ({
          kind: 'ok',
          data: makeInterviewResponse(
            request.draftRevision,
            request.requestId,
            {
              candidateOperation: 'compose_resume',
              candidates: [
                candidate({
                  proposalId: 'valid-first',
                  collection: 'basics',
                  entryId: 'basics',
                  isNewEntry: false,
                  fields: [
                    {
                      field: 'summary',
                      value: '已确认的前端项目经历',
                      source: proposal.fields[0].source,
                    },
                  ],
                }),
                proposal,
              ],
              nextQuestion: null,
            }
          ),
        }),
      })
      await waitUntilLoaded()
      clickAgentStart()
      fireEvent.click(screen.getByRole('button', { name: '课程项目' }))
      fireEvent.click(
        await screen.findByRole('button', { name: '确认并填入全部（2 组）' })
      )
      await screen.findByText(/部分建议无法安全匹配当前简历/)
      expect(client.saveCurrentStudentResume).not.toHaveBeenCalled()
      await openManual()
      expect(screen.getByLabelText('个人简介（选填）')).toHaveProperty(
        'value',
        ''
      )
      expect(screen.getByLabelText('你负责什么，做出了什么')).toHaveProperty(
        'value',
        saved.projects[0].summary
      )
    }
  )

  it.each(['error', 'unconfirmed-receipt'] as const)(
    'keeps the original review and exact confirmation after clear save %s without ordinary autosave',
    async (failure) => {
      const { saved, proposal } = projectBackgroundReview()
      const { client } = setup({
        saved,
        durable: true,
        metadata: { stage: 'facts_confirmed' },
        save: async (payload) =>
          failure === 'error'
            ? {
                kind: 'error',
                error: { code: 'save_failed', message: '合成保存失败' },
              }
            : { kind: 'ok', data: confirmationDocument(payload) },
        interview: async (request) => ({
          kind: 'ok',
          data: makeInterviewResponse(
            request.draftRevision,
            request.requestId,
            {
              candidateOperation: 'compose_resume',
              candidates: [proposal],
              nextQuestion: null,
            }
          ),
        }),
      })
      await waitUntilLoaded()
      clickAgentStart()
      fireEvent.click(screen.getByRole('button', { name: '课程项目' }))
      const confirm = await screen.findByRole('button', {
        name: '确认并填入全部（1 组）',
      })
      const review = screen.getByRole('article', { name: '待确认的项目经历' })
      fireEvent.click(within(review).getByText('课程选课系统'))
      fireEvent.click(confirm)
      await waitFor(() =>
        expect(
          screen.getAllByText(
            failure === 'error' ? '合成保存失败' : /保存结果与本次确认不一致/
          ).length
        ).toBeGreaterThan(0)
      )
      await act(async () => new Promise((resolve) => setTimeout(resolve, 650)))
      expect(client.saveCurrentStudentResume).toHaveBeenCalledOnce()
      expect(client.renderCurrentStudentResumePdf).not.toHaveBeenCalled()
      const pendingReview = screen.getByRole('article', {
        name: '待确认的项目经历',
      })
      const originals = within(pendingReview).getAllByRole('region', {
        name: '原有内容',
      })
      expect(originals[0].textContent).toContain(saved.projects[0].description)
      expect(originals[1].textContent).toContain(saved.projects[0].summary)
      expect(
        within(pendingReview).queryByText(/职责保持不变，供核对/)
      ).toBeNull()
      const payload = vi.mocked(client.saveCurrentStudentResume).mock
        .calls[0][0]
      expect(payload.followUp?.kind).toBe('accept_professional')
      fireEvent.click(confirm)
      await waitFor(() =>
        expect(client.saveCurrentStudentResume).toHaveBeenCalledTimes(2)
      )
      expect(
        vi.mocked(client.saveCurrentStudentResume).mock.calls[1][0]
      ).toEqual(payload)
      expect(client.interviewStudentResume).toHaveBeenCalledOnce()
    }
  )

  it('durably confirms short facts before one compose and renders only after explicit professional acceptance', async () => {
    const saved = makeEmptyDraftForTest()
    saved.basics.name = '合成同学'
    const { client } = setup({
      saved,
      durable: true,
      metadata: { stage: 'facts_confirmed' },
    })
    await screen.findByLabelText('写下你做过的事情')
    await waitFor(() =>
      expect(screen.queryByText('正在恢复简历任务…')).toBeNull()
    )
    fireEvent.click(screen.getByRole('button', { name: '课程项目' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '确认经历并生成专业初稿' })
    )
    await waitFor(() =>
      expect(client.interviewStudentResume).toHaveBeenCalledTimes(2)
    )
    expect(client.saveCurrentStudentResume).toHaveBeenCalledOnce()
    expect(
      vi.mocked(client.saveCurrentStudentResume).mock.calls[0]?.[0]
    ).toMatchObject({
      expectedRevision: 4,
      draft: { projects: [{ summary: '负责前端页面' }] },
      followUp: {
        kind: 'compose',
        expectedDocumentId: 'resume-1',
        expectedTaskId: 'task-auto',
      },
    })
    expect(
      vi.mocked(client.interviewStudentResume).mock.calls[1]?.[0]
    ).toMatchObject({
      requestId: 'compose-request-0001',
      continuationId: 'compose-continuation',
      draftRevision: 5,
      intent: 'compose',
    })
    expect(client.renderCurrentStudentResumePdf).not.toHaveBeenCalled()
    fireEvent.click(
      await screen.findByRole('button', { name: '确认并填入全部（1 组）' })
    )
    await waitFor(() =>
      expect(client.renderCurrentStudentResumePdf).toHaveBeenCalledWith({
        expectedRevision: 6,
      })
    )
    expect(client.interviewStudentResume).toHaveBeenCalledTimes(2)
    expect(
      vi.mocked(client.saveCurrentStudentResume).mock.calls[1]?.[0].followUp
        ?.kind
    ).toBe('accept_professional')
  })

  it.each(['failure', 'edit', 'cancel'] as const)(
    'does not compose after a pending fact save ends in %s',
    async (outcome) => {
      let resolveSave: ((result: unknown) => void) | undefined
      const pending = new Promise<unknown>((resolve) => {
        resolveSave = resolve
      })
      const saved = makeEmptyDraftForTest()
      saved.basics.name = '合成同学'
      const { client } = setup({
        saved,
        durable: true,
        metadata: { stage: 'facts_confirmed' },
        save: () => pending,
      })
      await screen.findByLabelText('写下你做过的事情')
      await waitFor(() =>
        expect(screen.queryByText('正在恢复简历任务…')).toBeNull()
      )
      fireEvent.click(screen.getByRole('button', { name: '课程项目' }))
      const button = await screen.findByRole('button', {
        name: '确认经历并生成专业初稿',
      })
      fireEvent.click(button)
      fireEvent.click(button)
      await waitFor(() =>
        expect(client.saveCurrentStudentResume).toHaveBeenCalledOnce()
      )
      expect(client.interviewStudentResume).toHaveBeenCalledOnce()
      const payload = vi.mocked(client.saveCurrentStudentResume).mock
        .calls[0]?.[0]
      if (!payload?.followUp) throw new Error('Missing confirmation')
      if (outcome === 'edit') {
        await openManual()
        fireEvent.change(screen.getByLabelText('姓名'), {
          target: { value: '保存期间手改' },
        })
      }
      if (outcome === 'cancel')
        fireEvent.click(screen.getByRole('button', { name: '停止当前采访' }))
      await act(async () =>
        resolveSave?.(
          outcome === 'failure'
            ? {
                kind: 'error',
                error: {
                  code: 'student_resume_revision_conflict',
                  message: 'conflict',
                },
              }
            : {
                kind: 'ok',
                data: {
                  id: 'resume-1',
                  revision: 5,
                  draft: payload.draft,
                  createdAt: '2026-11-14T00:00:00Z',
                  updatedAt: '2026-11-14T00:00:00Z',
                  metadata: { stage: 'facts_confirmed' },
                  continuation: {
                    id: 'c-pending',
                    requestId: 'r-pending',
                    confirmationId: payload.followUp?.confirmationId,
                    sourceRequestId: payload.followUp?.sourceRequestId,
                    documentId: 'resume-1',
                    draftRevision: 5,
                    draftFingerprint: SHA256,
                    status: 'ready',
                  },
                },
              }
        )
      )
      expect(client.interviewStudentResume).toHaveBeenCalledOnce()
      expect(client.renderCurrentStudentResumePdf).not.toHaveBeenCalled()
      if (outcome === 'edit')
        expect(screen.getByLabelText('姓名')).toHaveProperty(
          'value',
          '保存期间手改'
        )
    }
  )

  it('keeps saved facts out of automatic PDF preview on reload and template changes', async () => {
    const saved = makeEmptyDraftForTest()
    saved.basics.name = '合成同学'
    const { client } = setup({ saved, metadata: { stage: 'facts_confirmed' } })
    await screen.findByLabelText('写下你做过的事情')
    expect(client.renderCurrentStudentResumePdf).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '更换模板' }))
    fireEvent.click(screen.getByRole('button', { name: '经典学术' }))
    await waitFor(() =>
      expect(client.saveCurrentStudentResume).toHaveBeenCalledOnce()
    )
    expect(client.renderCurrentStudentResumePdf).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '生成 PDF' }))
    await waitFor(() =>
      expect(client.renderCurrentStudentResumePdf).toHaveBeenCalledWith({
        expectedRevision: 5,
      })
    )
  })

  it('retries the same failed confirmation without an intervening plain autosave', async () => {
    const saved = makeEmptyDraftForTest()
    saved.basics.name = '合成同学'
    let attempts = 0
    const { client } = setup({
      saved,
      durable: true,
      metadata: { stage: 'facts_confirmed' },
      save: async (payload) => {
        attempts += 1
        if (attempts === 1)
          return {
            kind: 'error',
            error: { code: 'network_error', message: '确认响应暂时中断' },
          }
        return { kind: 'ok', data: confirmationDocument(payload) }
      },
    })
    await screen.findByLabelText('写下你做过的事情')
    await waitFor(() =>
      expect(screen.queryByText('正在恢复简历任务…')).toBeNull()
    )
    fireEvent.click(screen.getByRole('button', { name: '课程项目' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '确认经历并生成专业初稿' })
    )
    await screen.findByText('确认响应暂时中断')
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 650))
    })
    expect(client.saveCurrentStudentResume).toHaveBeenCalledOnce()
    expect(client.interviewStudentResume).toHaveBeenCalledOnce()
    fireEvent.click(
      screen.getByRole('button', { name: '确认经历并生成专业初稿' })
    )
    await waitFor(() =>
      expect(client.interviewStudentResume).toHaveBeenCalledTimes(2)
    )
    expect(client.saveCurrentStudentResume).toHaveBeenCalledTimes(2)
    expect(
      vi.mocked(client.saveCurrentStudentResume).mock.calls[1]?.[0]
    ).toEqual(vi.mocked(client.saveCurrentStudentResume).mock.calls[0]?.[0])
  })

  it('reconciles a committed confirmation after a lost save response without another PUT', async () => {
    const saved = makeEmptyDraftForTest()
    saved.basics.name = '合成同学'
    let canonical: StudentResumeDocument = {
      id: 'resume-1',
      revision: 4,
      draft: saved,
      createdAt: '2026-11-14T00:00:00Z',
      updatedAt: '2026-11-14T00:00:00Z',
      metadata: { stage: 'facts_confirmed' },
    }
    const { client } = setup({
      durable: true,
      load: async () => ({ kind: 'ok', data: canonical }),
      save: async (payload) => {
        canonical = confirmationDocument(payload)
        return {
          kind: 'error',
          error: { code: 'network_error', message: 'response lost' },
        }
      },
    })
    await screen.findByLabelText('写下你做过的事情')
    await waitFor(() =>
      expect(screen.queryByText('正在恢复简历任务…')).toBeNull()
    )
    fireEvent.click(screen.getByRole('button', { name: '课程项目' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '确认经历并生成专业初稿' })
    )
    await waitFor(() =>
      expect(client.interviewStudentResume).toHaveBeenCalledTimes(2)
    )
    expect(client.saveCurrentStudentResume).toHaveBeenCalledOnce()
    expect(client.getCurrentStudentResume).toHaveBeenCalledTimes(2)
    expect(
      vi.mocked(client.interviewStudentResume).mock.calls[1]?.[0]
    ).toMatchObject({ requestId: 'compose-reconciled', draftRevision: 5 })
  })

  it('accepts the server schema key order in a saved receipt without changing array order or field values', async () => {
    const saved = makeEmptyDraftForTest()
    saved.basics.name = '合成同学'
    const { client } = setup({
      saved,
      durable: true,
      metadata: { stage: 'facts_confirmed' },
      save: async (payload) => {
        const canonical = confirmationDocument(payload)
        // The real server's StudentProjectDraftSchema emits id before fields;
        // the local new-entry defaults are spread before id.
        canonical.draft = {
          ...canonical.draft,
          projects: canonical.draft.projects.map(({ id, ...fields }) => ({
            id,
            ...fields,
          })),
        }
        expect(JSON.stringify(canonical.draft)).not.toBe(
          JSON.stringify(payload.draft)
        )
        return { kind: 'ok', data: canonical }
      },
    })
    await screen.findByLabelText('写下你做过的事情')
    await waitFor(() =>
      expect(screen.queryByText('正在恢复简历任务…')).toBeNull()
    )
    fireEvent.click(screen.getByRole('button', { name: '课程项目' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '确认经历并生成专业初稿' })
    )
    await waitFor(() =>
      expect(client.interviewStudentResume).toHaveBeenCalledTimes(2)
    )
    expect(
      vi.mocked(client.interviewStudentResume).mock.calls[1]?.[0].currentDraft
        .projects[0]?.summary
    ).toBe('负责前端页面')
    expect(client.renderCurrentStudentResumePdf).not.toHaveBeenCalled()
  })

  it('discards a confirmation receipt after the account scope changes', async () => {
    let resolveSave: ((value: unknown) => void) | undefined
    const pending = new Promise<unknown>((resolve) => {
      resolveSave = resolve
    })
    const saved = makeEmptyDraftForTest()
    saved.basics.name = '旧范围同学'
    const view = setup({
      saved,
      durable: true,
      metadata: { stage: 'facts_confirmed' },
      save: () => pending,
    })
    await screen.findByLabelText('写下你做过的事情')
    await waitFor(() =>
      expect(screen.queryByText('正在恢复简历任务…')).toBeNull()
    )
    fireEvent.click(screen.getByRole('button', { name: '课程项目' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '确认经历并生成专业初稿' })
    )
    await waitFor(() =>
      expect(view.client.saveCurrentStudentResume).toHaveBeenCalledOnce()
    )
    const payload = vi.mocked(view.client.saveCurrentStudentResume).mock
      .calls[0]?.[0]
    if (!payload) throw new Error('Missing save')
    const nextDraft = {
      ...saved,
      basics: { ...saved.basics, name: '新范围同学' },
    }
    const nextClient: Parameters<typeof StudentResumeWorkspace>[0]['client'] = {
      saveCurrentStudentResume: view.client.saveCurrentStudentResume,
      deleteCurrentStudentResume: view.client.deleteCurrentStudentResume,
      renderCurrentStudentResumePdf: view.client.renderCurrentStudentResumePdf,
      importStudentResumeMaterials: view.client.importStudentResumeMaterials,
      getCurrentStudentResume: vi.fn(async () => ({
        kind: 'ok' as const,
        data: {
          id: 'resume-other',
          revision: 4,
          draft: nextDraft,
          createdAt: '2026-11-14T00:00:00Z',
          updatedAt: '2026-11-14T00:00:00Z',
          metadata: { stage: 'facts_confirmed' as const },
        },
      })),
      getStudentResumeTask: vi.fn(async () => ({
        kind: 'ok' as const,
        data: null,
      })),
      interviewStudentResume: vi.fn(),
    }
    view.rerenderScope('different-account', nextClient)
    await waitUntilLoaded()
    await act(async () =>
      resolveSave?.({ kind: 'ok', data: confirmationDocument(payload) })
    )
    expect(screen.getByLabelText('姓名')).toHaveProperty('value', '新范围同学')
    expect(view.client.interviewStudentResume).toHaveBeenCalledOnce()
    expect(nextClient.interviewStudentResume).not.toHaveBeenCalled()
    expect(nextClient.renderCurrentStudentResumePdf).not.toHaveBeenCalled()
  })

  it('lets a new user inspect every template without rendering an unnamed draft', async () => {
    const { client } = setup()
    await screen.findByRole('button', { name: '查看全部模板' })
    fireEvent.click(screen.getByRole('button', { name: '查看全部模板' }))
    const gallery = screen.getByRole('dialog', { name: '选择简历模板' })
    expect(
      within(gallery).getAllByRole('button', {
        name: /^(校招清爽|现代专业|经典学术|衬线商务|创意双栏|技术紧凑|编辑精选)$/,
      })
    ).toHaveLength(7)
    expect(
      within(gallery)
        .getByRole('link', { name: '查看 YAMLResume 仓库原始 PDF 样张' })
        .getAttribute('href')
    ).toBe('/resume-templates/yamlresume-original.pdf')
    expect(client.renderCurrentStudentResumePdf).not.toHaveBeenCalled()
    expect(client.interviewStudentResume).not.toHaveBeenCalled()
  })

  it('keeps unsent text and selected materials when choosing a template before adding a name', async () => {
    const { client } = setup()
    const composer = await screen.findByRole('textbox', {
      name: '写下你做过的事情',
    })
    const file = new File(['公开的项目说明'], 'project-notes.md', {
      type: 'text/markdown',
    })
    fireEvent.change(composer, { target: { value: '这段经历还没写完' } })
    fireEvent.change(screen.getByLabelText('选择简历或经历材料'), {
      target: { files: [file] },
    })
    fireEvent.click(screen.getByRole('button', { name: '查看全部模板' }))
    fireEvent.click(screen.getByRole('button', { name: '创意双栏' }))
    await waitFor(() =>
      expect(client.saveCurrentStudentResume).toHaveBeenCalledWith(
        expect.objectContaining({
          draft: expect.objectContaining({
            template: 'creative-sidebar',
            basics: expect.objectContaining({ name: '' }),
          }),
        })
      )
    )
    expect(
      screen.getByRole('textbox', { name: '写下你做过的事情' })
    ).toHaveProperty('value', '这段经历还没写完')
    expect(
      screen.getByRole('button', { name: '移除 project-notes.md' })
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '查看全部模板' }))
    expect(
      screen
        .getByRole('button', { name: '创意双栏' })
        .getAttribute('aria-pressed')
    ).toBe('true')
    expect(client.renderCurrentStudentResumePdf).not.toHaveBeenCalled()
    expect(client.interviewStudentResume).not.toHaveBeenCalled()
  })

  it('starts with a focused material entry and reveals preview only when requested', async () => {
    setup()
    await screen.findByRole('textbox', { name: '写下你做过的事情' })
    expect(screen.queryByRole('region', { name: '简历预览' })).toBeNull()
    expect(screen.getByText('确认内容后生成简历')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '简历预览' }))
    expect(screen.getByRole('region', { name: '简历预览' })).toBeTruthy()
  })

  it('uses the saved document name and shows when the PDF is current', async () => {
    const saved = makeEmptyDraftForTest()
    saved.basics.name = '林同学'
    setup({ saved })
    await screen.findByTitle('当前已保存版本的真实 PDF 简历预览')
    expect(
      screen.getByRole('heading', { level: 1, name: '林同学的简历' })
    ).toBeTruthy()
    expect(screen.getByRole('region', { name: '简历预览' })).toBeTruthy()
    expect(screen.getByText('预览已更新')).toBeTruthy()
  })

  it('opens a persistent conversation first and keeps manual fields in the secondary view', async () => {
    const { client } = setup()
    expect(
      await screen.findByRole('textbox', { name: '写下你做过的事情' })
    ).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('textbox', { name: '姓名' })).toBeNull()
    expect(client.interviewStudentResume).not.toHaveBeenCalled()
    await openManual()
    expect(await screen.findByRole('textbox', { name: '姓名' })).toHaveProperty(
      'value',
      ''
    )
  })
  it('keeps an unsent message while switching between manual editing and preview', async () => {
    const { client } = setup()
    const composer = await screen.findByRole('textbox', {
      name: '写下你做过的事情',
    })
    fireEvent.change(composer, {
      target: { value: '我还没写完的课程项目描述' },
    })
    await openManual()
    fireEvent.click(screen.getByRole('button', { name: '简历预览' }))
    clickAgentStart()
    expect(
      screen.getByRole('textbox', { name: '写下你做过的事情' })
    ).toHaveProperty('value', '我还没写完的课程项目描述')
    expect(client.interviewStudentResume).not.toHaveBeenCalled()
  })

  it('closes and reopens the file panel without remounting or clearing the conversation', async () => {
    const { client } = setup()
    const composer = await screen.findByRole('textbox', {
      name: '写下你做过的事情',
    })
    fireEvent.change(composer, { target: { value: '还没有发送的经历材料' } })
    fireEvent.click(screen.getByRole('button', { name: '简历预览' }))
    expect(screen.getByRole('region', { name: '简历预览' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '关闭简历文件' }))
    expect(screen.queryByRole('region', { name: '简历预览' })).toBeNull()
    expect(screen.getByRole('textbox', { name: '写下你做过的事情' })).toBe(
      composer
    )
    expect(composer).toHaveProperty('value', '还没有发送的经历材料')
    fireEvent.click(screen.getByRole('button', { name: '简历预览' }))
    expect(screen.getByRole('region', { name: '简历预览' })).toBeTruthy()
    expect(client.interviewStudentResume).not.toHaveBeenCalled()
    expect(client.deleteCurrentStudentResume).not.toHaveBeenCalled()
  })
  it('retains edits without continuously retrying a failed automatic save', async () => {
    const { client } = setup()
    await waitUntilLoaded()
    vi.mocked(client.saveCurrentStudentResume).mockResolvedValue({
      kind: 'error',
      error: { code: 'network_error', message: '网络暂时不可用' },
    })
    fireEvent.change(await screen.findByLabelText('姓名'), {
      target: { value: '未丢失的草稿' },
    })
    await waitFor(() =>
      expect(client.saveCurrentStudentResume).toHaveBeenCalledTimes(1)
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1300))
    })
    expect(client.saveCurrentStudentResume).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('姓名')).toHaveProperty(
      'value',
      '未丢失的草稿'
    )
    const retry = screen.getAllByRole('button', { name: '保存草稿' })[0]
    if (!retry) throw new Error('Save retry is unavailable')
    fireEvent.click(retry)
    await waitFor(() =>
      expect(client.saveCurrentStudentResume).toHaveBeenCalledTimes(2)
    )
  })
  beforeEach(() => {
    clearStudentConversationSession('local')
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => 'blob:student-resume-pdf'),
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: vi.fn(),
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    delete (URL as unknown as { createObjectURL?: () => string })
      .createObjectURL
    delete (URL as unknown as { revokeObjectURL?: (value: string) => void })
      .revokeObjectURL
  })

  it('shows one active mobile dialog while choosing a template and returns to the file without clearing input', async () => {
    const matchMedia = window.matchMedia.bind(window)
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      ...matchMedia(query),
      matches: query.includes('767px'),
    }))
    const { client } = setup()
    const composer = await screen.findByRole('textbox', {
      name: '写下你做过的事情',
    })
    fireEvent.change(composer, { target: { value: '手机上还未发送的经历' } })
    fireEvent.click(screen.getByRole('button', { name: '简历预览' }))
    const file = await screen.findByRole('dialog', { name: '简历文件' })
    fireEvent.click(within(file).getByRole('button', { name: '更换模板' }))
    const gallery = await screen.findByRole('dialog', { name: '选择简历模板' })
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '简历文件' })).toBeNull()
      expect(screen.getAllByRole('dialog')).toHaveLength(1)
    })
    fireEvent.click(
      within(gallery).getByRole('button', { name: 'Pikachu · 色块双栏' })
    )
    await screen.findByRole('dialog', { name: '简历文件' })
    expect(screen.queryByRole('dialog', { name: '选择简历模板' })).toBeNull()
    expect(composer).toHaveProperty('value', '手机上还未发送的经历')
    await waitFor(() =>
      expect(client.saveCurrentStudentResume).toHaveBeenLastCalledWith(
        expect.objectContaining({
          draft: expect.objectContaining({ template: 'rr-pikachu' }),
        })
      )
    )
    expect(client.renderCurrentStudentResumePdf).not.toHaveBeenCalled()
    expect(client.interviewStudentResume).not.toHaveBeenCalled()
  })

  it('explains missing identity without requesting revision zero or losing pending input', async () => {
    const { client } = setup()
    const composer = await screen.findByRole('textbox', {
      name: '写下你做过的事情',
    })
    fireEvent.change(composer, {
      target: { value: '我想先看看模板，材料稍后补' },
    })
    fireEvent.click(screen.getByRole('button', { name: '简历预览' }))
    fireEvent.click(screen.getByRole('button', { name: '交付检查' }))
    fireEvent.click(screen.getByRole('button', { name: '重新生成并检查' }))
    expect(
      await within(screen.getByLabelText('简历交付检查')).findByText(
        /请先补充姓名/
      )
    ).toBeTruthy()
    expect(client.renderCurrentStudentResumePdf).not.toHaveBeenCalled()
    expect(composer).toHaveProperty('value', '我想先看看模板，材料稍后补')
  })

  it('shows only the matching file inspection and invalidates it after edits', async () => {
    const saved = makeEmptyDraftForTest()
    saved.basics.name = '林同学'
    setup({
      saved,
      render: async (revision) => ({
        kind: 'ok',
        data: inspectedPdf(revision),
      }),
    })
    await screen.findByTitle('当前已保存版本的真实 PDF 简历预览')
    fireEvent.click(screen.getByRole('button', { name: '交付检查' }))
    await screen.findByText('实际 1 页')
    expect(screen.getByText('未检查 2 项')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '去辅助编辑' }))
    fireEvent.change(screen.getByLabelText('姓名'), {
      target: { value: '林同学更新' },
    })
    fireEvent.click(screen.getByRole('button', { name: '交付检查' }))
    expect(await screen.findByText('检查已过期')).toBeTruthy()
    expect(screen.queryByText('实际 1 页')).toBeNull()
  })

  it('does not show an inspection bound to another revision even when its file metadata is verified', async () => {
    const saved = makeEmptyDraftForTest()
    saved.basics.name = '林同学'
    setup({
      saved,
      render: async (revision) => {
        const data = inspectedPdf(revision)
        if (data.inspection) data.inspection.revision += 1
        return { kind: 'ok', data }
      },
    })
    await screen.findByTitle('当前已保存版本的真实 PDF 简历预览')
    fireEvent.click(screen.getByRole('button', { name: '交付检查' }))
    expect(await screen.findByText('本次文件暂无可用报告')).toBeTruthy()
    expect(screen.queryByText('实际 1 页')).toBeNull()
    expect(
      screen
        .getByRole('button', { name: '下载当前 PDF' })
        .hasAttribute('disabled')
    ).toBe(false)
  })

  it('requires an explicit choice to export a file with a blocking inspection finding', async () => {
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})
    const saved = makeEmptyDraftForTest()
    saved.basics.name = '林同学'
    setup({
      saved,
      render: async (revision) => ({
        kind: 'ok',
        data: inspectedPdf(revision, true),
      }),
    })
    await screen.findByTitle('当前已保存版本的真实 PDF 简历预览')
    fireEvent.click(screen.getByRole('button', { name: '交付检查' }))
    fireEvent.click(await screen.findByRole('button', { name: '编辑姓名' }))
    expect(document.activeElement).toBe(screen.getByLabelText('姓名'))
    fireEvent.click(screen.getByRole('button', { name: '下载当前 PDF' }))
    await screen.findByRole('alertdialog', { name: '先核对这份文件再下载？' })
    expect(click).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '仍然下载这份文件' }))
    expect(click).toHaveBeenCalledOnce()
  })

  it('starts with empty optional experience groups and reports missing experience as normal', async () => {
    const { client, unsavedChanges } = setup()
    await waitUntilLoaded()

    expect(screen.getByLabelText('姓名')).toHaveProperty('value', '')
    expect(
      screen.getByText('还没有实习经历很正常，可以先填写项目和校园经历。')
    ).toBeTruthy()
    expect(screen.getAllByText(/没有的话可以跳过/).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: '简历预览' }))
    fireEvent.click(screen.getByRole('button', { name: '更换模板' }))
    expect(
      screen
        .getByRole('button', { name: '校招清爽' })
        .getAttribute('aria-pressed')
    ).toBe('true')
    expect(client.getCurrentStudentResume).toHaveBeenCalledTimes(1)
    expect(unsavedChanges).toHaveBeenCalledWith(false)
    expect(client.saveCurrentStudentResume).not.toHaveBeenCalled()
  })

  it('persists blank-first student details with revisions and restores them on a fresh workspace', async () => {
    const first = setup()
    await waitUntilLoaded()
    await fillMinimumResume()

    expect(first.client.saveCurrentStudentResume).toHaveBeenCalled()
    const latestWrite = vi
      .mocked(first.client.saveCurrentStudentResume)
      .mock.calls.at(-1)?.[0]
    expect(latestWrite?.expectedRevision).toBe(0)
    expect(latestWrite?.draft.basics.name).toBe('林同学')
    expect(latestWrite?.draft.internships).toEqual([])
    expect(latestWrite?.draft.education[0]?.institution).toBe('示例大学')

    if (!latestWrite) throw new Error('The first draft was not saved')
    const savedDraft = latestWrite.draft
    first.unmount()
    const restored = setup({ saved: savedDraft })
    await waitUntilLoaded()
    expect(screen.getByLabelText('姓名')).toHaveProperty('value', '林同学')
    expect(screen.getByLabelText('学校')).toHaveProperty('value', '示例大学')
    expect(screen.getAllByText('已保存').length).toBeGreaterThan(0)
    expect(restored.client.saveCurrentStudentResume).not.toHaveBeenCalled()
  })

  it('uses the selected PDF for both the preview and the export', async () => {
    const { client } = setup()
    await waitUntilLoaded()
    await fillMinimumResume()

    fireEvent.click(screen.getByRole('button', { name: '更换模板' }))
    fireEvent.click(screen.getByRole('button', { name: '经典学术' }))
    await waitFor(() =>
      expect(screen.getAllByText('已保存').length).toBeGreaterThan(0)
    )
    const reader = await screen.findByTitle('当前已保存版本的真实 PDF 简历预览')
    await waitFor(() =>
      expect(reader.querySelector('embedpdf-viewer')).toHaveProperty(
        'src',
        'blob:student-resume-pdf'
      )
    )
    expect(client.renderCurrentStudentResumePdf).toHaveBeenCalledWith({
      expectedRevision: 2,
    })
    expect(
      screen.getByRole('button', { name: '下载 PDF' }).hasAttribute('disabled')
    ).toBe(false)
    expect(screen.getByText('student-resume.pdf')).toBeTruthy()
  })

  it('saves the selected layout and automatically replaces the preview with that exact PDF', async () => {
    const { client } = setup()
    await waitUntilLoaded()
    await fillMinimumResume()
    fireEvent.click(screen.getByRole('button', { name: '生成 PDF' }))
    await screen.findByTitle('当前已保存版本的真实 PDF 简历预览')

    fireEvent.click(screen.getByRole('button', { name: '更换模板' }))
    fireEvent.click(screen.getByRole('button', { name: '经典学术' }))
    expect(
      screen.getByRole('button', { name: '下载 PDF' }).hasAttribute('disabled')
    ).toBe(true)
    await waitFor(() =>
      expect(client.renderCurrentStudentResumePdf).toHaveBeenCalledTimes(2)
    )
    expect(client.saveCurrentStudentResume).toHaveBeenLastCalledWith(
      expect.objectContaining({
        draft: expect.objectContaining({ template: 'academic-classic' }),
      })
    )
    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: '下载 PDF' })
          .hasAttribute('disabled')
      ).toBe(false)
    )
    expect(client.renderCurrentStudentResumePdf).toHaveBeenLastCalledWith({
      expectedRevision: 2,
    })
  })

  it('shows all ten choices and selects a Reactive Resume layout without resetting confirmed content', async () => {
    const { client } = setup()
    await waitUntilLoaded()
    await fillMinimumResume()
    fireEvent.click(screen.getByRole('button', { name: '更换模板' }))
    for (const name of [
      '校招清爽',
      '现代专业',
      '经典学术',
      '衬线商务',
      '创意双栏',
      '技术紧凑',
      '编辑精选',
      'Bronzor · 经典分区',
      'Leafish · 浅色双栏',
      'Pikachu · 色块双栏',
    ]) {
      expect(screen.getByRole('button', { name })).toBeTruthy()
    }
    fireEvent.click(screen.getByRole('button', { name: 'Pikachu · 色块双栏' }))
    await waitFor(() =>
      expect(client.renderCurrentStudentResumePdf).toHaveBeenCalledWith({
        expectedRevision: 2,
      })
    )
    expect(screen.getByLabelText('姓名')).toHaveProperty('value', '林同学')
    expect(client.saveCurrentStudentResume).toHaveBeenLastCalledWith(
      expect.objectContaining({
        draft: expect.objectContaining({ template: 'rr-pikachu' }),
      })
    )
  })

  it('ignores a late PDF from the previous style after the selected style finished rendering', async () => {
    let resolveEarlier: ((result: unknown) => void) | undefined
    const earlier = new Promise<unknown>((resolve) => {
      resolveEarlier = resolve
    })
    const { client } = setup({
      render: async (revision) =>
        revision === 1
          ? earlier
          : { kind: 'ok', data: makePdf(revision, 'creative-sidebar') },
    })
    await waitUntilLoaded()
    await fillMinimumResume()
    fireEvent.click(screen.getByRole('button', { name: '生成 PDF' }))
    await waitFor(() =>
      expect(client.renderCurrentStudentResumePdf).toHaveBeenCalledOnce()
    )
    fireEvent.click(screen.getByRole('button', { name: '更换模板' }))
    fireEvent.click(screen.getByRole('button', { name: '创意双栏' }))
    await screen.findByTitle('当前已保存版本的真实 PDF 简历预览')
    expect(screen.getByText('创意双栏 · 版本 2')).toBeTruthy()
    await act(async () => {
      resolveEarlier?.({ kind: 'ok', data: makePdf(1, 'campus-clean') })
      await earlier
    })
    expect(screen.getByText('创意双栏 · 版本 2')).toBeTruthy()
    expect(URL.createObjectURL).toHaveBeenCalledOnce()
    expect(
      screen.getByRole('button', { name: '下载 PDF' }).hasAttribute('disabled')
    ).toBe(false)
  })

  it('restores a saved document PDF automatically without rewriting its content', async () => {
    const saved = {
      ...makeEmptyDraftForTest(),
      basics: { ...makeEmptyDraftForTest().basics, name: '林同学' },
    }
    const { client } = setup({ saved })
    await screen.findByTitle('当前已保存版本的真实 PDF 简历预览')
    expect(client.renderCurrentStudentResumePdf).toHaveBeenCalledWith({
      expectedRevision: 4,
    })
    expect(client.saveCurrentStudentResume).not.toHaveBeenCalled()
  })

  it('shows one group of Agent suggestions for review and applies it only after the user accepts', async () => {
    const saved = makeEmptyDraftForTest()
    saved.basics.name = '林同学'
    const { client } = setup({ saved })
    await waitUntilLoaded()
    clickAgentStart()
    fireEvent.click(screen.getByRole('button', { name: '课程项目' }))

    const accept = await screen.findByRole('button', {
      name: '确认并填入全部（1 组）',
    })
    await waitFor(() => expect(screen.getByText('有待确认的建议')).toBeTruthy())
    const proposal = screen.getByRole('article', { name: '待确认的项目经历' })
    if (!proposal) throw new Error('The Agent proposal card is unavailable')
    expect(
      within(proposal).getByText('用户原话：“我做过课程选课系统”')
    ).toBeTruthy()
    expect(screen.queryByLabelText('项目名称')).toBeNull()

    fireEvent.click(accept)
    await waitUntilLoaded()
    expect(screen.getByLabelText('项目名称')).toHaveProperty(
      'value',
      '课程选课系统'
    )
    expect(screen.getByLabelText('你负责什么，做出了什么')).toHaveProperty(
      'value',
      '负责前端页面'
    )
    await waitFor(() =>
      expect(client.saveCurrentStudentResume).toHaveBeenCalledTimes(1)
    )
    expect(client.renderCurrentStudentResumePdf).toHaveBeenCalledTimes(1)
    expect(client.renderCurrentStudentResumePdf).not.toHaveBeenCalledWith({
      expectedRevision: 5,
    })
  })

  it('compares a suggestion against the exact existing field before accepting it', async () => {
    const saved = makeEmptyDraftForTest()
    saved.projects.push({
      id: 'existing-project',
      name: '旧项目名称',
      description: '',
      url: '',
      startDate: '',
      endDate: '',
      keywords: '',
      summary: '原有项目描述',
    })
    const { client } = setup({
      saved,
      interview: (request) =>
        Promise.resolve({
          kind: 'ok',
          data: makeInterviewResponse(
            request.draftRevision,
            request.requestId,
            {
              candidates: [
                candidate({
                  proposalId: 'proposal-existing-project',
                  collection: 'projects',
                  entryId: 'existing-project',
                  isNewEntry: false,
                  fields: [
                    {
                      field: 'summary',
                      value: '我负责的功能模块和可复现结果',
                      source: {
                        messageId: 'turn-1',
                        quote: '我实现了登录模块并编写测试',
                      },
                    },
                  ],
                }),
              ],
              nextQuestion: null,
            }
          ),
        }),
    })
    await waitUntilLoaded()
    clickAgentStart()
    fireEvent.click(screen.getByRole('button', { name: '课程项目' }))

    await screen.findByRole('button', { name: '确认并填入全部（1 组）' })
    const proposal = screen.getByRole('article', { name: '待确认的项目经历' })
    if (!proposal)
      throw new Error('The existing project proposal is unavailable')
    fireEvent.click(within(proposal).getByText('旧项目名称'))
    const original = within(proposal).getByRole('region', { name: '原有内容' })
    const suggested = within(proposal).getByRole('region', {
      name: '建议内容',
    })
    expect(within(original).getByText('原有项目描述')).toBeTruthy()
    expect(
      within(suggested).getByText('我负责的功能模块和可复现结果')
    ).toBeTruthy()
    expect(
      within(proposal).getByText('用户原话：“我实现了登录模块并编写测试”')
    ).toBeTruthy()
    expect(client.saveCurrentStudentResume).not.toHaveBeenCalled()
  })

  it('applies multiple candidate groups in one document update and can undo the whole batch', async () => {
    const responseWithGroups = (
      request: Parameters<AgentApiClient['interviewStudentResume']>[0]
    ) =>
      Promise.resolve({
        kind: 'ok' as const,
        data: makeInterviewResponse(request.draftRevision, request.requestId, {
          candidates: [
            candidate({
              proposalId: 'proposal-project',
              collection: 'projects',
              entryId: 'project-one',
              isNewEntry: true,
              fields: [
                {
                  field: 'name',
                  value: '课程系统',
                  source: { messageId: 'turn-1', quote: '我做了课程系统' },
                },
              ],
            }),
            candidate({
              proposalId: 'proposal-award',
              collection: 'awards',
              entryId: 'award-one',
              isNewEntry: true,
              fields: [
                {
                  field: 'title',
                  value: '校级程序设计奖',
                  source: { messageId: 'turn-1', quote: '拿过校级程序设计奖' },
                },
              ],
            }),
          ],
          nextQuestion: null,
        }),
      })
    const { client } = setup({ interview: responseWithGroups })
    await waitUntilLoaded()
    clickAgentStart()
    fireEvent.click(screen.getByRole('button', { name: '竞赛经历' }))

    const applyAll = await screen.findByRole('button', {
      name: '确认并填入全部（2 组）',
    })
    expect(screen.queryByLabelText('项目名称')).toBeNull()
    expect(screen.queryByLabelText('奖项 / 竞赛名称')).toBeNull()
    fireEvent.click(applyAll)

    expect(screen.getByLabelText('项目名称')).toHaveProperty(
      'value',
      '课程系统'
    )
    expect(screen.getByLabelText('奖项 / 竞赛名称')).toHaveProperty(
      'value',
      '校级程序设计奖'
    )
    await waitFor(() =>
      expect(client.saveCurrentStudentResume).toHaveBeenCalledTimes(1)
    )

    fireEvent.click(screen.getByRole('button', { name: '撤销本次填入' }))
    await waitFor(() =>
      expect(client.saveCurrentStudentResume).toHaveBeenCalledTimes(2)
    )
    expect(screen.queryByLabelText('项目名称')).toBeNull()
    expect(screen.queryByLabelText('奖项 / 竞赛名称')).toBeNull()
    const lastWrite = vi
      .mocked(client.saveCurrentStudentResume)
      .mock.calls.at(-1)?.[0]
    expect(lastWrite?.draft.projects).toEqual([])
    expect(lastWrite?.draft.awards).toEqual([])
  })

  it('does not overwrite later manual edits when undoing an Agent batch', async () => {
    const { client } = setup()
    await waitUntilLoaded()
    clickAgentStart()
    fireEvent.click(screen.getByRole('button', { name: '课程项目' }))
    fireEvent.click(
      await screen.findByRole('button', { name: '确认并填入全部（1 组）' })
    )
    await waitFor(() =>
      expect(client.saveCurrentStudentResume).toHaveBeenCalledTimes(1)
    )

    await openManual()
    const description = screen.getByLabelText('你负责什么，做出了什么')
    fireEvent.change(description, { target: { value: '我后来手动修改的内容' } })
    await waitFor(() =>
      expect(client.saveCurrentStudentResume).toHaveBeenCalledTimes(2)
    )
    fireEvent.click(screen.getByRole('button', { name: '撤销本次填入' }))

    expect(screen.getByLabelText('项目名称')).toHaveProperty(
      'value',
      '课程选课系统'
    )
    expect(description).toHaveProperty('value', '我后来手动修改的内容')
    expect(screen.getByText(/写入后简历又有修改/)).toBeTruthy()
    expect(client.saveCurrentStudentResume).toHaveBeenCalledTimes(2)
  })

  it('rejects an interview response when the draft changes while the model is answering', async () => {
    let resolveInterview: ((result: unknown) => void) | undefined
    const pending = new Promise<unknown>((resolve) => {
      resolveInterview = resolve
    })
    setup({ interview: () => pending })
    await waitUntilLoaded()
    clickAgentStart()
    fireEvent.click(screen.getByRole('button', { name: '课程项目' }))
    await waitFor(() =>
      expect(screen.getByText('正在整理你提供的信息…')).toBeTruthy()
    )

    await openManual()
    fireEvent.change(screen.getByLabelText('姓名'), {
      target: { value: '后来补充的姓名' },
    })
    resolveInterview?.({
      kind: 'ok',
      data: makeInterviewResponse(0, 'pending-request'),
    })

    clickAgentStart()
    const staleNotice = await screen.findByRole('alert')
    expect(staleNotice.textContent?.includes('等待期间简历内容发生变化')).toBe(
      true
    )
    expect(screen.queryByRole('button', { name: /确认并填入全部/ })).toBeNull()
  })

  it('does not send Chinese IME composition Enter as an Agent request', async () => {
    const { client } = setup()
    await waitUntilLoaded()
    clickAgentStart()
    const input = screen.getByLabelText('写下你做过的事情')
    fireEvent.change(input, { target: { value: '我做过一个项目' } })
    fireEvent.compositionStart(input)
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229, isComposing: true })
    expect(client.interviewStudentResume).not.toHaveBeenCalled()

    fireEvent.compositionEnd(input)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(client.interviewStudentResume).not.toHaveBeenCalled()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80))
    })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() =>
      expect(client.interviewStudentResume).toHaveBeenCalledTimes(1)
    )
  })

  it('saves the latest student draft before sending a revision-bound interview', async () => {
    const { client } = setup()
    await waitUntilLoaded()
    fireEvent.change(screen.getByLabelText('姓名'), {
      target: { value: '林同学' },
    })
    clickAgentStart()
    fireEvent.change(screen.getByLabelText('写下你做过的事情'), {
      target: { value: '做过一个课程项目' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    await waitFor(() =>
      expect(client.interviewStudentResume).toHaveBeenCalledTimes(1)
    )
    expect(client.saveCurrentStudentResume).toHaveBeenCalledTimes(1)
    const request = vi.mocked(client.interviewStudentResume).mock.calls[0]?.[0]
    expect(request?.draftRevision).toBe(1)
    expect(request?.currentDraft.basics.name).toBe('林同学')
  })

  it('communicates an incomplete resume without treating optional groups as required', async () => {
    const { client } = setup({
      render: async () => ({
        kind: 'error',
        error: {
          code: 'student_resume_not_ready',
          message: '请先补充必要信息。',
          status: 422,
          details: [{ path: 'basics.name', message: '请补充姓名' }],
        },
      }),
    })
    await waitUntilLoaded()
    fireEvent.change(screen.getByLabelText('姓名'), {
      target: { value: '林同学' },
    })
    await waitFor(() =>
      expect(screen.getAllByText('已保存').length).toBeGreaterThan(0)
    )
    fireEvent.click(screen.getByRole('button', { name: '生成 PDF' }))

    fireEvent.click(screen.getByRole('button', { name: '查看 PDF 预览' }))
    const incompleteNotice = await within(
      screen.getByRole('region', { name: '简历预览' })
    ).findByText(/请根据检查补充信息/)
    expect(incompleteNotice.textContent?.includes('请补充姓名')).toBe(true)
    expect(incompleteNotice.textContent).not.toContain('basics.name')
    expect(screen.getByText('还差一点信息')).toBeTruthy()
    expect(client.renderCurrentStudentResumePdf).toHaveBeenCalledTimes(1)
    expect(
      screen.getByRole('button', { name: '下载 PDF' }).hasAttribute('disabled')
    ).toBe(true)
  })

  it('requires confirmation before clearing the saved resume', async () => {
    const { client } = setup()
    await waitUntilLoaded()
    fireEvent.change(screen.getByLabelText('姓名'), {
      target: { value: '保留中的姓名' },
    })
    await waitFor(() =>
      expect(screen.getAllByText('已保存').length).toBeGreaterThan(0)
    )

    fireEvent.click(screen.getByRole('button', { name: '更换模板' }))
    fireEvent.click(screen.getByRole('button', { name: '重新开始' }))
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(client.deleteCurrentStudentResume).not.toHaveBeenCalled()
    expect(screen.getByLabelText('姓名')).toHaveProperty(
      'value',
      '保留中的姓名'
    )

    fireEvent.click(screen.getByRole('button', { name: '更换模板' }))
    fireEvent.click(screen.getByRole('button', { name: '重新开始' }))
    fireEvent.click(screen.getByRole('button', { name: '删除并重新开始' }))
    await waitFor(() =>
      expect(client.deleteCurrentStudentResume).toHaveBeenCalledTimes(1)
    )
    await openManual()
    await waitFor(() =>
      expect(screen.getByLabelText('姓名')).toHaveProperty('value', '')
    )
    expect(screen.getAllByText('新建草稿').length).toBeGreaterThan(0)
  })

  it('waits for an in-flight save before deleting and does not recreate the cleared draft', async () => {
    let resolveSave: ((result: unknown) => void) | undefined
    const pendingSave = new Promise<unknown>((resolve) => {
      resolveSave = resolve
    })
    const { client } = setup({ save: () => pendingSave })
    await waitUntilLoaded()
    fireEvent.change(screen.getByLabelText('姓名'), {
      target: { value: '暂存的姓名' },
    })
    const saveButton = screen.getAllByRole('button', { name: '保存草稿' })[0]
    if (!saveButton) throw new Error('Save button is unavailable')
    fireEvent.click(saveButton)
    await waitFor(() =>
      expect(client.saveCurrentStudentResume).toHaveBeenCalledTimes(1)
    )
    fireEvent.click(screen.getByRole('button', { name: '更换模板' }))
    fireEvent.click(screen.getByRole('button', { name: '重新开始' }))
    fireEvent.click(screen.getByRole('button', { name: '删除并重新开始' }))
    expect(client.deleteCurrentStudentResume).not.toHaveBeenCalled()

    resolveSave?.({
      kind: 'ok',
      data: {
        id: 'resume-1',
        revision: 1,
        createdAt: '2026-10-28T00:00:00.000Z',
        updatedAt: '2026-10-28T00:01:00.000Z',
        draft: {
          ...makeEmptyDraftForTest(),
          basics: { ...makeEmptyDraftForTest().basics, name: '暂存的姓名' },
        },
      },
    })
    await waitFor(() =>
      expect(client.deleteCurrentStudentResume).toHaveBeenCalledTimes(1)
    )
    await openManual()
    await waitFor(() =>
      expect(screen.getByLabelText('姓名')).toHaveProperty('value', '')
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600))
    })
    expect(client.saveCurrentStudentResume).toHaveBeenCalledTimes(1)
  })
})
