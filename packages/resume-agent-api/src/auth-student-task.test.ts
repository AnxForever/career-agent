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

import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'

import { AuthService, type CredentialEncryptionKey } from './auth'

const services: AuthService[] = []
const directories: string[] = []
const NOW = '2026-11-14T04:00:00.000Z'
const KEY_V1 = { id: 'synthetic-v1', key: Buffer.alloc(32, 0x5a) }
const KEY_V2 = { id: 'synthetic-v2', key: Buffer.alloc(32, 0x37) }

async function openService(
  options: {
    path?: string
    keys?: readonly CredentialEncryptionKey[]
    active?: string
  } = {}
): Promise<AuthService> {
  const service = await AuthService.open({
    databasePath: options.path ?? ':memory:',
    credentialEncryptionKeys: options.keys ?? [KEY_V1],
    activeCredentialEncryptionKeyId: options.active ?? KEY_V1.id,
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

async function databasePath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'resume-task-auth-'))
  directories.push(directory)
  return join(directory, 'auth.sqlite')
}

async function user(service: AuthService, name: string): Promise<string> {
  const registration = await service.register({
    email: `${name}@example.invalid`,
    password: 'synthetic account for task storage tests',
  })
  return registration.user.id
}

function inspect<T>(path: string, read: (database: DatabaseSync) => T): T {
  const database = new DatabaseSync(path)
  try {
    database.exec('PRAGMA foreign_keys = ON')
    return read(database)
  } finally {
    database.close()
  }
}

afterEach(async () => {
  for (const service of services.splice(0)) service.close()
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, {
        force: true,
        recursive: true,
      })
    )
  )
})

describe('AuthService student resume task storage', () => {
  it('never treats a null public CAS revision as an internal clear authorization', async () => {
    const service = await openService()
    const owner = await user(service, 'null-revision')
    await service.putStudentResumeTask(owner, '{"current":true}', 0)
    for (const invalid of [null, undefined]) {
      await expect(
        service.putStudentResumeTask(
          owner,
          '{"unexpected":true}',
          invalid as unknown as number
        )
      ).rejects.toMatchObject({ code: 'invalid_student_resume' })
    }
    await expect(service.readStudentResumeTask(owner)).resolves.toMatchObject({
      revision: 1,
      payload: '{"current":true}',
    })
  })

  it('stores owner-scoped task revisions without changing the confirmed resume', async () => {
    const service = await openService()
    const first = await user(service, 'first')
    const second = await user(service, 'second')
    const draft = await service.putStudentResumeDraft(
      first,
      '{"syntheticDraft":true}',
      0
    )
    expect(draft.kind).toBe('saved')
    await expect(service.readStudentResumeTask(first)).resolves.toBeNull()

    const saved = await service.putStudentResumeTask(
      first,
      '{"goal":"synthetic resume"}',
      0
    )
    expect(saved).toMatchObject({
      kind: 'saved',
      document: {
        revision: 1,
        payload: '{"goal":"synthetic resume"}',
        createdAt: NOW,
        updatedAt: NOW,
      },
    })
    if (saved.kind !== 'saved') throw new Error('Task was not saved')
    expect(saved.document.taskId).toMatch(/^[0-9a-f-]{36}$/u)
    await expect(service.readStudentResumeTask(first)).resolves.toEqual(
      saved.document
    )
    await expect(service.readStudentResumeTask(second)).resolves.toBeNull()
    await expect(service.readStudentResumeDraft(first)).resolves.toMatchObject({
      revision: 1,
    })

    const updated = await service.putStudentResumeTask(
      first,
      '{"pending":"review"}',
      1
    )
    expect(updated).toMatchObject({
      kind: 'saved',
      document: { taskId: saved.document.taskId, revision: 2 },
    })
    await expect(
      service.putStudentResumeTask(first, '{"stale":true}', 1)
    ).resolves.toEqual({
      kind: 'conflict',
      revision: 2,
    })
    await expect(service.readStudentResumeDraft(first)).resolves.toMatchObject({
      revision: 1,
    })
  })

  it('persists encrypted task bytes across reopening and rotates to the active key on write', async () => {
    const path = await databasePath()
    let service = await openService({ path })
    const owner = await user(service, 'persistent')
    const payload = '{"material":"SYNTHETIC_PRIVATE_TASK_CONTENT_19723"}'
    await service.putStudentResumeTask(owner, payload, 0)
    const row = inspect(path, (database) =>
      database
        .prepare(
          'SELECT key_id, nonce, ciphertext, auth_tag FROM resume_agent_student_tasks WHERE user_id = ?'
        )
        .get(owner)
    ) as {
      key_id: string
      nonce: Uint8Array
      ciphertext: Uint8Array
      auth_tag: Uint8Array
    }
    expect(row.key_id).toBe(KEY_V1.id)
    expect(row.nonce.byteLength).toBe(12)
    expect(row.auth_tag.byteLength).toBe(16)
    expect(Buffer.from(row.ciphertext).includes(Buffer.from(payload))).toBe(
      false
    )
    service.close()
    expect(
      (await readFile(path)).includes(
        Buffer.from('SYNTHETIC_PRIVATE_TASK_CONTENT_19723')
      )
    ).toBe(false)

    service = await openService({
      path,
      keys: [KEY_V1, KEY_V2],
      active: KEY_V2.id,
    })
    await expect(service.readStudentResumeTask(owner)).resolves.toMatchObject({
      payload,
      revision: 1,
    })
    await expect(
      service.putStudentResumeTask(owner, '{"revision":"two"}', 1)
    ).resolves.toMatchObject({ kind: 'saved' })
    expect(
      inspect(path, (database) =>
        database
          .prepare(
            'SELECT key_id FROM resume_agent_student_tasks WHERE user_id = ?'
          )
          .get(owner)
      )
    ).toMatchObject({ key_id: KEY_V2.id })
    service.close()

    service = await openService({ path, keys: [KEY_V2], active: KEY_V2.id })
    await expect(service.readStudentResumeTask(owner)).resolves.toMatchObject({
      payload: '{"revision":"two"}',
      revision: 2,
    })
  })

  it('uses monotonic tombstones to fence old writes even when clearing an absent task', async () => {
    const service = await openService()
    const owner = await user(service, 'cleared')
    await expect(service.clearStudentResumeTask(owner)).resolves.toBeUndefined()
    const cleared = await service.readStudentResumeTask(owner)
    expect(cleared).toMatchObject({ revision: 1, payload: 'null' })
    await expect(
      service.putStudentResumeTask(owner, '{"late":true}', 0)
    ).resolves.toEqual({ kind: 'conflict', revision: 1 })
    const saved = await service.putStudentResumeTask(
      owner,
      '{"current":true}',
      1
    )
    expect(saved).toMatchObject({
      kind: 'saved',
      document: { taskId: cleared?.taskId, revision: 2 },
    })
    await service.clearStudentResumeTask(owner)
    await expect(
      service.putStudentResumeTask(owner, '{"late":true}', 2)
    ).resolves.toEqual({ kind: 'conflict', revision: 3 })
    await service.clearStudentResumeTask(owner)
    await expect(service.readStudentResumeTask(owner)).resolves.toMatchObject({
      taskId: cleared?.taskId,
      revision: 4,
      payload: 'null',
    })
  })

  it('serializes competing connection writes and preserves the clear fence across reopening', async () => {
    const path = await databasePath()
    const first = await openService({ path })
    const owner = await user(first, 'competing')
    const second = await openService({ path })
    const writes = await Promise.all([
      first.putStudentResumeTask(owner, '{"from":"first"}', 0),
      second.putStudentResumeTask(owner, '{"from":"second"}', 0),
    ])
    expect(writes.filter((result) => result.kind === 'saved')).toHaveLength(1)
    expect(writes.filter((result) => result.kind === 'conflict')).toEqual([
      { kind: 'conflict', revision: 1 },
    ])
    await second.clearStudentResumeTask(owner)
    first.close()
    second.close()
    const reopened = await openService({ path })
    await expect(
      reopened.putStudentResumeTask(owner, '{"late":true}', 1)
    ).resolves.toEqual({ kind: 'conflict', revision: 2 })
    await expect(reopened.readStudentResumeTask(owner)).resolves.toMatchObject({
      revision: 2,
      payload: 'null',
    })
  })

  it('rejects a missing or incorrect decryption key without overwriting the task', async () => {
    const path = await databasePath()
    const service = await openService({ path })
    const owner = await user(service, 'wrong-key')
    await service.putStudentResumeTask(owner, '{"private":"synthetic"}', 0)
    service.close()
    const missing = await openService({
      path,
      keys: [KEY_V2],
      active: KEY_V2.id,
    })
    await expect(missing.readStudentResumeTask(owner)).rejects.toMatchObject({
      code: 'student_resume_unavailable',
    })
    await expect(
      missing.putStudentResumeTask(owner, '{"overwrite":true}', 1)
    ).rejects.toMatchObject({ code: 'student_resume_unavailable' })
    missing.close()
    const wrong = await openService({
      path,
      keys: [{ id: KEY_V1.id, key: Buffer.alloc(32, 0x11) }],
    })
    await expect(wrong.readStudentResumeTask(owner)).rejects.toMatchObject({
      code: 'student_resume_unavailable',
    })
    wrong.close()
    const restored = await openService({ path })
    await expect(restored.readStudentResumeTask(owner)).resolves.toMatchObject({
      revision: 1,
      payload: '{"private":"synthetic"}',
    })
  })

  it.each([
    'owner',
    'task',
    'revision',
    'key',
    'nonce',
    'ciphertext',
    'tag',
  ] as const)(
    'rejects %s tampering with a stable error and without leaking plaintext',
    async (field) => {
      const path = await databasePath()
      const service = await openService({ path })
      const owner = await user(service, `tamper-${field}`)
      const other = await user(service, `other-${field}`)
      const payload = '{"material":"SYNTHETIC_TAMPER_SENTINEL"}'
      await service.putStudentResumeTask(owner, payload, 0)
      const modifications = {
        owner: ['user_id', other],
        task: ['task_id', 'different-task-id'],
        revision: ['revision', 2],
        key: ['key_id', 'missing-key-id'],
        nonce: ['nonce', Buffer.alloc(5)],
        ciphertext: ['ciphertext', Buffer.alloc(20, 0x73)],
        tag: ['auth_tag', Buffer.alloc(16)],
      } as const
      const [column, value] = modifications[field]
      inspect(path, (database) =>
        database
          .prepare(
            `UPDATE resume_agent_student_tasks SET ${column} = ? WHERE user_id = ?`
          )
          .run(value, owner)
      )
      await expect(
        service.readStudentResumeTask(field === 'owner' ? other : owner)
      ).rejects.toMatchObject({ code: 'student_resume_unavailable' })
    }
  )

  it('allows an explicit clear to replace unreadable ciphertext while keeping the revision fence', async () => {
    const path = await databasePath()
    const service = await openService({ path })
    const owner = await user(service, 'clear-unreadable')
    await service.putStudentResumeTask(owner, '{"synthetic":"old"}', 0)
    service.close()
    const newKeys = await openService({
      path,
      keys: [KEY_V2],
      active: KEY_V2.id,
    })
    await expect(newKeys.readStudentResumeTask(owner)).rejects.toMatchObject({
      code: 'student_resume_unavailable',
    })
    await expect(newKeys.clearStudentResumeTask(owner)).resolves.toBeUndefined()
    await expect(newKeys.readStudentResumeTask(owner)).resolves.toMatchObject({
      revision: 2,
      payload: 'null',
    })
    await expect(
      newKeys.putStudentResumeTask(owner, '{"late":true}', 1)
    ).resolves.toEqual({ kind: 'conflict', revision: 2 })
  })

  it('accepts the inclusive UTF-8 byte ceiling and rejects larger or invalid writes', async () => {
    const service = await openService()
    const owner = await user(service, 'limits')
    const payload = `${'界'.repeat(349_525)}a`
    expect(Buffer.byteLength(payload, 'utf8')).toBe(1_048_576)
    await expect(
      service.putStudentResumeTask(owner, payload, 0)
    ).resolves.toMatchObject({ kind: 'saved' })
    const saved = await service.readStudentResumeTask(owner)
    expect(
      createHash('sha256')
        .update(saved?.payload ?? '')
        .digest('hex')
    ).toBe(createHash('sha256').update(payload).digest('hex'))
    for (const invalid of ['', 'contains\0null', `${payload}b`, '\uD800']) {
      await expect(
        service.putStudentResumeTask(owner, invalid, 1)
      ).rejects.toMatchObject({ code: 'invalid_student_resume' })
    }
    for (const revision of [
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER,
      undefined,
    ]) {
      await expect(
        service.putStudentResumeTask(owner, 'synthetic', revision as number)
      ).rejects.toMatchObject({ code: 'invalid_student_resume' })
    }
    for (const invalidOwner of ['', ' ', 'a'.repeat(129), 'owner\0suffix']) {
      await expect(
        service.readStudentResumeTask(invalidOwner)
      ).rejects.toMatchObject({ code: 'invalid_student_resume' })
      await expect(
        service.clearStudentResumeTask(invalidOwner)
      ).rejects.toMatchObject({ code: 'invalid_student_resume' })
    }
    await expect(service.readStudentResumeTask(owner)).resolves.toMatchObject({
      revision: 1,
    })
  })

  it('bounds stored ciphertext before decoding even if an oversized envelope is otherwise authentic', async () => {
    const path = await databasePath()
    const service = await openService({ path })
    const owner = await user(service, 'stored-limits')
    const result = await service.putStudentResumeTask(
      owner,
      '{"synthetic":true}',
      0
    )
    if (result.kind !== 'saved') throw new Error('Task was not saved')
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', KEY_V1.key, nonce, {
      authTagLength: 16,
    })
    cipher.setAAD(
      Buffer.from(
        JSON.stringify({
          schema: 'yamlresume-student-resume-task-v1',
          userId: owner,
          taskId: result.document.taskId,
          keyId: KEY_V1.id,
          revision: 1,
        }),
        'utf8'
      )
    )
    const ciphertext = Buffer.concat([
      cipher.update('x'.repeat(1_048_577)),
      cipher.final(),
    ])
    inspect(path, (database) =>
      database
        .prepare(
          'UPDATE resume_agent_student_tasks SET nonce = ?, ciphertext = ?, auth_tag = ? WHERE user_id = ?'
        )
        .run(nonce, ciphertext, cipher.getAuthTag(), owner)
    )
    await expect(service.readStudentResumeTask(owner)).rejects.toMatchObject({
      code: 'student_resume_unavailable',
    })
  })

  it('rolls back failed unknown-owner writes and cascades task rows when an account is removed', async () => {
    const path = await databasePath()
    const service = await openService({ path })
    const owner = await user(service, 'delete-account')
    await expect(
      service.putStudentResumeTask('missing-account', 'synthetic', 0)
    ).rejects.toMatchObject({ code: 'storage_failed' })
    await expect(
      service.clearStudentResumeTask('missing-account')
    ).rejects.toMatchObject({ code: 'storage_failed' })
    await expect(
      service.putStudentResumeTask(owner, '{"current":true}', 0)
    ).resolves.toMatchObject({ kind: 'saved' })
    inspect(path, (database) =>
      database.prepare('DELETE FROM resume_agent_users WHERE id = ?').run(owner)
    )
    await expect(service.readStudentResumeTask(owner)).resolves.toBeNull()
    expect(
      inspect(path, (database) =>
        database
          .prepare('SELECT COUNT(*) AS count FROM resume_agent_student_tasks')
          .get()
      )
    ).toEqual({ count: 0 })
  })
})
