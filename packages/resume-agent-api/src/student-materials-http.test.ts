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
import type { Server } from 'node:http'
import {
  createEmptyStudentResumeDraft,
  createOfflineLlmClient,
  type JsonCompletionRequest,
  type LlmClient,
  ResumeTailoringAgent,
} from '@yamlresume/resume-agent'
import { afterEach, describe, expect, it } from 'vitest'
import { AuthService, type WorkRateLimitPolicy } from './auth'
import { createAgentApiServer } from './server'
import { STUDENT_MATERIAL_MAX_FILE_BYTES } from './student-materials'
import { InMemoryStudentResumeDocumentStore } from './student-resume-store'
import {
  AuthStudentResumeTaskStore,
  InMemoryStudentResumeTaskStore,
} from './student-resume-task-store'

const servers: Server[] = []
const authServices: AuthService[] = []

async function startServer(
  llm: LlmClient | null = null,
  options: { auth?: AuthService; workRateLimit?: WorkRateLimitPolicy } = {}
) {
  const store = new InMemoryStudentResumeDocumentStore()
  const taskStore = options.auth
    ? new AuthStudentResumeTaskStore(options.auth)
    : new InMemoryStudentResumeTaskStore()
  const plannedLlm: LlmClient | null = llm
    ? {
        async completeJson(request, context) {
          if (request.schemaName === 'StudentResumeAgentDecision')
            return {
              data: {
                kind: 'tool',
                tool: 'collect_facts',
                purpose: '整理用户材料',
              },
              metadata: {
                provider: 'fake',
                model: 'fake',
                durationMs: 1,
                attempt: 1,
              },
            }
          return llm.completeJson(request, context)
        },
      }
    : null
  const server = createAgentApiServer({
    agent: new ResumeTailoringAgent(createOfflineLlmClient()),
    studentResumeStore: store,
    studentResumeTaskStore: taskStore,
    studentResumeLlm: plannedLlm,
    runtime: { providerMode: llm ? 'model' : 'offline' },
    ...(options.auth
      ? {
          auth: {
            service: options.auth,
            allowedOrigin: 'http://localhost:3100',
            secureCookies: false,
          },
        }
      : {}),
    ...(options.workRateLimit ? { workRateLimit: options.workRateLimit } : {}),
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No address')
  return { base: `http://127.0.0.1:${address.port}`, store, taskStore }
}

function materialForm(
  options: {
    revision?: number
    message?: string
    filename?: string
    text?: string
    type?: string
  } = {}
) {
  const form = new FormData()
  form.set('requestId', `materials-${randomUUID()}`)
  form.set('draftRevision', String(options.revision ?? 0))
  if (options.message !== undefined) form.set('message', options.message)
  form.append(
    'files',
    new Blob(
      [
        options.text ??
          '项目名称：资料助手。使用 Python 和 FastAPI。本人负责接口开发。',
      ],
      { type: options.type ?? 'text/plain' }
    ),
    options.filename ?? '项目说明.txt'
  )
  return form
}

afterEach(async () => {
  while (servers.length) {
    const server = servers.pop()
    if (server?.listening)
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
  }
  while (authServices.length) authServices.pop()?.close()
})

describe('student material intake', () => {
  it('persists attachment-only task state for a subsequent GET and text-only follow-up', async () => {
    const domainRequests: JsonCompletionRequest[] = []
    const llm: LlmClient = {
      async completeJson(request) {
        domainRequests.push(request)
        return {
          data: {
            reply: '请补充你负责的部分。',
            proposals: [],
            nextQuestion: null,
            status: 'continue',
          },
          metadata: {
            provider: 'fake',
            model: 'fake',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const { base, store } = await startServer(llm)
    expect(
      (await (await fetch(`${base}/v1/resumes/task`)).json()).data
    ).toBeNull()
    const uploaded = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: materialForm(),
    })
    expect(uploaded.status).toBe(200)
    const first = (await (await fetch(`${base}/v1/resumes/task`)).json()).data
    expect(first).toMatchObject({
      draftRevision: 0,
      stale: false,
      status: 'needs_input',
    })
    expect(first.goal).not.toBe('')
    expect(first.history).toHaveLength(2)
    expect(first.response).toBeTruthy()
    expect(first.materials[0].characterCount).toBeGreaterThan(0)
    expect(first.materials[0].text).toBeUndefined()
    const followUp = await fetch(`${base}/v1/resumes/interview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: 'task-followup-002',
        draftRevision: 0,
        currentDraft: createEmptyStudentResumeDraft(),
        message: '我负责输入校验和接口联调。',
        recentHistory: [],
        intent: 'agent',
      }),
    })
    expect(followUp.status).toBe(200)
    const last = domainRequests.at(-1)
    expect(last?.user).toContain('本人负责接口开发')
    expect(last?.user).toContain('我负责输入校验和接口联调')
    const restored = (await (await fetch(`${base}/v1/resumes/task`)).json())
      .data
    expect(restored.history).toHaveLength(4)
    expect(await store.get('local')).toBeNull()
  })

  it('uses stable content IDs for retries, merges a duplicate batch, and keeps changed same-name files separate', async () => {
    const { base } = await startServer()
    const firstResponse = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: materialForm(),
    })
    expect(firstResponse.status).toBe(200)
    const first = (await firstResponse.json()).data.materials[0].id
    const secondResponse = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: materialForm(),
    })
    expect(secondResponse.status).toBe(200)
    expect((await secondResponse.json()).data.materials[0].id).toBe(first)
    expect(
      (await (await fetch(`${base}/v1/resumes/task`)).json()).data.materials
    ).toHaveLength(1)
    const duplicate = materialForm({
      filename: 'same.txt',
      text: '同一份经历内容',
    })
    duplicate.append(
      'files',
      new Blob(['同一份经历内容'], { type: 'text/plain' }),
      'same-copy.txt'
    )
    const thirdResponse = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: duplicate,
    })
    expect(thirdResponse.status).toBe(200)
    expect((await thirdResponse.json()).data.materials).toHaveLength(2)
    const changedResponse = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: materialForm({
        filename: 'same.txt',
        text: '同名但不同的经历内容',
      }),
    })
    expect(changedResponse.status).toBe(200)
    expect(
      (await (await fetch(`${base}/v1/resumes/task`)).json()).data.materials
    ).toHaveLength(3)
  })

  it('replays a completed upload with the same request identity without new model work', async () => {
    let calls = 0
    const llm: LlmClient = {
      async completeJson() {
        calls += 1
        return {
          data: {
            reply: '请核对。',
            proposals: [],
            nextQuestion: null,
            status: 'continue',
          },
          metadata: {
            provider: 'fake',
            model: 'fake',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const { base } = await startServer(llm)
    const first = materialForm()
    first.set('requestId', 'same-material-request')
    const accepted = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: first,
    })
    expect(accepted.status).toBe(200)
    const version = (await (await fetch(`${base}/v1/resumes/task`)).json()).data
      .revision
    const repeat = materialForm()
    repeat.set('requestId', 'same-material-request')
    const replay = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: repeat,
    })
    expect(replay.status).toBe(200)
    expect(calls).toBe(1)
    expect(
      (await (await fetch(`${base}/v1/resumes/task`)).json()).data.revision
    ).toBe(version)
  })

  it('keeps only one metadata reference when the same image is selected again', async () => {
    const { base, taskStore } = await startServer()
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j17sAAAAASUVORK5CYII=',
      'base64'
    )
    const make = () => {
      const form = new FormData()
      form.set('requestId', `image-${randomUUID()}`)
      form.set('draftRevision', '0')
      form.append('files', new Blob([png], { type: 'image/png' }), 'screen.png')
      return form
    }
    const first = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: make(),
    })
    expect(first.status).toBe(200)
    const second = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: make(),
    })
    expect(second.status).toBe(200)
    const view = (await (await fetch(`${base}/v1/resumes/task`)).json()).data
    expect(view.materials).toHaveLength(1)
    expect(view.materials[0].requiresReupload).toBe(true)
    expect(JSON.stringify(await taskStore.get('local'))).not.toContain(
      png.toString('base64')
    )
  })

  it('marks pending results stale when the stored draft changes and clears task state with the resume', async () => {
    const { base, store, taskStore } = await startServer()
    expect(
      (
        await fetch(`${base}/v1/resumes/materials`, {
          method: 'POST',
          body: materialForm(),
        })
      ).status
    ).toBe(200)
    const draft = createEmptyStudentResumeDraft()
    draft.basics.name = 'Changed locally'
    await store.put('local', draft, 0)
    const stale = (await (await fetch(`${base}/v1/resumes/task`)).json()).data
    expect(stale).toMatchObject({
      stale: true,
      status: 'stale',
      response: null,
    })
    expect(stale.history).toHaveLength(2)
    expect(stale.materials).toHaveLength(1)
    expect(
      (await fetch(`${base}/v1/resumes/current`, { method: 'DELETE' })).status
    ).toBe(204)
    expect(
      (await (await fetch(`${base}/v1/resumes/task`)).json()).data
    ).toBeNull()
    expect((await taskStore.get('local'))?.data).toBeNull()
  })

  it('cannot resurrect task content when a model response arrives after clear', async () => {
    let release: (() => void) | undefined
    let notify: (() => void) | undefined
    const started = new Promise<void>((resolve) => {
      notify = resolve
    })
    const llm: LlmClient = {
      async completeJson() {
        await new Promise<void>((resolve) => {
          release = resolve
          notify?.()
        })
        return {
          data: {
            reply: '请核对。',
            proposals: [],
            nextQuestion: null,
            status: 'continue',
          },
          metadata: {
            provider: 'fake',
            model: 'fake',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const { base, taskStore } = await startServer(llm)
    const pending = fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: materialForm(),
    })
    await started
    expect(
      (await fetch(`${base}/v1/resumes/current`, { method: 'DELETE' })).status
    ).toBe(204)
    release?.()
    expect((await pending).status).toBe(409)
    expect(
      (await (await fetch(`${base}/v1/resumes/task`)).json()).data
    ).toBeNull()
    expect((await taskStore.get('local'))?.data).toBeNull()
  })

  it('accepts a valid Unicode conversation history within the advertised character contract', async () => {
    const { base } = await startServer()
    const form = materialForm()
    form.set(
      'recentHistory',
      JSON.stringify(
        Array.from({ length: 12 }, (_, index) => ({
          id: `history-${index}`,
          role: 'user',
          content: '经'.repeat(2000),
        }))
      )
    )
    const response = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: form,
    })
    expect(response.status).toBe(200)
  })

  it('accepts a file at the exact per-file limit rather than treating it as oversized', async () => {
    const { base } = await startServer()
    const smallPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j17sAAAAASUVORK5CYII=',
      'base64'
    )
    const png = new Uint8Array(STUDENT_MATERIAL_MAX_FILE_BYTES)
    png.set(smallPng)
    const form = materialForm()
    form.append('files', new Blob([png], { type: 'image/png' }), 'boundary.png')
    const response = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: form,
    })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.materials[1]).toMatchObject({
      filename: 'boundary.png',
      status: 'ready',
    })
  })

  it('requires authentication and reads only the authenticated owner draft', async () => {
    const auth = await AuthService.open({
      databasePath: ':memory:',
      credentialEncryptionKeys: [{ id: 'test', key: Buffer.alloc(32, 31) }],
      activeCredentialEncryptionKeyId: 'test',
      passwordScrypt: {
        cost: 2 ** 10,
        blockSize: 8,
        parallelization: 1,
        maxmem: 16 * 1024 * 1024,
      },
    })
    authServices.push(auth)
    const alice = await auth.register({
      email: 'material-alice@example.invalid',
      password: 'synthetic-material-pass-one',
    })
    const bob = await auth.register({
      email: 'material-bob@example.invalid',
      password: 'synthetic-material-pass-two',
    })
    const { base, store } = await startServer(null, { auth })
    const privateDraft = createEmptyStudentResumeDraft()
    privateDraft.basics.name = 'PRIVATE_ALICE_SENTINEL'
    await store.put(alice.user.id, privateDraft, 0)
    expect(
      (
        await fetch(`${base}/v1/resumes/materials`, {
          method: 'POST',
          body: materialForm(),
        })
      ).status
    ).toBe(401)
    const bobResponse = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      headers: { Cookie: `yamlresume_session=${bob.token}` },
      body: materialForm(),
    })
    expect(bobResponse.status).toBe(200)
    expect(await bobResponse.text()).not.toContain('PRIVATE_ALICE_SENTINEL')
    expect(await store.get(bob.user.id)).toBeNull()
    expect((await store.get(alice.user.id))?.draft.basics.name).toBe(
      'PRIVATE_ALICE_SENTINEL'
    )
  })

  it('charges the shared model-work quota only for a readable material request', async () => {
    const auth = await AuthService.open({
      databasePath: ':memory:',
      credentialEncryptionKeys: [{ id: 'test', key: Buffer.alloc(32, 32) }],
      activeCredentialEncryptionKeyId: 'test',
      passwordScrypt: {
        cost: 2 ** 10,
        blockSize: 8,
        parallelization: 1,
        maxmem: 16 * 1024 * 1024,
      },
    })
    authServices.push(auth)
    const account = await auth.register({
      email: 'material-quota@example.invalid',
      password: 'synthetic-material-quota-pass',
    })
    let calls = 0
    const llm: LlmClient = {
      async completeJson() {
        calls += 1
        return {
          data: {
            reply: '请核对材料。',
            proposals: [],
            nextQuestion: null,
            status: 'continue',
          },
          metadata: {
            provider: 'fake',
            model: 'fake',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const { base } = await startServer(llm, {
      auth,
      workRateLimit: { limit: 1, windowMs: 60_000 },
    })
    const headers = { Cookie: `yamlresume_session=${account.token}` }
    const unreadable = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      headers,
      body: materialForm({
        filename: 'bad.pdf',
        type: 'application/pdf',
        text: 'not pdf',
      }),
    })
    expect(unreadable.status).toBe(200)
    expect(calls).toBe(0)
    const valid = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      headers,
      body: materialForm(),
    })
    expect(valid.status).toBe(200)
    const limited = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      headers,
      body: materialForm(),
    })
    expect(limited.status).toBe(429)
    expect(calls).toBe(1)
  })
  it('rejects an external browser origin before accepting files', async () => {
    const { base } = await startServer()
    const response = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      headers: { Origin: 'https://unrelated.example.invalid' },
      body: materialForm(),
    })
    expect(response.status).toBe(403)
  })

  it('bounds file count and per-file bytes before a model can run', async () => {
    let calls = 0
    const llm: LlmClient = {
      async completeJson() {
        calls += 1
        throw new Error('Must not run')
      },
    }
    const { base } = await startServer(llm)
    const many = materialForm()
    for (let index = 0; index < 12; index += 1)
      many.append(
        'files',
        new Blob(['note'], { type: 'text/plain' }),
        `note-${index}.txt`
      )
    const tooMany = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: many,
    })
    expect(tooMany.status).toBe(413)
    const large = materialForm({
      text: 'a'.repeat(STUDENT_MATERIAL_MAX_FILE_BYTES + 1),
    })
    const tooLarge = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: large,
    })
    expect(tooLarge.status).toBe(413)
    expect(calls).toBe(0)
  })

  it('keeps readable files when another file is corrupt and shows both states', async () => {
    const { base } = await startServer()
    const mixed = materialForm()
    mixed.append(
      'files',
      new Blob(['not a PDF'], { type: 'application/pdf' }),
      'bad.pdf'
    )
    const response = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: mixed,
    })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.materials).toMatchObject([
      { status: 'ready' },
      { filename: 'bad.pdf', status: 'failed' },
    ])
    expect(body.data.materials[0].id).not.toBe(body.data.materials[1].id)
  })
  it('accepts a first upload without a saved draft or message and never saves suggestions', async () => {
    const { base, store } = await startServer()
    const response = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: materialForm(),
    })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.materials).toMatchObject([
      { filename: '项目说明.txt', status: 'ready' },
    ])
    expect(body.data.materials[0].id).toMatch(/^material:/u)
    expect(body.data.draftRevision).toBe(0)
    expect(body.data.candidates).toEqual([])
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await store.get('local')).toBeNull()
  })

  it('rejects a stale owner revision before extracting material or calling a model', async () => {
    let calls = 0
    const llm: LlmClient = {
      async completeJson() {
        calls += 1
        throw new Error('Must not run')
      },
    }
    const { base, store } = await startServer(llm)
    await store.put('local', createEmptyStudentResumeDraft(), 0)
    const response = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: materialForm(),
    })
    expect(response.status).toBe(409)
    expect(calls).toBe(0)
  })

  it('rejects unknown or duplicate metadata instead of silently choosing one', async () => {
    const { base } = await startServer()
    const extra = materialForm()
    extra.append('currentDraft', '{}')
    expect(
      (
        await fetch(`${base}/v1/resumes/materials`, {
          method: 'POST',
          body: extra,
        })
      ).status
    ).toBe(400)
    const duplicate = materialForm()
    duplicate.append('draftRevision', '1')
    expect(
      (
        await fetch(`${base}/v1/resumes/materials`, {
          method: 'POST',
          body: duplicate,
        })
      ).status
    ).toBe(400)
  })

  it('reports an unreadable file without inventing extracted content or changing the draft', async () => {
    const { base, store } = await startServer()
    const response = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: materialForm({
        filename: 'corrupted.pdf',
        type: 'application/pdf',
        text: 'invalid binary',
      }),
    })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.materials).toMatchObject([{ status: 'failed' }])
    expect(body.data.reply).toMatch(/识别|读取|材料/u)
    expect(body.data.candidates).toEqual([])
    expect(await store.get('local')).toBeNull()
  })

  it('still processes the user description when every attachment is unreadable', async () => {
    const calls: JsonCompletionRequest[] = []
    const llm: LlmClient = {
      async completeJson(request) {
        calls.push(request)
        return {
          data: {
            reply: '请核对描述。',
            proposals: [],
            nextQuestion: null,
            status: 'continue',
          },
          metadata: {
            provider: 'fake',
            model: 'fake',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const { base } = await startServer(llm)
    const response = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: materialForm({
        message: '我用Python做过资料整理，负责接口开发。',
        filename: 'bad.pdf',
        type: 'application/pdf',
        text: 'not a PDF',
      }),
    })
    expect(response.status).toBe(200)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.user).toContain('我用Python做过资料整理')
    const body = await response.json()
    expect(body.data.materials).toMatchObject([{ status: 'failed' }])
    expect(body.data.mode).toBe('model')
  })

  it('passes separate extracted sources to one domain call under the planner and returns file identities', async () => {
    const calls: JsonCompletionRequest[] = []
    const llm: LlmClient = {
      async completeJson(request) {
        calls.push(request)
        return {
          data: {
            reply: '已整理材料，请核对。',
            proposals: [],
            nextQuestion: null,
            status: 'continue',
          },
          metadata: {
            provider: 'fake',
            model: 'fake',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const { base } = await startServer(llm)
    const response = await fetch(`${base}/v1/resumes/materials`, {
      method: 'POST',
      body: materialForm(),
    })
    expect(response.status).toBe(200)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.user).toContain('本人负责接口开发')
    expect(calls[0]?.user).toContain('material:')
    const body = await response.json()
    expect(body.data.materials[0].filename).toBe('项目说明.txt')
  })
})
