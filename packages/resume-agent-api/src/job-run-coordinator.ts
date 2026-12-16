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

import { createHash, randomUUID } from 'node:crypto'

import {
  type ResumeAgentRun,
  type ResumeAgentRunService,
  RunStartConflictError,
  TailorResumeRequestSchema,
  toStudentResume,
} from '@yamlresume/resume-agent'

import type { JobRunOperation, WorkRateLimitPolicy } from './auth'
import type { JobStore } from './job-store'
import {
  type JobRunStartRequest,
  JobRunStartRequestSchema,
  type JobRunStartResponse,
  JobRunStartResponseSchema,
} from './jobs'
import type { StudentResumeDocumentStore } from './student-resume-store'

export interface JobRunErrorDetail {
  path?: string
  message: string
}

export type JobRunStartOutcome =
  | { kind: 'accepted'; data: JobRunStartResponse }
  | {
      kind: 'error'
      status: number
      code: string
      message: string
      details?: JobRunErrorDetail[]
      retryAfter?: number
    }

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null'
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJson(item)).join(',')}]`
  }
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
    .join(',')}}`
}

function requestFingerprint(
  jobId: string,
  request: JobRunStartRequest
): string {
  return createHash('sha256')
    .update(
      stableJson({
        jobId,
        expectedJobRevision: request.expectedJobRevision,
        expectedResumeId: request.expectedResumeId,
        expectedResumeRevision: request.expectedResumeRevision,
        preferences: request.preferences ?? null,
      })
    )
    .digest('hex')
}

function validationDetails(
  issues: Array<{ path: PropertyKey[]; message: string }>
): JobRunErrorDetail[] {
  return issues.map((issue) => ({
    ...(issue.path.length ? { path: issue.path.join('.') } : {}),
    message: issue.message,
  }))
}

function accepted(
  operation: JobRunOperation,
  runStatus: JobRunStartResponse['runStatus']
): JobRunStartOutcome {
  return {
    kind: 'accepted',
    data: JobRunStartResponseSchema.parse({
      jobId: operation.jobId,
      runId: operation.runId,
      resumeId: operation.studentResumeId,
      state: 'started',
      runStatus,
      createdAt: operation.createdAt,
      jobRevision: operation.jobRevision,
      resumeRevision: operation.studentResumeRevision,
    }),
  }
}

function failure(
  status: number,
  code: string,
  message: string,
  details?: JobRunErrorDetail[],
  retryAfter?: number
): JobRunStartOutcome {
  return {
    kind: 'error',
    status,
    code,
    message,
    ...(details ? { details } : {}),
    ...(retryAfter !== undefined ? { retryAfter } : {}),
  }
}

/** Shared by the direct Job API and the assistant's confirmed action. */
export class JobRunCoordinator {
  constructor(
    private readonly dependencies: {
      readonly jobStore: JobStore
      readonly studentResumeStore: StudentResumeDocumentStore
      readonly runService: ResumeAgentRunService
      readonly workRateLimit?: WorkRateLimitPolicy
      readonly authenticated: boolean
    }
  ) {}

  async start(
    ownerId: string,
    jobId: string,
    requestValue: unknown
  ): Promise<JobRunStartOutcome> {
    const parsed = JobRunStartRequestSchema.safeParse(requestValue)
    if (!parsed.success) {
      return failure(
        400,
        'invalid_job_run_request',
        '岗位定制请求无效。',
        validationDetails(parsed.error.issues)
      )
    }
    const fingerprint = requestFingerprint(jobId, parsed.data)
    const prior = await this.dependencies.jobStore.getJobRun(
      ownerId,
      jobId,
      parsed.data.idempotencyKey
    )
    if (prior) {
      if (prior.requestFingerprint !== fingerprint) {
        return failure(
          409,
          'job_run_idempotency_conflict',
          '该幂等键已用于不同的岗位、简历版本或输出设置。'
        )
      }
      return this.resumeReserved(ownerId, prior)
    }

    const job = await this.dependencies.jobStore.readJob(ownerId, jobId)
    if (!job) {
      return failure(404, 'job_not_found', '岗位不存在。')
    }
    if (job.revision !== parsed.data.expectedJobRevision) {
      return failure(
        409,
        'job_revision_conflict',
        '岗位已在其他页面更新，请先重新读取。',
        [{ path: 'revision', message: String(job.revision) }]
      )
    }
    let jobFields: Record<string, unknown>
    try {
      jobFields = JSON.parse(job.payload) as Record<string, unknown>
    } catch {
      return failure(503, 'job_unavailable', '岗位暂时无法读取。')
    }
    const jobDescription =
      typeof jobFields.jobDescription === 'string'
        ? jobFields.jobDescription.trim()
        : ''
    if (jobDescription.length < 20) {
      return failure(
        422,
        'job_description_not_ready',
        '请先为岗位补充至少 20 个字符的职位描述。'
      )
    }

    const document = await this.dependencies.studentResumeStore.get(ownerId)
    if (!document) {
      return failure(
        422,
        'student_resume_not_ready',
        '请先保存并补齐基础简历，再开始岗位定制。'
      )
    }
    if (
      document.id !== parsed.data.expectedResumeId ||
      document.revision !== parsed.data.expectedResumeRevision
    ) {
      return failure(
        409,
        'student_resume_revision_conflict',
        '基础简历已被替换或更新，请重新读取后再开始。',
        [
          { path: 'resumeId', message: document.id },
          { path: 'revision', message: String(document.revision) },
        ]
      )
    }
    const converted = toStudentResume(document.draft)
    if (!converted.resume || converted.errors.length > 0) {
      return failure(
        422,
        'student_resume_not_ready',
        '请先补齐基础简历中的必填字段。',
        converted.errors.map((issue) => ({
          path: issue.path,
          message: issue.message,
        }))
      )
    }
    const request = TailorResumeRequestSchema.safeParse({
      jobDescription,
      candidate: { resume: converted.resume },
      ...(parsed.data.preferences
        ? { preferences: parsed.data.preferences }
        : {}),
    })
    if (!request.success) {
      return failure(
        422,
        'invalid_job_run_request',
        '岗位定制输入无效，请重新检查岗位描述和输出设置。',
        validationDetails(request.error.issues)
      )
    }
    if (this.dependencies.authenticated && !this.dependencies.workRateLimit) {
      return failure(
        503,
        'work_quota_unavailable',
        '定制额度暂时无法确认，请稍后重试。'
      )
    }

    let reservation: Awaited<ReturnType<JobStore['reserveJobRun']>>
    let runId = randomUUID()
    for (let attempt = 0; ; attempt += 1) {
      reservation = await this.dependencies.jobStore.reserveJobRun(
        ownerId,
        {
          jobId,
          jobRevision: job.revision,
          studentResumeId: document.id,
          studentResumeRevision: document.revision,
          idempotencyKey: parsed.data.idempotencyKey,
          requestFingerprint: fingerprint,
          runId,
          requestPayload: JSON.stringify(request.data),
        },
        this.dependencies.workRateLimit
      )
      if (reservation.kind !== 'run_id_conflict' || attempt >= 2) break
      runId = randomUUID()
    }
    if (reservation.kind === 'rate_limited') {
      return failure(
        429,
        'work_rate_limited',
        'Too many model-backed requests; try again later.',
        undefined,
        reservation.decision.retryAfterSeconds
      )
    }
    if (reservation.kind === 'job_not_found') {
      return failure(404, 'job_not_found', '岗位不存在。')
    }
    if (reservation.kind === 'job_revision_conflict') {
      return failure(
        409,
        'job_revision_conflict',
        '岗位已在其他页面更新，请先重新读取。',
        [{ path: 'revision', message: String(reservation.revision) }]
      )
    }
    if (reservation.kind === 'student_resume_revision_conflict') {
      return failure(
        409,
        'student_resume_revision_conflict',
        '基础简历已被替换或更新，请重新读取后再开始。',
        [
          { path: 'resumeId', message: reservation.resumeId ?? 'missing' },
          { path: 'revision', message: String(reservation.revision) },
        ]
      )
    }
    if (reservation.kind === 'job_run_limit_reached') {
      return failure(
        409,
        'job_run_limit_reached',
        '该岗位已达到 200 次定制上限。'
      )
    }
    if (reservation.kind === 'idempotency_conflict') {
      return failure(
        409,
        'job_run_idempotency_conflict',
        '该幂等键已用于不同的岗位、简历版本或输出设置。'
      )
    }
    if (reservation.kind === 'run_id_conflict') {
      return failure(
        503,
        'job_run_start_unavailable',
        '暂时无法为岗位定制分配运行编号，请重试。'
      )
    }
    return this.resumeReserved(ownerId, reservation.operation)
  }

  async retry(
    ownerId: string,
    jobId: string,
    runId: string
  ): Promise<JobRunStartOutcome> {
    const operation = await this.dependencies.jobStore.getJobRunByRunId(
      ownerId,
      jobId,
      runId
    )
    if (!operation) {
      return failure(404, 'job_run_not_found', '岗位关联的定制任务不存在。')
    }
    return this.resumeReserved(ownerId, operation)
  }

  private async resumeReserved(
    ownerId: string,
    operation: JobRunOperation
  ): Promise<JobRunStartOutcome> {
    if (operation.state === 'missing') {
      return failure(
        410,
        'job_run_missing',
        '该次定制已删除，不能用同一请求重新创建。'
      )
    }
    if (operation.state === 'started') {
      const run = await this.dependencies.runService.get(operation.runId)
      if (!run) {
        await this.dependencies.jobStore.markJobRunMissing(
          ownerId,
          operation.jobId,
          operation.idempotencyKey,
          operation.runId,
          operation.requestFingerprint
        )
        return failure(
          410,
          'job_run_missing',
          '该次定制已删除，不能用同一请求重新创建。'
        )
      }
      return accepted(operation, run.status)
    }
    if (!operation.requestPayload) {
      return failure(
        503,
        'job_run_start_pending',
        '该次定制已预留，等待恢复。',
        [{ path: 'runId', message: operation.runId }]
      )
    }
    let requestValue: unknown
    try {
      requestValue = JSON.parse(operation.requestPayload)
    } catch {
      return failure(
        503,
        'job_run_start_pending',
        '该次定制已预留，等待恢复。',
        [{ path: 'runId', message: operation.runId }]
      )
    }
    const request = TailorResumeRequestSchema.safeParse(requestValue)
    if (!request.success) {
      return failure(
        503,
        'job_run_start_pending',
        '该次定制已预留，等待恢复。',
        [{ path: 'runId', message: operation.runId }]
      )
    }
    let run: ResumeAgentRun
    try {
      run = await this.dependencies.runService.start(request.data, {
        runId: operation.runId,
      })
    } catch (runError) {
      if (runError instanceof RunStartConflictError) {
        if (runError.reason === 'id_reserved') {
          await this.dependencies.jobStore.markJobRunMissing(
            ownerId,
            operation.jobId,
            operation.idempotencyKey,
            operation.runId,
            operation.requestFingerprint
          )
          return failure(
            410,
            'job_run_missing',
            '该次定制已删除，不能用同一请求重新创建。'
          )
        }
        await this.dependencies.jobStore.markJobRunMissing(
          ownerId,
          operation.jobId,
          operation.idempotencyKey,
          operation.runId,
          operation.requestFingerprint
        )
        return failure(
          409,
          'job_run_start_conflict',
          '预留的运行编号已绑定到不同请求。'
        )
      }
      return failure(
        503,
        'job_run_start_pending',
        '该次定制已预留，暂时无法启动。',
        [{ path: 'runId', message: operation.runId }]
      )
    }
    const marked = await this.dependencies.jobStore.markJobRunStarted(
      ownerId,
      operation.jobId,
      operation.idempotencyKey,
      operation.runId,
      operation.requestFingerprint
    )
    if (!marked) {
      const latest = await this.dependencies.jobStore.getJobRunByRunId(
        ownerId,
        operation.jobId,
        operation.runId
      )
      if (latest?.state !== 'started') {
        return failure(
          503,
          'job_run_start_pending',
          '该次定制已预留，暂时无法启动。',
          [{ path: 'runId', message: operation.runId }]
        )
      }
    }
    return accepted(operation, run.status)
  }
}
