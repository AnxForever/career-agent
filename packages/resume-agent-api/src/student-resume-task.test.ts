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

import { createEmptyStudentResumeDraft } from '@yamlresume/resume-agent'
import { describe, expect, it } from 'vitest'
import type { StudentResumeDocument } from './student-resume-store'
import {
  beginStudentResumeTask,
  finishStudentResumeTask,
  interruptStudentResumeTask,
  type PersistedStudentResumeResponse,
  type StudentResumeTaskReservation,
  studentResumeTaskView,
} from './student-resume-task'
import { InMemoryStudentResumeTaskStore } from './student-resume-task-store'

function response(status?: string): PersistedStudentResumeResponse {
  return {
    mode: 'model',
    requestId: 'task-request-001',
    draftRevision: 0,
    reply: '请核对整理结果。',
    candidates: [],
    nextQuestion: null,
    status: 'continue',
    warnings: [],
    ...(status ? { agent: { status, steps: [] } } : {}),
  }
}

async function reserve(
  store: InMemoryStudentResumeTaskStore,
  requestId = 'task-request-001'
): Promise<StudentResumeTaskReservation> {
  const result = await beginStudentResumeTask(
    store,
    'local',
    await store.get('local'),
    null,
    {
      requestId,
      message: '请整理我的项目。',
      fingerprint: 'a'.repeat(64),
      materialSources: [
        {
          id: 'material:source-001',
          filename: '项目.txt',
          mediaType: 'text/plain',
          text: '本人负责接口开发。',
        },
      ],
    }
  )
  if (result.kind !== 'reserved') throw new Error('Expected reservation')
  return result.reservation
}

describe('student task lifecycle', () => {
  it('merges a retried file by source identity without consuming the text budget twice', async () => {
    const store = new InMemoryStudentResumeTaskStore()
    const source = {
      id: 'material:retry-file',
      filename: '项目.txt',
      mediaType: 'text/plain',
      text: '项'.repeat(30_000),
    }
    const first = await beginStudentResumeTask(store, 'local', null, null, {
      requestId: 'task-request-001',
      message: '整理材料',
      fingerprint: 'a'.repeat(64),
      materialSources: [source],
    })
    if (first.kind !== 'reserved') throw new Error('Expected reservation')
    await interruptStudentResumeTask(store, 'local', first.reservation)
    const next = await beginStudentResumeTask(
      store,
      'local',
      await store.get('local'),
      null,
      {
        requestId: 'task-request-002',
        message: '重试整理材料',
        fingerprint: 'b'.repeat(64),
        materialSources: [source],
      }
    )
    if (next.kind !== 'reserved') throw new Error('Expected reservation')
    expect(next.reservation.materialSources).toHaveLength(1)
    expect(next.reservation.document.data.materials).toHaveLength(1)
  })

  it('replaces a persisted image reupload marker with the current binary without adding another source', async () => {
    const store = new InMemoryStudentResumeTaskStore()
    const image = {
      id: 'material:retry-image',
      filename: '截图.png',
      mediaType: 'image/png',
      imageDataUrl: 'data:image/png;base64,aGVsbG8=',
    }
    const first = await beginStudentResumeTask(store, 'local', null, null, {
      requestId: 'task-request-001',
      message: '整理截图',
      fingerprint: 'a'.repeat(64),
      materialSources: [image],
    })
    if (first.kind !== 'reserved') throw new Error('Expected reservation')
    await interruptStudentResumeTask(store, 'local', first.reservation)
    const next = await beginStudentResumeTask(
      store,
      'local',
      await store.get('local'),
      null,
      {
        requestId: 'task-request-002',
        message: '重新上传截图',
        fingerprint: 'b'.repeat(64),
        materialSources: [image],
      }
    )
    if (next.kind !== 'reserved') throw new Error('Expected reservation')
    expect(next.reservation.materialSources).toEqual([image])
    expect(next.reservation.document.data.materials).toHaveLength(1)
    expect(JSON.stringify(next.reservation.document.data)).not.toContain(
      'aGVsbG8='
    )
  })

  it.each(['needs_input', 'needs_review'] as const)(
    'preserves the runner %s state even without legacy candidate/question fields',
    async (status) => {
      const store = new InMemoryStudentResumeTaskStore()
      const reservation = await reserve(store)
      await finishStudentResumeTask(
        store,
        'local',
        reservation,
        response(status),
        null
      )
      expect((await store.get('local'))?.data?.status).toBe(status)
    }
  )

  it('does not expose cached material text and hides proposals after the draft changes', async () => {
    const store = new InMemoryStudentResumeTaskStore()
    const reservation = await reserve(store)
    await finishStudentResumeTask(store, 'local', reservation, response(), null)
    const draft = createEmptyStudentResumeDraft()
    draft.basics.name = 'Updated'
    const document: StudentResumeDocument = {
      id: 'resume',
      revision: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      draft,
    }
    const view = studentResumeTaskView(await store.get('local'), document)
    expect(view).toMatchObject({ stale: true, status: 'stale', response: null })
    expect(view?.history).toHaveLength(2)
    expect(view?.materials[0]).toMatchObject({ characterCount: 9 })
    expect(JSON.stringify(view?.materials)).not.toContain('本人负责接口开发')
  })

  it('rejects a start captured before a clear and a late completion after a clear', async () => {
    const store = new InMemoryStudentResumeTaskStore()
    await store.clear('local')
    await expect(
      beginStudentResumeTask(store, 'local', null, null, {
        requestId: 'task-request-001',
        message: 'late',
        fingerprint: 'a'.repeat(64),
      })
    ).rejects.toMatchObject({ code: 'student_task_conflict' })
    const reservation = await reserve(store)
    await store.clear('local')
    await expect(
      finishStudentResumeTask(store, 'local', reservation, response(), null)
    ).rejects.toMatchObject({ code: 'student_task_conflict' })
    expect((await store.get('local'))?.data).toBeNull()
  })

  it('replays a completed request without appending history and rejects key reuse for different data', async () => {
    const store = new InMemoryStudentResumeTaskStore()
    const reservation = await reserve(store)
    await finishStudentResumeTask(store, 'local', reservation, response(), null)
    const snapshot = await store.get('local')
    const replay = await beginStudentResumeTask(
      store,
      'local',
      snapshot,
      null,
      {
        requestId: 'task-request-001',
        message: '请整理我的项目。',
        fingerprint: 'a'.repeat(64),
      }
    )
    expect(replay.kind).toBe('replay')
    expect((await store.get('local'))?.revision).toBe(snapshot?.revision)
    await expect(
      beginStudentResumeTask(store, 'local', snapshot, null, {
        requestId: 'task-request-001',
        message: 'different',
        fingerprint: 'b'.repeat(64),
      })
    ).rejects.toMatchObject({ code: 'student_task_idempotency_conflict' })
  })

  it('keeps accepted text inputs after interruption for the next explicit message', async () => {
    const store = new InMemoryStudentResumeTaskStore()
    const reservation = await reserve(store)
    await interruptStudentResumeTask(store, 'local', reservation)
    const next = await beginStudentResumeTask(
      store,
      'local',
      await store.get('local'),
      null,
      {
        requestId: 'task-request-002',
        message: '补充：我写了输入校验。',
        fingerprint: 'c'.repeat(64),
      }
    )
    expect(next.kind).toBe('reserved')
    if (next.kind !== 'reserved') throw new Error('Expected reservation')
    expect(next.reservation.materialSources[0]?.text).toBe('本人负责接口开发。')
    expect(next.reservation.recentHistory[0]?.content).toBe('请整理我的项目。')
  })

  it('marks a changed draft stale instead of publishing its old response', async () => {
    const store = new InMemoryStudentResumeTaskStore()
    const reservation = await reserve(store)
    const draft = createEmptyStudentResumeDraft()
    draft.basics.name = 'Changed'
    await expect(
      finishStudentResumeTask(store, 'local', reservation, response(), {
        id: 'resume',
        revision: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        draft,
      })
    ).rejects.toMatchObject({ code: 'student_task_conflict' })
    expect((await store.get('local'))?.data).toMatchObject({
      status: 'stale',
      response: null,
    })
  })
})
