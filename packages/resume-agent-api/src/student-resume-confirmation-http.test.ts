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

import { mkdtemp, realpath, rm } from 'node:fs/promises'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createEmptyStudentResumeDraft,
  createOfflineLlmClient,
  type JsonCompletionRequest,
  type LlmClient,
  ResumeTailoringAgent,
  type StudentResumeDraft,
} from '@yamlresume/resume-agent'
import { afterEach, describe, expect, it } from 'vitest'
import { createAgentApiServer, startAgentApiServer } from './server'
import {
  STUDENT_RESUME_COMPOSE_MESSAGE,
  type StudentResumeConfirmationInput,
  type StudentResumeContinuation,
} from './student-resume-confirmation'
import { createInMemoryStudentResumeConfirmationStores } from './student-resume-confirmation-store'
import type { StudentResumeDocument } from './student-resume-store'
import type {
  PersistedStudentResumeResponse,
  StudentResumeTaskView,
} from './student-resume-task'

const servers: Server[] = []
const releases: Array<() => void> = []
const runtimeCloses: Array<() => Promise<void>> = []
const directories: string[] = []
const COLLECT_REQUEST_ID = 'http-collect-facts-001'
const SHORT_FACT = '负责前端页面'
const PROFESSIONAL_SUMMARY = '负责前端页面的开发工作。'

type DocumentView = StudentResumeDocument & {
  continuation?: StudentResumeContinuation | null
}
type TaskView = StudentResumeTaskView & {
  continuation?: StudentResumeContinuation | null
}
type Envelope<T> = { data: T; error?: { code: string } }

async function request<T>(
  base: string,
  path: string,
  method = 'GET',
  body?: unknown
): Promise<{ status: number; body: Envelope<T> }> {
  const response = await fetch(`${base}/v1/resumes/${path}`, {
    method,
    ...(body === undefined
      ? {}
      : {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
  })
  return {
    status: response.status,
    body:
      response.status === 204
        ? { data: undefined as T }
        : ((await response.json()) as Envelope<T>),
  }
}

async function startFixture(
  options: { pauseCompose?: boolean; runtimeDatabasePath?: string } = {}
) {
  const stores = createInMemoryStudentResumeConfirmationStores()
  const calls: JsonCompletionRequest[] = []
  let now = new Date('2026-11-15T00:00:00.000Z')
  let signalCompose: () => void = () => undefined
  let releaseCompose: () => void = () => undefined
  const composeEntered = new Promise<void>((resolve) => {
    signalCompose = resolve
  })
  const composeReleased = new Promise<void>((resolve) => {
    releaseCompose = resolve
  })
  releases.push(releaseCompose)
  const llm: LlmClient = {
    async completeJson<T>(completion) {
      calls.push(completion)
      const composing =
        completion.schemaName === 'StudentResumeProfessionalComposition'
      if (composing) {
        signalCompose()
        if (options.pauseCompose) await composeReleased
      }
      const data =
        completion.schemaName === 'StudentResumeAgentDecision'
          ? {
              kind: 'tool',
              tool: 'collect_facts',
              purpose: '整理用户明确提供的事实',
            }
          : {
              reply: '请核对整理的候选。',
              proposals: [
                {
                  collection: 'basics',
                  entryId: null,
                  fields: composing
                    ? [
                        {
                          field: 'summary',
                          value: PROFESSIONAL_SUMMARY,
                          source: {
                            messageId: 'draft:basics',
                            quote: SHORT_FACT,
                          },
                        },
                      ]
                    : [
                        {
                          field: 'name',
                          value: '林沐',
                          source: {
                            messageId: COLLECT_REQUEST_ID,
                            quote: '林沐',
                          },
                        },
                        {
                          field: 'summary',
                          value: SHORT_FACT,
                          source: {
                            messageId: COLLECT_REQUEST_ID,
                            quote: SHORT_FACT,
                          },
                        },
                      ],
                },
              ],
              nextQuestion: null,
              status: 'complete',
            }
      return {
        data: data as T,
        metadata: {
          provider: 'synthetic',
          model: 'http-confirmation-fixture',
          durationMs: 1,
          attempt: 1,
        },
      }
    },
  }
  const common = {
    agent: new ResumeTailoringAgent(createOfflineLlmClient()),
    studentResumeLlm: llm,
    runtime: { providerMode: 'model' as const },
    now: () => now,
  }
  const runtime = options.runtimeDatabasePath
    ? await startAgentApiServer({
        ...common,
        env: {
          RESUME_AGENT_AUTH_MODE: 'disabled',
          RESUME_AGENT_RUN_STORE: 'memory',
          RESUME_AGENT_STUDENT_RESUME_DB_PATH: options.runtimeDatabasePath,
        },
        port: 0,
        host: '127.0.0.1',
        logger: () => undefined,
      })
    : undefined
  const server =
    runtime?.server ??
    createAgentApiServer({
      ...common,
      studentResumeStore: stores.documentStore,
      studentResumeTaskStore: stores.taskStore,
      studentResumeConfirmationStore: stores.confirmationStore,
    })
  if (runtime) runtimeCloses.push(() => runtime.close())
  else {
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  }
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No address')
  return {
    base: `http://127.0.0.1:${address.port}`,
    ...stores,
    calls,
    composeEntered,
    releaseCompose,
    closeRuntime: () => runtime?.close(),
    expireOperation: () => {
      now = new Date(now.getTime() + 120_001)
    },
  }
}

type Fixture = Awaited<ReturnType<typeof startFixture>>

async function collectFacts(fixture: Fixture) {
  const collected = await request<PersistedStudentResumeResponse>(
    fixture.base,
    'interview',
    'POST',
    {
      requestId: COLLECT_REQUEST_ID,
      draftRevision: 0,
      currentDraft: createEmptyStudentResumeDraft(),
      message: `我叫林沐，${SHORT_FACT}。`,
      recentHistory: [],
      intent: 'agent',
    }
  )
  expect(collected.status).toBe(200)
  expect(collected.body.data).toMatchObject({
    mode: 'model',
    requestId: COLLECT_REQUEST_ID,
    candidateOperation: 'collect_facts',
  })
  expect(collected.body.data.candidates).toHaveLength(1)
  expect((await request(fixture.base, 'current')).body.data).toBeNull()
  const task = (await request<TaskView>(fixture.base, 'task')).body.data
  expect(task.response).toEqual(collected.body.data)
  const draft = createEmptyStudentResumeDraft()
  for (const field of collected.body.data.candidates[0].fields) {
    if (field.field === 'name') draft.basics.name = field.value
    else if (field.field === 'summary') draft.basics.summary = field.value
    else throw new Error(`Unexpected synthetic candidate: ${field.field}`)
  }
  const confirmation: StudentResumeConfirmationInput = {
    draft,
    expectedRevision: 0,
    followUp: {
      kind: 'compose',
      sourceRequestId: collected.body.data.requestId,
      expectedTaskId: task.taskId,
      expectedTaskRevision: task.revision,
      expectedDocumentId: null,
      confirmationId: 'http-confirm-facts-001',
    },
  }
  return { confirmation, task }
}

async function confirmFacts(fixture: Fixture) {
  const collected = await collectFacts(fixture)
  const confirmed = await request<DocumentView>(
    fixture.base,
    'current',
    'PUT',
    collected.confirmation
  )
  expect(confirmed.status).toBe(200)
  const document = confirmed.body.data
  expect(document).toMatchObject({
    revision: 1,
    draft: collected.confirmation.draft,
    metadata: { stage: 'facts_confirmed' },
    continuation: {
      status: 'ready',
      draftRevision: 1,
      sourceRequestId: COLLECT_REQUEST_ID,
      confirmationId: collected.confirmation.followUp.confirmationId,
    },
  })
  expect(document.draft.basics.summary).toBe(SHORT_FACT)
  const continuation = document.continuation
  if (!continuation) throw new Error('Expected ready continuation')
  expect(continuation.documentId).toBe(document.id)
  const composeRequest = {
    continuationId: continuation.id,
    requestId: continuation.requestId,
    draftRevision: document.revision,
    currentDraft: document.draft,
    message: STUDENT_RESUME_COMPOSE_MESSAGE,
    recentHistory: [],
    intent: 'compose',
  }
  return { ...collected, document, continuation, composeRequest }
}

afterEach(async () => {
  while (releases.length) releases.pop()?.()
  while (runtimeCloses.length) await runtimeCloses.pop()?.()
  while (servers.length) {
    const server = servers.pop()
    if (server?.listening) {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
    }
  }
  while (directories.length) {
    const directory = directories.pop()
    if (directory) await rm(directory, { recursive: true, force: true })
  }
})

describe('durable student confirmation HTTP lifecycle', () => {
  it('recovers the same ready continuation after default SQLite runtime shutdown and reopen', async () => {
    const temporaryRoot = await realpath(tmpdir())
    if (process.platform === 'win32' && !/^D:\\/iu.test(temporaryRoot))
      throw new Error(
        'Run with the task env.ps1 so temporary SQLite stays on D:'
      )
    const directory = await mkdtemp(
      join(temporaryRoot, 'confirmation-runtime-')
    )
    directories.push(directory)
    const runtimeDatabasePath = join(directory, 'student-resumes.sqlite')
    const first = await startFixture({ runtimeDatabasePath })
    const confirmed = await confirmFacts(first)
    await first.closeRuntime()

    const second = await startFixture({ runtimeDatabasePath })
    const recovered = await request<DocumentView>(second.base, 'current')
    expect(recovered.status).toBe(200)
    expect(recovered.body.data).toEqual(confirmed.document)
    const task = (await request<TaskView>(second.base, 'task')).body.data
    expect(task.continuation).toEqual(confirmed.continuation)
    expect(task.response).toBeNull()
    expect(second.calls).toHaveLength(0)
    const replayed = await request<DocumentView>(
      second.base,
      'current',
      'PUT',
      confirmed.confirmation
    )
    expect(replayed.status).toBe(200)
    expect(replayed.body.data).toEqual(confirmed.document)
    expect(second.calls).toHaveLength(0)
  })

  it('confirms exact facts once, replays stable compose, and promotes only accepted professional candidates', async () => {
    const fixture = await startFixture()
    const confirmed = await confirmFacts(fixture)
    const taskBeforeReplay = await fixture.taskStore.get('local')
    expect(taskBeforeReplay?.data?.response).toBeNull()
    const callsAfterCollect = fixture.calls.length

    const duplicate = await request<DocumentView>(
      fixture.base,
      'current',
      'PUT',
      confirmed.confirmation
    )
    expect(duplicate.status).toBe(200)
    expect(duplicate.body.data).toEqual(confirmed.document)
    expect(await fixture.taskStore.get('local')).toEqual(taskBeforeReplay)
    expect(fixture.calls).toHaveLength(callsAfterCollect)
    expect(
      (await request<TaskView>(fixture.base, 'task')).body.data.continuation
    ).toEqual(confirmed.continuation)

    const composed = await request<PersistedStudentResumeResponse>(
      fixture.base,
      'interview',
      'POST',
      confirmed.composeRequest
    )
    expect(composed.status).toBe(200)
    expect(composed.body.data).toMatchObject({
      requestId: confirmed.continuation.requestId,
      candidateOperation: 'compose_resume',
      candidates: [{ fields: [{ value: PROFESSIONAL_SUMMARY }] }],
    })
    expect(fixture.calls).toHaveLength(callsAfterCollect + 1)
    const review = (await request<TaskView>(fixture.base, 'task')).body.data
    expect(review.continuation).toMatchObject({ status: 'needs_review' })
    expect((await fixture.documentStore.get('local'))?.draft).toEqual(
      confirmed.document.draft
    )
    const replay = await request<PersistedStudentResumeResponse>(
      fixture.base,
      'interview',
      'POST',
      confirmed.composeRequest
    )
    expect(replay.status).toBe(200)
    expect(replay.body.data).toEqual(composed.body.data)
    expect(fixture.calls).toHaveLength(callsAfterCollect + 1)

    const professionalDraft: StudentResumeDraft = structuredClone(
      confirmed.document.draft
    )
    professionalDraft.basics.summary =
      composed.body.data.candidates[0].fields[0].value
    const accept: StudentResumeConfirmationInput = {
      draft: professionalDraft,
      expectedRevision: confirmed.document.revision,
      followUp: {
        kind: 'accept_professional',
        sourceRequestId: composed.body.data.requestId,
        expectedDocumentId: confirmed.document.id,
        expectedTaskId: review.taskId,
        expectedTaskRevision: review.revision,
        confirmationId: 'http-confirm-professional-001',
      },
    }
    const accepted = await request<DocumentView>(
      fixture.base,
      'current',
      'PUT',
      accept
    )
    expect(accepted.status).toBe(200)
    expect(accepted.body.data).toMatchObject({
      id: confirmed.document.id,
      revision: 2,
      draft: professionalDraft,
      metadata: { stage: 'professional' },
      continuation: { id: confirmed.continuation.id, status: 'completed' },
    })
    const acceptedAgain = await request<DocumentView>(
      fixture.base,
      'current',
      'PUT',
      accept
    )
    expect(acceptedAgain.status).toBe(200)
    expect(acceptedAgain.body.data).toEqual(accepted.body.data)
    expect(fixture.calls).toHaveLength(callsAfterCollect + 1)
    expect((await fixture.taskStore.get('local'))?.data?.response).toBeNull()
  })

  it('rejects a claimed professional origin and an unpersisted source without saving facts', async () => {
    const fixture = await startFixture()
    const { confirmation, task } = await collectFacts(fixture)
    for (const followUp of [
      { ...confirmation.followUp, kind: 'accept_professional' },
      { ...confirmation.followUp, sourceRequestId: 'client-invented-response' },
    ]) {
      const forged = await request<DocumentView>(
        fixture.base,
        'current',
        'PUT',
        {
          ...confirmation,
          followUp,
        }
      )
      expect(forged.status).toBe(409)
      expect(forged.body.error?.code).toBe(
        'student_confirmation_source_invalid'
      )
      expect(await fixture.documentStore.get('local')).toBeNull()
      expect((await request<TaskView>(fixture.base, 'task')).body.data).toEqual(
        task
      )
    }
    expect(fixture.calls).toHaveLength(2)
  })

  it.each(['edit', 'clear'] as const)(
    'invalidates old confirmation and compose after a manual %s',
    async (action) => {
      const fixture = await startFixture()
      const confirmed = await confirmFacts(fixture)
      const callsBefore = fixture.calls.length
      if (action === 'edit') {
        const edited = structuredClone(confirmed.document.draft)
        edited.basics.headline = '用户手动补充的求职方向'
        const saved = await request<DocumentView>(
          fixture.base,
          'current',
          'PUT',
          { draft: edited, expectedRevision: confirmed.document.revision }
        )
        expect(saved.status).toBe(200)
        expect(saved.body.data.metadata?.stage).toBe('facts_confirmed')
        expect(
          (await request<TaskView>(fixture.base, 'task')).body.data.continuation
        ).toMatchObject({ status: 'stale' })
      } else {
        expect((await request(fixture.base, 'current', 'DELETE')).status).toBe(
          204
        )
        expect((await request(fixture.base, 'task')).body.data).toBeNull()
      }
      const staleConfirmation = await request(
        fixture.base,
        'current',
        'PUT',
        confirmed.confirmation
      )
      expect(staleConfirmation.status).toBe(409)
      const staleCompose = await request(
        fixture.base,
        'interview',
        'POST',
        confirmed.composeRequest
      )
      expect(staleCompose.status).toBe(409)
      expect(fixture.calls).toHaveLength(callsBefore)
      expect((await fixture.documentStore.get('local'))?.revision ?? 0).toBe(
        action === 'edit' ? 2 : 0
      )
    }
  )

  it('admits one concurrent compose and returns busy for a duplicate in flight', async () => {
    const fixture = await startFixture({ pauseCompose: true })
    const confirmed = await confirmFacts(fixture)
    const callsBefore = fixture.calls.length
    const pending = request<PersistedStudentResumeResponse>(
      fixture.base,
      'interview',
      'POST',
      confirmed.composeRequest
    )
    await Promise.race([
      fixture.composeEntered,
      pending.then((result) => {
        throw new Error(
          `Compose ended before the model: ${result.status} ${result.body.error?.code}`
        )
      }),
    ])
    try {
      expect(
        (await request<TaskView>(fixture.base, 'task')).body.data.continuation
      ).toMatchObject({ status: 'running' })
      const duplicate = await request(
        fixture.base,
        'interview',
        'POST',
        confirmed.composeRequest
      )
      expect(duplicate.status).toBe(409)
      expect(duplicate.body.error?.code).toBe('student_task_busy')
      expect(fixture.calls).toHaveLength(callsBefore + 1)
    } finally {
      fixture.releaseCompose()
    }
    expect((await pending).status).toBe(200)
  })

  it('shows expired dispatched work as unknown and refuses automatic same-id redispatch', async () => {
    const fixture = await startFixture({ pauseCompose: true })
    const confirmed = await confirmFacts(fixture)
    const callsBefore = fixture.calls.length
    const pending = request(
      fixture.base,
      'interview',
      'POST',
      confirmed.composeRequest
    )
    await Promise.race([
      fixture.composeEntered,
      pending.then((result) => {
        throw new Error(
          `Compose ended before the model: ${result.status} ${result.body.error?.code}`
        )
      }),
    ])
    fixture.expireOperation()
    try {
      expect(
        (await request<TaskView>(fixture.base, 'task')).body.data.continuation
      ).toMatchObject({ status: 'unknown' })
      const retry = await request(
        fixture.base,
        'interview',
        'POST',
        confirmed.composeRequest
      )
      expect(retry.status).toBe(409)
      expect(fixture.calls).toHaveLength(callsBefore + 1)
    } finally {
      fixture.releaseCompose()
    }
    expect((await pending).status).toBe(409)
    expect((await fixture.taskStore.get('local'))?.data?.response).toBeNull()
    expect(
      (await request<TaskView>(fixture.base, 'task')).body.data.continuation
    ).toMatchObject({ status: 'unknown' })
    const lateRetry = await request(
      fixture.base,
      'interview',
      'POST',
      confirmed.composeRequest
    )
    expect(lateRetry.status).toBe(409)
    expect(lateRetry.body.error?.code).toBe('student_task_retry_required')
    expect(fixture.calls).toHaveLength(callsBefore + 1)
    expect((await fixture.documentStore.get('local'))?.draft).toEqual(
      confirmed.document.draft
    )
  })
})
