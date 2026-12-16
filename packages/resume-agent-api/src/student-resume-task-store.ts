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
import { chmod, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  type StudentResumeDraft,
  StudentResumeInterviewResponseSchema,
} from '@yamlresume/resume-agent'
import { z } from 'zod'
import type { AuthService, StoredStudentResumeTask } from './auth'
import {
  StudentResumeConfirmationRecordSchema,
  StudentResumeContinuationSchema,
} from './student-resume-confirmation'

export const STUDENT_RESUME_TASK_MAX_BYTES = 1024 * 1024
export const STUDENT_RESUME_TASK_MAX_HISTORY = 64
const BUSY_TIMEOUT_MS = 5_000

const TaskStatusSchema = z.enum([
  'idle',
  'running',
  'needs_input',
  'needs_review',
  'completed',
  'interrupted',
  'stale',
])
const TaskMessageSchema = z.strictObject({
  id: z.string().min(1).max(128),
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(4_000),
})
const TaskMaterialSchema = z.strictObject({
  id: z.string().regex(/^material:[A-Za-z0-9:_-]{1,100}$/u),
  filename: z.string().min(1).max(255),
  mediaType: z.string().min(1).max(128),
  text: z.string().max(50_000).optional(),
  requiresReupload: z.boolean(),
})

export const StudentResumeTaskPayloadSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    draftRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    draftFingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
    goal: z.string().min(1).max(4_000),
    history: z.array(TaskMessageSchema).max(STUDENT_RESUME_TASK_MAX_HISTORY),
    materials: z.array(TaskMaterialSchema).max(12),
    response: StudentResumeInterviewResponseSchema.passthrough().nullable(),
    status: TaskStatusSchema,
    lastRequest: z
      .strictObject({
        requestId: z.string().regex(/^[A-Za-z0-9:_-]{8,64}$/u),
        fingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
      })
      .nullable(),
    operationExpiresAt: z.string().datetime().optional(),
    continuation: StudentResumeContinuationSchema.optional(),
    confirmations: z
      .array(StudentResumeConfirmationRecordSchema)
      .max(64)
      .optional(),
  })
  .superRefine((payload, context) => {
    if (
      new Set(payload.history.map((message) => message.id)).size !==
      payload.history.length
    ) {
      context.addIssue({
        code: 'custom',
        message: 'History identities must be unique',
      })
    }
    if (
      new Set(payload.materials.map((material) => material.id)).size !==
      payload.materials.length
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Material references must be unique',
      })
    }
    if (
      payload.materials.reduce(
        (total, material) => total + (material.text?.length ?? 0),
        0
      ) > 50_000
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Material text exceeds the task limit',
      })
    }
    for (const material of payload.materials) {
      if (!material.text?.trim() && !material.requiresReupload) {
        context.addIssue({
          code: 'custom',
          message: 'Material requires text or a reupload marker',
        })
      }
    }
  })

export type StudentResumeTaskPayload = z.infer<
  typeof StudentResumeTaskPayloadSchema
>
export type StudentResumeTaskMessage = z.infer<typeof TaskMessageSchema>
export type StudentResumeTaskMaterial = z.infer<typeof TaskMaterialSchema>

export interface StudentResumeTaskDocument {
  readonly taskId: string
  readonly revision: number
  readonly createdAt: string
  readonly updatedAt: string
  readonly data: StudentResumeTaskPayload | null
}

export type StudentResumeTaskWriteResult =
  | { readonly kind: 'saved'; readonly document: StudentResumeTaskDocument }
  | { readonly kind: 'conflict'; readonly revision: number }

export interface StudentResumeTaskStore {
  get(ownerId: string): Promise<StudentResumeTaskDocument | null>
  put(
    ownerId: string,
    data: StudentResumeTaskPayload,
    expectedRevision: number
  ): Promise<StudentResumeTaskWriteResult>
  clear(ownerId: string): Promise<void>
  close?(): void
}

export class StudentResumeTaskStoreError extends Error {
  constructor(
    readonly code: 'student_task_unavailable' | 'student_task_limit_exceeded'
  ) {
    super(
      code === 'student_task_limit_exceeded'
        ? '简历任务内容超过本轮保存范围，请先保留当前简历后分批整理。'
        : '简历任务状态暂时无法读取或保存。'
    )
    this.name = 'StudentResumeTaskStoreError'
  }
}

export function studentResumeFingerprint(draft: StudentResumeDraft): string {
  return createHash('sha256').update(JSON.stringify(draft)).digest('hex')
}

export function serializeStudentResumeTask(
  data: StudentResumeTaskPayload
): string {
  const parsed = StudentResumeTaskPayloadSchema.safeParse(data)
  if (!parsed.success)
    throw new StudentResumeTaskStoreError('student_task_limit_exceeded')
  const payload = JSON.stringify(parsed.data)
  if (Buffer.byteLength(payload, 'utf8') > STUDENT_RESUME_TASK_MAX_BYTES) {
    throw new StudentResumeTaskStoreError('student_task_limit_exceeded')
  }
  return payload
}

function parsePayload(payload: string): StudentResumeTaskPayload | null {
  try {
    if (Buffer.byteLength(payload, 'utf8') > STUDENT_RESUME_TASK_MAX_BYTES)
      throw new Error('limit')
    const raw: unknown = JSON.parse(payload)
    return raw === null ? null : StudentResumeTaskPayloadSchema.parse(raw)
  } catch {
    throw new StudentResumeTaskStoreError('student_task_unavailable')
  }
}

function ownerValid(ownerId: string): boolean {
  return (
    ownerId.length > 0 &&
    ownerId.length <= 128 &&
    ownerId.trim() === ownerId &&
    !ownerId.includes('\0')
  )
}

function revisionValid(revision: number): boolean {
  return (
    Number.isSafeInteger(revision) &&
    revision >= 0 &&
    revision < Number.MAX_SAFE_INTEGER
  )
}

function validateOwner(ownerId: string): void {
  if (!ownerValid(ownerId))
    throw new StudentResumeTaskStoreError('student_task_unavailable')
}

function fromAuth(
  document: StoredStudentResumeTask | null
): StudentResumeTaskDocument | null {
  if (!document) return null
  return {
    taskId: document.taskId,
    revision: document.revision,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
    data: parsePayload(document.payload),
  }
}

/** AuthService owns account isolation, encryption keys and AAD verification. */
export class AuthStudentResumeTaskStore implements StudentResumeTaskStore {
  constructor(private readonly auth: AuthService) {}
  async get(ownerId: string): Promise<StudentResumeTaskDocument | null> {
    validateOwner(ownerId)
    return fromAuth(await this.auth.readStudentResumeTask(ownerId))
  }
  async put(
    ownerId: string,
    data: StudentResumeTaskPayload,
    expectedRevision: number
  ): Promise<StudentResumeTaskWriteResult> {
    validateOwner(ownerId)
    if (!revisionValid(expectedRevision))
      throw new StudentResumeTaskStoreError('student_task_unavailable')
    const result = await this.auth.putStudentResumeTask(
      ownerId,
      serializeStudentResumeTask(data),
      expectedRevision
    )
    if (result.kind === 'conflict') return result
    const document = fromAuth(result.document)
    if (!document)
      throw new StudentResumeTaskStoreError('student_task_unavailable')
    return { kind: 'saved', document }
  }
  async clear(ownerId: string): Promise<void> {
    validateOwner(ownerId)
    await this.auth.clearStudentResumeTask(ownerId)
  }
}

export class InMemoryStudentResumeTaskStore implements StudentResumeTaskStore {
  private readonly records = new Map<string, StudentResumeTaskDocument>()
  async get(ownerId: string): Promise<StudentResumeTaskDocument | null> {
    validateOwner(ownerId)
    const document = this.records.get(ownerId)
    return document ? structuredClone(document) : null
  }
  async put(
    ownerId: string,
    data: StudentResumeTaskPayload,
    expectedRevision: number
  ): Promise<StudentResumeTaskWriteResult> {
    validateOwner(ownerId)
    if (!revisionValid(expectedRevision))
      throw new StudentResumeTaskStoreError('student_task_unavailable')
    const payload = serializeStudentResumeTask(data)
    const current = this.records.get(ownerId)
    if ((current?.revision ?? 0) !== expectedRevision)
      return { kind: 'conflict', revision: current?.revision ?? 0 }
    const now = new Date().toISOString()
    const document = {
      taskId: current?.taskId ?? randomUUID(),
      revision: expectedRevision + 1,
      createdAt: current?.createdAt ?? now,
      updatedAt: now,
      data: parsePayload(payload),
    }
    this.records.set(ownerId, document)
    return { kind: 'saved', document: structuredClone(document) }
  }
  async clear(ownerId: string): Promise<void> {
    validateOwner(ownerId)
    const current = this.records.get(ownerId)
    const revision = current?.revision ?? 0
    if (!revisionValid(revision))
      throw new StudentResumeTaskStoreError('student_task_unavailable')
    const now = new Date().toISOString()
    this.records.set(ownerId, {
      taskId: current?.taskId ?? randomUUID(),
      revision: revision + 1,
      createdAt: current?.createdAt ?? now,
      updatedAt: now,
      data: null,
    })
  }
}

interface LocalTaskRow {
  task_id: string
  revision: number | bigint
  task_json: string
  created_at: number | bigint
  updated_at: number | bigint
}

/** Local mode uses its own bounded table in the existing student database. */
export class SqliteStudentResumeTaskStore implements StudentResumeTaskStore {
  private closed = false
  private constructor(private readonly database: DatabaseSync) {}
  static async open(path: string): Promise<SqliteStudentResumeTaskStore> {
    let database: DatabaseSync | undefined
    try {
      if (!path.trim()) throw new Error('path')
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      database = new DatabaseSync(path, {
        allowExtension: false,
        enableDoubleQuotedStringLiterals: false,
      })
      database.exec(`
        PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS student_resume_tasks (
          owner_id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL UNIQUE,
          revision INTEGER NOT NULL CHECK (revision >= 1),
          task_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        ) STRICT;
      `)
      for (const file of [path, `${path}-wal`, `${path}-shm`]) {
        try {
          await chmod(file, 0o600)
        } catch (error) {
          if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error
        }
      }
      return new SqliteStudentResumeTaskStore(database)
    } catch {
      try {
        database?.close()
      } catch {}
      throw new StudentResumeTaskStoreError('student_task_unavailable')
    }
  }
  async get(ownerId: string): Promise<StudentResumeTaskDocument | null> {
    this.ensureOpen()
    validateOwner(ownerId)
    try {
      const row = this.database
        .prepare(
          'SELECT task_id, revision, task_json, created_at, updated_at FROM student_resume_tasks WHERE owner_id = ?'
        )
        .get(ownerId) as unknown as LocalTaskRow | undefined
      return row ? this.toDocument(row) : null
    } catch {
      throw new StudentResumeTaskStoreError('student_task_unavailable')
    }
  }
  async put(
    ownerId: string,
    data: StudentResumeTaskPayload,
    expectedRevision: number
  ): Promise<StudentResumeTaskWriteResult> {
    this.ensureOpen()
    validateOwner(ownerId)
    if (!revisionValid(expectedRevision))
      throw new StudentResumeTaskStoreError('student_task_unavailable')
    const payload = serializeStudentResumeTask(data)
    let transaction = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transaction = true
      const current = this.database
        .prepare(
          'SELECT task_id, revision, task_json, created_at, updated_at FROM student_resume_tasks WHERE owner_id = ?'
        )
        .get(ownerId) as unknown as LocalTaskRow | undefined
      const revision = Number(current?.revision ?? 0)
      if (revision !== expectedRevision) {
        this.database.exec('COMMIT')
        transaction = false
        return { kind: 'conflict', revision }
      }
      const now = Date.now()
      const taskId = current?.task_id ?? randomUUID()
      this.database
        .prepare(
          'INSERT INTO student_resume_tasks (owner_id, task_id, revision, task_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(owner_id) DO UPDATE SET revision = excluded.revision, task_json = excluded.task_json, updated_at = excluded.updated_at'
        )
        .run(
          ownerId,
          taskId,
          revision + 1,
          payload,
          current?.created_at ?? now,
          now
        )
      this.database.exec('COMMIT')
      transaction = false
      return {
        kind: 'saved',
        document: this.toDocument({
          task_id: taskId,
          revision: revision + 1,
          task_json: payload,
          created_at: current?.created_at ?? now,
          updated_at: now,
        }),
      }
    } catch {
      if (transaction) {
        try {
          this.database.exec('ROLLBACK')
        } catch {}
      }
      throw new StudentResumeTaskStoreError('student_task_unavailable')
    }
  }
  async clear(ownerId: string): Promise<void> {
    this.ensureOpen()
    validateOwner(ownerId)
    const now = Date.now()
    try {
      this.database
        .prepare(
          `INSERT INTO student_resume_tasks (owner_id, task_id, revision, task_json, created_at, updated_at) VALUES (?, ?, 1, 'null', ?, ?) ON CONFLICT(owner_id) DO UPDATE SET revision = revision + 1, task_json = 'null', updated_at = excluded.updated_at`
        )
        .run(ownerId, randomUUID(), now, now)
    } catch {
      throw new StudentResumeTaskStoreError('student_task_unavailable')
    }
  }
  close(): void {
    if (this.closed) return
    this.closed = true
    this.database.close()
  }
  private ensureOpen(): void {
    if (this.closed)
      throw new StudentResumeTaskStoreError('student_task_unavailable')
  }
  private toDocument(row: LocalTaskRow): StudentResumeTaskDocument {
    const revision = Number(row.revision)
    const created = Number(row.created_at)
    const updated = Number(row.updated_at)
    if (
      !Number.isSafeInteger(revision) ||
      revision < 1 ||
      !Number.isSafeInteger(created) ||
      !Number.isSafeInteger(updated)
    )
      throw new StudentResumeTaskStoreError('student_task_unavailable')
    return {
      taskId: row.task_id,
      revision,
      createdAt: new Date(created).toISOString(),
      updatedAt: new Date(updated).toISOString(),
      data: parsePayload(row.task_json),
    }
  }
}
