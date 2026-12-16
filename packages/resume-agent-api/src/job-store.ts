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

import { createHash, randomBytes } from 'node:crypto'
import { chmod, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import type {
  AssistantConfirmationClaimResult,
  AssistantProgressWriteResult,
  AssistantSessionDeleteResult,
  AssistantTurnOperationState,
  AssistantTurnReservationInput,
  AssistantTurnReserveResult,
  AssistantTurnRetryResult,
  AssistantTurnState,
  JobDeleteResult,
  JobRunOperation,
  JobRunReservationInput,
  JobRunReserveResult,
  JobWriteResult,
  StoredAssistantSession,
  StoredAssistantTurn,
  StoredJobRecord,
  WorkRateLimitPolicy,
} from './auth'

const LOCAL_OWNER_ID = 'local'
const LOCAL_JOB_SCHEMA_VERSION = 1
const MAX_LOCAL_JOB_PAYLOAD_BYTES = 1_048_576
const MAX_LOCAL_RUN_REQUEST_BYTES = 4_194_304
const DEFAULT_LIST_LIMIT = 200
const MAX_JOBS_PER_OWNER = 200
const MAX_RUNS_PER_JOB = 200
const MAX_ASSISTANT_SESSION_BYTES = 1_048_576
const MAX_ASSISTANT_SESSION_TURNS = 50
const DEFAULT_ASSISTANT_TURN_LEASE_MS = 5 * 60 * 1_000

interface JobRow {
  readonly job_id: string
  readonly revision: number | bigint
  readonly payload: string
  readonly created_at: number | bigint
  readonly updated_at: number | bigint
}

interface JobRunRow {
  readonly job_id: string
  readonly run_id: string
  readonly idempotency_key: string
  readonly request_fingerprint: string
  readonly job_revision: number | bigint
  readonly student_resume_id: string
  readonly student_resume_revision: number | bigint
  readonly state: 'pending' | 'started' | 'missing'
  readonly request_payload: string | null
  readonly created_at: number | bigint
  readonly updated_at: number | bigint
}

interface LocalAssistantSessionRow {
  readonly owner_id: string
  readonly job_id: string
  readonly session_id: string
  readonly revision: number | bigint
  readonly status: 'active' | 'stopped'
  readonly turn_count: number | bigint
  readonly payload: string
  readonly created_at: number | bigint
  readonly updated_at: number | bigint
}

interface LocalAssistantTurnRow {
  readonly owner_id: string
  readonly job_id: string
  readonly session_id: string
  readonly turn_id: string
  readonly idempotency_key: string
  readonly request_fingerprint: string
  readonly attempt: number | bigint
  readonly state: AssistantTurnOperationState
  readonly fence_token_hash: string | null
  readonly lease_expires_at: number | bigint | null
  readonly confirmation_key: string | null
  readonly created_at: number | bigint
  readonly updated_at: number | bigint
}

interface InMemoryAssistantTurn {
  readonly jobId: string
  readonly sessionId: string
  readonly turn: StoredAssistantTurn
  readonly fenceTokenHash: string | null
  readonly leaseExpiresAtMs: number | null
}

function assistantPayloadLimit(
  payload: string,
  turnCount: number
): 'payload_limit' | 'turn_limit_reached' | undefined {
  if (
    !payload ||
    payload.includes('\0') ||
    Buffer.byteLength(payload, 'utf8') > MAX_ASSISTANT_SESSION_BYTES
  ) {
    return 'payload_limit'
  }
  if (
    !Number.isSafeInteger(turnCount) ||
    turnCount < 0 ||
    turnCount > MAX_ASSISTANT_SESSION_TURNS
  ) {
    return 'turn_limit_reached'
  }
  return undefined
}

function assistantFenceHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

function assistantIdempotencyKeyHash(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex')
}

function assistantConfirmationKey(sessionId: string, turnId: string): string {
  const digest = createHash('sha256')
    .update(`${sessionId}\0${turnId}`, 'utf8')
    .digest('hex')
  return `assistant-confirm-${digest}`
}

function assistantTurnActive(state: AssistantTurnOperationState): boolean {
  return (
    state === 'running' ||
    state === 'awaiting_confirmation' ||
    state === 'confirming'
  )
}

export interface JobStore {
  listJobs(ownerId: string, limit?: number): Promise<StoredJobRecord[]>
  readJob(ownerId: string, jobId: string): Promise<StoredJobRecord | null>
  putJob(
    ownerId: string,
    jobId: string,
    payload: string,
    expectedRevision: number
  ): Promise<JobWriteResult>
  deleteJob(
    ownerId: string,
    jobId: string,
    expectedRevision: number
  ): Promise<JobDeleteResult>
  reserveJobRun(
    ownerId: string,
    input: JobRunReservationInput,
    workRateLimit?: WorkRateLimitPolicy
  ): Promise<JobRunReserveResult>
  getJobRun(
    ownerId: string,
    jobId: string,
    idempotencyKey: string
  ): Promise<JobRunOperation | null>
  getJobRunByRunId(
    ownerId: string,
    jobId: string,
    runId: string
  ): Promise<JobRunOperation | null>
  listJobRuns(
    ownerId: string,
    jobId: string,
    limit?: number
  ): Promise<JobRunOperation[]>
  markJobRunStarted(
    ownerId: string,
    jobId: string,
    idempotencyKey: string,
    runId: string,
    requestFingerprint: string
  ): Promise<boolean>
  markJobRunMissing(
    ownerId: string,
    jobId: string,
    idempotencyKey: string,
    runId: string,
    requestFingerprint: string
  ): Promise<boolean>
  getAssistantSession(
    ownerId: string,
    jobId: string
  ): Promise<StoredAssistantSession | null>
  getAssistantTurn(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string
  ): Promise<StoredAssistantTurn | null>
  reserveAssistantTurn(
    ownerId: string,
    input: AssistantTurnReservationInput,
    policy?: WorkRateLimitPolicy
  ): Promise<AssistantTurnReserveResult>
  writeAssistantProgress(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    attempt: number,
    fenceToken: string,
    payload: string,
    turnCount: number,
    operationState: Exclude<AssistantTurnState, 'cancelled' | 'confirming'>
  ): Promise<AssistantProgressWriteResult>
  claimAssistantConfirmation(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    payload: string,
    turnCount: number
  ): Promise<AssistantConfirmationClaimResult>
  claimAssistantTurnRetry(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    payload: string,
    turnCount: number,
    policy?: WorkRateLimitPolicy
  ): Promise<AssistantTurnRetryResult>
  cancelAssistantTurn(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    payload: string,
    turnCount: number
  ): Promise<AssistantProgressWriteResult>
  interruptAssistantTurn(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    attempt: number,
    fenceToken: string,
    payload: string,
    turnCount: number
  ): Promise<AssistantProgressWriteResult>
  deleteAssistantSession(
    ownerId: string,
    jobId: string,
    sessionId: string,
    expectedSessionRevision: number,
    confirmed: boolean
  ): Promise<AssistantSessionDeleteResult>
  close?(): void
}

/**
 * Authenticated job data uses AuthService's encrypted account store. This
 * adapter keeps the HTTP layer on one store contract without weakening that
 * storage boundary.
 */
export class AuthServiceJobStore implements JobStore {
  constructor(
    private readonly auth: {
      listJobs(userId: string, limit?: number): Promise<StoredJobRecord[]>
      readJob(userId: string, jobId: string): Promise<StoredJobRecord | null>
      putJob(
        userId: string,
        jobId: string,
        payload: string,
        expectedRevision: number
      ): Promise<JobWriteResult>
      deleteJob(
        userId: string,
        jobId: string,
        expectedRevision: number
      ): Promise<JobDeleteResult>
      reserveJobRun(
        userId: string,
        input: JobRunReservationInput,
        policy: WorkRateLimitPolicy
      ): Promise<JobRunReserveResult>
      getJobRun(
        userId: string,
        jobId: string,
        idempotencyKey: string
      ): Promise<JobRunOperation | null>
      getJobRunByRunId(
        userId: string,
        jobId: string,
        runId: string
      ): Promise<JobRunOperation | null>
      listJobRuns(
        userId: string,
        jobId: string,
        limit?: number
      ): Promise<JobRunOperation[]>
      markJobRunStarted(
        userId: string,
        jobId: string,
        idempotencyKey: string,
        runId: string,
        requestFingerprint: string
      ): Promise<boolean>
      markJobRunMissing(
        userId: string,
        jobId: string,
        idempotencyKey: string,
        runId: string,
        requestFingerprint: string
      ): Promise<boolean>
      getAssistantSession(
        ownerId: string,
        jobId: string
      ): Promise<StoredAssistantSession | null>
      getAssistantTurn(
        ownerId: string,
        jobId: string,
        sessionId: string,
        turnId: string
      ): Promise<StoredAssistantTurn | null>
      reserveAssistantTurn(
        ownerId: string,
        input: AssistantTurnReservationInput,
        policy: WorkRateLimitPolicy
      ): Promise<AssistantTurnReserveResult>
      writeAssistantProgress(
        ownerId: string,
        jobId: string,
        sessionId: string,
        turnId: string,
        expectedSessionRevision: number,
        attempt: number,
        fenceToken: string,
        payload: string,
        turnCount: number,
        operationState: Exclude<AssistantTurnState, 'cancelled' | 'confirming'>
      ): Promise<AssistantProgressWriteResult>
      claimAssistantConfirmation(
        ownerId: string,
        jobId: string,
        sessionId: string,
        turnId: string,
        expectedSessionRevision: number,
        payload: string,
        turnCount: number
      ): Promise<AssistantConfirmationClaimResult>
      claimAssistantTurnRetry(
        ownerId: string,
        jobId: string,
        sessionId: string,
        turnId: string,
        expectedSessionRevision: number,
        payload: string,
        turnCount: number,
        policy: WorkRateLimitPolicy
      ): Promise<AssistantTurnRetryResult>
      cancelAssistantTurn(
        ownerId: string,
        jobId: string,
        sessionId: string,
        turnId: string,
        expectedSessionRevision: number,
        payload: string,
        turnCount: number
      ): Promise<AssistantProgressWriteResult>
      interruptAssistantTurn(
        ownerId: string,
        jobId: string,
        sessionId: string,
        turnId: string,
        attempt: number,
        fenceToken: string,
        payload: string,
        turnCount: number
      ): Promise<AssistantProgressWriteResult>
      deleteAssistantSession(
        ownerId: string,
        jobId: string,
        sessionId: string,
        expectedSessionRevision: number,
        confirmed: boolean
      ): Promise<AssistantSessionDeleteResult>
    }
  ) {}

  listJobs(ownerId: string, limit?: number): Promise<StoredJobRecord[]> {
    return this.auth.listJobs(ownerId, limit)
  }

  readJob(ownerId: string, jobId: string): Promise<StoredJobRecord | null> {
    return this.auth.readJob(ownerId, jobId)
  }

  putJob(
    ownerId: string,
    jobId: string,
    payload: string,
    expectedRevision: number
  ): Promise<JobWriteResult> {
    return this.auth.putJob(ownerId, jobId, payload, expectedRevision)
  }

  deleteJob(
    ownerId: string,
    jobId: string,
    expectedRevision: number
  ): Promise<JobDeleteResult> {
    return this.auth.deleteJob(ownerId, jobId, expectedRevision)
  }

  reserveJobRun(
    ownerId: string,
    input: JobRunReservationInput,
    workRateLimit?: WorkRateLimitPolicy
  ): Promise<JobRunReserveResult> {
    if (!workRateLimit) {
      throw new Error('Authenticated job runs require a quota policy')
    }
    return this.auth.reserveJobRun(ownerId, input, workRateLimit)
  }

  getJobRun(
    ownerId: string,
    jobId: string,
    idempotencyKey: string
  ): Promise<JobRunOperation | null> {
    return this.auth.getJobRun(ownerId, jobId, idempotencyKey)
  }

  getJobRunByRunId(
    ownerId: string,
    jobId: string,
    runId: string
  ): Promise<JobRunOperation | null> {
    return this.auth.getJobRunByRunId(ownerId, jobId, runId)
  }

  listJobRuns(
    ownerId: string,
    jobId: string,
    limit?: number
  ): Promise<JobRunOperation[]> {
    return this.auth.listJobRuns(ownerId, jobId, limit)
  }

  markJobRunStarted(
    ownerId: string,
    jobId: string,
    idempotencyKey: string,
    runId: string,
    requestFingerprint: string
  ): Promise<boolean> {
    return this.auth.markJobRunStarted(
      ownerId,
      jobId,
      idempotencyKey,
      runId,
      requestFingerprint
    )
  }

  markJobRunMissing(
    ownerId: string,
    jobId: string,
    idempotencyKey: string,
    runId: string,
    requestFingerprint: string
  ): Promise<boolean> {
    return this.auth.markJobRunMissing(
      ownerId,
      jobId,
      idempotencyKey,
      runId,
      requestFingerprint
    )
  }

  getAssistantSession(
    ownerId: string,
    jobId: string
  ): Promise<StoredAssistantSession | null> {
    return this.auth.getAssistantSession(ownerId, jobId)
  }

  getAssistantTurn(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string
  ): Promise<StoredAssistantTurn | null> {
    return this.auth.getAssistantTurn(ownerId, jobId, sessionId, turnId)
  }

  reserveAssistantTurn(
    ownerId: string,
    input: AssistantTurnReservationInput,
    policy?: WorkRateLimitPolicy
  ): Promise<AssistantTurnReserveResult> {
    if (!policy) {
      throw new Error('Authenticated assistant turns require a quota policy')
    }
    return this.auth.reserveAssistantTurn(ownerId, input, policy)
  }

  writeAssistantProgress(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    attempt: number,
    fenceToken: string,
    payload: string,
    turnCount: number,
    operationState: Exclude<AssistantTurnState, 'cancelled' | 'confirming'>
  ): Promise<AssistantProgressWriteResult> {
    return this.auth.writeAssistantProgress(
      ownerId,
      jobId,
      sessionId,
      turnId,
      expectedSessionRevision,
      attempt,
      fenceToken,
      payload,
      turnCount,
      operationState
    )
  }

  claimAssistantConfirmation(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    payload: string,
    turnCount: number
  ): Promise<AssistantConfirmationClaimResult> {
    return this.auth.claimAssistantConfirmation(
      ownerId,
      jobId,
      sessionId,
      turnId,
      expectedSessionRevision,
      payload,
      turnCount
    )
  }

  claimAssistantTurnRetry(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    payload: string,
    turnCount: number,
    policy?: WorkRateLimitPolicy
  ): Promise<AssistantTurnRetryResult> {
    if (!policy) {
      throw new Error('Authenticated assistant retries require a quota policy')
    }
    return this.auth.claimAssistantTurnRetry(
      ownerId,
      jobId,
      sessionId,
      turnId,
      expectedSessionRevision,
      payload,
      turnCount,
      policy
    )
  }

  cancelAssistantTurn(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    payload: string,
    turnCount: number
  ): Promise<AssistantProgressWriteResult> {
    return this.auth.cancelAssistantTurn(
      ownerId,
      jobId,
      sessionId,
      turnId,
      expectedSessionRevision,
      payload,
      turnCount
    )
  }

  interruptAssistantTurn(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    attempt: number,
    fenceToken: string,
    payload: string,
    turnCount: number
  ): Promise<AssistantProgressWriteResult> {
    return this.auth.interruptAssistantTurn(
      ownerId,
      jobId,
      sessionId,
      turnId,
      attempt,
      fenceToken,
      payload,
      turnCount
    )
  }

  deleteAssistantSession(
    ownerId: string,
    jobId: string,
    sessionId: string,
    expectedSessionRevision: number,
    confirmed: boolean
  ): Promise<AssistantSessionDeleteResult> {
    return this.auth.deleteAssistantSession(
      ownerId,
      jobId,
      sessionId,
      expectedSessionRevision,
      confirmed
    )
  }
}

/** Test and embedded server store. The local application runtime uses SQLite. */
export class InMemoryJobStore implements JobStore {
  private readonly jobs = new Map<string, StoredJobRecord>()
  private readonly operations = new Map<string, JobRunOperation>()
  private runIds = new Set<string>()
  private readonly assistantSessions = new Map<string, StoredAssistantSession>()
  private readonly assistantTurns = new Map<string, InMemoryAssistantTurn>()
  private readonly assistantTombstones = new Set<string>()

  async listJobs(
    ownerId: string,
    limit = DEFAULT_LIST_LIMIT
  ): Promise<StoredJobRecord[]> {
    this.ensureLocalOwner(ownerId)
    return [...this.jobs.values()]
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .slice(0, this.listLimit(limit))
      .map((job) => structuredClone(job))
  }

  async readJob(
    ownerId: string,
    jobId: string
  ): Promise<StoredJobRecord | null> {
    this.ensureLocalOwner(ownerId)
    const job = this.jobs.get(jobId)
    return job ? structuredClone(job) : null
  }

  async putJob(
    ownerId: string,
    jobId: string,
    payload: string,
    expectedRevision: number
  ): Promise<JobWriteResult> {
    this.ensureLocalOwner(ownerId)
    const existing = this.jobs.get(jobId)
    if (expectedRevision === 0 && existing) {
      return existing.payload === payload
        ? { kind: 'saved', job: structuredClone(existing) }
        : { kind: 'conflict', revision: existing.revision }
    }
    if ((existing?.revision ?? 0) !== expectedRevision) {
      return existing
        ? { kind: 'conflict', revision: existing.revision }
        : { kind: 'not_found' }
    }
    if (!existing && this.jobs.size >= MAX_JOBS_PER_OWNER) {
      return { kind: 'job_limit_reached' }
    }
    const now = new Date().toISOString()
    const saved: StoredJobRecord = {
      id: jobId,
      revision: expectedRevision + 1,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      payload,
    }
    this.jobs.set(jobId, saved)
    return { kind: 'saved', job: structuredClone(saved) }
  }

  async deleteJob(
    ownerId: string,
    jobId: string,
    expectedRevision: number
  ): Promise<JobDeleteResult> {
    this.ensureLocalOwner(ownerId)
    const existing = this.jobs.get(jobId)
    if (!existing) return { kind: 'not_found' }
    if (existing.revision !== expectedRevision) {
      return {
        kind: 'conflict',
        revision: existing.revision,
        reason: 'revision',
      }
    }
    if (
      [...this.operations.values()].some(
        (operation) =>
          operation.jobId === jobId && operation.state === 'pending'
      )
    ) {
      return {
        kind: 'conflict',
        revision: existing.revision,
        reason: 'pending_run',
      }
    }
    const activeAssistantTurn = [...this.assistantTurns.values()].find(
      (entry) => entry.jobId === jobId && assistantTurnActive(entry.turn.state)
    )
    if (activeAssistantTurn) {
      return {
        kind: 'conflict',
        revision: existing.revision,
        reason: 'assistant_turn_active',
      }
    }
    this.jobs.delete(jobId)
    for (const [key, operation] of this.operations) {
      if (operation.jobId === jobId) {
        this.operations.delete(key)
        this.runIds.delete(operation.runId)
      }
    }
    this.assistantSessions.delete(jobId)
    for (const [key, entry] of this.assistantTurns) {
      if (entry.jobId === jobId) this.assistantTurns.delete(key)
    }
    for (const key of this.assistantTombstones) {
      if (key.startsWith(`${jobId}\0`)) this.assistantTombstones.delete(key)
    }
    return { kind: 'deleted' }
  }

  async reserveJobRun(
    ownerId: string,
    input: JobRunReservationInput,
    _workRateLimit?: WorkRateLimitPolicy
  ): Promise<JobRunReserveResult> {
    this.ensureLocalOwner(ownerId)
    const key = this.operationKey(input.jobId, input.idempotencyKey)
    const existing = this.operations.get(key)
    if (existing) {
      return existing.requestFingerprint === input.requestFingerprint
        ? { kind: 'existing', operation: structuredClone(existing) }
        : { kind: 'idempotency_conflict' }
    }
    const job = this.jobs.get(input.jobId)
    if (!job) return { kind: 'job_not_found' }
    if (job.revision !== input.jobRevision) {
      return { kind: 'job_revision_conflict', revision: job.revision }
    }
    const runCount = [...this.operations.values()].filter(
      (operation) => operation.jobId === input.jobId
    ).length
    if (runCount >= MAX_RUNS_PER_JOB) {
      return { kind: 'job_run_limit_reached' }
    }
    if (this.runIds.has(input.runId)) return { kind: 'run_id_conflict' }
    const now = new Date().toISOString()
    const operation: JobRunOperation = {
      ownerId,
      jobId: input.jobId,
      runId: input.runId,
      idempotencyKey: input.idempotencyKey,
      requestFingerprint: input.requestFingerprint,
      jobRevision: input.jobRevision,
      studentResumeId: input.studentResumeId,
      studentResumeRevision: input.studentResumeRevision,
      state: 'pending',
      createdAt: now,
      updatedAt: now,
      requestPayload: input.requestPayload,
    }
    this.operations.set(key, operation)
    this.runIds.add(input.runId)
    return { kind: 'reserved', operation: structuredClone(operation) }
  }

  async getJobRun(
    ownerId: string,
    jobId: string,
    idempotencyKey: string
  ): Promise<JobRunOperation | null> {
    this.ensureLocalOwner(ownerId)
    const operation = this.operations.get(
      this.operationKey(jobId, idempotencyKey)
    )
    return operation ? structuredClone(operation) : null
  }

  async getJobRunByRunId(
    ownerId: string,
    jobId: string,
    runId: string
  ): Promise<JobRunOperation | null> {
    this.ensureLocalOwner(ownerId)
    const operation = [...this.operations.values()].find(
      (candidate) => candidate.jobId === jobId && candidate.runId === runId
    )
    return operation ? structuredClone(operation) : null
  }

  async listJobRuns(
    ownerId: string,
    jobId: string,
    limit = DEFAULT_LIST_LIMIT
  ): Promise<JobRunOperation[]> {
    this.ensureLocalOwner(ownerId)
    return [...this.operations.values()]
      .filter((operation) => operation.jobId === jobId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, this.listLimit(limit))
      .map((operation) => structuredClone(operation))
  }

  async markJobRunStarted(
    ownerId: string,
    jobId: string,
    idempotencyKey: string,
    runId: string,
    requestFingerprint: string
  ): Promise<boolean> {
    return this.transitionOperation(
      ownerId,
      jobId,
      idempotencyKey,
      runId,
      requestFingerprint,
      'started'
    )
  }

  async markJobRunMissing(
    ownerId: string,
    jobId: string,
    idempotencyKey: string,
    runId: string,
    requestFingerprint: string
  ): Promise<boolean> {
    return this.transitionOperation(
      ownerId,
      jobId,
      idempotencyKey,
      runId,
      requestFingerprint,
      'missing'
    )
  }

  async getAssistantSession(
    ownerId: string,
    jobId: string
  ): Promise<StoredAssistantSession | null> {
    this.ensureLocalOwner(ownerId)
    const session = this.assistantSessions.get(jobId)
    return session ? structuredClone(session) : null
  }

  async getAssistantTurn(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string
  ): Promise<StoredAssistantTurn | null> {
    this.ensureLocalOwner(ownerId)
    const entry = this.assistantTurns.get(this.assistantTurnKey(jobId, turnId))
    return entry?.sessionId === sessionId ? structuredClone(entry.turn) : null
  }

  async reserveAssistantTurn(
    ownerId: string,
    input: AssistantTurnReservationInput
  ): Promise<AssistantTurnReserveResult> {
    this.ensureLocalOwner(ownerId)
    const existingTurn = [...this.assistantTurns.values()].find(
      (entry) =>
        entry.jobId === input.jobId &&
        entry.turn.idempotencyKey === input.idempotencyKey
    )
    if (existingTurn) {
      if (existingTurn.turn.requestFingerprint !== input.requestFingerprint) {
        return { kind: 'idempotency_conflict' }
      }
      const session = this.assistantSessions.get(input.jobId)
      if (!session) throw new Error('Local assistant session is unavailable')
      return {
        kind: 'existing',
        session: structuredClone(session),
        turn: structuredClone(existingTurn.turn),
      }
    }
    if (
      this.assistantTombstones.has(
        `${input.jobId}\0${assistantIdempotencyKeyHash(input.idempotencyKey)}`
      )
    ) {
      return { kind: 'idempotency_tombstoned' }
    }
    const job = this.jobs.get(input.jobId)
    if (!job) return { kind: 'job_not_found' }
    if (job.revision !== input.jobRevision) {
      return { kind: 'job_revision_conflict', revision: job.revision }
    }
    const existingSession = this.assistantSessions.get(input.jobId)
    if ((existingSession?.id ?? null) !== input.expectedSessionId) {
      return { kind: 'session_id_conflict' }
    }
    if (!existingSession && input.expectedSessionRevision !== 0) {
      return { kind: 'session_not_found' }
    }
    if (existingSession && existingSession.id !== input.sessionId) {
      return { kind: 'session_id_conflict' }
    }
    const currentRevision = existingSession?.revision ?? 0
    if (currentRevision !== input.expectedSessionRevision) {
      return { kind: 'session_revision_conflict', revision: currentRevision }
    }
    if (existingSession?.status === 'stopped') {
      return { kind: 'session_stopped' }
    }
    const currentTurnCount = existingSession?.turnCount ?? 0
    if (input.turnCount !== currentTurnCount + 1) {
      return { kind: 'turn_limit_reached' }
    }
    const payloadLimit = assistantPayloadLimit(
      input.sessionPayload,
      input.turnCount
    )
    if (payloadLimit) return { kind: payloadLimit }
    const active = [...this.assistantTurns.values()].find(
      (entry) =>
        entry.jobId === input.jobId && assistantTurnActive(entry.turn.state)
    )
    if (active) {
      return {
        kind: 'turn_active',
        turnId: active.turn.turnId,
        state: active.turn.state,
      }
    }
    if (
      this.assistantTurns.has(this.assistantTurnKey(input.jobId, input.turnId))
    ) {
      return { kind: 'turn_id_conflict' }
    }
    const now = Date.now()
    const leaseExpires = now + DEFAULT_ASSISTANT_TURN_LEASE_MS
    const fenceToken = randomBytes(32).toString('base64url')
    const session: StoredAssistantSession = {
      id: input.sessionId,
      jobId: input.jobId,
      revision: currentRevision + 1,
      status: 'active',
      createdAt: existingSession?.createdAt ?? new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
      turnCount: input.turnCount,
      payload: input.sessionPayload,
    }
    const turn: StoredAssistantTurn = {
      turnId: input.turnId,
      idempotencyKey: input.idempotencyKey,
      requestFingerprint: input.requestFingerprint,
      attempt: 1,
      state: 'running',
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
      leaseExpiresAt: new Date(leaseExpires).toISOString(),
    }
    this.assistantSessions.set(input.jobId, session)
    this.assistantTurns.set(this.assistantTurnKey(input.jobId, input.turnId), {
      jobId: input.jobId,
      sessionId: input.sessionId,
      turn,
      fenceTokenHash: assistantFenceHash(fenceToken),
      leaseExpiresAtMs: leaseExpires,
    })
    return {
      kind: 'reserved',
      session: structuredClone(session),
      turn: structuredClone(turn),
      fenceToken,
    }
  }

  async writeAssistantProgress(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    attempt: number,
    fenceToken: string,
    payload: string,
    turnCount: number,
    operationState: Exclude<AssistantTurnState, 'cancelled' | 'confirming'>
  ): Promise<AssistantProgressWriteResult> {
    this.ensureLocalOwner(ownerId)
    const session = this.assistantSessions.get(jobId)
    if (!session || session.id !== sessionId)
      return { kind: 'session_not_found' }
    if (session.revision !== expectedSessionRevision) {
      return { kind: 'session_revision_conflict', revision: session.revision }
    }
    if (session.turnCount !== turnCount) return { kind: 'turn_count_conflict' }
    const entry = this.assistantTurns.get(this.assistantTurnKey(jobId, turnId))
    if (!entry || entry.sessionId !== sessionId)
      return { kind: 'turn_not_found' }
    if (
      (entry.turn.state !== 'running' && entry.turn.state !== 'confirming') ||
      entry.turn.attempt !== attempt ||
      entry.fenceTokenHash !== assistantFenceHash(fenceToken)
    ) {
      return { kind: 'fence_conflict' }
    }
    if (entry.turn.state === 'confirming' && operationState === 'running') {
      return { kind: 'turn_state_conflict' }
    }
    const payloadLimit = assistantPayloadLimit(payload, turnCount)
    if (payloadLimit) return { kind: payloadLimit }
    const now = Date.now()
    const leaseExpires =
      operationState === 'running'
        ? now + DEFAULT_ASSISTANT_TURN_LEASE_MS
        : null
    const updatedSession: StoredAssistantSession = {
      ...session,
      revision: session.revision + 1,
      updatedAt: new Date(now).toISOString(),
      payload,
    }
    const updatedTurn: StoredAssistantTurn = {
      ...entry.turn,
      state: operationState,
      updatedAt: new Date(now).toISOString(),
      ...(leaseExpires === null
        ? { leaseExpiresAt: undefined, confirmationKey: undefined }
        : { leaseExpiresAt: new Date(leaseExpires).toISOString() }),
    }
    this.assistantSessions.set(jobId, updatedSession)
    this.assistantTurns.set(this.assistantTurnKey(jobId, turnId), {
      ...entry,
      turn: updatedTurn,
      fenceTokenHash:
        leaseExpires === null ? null : assistantFenceHash(fenceToken),
      leaseExpiresAtMs: leaseExpires,
    })
    return {
      kind: 'saved',
      session: structuredClone(updatedSession),
      turn: structuredClone(updatedTurn),
    }
  }

  async claimAssistantConfirmation(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    payload: string,
    turnCount: number
  ): Promise<AssistantConfirmationClaimResult> {
    this.ensureLocalOwner(ownerId)
    const session = this.assistantSessions.get(jobId)
    if (!session || session.id !== sessionId)
      return { kind: 'session_not_found' }
    if (session.revision !== expectedSessionRevision) {
      return { kind: 'session_revision_conflict', revision: session.revision }
    }
    if (session.turnCount !== turnCount) return { kind: 'turn_count_conflict' }
    const entry = this.assistantTurns.get(this.assistantTurnKey(jobId, turnId))
    if (!entry || entry.sessionId !== sessionId)
      return { kind: 'turn_not_found' }
    const now = Date.now()
    const expiredConfirming =
      entry.turn.state === 'confirming' && (entry.leaseExpiresAtMs ?? 0) <= now
    if (entry.turn.state === 'confirming' && !expiredConfirming) {
      return { kind: 'turn_active' }
    }
    if (entry.turn.state !== 'awaiting_confirmation' && !expiredConfirming) {
      return { kind: 'turn_not_claimable' }
    }
    const payloadLimit = assistantPayloadLimit(payload, turnCount)
    if (payloadLimit) return { kind: payloadLimit }
    const fenceToken = randomBytes(32).toString('base64url')
    const leaseExpires = now + DEFAULT_ASSISTANT_TURN_LEASE_MS
    const confirmationKey =
      entry.turn.confirmationKey ?? assistantConfirmationKey(sessionId, turnId)
    const updatedSession: StoredAssistantSession = {
      ...session,
      revision: session.revision + 1,
      updatedAt: new Date(now).toISOString(),
      payload,
    }
    const updatedTurn: StoredAssistantTurn = {
      ...entry.turn,
      state: 'confirming',
      updatedAt: new Date(now).toISOString(),
      leaseExpiresAt: new Date(leaseExpires).toISOString(),
      confirmationKey,
    }
    this.assistantSessions.set(jobId, updatedSession)
    this.assistantTurns.set(this.assistantTurnKey(jobId, turnId), {
      ...entry,
      turn: updatedTurn,
      fenceTokenHash: assistantFenceHash(fenceToken),
      leaseExpiresAtMs: leaseExpires,
    })
    return {
      kind: 'claimed',
      session: structuredClone(updatedSession),
      turn: structuredClone(updatedTurn),
      fenceToken,
      confirmationKey,
    }
  }

  async claimAssistantTurnRetry(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    payload: string,
    turnCount: number,
    _policy?: WorkRateLimitPolicy
  ): Promise<AssistantTurnRetryResult> {
    this.ensureLocalOwner(ownerId)
    const session = this.assistantSessions.get(jobId)
    if (!session || session.id !== sessionId)
      return { kind: 'session_not_found' }
    if (session.revision !== expectedSessionRevision) {
      return { kind: 'session_revision_conflict', revision: session.revision }
    }
    if (session.turnCount !== turnCount) return { kind: 'turn_count_conflict' }
    const entry = this.assistantTurns.get(this.assistantTurnKey(jobId, turnId))
    if (!entry || entry.sessionId !== sessionId)
      return { kind: 'turn_not_found' }
    const now = Date.now()
    const retryable =
      entry.turn.state === 'failed' ||
      entry.turn.state === 'interrupted' ||
      entry.turn.state === 'outcome_unknown'
    const expiredRunning =
      entry.turn.state === 'running' && (entry.leaseExpiresAtMs ?? 0) <= now
    if (entry.turn.state === 'running' && !expiredRunning) {
      return { kind: 'turn_active' }
    }
    if (!retryable && !expiredRunning) return { kind: 'turn_not_retryable' }
    const payloadLimit = assistantPayloadLimit(payload, turnCount)
    if (payloadLimit) return { kind: payloadLimit }
    const fenceToken = randomBytes(32).toString('base64url')
    const leaseExpires = now + DEFAULT_ASSISTANT_TURN_LEASE_MS
    const updatedSession: StoredAssistantSession = {
      ...session,
      revision: session.revision + 1,
      status: 'active',
      updatedAt: new Date(now).toISOString(),
      payload,
    }
    const updatedTurn: StoredAssistantTurn = {
      ...entry.turn,
      attempt: entry.turn.attempt + 1,
      state: 'running',
      updatedAt: new Date(now).toISOString(),
      leaseExpiresAt: new Date(leaseExpires).toISOString(),
      confirmationKey: undefined,
    }
    this.assistantSessions.set(jobId, updatedSession)
    this.assistantTurns.set(this.assistantTurnKey(jobId, turnId), {
      ...entry,
      turn: updatedTurn,
      fenceTokenHash: assistantFenceHash(fenceToken),
      leaseExpiresAtMs: leaseExpires,
    })
    return {
      kind: 'claimed',
      session: structuredClone(updatedSession),
      turn: structuredClone(updatedTurn),
      fenceToken,
    }
  }

  async cancelAssistantTurn(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    payload: string,
    turnCount: number
  ): Promise<AssistantProgressWriteResult> {
    this.ensureLocalOwner(ownerId)
    const session = this.assistantSessions.get(jobId)
    if (!session || session.id !== sessionId)
      return { kind: 'session_not_found' }
    if (session.revision !== expectedSessionRevision) {
      return { kind: 'session_revision_conflict', revision: session.revision }
    }
    if (session.turnCount !== turnCount) return { kind: 'turn_count_conflict' }
    const entry = this.assistantTurns.get(this.assistantTurnKey(jobId, turnId))
    if (!entry || entry.sessionId !== sessionId)
      return { kind: 'turn_not_found' }
    if (entry.turn.state === 'confirming') {
      return { kind: 'confirmation_in_progress' }
    }
    if (!assistantTurnActive(entry.turn.state))
      return { kind: 'turn_state_conflict' }
    const payloadLimit = assistantPayloadLimit(payload, turnCount)
    if (payloadLimit) return { kind: payloadLimit }
    const now = Date.now()
    const updatedSession = {
      ...session,
      revision: session.revision + 1,
      updatedAt: new Date(now).toISOString(),
      payload,
    }
    const updatedTurn: StoredAssistantTurn = {
      ...entry.turn,
      state: 'cancelled',
      updatedAt: new Date(now).toISOString(),
      leaseExpiresAt: undefined,
      confirmationKey: undefined,
    }
    this.assistantSessions.set(jobId, updatedSession)
    this.assistantTurns.set(this.assistantTurnKey(jobId, turnId), {
      ...entry,
      turn: updatedTurn,
      fenceTokenHash: null,
      leaseExpiresAtMs: null,
    })
    return {
      kind: 'saved',
      session: structuredClone(updatedSession),
      turn: structuredClone(updatedTurn),
    }
  }

  async interruptAssistantTurn(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    attempt: number,
    fenceToken: string,
    payload: string,
    turnCount: number
  ): Promise<AssistantProgressWriteResult> {
    this.ensureLocalOwner(ownerId)
    const session = this.assistantSessions.get(jobId)
    if (!session || session.id !== sessionId)
      return { kind: 'session_not_found' }
    if (session.turnCount !== turnCount) return { kind: 'turn_count_conflict' }
    const entry = this.assistantTurns.get(this.assistantTurnKey(jobId, turnId))
    if (!entry || entry.sessionId !== sessionId)
      return { kind: 'turn_not_found' }
    if (
      entry.turn.state !== 'running' ||
      entry.turn.attempt !== attempt ||
      entry.fenceTokenHash !== assistantFenceHash(fenceToken)
    ) {
      return { kind: 'fence_conflict' }
    }
    const payloadLimit = assistantPayloadLimit(payload, turnCount)
    if (payloadLimit) return { kind: payloadLimit }
    const now = Date.now()
    const updatedSession = {
      ...session,
      revision: session.revision + 1,
      updatedAt: new Date(now).toISOString(),
      payload,
    }
    const updatedTurn: StoredAssistantTurn = {
      ...entry.turn,
      state: 'interrupted',
      updatedAt: new Date(now).toISOString(),
      leaseExpiresAt: undefined,
      confirmationKey: undefined,
    }
    this.assistantSessions.set(jobId, updatedSession)
    this.assistantTurns.set(this.assistantTurnKey(jobId, turnId), {
      ...entry,
      turn: updatedTurn,
      fenceTokenHash: null,
      leaseExpiresAtMs: null,
    })
    return {
      kind: 'saved',
      session: structuredClone(updatedSession),
      turn: structuredClone(updatedTurn),
    }
  }

  async deleteAssistantSession(
    ownerId: string,
    jobId: string,
    sessionId: string,
    expectedSessionRevision: number,
    confirmed: boolean
  ): Promise<AssistantSessionDeleteResult> {
    this.ensureLocalOwner(ownerId)
    if (!confirmed) return { kind: 'confirmation_required' }
    const session = this.assistantSessions.get(jobId)
    if (!session || session.id !== sessionId) return { kind: 'not_found' }
    if (session.revision !== expectedSessionRevision) {
      return { kind: 'session_revision_conflict', revision: session.revision }
    }
    const active = [...this.assistantTurns.values()].find(
      (entry) => entry.jobId === jobId && assistantTurnActive(entry.turn.state)
    )
    if (active) return { kind: 'turn_active', turnId: active.turn.turnId }
    this.assistantSessions.delete(jobId)
    for (const [key, entry] of this.assistantTurns) {
      if (entry.jobId === jobId) {
        this.assistantTombstones.add(
          `${jobId}\0${assistantIdempotencyKeyHash(entry.turn.idempotencyKey)}`
        )
        this.assistantTurns.delete(key)
      }
    }
    return { kind: 'deleted' }
  }

  private ensureLocalOwner(ownerId: string): void {
    if (ownerId !== LOCAL_OWNER_ID) {
      throw new Error('Local job store owner is invalid')
    }
  }

  private assistantTurnKey(jobId: string, turnId: string): string {
    return `${jobId}\0${turnId}`
  }

  private listLimit(limit: number): number {
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > DEFAULT_LIST_LIMIT
    ) {
      throw new Error('Job list limit is invalid')
    }
    return limit
  }

  private operationKey(jobId: string, idempotencyKey: string): string {
    return `${jobId}\0${idempotencyKey}`
  }

  private transitionOperation(
    ownerId: string,
    jobId: string,
    idempotencyKey: string,
    runId: string,
    requestFingerprint: string,
    state: 'started' | 'missing'
  ): Promise<boolean> {
    this.ensureLocalOwner(ownerId)
    const key = this.operationKey(jobId, idempotencyKey)
    const existing = this.operations.get(key)
    if (
      !existing ||
      existing.runId !== runId ||
      existing.requestFingerprint !== requestFingerprint
    ) {
      return Promise.resolve(false)
    }
    if (existing.state === state) return Promise.resolve(true)
    const canTransition =
      state === 'started'
        ? existing.state === 'pending'
        : existing.state === 'pending' || existing.state === 'started'
    if (!canTransition) return Promise.resolve(false)
    this.operations.set(key, {
      ...existing,
      state,
      updatedAt: new Date().toISOString(),
      requestPayload: undefined,
    })
    return Promise.resolve(true)
  }
}

/**
 * Single-user, unauthenticated local mode stores job records alongside Runs
 * and the local student resume database. It is not used for authenticated or
 * public deployments; those use AuthService and AES-GCM encrypted payloads.
 */
export class SqliteLocalJobStore implements JobStore {
  private closed = false

  private constructor(private readonly database: DatabaseSync) {}

  static async open(path: string): Promise<SqliteLocalJobStore> {
    if (!path.trim()) throw new Error('Local job database path is invalid')
    const databasePath = path
    let database: DatabaseSync | undefined
    try {
      await mkdir(dirname(databasePath), { recursive: true, mode: 0o700 })
      database = new DatabaseSync(databasePath, {
        allowExtension: false,
        enableDoubleQuotedStringLiterals: false,
      })
      database.exec(`
        PRAGMA busy_timeout = 5000;
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS resume_agent_local_job_schema (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          version INTEGER NOT NULL CHECK (version >= 1)
        ) STRICT;
        INSERT INTO resume_agent_local_job_schema (singleton, version)
        VALUES (1, ${LOCAL_JOB_SCHEMA_VERSION})
        ON CONFLICT(singleton) DO NOTHING;
        CREATE TABLE IF NOT EXISTS resume_agent_local_jobs (
          owner_id TEXT NOT NULL CHECK (owner_id = 'local'),
          job_id TEXT NOT NULL,
          revision INTEGER NOT NULL CHECK (revision >= 1),
          payload TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (owner_id, job_id)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS resume_agent_local_job_runs (
          owner_id TEXT NOT NULL CHECK (owner_id = 'local'),
          job_id TEXT NOT NULL,
          run_id TEXT NOT NULL UNIQUE,
          idempotency_key TEXT NOT NULL,
          request_fingerprint TEXT NOT NULL,
          job_revision INTEGER NOT NULL CHECK (job_revision >= 1),
          student_resume_id TEXT NOT NULL,
          student_resume_revision INTEGER NOT NULL CHECK (student_resume_revision >= 1),
          state TEXT NOT NULL CHECK (state IN ('pending', 'started', 'missing')),
          request_payload TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (owner_id, job_id, idempotency_key),
          FOREIGN KEY (owner_id, job_id)
            REFERENCES resume_agent_local_jobs(owner_id, job_id) ON DELETE CASCADE
        ) STRICT;
        CREATE INDEX IF NOT EXISTS resume_agent_local_job_runs_by_job
          ON resume_agent_local_job_runs(owner_id, job_id, created_at DESC);
        CREATE TABLE IF NOT EXISTS resume_agent_local_assistant_sessions (
          owner_id TEXT NOT NULL CHECK (owner_id = 'local'),
          job_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          revision INTEGER NOT NULL CHECK (revision >= 1),
          status TEXT NOT NULL CHECK (status IN ('active', 'stopped')),
          turn_count INTEGER NOT NULL
            CHECK (turn_count >= 0 AND turn_count <= ${MAX_ASSISTANT_SESSION_TURNS}),
          payload TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (owner_id, job_id),
          UNIQUE (owner_id, job_id, session_id),
          FOREIGN KEY (owner_id, job_id)
            REFERENCES resume_agent_local_jobs(owner_id, job_id) ON DELETE CASCADE
        ) STRICT;
        CREATE TABLE IF NOT EXISTS resume_agent_local_assistant_turns (
          owner_id TEXT NOT NULL CHECK (owner_id = 'local'),
          job_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          turn_id TEXT NOT NULL,
          idempotency_key TEXT NOT NULL,
          request_fingerprint TEXT NOT NULL,
          attempt INTEGER NOT NULL CHECK (attempt >= 1),
          state TEXT NOT NULL CHECK (state IN (
            'running', 'awaiting_confirmation', 'confirming', 'completed',
            'failed', 'cancelled', 'interrupted', 'outcome_unknown'
          )),
          fence_token_hash TEXT,
          lease_expires_at INTEGER,
          confirmation_key TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (owner_id, job_id, session_id, turn_id),
          UNIQUE (owner_id, job_id, idempotency_key),
          FOREIGN KEY (owner_id, job_id, session_id)
            REFERENCES resume_agent_local_assistant_sessions(owner_id, job_id, session_id)
            ON DELETE CASCADE,
          CHECK (
            (state IN ('running', 'confirming') AND fence_token_hash IS NOT NULL
              AND lease_expires_at IS NOT NULL)
            OR
            (state NOT IN ('running', 'confirming') AND fence_token_hash IS NULL
              AND lease_expires_at IS NULL)
          ),
          CHECK (
            (state = 'confirming' AND confirmation_key IS NOT NULL)
            OR (state <> 'confirming' AND confirmation_key IS NULL)
          )
        ) STRICT;
        CREATE INDEX IF NOT EXISTS resume_agent_local_assistant_turns_active
          ON resume_agent_local_assistant_turns(owner_id, job_id, updated_at)
          WHERE state IN ('running', 'awaiting_confirmation', 'confirming');
        CREATE TABLE IF NOT EXISTS resume_agent_local_assistant_idempotency_tombstones (
          owner_id TEXT NOT NULL CHECK (owner_id = 'local'),
          job_id TEXT NOT NULL,
          idempotency_key_hash TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (owner_id, job_id, idempotency_key_hash),
          FOREIGN KEY (owner_id, job_id)
            REFERENCES resume_agent_local_jobs(owner_id, job_id) ON DELETE CASCADE
        ) STRICT;
      `)
      const schema = database
        .prepare(
          'SELECT version FROM resume_agent_local_job_schema WHERE singleton = 1'
        )
        .get() as { version?: number | bigint } | undefined
      if (Number(schema?.version) !== LOCAL_JOB_SCHEMA_VERSION) {
        throw new Error('Local job database schema is unsupported')
      }
      for (const filePath of [
        databasePath,
        `${databasePath}-wal`,
        `${databasePath}-shm`,
      ]) {
        try {
          await chmod(filePath, 0o600)
        } catch (error) {
          if ((error as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') {
            throw error
          }
        }
      }
      return new SqliteLocalJobStore(database)
    } catch (error) {
      try {
        database?.close()
      } catch {
        // Preserve the stable open error.
      }
      throw error
    }
  }

  async listJobs(
    ownerId: string,
    limit = DEFAULT_LIST_LIMIT
  ): Promise<StoredJobRecord[]> {
    this.ensureLocalOwner(ownerId)
    const boundedLimit = this.listLimit(limit)
    try {
      const rows = this.database
        .prepare(
          `SELECT job_id, revision, payload, created_at, updated_at
           FROM resume_agent_local_jobs WHERE owner_id = ?
           ORDER BY updated_at DESC, job_id LIMIT ?`
        )
        .all(LOCAL_OWNER_ID, boundedLimit) as unknown as JobRow[]
      return rows.map((row) => this.toJob(row))
    } catch {
      throw new Error('Local job store could not list jobs')
    }
  }

  async readJob(
    ownerId: string,
    jobId: string
  ): Promise<StoredJobRecord | null> {
    this.ensureLocalOwner(ownerId)
    this.ensureJobId(jobId)
    try {
      const row = this.database
        .prepare(
          `SELECT job_id, revision, payload, created_at, updated_at
           FROM resume_agent_local_jobs WHERE owner_id = ? AND job_id = ?`
        )
        .get(LOCAL_OWNER_ID, jobId) as unknown as JobRow | undefined
      return row ? this.toJob(row) : null
    } catch {
      throw new Error('Local job store could not read a job')
    }
  }

  async putJob(
    ownerId: string,
    jobId: string,
    payload: string,
    expectedRevision: number
  ): Promise<JobWriteResult> {
    this.ensureLocalOwner(ownerId)
    this.ensureJobId(jobId)
    if (
      !payload ||
      Buffer.byteLength(payload, 'utf8') > MAX_LOCAL_JOB_PAYLOAD_BYTES ||
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 0 ||
      expectedRevision >= Number.MAX_SAFE_INTEGER
    ) {
      throw new Error('Local job payload is invalid')
    }
    const now = Date.now()
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const existing = this.database
        .prepare(
          `SELECT job_id, revision, payload, created_at, updated_at
           FROM resume_agent_local_jobs WHERE owner_id = ? AND job_id = ?`
        )
        .get(LOCAL_OWNER_ID, jobId) as unknown as JobRow | undefined
      const currentRevision = Number(existing?.revision ?? 0)
      if (expectedRevision === 0 && existing) {
        this.database.exec('COMMIT')
        return existing.payload === payload
          ? { kind: 'saved', job: this.toJob(existing) }
          : { kind: 'conflict', revision: currentRevision }
      }
      if (currentRevision !== expectedRevision) {
        this.database.exec('COMMIT')
        return existing
          ? { kind: 'conflict', revision: currentRevision }
          : { kind: 'not_found' }
      }
      if (!existing) {
        const count = this.database
          .prepare(
            'SELECT COUNT(*) AS count FROM resume_agent_local_jobs WHERE owner_id = ?'
          )
          .get(LOCAL_OWNER_ID) as { count: number | bigint }
        if (Number(count.count) >= MAX_JOBS_PER_OWNER) {
          this.database.exec('COMMIT')
          return { kind: 'job_limit_reached' }
        }
      }
      const revision = currentRevision + 1
      if (existing) {
        this.database
          .prepare(
            `UPDATE resume_agent_local_jobs SET revision = ?, payload = ?,
             updated_at = ? WHERE owner_id = ? AND job_id = ? AND revision = ?`
          )
          .run(revision, payload, now, LOCAL_OWNER_ID, jobId, expectedRevision)
      } else {
        this.database
          .prepare(
            `INSERT INTO resume_agent_local_jobs (
              owner_id, job_id, revision, payload, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(LOCAL_OWNER_ID, jobId, revision, payload, now, now)
      }
      const row = this.database
        .prepare(
          `SELECT job_id, revision, payload, created_at, updated_at
           FROM resume_agent_local_jobs WHERE owner_id = ? AND job_id = ?`
        )
        .get(LOCAL_OWNER_ID, jobId) as unknown as JobRow | undefined
      if (!row) throw new Error('Local job write was not visible')
      const job = this.toJob(row)
      this.database.exec('COMMIT')
      return { kind: 'saved', job }
    } catch (error) {
      try {
        this.database.exec('ROLLBACK')
      } catch {
        // Preserve the stable storage error.
      }
      throw error
    }
  }

  async deleteJob(
    ownerId: string,
    jobId: string,
    expectedRevision: number
  ): Promise<JobDeleteResult> {
    this.ensureLocalOwner(ownerId)
    this.ensureJobId(jobId)
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
      throw new Error('Local job revision is invalid')
    }
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const row = this.database
        .prepare(
          `SELECT revision FROM resume_agent_local_jobs
           WHERE owner_id = ? AND job_id = ?`
        )
        .get(LOCAL_OWNER_ID, jobId) as
        | { revision?: number | bigint }
        | undefined
      if (!row) {
        this.database.exec('COMMIT')
        return { kind: 'not_found' }
      }
      const revision = Number(row.revision)
      if (revision !== expectedRevision) {
        this.database.exec('COMMIT')
        return { kind: 'conflict', revision, reason: 'revision' }
      }
      const pending = this.database
        .prepare(
          `SELECT 1 AS pending FROM resume_agent_local_job_runs
           WHERE owner_id = ? AND job_id = ? AND state = 'pending' LIMIT 1`
        )
        .get(LOCAL_OWNER_ID, jobId)
      if (pending) {
        this.database.exec('COMMIT')
        return { kind: 'conflict', revision, reason: 'pending_run' }
      }
      const activeAssistantTurn = this.database
        .prepare(
          `SELECT turn_id FROM resume_agent_local_assistant_turns
           WHERE owner_id = ? AND job_id = ?
             AND state IN ('running', 'awaiting_confirmation', 'confirming')
           LIMIT 1`
        )
        .get(LOCAL_OWNER_ID, jobId) as { turn_id?: string } | undefined
      if (activeAssistantTurn) {
        this.database.exec('COMMIT')
        return {
          kind: 'conflict',
          revision,
          reason: 'assistant_turn_active',
        }
      }
      this.database
        .prepare(
          `DELETE FROM resume_agent_local_jobs
           WHERE owner_id = ? AND job_id = ? AND revision = ?`
        )
        .run(LOCAL_OWNER_ID, jobId, expectedRevision)
      this.database.exec('COMMIT')
      return { kind: 'deleted' }
    } catch (error) {
      try {
        this.database.exec('ROLLBACK')
      } catch {
        // Preserve the stable storage error.
      }
      throw error
    }
  }

  async reserveJobRun(
    ownerId: string,
    input: JobRunReservationInput,
    _workRateLimit?: WorkRateLimitPolicy
  ): Promise<JobRunReserveResult> {
    this.ensureLocalOwner(ownerId)
    this.ensureJobId(input.jobId)
    this.ensureJobId(input.runId)
    if (
      !input.idempotencyKey.trim() ||
      input.idempotencyKey.length > 128 ||
      !/^[a-f0-9]{64}$/u.test(input.requestFingerprint) ||
      !Number.isSafeInteger(input.jobRevision) ||
      input.jobRevision < 1 ||
      !input.studentResumeId.trim() ||
      input.studentResumeId.length > 128 ||
      !Number.isSafeInteger(input.studentResumeRevision) ||
      input.studentResumeRevision < 1 ||
      !input.requestPayload ||
      Buffer.byteLength(input.requestPayload, 'utf8') >
        MAX_LOCAL_RUN_REQUEST_BYTES
    ) {
      throw new Error('Local job run reservation is invalid')
    }
    const now = Date.now()
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const existing = this.database
        .prepare(
          `SELECT job_id, run_id, idempotency_key, request_fingerprint,
             job_revision, student_resume_id, student_resume_revision, state, request_payload,
             created_at, updated_at
           FROM resume_agent_local_job_runs
           WHERE owner_id = ? AND job_id = ? AND idempotency_key = ?`
        )
        .get(LOCAL_OWNER_ID, input.jobId, input.idempotencyKey) as unknown as
        | JobRunRow
        | undefined
      if (existing) {
        this.database.exec('COMMIT')
        return existing.request_fingerprint === input.requestFingerprint
          ? { kind: 'existing', operation: this.toOperation(existing) }
          : { kind: 'idempotency_conflict' }
      }
      const job = this.database
        .prepare(
          `SELECT revision FROM resume_agent_local_jobs
           WHERE owner_id = ? AND job_id = ?`
        )
        .get(LOCAL_OWNER_ID, input.jobId) as
        | { revision?: number | bigint }
        | undefined
      if (!job) {
        this.database.exec('COMMIT')
        return { kind: 'job_not_found' }
      }
      const currentJobRevision = Number(job.revision)
      if (currentJobRevision !== input.jobRevision) {
        this.database.exec('COMMIT')
        return {
          kind: 'job_revision_conflict',
          revision: currentJobRevision,
        }
      }
      const studentResume = this.database
        .prepare(
          `SELECT document_id, revision FROM student_resume_documents
           WHERE owner_id = ?`
        )
        .get(LOCAL_OWNER_ID) as
        | { document_id?: string; revision?: number | bigint }
        | undefined
      if (studentResume?.document_id !== input.studentResumeId) {
        this.database.exec('COMMIT')
        return {
          kind: 'student_resume_revision_conflict',
          resumeId: studentResume?.document_id ?? null,
          revision: Number(studentResume?.revision ?? 0),
        }
      }
      const currentResumeRevision = Number(studentResume?.revision ?? 0)
      if (currentResumeRevision !== input.studentResumeRevision) {
        this.database.exec('COMMIT')
        return {
          kind: 'student_resume_revision_conflict',
          resumeId: studentResume?.document_id ?? null,
          revision: currentResumeRevision,
        }
      }
      const runCount = this.database
        .prepare(
          `SELECT COUNT(*) AS count FROM resume_agent_local_job_runs
           WHERE owner_id = ? AND job_id = ?`
        )
        .get(LOCAL_OWNER_ID, input.jobId) as { count: number | bigint }
      if (Number(runCount.count) >= MAX_RUNS_PER_JOB) {
        this.database.exec('COMMIT')
        return { kind: 'job_run_limit_reached' }
      }
      const hasRunTable = this.database
        .prepare(
          "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'resume_agent_runs'"
        )
        .get()
      const runIdExists = hasRunTable
        ? this.database
            .prepare(
              `SELECT 1 AS present FROM resume_agent_local_job_runs
               WHERE run_id = ?
               UNION ALL
               SELECT 1 AS present FROM resume_agent_runs
               WHERE id = ? LIMIT 1`
            )
            .get(input.runId, input.runId)
        : this.database
            .prepare(
              'SELECT 1 AS present FROM resume_agent_local_job_runs WHERE run_id = ?'
            )
            .get(input.runId)
      if (runIdExists) {
        this.database.exec('COMMIT')
        return { kind: 'run_id_conflict' }
      }
      this.database
        .prepare(
          `INSERT INTO resume_agent_local_job_runs (
            owner_id, job_id, run_id, idempotency_key, request_fingerprint,
            job_revision, student_resume_id, student_resume_revision, state, request_payload,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
        )
        .run(
          LOCAL_OWNER_ID,
          input.jobId,
          input.runId,
          input.idempotencyKey,
          input.requestFingerprint,
          input.jobRevision,
          input.studentResumeId,
          input.studentResumeRevision,
          input.requestPayload,
          now,
          now
        )
      const row = this.database
        .prepare(
          `SELECT job_id, run_id, idempotency_key, request_fingerprint,
             job_revision, student_resume_id, student_resume_revision, state, request_payload,
             created_at, updated_at
           FROM resume_agent_local_job_runs
           WHERE owner_id = ? AND job_id = ? AND idempotency_key = ?`
        )
        .get(
          LOCAL_OWNER_ID,
          input.jobId,
          input.idempotencyKey
        ) as unknown as JobRunRow
      const operation = this.toOperation(row)
      this.database.exec('COMMIT')
      return { kind: 'reserved', operation }
    } catch (error) {
      try {
        this.database.exec('ROLLBACK')
      } catch {
        // Preserve the storage error.
      }
      throw error
    }
  }

  async getJobRun(
    ownerId: string,
    jobId: string,
    idempotencyKey: string
  ): Promise<JobRunOperation | null> {
    this.ensureLocalOwner(ownerId)
    this.ensureJobId(jobId)
    return this.readOperation(
      'WHERE owner_id = ? AND job_id = ? AND idempotency_key = ?',
      LOCAL_OWNER_ID,
      jobId,
      idempotencyKey
    )
  }

  async getJobRunByRunId(
    ownerId: string,
    jobId: string,
    runId: string
  ): Promise<JobRunOperation | null> {
    this.ensureLocalOwner(ownerId)
    this.ensureJobId(jobId)
    this.ensureJobId(runId)
    return this.readOperation(
      'WHERE owner_id = ? AND job_id = ? AND run_id = ?',
      LOCAL_OWNER_ID,
      jobId,
      runId
    )
  }

  async listJobRuns(
    ownerId: string,
    jobId: string,
    limit = DEFAULT_LIST_LIMIT
  ): Promise<JobRunOperation[]> {
    this.ensureLocalOwner(ownerId)
    this.ensureJobId(jobId)
    const boundedLimit = this.listLimit(limit)
    try {
      const rows = this.database
        .prepare(
          `SELECT job_id, run_id, idempotency_key, request_fingerprint,
             job_revision, student_resume_id, student_resume_revision, state, request_payload,
             created_at, updated_at
           FROM resume_agent_local_job_runs
           WHERE owner_id = ? AND job_id = ?
           ORDER BY created_at DESC, run_id LIMIT ?`
        )
        .all(LOCAL_OWNER_ID, jobId, boundedLimit) as unknown as JobRunRow[]
      return rows.map((row) => this.toOperation(row, false))
    } catch {
      throw new Error('Local job store could not list runs')
    }
  }

  async markJobRunStarted(
    ownerId: string,
    jobId: string,
    idempotencyKey: string,
    runId: string,
    requestFingerprint: string
  ): Promise<boolean> {
    return this.transitionOperation(
      ownerId,
      jobId,
      idempotencyKey,
      runId,
      requestFingerprint,
      'started'
    )
  }

  async markJobRunMissing(
    ownerId: string,
    jobId: string,
    idempotencyKey: string,
    runId: string,
    requestFingerprint: string
  ): Promise<boolean> {
    return this.transitionOperation(
      ownerId,
      jobId,
      idempotencyKey,
      runId,
      requestFingerprint,
      'missing'
    )
  }

  async getAssistantSession(
    ownerId: string,
    jobId: string
  ): Promise<StoredAssistantSession | null> {
    this.ensureLocalOwner(ownerId)
    this.ensureJobId(jobId)
    const row = this.readAssistantSessionRowByJob(jobId)
    return row ? this.toAssistantSession(row) : null
  }

  async getAssistantTurn(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string
  ): Promise<StoredAssistantTurn | null> {
    this.ensureLocalOwner(ownerId)
    this.ensureJobId(jobId)
    this.ensureJobId(sessionId)
    this.ensureJobId(turnId)
    const row = this.readAssistantTurnRow(jobId, sessionId, turnId)
    return row ? this.toAssistantTurn(row) : null
  }

  async reserveAssistantTurn(
    ownerId: string,
    input: AssistantTurnReservationInput
  ): Promise<AssistantTurnReserveResult> {
    this.ensureLocalOwner(ownerId)
    this.ensureJobId(input.jobId)
    this.ensureJobId(input.sessionId)
    this.ensureJobId(input.turnId)
    const payloadLimit = assistantPayloadLimit(
      input.sessionPayload,
      input.turnCount
    )
    if (payloadLimit) return { kind: payloadLimit }
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const existingTurn = this.database
        .prepare(
          `SELECT owner_id, job_id, session_id, turn_id, idempotency_key,
                  request_fingerprint, attempt, state, fence_token_hash,
                  lease_expires_at, confirmation_key, created_at, updated_at
           FROM resume_agent_local_assistant_turns
           WHERE owner_id = ? AND job_id = ? AND idempotency_key = ?`
        )
        .get(LOCAL_OWNER_ID, input.jobId, input.idempotencyKey) as unknown as
        | LocalAssistantTurnRow
        | undefined
      if (existingTurn) {
        if (existingTurn.request_fingerprint !== input.requestFingerprint) {
          this.database.exec('COMMIT')
          return { kind: 'idempotency_conflict' }
        }
        const sessionRow = this.readAssistantSessionRowByJob(input.jobId)
        if (!sessionRow)
          throw new Error('Local assistant session is unavailable')
        const result = {
          kind: 'existing' as const,
          session: this.toAssistantSession(sessionRow),
          turn: this.toAssistantTurn(existingTurn),
        }
        this.database.exec('COMMIT')
        return result
      }

      const tombstone = this.database
        .prepare(
          `SELECT 1 AS present
           FROM resume_agent_local_assistant_idempotency_tombstones
           WHERE owner_id = ? AND job_id = ? AND idempotency_key_hash = ?`
        )
        .get(
          LOCAL_OWNER_ID,
          input.jobId,
          assistantIdempotencyKeyHash(input.idempotencyKey)
        )
      if (tombstone) {
        this.database.exec('COMMIT')
        return { kind: 'idempotency_tombstoned' }
      }

      const job = this.database
        .prepare(
          `SELECT revision FROM resume_agent_local_jobs
           WHERE owner_id = ? AND job_id = ?`
        )
        .get(LOCAL_OWNER_ID, input.jobId) as
        | { revision?: number | bigint }
        | undefined
      if (!job) {
        this.database.exec('COMMIT')
        return { kind: 'job_not_found' }
      }
      const jobRevision = Number(job.revision)
      if (jobRevision !== input.jobRevision) {
        this.database.exec('COMMIT')
        return { kind: 'job_revision_conflict', revision: jobRevision }
      }

      const resumeTable = this.database
        .prepare(
          `SELECT 1 AS present FROM sqlite_master
           WHERE type = 'table' AND name = 'student_resume_documents'`
        )
        .get()
      const resume = resumeTable
        ? (this.database
            .prepare(
              `SELECT document_id, revision FROM student_resume_documents
               WHERE owner_id = ?`
            )
            .get(LOCAL_OWNER_ID) as
            | { document_id?: string; revision?: number | bigint }
            | undefined)
        : undefined
      const currentResumeId = resume?.document_id ?? null
      const currentResumeRevision = Number(resume?.revision ?? 0)
      if (
        currentResumeId !== input.studentResumeId ||
        currentResumeRevision !== input.studentResumeRevision
      ) {
        this.database.exec('COMMIT')
        return {
          kind: 'student_resume_revision_conflict',
          resumeId: currentResumeId,
          revision: currentResumeRevision,
        }
      }

      const sessionRow = this.readAssistantSessionRowByJob(input.jobId)
      const currentSessionId = sessionRow?.session_id ?? null
      if (currentSessionId !== input.expectedSessionId) {
        this.database.exec('COMMIT')
        return { kind: 'session_id_conflict' }
      }
      if (!sessionRow && input.expectedSessionRevision !== 0) {
        this.database.exec('COMMIT')
        return { kind: 'session_not_found' }
      }
      if (sessionRow && sessionRow.session_id !== input.sessionId) {
        this.database.exec('COMMIT')
        return { kind: 'session_id_conflict' }
      }
      const currentSessionRevision = Number(sessionRow?.revision ?? 0)
      const currentTurnCount = Number(sessionRow?.turn_count ?? 0)
      if (currentSessionRevision !== input.expectedSessionRevision) {
        this.database.exec('COMMIT')
        return {
          kind: 'session_revision_conflict',
          revision: currentSessionRevision,
        }
      }
      if (sessionRow?.status === 'stopped') {
        this.database.exec('COMMIT')
        return { kind: 'session_stopped' }
      }
      if (input.turnCount !== currentTurnCount + 1) {
        this.database.exec('COMMIT')
        return { kind: 'turn_limit_reached' }
      }
      const activeTurn = this.database
        .prepare(
          `SELECT turn_id, state FROM resume_agent_local_assistant_turns
           WHERE owner_id = ? AND job_id = ?
             AND state IN ('running', 'awaiting_confirmation', 'confirming')
           LIMIT 1`
        )
        .get(LOCAL_OWNER_ID, input.jobId) as
        | { turn_id: string; state: AssistantTurnOperationState }
        | undefined
      if (activeTurn) {
        this.database.exec('COMMIT')
        return {
          kind: 'turn_active',
          turnId: activeTurn.turn_id,
          state: activeTurn.state,
        }
      }
      const countRow = this.database
        .prepare(
          `SELECT COUNT(*) AS count FROM resume_agent_local_assistant_turns
           WHERE owner_id = ? AND job_id = ?`
        )
        .get(LOCAL_OWNER_ID, input.jobId) as { count: number | bigint }
      if (Number(countRow.count) >= MAX_ASSISTANT_SESSION_TURNS) {
        this.database.exec('COMMIT')
        return { kind: 'turn_limit_reached' }
      }
      const duplicateTurnId = this.database
        .prepare(
          `SELECT 1 AS present FROM resume_agent_local_assistant_turns
           WHERE owner_id = ? AND job_id = ? AND session_id = ? AND turn_id = ?`
        )
        .get(LOCAL_OWNER_ID, input.jobId, input.sessionId, input.turnId)
      if (duplicateTurnId) {
        this.database.exec('COMMIT')
        return { kind: 'turn_id_conflict' }
      }

      const now = Date.now()
      const createdAt = Number(sessionRow?.created_at ?? now)
      const session = this.writeAssistantSessionInTransaction(
        input.jobId,
        input.sessionId,
        input.expectedSessionRevision,
        'active',
        input.turnCount,
        input.sessionPayload,
        createdAt,
        now
      )
      const fenceToken = randomBytes(32).toString('base64url')
      const leaseExpiresAt = now + DEFAULT_ASSISTANT_TURN_LEASE_MS
      this.database
        .prepare(
          `INSERT INTO resume_agent_local_assistant_turns (
             owner_id, job_id, session_id, turn_id, idempotency_key,
             request_fingerprint, attempt, state, fence_token_hash,
             lease_expires_at, confirmation_key, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, 1, 'running', ?, ?, NULL, ?, ?)`
        )
        .run(
          LOCAL_OWNER_ID,
          input.jobId,
          input.sessionId,
          input.turnId,
          input.idempotencyKey,
          input.requestFingerprint,
          assistantFenceHash(fenceToken),
          leaseExpiresAt,
          now,
          now
        )
      const turn: StoredAssistantTurn = {
        turnId: input.turnId,
        idempotencyKey: input.idempotencyKey,
        requestFingerprint: input.requestFingerprint,
        attempt: 1,
        state: 'running',
        createdAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
        leaseExpiresAt: new Date(leaseExpiresAt).toISOString(),
      }
      this.database.exec('COMMIT')
      return { kind: 'reserved', session, turn, fenceToken }
    } catch (error) {
      try {
        this.database.exec('ROLLBACK')
      } catch {
        // Preserve the stable local storage error.
      }
      throw error
    }
  }

  async writeAssistantProgress(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    attempt: number,
    fenceToken: string,
    payload: string,
    turnCount: number,
    operationState: Exclude<AssistantTurnState, 'cancelled' | 'confirming'>
  ): Promise<AssistantProgressWriteResult> {
    this.ensureLocalOwner(ownerId)
    this.ensureJobId(jobId)
    this.ensureJobId(sessionId)
    this.ensureJobId(turnId)
    const payloadLimit = assistantPayloadLimit(payload, turnCount)
    if (payloadLimit) return { kind: payloadLimit }
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const sessionRow = this.readAssistantSessionRowByJob(jobId)
      if (!sessionRow || sessionRow.session_id !== sessionId) {
        this.database.exec('COMMIT')
        return { kind: 'session_not_found' }
      }
      const currentRevision = Number(sessionRow.revision)
      if (currentRevision !== expectedSessionRevision) {
        this.database.exec('COMMIT')
        return { kind: 'session_revision_conflict', revision: currentRevision }
      }
      if (Number(sessionRow.turn_count) !== turnCount) {
        this.database.exec('COMMIT')
        return { kind: 'turn_count_conflict' }
      }
      const turnRow = this.readAssistantTurnRow(jobId, sessionId, turnId)
      if (!turnRow) {
        this.database.exec('COMMIT')
        return { kind: 'turn_not_found' }
      }
      if (
        (turnRow.state !== 'running' && turnRow.state !== 'confirming') ||
        Number(turnRow.attempt) !== attempt ||
        turnRow.fence_token_hash !== assistantFenceHash(fenceToken)
      ) {
        this.database.exec('COMMIT')
        return { kind: 'fence_conflict' }
      }
      if (turnRow.state === 'confirming' && operationState === 'running') {
        this.database.exec('COMMIT')
        return { kind: 'turn_state_conflict' }
      }
      const now = Date.now()
      const session = this.writeAssistantSessionInTransaction(
        jobId,
        sessionId,
        expectedSessionRevision,
        sessionRow.status,
        turnCount,
        payload,
        Number(sessionRow.created_at),
        now
      )
      const leaseExpiresAt =
        operationState === 'running'
          ? now + DEFAULT_ASSISTANT_TURN_LEASE_MS
          : null
      this.database
        .prepare(
          `UPDATE resume_agent_local_assistant_turns SET
             state = ?, fence_token_hash = ?, lease_expires_at = ?,
             confirmation_key = NULL, updated_at = ?
           WHERE owner_id = ? AND job_id = ? AND session_id = ? AND turn_id = ?
             AND attempt = ? AND state IN ('running', 'confirming')
             AND fence_token_hash = ?`
        )
        .run(
          operationState,
          leaseExpiresAt === null ? null : assistantFenceHash(fenceToken),
          leaseExpiresAt,
          now,
          LOCAL_OWNER_ID,
          jobId,
          sessionId,
          turnId,
          attempt,
          assistantFenceHash(fenceToken)
        )
      const updatedTurn = this.readAssistantTurnRow(jobId, sessionId, turnId)
      if (!updatedTurn) throw new Error('Local assistant turn update failed')
      const turn = this.toAssistantTurn(updatedTurn)
      this.database.exec('COMMIT')
      return { kind: 'saved', session, turn }
    } catch (error) {
      try {
        this.database.exec('ROLLBACK')
      } catch {
        // Preserve the local storage error.
      }
      throw error
    }
  }

  async claimAssistantConfirmation(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    payload: string,
    turnCount: number
  ): Promise<AssistantConfirmationClaimResult> {
    this.ensureLocalOwner(ownerId)
    this.ensureJobId(jobId)
    this.ensureJobId(sessionId)
    this.ensureJobId(turnId)
    const payloadLimit = assistantPayloadLimit(payload, turnCount)
    if (payloadLimit) return { kind: payloadLimit }
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const sessionRow = this.readAssistantSessionRowByJob(jobId)
      if (!sessionRow || sessionRow.session_id !== sessionId) {
        this.database.exec('COMMIT')
        return { kind: 'session_not_found' }
      }
      const revision = Number(sessionRow.revision)
      if (revision !== expectedSessionRevision) {
        this.database.exec('COMMIT')
        return { kind: 'session_revision_conflict', revision }
      }
      if (Number(sessionRow.turn_count) !== turnCount) {
        this.database.exec('COMMIT')
        return { kind: 'turn_count_conflict' }
      }
      const turnRow = this.readAssistantTurnRow(jobId, sessionId, turnId)
      if (!turnRow) {
        this.database.exec('COMMIT')
        return { kind: 'turn_not_found' }
      }
      const now = Date.now()
      const expired =
        turnRow.state === 'confirming' &&
        Number(turnRow.lease_expires_at ?? 0) <= now
      if (turnRow.state === 'confirming' && !expired) {
        this.database.exec('COMMIT')
        return { kind: 'turn_active' }
      }
      if (
        (turnRow.state !== 'awaiting_confirmation' && !expired) ||
        sessionRow.status !== 'active'
      ) {
        this.database.exec('COMMIT')
        return { kind: 'turn_not_claimable' }
      }
      const confirmationKey =
        turnRow.confirmation_key ?? assistantConfirmationKey(sessionId, turnId)
      const fenceToken = randomBytes(32).toString('base64url')
      const leaseExpiresAt = now + DEFAULT_ASSISTANT_TURN_LEASE_MS
      const session = this.writeAssistantSessionInTransaction(
        jobId,
        sessionId,
        expectedSessionRevision,
        'active',
        turnCount,
        payload,
        Number(sessionRow.created_at),
        now
      )
      this.database
        .prepare(
          `UPDATE resume_agent_local_assistant_turns SET
             state = 'confirming', fence_token_hash = ?, lease_expires_at = ?,
             confirmation_key = ?, updated_at = ?
           WHERE owner_id = ? AND job_id = ? AND session_id = ? AND turn_id = ?
             AND attempt = ? AND state = ?`
        )
        .run(
          assistantFenceHash(fenceToken),
          leaseExpiresAt,
          confirmationKey,
          now,
          LOCAL_OWNER_ID,
          jobId,
          sessionId,
          turnId,
          Number(turnRow.attempt),
          turnRow.state
        )
      const updatedTurn = this.readAssistantTurnRow(jobId, sessionId, turnId)
      if (!updatedTurn) throw new Error('Local assistant turn update failed')
      const turn = this.toAssistantTurn(updatedTurn)
      this.database.exec('COMMIT')
      return { kind: 'claimed', session, turn, fenceToken, confirmationKey }
    } catch (error) {
      try {
        this.database.exec('ROLLBACK')
      } catch {
        // Preserve the local storage error.
      }
      throw error
    }
  }

  async claimAssistantTurnRetry(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    payload: string,
    turnCount: number
  ): Promise<AssistantTurnRetryResult> {
    this.ensureLocalOwner(ownerId)
    this.ensureJobId(jobId)
    this.ensureJobId(sessionId)
    this.ensureJobId(turnId)
    const payloadLimit = assistantPayloadLimit(payload, turnCount)
    if (payloadLimit) return { kind: payloadLimit }
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const sessionRow = this.readAssistantSessionRowByJob(jobId)
      if (!sessionRow || sessionRow.session_id !== sessionId) {
        this.database.exec('COMMIT')
        return { kind: 'session_not_found' }
      }
      const revision = Number(sessionRow.revision)
      if (revision !== expectedSessionRevision) {
        this.database.exec('COMMIT')
        return { kind: 'session_revision_conflict', revision }
      }
      if (Number(sessionRow.turn_count) !== turnCount) {
        this.database.exec('COMMIT')
        return { kind: 'turn_count_conflict' }
      }
      const turnRow = this.readAssistantTurnRow(jobId, sessionId, turnId)
      if (!turnRow) {
        this.database.exec('COMMIT')
        return { kind: 'turn_not_found' }
      }
      const now = Date.now()
      const retryable =
        turnRow.state === 'failed' ||
        turnRow.state === 'interrupted' ||
        turnRow.state === 'outcome_unknown'
      const expiredRunning =
        turnRow.state === 'running' &&
        Number(turnRow.lease_expires_at ?? 0) <= now
      if (turnRow.state === 'running' && !expiredRunning) {
        this.database.exec('COMMIT')
        return { kind: 'turn_active' }
      }
      if (!retryable && !expiredRunning) {
        this.database.exec('COMMIT')
        return { kind: 'turn_not_retryable' }
      }
      const fenceToken = randomBytes(32).toString('base64url')
      const leaseExpiresAt = now + DEFAULT_ASSISTANT_TURN_LEASE_MS
      const attempt = Number(turnRow.attempt) + 1
      const session = this.writeAssistantSessionInTransaction(
        jobId,
        sessionId,
        expectedSessionRevision,
        'active',
        turnCount,
        payload,
        Number(sessionRow.created_at),
        now
      )
      this.database
        .prepare(
          `UPDATE resume_agent_local_assistant_turns SET
             state = 'running', attempt = ?, fence_token_hash = ?,
             lease_expires_at = ?, confirmation_key = NULL, updated_at = ?
           WHERE owner_id = ? AND job_id = ? AND session_id = ? AND turn_id = ?
             AND attempt = ? AND state = ?`
        )
        .run(
          attempt,
          assistantFenceHash(fenceToken),
          leaseExpiresAt,
          now,
          LOCAL_OWNER_ID,
          jobId,
          sessionId,
          turnId,
          Number(turnRow.attempt),
          turnRow.state
        )
      const updatedTurn = this.readAssistantTurnRow(jobId, sessionId, turnId)
      if (!updatedTurn) throw new Error('Local assistant turn update failed')
      const turn = this.toAssistantTurn(updatedTurn)
      this.database.exec('COMMIT')
      return { kind: 'claimed', session, turn, fenceToken }
    } catch (error) {
      try {
        this.database.exec('ROLLBACK')
      } catch {
        // Preserve the local storage error.
      }
      throw error
    }
  }

  async cancelAssistantTurn(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    payload: string,
    turnCount: number
  ): Promise<AssistantProgressWriteResult> {
    this.ensureLocalOwner(ownerId)
    this.ensureJobId(jobId)
    this.ensureJobId(sessionId)
    this.ensureJobId(turnId)
    const payloadLimit = assistantPayloadLimit(payload, turnCount)
    if (payloadLimit) return { kind: payloadLimit }
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const sessionRow = this.readAssistantSessionRowByJob(jobId)
      if (!sessionRow || sessionRow.session_id !== sessionId) {
        this.database.exec('COMMIT')
        return { kind: 'session_not_found' }
      }
      const revision = Number(sessionRow.revision)
      if (revision !== expectedSessionRevision) {
        this.database.exec('COMMIT')
        return { kind: 'session_revision_conflict', revision }
      }
      if (Number(sessionRow.turn_count) !== turnCount) {
        this.database.exec('COMMIT')
        return { kind: 'turn_count_conflict' }
      }
      const turnRow = this.readAssistantTurnRow(jobId, sessionId, turnId)
      if (!turnRow) {
        this.database.exec('COMMIT')
        return { kind: 'turn_not_found' }
      }
      if (turnRow.state === 'confirming') {
        this.database.exec('COMMIT')
        return { kind: 'confirmation_in_progress' }
      }
      if (!assistantTurnActive(turnRow.state)) {
        this.database.exec('COMMIT')
        return { kind: 'turn_state_conflict' }
      }
      const now = Date.now()
      const session = this.writeAssistantSessionInTransaction(
        jobId,
        sessionId,
        expectedSessionRevision,
        sessionRow.status,
        turnCount,
        payload,
        Number(sessionRow.created_at),
        now
      )
      this.database
        .prepare(
          `UPDATE resume_agent_local_assistant_turns SET
             state = 'cancelled', fence_token_hash = NULL,
             lease_expires_at = NULL, confirmation_key = NULL, updated_at = ?
           WHERE owner_id = ? AND job_id = ? AND session_id = ? AND turn_id = ?
             AND state IN ('running', 'awaiting_confirmation', 'confirming')`
        )
        .run(now, LOCAL_OWNER_ID, jobId, sessionId, turnId)
      const updatedTurn = this.readAssistantTurnRow(jobId, sessionId, turnId)
      if (!updatedTurn) throw new Error('Local assistant turn update failed')
      const turn = this.toAssistantTurn(updatedTurn)
      this.database.exec('COMMIT')
      return { kind: 'saved', session, turn }
    } catch (error) {
      try {
        this.database.exec('ROLLBACK')
      } catch {
        // Preserve the local storage error.
      }
      throw error
    }
  }

  async interruptAssistantTurn(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    attempt: number,
    fenceToken: string,
    payload: string,
    turnCount: number
  ): Promise<AssistantProgressWriteResult> {
    this.ensureLocalOwner(ownerId)
    this.ensureJobId(jobId)
    this.ensureJobId(sessionId)
    this.ensureJobId(turnId)
    const payloadLimit = assistantPayloadLimit(payload, turnCount)
    if (payloadLimit) return { kind: payloadLimit }
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const sessionRow = this.readAssistantSessionRowByJob(jobId)
      if (!sessionRow || sessionRow.session_id !== sessionId) {
        this.database.exec('COMMIT')
        return { kind: 'session_not_found' }
      }
      if (Number(sessionRow.turn_count) !== turnCount) {
        this.database.exec('COMMIT')
        return { kind: 'turn_count_conflict' }
      }
      const turnRow = this.readAssistantTurnRow(jobId, sessionId, turnId)
      if (!turnRow) {
        this.database.exec('COMMIT')
        return { kind: 'turn_not_found' }
      }
      if (
        turnRow.state !== 'running' ||
        Number(turnRow.attempt) !== attempt ||
        turnRow.fence_token_hash !== assistantFenceHash(fenceToken)
      ) {
        this.database.exec('COMMIT')
        return { kind: 'fence_conflict' }
      }
      const now = Date.now()
      const session = this.writeAssistantSessionInTransaction(
        jobId,
        sessionId,
        Number(sessionRow.revision),
        sessionRow.status,
        turnCount,
        payload,
        Number(sessionRow.created_at),
        now
      )
      this.database
        .prepare(
          `UPDATE resume_agent_local_assistant_turns SET
             state = 'interrupted', fence_token_hash = NULL,
             lease_expires_at = NULL, confirmation_key = NULL, updated_at = ?
           WHERE owner_id = ? AND job_id = ? AND session_id = ? AND turn_id = ?
             AND attempt = ? AND state = 'running' AND fence_token_hash = ?`
        )
        .run(
          now,
          LOCAL_OWNER_ID,
          jobId,
          sessionId,
          turnId,
          attempt,
          assistantFenceHash(fenceToken)
        )
      const updatedTurn = this.readAssistantTurnRow(jobId, sessionId, turnId)
      if (!updatedTurn) throw new Error('Local assistant turn update failed')
      const turn = this.toAssistantTurn(updatedTurn)
      this.database.exec('COMMIT')
      return { kind: 'saved', session, turn }
    } catch (error) {
      try {
        this.database.exec('ROLLBACK')
      } catch {
        // Preserve the local storage error.
      }
      throw error
    }
  }

  async deleteAssistantSession(
    ownerId: string,
    jobId: string,
    sessionId: string,
    expectedSessionRevision: number,
    confirmed: boolean
  ): Promise<AssistantSessionDeleteResult> {
    this.ensureLocalOwner(ownerId)
    this.ensureJobId(jobId)
    this.ensureJobId(sessionId)
    if (!confirmed) return { kind: 'confirmation_required' }
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const row = this.readAssistantSessionRowByJob(jobId)
      if (!row || row.session_id !== sessionId) {
        this.database.exec('COMMIT')
        return { kind: 'not_found' }
      }
      const revision = Number(row.revision)
      if (revision !== expectedSessionRevision) {
        this.database.exec('COMMIT')
        return { kind: 'session_revision_conflict', revision }
      }
      const active = this.database
        .prepare(
          `SELECT turn_id FROM resume_agent_local_assistant_turns
           WHERE owner_id = ? AND job_id = ? AND session_id = ?
             AND state IN ('running', 'awaiting_confirmation', 'confirming')
           LIMIT 1`
        )
        .get(LOCAL_OWNER_ID, jobId, sessionId) as
        | { turn_id?: string }
        | undefined
      if (active) {
        this.database.exec('COMMIT')
        return { kind: 'turn_active', turnId: active.turn_id ?? '' }
      }
      const turns = this.database
        .prepare(
          `SELECT idempotency_key FROM resume_agent_local_assistant_turns
           WHERE owner_id = ? AND job_id = ? AND session_id = ?`
        )
        .all(LOCAL_OWNER_ID, jobId, sessionId) as unknown as Array<{
        idempotency_key: string
      }>
      const addTombstone = this.database.prepare(
        `INSERT INTO resume_agent_local_assistant_idempotency_tombstones (
           owner_id, job_id, idempotency_key_hash, created_at
         ) VALUES (?, ?, ?, ?)
         ON CONFLICT(owner_id, job_id, idempotency_key_hash) DO NOTHING`
      )
      const now = Date.now()
      for (const turn of turns) {
        addTombstone.run(
          LOCAL_OWNER_ID,
          jobId,
          assistantIdempotencyKeyHash(turn.idempotency_key),
          now
        )
      }
      this.database
        .prepare(
          `DELETE FROM resume_agent_local_assistant_sessions
           WHERE owner_id = ? AND job_id = ? AND session_id = ? AND revision = ?`
        )
        .run(LOCAL_OWNER_ID, jobId, sessionId, expectedSessionRevision)
      this.database.exec('COMMIT')
      return { kind: 'deleted' }
    } catch (error) {
      try {
        this.database.exec('ROLLBACK')
      } catch {
        // Preserve the local storage error.
      }
      throw error
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.database.close()
  }

  private readAssistantSessionRowByJob(
    jobId: string
  ): LocalAssistantSessionRow | undefined {
    return this.database
      .prepare(
        `SELECT owner_id, job_id, session_id, revision, status, turn_count,
                payload, created_at, updated_at
         FROM resume_agent_local_assistant_sessions
         WHERE owner_id = ? AND job_id = ?`
      )
      .get(LOCAL_OWNER_ID, jobId) as unknown as
      | LocalAssistantSessionRow
      | undefined
  }

  private readAssistantTurnRow(
    jobId: string,
    sessionId: string,
    turnId: string
  ): LocalAssistantTurnRow | undefined {
    return this.database
      .prepare(
        `SELECT owner_id, job_id, session_id, turn_id, idempotency_key,
                request_fingerprint, attempt, state, fence_token_hash,
                lease_expires_at, confirmation_key, created_at, updated_at
         FROM resume_agent_local_assistant_turns
         WHERE owner_id = ? AND job_id = ? AND session_id = ? AND turn_id = ?`
      )
      .get(LOCAL_OWNER_ID, jobId, sessionId, turnId) as unknown as
      | LocalAssistantTurnRow
      | undefined
  }

  private toAssistantSession(
    row: LocalAssistantSessionRow
  ): StoredAssistantSession {
    const revision = Number(row.revision)
    const turnCount = Number(row.turn_count)
    const createdAt = Number(row.created_at)
    const updatedAt = Number(row.updated_at)
    if (
      !row.session_id ||
      !Number.isSafeInteger(revision) ||
      revision < 1 ||
      !['active', 'stopped'].includes(row.status) ||
      !Number.isSafeInteger(turnCount) ||
      turnCount < 0 ||
      turnCount > MAX_ASSISTANT_SESSION_TURNS ||
      !Number.isSafeInteger(createdAt) ||
      !Number.isSafeInteger(updatedAt)
    ) {
      throw new Error('Local assistant session record is invalid')
    }
    return {
      id: row.session_id,
      jobId: row.job_id,
      revision,
      status: row.status,
      createdAt: new Date(createdAt).toISOString(),
      updatedAt: new Date(updatedAt).toISOString(),
      turnCount,
      payload: row.payload,
    }
  }

  private toAssistantTurn(row: LocalAssistantTurnRow): StoredAssistantTurn {
    const attempt = Number(row.attempt)
    const createdAt = Number(row.created_at)
    const updatedAt = Number(row.updated_at)
    const leaseExpiresAt =
      row.lease_expires_at === null ? undefined : Number(row.lease_expires_at)
    const hasFence = row.fence_token_hash !== null
    if (
      !row.turn_id ||
      !row.idempotency_key ||
      !/^[a-f0-9]{64}$/u.test(row.request_fingerprint) ||
      !Number.isSafeInteger(attempt) ||
      attempt < 1 ||
      !Number.isSafeInteger(createdAt) ||
      !Number.isSafeInteger(updatedAt) ||
      (leaseExpiresAt !== undefined && !Number.isSafeInteger(leaseExpiresAt)) ||
      (row.state === 'running' || row.state === 'confirming') !==
        (hasFence && leaseExpiresAt !== undefined) ||
      (row.state !== 'running' &&
        row.state !== 'confirming' &&
        (hasFence || leaseExpiresAt !== undefined)) ||
      (row.state === 'confirming') !== (row.confirmation_key !== null)
    ) {
      throw new Error('Local assistant turn record is invalid')
    }
    return {
      turnId: row.turn_id,
      idempotencyKey: row.idempotency_key,
      requestFingerprint: row.request_fingerprint,
      attempt,
      state: row.state,
      createdAt: new Date(createdAt).toISOString(),
      updatedAt: new Date(updatedAt).toISOString(),
      ...(leaseExpiresAt === undefined
        ? {}
        : { leaseExpiresAt: new Date(leaseExpiresAt).toISOString() }),
      ...(row.confirmation_key === null
        ? {}
        : { confirmationKey: row.confirmation_key }),
    }
  }

  private writeAssistantSessionInTransaction(
    jobId: string,
    sessionId: string,
    expectedRevision: number,
    status: 'active' | 'stopped',
    turnCount: number,
    payload: string,
    createdAt: number,
    updatedAt: number
  ): StoredAssistantSession {
    const revision = expectedRevision + 1
    if (expectedRevision === 0) {
      this.database
        .prepare(
          `INSERT INTO resume_agent_local_assistant_sessions (
             owner_id, job_id, session_id, revision, status, turn_count,
             payload, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          LOCAL_OWNER_ID,
          jobId,
          sessionId,
          revision,
          status,
          turnCount,
          payload,
          createdAt,
          updatedAt
        )
    } else {
      const updated = this.database
        .prepare(
          `UPDATE resume_agent_local_assistant_sessions SET
             revision = ?, status = ?, turn_count = ?, payload = ?,
             updated_at = ?
           WHERE owner_id = ? AND job_id = ? AND session_id = ?
             AND revision = ?`
        )
        .run(
          revision,
          status,
          turnCount,
          payload,
          updatedAt,
          LOCAL_OWNER_ID,
          jobId,
          sessionId,
          expectedRevision
        )
      if (updated.changes !== 1) {
        throw new Error('Local assistant session revision changed')
      }
    }
    const row = this.readAssistantSessionRowByJob(jobId)
    if (!row) throw new Error('Local assistant session write was not visible')
    return this.toAssistantSession(row)
  }

  private ensureOpen(): void {
    if (this.closed) throw new Error('Local job store is closed')
  }

  private ensureLocalOwner(ownerId: string): void {
    this.ensureOpen()
    if (ownerId !== LOCAL_OWNER_ID) {
      throw new Error('Local job store owner is invalid')
    }
  }

  private ensureJobId(jobId: string): void {
    if (!jobId.trim() || jobId.length > 128 || jobId.includes('\0')) {
      throw new Error('Local job identifier is invalid')
    }
  }

  private listLimit(limit: number): number {
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > DEFAULT_LIST_LIMIT
    ) {
      throw new Error('Local job list limit is invalid')
    }
    return limit
  }

  private toJob(row: JobRow): StoredJobRecord {
    const revision = Number(row.revision)
    const createdAt = Number(row.created_at)
    const updatedAt = Number(row.updated_at)
    if (
      !row.job_id ||
      !Number.isSafeInteger(revision) ||
      revision < 1 ||
      !Number.isSafeInteger(createdAt) ||
      !Number.isSafeInteger(updatedAt)
    ) {
      throw new Error('Local job record is invalid')
    }
    return {
      id: row.job_id,
      revision,
      createdAt: new Date(createdAt).toISOString(),
      updatedAt: new Date(updatedAt).toISOString(),
      payload: row.payload,
    }
  }

  private toOperation(row: JobRunRow, includePayload = true): JobRunOperation {
    const jobRevision = Number(row.job_revision)
    const studentResumeRevision = Number(row.student_resume_revision)
    const createdAt = Number(row.created_at)
    const updatedAt = Number(row.updated_at)
    if (
      !row.run_id ||
      !row.idempotency_key ||
      !row.student_resume_id ||
      row.student_resume_id.length > 128 ||
      !/^[a-f0-9]{64}$/u.test(row.request_fingerprint) ||
      !Number.isSafeInteger(jobRevision) ||
      jobRevision < 1 ||
      !Number.isSafeInteger(studentResumeRevision) ||
      studentResumeRevision < 1 ||
      !Number.isSafeInteger(createdAt) ||
      !Number.isSafeInteger(updatedAt)
    ) {
      throw new Error('Local job run record is invalid')
    }
    return {
      ownerId: LOCAL_OWNER_ID,
      jobId: row.job_id,
      runId: row.run_id,
      idempotencyKey: row.idempotency_key,
      requestFingerprint: row.request_fingerprint,
      jobRevision,
      studentResumeId: row.student_resume_id,
      studentResumeRevision,
      state: row.state,
      createdAt: new Date(createdAt).toISOString(),
      updatedAt: new Date(updatedAt).toISOString(),
      ...(includePayload && row.state === 'pending' && row.request_payload
        ? { requestPayload: row.request_payload }
        : {}),
    }
  }

  private async readOperation(
    clause: string,
    ...parameters: string[]
  ): Promise<JobRunOperation | null> {
    try {
      const row = this.database
        .prepare(
          `SELECT job_id, run_id, idempotency_key, request_fingerprint,
             job_revision, student_resume_id, student_resume_revision, state, request_payload,
             created_at, updated_at
           FROM resume_agent_local_job_runs ${clause}`
        )
        .get(...parameters) as unknown as JobRunRow | undefined
      return row ? this.toOperation(row) : null
    } catch {
      throw new Error('Local job run could not be read')
    }
  }

  private async transitionOperation(
    ownerId: string,
    jobId: string,
    idempotencyKey: string,
    runId: string,
    requestFingerprint: string,
    state: 'started' | 'missing'
  ): Promise<boolean> {
    this.ensureLocalOwner(ownerId)
    this.ensureJobId(jobId)
    this.ensureJobId(runId)
    if (!/^[a-f0-9]{64}$/u.test(requestFingerprint)) return false
    const now = Date.now()
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const row = this.database
        .prepare(
          `SELECT state FROM resume_agent_local_job_runs
           WHERE owner_id = ? AND job_id = ? AND idempotency_key = ?
             AND run_id = ? AND request_fingerprint = ?`
        )
        .get(
          LOCAL_OWNER_ID,
          jobId,
          idempotencyKey,
          runId,
          requestFingerprint
        ) as { state?: string } | undefined
      if (!row) {
        this.database.exec('COMMIT')
        return false
      }
      if (row.state === state) {
        this.database.exec('COMMIT')
        return true
      }
      const canTransition =
        state === 'started'
          ? row.state === 'pending'
          : row.state === 'pending' || row.state === 'started'
      if (!canTransition) {
        this.database.exec('COMMIT')
        return false
      }
      this.database
        .prepare(
          `UPDATE resume_agent_local_job_runs
           SET state = ?, request_payload = NULL, updated_at = ?
           WHERE owner_id = ? AND job_id = ? AND idempotency_key = ?
             AND run_id = ? AND request_fingerprint = ? AND state = ?`
        )
        .run(
          state,
          now,
          LOCAL_OWNER_ID,
          jobId,
          idempotencyKey,
          runId,
          requestFingerprint,
          row.state
        )
      this.database.exec('COMMIT')
      return true
    } catch (error) {
      try {
        this.database.exec('ROLLBACK')
      } catch {
        // Preserve the storage error.
      }
      throw error
    }
  }
}
