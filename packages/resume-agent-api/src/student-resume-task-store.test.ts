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
import {
  createOfflineLlmClient,
  ResumeTailoringAgent,
} from '@yamlresume/resume-agent'
import { afterEach, describe, expect, it } from 'vitest'
import { type StartedAgentApiServer, startAgentApiServer } from './server'
import {
  InMemoryStudentResumeTaskStore,
  SqliteStudentResumeTaskStore,
  type StudentResumeTaskPayload,
  type StudentResumeTaskStore,
} from './student-resume-task-store'

const directories: string[] = []
const stores: StudentResumeTaskStore[] = []
const runtimes: StartedAgentApiServer[] = []

function payload(): StudentResumeTaskPayload {
  return {
    schemaVersion: 1,
    draftRevision: 0,
    draftFingerprint: 'a'.repeat(64),
    goal: '整理一份专业简历',
    history: [
      { id: 'request-001', role: 'user', content: '我用Python做过资料整理。' },
    ],
    materials: [
      {
        id: 'material:text-001',
        filename: '项目.txt',
        mediaType: 'text/plain',
        text: '负责接口开发。',
        requiresReupload: false,
      },
    ],
    response: null,
    status: 'running',
    lastRequest: { requestId: 'request-001', fingerprint: 'b'.repeat(64) },
  }
}

async function createStore(
  kind: 'memory' | 'sqlite'
): Promise<StudentResumeTaskStore> {
  if (kind === 'memory') {
    const store = new InMemoryStudentResumeTaskStore()
    stores.push(store)
    return store
  }
  const directory = await mkdtemp(join(tmpdir(), 'student-task-test-'))
  directories.push(directory)
  const store = await SqliteStudentResumeTaskStore.open(
    join(directory, 'local.sqlite')
  )
  stores.push(store)
  return store
}

afterEach(async () => {
  while (runtimes.length) await runtimes.pop()?.close()
  while (stores.length) stores.pop()?.close?.()
  while (directories.length) {
    const directory = directories.pop()
    if (directory) await rm(directory, { force: true, recursive: true })
  }
})

describe.each(['memory', 'sqlite'] as const)(
  '%s student task store',
  (kind) => {
    it('isolates owners, returns detached data and rejects stale updates', async () => {
      const store = await createStore(kind)
      expect(await store.get('alice')).toBeNull()
      const saved = await store.put('alice', payload(), 0)
      expect(saved.kind).toBe('saved')
      expect(await store.get('bob')).toBeNull()
      const current = await store.get('alice')
      if (!current?.data) throw new Error('Expected saved task')
      current.data.goal = 'Changed externally'
      expect((await store.get('alice'))?.data?.goal).toBe('整理一份专业简历')
      expect(await store.put('alice', payload(), 0)).toMatchObject({
        kind: 'conflict',
        revision: 1,
      })
    })

    it('retains a monotonic tombstone so a late completion cannot resurrect a cleared task', async () => {
      const store = await createStore(kind)
      await store.put('alice', payload(), 0)
      await store.clear('alice')
      expect(await store.get('alice')).toMatchObject({
        revision: 2,
        data: null,
      })
      expect(await store.put('alice', payload(), 1)).toEqual({
        kind: 'conflict',
        revision: 2,
      })
      expect((await store.get('alice'))?.data).toBeNull()
    })

    it('creates a tombstone even before the first task existed', async () => {
      const store = await createStore(kind)
      await store.clear('alice')
      expect(await store.put('alice', payload(), 0)).toEqual({
        kind: 'conflict',
        revision: 1,
      })
      expect(await store.put('alice', payload(), 1)).toMatchObject({
        kind: 'saved',
        document: { revision: 2 },
      })
    })

    it('rejects ambiguous duplicate history identities', async () => {
      const store = await createStore(kind)
      const invalid = payload()
      invalid.history.push({
        id: 'request-001',
        role: 'user',
        content: '另一段事实',
      })
      await expect(store.put('alice', invalid, 0)).rejects.toMatchObject({
        code: 'student_task_limit_exceeded',
      })
      expect(await store.get('alice')).toBeNull()
    })

    it('rejects history, material text and UTF-8 payload over budget without trimming', async () => {
      const store = await createStore(kind)
      const history = payload()
      history.history = Array.from({ length: 65 }, (_, index) => ({
        id: `request-${index}`,
        role: 'user' as const,
        content: 'test',
      }))
      await expect(store.put('alice', history, 0)).rejects.toMatchObject({
        code: 'student_task_limit_exceeded',
      })
      const material = payload()
      material.materials[0].text = 'a'.repeat(50_001)
      await expect(store.put('alice', material, 0)).rejects.toMatchObject({
        code: 'student_task_limit_exceeded',
      })
      const bytes = payload()
      bytes.response = {
        mode: 'guided',
        requestId: 'request-001',
        draftRevision: 0,
        reply: 'test',
        candidates: [],
        nextQuestion: null,
        status: 'continue',
        warnings: [],
        agent: { metadata: 'a'.repeat(1024 * 1024) },
      }
      await expect(store.put('alice', bytes, 0)).rejects.toMatchObject({
        code: 'student_task_limit_exceeded',
      })
      expect(await store.get('alice')).toBeNull()
    })

    it('persists text references and image reupload markers without image bytes', async () => {
      const store = await createStore(kind)
      const data = payload()
      data.materials.push({
        id: 'material:image-001',
        filename: '截图.png',
        mediaType: 'image/png',
        requiresReupload: true,
      })
      await store.put('alice', data, 0)
      const current = await store.get('alice')
      expect(current?.data?.materials).toMatchObject([
        { text: '负责接口开发。' },
        { requiresReupload: true },
      ])
      expect(JSON.stringify(current)).not.toContain('imageDataUrl')
    })
  }
)

it('reopens the local SQLite task with the same revision, history and pending response', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'student-task-reopen-'))
  directories.push(directory)
  const path = join(directory, 'local.sqlite')
  const first = await SqliteStudentResumeTaskStore.open(path)
  const pending = payload()
  pending.status = 'needs_input'
  pending.response = {
    mode: 'guided',
    requestId: 'request-001',
    draftRevision: 0,
    reply: '请补充姓名。',
    candidates: [],
    nextQuestion: {
      collection: 'basics',
      field: 'name',
      question: '如何称呼你？',
      reason: '用于简历',
      optional: false,
      canSkip: true,
    },
    status: 'continue',
    warnings: [],
  }
  await first.put('local', pending, 0)
  const before = await first.get('local')
  first.close()
  const second = await SqliteStudentResumeTaskStore.open(path)
  stores.push(second)
  expect(await second.get('local')).toEqual(before)
})

it('restores task history and text material through the real API runtime after a restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'student-task-api-restart-'))
  directories.push(directory)
  const options = {
    agent: new ResumeTailoringAgent(createOfflineLlmClient()),
    port: 0,
    host: '127.0.0.1',
    env: {
      RESUME_AGENT_AUTH_MODE: 'disabled',
      RESUME_AGENT_RUN_STORE: 'memory',
      RESUME_AGENT_STUDENT_RESUME_DB_PATH: join(directory, 'documents.sqlite'),
      RESUME_AGENT_PDF_MODE: 'disabled',
    },
  }
  const first = await startAgentApiServer(options)
  runtimes.push(first)
  const form = new FormData()
  form.set('requestId', 'restart-material-001')
  form.set('draftRevision', '0')
  form.append(
    'files',
    new Blob(['课程项目：资料助手。本人负责输入校验。'], {
      type: 'text/plain',
    }),
    'project.txt'
  )
  expect(
    (
      await fetch(`${first.url}/v1/resumes/materials`, {
        method: 'POST',
        body: form,
      })
    ).status
  ).toBe(200)
  const before = (await (await fetch(`${first.url}/v1/resumes/task`)).json())
    .data
  expect(before.history).toHaveLength(2)
  expect(before.response).toBeTruthy()
  await first.close()
  const second = await startAgentApiServer(options)
  runtimes.push(second)
  const restored = (await (await fetch(`${second.url}/v1/resumes/task`)).json())
    .data
  expect(restored).toEqual(before)
})
