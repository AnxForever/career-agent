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

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StudentResumeDraftSchema } from '@yamlresume/resume-agent'
import { describe, expect, it } from 'vitest'
import {
  confirmationDraftFingerprint,
  planStudentResumeConfirmation,
  type StudentResumeConfirmationInput,
} from './student-resume-confirmation'
import {
  createInMemoryStudentResumeConfirmationStores,
  SqliteStudentResumeConfirmationStore,
} from './student-resume-confirmation-store'
import type { StudentResumeDocument } from './student-resume-store'
import type { StudentResumeTaskDocument } from './student-resume-task-store'

const time = '2026-11-15T01:00:00.000Z'
const source = {
  messageId: 'draft:projects:0',
  quote: '负责资料整理页面开发',
}
const summary = '- 负责资料整理页面开发。'
const clear = {
  operation: 'clear',
  field: 'description',
  value: '',
  source,
}
const summarySet = { field: 'summary', value: summary, source }

function fixture(fields: unknown[] = [clear, summarySet]) {
  const draft = StudentResumeDraftSchema.parse({
    projects: [
      {
        id: 'project-one',
        name: '资料整理助手',
        description: '负责资料整理页面开发',
        summary,
      },
    ],
  })
  const document: StudentResumeDocument = {
    id: '2e048a90-0b32-4b13-a816-c70b18bd4bfb',
    revision: 1,
    createdAt: time,
    updatedAt: time,
    draft,
    metadata: { stage: 'facts_confirmed' },
  }
  // Deliberately bypass ingestion here to test the confirmation boundary itself,
  // including malformed persisted responses from old or custom stores.
  const response = {
    mode: 'model',
    requestId: 'compose-clear-001',
    draftRevision: 1,
    candidateOperation: 'compose_resume' as string | undefined,
    reply: '核对背景清理及保留的职责。',
    status: 'complete',
    warnings: [],
    nextQuestion: null,
    candidates: [
      {
        proposalId: 'clear-project-one',
        collection: 'projects',
        entryId: 'project-one',
        isNewEntry: false,
        fields,
      },
    ],
  }
  const task = {
    taskId: '693a0f37-b3cf-4ded-8cf5-c6210065493b',
    revision: 2,
    createdAt: time,
    updatedAt: time,
    data: {
      schemaVersion: 1,
      draftRevision: 1,
      draftFingerprint: confirmationDraftFingerprint(draft),
      goal: '整理合成项目经历',
      history: [],
      materials: [],
      status: 'needs_review',
      lastRequest: {
        requestId: response.requestId,
        fingerprint: 'a'.repeat(64),
      },
      response,
    },
  } as unknown as StudentResumeTaskDocument
  const accepted = structuredClone(draft)
  accepted.projects[0].description = ''
  const input: StudentResumeConfirmationInput = {
    draft: accepted,
    expectedRevision: 1,
    followUp: {
      kind: 'accept_professional',
      sourceRequestId: response.requestId,
      expectedTaskId: task.taskId,
      expectedTaskRevision: task.revision,
      expectedDocumentId: document.id,
      confirmationId: 'confirm-clear-001',
    },
  }
  return { document, task, response, input }
}

function confirm(state: ReturnType<typeof fixture>) {
  return planStudentResumeConfirmation(state, state.input, {
    modelAvailable: true,
    now: new Date(time),
  })
}

describe('professional description clear confirmation', () => {
  it('applies an explicit clear with unchanged summary context as one review', () => {
    const state = fixture()
    const before = structuredClone(state)
    const result = confirm(state)
    expect(result.document?.draft.projects[0]).toMatchObject({
      description: '',
      summary,
    })
    expect(
      Object.hasOwn(result.result.document.draft.projects[0], 'description')
    ).toBe(true)
    expect(result.document?.revision).toBe(2)
    expect(result.document?.metadata?.stage).toBe('professional')
    expect(result.task?.revision).toBe(3)
    expect(result.task?.data?.response).toBeNull()
    expect(result.task?.data?.confirmations).toHaveLength(1)
    expect(state).toEqual(before)
  })

  it('does not let save_facts authorize a persisted professional clear', () => {
    const state = fixture()
    state.input.followUp.kind = 'save_facts'
    expect(() => confirm(state)).toThrow('student_confirmation_source_invalid')
  })

  it('rejects unknown field operations even when their values are nonempty', () => {
    const state = fixture([{ ...summarySet, operation: 'replace' }])
    state.input.draft = structuredClone(state.document.draft)
    expect(() => confirm(state)).toThrow('student_confirmation_target_invalid')
  })

  it.each([
    { mode: 'model', candidateOperation: undefined },
    { mode: 'model', candidateOperation: 'collect_facts' },
    { mode: 'guided', candidateOperation: 'compose_resume' },
  ])('rejects a clear with persisted origin %j', (origin) => {
    const state = fixture()
    Object.assign(state.response, origin)
    expect(() => confirm(state)).toThrow('student_confirmation_source_invalid')
  })

  it('rejects compose as a clear acceptance action', () => {
    const state = fixture()
    state.input.followUp.kind = 'compose'
    expect(() => confirm(state)).toThrow('student_confirmation_source_invalid')
  })

  it.each([
    ['an implicit empty set', { field: 'description', value: '', source }],
    ['a whitespace set', { field: 'description', value: '  ', source }],
    ['a whitespace clear', { ...clear, value: '  ' }],
    ['a nonempty clear', { ...clear, value: '新背景' }],
    [
      'a clear without value',
      { operation: 'clear', field: 'description', source },
    ],
    ['a summary clear', { ...clear, field: 'summary' }],
    ['an explicit set operation', { ...summarySet, operation: 'set' }],
    ['an unknown operation', { ...summarySet, operation: 'delete' }],
  ])('rejects %s without changing either snapshot', (_, field) => {
    const state = fixture([field, summarySet])
    const before = structuredClone(state)
    expect(() => confirm(state)).toThrow('student_confirmation_target_invalid')
    expect(state).toEqual(before)
  })

  it.each([
    ['clear alone', [clear]],
    ['empty summary', [clear, { ...summarySet, value: '' }]],
    ['duplicate summary', [clear, summarySet, summarySet]],
    ['duplicate clear', [clear, clear, summarySet]],
    [
      'missing quote',
      [{ ...clear, source: { ...source, quote: '' } }, summarySet],
    ],
    [
      'blank quote',
      [{ ...clear, source: { ...source, quote: ' ' } }, summarySet],
    ],
    [
      'a second project source',
      [
        { ...clear, source: { ...source, messageId: 'draft:projects:1' } },
        summarySet,
      ],
    ],
    [
      'a fabricated quote',
      [
        { ...clear, source: { ...source, quote: '不存在的项目事实' } },
        summarySet,
      ],
    ],
    [
      'a summary from another source',
      [
        clear,
        { ...summarySet, source: { ...source, messageId: 'draft:projects:1' } },
      ],
    ],
  ])('rejects invalid review group: %s', (_, fields) => {
    const state = fixture(fields)
    expect(() => confirm(state)).toThrow('student_confirmation_target_invalid')
  })

  it.each(['new-entry', 'missing-entry', 'other-collection'] as const)(
    'rejects clear target %s',
    (kind) => {
      const state = fixture()
      const candidate = state.response.candidates[0]
      if (kind === 'new-entry') {
        candidate.isNewEntry = true
        candidate.entryId = 'new-project'
      } else if (kind === 'missing-entry') candidate.entryId = 'missing-project'
      else candidate.collection = 'internships'
      expect(() => confirm(state)).toThrow(
        'student_confirmation_target_invalid'
      )
    }
  )

  it('retains save_facts compatibility for ordinary legacy candidates without provenance', () => {
    const value = '负责资料整理页面的开发工作。'
    const state = fixture([{ ...summarySet, value }])
    state.response.candidateOperation = undefined
    state.input.followUp.kind = 'save_facts'
    state.input.draft = structuredClone(state.document.draft)
    state.input.draft.projects[0].summary = value
    expect(confirm(state).document?.draft.projects[0]).toMatchObject({
      description: state.document.draft.projects[0].description,
      summary: value,
    })
  })

  it('requires the client draft to be the exact application of the persisted group', () => {
    const state = fixture()
    state.input.draft.projects[0].summary = '客户端夹带的额外职责'
    expect(() => confirm(state)).toThrow('student_confirmation_target_invalid')
    expect(state.document.draft.projects[0].description).not.toBe('')
  })

  it.each([
    'request',
    'document',
    'task',
    'task-revision',
    'draft-revision',
    'fingerprint',
    'busy',
  ] as const)('preserves the %s gate for clear acceptance', (kind) => {
    const state = fixture()
    const data = state.task.data
    if (!data) throw new Error('Missing fixture data')
    if (kind === 'request')
      state.input.followUp.sourceRequestId = 'invented-request'
    else if (kind === 'document')
      state.input.followUp.expectedDocumentId = 'other-document'
    else if (kind === 'task') state.input.followUp.expectedTaskId = 'other-task'
    else if (kind === 'task-revision')
      state.input.followUp.expectedTaskRevision += 1
    else if (kind === 'draft-revision') state.input.expectedRevision += 1
    else if (kind === 'fingerprint') data.draftFingerprint = 'b'.repeat(64)
    else data.status = 'running'
    const before = structuredClone(state)
    expect(() => confirm(state)).toThrow(
      kind === 'request'
        ? 'student_confirmation_source_invalid'
        : 'student_confirmation_conflict'
    )
    expect(state).toEqual(before)
  })

  it('replays once and rejects the same confirmation after a later manual edit', () => {
    const state = fixture()
    const first = confirm(state)
    const accepted = {
      ...state,
      document: first.result.document,
      task: first.result.task,
    }
    const replay = confirm(accepted)
    expect(replay.result.replayed).toBe(true)
    expect(replay.document).toBeUndefined()
    expect(replay.task).toBeUndefined()
    const edited = structuredClone(accepted)
    edited.document.revision += 1
    edited.document.draft.projects[0].summary = '后续手动编辑'
    expect(() => confirm(edited)).toThrow('student_confirmation_conflict')
  })

  it('commits the group atomically, isolates owners and leaves a rejected confirmation unchanged', async () => {
    const state = fixture()
    const stores = createInMemoryStudentResumeConfirmationStores()
    const saved = await stores.documentStore.put(
      'owner-a',
      state.document.draft,
      0
    )
    if (saved.kind !== 'saved' || !state.task.data)
      throw new Error('Fixture save failed')
    const taskSaved = await stores.taskStore.put('owner-a', state.task.data, 0)
    if (taskSaved.kind !== 'saved') throw new Error('Fixture task save failed')
    state.input.followUp.expectedDocumentId = saved.document.id
    state.input.followUp.expectedTaskId = taskSaved.document.taskId
    state.input.followUp.expectedTaskRevision = taskSaved.document.revision
    const read = (owner = 'owner-a') =>
      stores.confirmationStore.transact(owner, (snapshot) => ({
        result: snapshot,
      }))
    const before = await read()
    const rejected = structuredClone(state.input)
    rejected.draft.basics.name = '不得附带写入'
    await expect(
      stores.confirmationStore.transact('owner-a', (snapshot) =>
        planStudentResumeConfirmation(snapshot, rejected, {
          modelAvailable: true,
        })
      )
    ).rejects.toThrow('student_confirmation_target_invalid')
    expect(await read()).toEqual(before)
    await expect(
      stores.confirmationStore.transact('owner-b', (snapshot) =>
        planStudentResumeConfirmation(snapshot, state.input, {
          modelAvailable: true,
        })
      )
    ).rejects.toThrow('student_confirmation_conflict')
    expect(await read('owner-b')).toEqual({ document: null, task: null })
    const accepted = await stores.confirmationStore.transact(
      'owner-a',
      (snapshot) =>
        planStudentResumeConfirmation(snapshot, state.input, {
          modelAvailable: true,
        })
    )
    expect(accepted.document.draft.projects[0]).toMatchObject({
      description: '',
      summary,
    })
    expect(accepted.document.revision).toBe(2)
    expect(accepted.task.revision).toBe(taskSaved.document.revision + 1)
    expect(await read()).toEqual({
      document: accepted.document,
      task: accepted.task,
    })
  })

  it('persists a clear through SQLite reopen and keeps failed validation read-only', async () => {
    const directory = await mkdtemp(
      join(tmpdir(), 'resume-clear-confirmation-')
    )
    const path = join(directory, 'clear.sqlite')
    const opened: SqliteStudentResumeConfirmationStore[] = []
    try {
      const store = await SqliteStudentResumeConfirmationStore.open(path)
      opened.push(store)
      const state = fixture()
      const task = { ...state.task, revision: 1 }
      state.input.followUp.expectedTaskRevision = 1
      const initial = { document: state.document, task }
      await store.transact('owner-a', () => ({ ...initial, result: undefined }))

      const rejected = structuredClone(state.input)
      rejected.followUp.kind = 'save_facts'
      await expect(
        store.transact('owner-a', (snapshot) =>
          planStudentResumeConfirmation(snapshot, rejected, {
            modelAvailable: true,
          })
        )
      ).rejects.toThrow('student_confirmation_source_invalid')
      expect(
        await store.transact('owner-a', (snapshot) => ({ result: snapshot }))
      ).toEqual(initial)
      store.close()

      const reopened = await SqliteStudentResumeConfirmationStore.open(path)
      opened.push(reopened)
      expect(
        await reopened.transact('owner-a', (snapshot) => ({ result: snapshot }))
      ).toEqual(initial)
      const accepted = await reopened.transact('owner-a', (snapshot) =>
        planStudentResumeConfirmation(snapshot, state.input, {
          modelAvailable: true,
        })
      )
      expect(accepted.document.draft.projects[0]).toMatchObject({
        description: '',
        summary,
      })
      expect(accepted.document.revision).toBe(2)
      expect(accepted.task.revision).toBe(2)
      reopened.close()

      const persisted = await SqliteStudentResumeConfirmationStore.open(path)
      opened.push(persisted)
      expect(
        await persisted.transact('owner-a', (snapshot) => ({
          result: snapshot,
        }))
      ).toEqual({ document: accepted.document, task: accepted.task })
      const replay = await persisted.transact('owner-a', (snapshot) =>
        planStudentResumeConfirmation(snapshot, state.input, {
          modelAvailable: true,
        })
      )
      expect(replay.replayed).toBe(true)
      expect(replay.document.revision).toBe(2)
      expect(replay.task.revision).toBe(2)
    } finally {
      for (const store of opened) store.close()
      await rm(directory, { recursive: true, force: true })
    }
  })
})
