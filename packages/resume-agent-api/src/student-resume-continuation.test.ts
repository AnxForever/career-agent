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
  STUDENT_RESUME_COMPOSE_MESSAGE,
} from './student-resume-confirmation'
import { createInMemoryStudentResumeConfirmationStores } from './student-resume-confirmation-store'
import {
  beginStudentResumeTask,
  fingerprintStudentResumeRequest,
  finishStudentResumeTask,
  interruptStudentResumeTask,
  type PersistedStudentResumeResponse,
  type StudentResumeTaskReservation,
  studentResumeTaskView,
} from './student-resume-task'
import { StudentResumeTaskPayloadSchema } from './student-resume-task-store'

const owner = 'owner-one'
const now = new Date('2026-11-15T01:00:00.000Z')
function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Missing fixture state')
  return value
}
async function fixture() {
  const stores = createInMemoryStudentResumeConfirmationStores()
  const before = createEmptyStudentResumeDraft()
  before.basics.name = '林沐'
  const initial = await stores.documentStore.put(owner, before, 0)
  if (initial.kind !== 'saved') throw new Error('seed failed')
  const response: PersistedStudentResumeResponse = {
    mode: 'model',
    requestId: 'collect-request',
    draftRevision: 1,
    candidateOperation: 'collect_facts',
    reply: '待确认事实',
    nextQuestion: null,
    status: 'complete',
    warnings: [],
    candidates: [
      {
        proposalId: 'project-proposal',
        collection: 'projects',
        entryId: 'project-one',
        isNewEntry: true,
        fields: [
          {
            field: 'name',
            value: '资料整理助手',
            source: { messageId: 'collect-request', quote: '资料整理助手' },
          },
          {
            field: 'startDate',
            value: '2025-03',
            source: { messageId: 'collect-request', quote: '2025-03' },
          },
          {
            field: 'summary',
            value: '负责前端页面',
            source: { messageId: 'collect-request', quote: '负责前端页面' },
          },
        ],
      },
    ],
  }
  const taskWrite = await stores.taskStore.put(
    owner,
    StudentResumeTaskPayloadSchema.parse({
      schemaVersion: 1,
      draftRevision: 1,
      draftFingerprint: confirmationDraftFingerprint(before),
      goal: '生成简历',
      history: [
        { id: 'collect-request', role: 'user', content: '我的项目事实' },
      ],
      materials: [],
      response,
      status: 'needs_review',
      lastRequest: {
        requestId: 'collect-request',
        fingerprint: 'a'.repeat(64),
      },
    }),
    0
  )
  if (taskWrite.kind !== 'saved') throw new Error('task seed failed')
  const draft = StudentResumeDraftSchema.parse({
    ...before,
    projects: [
      {
        id: 'project-one',
        name: '资料整理助手',
        startDate: '2025-03',
        summary: '负责前端页面',
      },
    ],
  })
  const saved = await stores.confirmationStore.transact(owner, (snapshot) =>
    planStudentResumeConfirmation(
      snapshot,
      {
        draft,
        expectedRevision: 1,
        followUp: {
          kind: 'compose',
          sourceRequestId: response.requestId,
          expectedTaskId: taskWrite.document.taskId,
          expectedTaskRevision: taskWrite.document.revision,
          expectedDocumentId: initial.document.id,
          confirmationId: 'confirmation-one',
        },
      },
      { modelAvailable: true, now }
    )
  )
  const continuation = required(saved.task.data?.continuation)
  const input = {
    requestId: continuation.requestId,
    message: STUDENT_RESUME_COMPOSE_MESSAGE,
    fingerprint: fingerprintStudentResumeRequest(
      {
        message: STUDENT_RESUME_COMPOSE_MESSAGE,
        intent: 'compose',
        draftRevision: saved.document.revision,
      },
      saved.document
    ),
    intent: 'compose',
    continuationId: continuation.id,
    modelAvailable: true,
  }
  return { ...stores, saved, continuation, input }
}
function composed(
  reservation: StudentResumeTaskReservation
): PersistedStudentResumeResponse {
  return {
    mode: 'model',
    requestId: required(reservation.document.data.lastRequest).requestId,
    draftRevision: reservation.document.data.draftRevision,
    candidateOperation: 'compose_resume',
    reply: '专业候选请核对',
    status: 'complete',
    warnings: [],
    nextQuestion: null,
    candidates: [
      {
        proposalId: 'compose-one',
        collection: 'projects',
        entryId: 'project-one',
        isNewEntry: false,
        fields: [
          {
            field: 'summary',
            value: '负责资料整理助手的前端页面开发。',
            source: { messageId: 'draft:projects:0', quote: '负责前端页面' },
          },
        ],
      },
    ],
  }
}

describe('student resume continuation lifecycle', () => {
  it('claims one reservation for simultaneous submissions and keeps the stable operation identity', async () => {
    const f = await fixture()
    const results = await Promise.allSettled([
      beginStudentResumeTask(
        f.taskStore,
        owner,
        f.saved.task,
        f.saved.document,
        f.input,
        now
      ),
      beginStudentResumeTask(
        f.taskStore,
        owner,
        f.saved.task,
        f.saved.document,
        f.input,
        now
      ),
    ])
    expect(
      results.filter((result) => result.status === 'fulfilled')
    ).toHaveLength(1)
    const task = await f.taskStore.get(owner)
    expect(task?.data?.continuation).toMatchObject({
      status: 'running',
      requestId: f.continuation.requestId,
    })
    await expect(
      beginStudentResumeTask(
        f.taskStore,
        owner,
        task,
        f.saved.document,
        f.input,
        now
      )
    ).rejects.toThrow('上一轮整理仍在进行')
  })

  it('blocks a newly unavailable model without losing facts, then starts with the same operation ID', async () => {
    const f = await fixture()
    const blocked = await beginStudentResumeTask(
      f.taskStore,
      owner,
      f.saved.task,
      f.saved.document,
      { ...f.input, modelAvailable: false },
      now
    )
    expect(blocked.kind).toBe('blocked')
    const task = await f.taskStore.get(owner)
    expect(task?.data?.continuation).toMatchObject({
      status: 'blocked',
      reason: 'model_unavailable',
      requestId: f.continuation.requestId,
    })
    expect((await f.documentStore.get(owner))?.draft.projects[0].summary).toBe(
      '负责前端页面'
    )
    const start = await beginStudentResumeTask(
      f.taskStore,
      owner,
      task,
      f.saved.document,
      f.input,
      now
    )
    expect(start.kind).toBe('reserved')
  })

  it('replays completed candidates without a model and refuses old operation after professional acceptance', async () => {
    const f = await fixture()
    const start = await beginStudentResumeTask(
      f.taskStore,
      owner,
      f.saved.task,
      f.saved.document,
      f.input,
      now
    )
    if (start.kind !== 'reserved') throw new Error('not reserved')
    const response = composed(start.reservation)
    await finishStudentResumeTask(
      f.taskStore,
      owner,
      start.reservation,
      response,
      f.saved.document,
      now
    )
    const task = await f.taskStore.get(owner)
    const replay = await beginStudentResumeTask(
      f.taskStore,
      owner,
      task,
      f.saved.document,
      { ...f.input, modelAvailable: false },
      now
    )
    expect(replay).toMatchObject({ kind: 'replay', response })
    const draft = structuredClone(f.saved.document.draft)
    draft.projects[0].summary = response.candidates[0].fields[0].value
    const accepted = await f.confirmationStore.transact(owner, (snapshot) =>
      planStudentResumeConfirmation(
        snapshot,
        {
          draft,
          expectedRevision: f.saved.document.revision,
          followUp: {
            kind: 'accept_professional',
            expectedDocumentId: f.saved.document.id,
            expectedTaskId: required(task).taskId,
            expectedTaskRevision: required(task).revision,
            sourceRequestId: response.requestId,
            confirmationId: 'professional-confirmation',
          },
        },
        { modelAvailable: false, now }
      )
    )
    expect(accepted.document.metadata?.stage).toBe('professional')
    await expect(
      beginStudentResumeTask(
        f.taskStore,
        owner,
        accepted.task,
        accepted.document,
        f.input,
        now
      )
    ).rejects.toThrow()
  })

  it('exposes an expired operation as unknown and never silently restarts it', async () => {
    const f = await fixture()
    const start = await beginStudentResumeTask(
      f.taskStore,
      owner,
      f.saved.task,
      f.saved.document,
      f.input,
      now
    )
    if (start.kind !== 'reserved') throw new Error('not reserved')
    const expired = new Date(now.getTime() + 121_000)
    const task = await f.taskStore.get(owner)
    expect(
      studentResumeTaskView(task, f.saved.document, expired)?.continuation
        ?.status
    ).toBe('unknown')
    await expect(
      beginStudentResumeTask(
        f.taskStore,
        owner,
        task,
        f.saved.document,
        f.input,
        expired
      )
    ).rejects.toThrow('上一轮已经中断')
    await expect(
      beginStudentResumeTask(
        f.taskStore,
        owner,
        task,
        f.saved.document,
        { ...f.input, requestId: 'new-hidden-attempt' },
        expired
      )
    ).rejects.toThrow()
    await expect(
      finishStudentResumeTask(
        f.taskStore,
        owner,
        start.reservation,
        composed(start.reservation),
        f.saved.document,
        expired
      )
    ).rejects.toThrow()
    expect((await f.taskStore.get(owner))?.data?.response).toBeNull()
  })

  it('does not let cancellation or a late result resurrect cleared owner state', async () => {
    const f = await fixture()
    const start = await beginStudentResumeTask(
      f.taskStore,
      owner,
      f.saved.task,
      f.saved.document,
      f.input,
      now
    )
    if (start.kind !== 'reserved') throw new Error('not reserved')
    await f.taskStore.clear(owner)
    await f.documentStore.delete(owner)
    await interruptStudentResumeTask(f.taskStore, owner, start.reservation)
    await expect(
      finishStudentResumeTask(
        f.taskStore,
        owner,
        start.reservation,
        composed(start.reservation),
        null,
        now
      )
    ).rejects.toThrow()
    expect((await f.taskStore.get(owner))?.data).toBeNull()
    expect(await f.documentStore.get(owner)).toBeNull()
  })

  it('preserves facts stage on manual edits and marks a late professional result stale', async () => {
    const f = await fixture()
    const start = await beginStudentResumeTask(
      f.taskStore,
      owner,
      f.saved.task,
      f.saved.document,
      f.input,
      now
    )
    if (start.kind !== 'reserved') throw new Error('not reserved')
    const edited = structuredClone(f.saved.document.draft)
    edited.basics.headline = '用户手动修改的求职方向'
    const write = await f.documentStore.put(
      owner,
      edited,
      f.saved.document.revision
    )
    if (write.kind !== 'saved') throw new Error('manual save failed')
    expect(write.document.metadata?.stage).toBe('facts_confirmed')
    await expect(
      finishStudentResumeTask(
        f.taskStore,
        owner,
        start.reservation,
        composed(start.reservation),
        write.document,
        now
      )
    ).rejects.toThrow()
    const task = await f.taskStore.get(owner)
    expect(task?.data?.continuation?.status).toBe('stale')
    expect(task?.data?.response).toBeNull()
    expect((await f.documentStore.get(owner))?.draft.basics.headline).toBe(
      edited.basics.headline
    )
  })
})
