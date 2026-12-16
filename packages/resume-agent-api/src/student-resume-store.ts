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

import { randomUUID } from 'node:crypto'
import { chmod, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import {
  type StudentResumeDraft,
  StudentResumeDraftSchema,
} from '@yamlresume/resume-agent'

import type { AuthService } from './auth'
import {
  parseStudentResumeDocumentMetadata,
  type StudentResumeDocumentMetadata,
  StudentResumeDocumentMetadataSchema,
} from './student-resume-confirmation'

const LOCAL_STORE_VERSION = 1
const BUSY_TIMEOUT_MS = 5_000

export interface StudentResumeDocument {
  readonly id: string
  readonly revision: number
  readonly createdAt: string
  readonly updatedAt: string
  readonly draft: StudentResumeDraft
  readonly metadata?: StudentResumeDocumentMetadata
}

export type StudentResumeDocumentWriteResult =
  | { readonly kind: 'saved'; readonly document: StudentResumeDocument }
  | { readonly kind: 'conflict'; readonly revision: number }

export interface StudentResumeDocumentStore {
  get(ownerId: string): Promise<StudentResumeDocument | null>
  put(
    ownerId: string,
    draft: StudentResumeDraft,
    expectedRevision: number
  ): Promise<StudentResumeDocumentWriteResult>
  delete(ownerId: string): Promise<void>
  close?(): void
}

function validOwnerId(ownerId: string): boolean {
  return (
    ownerId.length > 0 &&
    ownerId.length <= 128 &&
    ownerId.trim() === ownerId &&
    !ownerId.includes('\0')
  )
}

function parseDraft(payload: string): StudentResumeDraft {
  let value: unknown
  try {
    value = JSON.parse(payload)
  } catch {
    throw new Error('Student resume storage contains invalid data')
  }
  const result = StudentResumeDraftSchema.safeParse(value)
  if (!result.success) {
    throw new Error('Student resume storage contains invalid data')
  }
  return result.data
}

function documentFromStored(
  stored: Awaited<ReturnType<AuthService['readStudentResumeDraft']>>
): StudentResumeDocument | null {
  if (!stored) return null
  return {
    id: stored.id,
    revision: stored.revision,
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
    draft: parseDraft(stored.payload),
    ...(stored.metadata
      ? { metadata: StudentResumeDocumentMetadataSchema.parse(stored.metadata) }
      : {}),
  }
}

/** The authenticated mode delegates owner isolation and encryption to AuthService. */
export class AuthStudentResumeDocumentStore
  implements StudentResumeDocumentStore
{
  constructor(private readonly auth: AuthService) {}

  async get(ownerId: string): Promise<StudentResumeDocument | null> {
    return documentFromStored(await this.auth.readStudentResumeDraft(ownerId))
  }

  async put(
    ownerId: string,
    draft: StudentResumeDraft,
    expectedRevision: number
  ): Promise<StudentResumeDocumentWriteResult> {
    const serialized = JSON.stringify(StudentResumeDraftSchema.parse(draft))
    const result = await this.auth.putStudentResumeDraft(
      ownerId,
      serialized,
      expectedRevision
    )
    return result.kind === 'conflict'
      ? result
      : {
          kind: 'saved',
          document: documentFromStored(
            result.document
          ) as StudentResumeDocument,
        }
  }

  async delete(ownerId: string): Promise<void> {
    await this.auth.deleteStudentResumeDraft(ownerId)
  }
}

/** Local user data lives in its own table and backup boundary remains intact. */
export class SqliteStudentResumeDocumentStore
  implements StudentResumeDocumentStore
{
  private closed = false

  private constructor(private readonly database: DatabaseSync) {}

  static async open(path: string): Promise<SqliteStudentResumeDocumentStore> {
    if (!path.trim()) throw new Error('Student resume database path is invalid')
    const databasePath = path
    let database: DatabaseSync | undefined
    try {
      await mkdir(dirname(databasePath), { recursive: true, mode: 0o700 })
      database = new DatabaseSync(databasePath, {
        allowExtension: false,
        enableDoubleQuotedStringLiterals: false,
      })
      database.exec(`
        PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS student_resume_store_schema (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          version INTEGER NOT NULL CHECK (version >= 1)
        ) STRICT;
        INSERT INTO student_resume_store_schema (singleton, version)
        VALUES (1, ${LOCAL_STORE_VERSION})
        ON CONFLICT(singleton) DO NOTHING;
        CREATE TABLE IF NOT EXISTS student_resume_documents (
          owner_id TEXT PRIMARY KEY,
          document_id TEXT NOT NULL UNIQUE,
          revision INTEGER NOT NULL CHECK (revision >= 1),
          draft_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        ) STRICT;
      `)
      const schema = database
        .prepare(
          'SELECT version FROM student_resume_store_schema WHERE singleton = 1'
        )
        .get() as { version?: number | bigint } | undefined
      if (Number(schema?.version) !== LOCAL_STORE_VERSION) {
        throw new Error('Student resume database schema is unsupported')
      }
      database.exec('BEGIN IMMEDIATE')
      try {
        const columns = database
          .prepare('PRAGMA table_info(student_resume_documents)')
          .all() as Array<{ name: string }>
        if (!columns.some((column) => column.name === 'metadata_json')) {
          database.exec(
            'ALTER TABLE student_resume_documents ADD COLUMN metadata_json TEXT'
          )
        }
        database.exec('COMMIT')
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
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
      return new SqliteStudentResumeDocumentStore(database)
    } catch (error) {
      try {
        database?.close()
      } catch {
        // Preserve the stable open error.
      }
      throw error
    }
  }

  async get(ownerId: string): Promise<StudentResumeDocument | null> {
    this.ensureOpen()
    if (!validOwnerId(ownerId))
      throw new Error('Student resume owner is invalid')
    try {
      const row = this.database
        .prepare(
          `SELECT document_id, revision, draft_json, metadata_json, created_at, updated_at
           FROM student_resume_documents WHERE owner_id = ?`
        )
        .get(ownerId) as
        | {
            document_id: string
            revision: number | bigint
            draft_json: string
            metadata_json: string | null
            created_at: number | bigint
            updated_at: number | bigint
          }
        | undefined
      return row ? this.toDocument(row) : null
    } catch {
      throw new Error('Student resume could not be loaded')
    }
  }

  async put(
    ownerId: string,
    draft: StudentResumeDraft,
    expectedRevision: number
  ): Promise<StudentResumeDocumentWriteResult> {
    this.ensureOpen()
    if (
      !validOwnerId(ownerId) ||
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 0 ||
      expectedRevision >= Number.MAX_SAFE_INTEGER
    ) {
      throw new Error('Student resume update is invalid')
    }
    const draftJson = JSON.stringify(StudentResumeDraftSchema.parse(draft))
    let transactionOpen = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transactionOpen = true
      const existing = this.database
        .prepare(
          `SELECT document_id, revision, metadata_json, created_at, updated_at
           FROM student_resume_documents WHERE owner_id = ?`
        )
        .get(ownerId) as
        | {
            document_id: string
            revision: number | bigint
            metadata_json: string | null
            created_at: number | bigint
            updated_at: number | bigint
          }
        | undefined
      const currentRevision = Number(existing?.revision ?? 0)
      if (!Number.isSafeInteger(currentRevision) || currentRevision < 0) {
        throw new Error('Student resume revision is invalid')
      }
      if (currentRevision !== expectedRevision) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'conflict', revision: currentRevision }
      }

      const documentId = existing?.document_id ?? randomUUID()
      const metadata = existing
        ? parseStudentResumeDocumentMetadata(existing.metadata_json)
        : { stage: 'draft' as const }
      const metadataJson = metadata ? JSON.stringify(metadata) : null
      const revision = currentRevision + 1
      const now = Date.now()
      const createdAt = existing ? Number(existing.created_at) : now
      if (!Number.isSafeInteger(now) || !Number.isSafeInteger(createdAt)) {
        throw new Error('Student resume timestamp is invalid')
      }
      if (existing) {
        const result = this.database
          .prepare(
            `UPDATE student_resume_documents
             SET revision = ?, draft_json = ?, metadata_json = ?, updated_at = ?
             WHERE owner_id = ? AND revision = ?`
          )
          .run(
            revision,
            draftJson,
            metadataJson,
            now,
            ownerId,
            expectedRevision
          )
        if (result.changes !== 1) {
          throw new Error('Student resume revision changed during update')
        }
      } else {
        this.database
          .prepare(
            `INSERT INTO student_resume_documents (
               owner_id, document_id, revision, draft_json, metadata_json, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(ownerId, documentId, revision, draftJson, metadataJson, now, now)
      }
      this.database.exec('COMMIT')
      transactionOpen = false
      return {
        kind: 'saved',
        document: {
          id: documentId,
          revision,
          createdAt: new Date(createdAt).toISOString(),
          updatedAt: new Date(now).toISOString(),
          draft: parseDraft(draftJson),
          ...(metadata ? { metadata } : {}),
        },
      }
    } catch (error) {
      if (transactionOpen) {
        try {
          this.database.exec('ROLLBACK')
        } catch {
          // Preserve the original storage error.
        }
      }
      throw error
    }
  }

  async delete(ownerId: string): Promise<void> {
    this.ensureOpen()
    if (!validOwnerId(ownerId)) {
      throw new Error('Student resume owner is invalid')
    }
    try {
      this.database
        .prepare('DELETE FROM student_resume_documents WHERE owner_id = ?')
        .run(ownerId)
    } catch {
      throw new Error('Student resume could not be deleted')
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.database.close()
  }

  private ensureOpen(): void {
    if (this.closed) throw new Error('Student resume storage is closed')
  }

  private toDocument(row: {
    document_id: string
    revision: number | bigint
    draft_json: string
    metadata_json: string | null
    created_at: number | bigint
    updated_at: number | bigint
  }): StudentResumeDocument {
    const revision = Number(row.revision)
    const createdAt = Number(row.created_at)
    const updatedAt = Number(row.updated_at)
    if (
      !row.document_id.trim() ||
      !Number.isSafeInteger(revision) ||
      revision < 1 ||
      !Number.isSafeInteger(createdAt) ||
      !Number.isSafeInteger(updatedAt)
    ) {
      throw new Error('Student resume storage contains invalid data')
    }
    try {
      const metadata = parseStudentResumeDocumentMetadata(row.metadata_json)
      return {
        id: row.document_id,
        revision,
        createdAt: new Date(createdAt).toISOString(),
        updatedAt: new Date(updatedAt).toISOString(),
        draft: parseDraft(row.draft_json),
        ...(metadata ? { metadata } : {}),
      }
    } catch {
      throw new Error('Student resume storage contains invalid data')
    }
  }
}

export class InMemoryStudentResumeDocumentStore
  implements StudentResumeDocumentStore
{
  private readonly documents = new Map<string, StudentResumeDocument>()

  async get(ownerId: string): Promise<StudentResumeDocument | null> {
    if (!validOwnerId(ownerId))
      throw new Error('Student resume owner is invalid')
    return structuredClone(this.documents.get(ownerId) ?? null)
  }

  async put(
    ownerId: string,
    draft: StudentResumeDraft,
    expectedRevision: number
  ): Promise<StudentResumeDocumentWriteResult> {
    if (
      !validOwnerId(ownerId) ||
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 0 ||
      expectedRevision >= Number.MAX_SAFE_INTEGER
    )
      throw new Error('Student resume owner is invalid')
    const current = this.documents.get(ownerId)
    const currentRevision = current?.revision ?? 0
    if (currentRevision !== expectedRevision) {
      return { kind: 'conflict', revision: currentRevision }
    }
    const now = new Date().toISOString()
    const document: StudentResumeDocument = {
      id: current?.id ?? randomUUID(),
      revision: currentRevision + 1,
      createdAt: current?.createdAt ?? now,
      updatedAt: now,
      draft: StudentResumeDraftSchema.parse(draft),
      ...(current?.metadata
        ? { metadata: current.metadata }
        : current
          ? {}
          : { metadata: { stage: 'draft' as const } }),
    }
    this.documents.set(ownerId, structuredClone(document))
    return { kind: 'saved', document: structuredClone(document) }
  }

  async delete(ownerId: string): Promise<void> {
    if (!validOwnerId(ownerId)) {
      throw new Error('Student resume owner is invalid')
    }
    this.documents.delete(ownerId)
  }
}
