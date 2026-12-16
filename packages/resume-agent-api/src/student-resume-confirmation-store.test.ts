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
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createEmptyStudentResumeDraft } from '@yamlresume/resume-agent'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createInMemoryStudentResumeConfirmationStores,
  SqliteStudentResumeConfirmationStore,
  type StudentResumeConfirmationSnapshot,
} from './student-resume-confirmation-store'
import { SqliteStudentResumeDocumentStore } from './student-resume-store'
import {
  SqliteStudentResumeTaskStore,
  studentResumeFingerprint,
} from './student-resume-task-store'

const directories: string[] = []
const stores: { close(): void }[] = []
async function databasePath() {
  const directory = await mkdtemp(join(tmpdir(), 'resume-confirmation-'))
  directories.push(directory)
  return join(directory, 'test.sqlite')
}
async function open(path: string) {
  const store = await SqliteStudentResumeConfirmationStore.open(path)
  stores.push(store)
  return store
}
function plan(snapshot: StudentResumeConfirmationSnapshot, name = '合成姓名') {
  const now = new Date().toISOString()
  const draft = snapshot.document?.draft ?? createEmptyStudentResumeDraft()
  const changed = { ...draft, basics: { ...draft.basics, name } }
  const document = {
    id: snapshot.document?.id ?? randomUUID(),
    revision: (snapshot.document?.revision ?? 0) + 1,
    createdAt: snapshot.document?.createdAt ?? now,
    updatedAt: now,
    draft: changed,
    metadata: { stage: 'facts_confirmed' as const },
  }
  const fingerprint = studentResumeFingerprint(changed)
  const task = {
    taskId: snapshot.task?.taskId ?? randomUUID(),
    revision: (snapshot.task?.revision ?? 0) + 1,
    createdAt: snapshot.task?.createdAt ?? now,
    updatedAt: now,
    data: {
      schemaVersion: 1 as const,
      draftRevision: document.revision,
      draftFingerprint: fingerprint,
      goal: '生成一份专业简历',
      history: [],
      materials: [],
      response: null,
      status: 'idle' as const,
      lastRequest: null,
      continuation: {
        id: 'continuation-test',
        requestId: 'compose-test-0001',
        confirmationId: 'confirm-test-0001',
        sourceRequestId: 'source-test-0001',
        documentId: document.id,
        draftRevision: document.revision,
        draftFingerprint: fingerprint,
        status: 'ready' as const,
      },
    },
  }
  return { document, task, result: { document, task } }
}
afterEach(async () => {
  while (stores.length) stores.pop()?.close()
  while (directories.length) {
    const directory = directories.pop()
    if (directory) await rm(directory, { recursive: true, force: true })
  }
})

describe('atomic local resume confirmation storage', () => {
  it('commits facts and the ready continuation together and persists across reopen', async () => {
    const path = await databasePath()
    const first = await open(path)
    const committed = await first.transact('owner-a', (snapshot) =>
      plan(snapshot)
    )
    first.close()
    const reopened = await open(path)
    const found = await reopened.transact('owner-a', (snapshot) => ({
      result: snapshot,
    }))
    expect(found).toEqual(committed)
    const documentStore = await SqliteStudentResumeDocumentStore.open(path)
    stores.push(documentStore)
    expect(await documentStore.get('owner-a')).toMatchObject({
      revision: 1,
      metadata: { stage: 'facts_confirmed' },
      draft: { basics: { name: '合成姓名' } },
    })
    const taskStore = await SqliteStudentResumeTaskStore.open(path)
    stores.push(taskStore)
    expect(await taskStore.get('owner-a')).toMatchObject({
      data: { continuation: { status: 'ready' } },
    })
  })

  it('rolls the document write back if the second SQL write fails', async () => {
    const path = await databasePath()
    const store = await open(path)
    const before = await store.transact('owner-a', (snapshot) => plan(snapshot))
    const database = new DatabaseSync(path)
    database.exec(
      "CREATE TRIGGER injected_failure BEFORE UPDATE ON student_resume_tasks BEGIN SELECT RAISE(ABORT, 'injected task failure'); END"
    )
    database.close()
    await expect(
      store.transact('owner-a', (snapshot) => plan(snapshot, '不应写入'))
    ).rejects.toThrow()
    expect(
      await store.transact('owner-a', (snapshot) => ({ result: snapshot }))
    ).toEqual(before)
    store.close()
    const reopened = await open(path)
    expect(
      await reopened.transact('owner-a', (snapshot) => ({ result: snapshot }))
    ).toEqual(before)
  })

  it('keeps replay read-only and snapshots independent from caller mutation', async () => {
    const store = await open(await databasePath())
    const before = await store.transact('owner-a', (snapshot) => plan(snapshot))
    await store.transact('owner-a', (snapshot) => {
      if (!snapshot.document) throw new Error('Expected stored document')
      snapshot.document.draft.basics.name = '仅修改快照'
      return { result: 'already-applied' }
    })
    expect(
      await store.transact('owner-a', (snapshot) => ({ result: snapshot }))
    ).toEqual(before)
  })

  it('serializes competing confirmations and exposes the changed revision to the second planner', async () => {
    const path = await databasePath()
    const first = await open(path)
    const second = await open(path)
    await first.transact('owner-a', (snapshot) => plan(snapshot))
    const attempt = (store: SqliteStudentResumeConfirmationStore) =>
      store.transact('owner-a', (snapshot) =>
        snapshot.document?.revision === 1
          ? plan(snapshot, '唯一下一稿')
          : { result: 'conflict' as const }
      )
    const results = await Promise.all([attempt(first), attempt(second)])
    expect(results.filter((value) => value === 'conflict')).toHaveLength(1)
    expect(
      await first.transact('owner-a', (snapshot) => ({
        result: snapshot.document?.revision,
      }))
    ).toBe(2)
  })

  it('scopes both records by owner and rejects invalid owner keys', async () => {
    const store = await open(await databasePath())
    await store.transact('owner-a', (snapshot) => plan(snapshot, '甲'))
    expect(
      await store.transact('owner-b', (snapshot) => ({ result: snapshot }))
    ).toEqual({ document: null, task: null })
    await store.transact('owner-b', (snapshot) => plan(snapshot, '乙'))
    expect(
      await store.transact('owner-a', (snapshot) => ({
        result: snapshot.document?.draft.basics.name,
      }))
    ).toBe('甲')
    for (const owner of ['', ' owner-a', 'owner-a ', 'owner\0a'])
      await expect(
        store.transact(owner, (snapshot) => ({ result: snapshot }))
      ).rejects.toThrow()
  })

  it('honors a clear tombstone and lets the planner reject an old confirmation without restoring facts', async () => {
    const path = await databasePath()
    const store = await open(path)
    const before = await store.transact('owner-a', (snapshot) => plan(snapshot))
    const taskStore = await SqliteStudentResumeTaskStore.open(path)
    stores.push(taskStore)
    await taskStore.clear('owner-a')
    await expect(
      store.transact('owner-a', (snapshot) => {
        if (snapshot.task?.revision !== before.task.revision)
          throw new Error('stale confirmation')
        return plan(snapshot, '过时结果')
      })
    ).rejects.toThrow('stale confirmation')
    const found = await store.transact('owner-a', (snapshot) => ({
      result: snapshot,
    }))
    expect(found.task?.data).toBeNull()
    expect(found.document).toEqual(before.document)
  })

  it('preserves a facts stage through ordinary autosave and leaves legacy rows without metadata compatible', async () => {
    const path = await databasePath()
    const store = await open(path)
    await store.transact('owner-a', (snapshot) => plan(snapshot))
    const documents = await SqliteStudentResumeDocumentStore.open(path)
    stores.push(documents)
    const existing = await documents.get('owner-a')
    if (!existing) throw new Error('Expected stored document')
    await documents.put('owner-a', existing.draft, 1)
    expect(await documents.get('owner-a')).toMatchObject({
      revision: 2,
      metadata: { stage: 'facts_confirmed' },
    })
    const created = await documents.put(
      'new-manual',
      createEmptyStudentResumeDraft(),
      0
    )
    expect(created).toMatchObject({
      kind: 'saved',
      document: { metadata: { stage: 'draft' } },
    })
    const database = new DatabaseSync(path)
    database
      .prepare(
        'INSERT INTO student_resume_documents(owner_id, document_id, revision, draft_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(
        'legacy',
        randomUUID(),
        1,
        JSON.stringify(createEmptyStudentResumeDraft()),
        Date.now(),
        Date.now()
      )
    database.close()
    expect((await documents.get('legacy'))?.metadata).toBeUndefined()
    await documents.put('legacy', createEmptyStudentResumeDraft(), 1)
    expect((await documents.get('legacy'))?.metadata).toBeUndefined()
  })

  it('adds metadata to a pre-migration database without changing legacy facts or identity', async () => {
    const path = await databasePath()
    const database = new DatabaseSync(path)
    database.exec(`
      CREATE TABLE student_resume_store_schema (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        version INTEGER NOT NULL CHECK (version >= 1)
      ) STRICT;
      INSERT INTO student_resume_store_schema VALUES (1, 1);
      CREATE TABLE student_resume_documents (
        owner_id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL UNIQUE,
        revision INTEGER NOT NULL CHECK (revision >= 1),
        draft_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;
    `)
    const draft = createEmptyStudentResumeDraft()
    draft.basics.name = '迁移前事实'
    const id = randomUUID()
    const now = Date.now()
    database
      .prepare('INSERT INTO student_resume_documents VALUES (?, ?, ?, ?, ?, ?)')
      .run('legacy', id, 7, JSON.stringify(draft), now, now)
    database.close()

    const store = await open(path)
    const found = await store.transact('legacy', (snapshot) => ({
      result: snapshot.document,
    }))
    expect(found).toEqual({
      id,
      revision: 7,
      draft,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    })
    store.close()
    const reopened = await open(path)
    expect(
      await reopened.transact('legacy', (snapshot) => ({
        result: snapshot.document,
      }))
    ).toEqual(found)
  })

  it('shares the explicit in-memory stores and validates both plans before committing either', async () => {
    const { documentStore, taskStore, confirmationStore } =
      createInMemoryStudentResumeConfirmationStores()
    const before = await confirmationStore.transact('owner-a', (snapshot) =>
      plan(snapshot)
    )
    expect(await documentStore.get('owner-a')).toEqual(before.document)
    expect(await taskStore.get('owner-a')).toEqual(before.task)
    await expect(
      confirmationStore.transact('owner-a', (snapshot) => {
        const mutation = plan(snapshot, '不应写入')
        mutation.task.revision += 1
        return mutation
      })
    ).rejects.toThrow()
    expect(await documentStore.get('owner-a')).toEqual(before.document)
    expect(await taskStore.get('owner-a')).toEqual(before.task)
    expect(
      await confirmationStore.transact('owner-b', (snapshot) => ({
        result: snapshot,
      }))
    ).toEqual({ document: null, task: null })
    await taskStore.clear('owner-a')
    await expect(
      confirmationStore.transact('owner-a', (snapshot) => {
        if (snapshot.task?.revision !== before.task.revision)
          throw new Error('stale confirmation')
        return plan(snapshot)
      })
    ).rejects.toThrow('stale confirmation')
    expect(await documentStore.get('owner-a')).toEqual(before.document)
    expect((await taskStore.get('owner-a'))?.data).toBeNull()
  })

  it('rejects an asynchronous mutation without silently returning success or writing a partial plan', async () => {
    const store = await open(await databasePath())
    const before = await store.transact('owner-a', (snapshot) => plan(snapshot))
    // JavaScript callers can bypass the synchronous TypeScript contract.
    const invalidMutation = (() =>
      Promise.resolve({ result: 'too late' })) as unknown as Parameters<
      typeof store.transact
    >[1]
    await expect(store.transact('owner-a', invalidMutation)).rejects.toThrow()
    expect(
      await store.transact('owner-a', (snapshot) => ({ result: snapshot }))
    ).toEqual(before)
  })
})
