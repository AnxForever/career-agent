/**
 * MIT License
 *
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { randomUUID } from 'node:crypto'
import { chmod } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { StudentResumeDraftSchema } from '@yamlresume/resume-agent'
import {
  parseStudentResumeDocumentMetadata,
  StudentResumeDocumentMetadataSchema,
} from './student-resume-confirmation'
import {
  SqliteStudentResumeDocumentStore,
  type StudentResumeDocument,
  type StudentResumeDocumentStore,
} from './student-resume-store'
import {
  SqliteStudentResumeTaskStore,
  STUDENT_RESUME_TASK_MAX_BYTES,
  type StudentResumeTaskDocument,
  StudentResumeTaskPayloadSchema,
  type StudentResumeTaskStore,
  serializeStudentResumeTask,
} from './student-resume-task-store'

export interface StudentResumeConfirmationSnapshot {
  readonly document: StudentResumeDocument | null
  readonly task: StudentResumeTaskDocument | null
}

/** A synchronous plan, applied to both records under one storage transaction. */
export interface StudentResumeConfirmationMutation<T> {
  readonly result: T
  readonly document?: StudentResumeDocument
  readonly task?: StudentResumeTaskDocument
}

export interface StudentResumeConfirmationStore {
  transact<T>(
    ownerId: string,
    mutate: (
      snapshot: StudentResumeConfirmationSnapshot
    ) => StudentResumeConfirmationMutation<T>
  ): Promise<T>
  close?(): void
}

export class StudentResumeConfirmationStorageError extends Error {
  readonly code = 'student_confirmation_unavailable'
  constructor() {
    super('Student resume confirmation could not be committed')
    this.name = 'StudentResumeConfirmationStorageError'
  }
}

function validOwner(ownerId: string): boolean {
  return (
    ownerId.length > 0 &&
    ownerId.length <= 128 &&
    ownerId.trim() === ownerId &&
    !ownerId.includes('\0')
  )
}
function validRevision(revision: number, minimum = 0): boolean {
  return (
    Number.isSafeInteger(revision) &&
    revision >= minimum &&
    revision < Number.MAX_SAFE_INTEGER
  )
}
function validIdentity(value: string): boolean {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 128 &&
    value.trim() === value &&
    !value.includes('\0')
  )
}
function timestamp(value: string): number {
  const parsed = Date.parse(value)
  if (!Number.isSafeInteger(parsed) || parsed < 0)
    throw new StudentResumeConfirmationStorageError()
  return parsed
}
function parseTask(value: string) {
  if (Buffer.byteLength(value, 'utf8') > STUDENT_RESUME_TASK_MAX_BYTES)
    throw new StudentResumeConfirmationStorageError()
  const raw: unknown = JSON.parse(value)
  return raw === null ? null : StudentResumeTaskPayloadSchema.parse(raw)
}

interface DocumentRow {
  document_id: string
  revision: number | bigint
  draft_json: string
  metadata_json: string | null
  created_at: number | bigint
  updated_at: number | bigint
}
interface TaskRow {
  task_id: string
  revision: number | bigint
  task_json: string
  created_at: number | bigint
  updated_at: number | bigint
}
function readDocument(
  row: DocumentRow | undefined
): StudentResumeDocument | null {
  if (!row) return null
  const revision = Number(row.revision)
  const createdAt = Number(row.created_at)
  const updatedAt = Number(row.updated_at)
  if (
    !validIdentity(row.document_id) ||
    !validRevision(revision, 1) ||
    !Number.isSafeInteger(createdAt) ||
    !Number.isSafeInteger(updatedAt)
  )
    throw new StudentResumeConfirmationStorageError()
  const metadata = parseStudentResumeDocumentMetadata(row.metadata_json)
  return {
    id: row.document_id,
    revision,
    draft: StudentResumeDraftSchema.parse(JSON.parse(row.draft_json)),
    createdAt: new Date(createdAt).toISOString(),
    updatedAt: new Date(updatedAt).toISOString(),
    ...(metadata ? { metadata } : {}),
  }
}
function readTask(row: TaskRow | undefined): StudentResumeTaskDocument | null {
  if (!row) return null
  const revision = Number(row.revision)
  const createdAt = Number(row.created_at)
  const updatedAt = Number(row.updated_at)
  if (
    !validIdentity(row.task_id) ||
    !validRevision(revision, 1) ||
    !Number.isSafeInteger(createdAt) ||
    !Number.isSafeInteger(updatedAt)
  )
    throw new StudentResumeConfirmationStorageError()
  return {
    taskId: row.task_id,
    revision,
    data: parseTask(row.task_json),
    createdAt: new Date(createdAt).toISOString(),
    updatedAt: new Date(updatedAt).toISOString(),
  }
}

/** Validate both planned writes before touching either record. */
export function validateStudentResumeConfirmationMutation<T>(
  snapshot: StudentResumeConfirmationSnapshot,
  mutation: StudentResumeConfirmationMutation<T>
): StudentResumeConfirmationMutation<T> {
  if (
    !mutation ||
    typeof mutation !== 'object' ||
    !Object.hasOwn(mutation, 'result') ||
    'then' in mutation
  )
    throw new StudentResumeConfirmationStorageError()
  let document: StudentResumeDocument | undefined
  let task: StudentResumeTaskDocument | undefined
  if (mutation.document !== undefined) {
    const next = mutation.document
    if (
      !validIdentity(next.id) ||
      !validRevision(next.revision, 1) ||
      next.revision !== (snapshot.document?.revision ?? 0) + 1 ||
      (snapshot.document &&
        (next.id !== snapshot.document.id ||
          next.createdAt !== snapshot.document.createdAt))
    )
      throw new StudentResumeConfirmationStorageError()
    timestamp(next.createdAt)
    timestamp(next.updatedAt)
    const metadata =
      next.metadata === undefined
        ? undefined
        : StudentResumeDocumentMetadataSchema.parse(next.metadata)
    document = {
      id: next.id,
      revision: next.revision,
      createdAt: next.createdAt,
      updatedAt: next.updatedAt,
      draft: StudentResumeDraftSchema.parse(next.draft),
      ...(metadata ? { metadata } : {}),
    }
  }
  if (mutation.task !== undefined) {
    const next = mutation.task
    if (
      !validIdentity(next.taskId) ||
      !validRevision(next.revision, 1) ||
      next.revision !== (snapshot.task?.revision ?? 0) + 1 ||
      (snapshot.task &&
        (next.taskId !== snapshot.task.taskId ||
          next.createdAt !== snapshot.task.createdAt))
    )
      throw new StudentResumeConfirmationStorageError()
    timestamp(next.createdAt)
    timestamp(next.updatedAt)
    task = {
      taskId: next.taskId,
      revision: next.revision,
      createdAt: next.createdAt,
      updatedAt: next.updatedAt,
      data:
        next.data === null
          ? null
          : parseTask(serializeStudentResumeTask(next.data)),
    }
  }
  return {
    result: mutation.result,
    ...(document ? { document } : {}),
    ...(task ? { task } : {}),
  }
}

/** A single SQLite connection owns both reads and both writes. */
export class SqliteStudentResumeConfirmationStore
  implements StudentResumeConfirmationStore
{
  private closed = false
  private constructor(private readonly database: DatabaseSync) {}

  static async open(
    path: string
  ): Promise<SqliteStudentResumeConfirmationStore> {
    let database: DatabaseSync | undefined
    try {
      if (!path.trim() || path === ':memory:')
        throw new StudentResumeConfirmationStorageError()
      // Reuse existing additive table/schema migrations; close these bootstrap
      // connections before opening the one used for the joint transaction.
      const documents = await SqliteStudentResumeDocumentStore.open(path)
      documents.close()
      const tasks = await SqliteStudentResumeTaskStore.open(path)
      tasks.close()
      database = new DatabaseSync(path, {
        allowExtension: false,
        enableDoubleQuotedStringLiterals: false,
      })
      database.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;')
      for (const file of [path, `${path}-wal`, `${path}-shm`]) {
        try {
          await chmod(file, 0o600)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
      }
      return new SqliteStudentResumeConfirmationStore(database)
    } catch {
      try {
        database?.close()
      } catch {}
      throw new StudentResumeConfirmationStorageError()
    }
  }

  async transact<T>(
    ownerId: string,
    mutate: (
      snapshot: StudentResumeConfirmationSnapshot
    ) => StudentResumeConfirmationMutation<T>
  ): Promise<T> {
    if (this.closed || !validOwner(ownerId))
      throw new StudentResumeConfirmationStorageError()
    let transaction = false
    let callbackRunning = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transaction = true
      const documentRow = this.database
        .prepare(
          'SELECT document_id, revision, draft_json, metadata_json, created_at, updated_at FROM student_resume_documents WHERE owner_id = ?'
        )
        .get(ownerId) as unknown as DocumentRow | undefined
      const taskRow = this.database
        .prepare(
          'SELECT task_id, revision, task_json, created_at, updated_at FROM student_resume_tasks WHERE owner_id = ?'
        )
        .get(ownerId) as unknown as TaskRow | undefined
      const snapshot = {
        document: readDocument(documentRow),
        task: readTask(taskRow),
      }
      callbackRunning = true
      const raw = mutate(structuredClone(snapshot))
      callbackRunning = false
      const mutation = validateStudentResumeConfirmationMutation(snapshot, raw)
      if (mutation.document) {
        const next = mutation.document
        this.database
          .prepare(`INSERT INTO student_resume_documents(owner_id, document_id, revision, draft_json, metadata_json, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(owner_id) DO UPDATE SET revision=excluded.revision, draft_json=excluded.draft_json, metadata_json=excluded.metadata_json, updated_at=excluded.updated_at`)
          .run(
            ownerId,
            next.id,
            next.revision,
            JSON.stringify(next.draft),
            next.metadata ? JSON.stringify(next.metadata) : null,
            timestamp(next.createdAt),
            timestamp(next.updatedAt)
          )
      }
      if (mutation.task) {
        const next = mutation.task
        this.database
          .prepare(`INSERT INTO student_resume_tasks(owner_id, task_id, revision, task_json, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(owner_id) DO UPDATE SET revision=excluded.revision, task_json=excluded.task_json, updated_at=excluded.updated_at`)
          .run(
            ownerId,
            next.taskId,
            next.revision,
            next.data === null ? 'null' : serializeStudentResumeTask(next.data),
            timestamp(next.createdAt),
            timestamp(next.updatedAt)
          )
      }
      this.database.exec('COMMIT')
      transaction = false
      return mutation.result
    } catch (error) {
      if (transaction) {
        try {
          this.database.exec('ROLLBACK')
        } catch {}
      }
      // Preserve planner domain errors so HTTP can report a real CAS/source
      // conflict instead of mislabelling it as a generic storage outage.
      if (callbackRunning) throw error
      throw new StudentResumeConfirmationStorageError()
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.database.close()
  }
}

/** Explicit test/local in-memory capability; never composes unknown stores. */
export function createInMemoryStudentResumeConfirmationStores(): {
  documentStore: StudentResumeDocumentStore
  taskStore: StudentResumeTaskStore
  confirmationStore: StudentResumeConfirmationStore
} {
  const documents = new Map<string, StudentResumeDocument>()
  const tasks = new Map<string, StudentResumeTaskDocument>()
  let transaction = false
  const guard = (owner: string) => {
    if (!validOwner(owner) || transaction)
      throw new StudentResumeConfirmationStorageError()
  }
  const documentStore: StudentResumeDocumentStore = {
    async get(owner) {
      if (!validOwner(owner)) throw new StudentResumeConfirmationStorageError()
      return structuredClone(documents.get(owner) ?? null)
    },
    async put(owner, draft, expectedRevision) {
      guard(owner)
      if (!validRevision(expectedRevision))
        throw new StudentResumeConfirmationStorageError()
      const current = documents.get(owner)
      if ((current?.revision ?? 0) !== expectedRevision)
        return { kind: 'conflict', revision: current?.revision ?? 0 }
      const now = new Date().toISOString()
      const document: StudentResumeDocument = {
        id: current?.id ?? randomUUID(),
        revision: expectedRevision + 1,
        createdAt: current?.createdAt ?? now,
        updatedAt: now,
        draft: StudentResumeDraftSchema.parse(draft),
        ...(current?.metadata
          ? { metadata: current.metadata }
          : current
            ? {}
            : { metadata: { stage: 'draft' } }),
      }
      documents.set(owner, structuredClone(document))
      return { kind: 'saved', document: structuredClone(document) }
    },
    async delete(owner) {
      guard(owner)
      documents.delete(owner)
    },
  }
  const taskStore: StudentResumeTaskStore = {
    async get(owner) {
      if (!validOwner(owner)) throw new StudentResumeConfirmationStorageError()
      return structuredClone(tasks.get(owner) ?? null)
    },
    async put(owner, data, expectedRevision) {
      guard(owner)
      if (!validRevision(expectedRevision))
        throw new StudentResumeConfirmationStorageError()
      const parsed = parseTask(serializeStudentResumeTask(data))
      const current = tasks.get(owner)
      if ((current?.revision ?? 0) !== expectedRevision)
        return { kind: 'conflict', revision: current?.revision ?? 0 }
      const now = new Date().toISOString()
      const document: StudentResumeTaskDocument = {
        taskId: current?.taskId ?? randomUUID(),
        revision: expectedRevision + 1,
        createdAt: current?.createdAt ?? now,
        updatedAt: now,
        data: parsed,
      }
      tasks.set(owner, structuredClone(document))
      return { kind: 'saved', document: structuredClone(document) }
    },
    async clear(owner) {
      guard(owner)
      const current = tasks.get(owner)
      const revision = current?.revision ?? 0
      if (!validRevision(revision))
        throw new StudentResumeConfirmationStorageError()
      const now = new Date().toISOString()
      tasks.set(owner, {
        taskId: current?.taskId ?? randomUUID(),
        revision: revision + 1,
        createdAt: current?.createdAt ?? now,
        updatedAt: now,
        data: null,
      })
    },
  }
  const confirmationStore: StudentResumeConfirmationStore = {
    async transact<T>(
      owner: string,
      mutate: (
        snapshot: StudentResumeConfirmationSnapshot
      ) => StudentResumeConfirmationMutation<T>
    ): Promise<T> {
      guard(owner)
      transaction = true
      try {
        const snapshot = {
          document: structuredClone(documents.get(owner) ?? null),
          task: structuredClone(tasks.get(owner) ?? null),
        }
        const mutation = validateStudentResumeConfirmationMutation(
          snapshot,
          mutate(structuredClone(snapshot))
        )
        if (mutation.document)
          documents.set(owner, structuredClone(mutation.document))
        if (mutation.task) tasks.set(owner, structuredClone(mutation.task))
        return mutation.result
      } finally {
        transaction = false
      }
    },
  }
  return { documentStore, taskStore, confirmationStore }
}
