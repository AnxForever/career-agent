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
import { setImmediate } from 'node:timers'

import {
  type AssistantInterviewAnswerSubmission,
  AssistantInterviewAnswerSubmissionSchema,
  type AssistantInterviewFeedback,
  type AssistantInterviewPracticeContext,
  type AssistantSession,
  AssistantSessionSchema,
  type AssistantStep,
  type AssistantToolQuestion,
  type AssistantTurn,
  type AssistantTurnEvent,
  type AssistantTurnInput,
  AssistantTurnInputSchema,
  type AssistantTurnPractice,
  AssistantTurnSchema,
  createOfflineAssistantLlm,
  type LlmClient,
  runAssistantTurn,
  STUDENT_TEMPLATE_STYLE,
  type TailorPreferences,
  toStudentResume,
} from '@yamlresume/resume-agent'
import { z } from 'zod'

import type {
  AssistantProgressWriteResult,
  AssistantTurnReservationInput,
  AssistantTurnState,
  StoredAssistantSession,
  StoredAssistantTurn,
  WorkRateLimitPolicy,
} from './auth'
import type { JobRunCoordinator } from './job-run-coordinator'
import type { JobStore } from './job-store'
import type { JobFields } from './jobs'
import { JobFieldsSchema } from './jobs'
import type { StudentResumeDocumentStore } from './student-resume-store'

const SESSION_TURN_LIMIT = 50
const SESSION_PAYLOAD_LIMIT_BYTES = 1_048_576
export const ASSISTANT_MESSAGE_MAX_LENGTH = 4_000
const ASSISTANT_LIMITS = {
  maxTools: 3,
  maxDecisions: 4,
  maxModelCalls: 6,
  maxTokens: 12_000,
  timeoutMs: 90_000,
} as const

type AssistantPracticeEvidence =
  AssistantInterviewPracticeContext['evidence'][number]

const AssistantMessageRequestSchema = z.strictObject({
  idempotencyKey: z.string().trim().min(8).max(128),
  message: z.string().trim().min(1).max(ASSISTANT_MESSAGE_MAX_LENGTH),
  answerSubmission: AssistantInterviewAnswerSubmissionSchema.optional(),
  expectedRevision: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER - 1),
  expectedSessionId: z.string().min(1).max(128).nullable(),
})

const AssistantTurnMutationRequestSchema = z.strictObject({
  expectedRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  expectedSessionId: z.string().min(1).max(128),
})

const AssistantTurnConfirmRequestSchema = z.strictObject({
  expectedRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  expectedSessionId: z.string().min(1).max(128),
  decision: z.enum(['approve', 'reject']),
})

const AssistantSessionDeleteRequestSchema = z.strictObject({
  expectedRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  expectedSessionId: z.string().min(1).max(128),
  confirmed: z.literal(true),
})

export interface AssistantErrorDetail {
  path?: string
  message: string
}

export class AssistantRuntimeError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: AssistantErrorDetail[],
    readonly retryAfter?: number
  ) {
    super(message)
    this.name = 'AssistantRuntimeError'
  }
}

type AssistantTurnPracticeData = AssistantTurnPractice
type AssistantInterviewPracticeData = AssistantInterviewPracticeContext
type AssistantInterviewFeedbackData = AssistantInterviewFeedback

export interface AssistantSessionResponse {
  session: AssistantSession | null
  mode: 'model' | 'offline'
}

interface AssistantSessionRuntimeOptions {
  readonly store: JobStore
  readonly studentResumeStore: StudentResumeDocumentStore
  readonly jobRunCoordinator: JobRunCoordinator
  readonly llm: LlmClient | null
  readonly mode: 'model' | 'offline'
  readonly authenticated: boolean
  readonly workRateLimit?: WorkRateLimitPolicy
  readonly now?: () => Date
}

interface AssistantTurnWorker {
  readonly ownerId: string
  readonly jobId: string
  readonly sessionId: string
  readonly turnId: string
  readonly attempt: number
  readonly fenceToken: string
  readonly controller: AbortController
  readonly input: AssistantTurnInput
  session: AssistantSession
  promise?: Promise<void>
}

interface AssistantJobSnapshot {
  job: JobFields & { id: string; revision: number }
  resumeId: string | null
  resumeRevision: number
  preferences: TailorPreferences
  resume?: AssistantTurnInput['resume']
}

function payloadLimit(session: AssistantSession): boolean {
  return (
    Buffer.byteLength(JSON.stringify(session), 'utf8') >
    SESSION_PAYLOAD_LIMIT_BYTES
  )
}

function stableRequestFingerprint(
  jobId: string,
  message: string,
  answerSubmission?: AssistantInterviewAnswerSubmission
): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        jobId,
        message,
        ...(answerSubmission ? { answerSubmission } : {}),
      }),
      'utf8'
    )
    .digest('hex')
}

function practiceOf(
  turn: AssistantTurn
): AssistantTurnPracticeData | undefined {
  return turn.practice
}

function interviewFeedbackOf(
  turn: AssistantTurn
): AssistantInterviewFeedbackData | undefined {
  const step = turn.steps.find(
    (item) =>
      (item.tool as string) === 'review_interview_answer' &&
      item.status === 'succeeded'
  )
  const result = step?.result as unknown as
    | AssistantInterviewFeedbackData
    | undefined
  return result?.kind === 'interview_feedback' ? result : undefined
}

function readSession(record: StoredAssistantSession): AssistantSession {
  let value: unknown
  try {
    value = JSON.parse(record.payload)
  } catch {
    throw new AssistantRuntimeError(
      503,
      'assistant_session_unavailable',
      '岗位助手会话暂时无法读取。'
    )
  }
  const parsed = AssistantSessionSchema.safeParse(value)
  if (
    !parsed.success ||
    parsed.data.id !== record.id ||
    parsed.data.jobId !== record.jobId ||
    parsed.data.revision !== record.revision ||
    parsed.data.status !== record.status ||
    parsed.data.turns.length !== record.turnCount
  ) {
    throw new AssistantRuntimeError(
      503,
      'assistant_session_unavailable',
      '岗位助手会话暂时无法读取。'
    )
  }
  return parsed.data
}

function sessionKey(ownerId: string, jobId: string): string {
  return `${ownerId}\0${jobId}`
}

function errorDetailsForRevision(
  path: string,
  value: string | number
): AssistantErrorDetail[] {
  return [{ path, message: String(value) }]
}

function validationDetails(
  issues: Array<{ path: PropertyKey[]; message: string }>
): AssistantErrorDetail[] {
  return issues.map((issue) => ({
    ...(issue.path.length ? { path: issue.path.join('.') } : {}),
    message: issue.message,
  }))
}

function assistantContextFromTurns(
  session: AssistantSession,
  currentTurnId: string,
  job: AssistantJobSnapshot['job'],
  resumeId: string | null,
  resumeRevision: number
): {
  history: AssistantTurnInput['history']
  priorObservations: AssistantTurnInput['priorObservations']
} {
  const priorTurns = session.turns.filter((turn) => turn.id !== currentTurnId)
  const history = priorTurns.flatMap((turn) => [
    { role: 'user' as const, content: turn.message },
    { role: 'assistant' as const, content: turn.reply },
  ])
  const priorObservations: NonNullable<
    AssistantTurnInput['priorObservations']
  > = []
  const seenTools = new Set<string>()
  for (const turn of [...priorTurns].reverse()) {
    if (turn.jobRevision !== job.revision) continue
    for (const step of [...turn.steps].reverse()) {
      if (
        step.status !== 'succeeded' ||
        !['analyze_job', 'match_resume', 'prepare_interview'].includes(
          step.tool
        ) ||
        seenTools.has(step.tool) ||
        !step.result
      ) {
        continue
      }
      if (
        (step.tool === 'match_resume' || step.tool === 'prepare_interview') &&
        (turn.resumeId !== resumeId || turn.resumeRevision !== resumeRevision)
      ) {
        continue
      }
      const candidate = {
        jobId: job.id,
        jobRevision: turn.jobRevision,
        ...(turn.resumeId && turn.resumeRevision
          ? { resumeId: turn.resumeId, resumeRevision: turn.resumeRevision }
          : {}),
        step,
      }
      priorObservations.push(candidate)
      seenTools.add(step.tool)
      if (priorObservations.length >= 4) break
    }
    if (priorObservations.length >= 4) break
  }
  return { history: history.slice(-10), priorObservations }
}

function interviewSourceError(): AssistantRuntimeError {
  return new AssistantRuntimeError(
    422,
    'assistant_interview_source_invalid',
    '所选面试题没有可用的岗位助手来源。'
  )
}

function staleInterviewContextError(): AssistantRuntimeError {
  return new AssistantRuntimeError(
    409,
    'assistant_context_stale',
    '岗位或基础简历版本已变化，请基于当前版本重新准备面试题。'
  )
}

function resolveInterviewQuestion(
  session: AssistantSession | null,
  snapshot: AssistantJobSnapshot,
  sourceTurnId: string,
  questionId: string
): {
  sourceTurn: AssistantTurn
  question: AssistantToolQuestion
  sourceRequirement: AssistantInterviewPracticeData['sourceRequirement']
  evidence: AssistantPracticeEvidence[]
} {
  const sourceTurn = session?.turns.find((turn) => turn.id === sourceTurnId)
  if (!sourceTurn) throw interviewSourceError()
  if (
    sourceTurn.jobRevision !== snapshot.job.revision ||
    sourceTurn.resumeId !== snapshot.resumeId ||
    sourceTurn.resumeRevision !== snapshot.resumeRevision ||
    !snapshot.resumeId ||
    !snapshot.resume
  ) {
    throw staleInterviewContextError()
  }

  const step = sourceTurn.steps.find(
    (candidate) =>
      candidate.tool === 'prepare_interview' &&
      candidate.status === 'succeeded' &&
      candidate.result?.kind === 'interview_preparation'
  )
  if (!step || step.result?.kind !== 'interview_preparation') {
    throw interviewSourceError()
  }
  const question = step.result.questions.find((item) => item.id === questionId)
  if (!question) throw interviewSourceError()
  const sourceRequirement = step.result.sourceRequirements.find(
    (item) => item.requirementId === question.requirementId
  )
  if (!sourceRequirement) throw interviewSourceError()

  const sourceEvidence = new Map(
    step.result.evidence.map((item) => [item.id, item] as const)
  )
  if (sourceEvidence.size !== step.result.evidence.length) {
    throw interviewSourceError()
  }
  const evidence = question.evidenceIds.map((id) => sourceEvidence.get(id))
  if (
    new Set(question.evidenceIds).size !== question.evidenceIds.length ||
    evidence.some((item) => item === undefined) ||
    (question.sourceLabel === 'resume_evidence' && evidence.length === 0) ||
    (question.sourceLabel === 'job_requirement_without_evidence' &&
      evidence.length !== 0)
  ) {
    throw interviewSourceError()
  }

  return {
    sourceTurn,
    question,
    sourceRequirement: {
      requirementId: sourceRequirement.requirementId,
      text: sourceRequirement.text,
      sourceLabel: 'saved_job_description',
    },
    evidence: evidence as AssistantPracticeEvidence[],
  }
}

function completedInterviewFeedback(
  turn: AssistantTurn
): AssistantInterviewFeedbackData | undefined {
  if (turn.status !== 'completed') return undefined
  return interviewFeedbackOf(turn)
}

function latestPracticeAttempt(
  session: AssistantSession | null,
  sourceTurn: AssistantTurn,
  question: AssistantToolQuestion
): AssistantTurn | undefined {
  if (!session) return undefined
  return [...session.turns].reverse().find((turn) => {
    const practice = practiceOf(turn)
    return (
      Boolean(practice) &&
      practice?.sourceTurnId === sourceTurn.id &&
      practice.questionId === question.id &&
      practice.sourceJobRevision === sourceTurn.jobRevision &&
      practice.sourceResumeId === sourceTurn.resumeId &&
      practice.sourceResumeRevision === sourceTurn.resumeRevision &&
      turn.jobRevision === sourceTurn.jobRevision &&
      turn.resumeId === sourceTurn.resumeId &&
      turn.resumeRevision === sourceTurn.resumeRevision &&
      completedInterviewFeedback(turn) !== undefined
    )
  })
}

function replaceTurn(
  session: AssistantSession,
  turn: AssistantTurn,
  now: string
): AssistantSession {
  return AssistantSessionSchema.parse({
    ...session,
    revision: session.revision + 1,
    updatedAt: now,
    turns: session.turns.map((current) =>
      current.id === turn.id ? turn : current
    ),
  })
}

function updateTurnForEvent(
  session: AssistantSession,
  turnId: string,
  event: AssistantTurnEvent,
  now: string
): AssistantSession {
  const current = session.turns.find((turn) => turn.id === turnId)
  if (!current) {
    throw new AssistantRuntimeError(
      409,
      'assistant_turn_not_found',
      '助手任务不存在。'
    )
  }
  if (
    event.kind === 'step_started' ||
    event.kind === 'step_completed' ||
    event.kind === 'step_waiting_confirmation' ||
    event.kind === 'step_failed'
  ) {
    const existingIndex = current.steps.findIndex(
      (step) => step.id === event.step.id
    )
    const steps = [...current.steps]
    if (existingIndex < 0) steps.push(event.step)
    else steps[existingIndex] = event.step
    const turn = AssistantTurnSchema.parse({
      ...current,
      steps,
      updatedAt: now,
      usage: event.usage,
    })
    return replaceTurn(session, turn, now)
  }
  if (event.kind === 'turn_awaiting_confirmation') {
    return replaceTurn(
      session,
      AssistantTurnSchema.parse({
        ...current,
        reply: event.reply,
        needsInput: true,
        status: 'awaiting_confirmation',
        updatedAt: now,
        usage: event.usage,
      }),
      now
    )
  }
  if (event.kind === 'turn_completed') {
    return replaceTurn(
      session,
      AssistantTurnSchema.parse({
        ...current,
        reply: event.reply,
        needsInput: event.needsInput,
        status: 'completed',
        updatedAt: now,
        usage: event.usage,
      }),
      now
    )
  }
  return replaceTurn(
    session,
    AssistantTurnSchema.parse({
      ...current,
      reply: event.error.message,
      needsInput: true,
      status: event.status,
      error: event.error,
      updatedAt: now,
      usage: event.usage,
    }),
    now
  )
}

function operationState(
  turn: AssistantTurn
): Exclude<AssistantTurnState, 'cancelled'> {
  return turn.status === 'cancelled' ? 'interrupted' : turn.status
}

function priorSucceededSteps(turn: AssistantTurn): AssistantStep[] {
  return turn.steps.filter((step) => step.status === 'succeeded')
}

export class JobAssistantRuntime {
  private readonly active = new Map<string, AssistantTurnWorker>()
  private closed = false
  private closePromise?: Promise<void>

  private readonly llm: LlmClient | null

  constructor(private readonly options: AssistantSessionRuntimeOptions) {
    this.llm =
      options.mode === 'offline'
        ? (options.llm ?? createOfflineAssistantLlm())
        : options.llm
  }

  get mode(): 'model' | 'offline' {
    return this.options.mode
  }

  async get(ownerId: string, jobId: string): Promise<AssistantSessionResponse> {
    const job = await this.options.store.readJob(ownerId, jobId)
    if (!job) {
      throw new AssistantRuntimeError(404, 'job_not_found', '岗位不存在。')
    }
    const stored = await this.options.store.getAssistantSession(ownerId, jobId)
    if (!stored) return { session: null, mode: this.mode }
    const session = readSession(stored)
    const now = this.now().getTime()
    const turns = await Promise.all(
      session.turns.map(async (turn) => {
        if (turn.status !== 'running') return turn
        const operation = await this.options.store.getAssistantTurn(
          ownerId,
          jobId,
          session.id,
          turn.id
        )
        if (
          !operation ||
          (operation.state !== 'running' && operation.state !== 'confirming')
        ) {
          return turn
        }
        const leaseExpiresAt = operation.leaseExpiresAt
          ? Date.parse(operation.leaseExpiresAt)
          : Number.NaN
        if (!Number.isFinite(leaseExpiresAt) || leaseExpiresAt > now) {
          return turn
        }

        const confirmation = operation.state === 'confirming'
        const code = confirmation
          ? 'assistant_confirmation_interrupted'
          : 'assistant_turn_lease_expired'
        const message = confirmation
          ? '已确认的岗位定制在服务中断时未完成。显式重试会复用原确认记录。'
          : '岗位助手在处理期间失去活动租约，模型结果可能不确定。显式重试后可继续处理。'
        return AssistantTurnSchema.parse({
          ...turn,
          status: confirmation ? 'interrupted' : 'outcome_unknown',
          needsInput: true,
          reply: message,
          error: { code, message },
          steps: turn.steps.map((step) =>
            step.status === 'running'
              ? {
                  ...step,
                  status: 'failed' as const,
                  error: { code, message },
                }
              : step
          ),
        })
      })
    )
    return {
      session: turns.some((turn, index) => turn !== session.turns[index])
        ? AssistantSessionSchema.parse({ ...session, turns })
        : session,
      mode: this.mode,
    }
  }

  async sendMessage(
    ownerId: string,
    jobId: string,
    payload: unknown
  ): Promise<AssistantSessionResponse> {
    if (this.closed) {
      throw new AssistantRuntimeError(
        503,
        'assistant_unavailable',
        '岗位助手暂不可用。'
      )
    }
    const parsed = AssistantMessageRequestSchema.safeParse(payload)
    if (!parsed.success) {
      throw new AssistantRuntimeError(
        400,
        'invalid_assistant_message',
        '岗位助手消息无效。',
        validationDetails(parsed.error.issues)
      )
    }
    if (this.mode === 'model' && !this.llm) {
      throw new AssistantRuntimeError(
        503,
        'llm_not_configured',
        '在线模型尚未配置。'
      )
    }

    const currentRecord = await this.options.store.getAssistantSession(
      ownerId,
      jobId
    )
    const current = currentRecord ? readSession(currentRecord) : null
    const requestFingerprint = stableRequestFingerprint(
      jobId,
      parsed.data.message,
      parsed.data.answerSubmission
    )
    const duplicate = current?.turns.find(
      (turn) => turn.idempotencyKey === parsed.data.idempotencyKey
    )
    if (duplicate) {
      const receipt = await this.options.store.getAssistantTurn(
        ownerId,
        jobId,
        current.id,
        duplicate.id
      )
      if (
        duplicate.message !== parsed.data.message ||
        receipt?.requestFingerprint !== requestFingerprint
      ) {
        throw new AssistantRuntimeError(
          409,
          'assistant_turn_idempotency_conflict',
          '这个消息编号已用于不同内容。'
        )
      }
      if (current) return { session: current, mode: this.mode }
    }

    this.checkSessionPrecondition(
      current,
      parsed.data.expectedSessionId,
      parsed.data.expectedRevision
    )
    if (current?.status === 'stopped') {
      throw new AssistantRuntimeError(
        409,
        'assistant_session_stopped',
        '岗位助手会话已停止。'
      )
    }
    if (current && current.turns.length >= SESSION_TURN_LIMIT) {
      throw new AssistantRuntimeError(
        409,
        'assistant_turn_limit',
        '岗位助手会话已达到消息上限，请清理或新建会话。'
      )
    }

    const snapshot = await this.loadJobAndResume(ownerId, jobId)
    const practice = parsed.data.answerSubmission
      ? this.practiceForNewTurn(current, snapshot, parsed.data.answerSubmission)
      : undefined
    const now = this.now().toISOString()
    const turnId = randomUUID()
    const sessionId = current?.id ?? randomUUID()
    const turn = AssistantTurnSchema.parse({
      id: turnId,
      idempotencyKey: parsed.data.idempotencyKey,
      message: parsed.data.message,
      reply: '正在分析岗位和已保存的经历…',
      needsInput: false,
      ...(practice ? { practice } : {}),
      status: 'running',
      mode: this.mode,
      steps: [],
      jobRevision: snapshot.job.revision,
      ...(snapshot.resumeId
        ? {
            resumeId: snapshot.resumeId,
            resumeRevision: snapshot.resumeRevision,
          }
        : {}),
      createdAt: now,
      updatedAt: now,
      usage: { modelCalls: 0, durationMs: 0, transportAttempts: 0 },
    })
    const session = AssistantSessionSchema.parse({
      id: sessionId,
      jobId,
      status: 'active',
      revision: (current?.revision ?? 0) + 1,
      createdAt: current?.createdAt ?? now,
      updatedAt: now,
      turns: [...(current?.turns ?? []), turn],
    })
    if (payloadLimit(session)) {
      throw new AssistantRuntimeError(
        409,
        'assistant_session_too_large',
        '该岗位助手会话已达到容量上限，请删除后重新开始。'
      )
    }
    const input = this.turnInput(snapshot, session, turn)
    const reservationInput: AssistantTurnReservationInput = {
      jobId,
      jobRevision: snapshot.job.revision,
      sessionId,
      expectedSessionId: parsed.data.expectedSessionId,
      expectedSessionRevision: parsed.data.expectedRevision,
      studentResumeId: snapshot.resumeId,
      studentResumeRevision: snapshot.resumeRevision,
      idempotencyKey: parsed.data.idempotencyKey,
      requestFingerprint,
      turnId,
      userMessage: { id: turnId, role: 'user', content: parsed.data.message },
      sessionPayload: JSON.stringify(session),
      turnCount: session.turns.length,
    }
    const reservation = await this.options.store.reserveAssistantTurn(
      ownerId,
      reservationInput,
      this.options.workRateLimit
    )
    if (reservation.kind === 'rate_limited') {
      throw new AssistantRuntimeError(
        429,
        'work_rate_limited',
        'Too many model-backed requests; try again later.',
        undefined,
        reservation.decision.retryAfterSeconds
      )
    }
    if (reservation.kind === 'idempotency_conflict') {
      throw new AssistantRuntimeError(
        409,
        'assistant_turn_idempotency_conflict',
        '这个消息编号已用于不同内容。'
      )
    }
    if (reservation.kind === 'idempotency_tombstoned') {
      throw new AssistantRuntimeError(
        409,
        'assistant_session_deleted',
        '这个会话已删除。请刷新岗位后开始一个新会话。'
      )
    }
    if (reservation.kind === 'job_not_found') {
      throw new AssistantRuntimeError(404, 'job_not_found', '岗位不存在。')
    }
    if (reservation.kind === 'job_revision_conflict') {
      throw new AssistantRuntimeError(
        409,
        'assistant_context_stale',
        '岗位信息已变化，请刷新岗位后重试。',
        errorDetailsForRevision('jobRevision', reservation.revision)
      )
    }
    if (reservation.kind === 'student_resume_revision_conflict') {
      throw new AssistantRuntimeError(
        409,
        'assistant_context_stale',
        '基础简历已变化，请刷新会话后重试。',
        [
          ...errorDetailsForRevision('resumeRevision', reservation.revision),
          { path: 'resumeId', message: reservation.resumeId ?? 'missing' },
        ]
      )
    }
    if (reservation.kind === 'session_revision_conflict') {
      throw new AssistantRuntimeError(
        409,
        'assistant_revision_conflict',
        '岗位助手会话已在其他页面更新。',
        errorDetailsForRevision('revision', reservation.revision)
      )
    }
    if (reservation.kind === 'session_id_conflict') {
      throw new AssistantRuntimeError(
        409,
        'assistant_session_conflict',
        '岗位助手会话已被清理并重新创建，请刷新后再发送。'
      )
    }
    if (reservation.kind === 'turn_active') {
      throw new AssistantRuntimeError(
        409,
        'assistant_turn_active',
        '该岗位已有一轮助手任务正在运行或等待确认。',
        [{ path: 'turnId', message: reservation.turnId }]
      )
    }
    if (reservation.kind === 'turn_limit_reached') {
      throw new AssistantRuntimeError(
        409,
        'assistant_turn_limit',
        '会话已达到消息上限。'
      )
    }
    if (reservation.kind === 'payload_limit') {
      throw new AssistantRuntimeError(
        413,
        'assistant_session_too_large',
        '会话内容超过容量上限。'
      )
    }
    if (reservation.kind === 'session_stopped') {
      throw new AssistantRuntimeError(
        409,
        'assistant_session_conflict',
        '岗位助手会话不可继续。'
      )
    }
    if (reservation.kind === 'session_not_found') {
      throw new AssistantRuntimeError(
        404,
        'assistant_session_not_found',
        '岗位助手会话不存在。'
      )
    }
    if (reservation.kind === 'turn_id_conflict') {
      throw new AssistantRuntimeError(
        409,
        'assistant_turn_id_conflict',
        '助手任务编号已被占用。'
      )
    }
    const savedSession = readSession(reservation.session)
    if (reservation.kind === 'reserved') {
      const reservedTurn = savedSession.turns.find(
        (item) => item.id === reservation.turn.turnId
      )
      if (!reservedTurn) {
        throw new AssistantRuntimeError(
          503,
          'assistant_session_unavailable',
          '岗位助手会话暂时无法读取。'
        )
      }
      const worker = this.createWorker(
        ownerId,
        jobId,
        reservation.session,
        reservedTurn,
        reservation.turn.attempt,
        reservation.fenceToken,
        input
      )
      this.scheduleWorker(worker)
    }
    return { session: savedSession, mode: this.mode }
  }

  async retryTurn(
    ownerId: string,
    jobId: string,
    turnId: string,
    payload: unknown
  ): Promise<AssistantSessionResponse> {
    const parsed = AssistantTurnMutationRequestSchema.safeParse(payload)
    if (!parsed.success) {
      throw new AssistantRuntimeError(
        400,
        'invalid_assistant_turn_request',
        '助手任务请求无效。'
      )
    }
    const { session, turn } = await this.loadTurn(
      ownerId,
      jobId,
      turnId,
      parsed.data.expectedSessionId,
      parsed.data.expectedRevision
    )
    const storedTurn = await this.options.store.getAssistantTurn(
      ownerId,
      jobId,
      session.id,
      turnId
    )
    if (!storedTurn) {
      throw new AssistantRuntimeError(
        404,
        'assistant_turn_not_found',
        '助手任务不存在。'
      )
    }
    if (storedTurn.state === 'confirming') {
      const resumed = await this.resumeConfirmation(
        ownerId,
        jobId,
        session,
        turn,
        storedTurn
      )
      return { session: resumed, mode: this.mode }
    }
    const stale = await this.loadJobAndResume(ownerId, jobId)
    if (
      stale.job.revision !== turn.jobRevision ||
      (turn.resumeId !== undefined &&
        (stale.resumeId !== turn.resumeId ||
          stale.resumeRevision !== turn.resumeRevision))
    ) {
      throw new AssistantRuntimeError(
        409,
        'assistant_context_stale',
        '岗位或基础简历已变化。请刷新岗位助手后重新分析。'
      )
    }
    const retryTurn = AssistantTurnSchema.parse({
      ...turn,
      status: 'running',
      reply: '正在继续之前的助手任务…',
      updatedAt: this.now().toISOString(),
      error: undefined,
    })
    const nextSession = replaceTurn(session, retryTurn, retryTurn.updatedAt)
    const claimed = await this.options.store.claimAssistantTurnRetry(
      ownerId,
      jobId,
      session.id,
      turnId,
      parsed.data.expectedRevision,
      JSON.stringify(nextSession),
      nextSession.turns.length,
      this.options.workRateLimit
    )
    if (claimed.kind === 'rate_limited') {
      throw new AssistantRuntimeError(
        429,
        'work_rate_limited',
        'Too many model-backed requests; try again later.',
        undefined,
        claimed.decision.retryAfterSeconds
      )
    }
    if (claimed.kind === 'session_revision_conflict') {
      throw new AssistantRuntimeError(
        409,
        'assistant_revision_conflict',
        '岗位助手会话已在其他页面更新。',
        errorDetailsForRevision('revision', claimed.revision)
      )
    }
    if (claimed.kind === 'session_not_found') {
      throw new AssistantRuntimeError(
        404,
        'assistant_session_not_found',
        '岗位助手会话不存在。'
      )
    }
    if (claimed.kind === 'turn_not_found') {
      throw new AssistantRuntimeError(
        404,
        'assistant_turn_not_found',
        '助手任务不存在。'
      )
    }
    if (claimed.kind === 'turn_active') {
      throw new AssistantRuntimeError(
        409,
        'assistant_turn_active',
        '助手任务仍在运行。'
      )
    }
    if (claimed.kind === 'turn_not_retryable') {
      throw new AssistantRuntimeError(
        409,
        'assistant_turn_not_retryable',
        '该助手任务当前不能重试。'
      )
    }
    if (claimed.kind === 'turn_count_conflict') {
      throw new AssistantRuntimeError(
        409,
        'assistant_revision_conflict',
        '会话内容已变化。'
      )
    }
    if (
      claimed.kind === 'turn_limit_reached' ||
      claimed.kind === 'payload_limit'
    ) {
      throw new AssistantRuntimeError(
        409,
        'assistant_session_too_large',
        '会话容量已达到上限。'
      )
    }
    const updatedSession = readSession(claimed.session)
    const updatedTurn = updatedSession.turns.find((item) => item.id === turnId)
    if (!updatedTurn) {
      throw new AssistantRuntimeError(
        503,
        'assistant_session_unavailable',
        '岗位助手会话暂时无法读取。'
      )
    }
    const input = this.turnInput(
      stale,
      updatedSession,
      updatedTurn,
      priorSucceededSteps(turn)
    )
    this.scheduleWorker(
      this.createWorker(
        ownerId,
        jobId,
        claimed.session,
        updatedTurn,
        claimed.turn.attempt,
        claimed.fenceToken,
        input
      )
    )
    return { session: updatedSession, mode: this.mode }
  }

  async cancelTurn(
    ownerId: string,
    jobId: string,
    turnId: string,
    payload: unknown
  ): Promise<AssistantSessionResponse> {
    const parsed = AssistantTurnMutationRequestSchema.safeParse(payload)
    if (!parsed.success) {
      throw new AssistantRuntimeError(
        400,
        'invalid_assistant_turn_request',
        '助手任务请求无效。'
      )
    }
    const currentSession = await this.options.store.getAssistantSession(
      ownerId,
      jobId
    )
    if (!currentSession) {
      throw new AssistantRuntimeError(
        404,
        'assistant_session_not_found',
        '岗位助手会话不存在。'
      )
    }
    if (currentSession.id !== parsed.data.expectedSessionId) {
      throw new AssistantRuntimeError(
        409,
        'assistant_session_conflict',
        '会话已被删除并重新创建，请刷新后重试。'
      )
    }
    const currentTurn = await this.options.store.getAssistantTurn(
      ownerId,
      jobId,
      currentSession.id,
      turnId
    )
    if (currentTurn?.state === 'confirming') {
      throw new AssistantRuntimeError(
        409,
        'assistant_confirmation_in_progress',
        '定制确认正在启动独立Run，不能取消会话中的这次启动。'
      )
    }
    const { session, turn } = await this.loadTurn(
      ownerId,
      jobId,
      turnId,
      parsed.data.expectedSessionId,
      parsed.data.expectedRevision
    )
    const storedTurn = await this.options.store.getAssistantTurn(
      ownerId,
      jobId,
      session.id,
      turnId
    )
    if (!storedTurn) {
      throw new AssistantRuntimeError(
        404,
        'assistant_turn_not_found',
        '助手任务不存在。'
      )
    }
    if (storedTurn.state === 'confirming') {
      throw new AssistantRuntimeError(
        409,
        'assistant_confirmation_in_progress',
        '定制确认正在启动独立Run，不能取消会话中的这次启动。'
      )
    }
    if (turn.status === 'completed' || turn.status === 'cancelled') {
      throw new AssistantRuntimeError(
        409,
        'assistant_turn_not_cancellable',
        '该助手任务已经结束。'
      )
    }
    const now = this.now().toISOString()
    const cancelledTurn = AssistantTurnSchema.parse({
      ...turn,
      status: 'cancelled',
      needsInput: true,
      reply: '已停止本轮岗位助手操作。',
      updatedAt: now,
      error: { code: 'assistant_cancelled', message: '用户停止了本轮操作。' },
      steps: turn.steps.map((step) =>
        step.status === 'running' || step.status === 'awaiting_confirmation'
          ? {
              ...step,
              status: 'failed' as const,
              error: {
                code: 'assistant_cancelled',
                message: '用户停止了本轮操作；未确认的定制没有启动。',
              },
            }
          : step
      ),
    })
    const nextSession = replaceTurn(session, cancelledTurn, now)
    const result = await this.options.store.cancelAssistantTurn(
      ownerId,
      jobId,
      session.id,
      turnId,
      parsed.data.expectedRevision,
      JSON.stringify(nextSession),
      nextSession.turns.length
    )
    const saved = this.progressResult(result)
    const worker = this.active.get(sessionKey(ownerId, jobId))
    if (worker?.turnId === turnId) worker.controller.abort()
    return { session: saved, mode: this.mode }
  }

  async confirmTurn(
    ownerId: string,
    jobId: string,
    turnId: string,
    payload: unknown
  ): Promise<AssistantSessionResponse> {
    const parsed = AssistantTurnConfirmRequestSchema.safeParse(payload)
    if (!parsed.success) {
      throw new AssistantRuntimeError(
        400,
        'invalid_assistant_turn_request',
        '确认请求无效。'
      )
    }
    const storedSession = await this.options.store.getAssistantSession(
      ownerId,
      jobId
    )
    if (!storedSession) {
      throw new AssistantRuntimeError(
        404,
        'assistant_session_not_found',
        '岗位助手会话不存在。'
      )
    }
    if (storedSession.id !== parsed.data.expectedSessionId) {
      throw new AssistantRuntimeError(
        409,
        'assistant_session_conflict',
        '会话已被删除并重新创建，请刷新后重试。'
      )
    }
    const session = readSession(storedSession)
    const turn = session.turns.find((item) => item.id === turnId)
    if (!turn) {
      throw new AssistantRuntimeError(
        404,
        'assistant_turn_not_found',
        '助手任务不存在。'
      )
    }
    const existingRunReference = turn.steps.find(
      (step) =>
        step.tool === 'run_reference' && step.result?.kind === 'run_reference'
    )
    if (parsed.data.decision === 'approve' && existingRunReference) {
      return { session, mode: this.mode }
    }
    const priorRejectedProposal = turn.steps.find(
      (step) =>
        step.tool === 'tailor_resume' &&
        step.error?.code === 'assistant_action_rejected'
    )
    if (
      parsed.data.decision === 'reject' &&
      turn.status === 'cancelled' &&
      priorRejectedProposal
    ) {
      return { session, mode: this.mode }
    }
    if (storedSession.revision !== parsed.data.expectedRevision) {
      throw new AssistantRuntimeError(
        409,
        'assistant_revision_conflict',
        '岗位助手会话已在其他页面更新。',
        errorDetailsForRevision('revision', storedSession.revision)
      )
    }
    const proposalStep = [...turn.steps]
      .reverse()
      .find(
        (step) =>
          step.tool === 'tailor_resume' &&
          step.status === 'awaiting_confirmation' &&
          step.result?.kind === 'tailor_proposal'
      )
    if (!proposalStep || proposalStep.result?.kind !== 'tailor_proposal') {
      throw new AssistantRuntimeError(
        409,
        'assistant_action_not_confirmable',
        '当前没有等待确认的定制提议。'
      )
    }
    if (parsed.data.decision === 'reject') {
      return {
        session: await this.rejectProposal(
          ownerId,
          jobId,
          session,
          turn,
          proposalStep,
          parsed.data.expectedRevision
        ),
        mode: this.mode,
      }
    }
    return {
      session: await this.approveProposal(
        ownerId,
        jobId,
        session,
        turn,
        proposalStep,
        parsed.data.expectedRevision
      ),
      mode: this.mode,
    }
  }

  async deleteSession(
    ownerId: string,
    jobId: string,
    payload: unknown
  ): Promise<void> {
    const parsed = AssistantSessionDeleteRequestSchema.safeParse(payload)
    if (!parsed.success) {
      throw new AssistantRuntimeError(
        400,
        'invalid_assistant_session_delete',
        '删除会话需要明确确认并提供当前版本。'
      )
    }
    const current = await this.options.store.getAssistantSession(ownerId, jobId)
    if (!current) return
    if (current.id !== parsed.data.expectedSessionId) {
      throw new AssistantRuntimeError(
        409,
        'assistant_session_conflict',
        '会话已被删除并重新创建，请刷新后再试。'
      )
    }
    const result = await this.options.store.deleteAssistantSession(
      ownerId,
      jobId,
      current.id,
      parsed.data.expectedRevision,
      parsed.data.confirmed
    )
    if (result.kind === 'turn_active') {
      throw new AssistantRuntimeError(
        409,
        'assistant_turn_active',
        '请先停止或完成当前助手任务，再删除会话。',
        [{ path: 'turnId', message: result.turnId }]
      )
    }
    if (result.kind === 'session_revision_conflict') {
      throw new AssistantRuntimeError(
        409,
        'assistant_revision_conflict',
        '会话已在其他页面更新，请先重新读取。',
        errorDetailsForRevision('revision', result.revision)
      )
    }
    if (result.kind === 'confirmation_required') {
      throw new AssistantRuntimeError(
        400,
        'assistant_delete_confirmation_required',
        '请先确认删除会话。'
      )
    }
  }

  async close(): Promise<void> {
    if (this.closePromise) return this.closePromise
    this.closed = true
    this.closePromise = (async () => {
      const workers = [...this.active.values()]
      for (const worker of workers) worker.controller.abort()
      await Promise.all(
        workers.map(async (worker) => {
          const now = this.now().toISOString()
          const currentTurn = worker.session.turns.find(
            (turn) => turn.id === worker.turnId
          )
          if (!currentTurn || currentTurn.status !== 'running') return
          const interrupted = AssistantTurnSchema.parse({
            ...currentTurn,
            status: 'interrupted',
            needsInput: true,
            reply: '服务关闭中断了本轮任务。你可以在会话恢复后显式重试。',
            updatedAt: now,
            steps: currentTurn.steps.map((step) =>
              step.status === 'running'
                ? {
                    ...step,
                    status: 'failed' as const,
                    error: {
                      code: 'assistant_interrupted',
                      message: '服务关闭时本步未能确认完成。',
                    },
                  }
                : step
            ),
          })
          const session = replaceTurn(worker.session, interrupted, now)
          await this.options.store
            .interruptAssistantTurn(
              worker.ownerId,
              worker.jobId,
              worker.sessionId,
              worker.turnId,
              worker.attempt,
              worker.fenceToken,
              JSON.stringify(session),
              session.turns.length
            )
            .catch(() => undefined)
        })
      )
      await Promise.race([
        Promise.allSettled(
          workers.map((worker) => worker.promise).filter(Boolean)
        ),
        new Promise<void>((resolve) => setTimeout(resolve, 250)),
      ])
      this.active.clear()
    })()
    return this.closePromise
  }

  private async rejectProposal(
    ownerId: string,
    jobId: string,
    session: AssistantSession,
    turn: AssistantTurn,
    proposalStep: AssistantStep,
    expectedRevision: number
  ): Promise<AssistantSession> {
    const now = this.now().toISOString()
    const steps = turn.steps.map((step) =>
      step.id === proposalStep.id
        ? {
            ...step,
            status: 'failed' as const,
            summary: '用户拒绝了定制提议，没有创建Run。',
            error: {
              code: 'assistant_action_rejected',
              message: '用户拒绝了定制提议。',
            },
          }
        : step
    )
    const cancelled = AssistantTurnSchema.parse({
      ...turn,
      status: 'cancelled',
      needsInput: false,
      reply: '已取消这次定制，没有创建新的Run。',
      updatedAt: now,
      steps,
    })
    const next = replaceTurn(session, cancelled, now)
    return this.progressResult(
      await this.options.store.cancelAssistantTurn(
        ownerId,
        jobId,
        session.id,
        turn.id,
        expectedRevision,
        JSON.stringify(next),
        next.turns.length
      )
    )
  }

  private async resumeConfirmation(
    ownerId: string,
    jobId: string,
    session: AssistantSession,
    turn: AssistantTurn,
    _storedTurn: StoredAssistantTurn
  ): Promise<AssistantSession> {
    const proposalStep = [...turn.steps]
      .reverse()
      .find(
        (step) =>
          step.tool === 'tailor_resume' &&
          step.result?.kind === 'tailor_proposal'
      )
    if (!proposalStep || proposalStep.result?.kind !== 'tailor_proposal') {
      throw new AssistantRuntimeError(
        409,
        'assistant_action_not_confirmable',
        '持久化的定制提议不可恢复。'
      )
    }
    const now = this.now().toISOString()
    const confirmingTurn = AssistantTurnSchema.parse({
      ...turn,
      status: 'running',
      reply: '正在恢复已确认的岗位定制任务。',
      updatedAt: now,
    })
    const confirmingSession = replaceTurn(session, confirmingTurn, now)
    const claimed = await this.options.store.claimAssistantConfirmation(
      ownerId,
      jobId,
      session.id,
      turn.id,
      session.revision,
      JSON.stringify(confirmingSession),
      confirmingSession.turns.length
    )
    if (claimed.kind === 'turn_active') {
      throw new AssistantRuntimeError(
        409,
        'assistant_turn_active',
        '定制确认仍在处理中。'
      )
    }
    if (claimed.kind !== 'claimed') {
      throw new AssistantRuntimeError(
        409,
        'assistant_action_not_confirmable',
        '定制确认无法恢复。'
      )
    }
    return this.executeClaimedConfirmation(
      ownerId,
      jobId,
      readSession(claimed.session),
      claimed.turn,
      claimed.fenceToken,
      claimed.confirmationKey,
      proposalStep.id
    )
  }

  private async approveProposal(
    ownerId: string,
    jobId: string,
    session: AssistantSession,
    turn: AssistantTurn,
    proposalStep: AssistantStep,
    expectedRevision: number
  ): Promise<AssistantSession> {
    const proposal =
      proposalStep.result?.kind === 'tailor_proposal'
        ? proposalStep.result
        : undefined
    if (!proposal) {
      throw new AssistantRuntimeError(
        409,
        'assistant_action_not_confirmable',
        '当前没有有效的定制提议。'
      )
    }
    const context = await this.loadJobAndResume(ownerId, jobId)
    if (
      context.job.revision !== proposal.jobRevision ||
      context.resumeId !== proposal.resumeId ||
      context.resumeRevision !== proposal.resumeRevision ||
      !context.resume
    ) {
      throw new AssistantRuntimeError(
        409,
        'assistant_context_stale',
        '岗位或基础简历已变化。请刷新岗位助手后重新分析，再确认定制。',
        [
          ...errorDetailsForRevision('jobRevision', context.job.revision),
          { path: 'resumeId', message: context.resumeId ?? 'missing' },
          {
            path: 'resumeRevision',
            message: String(context.resumeRevision),
          },
        ]
      )
    }
    const now = this.now().toISOString()
    const runningTurn = AssistantTurnSchema.parse({
      ...turn,
      status: 'running',
      reply: '正在启动已确认的岗位定制任务。',
      updatedAt: now,
      steps: turn.steps.map((step) =>
        step.id === proposalStep.id ? { ...step, status: 'running' } : step
      ),
    })
    const next = replaceTurn(session, runningTurn, now)
    const claimed = await this.options.store.claimAssistantConfirmation(
      ownerId,
      jobId,
      session.id,
      turn.id,
      expectedRevision,
      JSON.stringify(next),
      next.turns.length
    )
    if (claimed.kind === 'session_revision_conflict') {
      throw new AssistantRuntimeError(
        409,
        'assistant_revision_conflict',
        '会话已更新，请重新读取。',
        errorDetailsForRevision('revision', claimed.revision)
      )
    }
    if (
      claimed.kind === 'session_not_found' ||
      claimed.kind === 'turn_not_found'
    ) {
      throw new AssistantRuntimeError(
        404,
        'assistant_turn_not_found',
        '助手任务不存在。'
      )
    }
    if (claimed.kind === 'turn_active') {
      throw new AssistantRuntimeError(
        409,
        'assistant_turn_active',
        '确认操作正在处理。'
      )
    }
    if (claimed.kind !== 'claimed') {
      throw new AssistantRuntimeError(
        409,
        'assistant_action_not_confirmable',
        '该提议当前不能确认。'
      )
    }
    return this.executeClaimedConfirmation(
      ownerId,
      jobId,
      readSession(claimed.session),
      claimed.turn,
      claimed.fenceToken,
      claimed.confirmationKey,
      proposalStep.id
    )
  }

  private async executeClaimedConfirmation(
    ownerId: string,
    jobId: string,
    session: AssistantSession,
    claimedTurn: StoredAssistantTurn,
    fenceToken: string,
    confirmationKey: string,
    proposalStepId: string
  ): Promise<AssistantSession> {
    const turn = session.turns.find((item) => item.id === claimedTurn.turnId)
    const proposalStep = turn?.steps.find((item) => item.id === proposalStepId)
    if (!turn || proposalStep?.result?.kind !== 'tailor_proposal') {
      throw new AssistantRuntimeError(
        409,
        'assistant_action_not_confirmable',
        '定制提议已不可用。'
      )
    }
    const proposal = proposalStep.result
    const startResult = await this.options.jobRunCoordinator.start(
      ownerId,
      jobId,
      {
        idempotencyKey: confirmationKey,
        expectedJobRevision: proposal.jobRevision,
        expectedResumeId: proposal.resumeId,
        expectedResumeRevision: proposal.resumeRevision,
        preferences: proposal.preferences,
      }
    )
    if (startResult.kind === 'error') {
      if (startResult.status === 429) {
        const restoredTurn = AssistantTurnSchema.parse({
          ...turn,
          status: 'awaiting_confirmation',
          reply: startResult.message,
          updatedAt: this.now().toISOString(),
          steps: turn.steps.map((step) =>
            step.id === proposalStepId
              ? { ...step, status: 'awaiting_confirmation' }
              : step
          ),
        })
        const restoredSession = replaceTurn(
          session,
          restoredTurn,
          restoredTurn.updatedAt
        )
        const restored = await this.options.store.writeAssistantProgress(
          ownerId,
          jobId,
          session.id,
          claimedTurn.turnId,
          session.revision,
          claimedTurn.attempt,
          fenceToken,
          JSON.stringify(restoredSession),
          restoredSession.turns.length,
          'awaiting_confirmation'
        )
        return this.progressResult(restored)
      }
      if (startResult.code === 'job_run_start_pending') {
        throw new AssistantRuntimeError(
          startResult.status,
          'assistant_turn_pending',
          '定制任务已预留，正在恢复。请稍后重新读取岗位助手。',
          startResult.details,
          startResult.retryAfter
        )
      }
      if (
        startResult.code === 'job_revision_conflict' ||
        startResult.code === 'student_resume_revision_conflict'
      ) {
        const failed = AssistantTurnSchema.parse({
          ...turn,
          status: 'failed',
          needsInput: true,
          reply: '岗位或基础简历已变化。请重新分析后再确认定制。',
          error: {
            code: 'assistant_context_stale',
            message: '岗位或基础简历已变化。',
          },
          updatedAt: this.now().toISOString(),
          steps: turn.steps.map((step) =>
            step.id === proposalStepId
              ? {
                  ...step,
                  status: 'failed' as const,
                  error: {
                    code: 'assistant_context_stale',
                    message: '岗位或基础简历已变化。',
                  },
                }
              : step
          ),
        })
        const failedSession = replaceTurn(session, failed, failed.updatedAt)
        const saved = await this.options.store.writeAssistantProgress(
          ownerId,
          jobId,
          session.id,
          claimedTurn.turnId,
          session.revision,
          claimedTurn.attempt,
          fenceToken,
          JSON.stringify(failedSession),
          failedSession.turns.length,
          'failed'
        )
        this.progressResult(saved)
      }
      throw new AssistantRuntimeError(
        startResult.status,
        startResult.code,
        startResult.message,
        startResult.details,
        startResult.retryAfter
      )
    }
    const run = startResult.data
    const runStep: AssistantStep = {
      id: `runref-${turn.id}`,
      tool: 'run_reference',
      status: 'succeeded',
      summary: '已启动岗位定制Run。',
      result: {
        kind: 'run_reference',
        runId: run.runId,
        runStatus: run.runStatus ?? 'queued',
        createdAt: run.createdAt,
        jobRevision: run.jobRevision,
        resumeId: run.resumeId,
        resumeRevision: run.resumeRevision,
      },
    }
    const finished = AssistantTurnSchema.parse({
      ...turn,
      status: 'completed',
      needsInput: false,
      reply: '已按你的确认启动岗位定制。结果完成后可以在岗位工作区继续查看。',
      updatedAt: this.now().toISOString(),
      steps: [
        ...turn.steps.map((step) =>
          step.id === proposalStep.id
            ? { ...step, status: 'succeeded' as const }
            : step
        ),
        runStep,
      ],
    })
    const finalSession = replaceTurn(session, finished, finished.updatedAt)
    const saved = await this.options.store.writeAssistantProgress(
      ownerId,
      jobId,
      session.id,
      claimedTurn.turnId,
      session.revision,
      claimedTurn.attempt,
      fenceToken,
      JSON.stringify(finalSession),
      finalSession.turns.length,
      'completed'
    )
    return this.progressResult(saved)
  }

  private async loadTurn(
    ownerId: string,
    jobId: string,
    turnId: string,
    expectedSessionId: string,
    expectedRevision: number
  ): Promise<{ session: AssistantSession; turn: AssistantTurn }> {
    const stored = await this.options.store.getAssistantSession(ownerId, jobId)
    if (!stored) {
      throw new AssistantRuntimeError(
        404,
        'assistant_session_not_found',
        '岗位助手会话不存在。'
      )
    }
    if (stored.id !== expectedSessionId) {
      throw new AssistantRuntimeError(
        409,
        'assistant_session_conflict',
        '会话已被删除并重新创建，请刷新后重试。'
      )
    }
    if (stored.revision !== expectedRevision) {
      throw new AssistantRuntimeError(
        409,
        'assistant_revision_conflict',
        '会话已在其他页面更新。',
        errorDetailsForRevision('revision', stored.revision)
      )
    }
    const session = readSession(stored)
    const turn = session.turns.find((item) => item.id === turnId)
    if (!turn) {
      throw new AssistantRuntimeError(
        404,
        'assistant_turn_not_found',
        '助手任务不存在。'
      )
    }
    return { session, turn }
  }

  private async loadJobAndResume(
    ownerId: string,
    jobId: string
  ): Promise<AssistantJobSnapshot> {
    const storedJob = await this.options.store.readJob(ownerId, jobId)
    if (!storedJob) {
      throw new AssistantRuntimeError(404, 'job_not_found', '岗位不存在。')
    }
    let jobPayload: unknown
    try {
      jobPayload = JSON.parse(storedJob.payload)
    } catch {
      throw new AssistantRuntimeError(
        503,
        'job_unavailable',
        '岗位暂时无法读取。'
      )
    }
    const fields = JobFieldsSchema.safeParse(jobPayload)
    if (!fields.success) {
      throw new AssistantRuntimeError(
        503,
        'job_unavailable',
        '岗位暂时无法读取。'
      )
    }
    const document = await this.options.studentResumeStore.get(ownerId)
    const pins = {
      resumeId: document?.id ?? null,
      resumeRevision: document?.revision ?? 0,
    }
    if (!document) {
      return {
        job: { id: jobId, revision: storedJob.revision, ...fields.data },
        ...pins,
        preferences: {
          formats: ['yaml', 'html', 'pdf'],
          styles: [STUDENT_TEMPLATE_STYLE['campus-clean']],
        },
      }
    }
    const converted = toStudentResume(document.draft)
    return {
      job: { id: jobId, revision: storedJob.revision, ...fields.data },
      ...pins,
      preferences: {
        formats: ['yaml', 'html', 'pdf'],
        styles: [STUDENT_TEMPLATE_STYLE[document.draft.template]],
      },
      ...(converted.resume
        ? {
            resume: {
              id: document.id,
              revision: document.revision,
              resume: converted.resume,
            },
          }
        : {}),
    }
  }

  private turnInput(
    snapshot: AssistantJobSnapshot,
    session: AssistantSession,
    turn: AssistantTurn,
    resumedSteps?: AssistantStep[]
  ): AssistantTurnInput {
    const { history, priorObservations } = assistantContextFromTurns(
      session,
      turn.id,
      snapshot.job,
      snapshot.resumeId,
      snapshot.resumeRevision
    )
    const interviewPractice = this.practiceInputForTurn(snapshot, session, turn)
    return AssistantTurnInputSchema.parse({
      id: turn.id,
      idempotencyKey: turn.idempotencyKey,
      message: turn.message,
      ...(interviewPractice ? { interviewPractice } : {}),
      history,
      priorObservations,
      job: {
        id: snapshot.job.id,
        revision: snapshot.job.revision,
        title: snapshot.job.title,
        company: snapshot.job.company,
        jobDescription: snapshot.job.jobDescription,
        ...(snapshot.job.sourceUrl
          ? { sourceUrl: snapshot.job.sourceUrl }
          : {}),
      },
      ...(snapshot.resume ? { resume: snapshot.resume } : {}),
      preferences: snapshot.preferences,
      ...(resumedSteps ? { resumeTurn: { steps: resumedSteps } } : {}),
    })
  }

  private practiceForNewTurn(
    session: AssistantSession | null,
    snapshot: AssistantJobSnapshot,
    submission: AssistantInterviewAnswerSubmission
  ): AssistantTurnPracticeData {
    const source = resolveInterviewQuestion(
      session,
      snapshot,
      submission.sourceTurnId,
      submission.questionId
    )
    const previous = latestPracticeAttempt(
      session,
      source.sourceTurn,
      source.question
    )
    if (!source.sourceTurn.resumeId || !source.sourceTurn.resumeRevision) {
      throw staleInterviewContextError()
    }
    return {
      sourceTurnId: source.sourceTurn.id,
      questionId: source.question.id,
      questionText: source.question.question,
      sourceJobRevision: source.sourceTurn.jobRevision,
      sourceResumeId: source.sourceTurn.resumeId,
      sourceResumeRevision: source.sourceTurn.resumeRevision,
      ...(previous ? { previousAttemptTurnId: previous.id } : {}),
    }
  }

  private practiceInputForTurn(
    snapshot: AssistantJobSnapshot,
    session: AssistantSession,
    turn: AssistantTurn
  ): AssistantInterviewPracticeData | undefined {
    const practice = practiceOf(turn)
    if (!practice) return undefined
    if (
      practice.sourceJobRevision !== snapshot.job.revision ||
      practice.sourceJobRevision !== turn.jobRevision ||
      practice.sourceResumeId !== snapshot.resumeId ||
      practice.sourceResumeId !== turn.resumeId ||
      practice.sourceResumeRevision !== snapshot.resumeRevision ||
      practice.sourceResumeRevision !== turn.resumeRevision
    ) {
      throw staleInterviewContextError()
    }
    const source = resolveInterviewQuestion(
      session,
      snapshot,
      practice.sourceTurnId,
      practice.questionId
    )
    if (source.question.question !== practice.questionText) {
      throw staleInterviewContextError()
    }

    let previousAttempt: AssistantInterviewPracticeData['previousAttempt']
    if (practice.previousAttemptTurnId) {
      const previous = session.turns.find(
        (candidate) => candidate.id === practice.previousAttemptTurnId
      )
      const previousPractice = previous ? practiceOf(previous) : undefined
      const feedback = previous
        ? completedInterviewFeedback(previous)
        : undefined
      if (
        !previous ||
        !previousPractice ||
        !feedback ||
        previousPractice.sourceTurnId !== practice.sourceTurnId ||
        previousPractice.questionId !== practice.questionId ||
        previousPractice.sourceJobRevision !== practice.sourceJobRevision ||
        previousPractice.sourceResumeId !== practice.sourceResumeId ||
        previousPractice.sourceResumeRevision !== practice.sourceResumeRevision
      ) {
        throw staleInterviewContextError()
      }
      previousAttempt = {
        turnId: previous.id,
        answer: previous.message,
        dimensions: feedback.dimensions.map(({ dimension, status }) => ({
          dimension,
          status,
        })),
      }
    }

    return {
      sourceTurnId: source.sourceTurn.id,
      sourceJobRevision: source.sourceTurn.jobRevision,
      sourceResumeId: source.sourceTurn.resumeId ?? practice.sourceResumeId,
      sourceResumeRevision:
        source.sourceTurn.resumeRevision ?? practice.sourceResumeRevision,
      question: source.question,
      sourceRequirement: source.sourceRequirement,
      evidence: source.evidence,
      ...(previousAttempt ? { previousAttempt } : {}),
    }
  }

  private createWorker(
    ownerId: string,
    jobId: string,
    storedSession: StoredAssistantSession,
    turn: AssistantTurn,
    attempt: number,
    fenceToken: string,
    input: AssistantTurnInput
  ): AssistantTurnWorker {
    return {
      ownerId,
      jobId,
      sessionId: storedSession.id,
      turnId: turn.id,
      attempt,
      fenceToken,
      controller: new AbortController(),
      input,
      session: readSession(storedSession),
    }
  }

  private scheduleWorker(worker: AssistantTurnWorker): void {
    const key = sessionKey(worker.ownerId, worker.jobId)
    this.active.set(key, worker)
    worker.promise = new Promise<void>((resolve) => {
      setImmediate(() => {
        void this.executeWorker(worker).finally(resolve)
      })
    })
  }

  private async executeWorker(worker: AssistantTurnWorker): Promise<void> {
    const key = sessionKey(worker.ownerId, worker.jobId)
    const storedTurn = await this.options.store.getAssistantTurn(
      worker.ownerId,
      worker.jobId,
      worker.sessionId,
      worker.turnId
    )
    if (!storedTurn) {
      this.active.delete(key)
      return
    }
    if (!this.llm) {
      await this.failWorker(worker, 'llm_not_configured', '在线模型尚未配置。')
      this.active.delete(key)
      return
    }
    const run = runAssistantTurn(worker.input, {
      llm: this.llm,
      mode: this.mode,
      signal: worker.controller.signal,
      limits: ASSISTANT_LIMITS,
      onProgress: async (event) => this.persistProgress(worker, event),
    })
    try {
      const result = await run
      const current = worker.session.turns.find(
        (turn) => turn.id === worker.turnId
      )
      if (!current || worker.controller.signal.aborted) return
      if (
        current.status === result.status &&
        current.updatedAt === result.updatedAt
      )
        return
      const finalTurn = AssistantTurnSchema.parse(result)
      const session = replaceTurn(
        worker.session,
        finalTurn,
        finalTurn.updatedAt
      )
      await this.saveProgress(worker, session, operationState(finalTurn))
    } catch {
      if (!worker.controller.signal.aborted) {
        await this.failWorker(
          worker,
          'assistant_turn_failed',
          '岗位助手暂时无法完成本轮操作，请查看状态后重试。'
        )
      }
    } finally {
      if (this.active.get(key) === worker) this.active.delete(key)
    }
  }

  private async persistProgress(
    worker: AssistantTurnWorker,
    event: AssistantTurnEvent
  ): Promise<void> {
    if (worker.controller.signal.aborted)
      throw new Error('Assistant turn was cancelled')
    const updated = updateTurnForEvent(
      worker.session,
      worker.turnId,
      event,
      this.now().toISOString()
    )
    try {
      await this.saveProgress(
        worker,
        updated,
        operationState(
          updated.turns.find(
            (turn) => turn.id === worker.turnId
          ) as AssistantTurn
        )
      )
    } catch (error) {
      if (
        error instanceof AssistantRuntimeError &&
        error.code === 'assistant_session_too_large'
      ) {
        await this.persistCapacityFailure(worker, updated)
      }
      throw error
    }
  }

  private async saveProgress(
    worker: AssistantTurnWorker,
    session: AssistantSession,
    state: Exclude<AssistantTurnState, 'cancelled'>
  ): Promise<void> {
    const turn = session.turns.find((item) => item.id === worker.turnId)
    if (!turn)
      throw new AssistantRuntimeError(
        409,
        'assistant_turn_not_found',
        '助手任务不存在。'
      )
    const result = await this.options.store.writeAssistantProgress(
      worker.ownerId,
      worker.jobId,
      worker.sessionId,
      worker.turnId,
      worker.session.revision,
      worker.attempt,
      worker.fenceToken,
      JSON.stringify(session),
      session.turns.length,
      state
    )
    const saved = this.progressResult(result)
    worker.session = saved
  }

  private async persistCapacityFailure(
    worker: AssistantTurnWorker,
    _oversized: AssistantSession
  ): Promise<void> {
    const current = worker.session.turns.find(
      (turn) => turn.id === worker.turnId
    )
    if (!current) return
    const now = this.now().toISOString()
    const failed = AssistantTurnSchema.parse({
      ...current,
      status: 'failed',
      needsInput: true,
      reply: '会话结果超过安全存储上限，未保存完整结果。请开始新会话后重试。',
      error: {
        code: 'assistant_session_too_large',
        message: '会话已达到安全存储上限。',
      },
      updatedAt: now,
    })
    const compacted = replaceTurn(worker.session, failed, now)
    const result = await this.options.store.writeAssistantProgress(
      worker.ownerId,
      worker.jobId,
      worker.sessionId,
      worker.turnId,
      worker.session.revision,
      worker.attempt,
      worker.fenceToken,
      JSON.stringify(compacted),
      compacted.turns.length,
      'failed'
    )
    worker.session = this.progressResult(result)
  }

  private async failWorker(
    worker: AssistantTurnWorker,
    code: string,
    message: string
  ): Promise<void> {
    const current = worker.session.turns.find(
      (turn) => turn.id === worker.turnId
    )
    if (!current || worker.controller.signal.aborted) return
    const now = this.now().toISOString()
    const failed = AssistantTurnSchema.parse({
      ...current,
      status: 'failed',
      needsInput: true,
      reply: message,
      error: { code, message },
      updatedAt: now,
    })
    const next = replaceTurn(worker.session, failed, now)
    await this.options.store
      .writeAssistantProgress(
        worker.ownerId,
        worker.jobId,
        worker.sessionId,
        worker.turnId,
        worker.session.revision,
        worker.attempt,
        worker.fenceToken,
        JSON.stringify(next),
        next.turns.length,
        'failed'
      )
      .then((result) => {
        if (result.kind === 'saved')
          worker.session = readSession(result.session)
      })
      .catch(() => undefined)
  }

  private progressResult(
    result: AssistantProgressWriteResult
  ): AssistantSession {
    if (result.kind === 'saved') return readSession(result.session)
    if (result.kind === 'payload_limit') {
      throw new AssistantRuntimeError(
        413,
        'assistant_session_too_large',
        '会话已达到安全存储上限。'
      )
    }
    if (result.kind === 'session_revision_conflict') {
      throw new AssistantRuntimeError(
        409,
        'assistant_revision_conflict',
        '会话已在其他页面更新。',
        errorDetailsForRevision('revision', result.revision)
      )
    }
    if (result.kind === 'confirmation_in_progress') {
      throw new AssistantRuntimeError(
        409,
        'assistant_confirmation_in_progress',
        '定制确认正在启动独立Run，不能取消会话中的这次启动。'
      )
    }
    throw new AssistantRuntimeError(
      409,
      'assistant_turn_superseded',
      '助手任务已停止或被新尝试取代。'
    )
  }

  private checkSessionPrecondition(
    session: AssistantSession | null,
    expectedSessionId: string | null,
    expectedRevision: number
  ): void {
    if ((session?.id ?? null) !== expectedSessionId) {
      throw new AssistantRuntimeError(
        409,
        'assistant_session_conflict',
        '会话已被删除并重新创建，请刷新后再发送。'
      )
    }
    const currentRevision = session?.revision ?? 0
    if (currentRevision !== expectedRevision) {
      throw new AssistantRuntimeError(
        409,
        'assistant_revision_conflict',
        '会话已在其他页面更新。',
        errorDetailsForRevision('revision', currentRevision)
      )
    }
  }

  private now(): Date {
    return this.options.now?.() ?? new Date()
  }
}
