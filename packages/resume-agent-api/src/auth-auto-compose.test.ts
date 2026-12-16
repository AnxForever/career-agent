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

import { createCipheriv, randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createEmptyStudentResumeDraft } from '@yamlresume/resume-agent'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuthService, type StoredStudentResumeAtomicSnapshot } from './auth'
import { AuthStudentResumeConfirmationStore } from './auth-student-resume-confirmation-store'

const NOW = '2026-11-14T15:00:00.000Z'
const KEY = { id: 'synthetic-confirmation-key', key: Buffer.alloc(32, 0x43) }
const services: AuthService[] = []
const directories: string[] = []

async function pathForTest() {
  const directory = await mkdtemp(join(tmpdir(), 'auth-auto-compose-'))
  directories.push(directory)
  return join(directory, 'auth.sqlite')
}

async function open(path = ':memory:') {
  const service = await AuthService.open({
    databasePath: path,
    credentialEncryptionKeys: [KEY],
    activeCredentialEncryptionKeyId: KEY.id,
    passwordScrypt: {
      cost: 2 ** 10,
      blockSize: 8,
      parallelization: 1,
      maxmem: 16 * 1024 * 1024,
    },
    now: () => new Date(NOW),
  })
  services.push(service)
  return service
}

async function user(service: AuthService, name = 'atomic') {
  return (
    await service.register({
      email: `${name}@example.invalid`,
      password: 'synthetic confirmation account only',
    })
  ).user.id
}

function mutation(
  snapshot: StoredStudentResumeAtomicSnapshot,
  stage: 'facts_confirmed' | 'professional' = 'facts_confirmed'
) {
  return {
    result: 'committed',
    document: {
      id: snapshot.document?.id ?? 'synthetic-resume-id',
      revision: (snapshot.document?.revision ?? 0) + 1,
      createdAt: snapshot.document?.createdAt ?? NOW,
      updatedAt: NOW,
      payload: '{"private":"SYNTHETIC_CONFIRMED_FACT_72"}',
      metadata: { stage },
    },
    task: {
      taskId: snapshot.task?.taskId ?? 'synthetic-task-id',
      revision: (snapshot.task?.revision ?? 0) + 1,
      createdAt: snapshot.task?.createdAt ?? NOW,
      updatedAt: NOW,
      payload: '{"operation":"SYNTHETIC_COMPOSE_READY_72"}',
    },
  }
}

function withDb<T>(path: string, run: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA foreign_keys=ON')
    return run(db)
  } finally {
    db.close()
  }
}

afterEach(async () => {
  for (const service of services.splice(0)) service.close()
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

describe('encrypted atomic resume confirmation storage', () => {
  it('jointly commits draft metadata and task, survives reopen, and keeps bytes private', async () => {
    const path = await pathForTest()
    const service = await open(path)
    const owner = await user(service)
    await expect(
      service.transactStudentResume(owner, (snapshot) => mutation(snapshot))
    ).resolves.toBe('committed')
    expect(await service.readStudentResumeDraft(owner)).toMatchObject({
      revision: 1,
      metadata: { stage: 'facts_confirmed' },
      payload: expect.stringContaining('CONFIRMED_FACT'),
    })
    expect(await service.readStudentResumeTask(owner)).toMatchObject({
      revision: 1,
      payload: expect.stringContaining('COMPOSE_READY'),
    })
    const ciphertext = withDb(path, (db) => [
      db
        .prepare(
          'SELECT ciphertext FROM resume_agent_student_resumes WHERE user_id=?'
        )
        .get(owner),
      db
        .prepare(
          'SELECT ciphertext FROM resume_agent_student_tasks WHERE user_id=?'
        )
        .get(owner),
    ])
    for (const row of ciphertext)
      expect(Buffer.from(row?.ciphertext as Uint8Array).toString()).not.toMatch(
        /CONFIRMED_FACT|COMPOSE_READY|facts_confirmed/
      )
    service.close()
    const reopened = await open(path)
    expect(await reopened.readStudentResumeDraft(owner)).toMatchObject({
      revision: 1,
      metadata: { stage: 'facts_confirmed' },
    })
    await reopened.putStudentResumeDraft(owner, '{"manual":"revision2"}', 1)
    expect(await reopened.readStudentResumeDraft(owner)).toMatchObject({
      revision: 2,
      metadata: { stage: 'facts_confirmed' },
      payload: '{"manual":"revision2"}',
    })
    await expect(reopened.readStudentResumeTask(owner)).resolves.toMatchObject({
      revision: 1,
    })
  })

  it('rolls back the draft when the task write fails after the first SQL write', async () => {
    const path = await pathForTest()
    const service = await open(path)
    const owner = await user(service)
    await service.putStudentResumeDraft(owner, '{"before":true}', 0)
    await service.putStudentResumeTask(owner, '{"beforeTask":true}', 0)
    const beforeDraft = await service.readStudentResumeDraft(owner)
    const beforeTask = await service.readStudentResumeTask(owner)
    withDb(path, (db) =>
      db.exec(
        "CREATE TRIGGER fail_task_confirmation BEFORE UPDATE ON resume_agent_student_tasks BEGIN SELECT RAISE(ABORT,'synthetic task failure'); END;"
      )
    )
    await expect(
      service.transactStudentResume(owner, (snapshot) => mutation(snapshot))
    ).rejects.toMatchObject({ code: 'storage_failed' })
    expect(await service.readStudentResumeDraft(owner)).toEqual(beforeDraft)
    expect(await service.readStudentResumeTask(owner)).toEqual(beforeTask)
    service.close()
    const reopened = await open(path)
    expect(await reopened.readStudentResumeDraft(owner)).toEqual(beforeDraft)
    expect(await reopened.readStudentResumeTask(owner)).toEqual(beforeTask)
  })

  it('does not advance revisions on a replay/no-write callback and preserves business errors', async () => {
    const service = await open()
    const owner = await user(service)
    await service.transactStudentResume(owner, (snapshot) => mutation(snapshot))
    const before = await service.readStudentResumeDraft(owner)
    await expect(
      service.transactStudentResume(owner, () => ({ result: 'replay' }))
    ).resolves.toBe('replay')
    const failure = new Error('synthetic stale confirmation')
    await expect(
      service.transactStudentResume(owner, () => {
        throw failure
      })
    ).rejects.toBe(failure)
    expect(await service.readStudentResumeDraft(owner)).toEqual(before)
    expect((await service.readStudentResumeTask(owner))?.revision).toBe(1)
  })

  it('keeps owners isolated and rejects a deleted owner before invoking a mutation', async () => {
    const path = await pathForTest()
    const service = await open(path)
    const owner = await user(service)
    const other = await user(service, 'other')
    await service.transactStudentResume(owner, (snapshot) => mutation(snapshot))
    await expect(service.readStudentResumeDraft(other)).resolves.toBeNull()
    await expect(service.readStudentResumeTask(other)).resolves.toBeNull()
    withDb(path, (db) =>
      db.prepare('DELETE FROM resume_agent_users WHERE id=?').run(owner)
    )
    const mutate = vi.fn(() => ({ result: 'unexpected' }))
    await expect(
      service.transactStudentResume(owner, mutate)
    ).rejects.toMatchObject({ code: 'not_authenticated' })
    expect(mutate).not.toHaveBeenCalled()
    expect(
      withDb(path, (db) =>
        db
          .prepare(
            'SELECT COUNT(*) AS count FROM resume_agent_student_resumes WHERE user_id=?'
          )
          .get(owner)
      )?.count
    ).toBe(0)
  })

  it('takes a fresh joint snapshot after clear and serializes concurrent confirmations', async () => {
    const path = await pathForTest()
    const first = await open(path)
    const owner = await user(first)
    const second = await open(path)
    const writes = await Promise.all(
      [first, second].map((service) =>
        service.transactStudentResume(owner, (snapshot) =>
          snapshot.document ? { result: 'conflict' } : mutation(snapshot)
        )
      )
    )
    expect(writes.sort()).toEqual(['committed', 'conflict'])
    await first.clearStudentResumeTask(owner)
    await expect(
      second.transactStudentResume(owner, (snapshot) => {
        expect(snapshot.task).toMatchObject({ revision: 2, payload: 'null' })
        return { result: 'clear-fence' }
      })
    ).resolves.toBe('clear-fence')
    expect((await first.readStudentResumeDraft(owner))?.revision).toBe(1)
  })

  it('rejects invalid identity/revision writes and asynchronous mutation callbacks', async () => {
    const service = await open()
    const owner = await user(service)
    await service.transactStudentResume(owner, (snapshot) => mutation(snapshot))
    await expect(
      service.transactStudentResume(owner, (snapshot) => {
        const next = mutation(snapshot)
        next.document.id = 'changed-id'
        return next
      })
    ).rejects.toMatchObject({ code: 'invalid_student_resume' })
    await expect(
      service.transactStudentResume(owner, (snapshot) => {
        const next = mutation(snapshot)
        next.task.revision += 1
        return next
      })
    ).rejects.toMatchObject({ code: 'invalid_student_resume' })
    await expect(
      service.transactStudentResume(owner, (async () => ({
        result: 'async',
      })) as never)
    ).rejects.toMatchObject({ code: 'invalid_student_resume' })
    expect((await service.readStudentResumeDraft(owner))?.revision).toBe(1)
  })

  it('adapts validated document/task DTOs without moving metadata into draft content', async () => {
    const service = await open()
    const owner = await user(service)
    const adapter = new AuthStudentResumeConfirmationStore(service)
    await adapter.transact(owner, (snapshot) => {
      expect(snapshot).toEqual({ document: null, task: null })
      const draft = createEmptyStudentResumeDraft()
      draft.basics.name = '合成用户'
      return {
        result: 'saved',
        document: {
          id: 'adapter-resume',
          revision: 1,
          createdAt: NOW,
          updatedAt: NOW,
          draft,
          metadata: { stage: 'facts_confirmed' as const },
        },
        task: {
          taskId: 'adapter-task',
          revision: 1,
          createdAt: NOW,
          updatedAt: NOW,
          data: {
            schemaVersion: 1 as const,
            draftRevision: 1,
            draftFingerprint: 'a'.repeat(64),
            goal: '生成合成简历',
            history: [],
            materials: [],
            response: null,
            status: 'idle' as const,
            lastRequest: null,
          },
        },
      }
    })
    await adapter.transact(owner, (snapshot) => {
      expect(snapshot.document?.metadata?.stage).toBe('facts_confirmed')
      expect(snapshot.document?.draft.basics.name).toBe('合成用户')
      expect(snapshot.document?.draft).not.toHaveProperty('metadata')
      expect(snapshot.task?.data?.status).toBe('idle')
      return { result: 'read' }
    })
    const raw = await service.readStudentResumeDraft(owner)
    expect(raw?.payload).not.toContain('facts_confirmed')
    expect(raw?.metadata?.stage).toBe('facts_confirmed')
  })

  it('rejects asynchronous DTO callbacks before committing or returning a false receipt', async () => {
    const service = await open()
    const owner = await user(service)
    const adapter = new AuthStudentResumeConfirmationStore(service)
    await expect(
      adapter.transact(owner, (async () => ({
        result: 'false receipt',
      })) as never)
    ).rejects.toThrow()
    expect(await service.readStudentResumeDraft(owner)).toBeNull()
    expect(await service.readStudentResumeTask(owner)).toBeNull()
  })

  it('preserves accepted raw payload byte limits after private envelope encoding', async () => {
    const service = await open()
    const owner = await user(service)
    const payload = '\u0001'.repeat(400_000)
    await service.putStudentResumeDraft(owner, payload, 0)
    await expect(service.readStudentResumeDraft(owner)).resolves.toMatchObject({
      payload,
      metadata: { stage: 'draft' },
    })
  })

  it('reads legacy encrypted raw payloads without promoting their delivery stage', async () => {
    const path = await pathForTest()
    const service = await open(path)
    const owner = await user(service)
    const saved = await service.putStudentResumeDraft(
      owner,
      '{"legacy":true}',
      0
    )
    if (saved.kind !== 'saved') throw new Error('Synthetic setup failed')
    const payload = '{"private":"SYNTHETIC_LEGACY_DRAFT_72"}'
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', KEY.key, nonce, {
      authTagLength: 16,
    })
    cipher.setAAD(
      Buffer.from(
        JSON.stringify({
          schema: 'yamlresume-student-resume-v1',
          userId: owner,
          resumeId: saved.document.id,
          keyId: KEY.id,
        }),
        'utf8'
      )
    )
    const ciphertext = Buffer.concat([
      cipher.update(payload, 'utf8'),
      cipher.final(),
    ])
    const authTag = cipher.getAuthTag()
    withDb(path, (db) =>
      db
        .prepare(
          'UPDATE resume_agent_student_resumes SET nonce=?, ciphertext=?, auth_tag=? WHERE user_id=?'
        )
        .run(nonce, ciphertext, authTag, owner)
    )
    service.close()
    const reopened = await open(path)
    const legacy = await reopened.readStudentResumeDraft(owner)
    expect(legacy?.payload).toBe(payload)
    expect(legacy).not.toHaveProperty('metadata')
    await reopened.transactStudentResume(owner, (snapshot) => {
      expect(snapshot.document).toEqual(legacy)
      return { result: 'read-only' }
    })
    await reopened.putStudentResumeDraft(owner, '{"legacyManual":true}', 1)
    expect(await reopened.readStudentResumeDraft(owner)).not.toHaveProperty(
      'metadata'
    )
  })
})
