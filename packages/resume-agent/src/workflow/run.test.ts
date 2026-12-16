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

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'
import { stringify } from 'yaml'

import type { LlmClient } from '@/contracts'
import { LlmRequestError } from '@/llm/openai-compatible'
import { renderOdtDocument } from '@/rendering/odt'
import { DraftValidationError } from '@/validation/resume'
import { ResumeTailoringAgent } from '@/workflow/agent'
import {
  type ClaimedRunTask,
  type ClaimRunTaskOptions,
  type DurableRunStore,
  InMemoryRunStore,
  type RenewRunTaskLeaseOptions,
  ResumeAgentRunService,
  type RunTask,
  type RunTaskClaimIdentity,
  type StoredResumeAgentRun,
  type TaskFencedRunUpdateResult,
} from '@/workflow/run'
import { SqliteRunStore } from '@/workflow/sqlite-run-store'

const candidate = {
  content: {
    basics: { name: 'Ada Lovelace', email: 'ada@example.com' },
    education: [],
  },
  layouts: [
    { engine: 'latex', template: 'jake' },
    { engine: 'html', template: 'calm' },
  ],
}

function fakeAgent(): ResumeTailoringAgent {
  const responses = [
    {
      targetTitle: 'TypeScript Engineer',
      seniority: 'junior',
      summary: 'TypeScript engineer',
      requirements: [],
      keywords: [],
    },
    { resume: candidate, selectedEvidenceIds: [], questions: [], notes: [] },
  ]
  const llm: LlmClient = {
    async completeJson() {
      return {
        data: responses.shift(),
        metadata: {
          provider: 'fake',
          model: 'fake-model',
          durationMs: 1,
          attempt: 1,
        },
      }
    },
  }
  return new ResumeTailoringAgent(llm)
}

function questionAgent(): ResumeTailoringAgent {
  const llm: LlmClient = {
    async completeJson<T>() {
      return {
        data: {
          resume: candidate,
          sourceArtifactIds: ['candidate-source'],
          questions: [
            {
              field: 'content.basics.name',
              question: 'What is your full name?',
              reason: 'The source name must be confirmed.',
              severity: 'blocking',
            },
          ],
          warnings: [],
        } as T,
        metadata: {
          provider: 'fake',
          model: 'fake-model',
          durationMs: 1,
          attempt: 1,
        },
      }
    },
  }
  return new ResumeTailoringAgent(llm)
}

async function createFileAnswerFixture(runId: string) {
  const tasks: Array<() => Promise<void>> = []
  const store = new InMemoryRunStore()
  let modelCalls = 0
  const llm: LlmClient = {
    async completeJson<T>() {
      modelCalls += 1
      const data =
        modelCalls === 1
          ? {
              resume: candidate,
              sourceArtifactIds: ['candidate-source'],
              questions: [
                {
                  field: 'content.basics.name',
                  question: 'Which file contains your full legal name?',
                  reason: 'The extracted material never stated it.',
                  severity: 'blocking',
                  control: {
                    type: 'file',
                    acceptedMediaTypes: ['text/plain', 'application/pdf'],
                    maxFiles: 2,
                  },
                },
              ],
              warnings: [],
            }
          : {
              resume: candidate,
              sourceArtifactIds: ['candidate-source', 'answer-file-1'],
              questions: [],
              warnings: [],
            }
      return {
        data: data as T,
        metadata: {
          provider: 'fake',
          model: 'fake-model',
          durationMs: 1,
          attempt: 1,
        },
      }
    },
  }
  const service = new ResumeAgentRunService(new ResumeTailoringAgent(llm), {
    store,
    idFactory: () => runId,
    schedule: (task) => tasks.push(task),
  })
  await service.start({
    jobDescription: 'We need a TypeScript Engineer.',
    candidate: {
      files: [
        {
          id: 'candidate-source',
          filename: 'candidate.txt',
          mediaType: 'text/plain',
          text: 'Candidate material without a legal name.',
        },
      ],
    },
  })
  await tasks[0]?.()
  return { service, store, tasks, modelCalls: () => modelCalls }
}

async function pendingInteractionId(
  service: ResumeAgentRunService,
  runId: string
): Promise<string> {
  const run = await service.get(runId)
  const id = run?.interactions?.[0]?.id
  if (!id) throw new Error(`Run ${runId} is not waiting for input`)
  return id
}

class ContendedRunStore extends InMemoryRunStore {
  successfulCompareAndSets = 0
  private blockedReads = 0
  private barrier: Promise<void> = Promise.resolve()
  private releaseBarrier: (() => void) | undefined

  blockNextGets(count: number): void {
    this.blockedReads = count
    this.barrier = new Promise<void>((resolve) => {
      this.releaseBarrier = resolve
    })
  }

  resetSuccessfulCompareAndSets(): void {
    this.successfulCompareAndSets = 0
  }

  override async get(id: string): Promise<StoredResumeAgentRun | undefined> {
    const run = await super.get(id)
    if (this.blockedReads > 0) {
      this.blockedReads -= 1
      if (this.blockedReads === 0) this.releaseBarrier?.()
      await this.barrier
    }
    return run
  }

  override async compareAndSet(run: StoredResumeAgentRun): Promise<boolean> {
    const updated = await super.compareAndSet(run)
    if (updated) this.successfulCompareAndSets += 1
    return updated
  }
}

function storedRun(id: string): StoredResumeAgentRun {
  return {
    revision: 0,
    snapshot: {
      id,
      status: 'queued',
      createdAt: '2026-09-16T12:00:00.000Z',
      updatedAt: '2026-09-16T12:00:00.000Z',
    },
  }
}

class CountingDurableRunStore
  extends InMemoryRunStore
  implements DurableRunStore
{
  readonly tasks: RunTask[] = []

  async createWithTask(
    run: StoredResumeAgentRun,
    task: RunTask
  ): Promise<boolean> {
    const created = await this.create(run)
    if (created) this.tasks.push(structuredClone(task))
    return created
  }

  async compareAndSetWithTask(
    run: StoredResumeAgentRun,
    _task: RunTask
  ): Promise<boolean> {
    return this.compareAndSet(run)
  }

  async claimNextTask(
    _options: ClaimRunTaskOptions
  ): Promise<ClaimedRunTask | undefined> {
    return undefined
  }

  async renewTaskLease(
    _options: RenewRunTaskLeaseOptions
  ): Promise<ClaimedRunTask | undefined> {
    return undefined
  }

  async compareAndSetForTask(
    _run: StoredResumeAgentRun,
    _claim: RunTaskClaimIdentity,
    _now: Date
  ): Promise<TaskFencedRunUpdateResult> {
    return 'updated'
  }

  async acknowledgeTask(
    _taskId: string,
    _leaseOwner: string,
    _attempt: number
  ): Promise<boolean> {
    return true
  }

  async releaseTask(
    _taskId: string,
    _leaseOwner: string,
    _attempt: number,
    _availableAt?: Date
  ): Promise<boolean> {
    return true
  }
}

function failingPrepareAgent(error: Error): ResumeTailoringAgent {
  return {
    async prepare() {
      throw error
    },
    async complete() {
      throw new Error('complete should not run after prepare fails')
    },
  } as unknown as ResumeTailoringAgent
}

describe('InMemoryRunStore', () => {
  it('deletes only terminal runs and prevents late CAS or ID reuse', async () => {
    const store = new InMemoryRunStore()
    const queued = storedRun('run-delete-queued')
    const completed = {
      ...storedRun('run-delete-completed'),
      snapshot: {
        ...storedRun('run-delete-completed').snapshot,
        status: 'completed' as const,
      },
    }
    const staleWriter = structuredClone(completed)

    expect(await store.create(queued)).toBe(true)
    expect(await store.deleteTerminalRun(queued.snapshot.id)).toBe(
      'not_deletable'
    )
    expect(await store.create(completed)).toBe(true)
    expect(await store.deleteTerminalRun(completed.snapshot.id)).toBe('deleted')
    expect(await store.get(completed.snapshot.id)).toBeUndefined()
    expect(await store.compareAndSet(staleWriter)).toBe(false)
    expect(await store.create(completed)).toBe(false)
    expect(await store.deleteTerminalRun('unknown-run')).toBe('not_found')
  })

  it('creates a run only when its ID does not exist', async () => {
    const store = new InMemoryRunStore()
    const first = storedRun('run-create')

    expect(await store.create(first)).toBe(true)
    expect(
      await store.create({
        ...first,
        snapshot: { ...first.snapshot, status: 'failed' },
      })
    ).toBe(false)
    expect(await store.get('run-create')).toEqual(first)

    const invalidInitialRevision = {
      ...storedRun('run-invalid-initial-revision'),
      revision: 1,
    }
    expect(await store.create(invalidInitialRevision)).toBe(false)
    expect(await store.get('run-invalid-initial-revision')).toBeUndefined()
  })

  it('atomically updates a matching revision and increments it', async () => {
    const store = new InMemoryRunStore()
    const first = storedRun('run-cas-match')
    await store.create(first)

    expect(
      await store.compareAndSet({
        ...first,
        snapshot: { ...first.snapshot, status: 'ingesting_inputs' },
      })
    ).toBe(true)
    expect(await store.get('run-cas-match')).toEqual({
      ...first,
      revision: 1,
      snapshot: { ...first.snapshot, status: 'ingesting_inputs' },
    })
  })

  it('rejects a stale revision without changing the stored run', async () => {
    const store = new InMemoryRunStore()
    const stale = storedRun('run-cas-stale')
    await store.create(stale)
    await store.compareAndSet({
      ...stale,
      snapshot: { ...stale.snapshot, status: 'ingesting_inputs' },
    })
    const winner = await store.get('run-cas-stale')

    expect(
      await store.compareAndSet({
        ...stale,
        snapshot: { ...stale.snapshot, status: 'failed' },
      })
    ).toBe(false)
    expect(await store.get('run-cas-stale')).toEqual(winner)
  })

  it('isolates create, compare-and-set, and get values by cloning', async () => {
    const store = new InMemoryRunStore()
    const created = storedRun('run-clone')
    await store.create(created)
    created.snapshot.status = 'failed'

    const firstRead = await store.get('run-clone')
    expect(firstRead?.snapshot.status).toBe('queued')
    if (!firstRead) throw new Error('Expected stored run')
    firstRead.snapshot.status = 'failed'
    expect((await store.get('run-clone'))?.snapshot.status).toBe('queued')

    const update = await store.get('run-clone')
    if (!update) throw new Error('Expected stored run')
    update.snapshot.status = 'ingesting_inputs'
    await store.compareAndSet(update)
    update.snapshot.status = 'failed'

    expect(await store.get('run-clone')).toEqual({
      ...storedRun('run-clone'),
      revision: 1,
      snapshot: {
        ...storedRun('run-clone').snapshot,
        status: 'ingesting_inputs',
      },
    })
  })
})

describe('ResumeAgentRunService', () => {
  it('keeps the revision and trusted workflow data out of public runs', async () => {
    const tasks: Array<() => Promise<void>> = []
    const store = new InMemoryRunStore()
    const service = new ResumeAgentRunService(fakeAgent(), {
      store,
      idFactory: () => 'run-private-state',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription: 'Private job description',
      candidate: { resume: candidate },
    })

    const stored = await store.get('run-private-state')
    expect(stored?.revision).toBe(0)
    expect(stored?.request?.jobDescription).toBe('Private job description')
    expect(await service.get('run-private-state')).toEqual(stored?.snapshot)
    expect(await service.get('run-private-state')).not.toHaveProperty(
      'revision'
    )
    expect(await service.get('run-private-state')).not.toHaveProperty('request')
    expect(await service.get('run-private-state')).not.toHaveProperty(
      'checkpoint'
    )
    expect(await service.get('run-private-state')).not.toHaveProperty(
      'answerReceipts'
    )
  })

  it('returns a queued run before executing it to completion', async () => {
    const tasks: Array<() => Promise<void>> = []
    const service = new ResumeAgentRunService(fakeAgent(), {
      store: new InMemoryRunStore(),
      idFactory: () => 'run-1',
      now: () => new Date('2026-09-16T12:00:00.000Z'),
      schedule: (task) => tasks.push(task),
    })

    const created = await service.start({
      jobDescription:
        'We need a TypeScript Engineer to build reliable systems.',
      candidate: { resume: candidate },
    })

    expect(created).toEqual({
      id: 'run-1',
      status: 'queued',
      createdAt: '2026-09-16T12:00:00.000Z',
      updatedAt: '2026-09-16T12:00:00.000Z',
    })
    expect(tasks).toHaveLength(1)

    await tasks[0]?.()

    const completed = await service.get('run-1')
    expect(completed?.status).toBe('completed')
    expect(completed?.result?.jobSpec.targetTitle).toBe('TypeScript Engineer')
  })

  it('creates one task and schedules once for concurrent same-request starts', async () => {
    const scheduled: Array<() => Promise<void>> = []
    const store = new CountingDurableRunStore()
    const service = new ResumeAgentRunService(fakeAgent(), {
      store,
      schedule: (task) => scheduled.push(task),
    })
    const request = {
      jobDescription:
        'We need a TypeScript Engineer to build reliable systems.',
      candidate: { resume: candidate },
    }

    const [first, retry] = await Promise.all([
      service.start(request, { runId: 'reserved-job-run' }),
      service.start(request, { runId: 'reserved-job-run' }),
    ])

    expect(first).toEqual(retry)
    expect(first.id).toBe('reserved-job-run')
    expect(store.tasks).toHaveLength(1)
    expect(scheduled).toHaveLength(1)
  })

  it('rejects a pre-reserved Run ID when its request does not match', async () => {
    const service = new ResumeAgentRunService(fakeAgent(), {
      store: new InMemoryRunStore(),
      schedule: () => undefined,
    })
    const request = {
      jobDescription:
        'We need a TypeScript Engineer to build reliable systems.',
      candidate: { resume: candidate },
    }
    await service.start(request, { runId: 'reserved-mismatched-run' })

    await expect(
      service.start(
        {
          ...request,
          jobDescription:
            'We need a Python Engineer to build reliable systems.',
        },
        { runId: 'reserved-mismatched-run' }
      )
    ).rejects.toMatchObject({
      code: 'run_start_conflict',
      reason: 'request_mismatch',
    })
  })

  it('distinguishes a deleted and tombstoned Run ID from a request conflict', async () => {
    const store = new InMemoryRunStore()
    const request = {
      jobDescription:
        'We need a TypeScript Engineer to build reliable systems.',
      candidate: { resume: candidate },
    }
    const terminal = {
      ...storedRun('reserved-deleted-run'),
      snapshot: {
        ...storedRun('reserved-deleted-run').snapshot,
        status: 'completed' as const,
      },
      request,
    }
    expect(await store.create(terminal)).toBe(true)
    expect(await store.deleteTerminalRun(terminal.snapshot.id)).toBe('deleted')
    const service = new ResumeAgentRunService(fakeAgent(), {
      store,
      schedule: () => undefined,
    })

    await expect(
      service.start(request, { runId: terminal.snapshot.id })
    ).rejects.toMatchObject({
      code: 'run_start_conflict',
      reason: 'id_reserved',
    })
  })

  it('completes an asynchronous run with an ODT job file', async () => {
    const tasks: Array<() => Promise<void>> = []
    const service = new ResumeAgentRunService(fakeAgent(), {
      idFactory: () => 'run-odt-job',
      schedule: (task) => tasks.push(task),
    })
    const jobOdt = renderOdtDocument({
      title: 'Platform Engineer Role',
      headline: '',
      contacts: [],
      summaryHeading: 'Requirements',
      summary: ['Build reliable TypeScript systems.'],
      sections: [],
    })

    await service.start({
      jobFiles: [
        {
          filename: 'role.odt',
          contentBase64: jobOdt.toString('base64'),
        },
      ],
      candidate: { resume: candidate },
    })
    await tasks[0]?.()

    const completed = await service.get('run-odt-job')
    expect(completed?.status).toBe('completed')
    expect(completed?.result?.jobSpec.targetTitle).toBe('TypeScript Engineer')
  })

  it('stores a safe failure when durable provider retry is unavailable', async () => {
    const tasks: Array<() => Promise<void>> = []
    const llm: LlmClient = {
      async completeJson() {
        throw new LlmRequestError('Secret Company and private resume content', {
          reason: 'network_error',
          retryable: true,
        })
      },
    }
    const service = new ResumeAgentRunService(new ResumeTailoringAgent(llm), {
      idFactory: () => 'run-failed',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription:
        'Secret Company needs a TypeScript Engineer for private systems.',
      candidate: { resume: candidate },
    })
    await tasks[0]?.()

    const failed = await service.get('run-failed')
    expect(failed?.status).toBe('failed')
    expect(failed?.error).toEqual({
      code: 'agent_run_failed',
      message: 'The resume tailoring run failed.',
    })
    expect(JSON.stringify(failed)).not.toContain('Secret Company')
    expect(JSON.stringify(failed)).not.toContain('private resume content')
  })

  it('reports candidate validation failure without echoing candidate contents', async () => {
    const tasks: Array<() => Promise<void>> = []
    const privateMarker = 'PRIVATE_CANDIDATE_SCHEMA_BODY_90817'
    const invalidCandidate = {
      content: {
        ...candidate.content,
        basics: { ...candidate.content.basics, summary: privateMarker },
        projects: [{ name: 'Local API Workbench', description: privateMarker }],
      },
      layouts: candidate.layouts,
    }
    const llm: LlmClient = {
      async completeJson() {
        throw new Error('The candidate should fail before a model call')
      },
    }
    const service = new ResumeAgentRunService(new ResumeTailoringAgent(llm), {
      idFactory: () => 'run-candidate-schema-invalid',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription: 'A TypeScript engineer builds reliable systems.',
      candidate: { resume: invalidCandidate },
    })
    await tasks[0]?.()

    const failed = await service.get('run-candidate-schema-invalid')
    expect(failed?.status).toBe('failed')
    expect(failed?.error).toEqual({
      code: 'candidate_input_invalid',
      message: '候选人材料不符合简历必填结构，请检查必填字段后重试。',
    })
    expect(JSON.stringify(failed)).not.toContain(privateMarker)
    expect(JSON.stringify(failed)).not.toContain('startDate is required')
  })

  it('reports draft validation failure without echoing model output', async () => {
    const tasks: Array<() => Promise<void>> = []
    const privateMarker = 'PRIVATE_MODEL_COMPLETION_BODY_73041'
    const service = new ResumeAgentRunService(
      failingPrepareAgent(
        new DraftValidationError(`Generated output contains ${privateMarker}`, {
          code: 'draft_immutable_fact_changed',
          path: 'content.projects.0.startDate',
        })
      ),
      {
        idFactory: () => 'run-draft-validation-failed',
        schedule: (task) => tasks.push(task),
      }
    )

    await service.start({
      jobDescription: 'A TypeScript engineer builds reliable systems.',
      candidate: { resume: candidate },
    })
    await tasks[0]?.()

    const failed = await service.get('run-draft-validation-failed')
    expect(failed?.status).toBe('failed')
    expect(failed?.error).toEqual({
      code: 'draft_validation_failed',
      message: '生成草稿未通过结构或事实校验，请核对材料后重试。',
    })
    expect(JSON.stringify(failed)).not.toContain(privateMarker)
    expect(JSON.stringify(failed)).not.toContain('content.projects.0.startDate')
  })

  it('preserves a stable input failure on an asynchronous run', async () => {
    const tasks: Array<() => Promise<void>> = []
    const privateMarker = 'PRIVATE_ASYNC_CANDIDATE_61932'
    const service = new ResumeAgentRunService(fakeAgent(), {
      idFactory: () => 'run-invalid-file',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription:
        'We need a TypeScript Engineer to build reliable systems.',
      candidate: {
        files: [
          {
            filename: 'candidate.txt',
            mediaType: 'text/plain',
            contentBase64: Buffer.from(
              `%PDF-1.7\n${privateMarker}`,
              'utf8'
            ).toString('base64'),
          },
        ],
      },
    })
    await tasks[0]?.()

    const failed = await service.get('run-invalid-file')
    expect(failed?.status).toBe('failed')
    expect(failed?.error).toEqual({
      code: 'file_type_mismatch',
      message: 'File type does not match its content.',
    })
    expect(JSON.stringify(failed)).not.toContain(privateMarker)
  })

  it('preserves a private-safe ODT failure on an asynchronous run', async () => {
    const tasks: Array<() => Promise<void>> = []
    const privateMarker = 'PRIVATE_ASYNC_ODT_CANDIDATE_38614'
    const odt = renderOdtDocument({
      title: privateMarker,
      headline: 'Platform Engineer',
      contacts: [],
      summaryHeading: 'Summary',
      summary: ['Builds reliable systems.'],
      sections: [],
    })
    const corrupted = Buffer.from(odt)
    const markerOffset = corrupted.indexOf(privateMarker)
    expect(markerOffset).toBeGreaterThan(0)
    corrupted[markerOffset] = (corrupted[markerOffset] ?? 0) ^ 0x01
    const service = new ResumeAgentRunService(fakeAgent(), {
      idFactory: () => 'run-invalid-odt',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription:
        'We need a TypeScript Engineer to build reliable systems.',
      candidate: {
        files: [
          {
            filename: 'candidate.odt',
            contentBase64: corrupted.toString('base64'),
          },
        ],
      },
    })
    await tasks[0]?.()

    const failed = await service.get('run-invalid-odt')
    expect(failed?.status).toBe('failed')
    expect(failed?.error).toEqual({
      code: 'corrupt_document',
      message: 'Document archive is invalid or unsupported.',
    })
    expect(JSON.stringify(failed)).not.toContain(privateMarker)
  })

  it('publishes the current stage while a run is still executing', async () => {
    const tasks: Array<() => Promise<void>> = []
    let resolveJobAnalysis: ((value: unknown) => void) | undefined
    const pendingJobAnalysis = new Promise<unknown>((resolve) => {
      resolveJobAnalysis = resolve
    })
    let modelCall = 0
    const llm: LlmClient = {
      async completeJson<T>() {
        modelCall += 1
        const data =
          modelCall === 1
            ? await pendingJobAnalysis
            : {
                resume: candidate,
                selectedEvidenceIds: [],
                questions: [],
                notes: [],
              }
        return {
          data: data as T,
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const service = new ResumeAgentRunService(new ResumeTailoringAgent(llm), {
      idFactory: () => 'run-progress',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription:
        'We need a TypeScript Engineer to build reliable systems.',
      candidate: { resume: candidate },
    })
    const execution = tasks[0]?.()
    await new Promise<void>((resolve) => setImmediate(resolve))

    expect((await service.get('run-progress'))?.status).toBe('analyzing_jd')

    resolveJobAnalysis?.({
      targetTitle: 'TypeScript Engineer',
      seniority: 'junior',
      summary: 'TypeScript engineer',
      requirements: [],
      keywords: [],
    })
    await execution

    expect((await service.get('run-progress'))?.status).toBe('completed')
  })

  it('pauses with one focused interaction when normalization needs input', async () => {
    const tasks: Array<() => Promise<void>> = []
    let modelCalls = 0
    const llm: LlmClient = {
      async completeJson<T>() {
        modelCalls += 1
        return {
          data: {
            resume: candidate,
            sourceArtifactIds: ['candidate-source'],
            questions: [
              {
                field: 'content.basics.name',
                question: 'What is your full name?',
                reason: 'The source document did not contain a reliable name.',
                severity: 'blocking',
              },
              {
                field: 'content.basics.headline',
                question: 'What professional headline do you prefer?',
                reason: 'A headline helps position the resume.',
                severity: 'important',
              },
            ],
            warnings: [],
          } as T,
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const service = new ResumeAgentRunService(new ResumeTailoringAgent(llm), {
      idFactory: () => 'run-needs-input',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription:
        'We need a TypeScript Engineer to build reliable systems.',
      candidate: {
        resume: candidate,
        files: [
          {
            id: 'candidate-source',
            filename: 'candidate.txt',
            mediaType: 'text/plain',
            text: 'Candidate profile without a reliable name.',
          },
        ],
      },
    })
    await tasks[0]?.()

    const paused = await service.get('run-needs-input')
    expect(paused?.status).toBe('needs_input')
    expect(paused?.interactions).toEqual([
      expect.objectContaining({
        id: expect.stringMatching(/^question:[0-9a-f]{12}$/),
        field: 'content.basics.name',
        control: expect.objectContaining({ type: 'text' }),
      }),
    ])
    expect(modelCalls).toBe(1)
    expect(JSON.stringify(paused)).not.toContain('Candidate profile without')

    const nextQuestion = await service.answer('run-needs-input', {
      interactionId: paused?.interactions?.[0]?.id as string,
      idempotencyKey: 'answer-first-question',
      value: 'Ada Lovelace',
    })
    expect(nextQuestion.status).toBe('needs_input')
    expect(nextQuestion.interactions?.[0]?.id).toMatch(
      /^question:[0-9a-f]{12}$/
    )
    expect(tasks).toHaveLength(1)
    expect(modelCalls).toBe(1)
  })

  it('pauses on a material fact conflict and resumes after the answer', async () => {
    // Two structured materials contradict each other. The merge is
    // deterministic, so no model call is needed to notice the conflict; the
    // run must pause before tailoring and accept the chosen value verbatim.
    const tasks: Array<() => Promise<void>> = []
    const store = new InMemoryRunStore()
    let modelCalls = 0
    const llm: LlmClient = {
      async completeJson() {
        modelCalls += 1
        throw new Error('A structured merge must not call the model')
      },
    }
    const service = new ResumeAgentRunService(new ResumeTailoringAgent(llm), {
      store,
      idFactory: () => 'run-material-conflict',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription: 'We need a TypeScript Engineer.',
      candidate: {
        files: [
          {
            id: 'first-profile',
            filename: 'first.yaml',
            mediaType: 'application/yaml',
            text: stringify({
              content: {
                basics: { name: 'Ada Lovelace', phone: '+44 20 7946 0001' },
                education: [],
              },
            }),
          },
          {
            id: 'second-profile',
            filename: 'second.yaml',
            mediaType: 'application/yaml',
            text: stringify({
              content: {
                basics: { name: 'Ada Lovelace', phone: '+44 20 7946 0002' },
                education: [],
              },
            }),
          },
        ],
      },
    })
    await tasks[0]?.()

    const paused = await service.get('run-material-conflict')
    expect(paused?.status).toBe('needs_input')
    const interactionId = paused?.interactions?.[0]?.id
    expect(interactionId).toMatch(
      /^conflict:content\.basics\.phone:[0-9a-f]{12}$/
    )
    expect(paused?.interactions).toEqual([
      expect.objectContaining({
        id: interactionId,
        field: 'content.basics.phone',
        severity: 'blocking',
        control: expect.objectContaining({ type: 'single_choice' }),
      }),
    ])
    expect(modelCalls).toBe(0)

    const resumed = await service.answer('run-material-conflict', {
      interactionId: interactionId as string,
      idempotencyKey: 'answer-material-conflict',
      value: '+44 20 7946 0002',
    })
    expect(resumed.status).toBe('analyzing_jd')
    expect(resumed.interactions).toBeUndefined()
    // The answered run is scheduled again for job analysis.
    expect(tasks).toHaveLength(2)

    // The confirmed choice is persisted with the checkpoint so re-ingestion
    // can re-apply it instead of asking the same question again.
    const stored = await store.get('run-material-conflict')
    expect(stored?.checkpoint?.materialDecisions).toEqual([
      {
        id: interactionId,
        field: 'content.basics.phone',
        value: '+44 20 7946 0002',
      },
    ])
  })

  it('re-ingests files answered through a file interaction', async () => {
    // A `file` answer is not a field patch: the uploaded binaries are
    // ingested, the candidate is re-normalized from the full material set,
    // and the run resumes from the re-normalization — either pausing again
    // with fresh questions or continuing to job analysis.
    const tasks: Array<() => Promise<void>> = []
    const store = new InMemoryRunStore()
    let modelCalls = 0
    const llm: LlmClient = {
      async completeJson<T>() {
        modelCalls += 1
        const data =
          modelCalls === 1
            ? {
                resume: candidate,
                sourceArtifactIds: ['candidate-source'],
                questions: [
                  {
                    field: 'content.basics.name',
                    question: 'Which file contains your full legal name?',
                    reason: 'The extracted material never stated it.',
                    severity: 'blocking',
                    control: {
                      type: 'file',
                      acceptedMediaTypes: ['text/plain'],
                      maxFiles: 2,
                    },
                  },
                ],
                warnings: [],
              }
            : {
                resume: {
                  ...candidate,
                  content: {
                    ...candidate.content,
                    basics: {
                      ...candidate.content.basics,
                      name: 'Ada Lovelace',
                    },
                  },
                },
                sourceArtifactIds: ['candidate-source', 'answer-file-1'],
                questions: [],
                warnings: [],
              }
        return {
          data: data as T,
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const service = new ResumeAgentRunService(new ResumeTailoringAgent(llm), {
      store,
      idFactory: () => 'run-file-answer',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription:
        'We need a TypeScript Engineer to build reliable systems.',
      candidate: {
        files: [
          {
            id: 'candidate-source',
            filename: 'candidate.txt',
            mediaType: 'text/plain',
            text: 'Candidate material without a legal name.',
          },
        ],
      },
    })
    await tasks[0]?.()

    const paused = await service.get('run-file-answer')
    expect(paused?.status).toBe('needs_input')
    expect(paused?.interactions?.[0]?.control.type).toBe('file')

    const resumed = await service.answer(
      'run-file-answer',
      {
        interactionId: paused?.interactions?.[0]?.id as string,
        idempotencyKey: 'answer-file-1',
        value: [{ fileId: 'answer-file-1', mediaType: 'text/plain' }],
      },
      {
        candidateFiles: [
          {
            id: 'answer-file-1',
            filename: 'legal-name.txt',
            mediaType: 'text/plain',
            text: 'My full legal name is Ada Lovelace.',
          },
        ],
      }
    )
    // Re-normalization produced no new questions, so the run moved on to
    // the job analysis stage with the rebuilt candidate.
    expect(resumed.status).toBe('analyzing_jd')
    expect(tasks).toHaveLength(2)

    const stored = await store.get('run-file-answer')
    expect(stored?.checkpoint?.candidateArtifacts.map((a) => a.id)).toEqual([
      'candidate-source',
      'answer-file-1',
    ])
    expect(stored?.checkpoint?.candidate.content.basics.name).toBe(
      'Ada Lovelace'
    )
    // The re-ingest has two uploaded files and the fake returns no per-file
    // extraction, so one focused extraction attempt follows the re-normalization.
    expect(modelCalls).toBe(3)
  })

  it('reuses a model-question answer when re-ingestion asks it again', async () => {
    // A model question is not answered by a field patch alone: another answer
    // may trigger re-normalization from the full material set. The answer must
    // survive that rebuild while the model asks the same question again.
    const tasks: Array<() => Promise<void>> = []
    const store = new InMemoryRunStore()
    let modelCalls = 0
    const nameQuestion = {
      field: 'content.basics.name',
      question: 'What is your full legal name?',
      reason: 'The source name must be confirmed.',
      severity: 'blocking',
    }
    const fileQuestion = {
      field: 'content.education.0.institution',
      question: 'Which file contains your degree certificate?',
      reason: 'The source material never stated the institution.',
      severity: 'blocking',
      control: {
        type: 'file',
        acceptedMediaTypes: ['text/plain'],
        maxFiles: 1,
      },
    }
    const llm: LlmClient = {
      async completeJson<T>() {
        modelCalls += 1
        if (modelCalls > 2) {
          throw new Error('The run must not advance past job analysis yet')
        }
        return {
          data: {
            resume: candidate,
            sourceArtifactIds: ['candidate-source'],
            questions:
              modelCalls === 1 ? [nameQuestion, fileQuestion] : [nameQuestion],
            warnings: [],
          } as T,
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const service = new ResumeAgentRunService(new ResumeTailoringAgent(llm), {
      store,
      idFactory: () => 'run-model-decision',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription:
        'We need a TypeScript Engineer to build reliable systems.',
      candidate: {
        files: [
          {
            id: 'candidate-source',
            filename: 'candidate.txt',
            mediaType: 'text/plain',
            text: 'Candidate material without a legal name.',
          },
        ],
      },
    })
    await tasks[0]?.()

    const first = await service.get('run-model-decision')
    expect(first?.status).toBe('needs_input')
    const nameInteraction = first?.interactions?.[0]
    expect(nameInteraction?.field).toBe('content.basics.name')
    expect(nameInteraction?.id).toMatch(/^question:[0-9a-f]{12}$/)

    await service.answer('run-model-decision', {
      interactionId: nameInteraction?.id as string,
      idempotencyKey: 'model-decision-name',
      value: 'Grace Hopper',
    })

    const second = await service.get('run-model-decision')
    const fileInteraction = second?.interactions?.[0]
    expect(fileInteraction?.control.type).toBe('file')

    const resumed = await service.answer(
      'run-model-decision',
      {
        interactionId: fileInteraction?.id as string,
        idempotencyKey: 'model-decision-file',
        value: [{ fileId: 'answer-degree', mediaType: 'text/plain' }],
      },
      {
        candidateFiles: [
          {
            id: 'answer-degree',
            filename: 'degree.txt',
            mediaType: 'text/plain',
            text: 'Ada Lovelace graduated from the University of London.',
          },
        ],
      }
    )

    // The re-normalization produced the same name question; the stored answer
    // was re-applied instead of asking again, so the run moved on.
    expect(resumed.status).toBe('analyzing_jd')
    const stored = await store.get('run-model-decision')
    expect(stored?.checkpoint?.candidate.content.basics.name).toBe(
      'Grace Hopper'
    )
    expect(stored?.checkpoint?.materialDecisions).toEqual([
      {
        id: nameInteraction?.id,
        field: 'content.basics.name',
        value: 'Grace Hopper',
      },
    ])
    // The re-ingest has two uploaded files and the fake returns no per-file
    // extraction; the focused attempt also fails, and its failure is swallowed.
    expect(modelCalls).toBe(3)
  })

  it('reuses an entry-scoped model answer after the entry changes index', async () => {
    const tasks: Array<() => Promise<void>> = []
    const store = new InMemoryRunStore()
    let modelCalls = 0
    const acme = {
      name: 'Acme',
      position: 'Engineer',
      startDate: '1842-01-01',
      summary: 'Built the engine.',
    }
    const engines = {
      name: 'Analytical Engines',
      position: 'Author',
      startDate: '1833-01-01',
      summary: 'Wrote the notes.',
    }
    const startQuestion = (index: number) => ({
      field: `content.work.${index}.startDate`,
      question: 'When did you start at Acme?',
      reason: 'The materials disagree on the start date.',
      severity: 'blocking',
    })
    const fileQuestion = {
      field: 'content.education.0.institution',
      question: 'Which file contains your degree certificate?',
      reason: 'The source material never stated the institution.',
      severity: 'blocking',
      control: {
        type: 'file',
        acceptedMediaTypes: ['text/plain'],
        maxFiles: 1,
      },
    }
    const llm: LlmClient = {
      async completeJson<T>() {
        modelCalls += 1
        if (modelCalls > 2) {
          throw new Error('The run must not advance past job analysis yet')
        }
        // The second ingest re-reads the same entries in a different order, so
        // the entry moves from index 0 to index 1. The question id must follow
        // the entry, not the slot.
        return {
          data: {
            resume: {
              ...candidate,
              content: {
                ...candidate.content,
                work: modelCalls === 1 ? [acme, engines] : [engines, acme],
              },
            },
            sourceArtifactIds: ['candidate-source'],
            questions:
              modelCalls === 1
                ? [startQuestion(0), fileQuestion]
                : [startQuestion(1)],
            warnings: [],
          } as T,
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const service = new ResumeAgentRunService(new ResumeTailoringAgent(llm), {
      store,
      idFactory: () => 'run-entry-scoped-decision',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription:
        'We need a TypeScript Engineer to build reliable systems.',
      candidate: {
        files: [
          {
            id: 'candidate-source',
            filename: 'candidate.txt',
            mediaType: 'text/plain',
            text: 'Candidate material with an unclear start date.',
          },
        ],
      },
    })
    await tasks[0]?.()

    const first = await service.get('run-entry-scoped-decision')
    expect(first?.status).toBe('needs_input')
    const startInteraction = first?.interactions?.[0]
    expect(startInteraction?.field).toBe('content.work.0.startDate')
    expect(startInteraction?.id).toMatch(/^question:e:[0-9a-f]{12}$/)

    await service.answer('run-entry-scoped-decision', {
      interactionId: startInteraction?.id as string,
      idempotencyKey: 'entry-scoped-start-date',
      value: '1841-06-01',
    })

    const second = await service.get('run-entry-scoped-decision')
    const fileInteraction = second?.interactions?.[0]
    expect(fileInteraction?.control.type).toBe('file')

    const resumed = await service.answer(
      'run-entry-scoped-decision',
      {
        interactionId: fileInteraction?.id as string,
        idempotencyKey: 'entry-scoped-degree',
        value: [{ fileId: 'answer-degree', mediaType: 'text/plain' }],
      },
      {
        candidateFiles: [
          {
            id: 'answer-degree',
            filename: 'degree.txt',
            mediaType: 'text/plain',
            text: 'Ada Lovelace graduated from the University of London.',
          },
        ],
      }
    )

    // The re-read materials put the same entry at index 1. Its id did not
    // change, so the answer was applied there instead of asking again.
    expect(resumed.status).toBe('analyzing_jd')
    const stored = await store.get('run-entry-scoped-decision')
    expect(stored?.checkpoint?.candidate.content.work?.[1]?.startDate).toBe(
      '1841-06-01'
    )
    expect(stored?.checkpoint?.candidate.content.work?.[0]?.startDate).toBe(
      engines.startDate
    )
    expect(stored?.checkpoint?.materialDecisions).toEqual([
      {
        id: startInteraction?.id,
        field: 'content.work.1.startDate',
        value: '1841-06-01',
      },
    ])
    // The re-ingest has two uploaded files and the fake returns no per-file
    // extraction; the focused attempt throws and its failure is swallowed.
    expect(modelCalls).toBe(3)
  })

  it('asks about a contradiction between two text uploads before tailoring', async () => {
    const tasks: Array<() => Promise<void>> = []
    const store = new InMemoryRunStore()
    let modelCalls = 0
    const llm: LlmClient = {
      async completeJson<T>() {
        modelCalls += 1
        if (modelCalls > 1) {
          throw new Error(
            'A structured review must not need another model call'
          )
        }
        return {
          data: {
            resume: {
              ...candidate,
              content: {
                ...candidate.content,
                basics: {
                  ...candidate.content.basics,
                  phone: '+44 20 7946 0001',
                },
              },
            },
            artifactResumes: [
              {
                artifactId: 'notes-a',
                resume: {
                  content: {
                    basics: {
                      name: 'Ada Lovelace',
                      phone: '+44 20 7946 0001',
                    },
                    education: [],
                  },
                  layouts: [{ engine: 'latex', template: 'jake' }],
                },
              },
              {
                artifactId: 'notes-b',
                resume: {
                  content: {
                    basics: {
                      name: 'Ada Lovelace',
                      phone: '+44 20 7946 0002',
                    },
                    education: [],
                  },
                  layouts: [{ engine: 'latex', template: 'jake' }],
                },
              },
            ],
            sourceArtifactIds: ['notes-a', 'notes-b'],
            questions: [],
            warnings: [],
          } as T,
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const service = new ResumeAgentRunService(new ResumeTailoringAgent(llm), {
      store,
      idFactory: () => 'run-text-conflict',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription: 'We need a TypeScript Engineer.',
      candidate: {
        files: [
          {
            id: 'notes-a',
            filename: 'notes-a.txt',
            mediaType: 'text/plain',
            text: 'Ada Lovelace can be reached on +44 20 7946 0001.',
          },
          {
            id: 'notes-b',
            filename: 'notes-b.txt',
            mediaType: 'text/plain',
            text: 'Ada Lovelace can be reached on +44 20 7946 0002.',
          },
        ],
      },
    })
    await tasks[0]?.()

    const paused = await service.get('run-text-conflict')
    expect(paused?.status).toBe('needs_input')
    const interaction = paused?.interactions?.[0]
    expect(interaction?.field).toBe('content.basics.phone')
    expect(interaction?.id).toMatch(
      /^conflict:content\.basics\.phone:[0-9a-f]{12}$/
    )
    expect(interaction?.control.type).toBe('single_choice')
    expect(modelCalls).toBe(1)

    const resumed = await service.answer('run-text-conflict', {
      interactionId: interaction?.id as string,
      idempotencyKey: 'text-conflict-answer',
      value: '+44 20 7946 0002',
    })
    expect(resumed.status).toBe('analyzing_jd')
    expect(
      (await store.get('run-text-conflict'))?.checkpoint?.candidate.content
        .basics.phone
    ).toBe('+44 20 7946 0002')
  })

  it('produces the same conflict question on a repeated run', async () => {
    // Re-running the same material set must reproduce the same question id, so
    // a decision recorded in one run can be matched in the next.
    const runOnce = async (runId: string) => {
      const tasks: Array<() => Promise<void>> = []
      const llm: LlmClient = {
        async completeJson<T>() {
          return {
            data: {
              resume: {
                ...candidate,
                content: {
                  ...candidate.content,
                  basics: {
                    ...candidate.content.basics,
                    phone: '+44 20 7946 0001',
                  },
                },
              },
              artifactResumes: [
                {
                  artifactId: 'notes-a',
                  resume: {
                    content: {
                      basics: {
                        name: 'Ada Lovelace',
                        phone: '+44 20 7946 0001',
                      },
                      education: [],
                    },
                    layouts: [{ engine: 'latex', template: 'jake' }],
                  },
                },
                {
                  artifactId: 'notes-b',
                  resume: {
                    content: {
                      basics: {
                        name: 'Ada Lovelace',
                        phone: '+44 20 7946 0002',
                      },
                      education: [],
                    },
                    layouts: [{ engine: 'latex', template: 'jake' }],
                  },
                },
              ],
              sourceArtifactIds: ['notes-a', 'notes-b'],
              questions: [],
              warnings: [],
            } as T,
            metadata: {
              provider: 'fake',
              model: 'fake-model',
              durationMs: 1,
              attempt: 1,
            },
          }
        },
      }
      const service = new ResumeAgentRunService(new ResumeTailoringAgent(llm), {
        store: new InMemoryRunStore(),
        idFactory: () => runId,
        schedule: (task) => tasks.push(task),
      })
      await service.start({
        jobDescription: 'We need a TypeScript Engineer.',
        candidate: {
          files: [
            {
              id: 'notes-a',
              filename: 'notes-a.txt',
              mediaType: 'text/plain',
              text: 'Ada Lovelace can be reached on +44 20 7946 0001.',
            },
            {
              id: 'notes-b',
              filename: 'notes-b.txt',
              mediaType: 'text/plain',
              text: 'Ada Lovelace can be reached on +44 20 7946 0002.',
            },
          ],
        },
      })
      await tasks[0]?.()
      const paused = await service.get(runId)
      expect(paused?.status).toBe('needs_input')
      return paused?.interactions?.[0]?.id
    }

    const first = await runOnce('run-repeat-1')
    const second = await runOnce('run-repeat-2')

    expect(first).toMatch(/^conflict:content\.basics\.phone:[0-9a-f]{12}$/)
    expect(second).toBe(first)
  })

  it('rejects a file answer that references no uploaded file', async () => {
    const tasks: Array<() => Promise<void>> = []
    const store = new InMemoryRunStore()
    const llm: LlmClient = {
      async completeJson<T>() {
        return {
          data: {
            resume: candidate,
            sourceArtifactIds: [],
            questions: [
              {
                field: 'content.basics.name',
                question: 'Which file contains your full legal name?',
                reason: 'The extracted material never stated it.',
                severity: 'blocking',
                control: {
                  type: 'file',
                  acceptedMediaTypes: ['text/plain'],
                  maxFiles: 1,
                },
              },
            ],
            warnings: [],
          } as T,
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const service = new ResumeAgentRunService(new ResumeTailoringAgent(llm), {
      store,
      idFactory: () => 'run-file-missing',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription: 'We need a TypeScript Engineer.',
      candidate: {
        files: [
          {
            id: 'candidate-source',
            filename: 'candidate.txt',
            mediaType: 'text/plain',
            text: 'Candidate material.',
          },
        ],
      },
    })
    await tasks[0]?.()
    const interactionId = await pendingInteractionId(
      service,
      'run-file-missing'
    )

    await expect(
      service.answer(
        'run-file-missing',
        {
          interactionId,
          idempotencyKey: 'answer-missing-1',
          value: [{ fileId: 'never-uploaded', mediaType: 'text/plain' }],
        },
        { candidateFiles: [] }
      )
    ).rejects.toMatchObject({ code: 'invalid_answer' })
    // Nothing was written: the run is still waiting for the same question.
    const paused = await service.get('run-file-missing')
    expect(paused?.status).toBe('needs_input')
    expect(paused?.interactions?.[0]?.id).toBe(interactionId)
  })

  it.each([
    {
      name: 'an upload whose actual MIME differs from its JSON reference',
      candidateFiles: [
        {
          id: 'answer-file-1',
          filename: 'legal-name.pdf',
          mediaType: 'application/pdf',
          text: 'synthetic uploaded text',
        },
      ],
    },
    {
      name: 'an upload that is not referenced by the JSON answer',
      candidateFiles: [
        {
          id: 'answer-file-1',
          filename: 'legal-name.txt',
          mediaType: 'text/plain',
          text: 'synthetic uploaded text',
        },
        {
          id: 'unreferenced-file',
          filename: 'extra.txt',
          mediaType: 'text/plain',
          text: 'unreferenced synthetic text',
        },
      ],
    },
  ])('rejects $name', async ({ candidateFiles }) => {
    const runId = `run-file-upload-mismatch-${candidateFiles.length}`
    const { service } = await createFileAnswerFixture(runId)
    const interactionId = await pendingInteractionId(service, runId)

    await expect(
      service.answer(
        runId,
        {
          interactionId,
          idempotencyKey: 'answer-upload-mismatch',
          value: [{ fileId: 'answer-file-1', mediaType: 'text/plain' }],
        },
        { candidateFiles }
      )
    ).rejects.toMatchObject({ code: 'invalid_answer' })
    expect((await service.get(runId))?.status).toBe('needs_input')
  })

  it('binds file answer idempotency to file metadata and content without storing bytes', async () => {
    const { service, store } = await createFileAnswerFixture(
      'run-file-answer-fingerprint'
    )
    const answer = {
      interactionId: await pendingInteractionId(
        service,
        'run-file-answer-fingerprint'
      ),
      idempotencyKey: 'answer-file-fingerprint',
      value: [{ fileId: 'answer-file-1', mediaType: 'text/plain' }],
    }
    const originalFile = {
      id: 'answer-file-1',
      filename: 'legal-name.txt',
      mediaType: 'text/plain',
      text: 'synthetic uploaded content',
    }

    await service.answer('run-file-answer-fingerprint', answer, {
      candidateFiles: [originalFile],
    })

    const receipt = (await store.get('run-file-answer-fingerprint'))
      ?.answerReceipts?.[0]
    expect(receipt?.fileFingerprint).toMatch(/^[a-f0-9]{64}$/)
    expect(JSON.stringify(receipt)).not.toContain(originalFile.text)

    for (const changedFile of [
      { ...originalFile, filename: 'renamed.txt' },
      { ...originalFile, mediaType: 'application/pdf' },
      { ...originalFile, text: 'different synthetic content' },
    ]) {
      await expect(
        service.answer('run-file-answer-fingerprint', answer, {
          candidateFiles: [changedFile],
        })
      ).rejects.toMatchObject({ code: 'idempotency_conflict' })
    }
  })

  it('rejects replay of a legacy file receipt when its upload cannot be verified', async () => {
    const { service, store, modelCalls } = await createFileAnswerFixture(
      'run-file-answer-legacy-receipt'
    )
    const answer = {
      interactionId: await pendingInteractionId(
        service,
        'run-file-answer-legacy-receipt'
      ),
      idempotencyKey: 'answer-file-legacy',
      value: [{ fileId: 'answer-file-1', mediaType: 'text/plain' }],
    }
    const candidateFiles = [
      {
        id: 'answer-file-1',
        filename: 'legal-name.txt',
        mediaType: 'text/plain',
        text: 'synthetic uploaded content',
      },
    ]
    await service.answer('run-file-answer-legacy-receipt', answer, {
      candidateFiles,
    })

    const stored = await store.get('run-file-answer-legacy-receipt')
    if (!stored) throw new Error('Expected the accepted answer receipt')
    const legacyReceipts = stored.answerReceipts?.map((receipt) => {
      const { fileFingerprint: _fileFingerprint, ...legacyReceipt } = receipt
      return legacyReceipt
    })
    await store.compareAndSet({
      ...stored,
      answerReceipts: legacyReceipts,
    })
    const callsBeforeReplay = modelCalls()

    await expect(
      service.answer('run-file-answer-legacy-receipt', answer, {
        candidateFiles,
      })
    ).rejects.toMatchObject({ code: 'idempotency_conflict' })
    expect(modelCalls()).toBe(callsBeforeReplay)
  })

  it('applies an answer and resumes without repeating completed stages', async () => {
    const tasks: Array<() => Promise<void>> = []
    const store = new InMemoryRunStore()
    const normalizedCandidate = {
      ...candidate,
      content: {
        ...candidate.content,
        basics: { ...candidate.content.basics, name: 'Unknown Candidate' },
      },
    }
    let modelCalls = 0
    const llm: LlmClient = {
      async completeJson<T>() {
        modelCalls += 1
        const data =
          modelCalls === 1
            ? {
                resume: normalizedCandidate,
                sourceArtifactIds: ['candidate-source'],
                questions: [
                  {
                    field: 'content.basics.name',
                    question: 'What is your full name?',
                    reason: 'The uploaded document contains no reliable name.',
                    severity: 'blocking',
                  },
                ],
                warnings: [],
              }
            : modelCalls === 2
              ? {
                  targetTitle: 'TypeScript Engineer',
                  seniority: 'junior',
                  summary: 'TypeScript engineer',
                  requirements: [],
                  keywords: [],
                }
              : {
                  resume: {
                    ...normalizedCandidate,
                    content: {
                      ...normalizedCandidate.content,
                      basics: {
                        ...normalizedCandidate.content.basics,
                        name: 'Grace Hopper',
                      },
                    },
                  },
                  selectedEvidenceIds: [],
                  questions: [],
                  notes: [],
                }
        return {
          data: data as T,
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const service = new ResumeAgentRunService(new ResumeTailoringAgent(llm), {
      store,
      idFactory: () => 'run-resume',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription:
        'We need a TypeScript Engineer to build reliable systems.',
      candidate: {
        files: [
          {
            id: 'candidate-source',
            filename: 'candidate.txt',
            mediaType: 'text/plain',
            text: 'Candidate profile without a reliable name.',
          },
        ],
      },
    })
    await tasks[0]?.()
    const nameQuestionId = await pendingInteractionId(service, 'run-resume')

    const resumed = await service.answer('run-resume', {
      interactionId: nameQuestionId,
      idempotencyKey: 'answer-name-1',
      value: 'Grace Hopper',
    })
    expect(resumed.status).toBe('analyzing_jd')
    expect(tasks).toHaveLength(2)
    const receipts = (await store.get('run-resume'))?.answerReceipts
    expect(receipts).toEqual([
      expect.objectContaining({
        interactionId: nameQuestionId,
        idempotencyKey: 'answer-name-1',
        valueFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
    ])
    expect(JSON.stringify(receipts)).not.toContain('Grace Hopper')

    const duplicate = await service.answer('run-resume', {
      interactionId: nameQuestionId,
      idempotencyKey: 'answer-name-1',
      value: 'Grace Hopper',
    })
    expect(duplicate).toEqual(resumed)
    expect(tasks).toHaveLength(2)
    await expect(
      service.answer('run-resume', {
        interactionId: nameQuestionId,
        idempotencyKey: 'answer-name-1',
        value: 'Ada Lovelace',
      })
    ).rejects.toMatchObject({ code: 'idempotency_conflict' })

    await tasks[1]?.()

    const completed = await service.get('run-resume')
    expect(completed?.status).toBe('completed')
    expect(completed?.result?.resume.content.basics.name).toBe('Grace Hopper')
    expect(completed?.result?.questions).toEqual([])
    expect(
      completed?.result?.trace.filter(
        (event) =>
          event.status === 'started' &&
          ['ingest_inputs', 'normalize_candidate'].includes(event.name)
      )
    ).toHaveLength(2)
    expect(modelCalls).toBe(3)
  })

  it('accepts two concurrent identical answers only once', async () => {
    const tasks: Array<() => Promise<void>> = []
    const store = new ContendedRunStore()
    const service = new ResumeAgentRunService(questionAgent(), {
      store,
      idFactory: () => 'run-concurrent-replay',
      schedule: (task) => tasks.push(task),
    })
    await service.start({
      jobDescription: 'We need a TypeScript Engineer.',
      candidate: {
        resume: candidate,
        files: [
          {
            id: 'candidate-source',
            filename: 'candidate.txt',
            text: 'Candidate profile whose name must be confirmed.',
          },
        ],
      },
    })
    await tasks[0]?.()
    const interactionId = await pendingInteractionId(
      service,
      'run-concurrent-replay'
    )
    store.resetSuccessfulCompareAndSets()
    store.blockNextGets(2)
    const answer = {
      interactionId,
      idempotencyKey: 'concurrent-answer-1',
      value: 'Grace Hopper',
    }

    const [first, replay] = await Promise.all([
      service.answer('run-concurrent-replay', answer),
      service.answer('run-concurrent-replay', answer),
    ])

    expect(replay).toEqual(first)
    expect(first.status).toBe('analyzing_jd')
    expect(store.successfulCompareAndSets).toBe(1)
    expect(tasks).toHaveLength(2)
    expect(
      (await store.get('run-concurrent-replay'))?.answerReceipts
    ).toHaveLength(1)
  })

  it('rejects concurrent different answers that reuse an idempotency key', async () => {
    const tasks: Array<() => Promise<void>> = []
    const store = new ContendedRunStore()
    const service = new ResumeAgentRunService(questionAgent(), {
      store,
      idFactory: () => 'run-concurrent-idempotency-conflict',
      schedule: (task) => tasks.push(task),
    })
    await service.start({
      jobDescription: 'We need a TypeScript Engineer.',
      candidate: {
        resume: candidate,
        files: [
          {
            id: 'candidate-source',
            filename: 'candidate.txt',
            text: 'Candidate profile whose name must be confirmed.',
          },
        ],
      },
    })
    await tasks[0]?.()
    const interactionId = await pendingInteractionId(
      service,
      'run-concurrent-idempotency-conflict'
    )
    store.resetSuccessfulCompareAndSets()
    store.blockNextGets(2)

    const outcomes = await Promise.allSettled([
      service.answer('run-concurrent-idempotency-conflict', {
        interactionId,
        idempotencyKey: 'reused-answer-key',
        value: 'Grace Hopper',
      }),
      service.answer('run-concurrent-idempotency-conflict', {
        interactionId,
        idempotencyKey: 'reused-answer-key',
        value: 'Ada Byron',
      }),
    ])

    expect(
      outcomes.filter(({ status }) => status === 'fulfilled')
    ).toHaveLength(1)
    expect(outcomes.filter(({ status }) => status === 'rejected')).toEqual([
      expect.objectContaining({
        reason: expect.objectContaining({ code: 'idempotency_conflict' }),
      }),
    ])
    expect(store.successfulCompareAndSets).toBe(1)
    expect(tasks).toHaveLength(2)
    const stored = await store.get('run-concurrent-idempotency-conflict')
    expect(stored?.snapshot.status).toBe('analyzing_jd')
    expect(stored?.checkpoint?.candidate.content.basics.name).toMatch(
      /^(Grace Hopper|Ada Byron)$/
    )
    expect(stored?.answerReceipts).toHaveLength(1)
    expect(stored?.request?.jobDescription).toBe(
      'We need a TypeScript Engineer.'
    )
    expect(stored?.revision).toBeGreaterThan(0)
    const publicRun = await service.get('run-concurrent-idempotency-conflict')
    expect(publicRun).toEqual(stored?.snapshot)
    expect(publicRun).not.toHaveProperty('revision')
    expect(publicRun).not.toHaveProperty('request')
    expect(publicRun).not.toHaveProperty('checkpoint')
    expect(publicRun).not.toHaveProperty('answerReceipts')
  })

  it('accepts only one of two different concurrent answer commands', async () => {
    const tasks: Array<() => Promise<void>> = []
    const store = new ContendedRunStore()
    const service = new ResumeAgentRunService(questionAgent(), {
      store,
      idFactory: () => 'run-concurrent-answer-conflict',
      schedule: (task) => tasks.push(task),
    })
    await service.start({
      jobDescription: 'We need a TypeScript Engineer.',
      candidate: {
        resume: candidate,
        files: [
          {
            id: 'candidate-source',
            filename: 'candidate.txt',
            text: 'Candidate profile whose name must be confirmed.',
          },
        ],
      },
    })
    await tasks[0]?.()
    const interactionId = await pendingInteractionId(
      service,
      'run-concurrent-answer-conflict'
    )
    store.resetSuccessfulCompareAndSets()
    store.blockNextGets(2)

    const outcomes = await Promise.allSettled([
      service.answer('run-concurrent-answer-conflict', {
        interactionId,
        idempotencyKey: 'answer-command-a',
        value: 'Grace Hopper',
      }),
      service.answer('run-concurrent-answer-conflict', {
        interactionId,
        idempotencyKey: 'answer-command-b',
        value: 'Ada Byron',
      }),
    ])

    expect(
      outcomes.filter(({ status }) => status === 'fulfilled')
    ).toHaveLength(1)
    expect(outcomes.filter(({ status }) => status === 'rejected')).toEqual([
      expect.objectContaining({
        reason: expect.objectContaining({ code: 'answer_conflict' }),
      }),
    ])
    expect(store.successfulCompareAndSets).toBe(1)
    expect(tasks).toHaveLength(2)
    expect(
      (await store.get('run-concurrent-answer-conflict'))?.answerReceipts
    ).toHaveLength(1)
  })

  it('rejects a stale interaction without changing the paused run', async () => {
    const tasks: Array<() => Promise<void>> = []
    const llm: LlmClient = {
      async completeJson<T>() {
        return {
          data: {
            resume: candidate,
            sourceArtifactIds: ['candidate-source'],
            questions: [
              {
                field: 'content.basics.name',
                question: 'What is your full name?',
                reason: 'The source did not contain a reliable name.',
                severity: 'blocking',
              },
            ],
            warnings: [],
          } as T,
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const service = new ResumeAgentRunService(new ResumeTailoringAgent(llm), {
      idFactory: () => 'run-stale',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription:
        'We need a TypeScript Engineer to build reliable systems.',
      candidate: {
        resume: candidate,
        files: [
          {
            id: 'candidate-source',
            filename: 'candidate.txt',
            text: 'Candidate profile.',
          },
        ],
      },
    })
    await tasks[0]?.()

    await expect(
      service.answer('run-stale', {
        interactionId: 'question:000000000000',
        idempotencyKey: 'stale-answer-1',
        value: 'Grace Hopper',
      })
    ).rejects.toMatchObject({ code: 'stale_interaction' })
    expect((await service.get('run-stale'))?.status).toBe('needs_input')
    expect(tasks).toHaveLength(1)
  })

  it('keeps the run paused when a required answer is empty', async () => {
    const tasks: Array<() => Promise<void>> = []
    const llm: LlmClient = {
      async completeJson<T>() {
        return {
          data: {
            resume: candidate,
            sourceArtifactIds: ['candidate-source'],
            questions: [
              {
                field: 'content.basics.name',
                question: 'What is your full name?',
                reason: 'The source did not contain a reliable name.',
                severity: 'blocking',
              },
            ],
            warnings: [],
          } as T,
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const service = new ResumeAgentRunService(new ResumeTailoringAgent(llm), {
      idFactory: () => 'run-invalid-answer',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription:
        'We need a TypeScript Engineer to build reliable systems.',
      candidate: {
        resume: candidate,
        files: [
          {
            id: 'candidate-source',
            filename: 'candidate.txt',
            text: 'Candidate profile.',
          },
        ],
      },
    })
    await tasks[0]?.()
    const interactionId = await pendingInteractionId(
      service,
      'run-invalid-answer'
    )

    await expect(
      service.answer('run-invalid-answer', {
        interactionId,
        idempotencyKey: 'empty-answer-1',
        value: '   ',
      })
    ).rejects.toMatchObject({ code: 'invalid_answer' })

    const paused = await service.get('run-invalid-answer')
    expect(paused?.status).toBe('needs_input')
    expect(paused?.interactions?.[0]?.id).toBe(interactionId)
    expect(tasks).toHaveLength(1)
  })

  it('removes every answered question when priority changes the answer order', async () => {
    const tasks: Array<() => Promise<void>> = []
    const answeredCandidate = {
      ...candidate,
      content: {
        ...candidate.content,
        basics: {
          ...candidate.content.basics,
          headline: 'Platform Engineer',
          summary: 'Built reliable systems.',
        },
      },
    }
    let modelCalls = 0
    const llm: LlmClient = {
      async completeJson<T>() {
        modelCalls += 1
        const data =
          modelCalls === 1
            ? {
                resume: candidate,
                sourceArtifactIds: ['candidate-source'],
                questions: [
                  {
                    field: 'content.basics.headline',
                    question: 'What headline do you prefer?',
                    reason: 'The headline is missing.',
                    severity: 'important',
                  },
                  {
                    field: 'content.basics.name',
                    question: 'What is your full name?',
                    reason: 'The source name must be confirmed.',
                    severity: 'blocking',
                  },
                  {
                    field: 'content.basics.summary',
                    question: 'How would you summarize your experience?',
                    reason: 'The summary is missing.',
                    severity: 'blocking',
                  },
                ],
                warnings: [],
              }
            : modelCalls === 2
              ? {
                  targetTitle: 'TypeScript Engineer',
                  seniority: 'junior',
                  summary: 'TypeScript engineer',
                  requirements: [],
                  keywords: [],
                }
              : {
                  resume: answeredCandidate,
                  selectedEvidenceIds: [],
                  questions: [],
                  notes: [],
                }
        return {
          data: data as T,
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const service = new ResumeAgentRunService(new ResumeTailoringAgent(llm), {
      idFactory: () => 'run-priority-order',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription:
        'We need a TypeScript Engineer to build reliable systems.',
      candidate: {
        resume: candidate,
        files: [
          {
            id: 'candidate-source',
            filename: 'candidate.txt',
            text: 'Candidate profile.',
          },
        ],
      },
    })
    await tasks[0]?.()

    const pending = async () => {
      const run = await service.get('run-priority-order')
      const interaction = run?.interactions?.[0]
      if (!interaction) throw new Error('Run is not waiting for input')
      return interaction
    }

    const firstName = await pending()
    expect(firstName.field).toBe('content.basics.name')
    expect(firstName.id).toMatch(/^question:[0-9a-f]{12}$/)
    await service.answer('run-priority-order', {
      interactionId: firstName.id,
      idempotencyKey: 'priority-answer-1',
      value: 'Ada Lovelace',
    })

    const firstSummary = await pending()
    expect(firstSummary.field).toBe('content.basics.summary')
    expect(firstSummary.id).not.toBe(firstName.id)
    await service.answer('run-priority-order', {
      interactionId: firstSummary.id,
      idempotencyKey: 'priority-answer-2',
      value: 'Built reliable systems.',
    })

    const firstHeadline = await pending()
    expect(firstHeadline.field).toBe('content.basics.headline')
    expect([firstName.id, firstSummary.id]).not.toContain(firstHeadline.id)
    await service.answer('run-priority-order', {
      interactionId: firstHeadline.id,
      idempotencyKey: 'priority-answer-3',
      value: 'Platform Engineer',
    })
    await tasks[1]?.()

    const completed = await service.get('run-priority-order')
    expect(completed?.status).toBe('completed')
    expect(completed?.result?.questions).toEqual([])
  })

  it('does not pause for optional normalization questions', async () => {
    const tasks: Array<() => Promise<void>> = []
    const responses = [
      {
        resume: candidate,
        sourceArtifactIds: ['candidate-source'],
        questions: [
          {
            field: 'content.basics.summary',
            question: 'Would you like to add a professional summary?',
            reason: 'A summary is helpful but not required.',
            severity: 'optional',
          },
        ],
        warnings: [],
      },
      {
        targetTitle: 'TypeScript Engineer',
        seniority: 'junior',
        summary: 'TypeScript engineer',
        requirements: [],
        keywords: [],
      },
      { resume: candidate, selectedEvidenceIds: [], questions: [], notes: [] },
    ]
    const llm: LlmClient = {
      async completeJson<T>() {
        return {
          data: responses.shift() as T,
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const service = new ResumeAgentRunService(new ResumeTailoringAgent(llm), {
      idFactory: () => 'run-optional',
      schedule: (task) => tasks.push(task),
    })

    await service.start({
      jobDescription:
        'We need a TypeScript Engineer to build reliable systems.',
      candidate: {
        resume: candidate,
        files: [
          {
            id: 'candidate-source',
            filename: 'candidate.txt',
            text: 'Candidate profile.',
          },
        ],
      },
    })
    await tasks[0]?.()

    const completed = await service.get('run-optional')
    expect(completed?.status).toBe('completed')
    expect(completed?.result?.questions).toEqual([
      expect.objectContaining({ severity: 'optional' }),
    ])
  })

  it('polls durable tasks inserted after worker startup', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'resume-agent-poller-'))
    const store = await SqliteRunStore.open(join(directory, 'runs.sqlite'))
    const service = new ResumeAgentRunService(fakeAgent(), {
      store,
      taskPollMs: 10,
      // Generous on purpose. This test is about whether the worker notices a
      // task inserted after it started — not about lease timing. A 100ms lease
      // with a 20ms heartbeat expires on a loaded machine before the heartbeat
      // can renew it, the task is reclaimed, and the run ends up `failed`
      // instead of `completed`. That made the test fail whenever the rest of
      // the workspace suite was running alongside it.
      taskLeaseMs: 5000,
      taskHeartbeatMs: 500,
    })
    try {
      service.startWorker()
      const createdAt = new Date().toISOString()
      await store.createWithTask(
        {
          revision: 0,
          snapshot: {
            id: 'run-poller-inserted',
            status: 'queued',
            createdAt,
            updatedAt: createdAt,
          },
          request: {
            jobDescription:
              'We need a TypeScript Engineer to build reliable systems.',
            candidate: { resume: candidate },
          },
        },
        {
          id: 'run-poller-inserted:prepare:0',
          runId: 'run-poller-inserted',
          kind: 'prepare',
          createdAt,
        }
      )

      // Wait on the condition with an explicit budget, rather than on a fixed
      // iteration count whose real deadline depended on how fast each read
      // happened to be. Keep the budget under the suite's 10s testTimeout so
      // a genuine failure reports the status it saw instead of a bare
      // "test timed out".
      await vi.waitFor(
        async () => {
          expect((await service.get('run-poller-inserted'))?.status).toBe(
            'completed'
          )
        },
        { timeout: 5000, interval: 10 }
      )
    } finally {
      await service.close()
      store.close()
      await rm(directory, { recursive: true, force: true })
    }
  })
})

describe('ResumeTailoringAgent progress', () => {
  it('reports each externally observable workflow stage in order', async () => {
    const statuses: string[] = []

    await fakeAgent().run(
      {
        jobDescription:
          'We need a TypeScript Engineer to build reliable systems.',
        candidate: { resume: candidate },
      },
      {
        onStatus: (status) => {
          statuses.push(status)
        },
      }
    )

    expect(statuses).toEqual([
      'ingesting_inputs',
      'normalizing_candidate',
      'analyzing_jd',
      'matching_evidence',
      'drafting',
      'validating',
      'rendering',
    ])
  })
})
