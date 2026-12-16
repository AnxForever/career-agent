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

import { SqliteStudentResumeDocumentStore } from './student-resume-store'

const directories: string[] = []
const stores: SqliteStudentResumeDocumentStore[] = []

async function temporaryDatabasePath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'student-resume-store-'))
  directories.push(directory)
  return join(directory, 'resumes.sqlite')
}

async function openStore(
  path: string
): Promise<SqliteStudentResumeDocumentStore> {
  const store = await SqliteStudentResumeDocumentStore.open(path)
  stores.push(store)
  return store
}

afterEach(async () => {
  while (stores.length) stores.pop()?.close()
  while (directories.length) {
    const directory = directories.pop()
    if (directory) await rm(directory, { recursive: true, force: true })
  }
})

describe('SQLite student resume documents', () => {
  it('persists a local draft across reopen and rejects stale revisions', async () => {
    const path = await temporaryDatabasePath()
    const store = await openStore(path)
    const draft = createEmptyStudentResumeDraft()
    const created = await store.put('local', draft, 0)

    expect(created).toMatchObject({
      kind: 'saved',
      document: { revision: 1, draft },
    })
    await expect(store.put('local', draft, 0)).resolves.toEqual({
      kind: 'conflict',
      revision: 1,
    })
    store.close()
    stores.pop()

    const reopened = await openStore(path)
    await expect(reopened.get('local')).resolves.toMatchObject({
      id: created.kind === 'saved' ? created.document.id : '',
      revision: 1,
      draft,
    })
  })

  it('scopes the local document by owner key', async () => {
    const store = await openStore(await temporaryDatabasePath())
    const first = createEmptyStudentResumeDraft()
    first.basics.name = 'First'
    const second = createEmptyStudentResumeDraft()
    second.basics.name = 'Second'

    await store.put('first-owner', first, 0)
    await store.put('second-owner', second, 0)

    await expect(store.get('first-owner')).resolves.toMatchObject({
      draft: { basics: { name: 'First' } },
    })
    await expect(store.get('second-owner')).resolves.toMatchObject({
      draft: { basics: { name: 'Second' } },
    })
  })

  it('rejects data with an invalid draft schema instead of silently dropping it', async () => {
    const path = await temporaryDatabasePath()
    const store = await openStore(path)
    const { DatabaseSync } = await import('node:sqlite')
    const database = new DatabaseSync(path)
    database
      .prepare(
        `INSERT INTO student_resume_documents (
           owner_id, document_id, revision, draft_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        'local',
        'corrupt-document',
        1,
        '{"unknown":true}',
        Date.now(),
        Date.now()
      )
    database.close()

    await expect(store.get('local')).rejects.toThrow(
      'Student resume could not be loaded'
    )
  })
})
