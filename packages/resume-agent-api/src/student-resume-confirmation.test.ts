/**
 * MIT License
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
 * of the Software, and to permit persons to whom the Software is furnished to do
 * so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import {
  createEmptyStudentResumeDraft,
  StudentResumeDraftSchema,
} from '@yamlresume/resume-agent'
import { describe, expect, it } from 'vitest'
import {
  confirmationDraftFingerprint,
  planStudentResumeConfirmation,
  type StudentResumeConfirmationInput,
  studentResumeContinuationView,
} from './student-resume-confirmation'
import {
  type StudentResumeTaskDocument,
  StudentResumeTaskPayloadSchema,
} from './student-resume-task-store'

const time = '2026-11-14T01:00:00.000Z'
function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Missing fixture state')
  return value
}
function fixture() {
  const before = createEmptyStudentResumeDraft()
  const draft = StudentResumeDraftSchema.parse({
    ...before,
    basics: { ...before.basics, name: '林沐' },
    projects: [
      {
        id: 'project-one',
        name: '资料整理助手',
        startDate: '2025-03',
        summary: '负责前端页面',
      },
    ],
  })
  const task: StudentResumeTaskDocument = {
    taskId: 'task-one',
    revision: 1,
    createdAt: time,
    updatedAt: time,
    data: StudentResumeTaskPayloadSchema.parse({
      schemaVersion: 1,
      draftRevision: 0,
      draftFingerprint: confirmationDraftFingerprint(before),
      goal: '做简历',
      history: [{ id: 'collect-0001', role: 'user', content: '材料' }],
      materials: [],
      status: 'needs_review',
      lastRequest: { requestId: 'collect-0001', fingerprint: 'a'.repeat(64) },
      response: {
        mode: 'model',
        requestId: 'collect-0001',
        draftRevision: 0,
        candidateOperation: 'collect_facts',
        reply: '核对资料',
        status: 'complete',
        warnings: [],
        nextQuestion: null,
        candidates: [
          {
            proposalId: 'name-proposal',
            collection: 'basics',
            entryId: 'basics',
            isNewEntry: false,
            fields: [
              {
                field: 'name',
                value: '林沐',
                source: { messageId: 'collect-0001', quote: '林沐' },
              },
            ],
          },
          {
            proposalId: 'project-proposal',
            collection: 'projects',
            entryId: 'project-one',
            isNewEntry: true,
            fields: [
              {
                field: 'name',
                value: '资料整理助手',
                source: { messageId: 'collect-0001', quote: '资料整理助手' },
              },
              {
                field: 'startDate',
                value: '2025-03',
                source: { messageId: 'collect-0001', quote: '2025-03' },
              },
              {
                field: 'summary',
                value: '负责前端页面',
                source: { messageId: 'collect-0001', quote: '负责前端页面' },
              },
            ],
          },
        ],
      },
    }),
  }
  const input: StudentResumeConfirmationInput = {
    draft,
    expectedRevision: 0,
    followUp: {
      kind: 'compose',
      sourceRequestId: 'collect-0001',
      expectedTaskId: task.taskId,
      expectedTaskRevision: task.revision,
      expectedDocumentId: null,
      confirmationId: 'confirm-0001',
    },
  }
  return { before, draft, task, input }
}

describe('durable student confirmation planning', () => {
  it('keeps short confirmed facts intact and plans exactly one professional continuation', () => {
    const { task, input } = fixture()
    const plan = planStudentResumeConfirmation(
      { document: null, task },
      input,
      { modelAvailable: true, now: new Date(time) }
    )
    expect(plan.document?.metadata?.stage).toBe('facts_confirmed')
    expect(plan.document?.draft.projects[0].summary).toBe('负责前端页面')
    expect(plan.task?.data?.continuation?.status).toBe('ready')
    expect(plan.task?.data?.continuation?.draftRevision).toBe(1)
    expect(plan.task?.data?.response).toBeNull()
    expect(task.revision).toBe(1)
    expect(task.data?.response?.candidates).toHaveLength(2)
  })

  it('replays a stable confirmation without a new revision or operation key', () => {
    const { task, input } = fixture()
    const first = planStudentResumeConfirmation(
      { document: null, task },
      input,
      { modelAvailable: true }
    )
    const second = planStudentResumeConfirmation(
      { document: first.result.document, task: first.result.task },
      input,
      { modelAvailable: true }
    )
    expect(second.result.replayed).toBe(true)
    expect(second.document).toBeUndefined()
    expect(second.task).toBeUndefined()
    expect(second.result.document.revision).toBe(1)
    expect(second.result.task.data?.continuation?.requestId).toBe(
      first.task?.data?.continuation?.requestId
    )
  })

  it('rejects origin self-promotion, changed target draft, busy and stale task identity', () => {
    const { task, input } = fixture()
    expect(() =>
      planStudentResumeConfirmation(
        { document: null, task },
        {
          ...input,
          followUp: { ...input.followUp, kind: 'accept_professional' },
        },
        { modelAvailable: true }
      )
    ).toThrow('student_confirmation_source_invalid')
    expect(() =>
      planStudentResumeConfirmation(
        { document: null, task },
        {
          ...input,
          draft: {
            ...input.draft,
            basics: { ...input.draft.basics, headline: '未确认职位' },
          },
        },
        { modelAvailable: true }
      )
    ).toThrow('student_confirmation_target_invalid')
    expect(() =>
      planStudentResumeConfirmation(
        { document: null, task },
        { ...input, followUp: { ...input.followUp, expectedTaskRevision: 0 } },
        { modelAvailable: true }
      )
    ).toThrow()
    const busy = {
      ...task,
      data: { ...required(task.data), status: 'running' as const },
    }
    expect(() =>
      planStudentResumeConfirmation({ document: null, task: busy }, input, {
        modelAvailable: true,
      })
    ).toThrow('student_confirmation_conflict')
  })

  it('does not replay an old confirmation as success for a later manually edited document', () => {
    const { task, input } = fixture()
    const first = planStudentResumeConfirmation(
      { document: null, task },
      input,
      { modelAvailable: true }
    )
    const edited = structuredClone(first.result.document)
    edited.revision += 1
    edited.draft.basics.headline = '用户后来修改的方向'
    expect(() =>
      planStudentResumeConfirmation(
        { document: edited, task: first.result.task },
        input,
        { modelAvailable: true }
      )
    ).toThrow('student_confirmation_conflict')
  })

  it('saves accepted facts with an explicit blocked receipt if the provider is removed', () => {
    const { task, input } = fixture()
    const plan = planStudentResumeConfirmation(
      { document: null, task },
      input,
      { modelAvailable: false }
    )
    expect(plan.document?.revision).toBe(1)
    expect(plan.document?.draft).toEqual(input.draft)
    expect(plan.task?.data?.continuation).toMatchObject({
      status: 'blocked',
      reason: 'model_unavailable',
    })
  })

  it('requires a server marked professional response before promoting the stage', () => {
    const { task, input } = fixture()
    const first = planStudentResumeConfirmation(
      { document: null, task },
      input,
      { modelAvailable: true }
    )
    const document = first.result.document
    const continuation = required(first.result.task.data?.continuation)
    const professionalTask: StudentResumeTaskDocument = {
      ...first.result.task,
      revision: first.result.task.revision + 1,
      data: {
        ...required(first.result.task.data),
        status: 'needs_review',
        response: {
          mode: 'model',
          requestId: continuation.requestId,
          draftRevision: 1,
          candidateOperation: 'compose_resume',
          reply: '待审初稿',
          candidates: [
            {
              proposalId: 'compose-project',
              collection: 'projects',
              entryId: 'project-one',
              isNewEntry: false,
              fields: [
                {
                  field: 'summary',
                  value: '负责资料整理助手的前端页面开发。',
                  source: {
                    messageId: 'draft:projects:0',
                    quote: '负责前端页面',
                  },
                },
              ],
            },
          ],
          warnings: [],
          nextQuestion: null,
          status: 'complete',
        },
      },
    }
    const draft = structuredClone(document.draft)
    draft.projects[0].summary = '负责资料整理助手的前端页面开发。'
    const accepted = planStudentResumeConfirmation(
      { document, task: professionalTask },
      {
        draft,
        expectedRevision: 1,
        followUp: {
          kind: 'accept_professional',
          expectedDocumentId: document.id,
          expectedTaskId: professionalTask.taskId,
          expectedTaskRevision: professionalTask.revision,
          confirmationId: 'confirm-professional',
          sourceRequestId: continuation.requestId,
        },
      },
      { modelAvailable: true }
    )
    expect(accepted.document?.metadata?.stage).toBe('professional')
    expect(accepted.task?.data?.continuation?.id).toBe(continuation.id)
    expect(accepted.task?.data?.continuation?.status).toBe('completed')
  })

  it('keeps stale and expired continuation recovery conservative', () => {
    const { task, input } = fixture()
    const first = planStudentResumeConfirmation(
      { document: null, task },
      input,
      { modelAvailable: true }
    )
    const continuation = required(first.result.task.data?.continuation)
    expect(
      studentResumeContinuationView(
        { ...continuation, status: 'running' },
        first.result.document,
        true
      )?.status
    ).toBe('unknown')
    expect(
      studentResumeContinuationView(continuation, {
        ...first.result.document,
        revision: 2,
      })?.status
    ).toBe('stale')
  })

  it('does not complete an older continuation when a separate manual composition is accepted', () => {
    const { task, input } = fixture()
    const first = planStudentResumeConfirmation(
      { document: null, task },
      input,
      { modelAvailable: true }
    )
    const document = first.result.document
    const originalContinuation = required(first.result.task.data?.continuation)
    const manual: StudentResumeTaskDocument = {
      ...first.result.task,
      revision: first.result.task.revision + 1,
      data: {
        ...required(first.result.task.data),
        status: 'needs_review',
        response: {
          mode: 'model',
          requestId: 'manual-compose-001',
          draftRevision: 1,
          candidateOperation: 'compose_resume',
          reply: '手动整理的候选',
          candidates: [
            {
              proposalId: 'manual-project',
              collection: 'projects',
              entryId: 'project-one',
              isNewEntry: false,
              fields: [
                {
                  field: 'summary',
                  value: '负责资料整理助手的前端页面开发。',
                  source: {
                    messageId: 'draft:projects:0',
                    quote: '负责前端页面',
                  },
                },
              ],
            },
          ],
          warnings: [],
          nextQuestion: null,
          status: 'complete',
        },
      },
    }
    const draft = structuredClone(document.draft)
    draft.projects[0].summary = '负责资料整理助手的前端页面开发。'
    const accepted = planStudentResumeConfirmation(
      { document, task: manual },
      {
        draft,
        expectedRevision: 1,
        followUp: {
          kind: 'accept_professional',
          expectedDocumentId: document.id,
          expectedTaskId: manual.taskId,
          expectedTaskRevision: manual.revision,
          confirmationId: 'confirm-manual-professional',
          sourceRequestId: 'manual-compose-001',
        },
      },
      { modelAvailable: true }
    )
    expect(accepted.document?.metadata?.stage).toBe('professional')
    expect(accepted.task?.data?.continuation?.id).toBe(originalContinuation.id)
    expect(accepted.task?.data?.continuation?.status).toBe('stale')
  })
})
