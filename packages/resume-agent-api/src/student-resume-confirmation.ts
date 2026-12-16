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

import { createHash, randomUUID } from 'node:crypto'
import {
  StudentAwardDraftSchema,
  StudentCampusActivityDraftSchema,
  StudentEducationDraftSchema,
  StudentInternshipDraftSchema,
  StudentProjectDraftSchema,
  type StudentResumeDraft,
  StudentResumeDraftSchema,
  StudentResumeInterviewCandidateSchema,
  StudentSkillDraftSchema,
} from '@yamlresume/resume-agent'
import { z } from 'zod'
import type {
  StudentResumeConfirmationMutation,
  StudentResumeConfirmationSnapshot,
} from './student-resume-confirmation-store'
import type { StudentResumeDocument } from './student-resume-store'
import type {
  StudentResumeTaskDocument,
  StudentResumeTaskPayload,
} from './student-resume-task-store'

export const STUDENT_RESUME_COMPOSE_MESSAGE =
  '请根据我已确认的经历整理一份专业简历，保留事实，不新增成果。'

export const StudentResumeDocumentMetadataSchema = z.strictObject({
  stage: z.enum(['draft', 'facts_confirmed', 'professional']),
})
export type StudentResumeDocumentMetadata = z.infer<
  typeof StudentResumeDocumentMetadataSchema
>
export function parseStudentResumeDocumentMetadata(
  value: string | null | undefined
): StudentResumeDocumentMetadata | undefined {
  if (value == null) return undefined
  return StudentResumeDocumentMetadataSchema.parse(JSON.parse(value))
}

const identity = z.string().min(1).max(128)
const operationId = z.string().regex(/^[A-Za-z0-9:_-]{8,64}$/u)
const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/u)

export const StudentResumeConfirmationFollowUpSchema = z.strictObject({
  kind: z.enum(['compose', 'accept_professional', 'save_facts']),
  sourceRequestId: identity,
  expectedTaskId: identity,
  expectedTaskRevision: revision.refine((value) => value > 0),
  expectedDocumentId: identity.nullable(),
  confirmationId: operationId,
})
export type StudentResumeConfirmationFollowUp = z.infer<
  typeof StudentResumeConfirmationFollowUpSchema
>

export const StudentResumeContinuationSchema = z.strictObject({
  id: identity,
  requestId: operationId,
  confirmationId: operationId,
  sourceRequestId: identity,
  documentId: identity,
  draftRevision: revision,
  draftFingerprint: fingerprint,
  status: z.enum([
    'ready',
    'running',
    'needs_review',
    'needs_input',
    'completed',
    'interrupted',
    'unknown',
    'stale',
    'blocked',
  ]),
  reason: z.string().min(1).max(100).optional(),
})
export type StudentResumeContinuation = z.infer<
  typeof StudentResumeContinuationSchema
>

export const StudentResumeConfirmationRecordSchema = z.strictObject({
  confirmationId: operationId,
  fingerprint,
  sourceRequestId: identity,
  documentId: identity,
  draftRevision: revision,
  draftFingerprint: fingerprint,
  kind: StudentResumeConfirmationFollowUpSchema.shape.kind,
  continuationId: identity.optional(),
  createdAt: z.string().datetime(),
})
export type StudentResumeConfirmationRecord = z.infer<
  typeof StudentResumeConfirmationRecordSchema
>

export class StudentResumeConfirmationError extends Error {
  constructor(
    readonly code:
      | 'student_confirmation_conflict'
      | 'student_confirmation_source_invalid'
      | 'student_confirmation_target_invalid'
      | 'student_confirmation_limit'
      | 'student_confirmation_unsupported'
  ) {
    super(code)
    this.name = 'StudentResumeConfirmationError'
  }
}

export function confirmationDraftFingerprint(
  draft: StudentResumeDraft
): string {
  return createHash('sha256')
    .update(JSON.stringify(StudentResumeDraftSchema.parse(draft)))
    .digest('hex')
}

export interface StudentResumeConfirmationInput {
  draft: StudentResumeDraft
  expectedRevision: number
  followUp: StudentResumeConfirmationFollowUp
}
export interface StudentResumeConfirmationResult {
  document: StudentResumeDocument
  task: StudentResumeTaskDocument
  replayed: boolean
}

const COLLECTIONS = [
  'education',
  'internships',
  'projects',
  'campusActivities',
  'awards',
  'skills',
] as const
const NEW_ENTRIES = {
  education: StudentEducationDraftSchema,
  internships: StudentInternshipDraftSchema,
  projects: StudentProjectDraftSchema,
  campusActivities: StudentCampusActivityDraftSchema,
  awards: StudentAwardDraftSchema,
  skills: StudentSkillDraftSchema,
}

/** Reconstruct the accepted draft from server-persisted candidates, never client origin claims. */
function applyPersistedCandidates(
  draft: StudentResumeDraft,
  task: StudentResumeTaskPayload
): StudentResumeDraft {
  const next = structuredClone(draft)
  const ids = new Set(
    COLLECTIONS.flatMap((key) => next[key].map((item) => item.id))
  )
  const targets = new Set<string>()
  const proposals = new Set<string>()
  for (const persisted of task.response?.candidates ?? []) {
    const parsed = StudentResumeInterviewCandidateSchema.safeParse(persisted)
    if (!parsed.success)
      throw new StudentResumeConfirmationError(
        'student_confirmation_target_invalid'
      )
    const candidate = parsed.data
    const target = `${candidate.collection}:${candidate.entryId}`
    if (
      proposals.has(candidate.proposalId) ||
      targets.has(target) ||
      !candidate.fields.length
    )
      throw new StudentResumeConfirmationError(
        'student_confirmation_target_invalid'
      )
    proposals.add(candidate.proposalId)
    targets.add(target)
    let item: Record<string, unknown>
    if (candidate.collection === 'basics') {
      if (candidate.isNewEntry)
        throw new StudentResumeConfirmationError(
          'student_confirmation_target_invalid'
        )
      item = next.basics
    } else {
      const collection = candidate.collection
      const entries = next[collection]
      const found = entries.find((entry) => entry.id === candidate.entryId)
      if (candidate.isNewEntry) {
        if (ids.has(candidate.entryId))
          throw new StudentResumeConfirmationError(
            'student_confirmation_target_invalid'
          )
        const entry = NEW_ENTRIES[collection].parse({ id: candidate.entryId })
        ;(entries as Array<typeof entry>).push(entry)
        ids.add(candidate.entryId)
        item = entry
      } else {
        if (!found)
          throw new StudentResumeConfirmationError(
            'student_confirmation_target_invalid'
          )
        item = found
      }
    }
    const hasClear = candidate.fields.some(
      (field) => 'operation' in field && field.operation === 'clear'
    )
    if (hasClear) {
      // The provenance gate below authorizes the operation. Recheck its source
      // against this exact saved project, including unchanged summary context.
      const index = draft.projects.findIndex(
        (entry) => entry.id === candidate.entryId
      )
      const sourceText = Object.entries(item)
        .filter(
          ([key, value]) =>
            key !== 'id' && typeof value === 'string' && value.trim()
        )
        .map(([key, value]) => `${key}: ${value}`)
        .join('\n')
      if (
        candidate.collection !== 'projects' ||
        candidate.isNewEntry ||
        index < 0 ||
        !candidate.fields.some(
          (field) =>
            !('operation' in field) &&
            field.field === 'summary' &&
            field.value.trim()
        ) ||
        candidate.fields.some(
          (field) =>
            field.source.messageId !== `draft:projects:${index}` ||
            !field.source.quote.trim() ||
            !sourceText.includes(field.source.quote)
        )
      )
        throw new StudentResumeConfirmationError(
          'student_confirmation_target_invalid'
        )
    }
    const seen = new Set<string>()
    for (const field of candidate.fields) {
      const isClear = 'operation' in field && field.operation === 'clear'
      if (
        field.field === 'id' ||
        !Object.hasOwn(item, field.field) ||
        seen.has(field.field) ||
        (!isClear && !field.value.trim()) ||
        !field.source.quote.trim()
      )
        throw new StudentResumeConfirmationError(
          'student_confirmation_target_invalid'
        )
      seen.add(field.field)
      item[field.field] = field.value
    }
  }
  return StudentResumeDraftSchema.parse(next)
}

function hasWritingMaterial(draft: StudentResumeDraft): boolean {
  return Boolean(
    draft.basics.summary.trim() ||
      COLLECTIONS.some((key) => nextEntries(draft, key))
  )
}
function nextEntries(
  draft: StudentResumeDraft,
  key: (typeof COLLECTIONS)[number]
): boolean {
  return draft[key].some(
    (entry) =>
      ('summary' in entry && entry.summary.trim()) ||
      ('description' in entry && entry.description.trim())
  )
}

export function studentResumeContinuationView(
  continuation: StudentResumeContinuation | undefined,
  document: StudentResumeDocument | null,
  runningExpired = false
): StudentResumeContinuation | null {
  if (!continuation) return null
  if (
    continuation.status !== 'completed' &&
    (!document ||
      document.id !== continuation.documentId ||
      document.revision !== continuation.draftRevision ||
      confirmationDraftFingerprint(document.draft) !==
        continuation.draftFingerprint)
  )
    return { ...continuation, status: 'stale', reason: 'draft_changed' }
  if (continuation.status === 'running' && runningExpired)
    return { ...continuation, status: 'unknown', reason: 'operation_expired' }
  return structuredClone(continuation)
}

/** Called synchronously inside the storage transaction; throwing performs no partial save. */
export function planStudentResumeConfirmation(
  snapshot: StudentResumeConfirmationSnapshot,
  value: StudentResumeConfirmationInput,
  options: { modelAvailable: boolean; now?: Date }
): StudentResumeConfirmationMutation<StudentResumeConfirmationResult> {
  const input = {
    ...value,
    draft: StudentResumeDraftSchema.parse(value.draft),
    followUp: StudentResumeConfirmationFollowUpSchema.parse(value.followUp),
  }
  const { document, task } = snapshot
  const data = task?.data
  if (!task || !data)
    throw new StudentResumeConfirmationError('student_confirmation_conflict')
  const requestFingerprint = createHash('sha256')
    .update(JSON.stringify(input))
    .digest('hex')
  const previous = data.confirmations?.find(
    (record) => record.confirmationId === input.followUp.confirmationId
  )
  if (previous) {
    if (
      previous.fingerprint !== requestFingerprint ||
      !document ||
      document.id !== previous.documentId ||
      document.revision !== previous.draftRevision ||
      confirmationDraftFingerprint(document.draft) !== previous.draftFingerprint
    )
      throw new StudentResumeConfirmationError('student_confirmation_conflict')
    return { result: { document, task, replayed: true } }
  }
  const currentDraft = document?.draft ?? StudentResumeDraftSchema.parse({})
  const currentRevision = document?.revision ?? 0
  if (
    data.status === 'running' ||
    task.taskId !== input.followUp.expectedTaskId ||
    task.revision !== input.followUp.expectedTaskRevision ||
    (document?.id ?? null) !== input.followUp.expectedDocumentId ||
    currentRevision !== input.expectedRevision ||
    data.draftRevision !== currentRevision ||
    data.draftFingerprint !== confirmationDraftFingerprint(currentDraft)
  )
    throw new StudentResumeConfirmationError('student_confirmation_conflict')
  const response = data.response
  if (
    !response ||
    response.requestId !== input.followUp.sourceRequestId ||
    response.draftRevision !== currentRevision ||
    !response.candidates.length
  )
    throw new StudentResumeConfirmationError(
      'student_confirmation_source_invalid'
    )
  const operation = (
    response as typeof response & { candidateOperation?: string }
  ).candidateOperation
  const hasClear = response.candidates.some((candidate) =>
    candidate.fields.some(
      (field) => 'operation' in field && field.operation === 'clear'
    )
  )
  if (
    hasClear &&
    (response.mode !== 'model' ||
      operation !== 'compose_resume' ||
      input.followUp.kind !== 'accept_professional')
  )
    throw new StudentResumeConfirmationError(
      'student_confirmation_source_invalid'
    )
  if (
    input.followUp.kind === 'compose' &&
    (response.mode !== 'model' || operation !== 'collect_facts')
  )
    throw new StudentResumeConfirmationError(
      'student_confirmation_source_invalid'
    )
  if (
    input.followUp.kind === 'accept_professional' &&
    (response.mode !== 'model' || operation !== 'compose_resume')
  )
    throw new StudentResumeConfirmationError(
      'student_confirmation_source_invalid'
    )
  const applied = applyPersistedCandidates(currentDraft, data)
  const nextFingerprint = confirmationDraftFingerprint(input.draft)
  if (confirmationDraftFingerprint(applied) !== nextFingerprint)
    throw new StudentResumeConfirmationError(
      'student_confirmation_target_invalid'
    )
  if ((data.confirmations?.length ?? 0) >= 64 || data.history.length + 1 > 64)
    throw new StudentResumeConfirmationError('student_confirmation_limit')
  const now = (options.now ?? new Date()).toISOString()
  const nextDocument: StudentResumeDocument = {
    id: document?.id ?? randomUUID(),
    revision: currentRevision + 1,
    createdAt: document?.createdAt ?? now,
    updatedAt: now,
    draft: input.draft,
    metadata: {
      stage:
        input.followUp.kind === 'accept_professional'
          ? 'professional'
          : 'facts_confirmed',
    },
  }
  let continuation = data.continuation
  if (input.followUp.kind === 'compose') {
    const reason = !options.modelAvailable
      ? 'model_unavailable'
      : !hasWritingMaterial(input.draft)
        ? 'insufficient_material'
        : data.history.length + 3 > 64
          ? 'task_history_limit'
          : undefined
    continuation = {
      id: randomUUID(),
      requestId: randomUUID(),
      confirmationId: input.followUp.confirmationId,
      sourceRequestId: input.followUp.sourceRequestId,
      documentId: nextDocument.id,
      draftRevision: nextDocument.revision,
      draftFingerprint: nextFingerprint,
      status: reason ? 'blocked' : 'ready',
      ...(reason ? { reason } : {}),
    }
  } else if (input.followUp.kind === 'accept_professional' && continuation) {
    continuation =
      continuation.requestId === response.requestId &&
      continuation.documentId === (document?.id ?? null) &&
      continuation.draftRevision === currentRevision &&
      continuation.draftFingerprint ===
        confirmationDraftFingerprint(currentDraft)
        ? { ...continuation, status: 'completed', reason: undefined }
        : {
            ...continuation,
            status: 'stale',
            reason: 'superseded_by_professional_save',
          }
  } else if (continuation && continuation.status !== 'completed') {
    continuation = { ...continuation, status: 'stale', reason: 'facts_changed' }
  }
  const record: StudentResumeConfirmationRecord = {
    confirmationId: input.followUp.confirmationId,
    fingerprint: requestFingerprint,
    sourceRequestId: input.followUp.sourceRequestId,
    documentId: nextDocument.id,
    draftRevision: nextDocument.revision,
    draftFingerprint: nextFingerprint,
    kind: input.followUp.kind,
    ...(continuation ? { continuationId: continuation.id } : {}),
    createdAt: now,
  }
  const nextData: StudentResumeTaskPayload = {
    ...data,
    draftRevision: nextDocument.revision,
    draftFingerprint: nextFingerprint,
    status:
      input.followUp.kind === 'accept_professional' ? 'completed' : 'idle',
    response: null,
    operationExpiresAt: undefined,
    continuation,
    confirmations: [...(data.confirmations ?? []), record],
    history: [
      ...data.history,
      {
        id: `confirmed:${record.confirmationId}`,
        role: 'assistant',
        content:
          input.followUp.kind === 'accept_professional'
            ? '已确认专业初稿并保存。'
            : '已确认经历事实并保存。',
      },
    ],
  }
  const nextTask: StudentResumeTaskDocument = {
    ...task,
    revision: task.revision + 1,
    updatedAt: now,
    data: nextData,
  }
  return {
    document: nextDocument,
    task: nextTask,
    result: { document: nextDocument, task: nextTask, replayed: false },
  }
}
