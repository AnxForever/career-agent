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

import { createHash } from 'node:crypto'
import {
  createEmptyStudentResumeDraft,
  type InputFile,
  type StudentResumeInterviewMessage,
} from '@yamlresume/resume-agent'
import type {
  StudentMaterialMetadata,
  StudentMaterialSource,
} from './student-materials'
import {
  STUDENT_RESUME_COMPOSE_MESSAGE,
  type StudentResumeContinuation,
  studentResumeContinuationView,
} from './student-resume-confirmation'
import type { StudentResumeDocument } from './student-resume-store'
import {
  STUDENT_RESUME_TASK_MAX_HISTORY,
  type StudentResumeTaskDocument,
  type StudentResumeTaskPayload,
  type StudentResumeTaskStore,
  StudentResumeTaskStoreError,
  serializeStudentResumeTask,
  studentResumeFingerprint,
} from './student-resume-task-store'

const OPERATION_TTL_MS = 120_000
export type PersistedStudentResumeResponse = NonNullable<
  StudentResumeTaskPayload['response']
>

export class StudentResumeTaskRequestError extends Error {
  constructor(
    readonly code:
      | 'student_task_conflict'
      | 'student_task_busy'
      | 'student_task_idempotency_conflict'
      | 'student_task_retry_required'
  ) {
    super(
      code === 'student_task_busy'
        ? '上一轮整理仍在进行，请等待完成或停止后再继续。'
        : code === 'student_task_idempotency_conflict'
          ? '本次请求标识已用于其他内容，请重新发送。'
          : code === 'student_task_retry_required'
            ? '上一轮已经中断，请明确重新发送或继续补充。'
            : '简历任务已更新或清除，旧结果没有写回，请同步后继续。'
    )
    this.name = 'StudentResumeTaskRequestError'
  }
}

export interface StudentResumeTaskView {
  taskId: string
  revision: number
  draftRevision: number
  draftFingerprint: string
  goal: string
  history: StudentResumeTaskPayload['history']
  response: StudentResumeTaskPayload['response']
  status: StudentResumeTaskPayload['status']
  materials: Array<{
    id: string
    filename: string
    mediaType: string
    requiresReupload: boolean
    characterCount: number
  }>
  stale: boolean
  createdAt: string
  updatedAt: string
  continuation?: StudentResumeContinuation | null
}

export interface StudentResumeTaskReservation {
  document: StudentResumeTaskDocument & { data: StudentResumeTaskPayload }
  materialSources: StudentMaterialSource[]
  recentHistory: StudentResumeInterviewMessage[]
}

export type StudentResumeTaskBeginResult =
  | { kind: 'reserved'; reservation: StudentResumeTaskReservation }
  | { kind: 'replay'; response: PersistedStudentResumeResponse }
  | { kind: 'blocked'; continuation: StudentResumeContinuation }

function expired(data: StudentResumeTaskPayload, now: Date): boolean {
  return (
    data.status === 'running' &&
    (!data.operationExpiresAt ||
      Date.parse(data.operationExpiresAt) <= now.getTime())
  )
}

export function studentResumeTaskView(
  task: StudentResumeTaskDocument | null,
  document: StudentResumeDocument | null,
  now = new Date()
): StudentResumeTaskView | null {
  if (!task?.data) return null
  const data = task.data
  const fingerprint = studentResumeFingerprint(
    document?.draft ?? createEmptyStudentResumeDraft()
  )
  const stale =
    data.draftRevision !== (document?.revision ?? 0) ||
    data.draftFingerprint !== fingerprint
  return {
    taskId: task.taskId,
    revision: task.revision,
    draftRevision: data.draftRevision,
    draftFingerprint: data.draftFingerprint,
    goal: data.goal,
    history: data.history,
    response: stale || data.status === 'running' ? null : data.response,
    status: stale ? 'stale' : expired(data, now) ? 'interrupted' : data.status,
    materials: data.materials.map(({ text, ...material }) => ({
      ...material,
      characterCount: text?.length ?? 0,
    })),
    stale,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    ...(data.continuation
      ? {
          continuation: studentResumeContinuationView(
            data.continuation,
            document,
            expired(data, now)
          ),
        }
      : {}),
  }
}

export function fingerprintStudentResumeRequest(
  input: {
    message: string
    intent?: string
    draftRevision: number
    files?: InputFile[]
  },
  document: StudentResumeDocument | null
): string {
  const hash = createHash('sha256')
  hash.update(
    JSON.stringify({
      message: input.message,
      intent: input.intent ?? 'collect',
      draftRevision: input.draftRevision,
      draft: studentResumeFingerprint(
        document?.draft ?? createEmptyStudentResumeDraft()
      ),
    })
  )
  for (const file of input.files ?? []) {
    hash
      .update('\0')
      .update(file.filename)
      .update('\0')
      .update(file.mediaType ?? '')
      .update('\0')
      .update(file.contentBase64 ?? file.text ?? '')
  }
  return hash.digest('hex')
}

export function taskMaterialMetadata(
  reservation: StudentResumeTaskReservation
): StudentMaterialMetadata[] {
  return reservation.document.data.materials.map(
    ({ text: _text, requiresReupload, ...material }) => ({
      ...material,
      status: 'ready',
      ...(requiresReupload
        ? {
            code: 'material_image_reupload_required',
            message:
              '原图片字节未保存；后续需要重新识别或对照时，请重新选择这张图片。',
          }
        : {}),
    })
  )
}

/** The complete display history remains stored; only a bounded window reaches a model. */
function modelHistory(
  history: StudentResumeTaskPayload['history']
): StudentResumeInterviewMessage[] {
  const chunks = history.flatMap((message) => {
    const count = Math.ceil(message.content.length / 2_000)
    return Array.from({ length: count }, (_, index) => ({
      id: count === 1 ? message.id : `${message.id}:part:${index}`,
      role: message.role,
      content: message.content.slice(index * 2_000, (index + 1) * 2_000),
    }))
  })
  return chunks.slice(-12)
}

export async function beginStudentResumeTask(
  store: StudentResumeTaskStore,
  ownerId: string,
  snapshot: StudentResumeTaskDocument | null,
  document: StudentResumeDocument | null,
  input: {
    requestId: string
    message: string
    fingerprint: string
    intent?: string
    continuationId?: string
    modelAvailable?: boolean
    materialSources?: StudentMaterialSource[]
    initialHistory?: StudentResumeInterviewMessage[]
  },
  now = new Date()
): Promise<StudentResumeTaskBeginResult> {
  const previous = snapshot?.data
  const draft = document?.draft ?? createEmptyStudentResumeDraft()
  const draftRevision = document?.revision ?? 0
  const draftFingerprint = studentResumeFingerprint(draft)
  const continuation = previous?.continuation
  if (input.continuationId) {
    if (
      !continuation ||
      continuation.id !== input.continuationId ||
      continuation.requestId !== input.requestId ||
      input.intent !== 'compose' ||
      input.message !== STUDENT_RESUME_COMPOSE_MESSAGE ||
      !document ||
      document.metadata?.stage !== 'facts_confirmed' ||
      continuation.documentId !== document.id ||
      continuation.draftRevision !== draftRevision ||
      continuation.draftFingerprint !== draftFingerprint
    )
      throw new StudentResumeTaskRequestError('student_task_conflict')
  }
  if (previous?.lastRequest?.requestId === input.requestId) {
    if (previous.lastRequest.fingerprint !== input.fingerprint)
      throw new StudentResumeTaskRequestError(
        'student_task_idempotency_conflict'
      )
    if (previous.status === 'running' && !expired(previous, now))
      throw new StudentResumeTaskRequestError('student_task_busy')
    if (
      previous.response &&
      previous.draftRevision === draftRevision &&
      previous.draftFingerprint === draftFingerprint
    ) {
      // Replay still honors the captured generation: a clear or concurrent
      // turn that happened during request parsing invalidates this snapshot.
      const latest = await store.get(ownerId)
      if (
        latest?.revision !== snapshot?.revision ||
        latest?.taskId !== snapshot?.taskId ||
        !latest?.data
      )
        throw new StudentResumeTaskRequestError('student_task_conflict')
      return { kind: 'replay', response: structuredClone(previous.response) }
    }
    throw new StudentResumeTaskRequestError('student_task_retry_required')
  }
  if (previous?.status === 'running' && !expired(previous, now))
    throw new StudentResumeTaskRequestError('student_task_busy')
  if (input.continuationId && continuation && previous) {
    if (continuation.status !== 'ready' && continuation.status !== 'blocked')
      throw new StudentResumeTaskRequestError('student_task_retry_required')
    const reason =
      input.modelAvailable === false
        ? 'model_unavailable'
        : continuation.status === 'blocked' &&
            continuation.reason !== 'model_unavailable'
          ? (continuation.reason ?? 'blocked')
          : undefined
    if (reason) {
      const blocked: StudentResumeContinuation = {
        ...continuation,
        status: 'blocked',
        reason,
      }
      if (continuation.status === 'blocked' && continuation.reason === reason)
        return { kind: 'blocked', continuation: blocked }
      const write = await store.put(
        ownerId,
        { ...previous, continuation: blocked },
        snapshot?.revision ?? 0
      )
      if (write.kind === 'conflict')
        throw new StudentResumeTaskRequestError('student_task_conflict')
      return { kind: 'blocked', continuation: blocked }
    }
  }
  const history =
    previous?.history ??
    (input.initialHistory ?? []).filter((message) => message.role === 'user')
  if (
    history.length + 2 > STUDENT_RESUME_TASK_MAX_HISTORY ||
    history.some(
      (message) =>
        message.id === input.requestId ||
        message.id === `assistant:${input.requestId}`
    )
  )
    throw new StudentResumeTaskStoreError('student_task_limit_exceeded')
  const incoming = input.materialSources ?? []
  const sourceMap = new Map<string, StudentMaterialSource>(
    (previous?.materials ?? [])
      .filter((material) => material.text?.trim())
      .map(({ requiresReupload: _requiresReupload, ...source }) => [
        source.id,
        source,
      ])
  )
  const materialMap = new Map(
    (previous?.materials ?? []).map((material) => [material.id, material])
  )
  for (const source of incoming) {
    const existing = materialMap.get(source.id)
    if (existing?.text && source.text && existing.text !== source.text)
      throw new StudentResumeTaskRequestError(
        'student_task_idempotency_conflict'
      )
    sourceMap.set(source.id, source)
    const { imageDataUrl, ...record } = source
    materialMap.set(source.id, {
      ...record,
      requiresReupload: Boolean(imageDataUrl),
    })
  }
  const materialSources = [...sourceMap.values()]
  const materials = [...materialMap.values()]
  const data: StudentResumeTaskPayload = {
    schemaVersion: 1,
    draftRevision,
    draftFingerprint,
    goal: previous?.goal ?? input.message,
    history: [
      ...history,
      { id: input.requestId, role: 'user', content: input.message },
    ],
    materials,
    response: null,
    status: 'running',
    lastRequest: { requestId: input.requestId, fingerprint: input.fingerprint },
    operationExpiresAt: new Date(
      now.getTime() + OPERATION_TTL_MS
    ).toISOString(),
    ...(previous?.confirmations
      ? { confirmations: previous.confirmations }
      : {}),
    ...(continuation
      ? {
          continuation: input.continuationId
            ? { ...continuation, status: 'running', reason: undefined }
            : continuation.status === 'completed'
              ? continuation
              : {
                  ...continuation,
                  status: 'stale',
                  reason: 'explicit_new_turn',
                },
        }
      : {}),
  }
  serializeStudentResumeTask(data)
  const write = await store.put(ownerId, data, snapshot?.revision ?? 0)
  if (write.kind === 'conflict' || !write.document.data)
    throw new StudentResumeTaskRequestError('student_task_conflict')
  return {
    kind: 'reserved',
    reservation: {
      document: { ...write.document, data: write.document.data },
      materialSources,
      recentHistory: modelHistory(history),
    },
  }
}

export async function finishStudentResumeTask(
  store: StudentResumeTaskStore,
  ownerId: string,
  reservation: StudentResumeTaskReservation,
  response: PersistedStudentResumeResponse,
  latestDocument: StudentResumeDocument | null,
  now = new Date()
): Promise<void> {
  const current = reservation.document
  if (expired(current.data, now))
    throw new StudentResumeTaskRequestError('student_task_conflict')
  if (
    current.data.draftRevision !== (latestDocument?.revision ?? 0) ||
    (current.data.continuation?.requestId === response.requestId &&
      current.data.continuation.documentId !== latestDocument?.id) ||
    current.data.draftFingerprint !==
      studentResumeFingerprint(
        latestDocument?.draft ?? createEmptyStudentResumeDraft()
      )
  ) {
    await store.put(
      ownerId,
      {
        ...current.data,
        status: 'stale',
        response: null,
        operationExpiresAt: undefined,
        ...(current.data.continuation
          ? {
              continuation: {
                ...current.data.continuation,
                status: 'stale',
                reason: 'draft_changed',
              },
            }
          : {}),
      },
      current.revision
    )
    throw new StudentResumeTaskRequestError('student_task_conflict')
  }
  const agent = response.agent
  const agentStatus =
    typeof agent === 'object' && agent !== null && 'status' in agent
      ? agent.status
      : undefined
  const interrupted =
    agentStatus === 'limited' ||
    agentStatus === 'cancelled' ||
    agentStatus === 'outcome_unknown' ||
    agentStatus === 'failed'
  const question = response.nextQuestion?.question
  const content =
    question && !response.reply.includes(question)
      ? `${response.reply}\n${question}`
      : response.reply
  const data: StudentResumeTaskPayload = {
    ...current.data,
    operationExpiresAt: undefined,
    history: [
      ...current.data.history,
      { id: `assistant:${response.requestId}`, role: 'assistant', content },
    ],
    response,
    status: interrupted
      ? 'interrupted'
      : agentStatus === 'needs_input' || agentStatus === 'needs_review'
        ? agentStatus
        : response.candidates.length
          ? 'needs_review'
          : response.nextQuestion
            ? 'needs_input'
            : 'completed',
    ...(current.data.continuation?.requestId === response.requestId
      ? {
          continuation: {
            ...current.data.continuation,
            status:
              agentStatus === 'outcome_unknown'
                ? 'unknown'
                : interrupted
                  ? 'interrupted'
                  : response.candidates.length
                    ? 'needs_review'
                    : response.nextQuestion
                      ? 'needs_input'
                      : 'completed',
            reason: interrupted ? 'composition_interrupted' : undefined,
          },
        }
      : {}),
  }
  const write = await store.put(ownerId, data, current.revision)
  if (write.kind === 'conflict')
    throw new StudentResumeTaskRequestError('student_task_conflict')
}

export async function interruptStudentResumeTask(
  store: StudentResumeTaskStore,
  ownerId: string,
  reservation: StudentResumeTaskReservation | undefined
): Promise<void> {
  if (!reservation) return
  // A failed CAS is intentional: clear/newer turns own the state now.
  await store.put(
    ownerId,
    {
      ...reservation.document.data,
      response: null,
      status: 'interrupted',
      operationExpiresAt: undefined,
      ...(reservation.document.data.continuation?.requestId ===
      reservation.document.data.lastRequest?.requestId
        ? {
            continuation: {
              ...reservation.document.data.continuation,
              status: 'unknown',
              reason: 'request_interrupted',
            },
          }
        : {}),
    },
    reservation.document.revision
  )
}
