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

import { createEmptyStudentResumeDraft } from '@yamlresume/resume-agent'
import { afterEach, describe, expect, it } from 'vitest'

import { InMemoryJobStore, SqliteLocalJobStore } from './job-store'
import { SqliteStudentResumeDocumentStore } from './student-resume-store'

const directories: string[] = []
const stores: Array<{ close(): void }> = []

async function temporaryDatabasePath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'local-job-store-'))
  directories.push(directory)
  return join(directory, 'local.sqlite')
}

async function openStudentStore(
  path: string
): Promise<SqliteStudentResumeDocumentStore> {
  const store = await SqliteStudentResumeDocumentStore.open(path)
  stores.push(store)
  return store
}

async function openJobStore(path: string): Promise<SqliteLocalJobStore> {
  const store = await SqliteLocalJobStore.open(path)
  stores.push(store)
  return store
}

function assistantPayload(options: {
  sessionId: string
  jobId: string
  turnId: string
  idempotencyKey: string
  message: string
  status: string
  revision: number
}): string {
  const now = '2026-11-01T12:00:00.000Z'
  return JSON.stringify({
    id: options.sessionId,
    jobId: options.jobId,
    status: 'active',
    revision: options.revision,
    createdAt: now,
    updatedAt: now,
    turns: [
      {
        id: options.turnId,
        idempotencyKey: options.idempotencyKey,
        message: options.message,
        reply: '',
        status: options.status,
        needsInput: false,
        mode: 'offline',
        steps: [],
        jobRevision: 1,
        createdAt: now,
        updatedAt: now,
        usage: { modelCalls: 0, durationMs: 0, transportAttempts: 0 },
      },
    ],
  })
}

afterEach(async () => {
  while (stores.length) stores.pop()?.close()
  while (directories.length) {
    const directory = directories.pop()
    if (directory) await rm(directory, { recursive: true, force: true })
  }
})

describe('local SQLite job store', () => {
  it('shares the local resume database and recovers the same reserved Run after restart', async () => {
    const path = await temporaryDatabasePath()
    const resumes = await openStudentStore(path)
    const jobs = await openJobStore(path)
    const savedResume = await resumes.put(
      'local',
      createEmptyStudentResumeDraft(),
      0
    )
    expect(savedResume.kind).toBe('saved')
    if (savedResume.kind !== 'saved') return

    const fields = {
      title: '实习生',
      company: '',
      location: '',
      sourceUrl: '',
      jobDescription: '',
      status: 'saved',
      notes: '',
      appliedOn: null,
      nextActionOn: null,
    }
    const created = await jobs.putJob(
      'local',
      'job-local-1',
      JSON.stringify(fields),
      0
    )
    expect(created.kind).toBe('saved')
    if (created.kind !== 'saved') return

    const reservation = {
      jobId: created.job.id,
      jobRevision: created.job.revision,
      studentResumeId: savedResume.document.id,
      studentResumeRevision: savedResume.document.revision,
      idempotencyKey: 'local-run-key-1',
      requestFingerprint: 'a'.repeat(64),
      runId: 'local-run-id-1',
      requestPayload: '{"request":"synthetic"}',
    }
    await expect(
      jobs.reserveJobRun('local', reservation)
    ).resolves.toMatchObject({
      kind: 'reserved',
      operation: { state: 'pending', runId: 'local-run-id-1' },
    })
    await expect(
      jobs.reserveJobRun('local', {
        ...reservation,
        runId: 'different-retry-id',
      })
    ).resolves.toMatchObject({
      kind: 'existing',
      operation: { runId: 'local-run-id-1' },
    })
    await expect(
      jobs.deleteJob('local', created.job.id, created.job.revision)
    ).resolves.toMatchObject({ kind: 'conflict', reason: 'pending_run' })

    jobs.close()
    stores.splice(stores.indexOf(jobs), 1)
    resumes.close()
    stores.splice(stores.indexOf(resumes), 1)

    const reopenedJobs = await openJobStore(path)
    const reopened = await reopenedJobs.getJobRun(
      'local',
      created.job.id,
      reservation.idempotencyKey
    )
    expect(reopened).toMatchObject({
      state: 'pending',
      runId: 'local-run-id-1',
      requestPayload: reservation.requestPayload,
      studentResumeId: savedResume.document.id,
      studentResumeRevision: savedResume.document.revision,
    })

    await expect(
      reopenedJobs.markJobRunStarted(
        'local',
        created.job.id,
        reservation.idempotencyKey,
        reservation.runId,
        reservation.requestFingerprint
      )
    ).resolves.toBe(true)
    const started = await reopenedJobs.getJobRun(
      'local',
      created.job.id,
      reservation.idempotencyKey
    )
    expect(started?.state).toBe('started')
    expect(started).not.toHaveProperty('requestPayload')
  })

  it('rejects the same revision from a deleted and recreated base resume', async () => {
    const path = await temporaryDatabasePath()
    const resumes = await openStudentStore(path)
    const jobs = await openJobStore(path)
    const firstResume = await resumes.put(
      'local',
      createEmptyStudentResumeDraft(),
      0
    )
    expect(firstResume.kind).toBe('saved')
    if (firstResume.kind !== 'saved') return
    await resumes.delete('local')
    const secondResume = await resumes.put(
      'local',
      createEmptyStudentResumeDraft(),
      0
    )
    expect(secondResume.kind).toBe('saved')
    if (secondResume.kind !== 'saved') return
    expect(secondResume.document.revision).toBe(firstResume.document.revision)
    expect(secondResume.document.id).not.toBe(firstResume.document.id)

    await jobs.putJob(
      'local',
      'job-local-aba',
      JSON.stringify({ title: '实习生' }),
      0
    )
    await expect(
      jobs.reserveJobRun('local', {
        jobId: 'job-local-aba',
        jobRevision: 1,
        studentResumeId: firstResume.document.id,
        studentResumeRevision: firstResume.document.revision,
        idempotencyKey: 'local-run-aba-key',
        requestFingerprint: 'b'.repeat(64),
        runId: 'local-run-aba-id',
        requestPayload: '{"request":"synthetic"}',
      })
    ).resolves.toMatchObject({
      kind: 'student_resume_revision_conflict',
      resumeId: secondResume.document.id,
      revision: secondResume.document.revision,
    })
  })

  it('persists assistant sessions and fences a cancelled local turn across restart', async () => {
    const path = await temporaryDatabasePath()
    const resumes = await openStudentStore(path)
    let jobs = await openJobStore(path)
    const resume = await resumes.put(
      'local',
      createEmptyStudentResumeDraft(),
      0
    )
    if (resume.kind !== 'saved') throw new Error('Resume was not saved')
    const jobId = 'job-local-assistant'
    const sessionId = 'session-local-assistant'
    const turnId = 'turn-local-assistant-1'
    const idempotencyKey = 'assistant-local-key-1'
    await jobs.putJob('local', jobId, '{"title":"实习生"}', 0)
    await expect(jobs.getAssistantSession('local', jobId)).resolves.toBeNull()
    const message = '我正在准备投递这份岗位。'
    const input = {
      jobId,
      jobRevision: 1,
      sessionId,
      expectedSessionId: null,
      expectedSessionRevision: 0,
      studentResumeId: resume.document.id,
      studentResumeRevision: resume.document.revision,
      idempotencyKey,
      requestFingerprint: 'c'.repeat(64),
      turnId,
      userMessage: {
        id: 'user-local-1',
        role: 'user' as const,
        content: message,
      },
      sessionPayload: assistantPayload({
        sessionId,
        jobId,
        turnId,
        idempotencyKey,
        message,
        status: 'running',
        revision: 1,
      }),
      turnCount: 1,
    }
    const reserved = await jobs.reserveAssistantTurn('local', input)
    expect(reserved).toMatchObject({
      kind: 'reserved',
      turn: { state: 'running' },
    })
    if (reserved.kind !== 'reserved')
      throw new Error('Assistant turn was not reserved')

    jobs.close()
    stores.splice(stores.indexOf(jobs), 1)
    jobs = await openJobStore(path)
    await expect(
      jobs.getAssistantSession('local', jobId)
    ).resolves.toMatchObject({
      id: sessionId,
      revision: 1,
      turnCount: 1,
      payload: input.sessionPayload,
    })
    await expect(
      jobs.getAssistantSession('other-owner', jobId)
    ).rejects.toThrow('Local job store owner is invalid')

    const duplicate = await jobs.reserveAssistantTurn('local', {
      ...input,
      sessionId: 'different-retry-session',
      expectedSessionId: null,
      expectedSessionRevision: 99,
      studentResumeId: 'changed-resume-id',
      studentResumeRevision: 99,
      turnId: 'different-retry-turn',
      sessionPayload: '{"duplicate":true}',
    })
    expect(duplicate).toMatchObject({
      kind: 'existing',
      session: { revision: 1, payload: input.sessionPayload },
      turn: { turnId, attempt: 1 },
    })
    await expect(
      jobs.reserveAssistantTurn('local', {
        ...input,
        idempotencyKey: 'assistant-local-key-2',
        requestFingerprint: 'd'.repeat(64),
        turnId: 'turn-local-assistant-2',
        expectedSessionId: sessionId,
        expectedSessionRevision: 1,
        turnCount: 2,
        userMessage: {
          id: 'user-local-2',
          role: 'user',
          content: '另一个问题',
        },
      })
    ).resolves.toMatchObject({ kind: 'turn_active', turnId })
    await expect(jobs.deleteJob('local', jobId, 1)).resolves.toMatchObject({
      kind: 'conflict',
      reason: 'assistant_turn_active',
    })

    const cancelledPayload = assistantPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message,
      status: 'cancelled',
      revision: 2,
    })
    await expect(
      jobs.cancelAssistantTurn(
        'local',
        jobId,
        sessionId,
        turnId,
        1,
        cancelledPayload,
        1
      )
    ).resolves.toMatchObject({ kind: 'saved', turn: { state: 'cancelled' } })
    await expect(
      jobs.writeAssistantProgress(
        'local',
        jobId,
        sessionId,
        turnId,
        2,
        1,
        reserved.fenceToken,
        input.sessionPayload,
        1,
        'completed'
      )
    ).resolves.toEqual({ kind: 'fence_conflict' })
    await expect(
      jobs.deleteAssistantSession('local', jobId, sessionId, 2, false)
    ).resolves.toEqual({ kind: 'confirmation_required' })
    await expect(
      jobs.deleteAssistantSession('local', jobId, sessionId, 2, true)
    ).resolves.toEqual({ kind: 'deleted' })
    await expect(jobs.getAssistantSession('local', jobId)).resolves.toBeNull()
    await expect(jobs.readJob('local', jobId)).resolves.not.toBeNull()
  })

  it('does not cancel confirming turns in memory or local SQLite storage', async () => {
    const targets = [
      new InMemoryJobStore(),
      await openJobStore(await temporaryDatabasePath()),
    ]

    for (const [index, jobs] of targets.entries()) {
      const jobId = `job-confirm-cancel-${index}`
      const sessionId = `session-confirm-cancel-${index}`
      const turnId = `turn-confirm-cancel-${index}`
      const idempotencyKey = `assistant-confirm-cancel-${index}`
      await jobs.putJob('local', jobId, '{"title":"Synthetic role"}', 0)
      const reserved = await jobs.reserveAssistantTurn('local', {
        jobId,
        jobRevision: 1,
        sessionId,
        expectedSessionId: null,
        expectedSessionRevision: 0,
        studentResumeId: null,
        studentResumeRevision: 0,
        idempotencyKey,
        requestFingerprint: String(index + 1).repeat(64),
        turnId,
        userMessage: {
          id: `user-confirm-cancel-${index}`,
          role: 'user',
          content: 'Synthetic question',
        },
        sessionPayload: assistantPayload({
          sessionId,
          jobId,
          turnId,
          idempotencyKey,
          message: 'Synthetic question',
          status: 'running',
          revision: 1,
        }),
        turnCount: 1,
      })
      if (reserved.kind !== 'reserved') {
        throw new Error('Assistant turn was not reserved')
      }
      const proposalPayload = assistantPayload({
        sessionId,
        jobId,
        turnId,
        idempotencyKey,
        message: 'Synthetic question',
        status: 'awaiting_confirmation',
        revision: 2,
      })
      await jobs.writeAssistantProgress(
        'local',
        jobId,
        sessionId,
        turnId,
        1,
        1,
        reserved.fenceToken,
        proposalPayload,
        1,
        'awaiting_confirmation'
      )
      const confirmingPayload = assistantPayload({
        sessionId,
        jobId,
        turnId,
        idempotencyKey,
        message: 'Synthetic question',
        status: 'running',
        revision: 3,
      })
      const claim = await jobs.claimAssistantConfirmation(
        'local',
        jobId,
        sessionId,
        turnId,
        2,
        confirmingPayload,
        1
      )
      if (claim.kind !== 'claimed') {
        throw new Error('Assistant confirmation was not claimed')
      }

      await expect(
        jobs.cancelAssistantTurn(
          'local',
          jobId,
          sessionId,
          turnId,
          claim.session.revision,
          assistantPayload({
            sessionId,
            jobId,
            turnId,
            idempotencyKey,
            message: 'Synthetic question',
            status: 'cancelled',
            revision: claim.session.revision + 1,
          }),
          1
        )
      ).resolves.toEqual({ kind: 'confirmation_in_progress' })
      await expect(
        jobs.getAssistantSession('local', jobId)
      ).resolves.toMatchObject({
        id: sessionId,
        revision: claim.session.revision,
      })
      await expect(
        jobs.getAssistantTurn('local', jobId, sessionId, turnId)
      ).resolves.toMatchObject({
        state: 'confirming',
        confirmationKey: claim.confirmationKey,
      })
    }
  })

  it('retries a failed local turn with a new attempt and reuses one confirmation key', async () => {
    const path = await temporaryDatabasePath()
    const resumes = await openStudentStore(path)
    const jobs = await openJobStore(path)
    const resume = await resumes.put(
      'local',
      createEmptyStudentResumeDraft(),
      0
    )
    if (resume.kind !== 'saved') throw new Error('Resume was not saved')
    const jobId = 'job-local-retry'
    const sessionId = 'session-local-retry'
    const turnId = 'turn-local-retry'
    const idempotencyKey = 'assistant-local-retry-key'
    const message = '请帮我理解这个岗位。'
    await jobs.putJob('local', jobId, '{"title":"实习生"}', 0)
    const reserved = await jobs.reserveAssistantTurn('local', {
      jobId,
      jobRevision: 1,
      sessionId,
      expectedSessionId: null,
      expectedSessionRevision: 0,
      studentResumeId: resume.document.id,
      studentResumeRevision: resume.document.revision,
      idempotencyKey,
      requestFingerprint: 'e'.repeat(64),
      turnId,
      userMessage: { id: 'user-local-retry', role: 'user', content: message },
      sessionPayload: assistantPayload({
        sessionId,
        jobId,
        turnId,
        idempotencyKey,
        message,
        status: 'running',
        revision: 1,
      }),
      turnCount: 1,
    })
    if (reserved.kind !== 'reserved')
      throw new Error('Assistant turn was not reserved')
    const failedPayload = assistantPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message,
      status: 'failed',
      revision: 2,
    })
    await jobs.writeAssistantProgress(
      'local',
      jobId,
      sessionId,
      turnId,
      1,
      1,
      reserved.fenceToken,
      failedPayload,
      1,
      'failed'
    )
    const retryPayload = assistantPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message,
      status: 'running',
      revision: 3,
    })
    const retry = await jobs.claimAssistantTurnRetry(
      'local',
      jobId,
      sessionId,
      turnId,
      2,
      retryPayload,
      1
    )
    expect(retry).toMatchObject({
      kind: 'claimed',
      turn: { attempt: 2, state: 'running' },
    })
    if (retry.kind !== 'claimed')
      throw new Error('Assistant retry was not claimed')
    expect(retry.fenceToken).not.toBe(reserved.fenceToken)

    const proposalPayload = assistantPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message,
      status: 'awaiting_confirmation',
      revision: 4,
    })
    await jobs.writeAssistantProgress(
      'local',
      jobId,
      sessionId,
      turnId,
      3,
      2,
      retry.fenceToken,
      proposalPayload,
      1,
      'awaiting_confirmation'
    )
    const confirmPayload = assistantPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message,
      status: 'running',
      revision: 5,
    })
    const confirmation = await jobs.claimAssistantConfirmation(
      'local',
      jobId,
      sessionId,
      turnId,
      4,
      confirmPayload,
      1
    )
    expect(confirmation).toMatchObject({
      kind: 'claimed',
      turn: { state: 'confirming' },
    })
    if (confirmation.kind !== 'claimed') {
      throw new Error('Assistant confirmation was not claimed')
    }
    expect(confirmation.confirmationKey).toMatch(
      /^assistant-confirm-[a-f0-9]{64}$/u
    )
    await expect(
      jobs.getAssistantTurn('local', jobId, sessionId, turnId)
    ).resolves.toMatchObject({
      state: 'confirming',
      confirmationKey: confirmation.confirmationKey,
    })
    await expect(
      jobs.claimAssistantConfirmation(
        'local',
        jobId,
        sessionId,
        turnId,
        5,
        confirmPayload,
        1
      )
    ).resolves.toEqual({ kind: 'turn_active' })
  })

  it('tombstones deleted first-message keys and rejects recreated-session ABA', async () => {
    const path = await temporaryDatabasePath()
    const resumes = await openStudentStore(path)
    const jobs = await openJobStore(path)
    const resume = await resumes.put(
      'local',
      createEmptyStudentResumeDraft(),
      0
    )
    if (resume.kind !== 'saved') throw new Error('Resume was not saved')
    const policyResumeId = resume.document.id
    await jobs.putJob('local', 'job-local-tombstone', '{"title":"Role"}', 0)
    const firstInput = {
      jobId: 'job-local-tombstone',
      jobRevision: 1,
      sessionId: 'session-local-tombstone',
      expectedSessionId: null,
      expectedSessionRevision: 0,
      studentResumeId: policyResumeId,
      studentResumeRevision: resume.document.revision,
      idempotencyKey: 'local-tombstone-first-key',
      requestFingerprint: '6'.repeat(64),
      turnId: 'local-tombstone-first-turn',
      userMessage: {
        id: 'local-tombstone-message',
        role: 'user' as const,
        content: 'First message',
      },
      sessionPayload: assistantPayload({
        sessionId: 'session-local-tombstone',
        jobId: 'job-local-tombstone',
        turnId: 'local-tombstone-first-turn',
        idempotencyKey: 'local-tombstone-first-key',
        message: 'First message',
        status: 'running',
        revision: 1,
      }),
      turnCount: 1,
    }
    const first = await jobs.reserveAssistantTurn('local', firstInput)
    if (first.kind !== 'reserved')
      throw new Error('First assistant turn was not reserved')
    await jobs.writeAssistantProgress(
      'local',
      firstInput.jobId,
      firstInput.sessionId,
      firstInput.turnId,
      1,
      1,
      first.fenceToken,
      assistantPayload({
        sessionId: firstInput.sessionId,
        jobId: firstInput.jobId,
        turnId: firstInput.turnId,
        idempotencyKey: firstInput.idempotencyKey,
        message: 'First message',
        status: 'completed',
        revision: 2,
      }),
      1,
      'completed'
    )
    await jobs.deleteAssistantSession(
      'local',
      firstInput.jobId,
      firstInput.sessionId,
      2,
      true
    )
    await expect(
      jobs.reserveAssistantTurn('local', {
        ...firstInput,
        sessionId: 'session-local-tombstone-retry',
        expectedSessionId: null,
        turnId: 'local-tombstone-replay-turn',
      })
    ).resolves.toMatchObject({ kind: 'idempotency_tombstoned' })

    const abaJobId = 'job-local-assistant-aba'
    await jobs.putJob('local', abaJobId, '{"title":"ABA role"}', 0)
    const firstSessionId = 'session-local-aba-first'
    const firstTurnId = 'turn-local-aba-first'
    const firstKey = 'local-assistant-aba-key-1'
    const firstPayload = assistantPayload({
      sessionId: firstSessionId,
      jobId: abaJobId,
      turnId: firstTurnId,
      idempotencyKey: firstKey,
      message: 'First session message',
      status: 'running',
      revision: 1,
    })
    const firstAbaSession = await jobs.reserveAssistantTurn('local', {
      jobId: abaJobId,
      jobRevision: 1,
      sessionId: firstSessionId,
      expectedSessionId: null,
      expectedSessionRevision: 0,
      studentResumeId: policyResumeId,
      studentResumeRevision: resume.document.revision,
      idempotencyKey: firstKey,
      requestFingerprint: '7'.repeat(64),
      turnId: firstTurnId,
      userMessage: {
        id: 'local-aba-msg-1',
        role: 'user',
        content: 'First session message',
      },
      sessionPayload: firstPayload,
      turnCount: 1,
    })
    if (firstAbaSession.kind !== 'reserved')
      throw new Error('First ABA turn was not reserved')
    await jobs.writeAssistantProgress(
      'local',
      abaJobId,
      firstSessionId,
      firstTurnId,
      1,
      1,
      firstAbaSession.fenceToken,
      assistantPayload({
        sessionId: firstSessionId,
        jobId: abaJobId,
        turnId: firstTurnId,
        idempotencyKey: firstKey,
        message: 'First session message',
        status: 'completed',
        revision: 2,
      }),
      1,
      'completed'
    )
    await jobs.deleteAssistantSession(
      'local',
      abaJobId,
      firstSessionId,
      2,
      true
    )

    const secondSessionId = 'session-local-aba-second'
    const secondTurnId = 'turn-local-aba-second'
    const secondKey = 'local-assistant-aba-key-2'
    const second = await jobs.reserveAssistantTurn('local', {
      jobId: abaJobId,
      jobRevision: 1,
      sessionId: secondSessionId,
      expectedSessionId: null,
      expectedSessionRevision: 0,
      studentResumeId: policyResumeId,
      studentResumeRevision: resume.document.revision,
      idempotencyKey: secondKey,
      requestFingerprint: '8'.repeat(64),
      turnId: secondTurnId,
      userMessage: {
        id: 'local-aba-msg-2',
        role: 'user',
        content: 'Second session message',
      },
      sessionPayload: assistantPayload({
        sessionId: secondSessionId,
        jobId: abaJobId,
        turnId: secondTurnId,
        idempotencyKey: secondKey,
        message: 'Second session message',
        status: 'running',
        revision: 1,
      }),
      turnCount: 1,
    })
    if (second.kind !== 'reserved')
      throw new Error('Second ABA turn was not reserved')
    await jobs.writeAssistantProgress(
      'local',
      abaJobId,
      secondSessionId,
      secondTurnId,
      1,
      1,
      second.fenceToken,
      assistantPayload({
        sessionId: secondSessionId,
        jobId: abaJobId,
        turnId: secondTurnId,
        idempotencyKey: secondKey,
        message: 'Second session message',
        status: 'completed',
        revision: 2,
      }),
      1,
      'completed'
    )
    await expect(
      jobs.reserveAssistantTurn('local', {
        jobId: abaJobId,
        jobRevision: 1,
        sessionId: secondSessionId,
        expectedSessionId: firstSessionId,
        expectedSessionRevision: 2,
        studentResumeId: policyResumeId,
        studentResumeRevision: resume.document.revision,
        idempotencyKey: 'local-assistant-aba-key-3',
        requestFingerprint: '9'.repeat(64),
        turnId: 'turn-local-aba-stale',
        userMessage: {
          id: 'local-aba-msg-3',
          role: 'user',
          content: 'Stale session message',
        },
        sessionPayload: '{"turns":["stale"]}',
        turnCount: 2,
      })
    ).resolves.toMatchObject({ kind: 'session_id_conflict' })
  })
})
