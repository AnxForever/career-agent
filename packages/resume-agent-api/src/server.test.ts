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

import { access, chmod, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { LlmClient } from '@yamlresume/resume-agent'
import {
  CandidateValidationError,
  createOfflineLlmClient,
  ResumeAgentRunService,
  ResumeTailoringAgent,
  renderResumeVariant,
  SqliteRunStore,
} from '@yamlresume/resume-agent'
import { describe, expect, it } from 'vitest'
import { stringify } from 'yaml'

import {
  createAgentApiServer,
  startAgentApiServer as startApiServer,
} from './server'
import { InMemoryStudentResumeDocumentStore } from './student-resume-store'

function startAgentApiServer(
  options: Parameters<typeof startApiServer>[0] = {},
  legacyPort?: number
) {
  return startApiServer(
    {
      ...options,
      studentResumeStore: new InMemoryStudentResumeDocumentStore(),
    },
    legacyPort
  )
}

const candidate = {
  content: {
    basics: { name: 'Ada Lovelace', email: 'ada@example.com' },
    education: [],
  },
  layouts: [
    { engine: 'latex', template: 'jake' },
    { engine: 'html', template: 'calm' },
  ],
}

function fakeAgent(): ResumeTailoringAgent {
  const responses = [
    {
      targetTitle: 'TypeScript Engineer',
      seniority: 'junior',
      summary: 'TypeScript engineer',
      requirements: [],
      keywords: [],
    },
    { resume: candidate, selectedEvidenceIds: [], questions: [], notes: [] },
  ]
  const llm: LlmClient = {
    async completeJson(request) {
      if (request.schemaName === 'ResumeAgentChatResponse') {
        return {
          data: {
            reply: '可以，先告诉我你的目标职位。',
            readyToGenerate: false,
          },
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      }
      return {
        data: responses.shift(),
        metadata: {
          provider: 'fake',
          model: 'fake-model',
          durationMs: 1,
          attempt: 1,
        },
      }
    },
  }
  return new ResumeTailoringAgent(llm)
}

it('round-trips reviewed resume versions over HTTP without replacing the original Run', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/v1/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobDescription: 'TypeScript backend engineer',
        candidate: { resume: candidate },
        preferences: { formats: ['yaml', 'html'] },
      }),
    })
    const created = (await response.json()) as { data: { id: string } }
    const path = `${baseUrl}/v1/runs/${created.data.id}`
    let ready = false
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const snapshot = (await (await fetch(path)).json()) as {
        data: { status: string }
      }
      if (snapshot.data.status === 'completed') {
        ready = true
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    expect(ready).toBe(true)
    const before = await (await fetch(path)).json()
    const draft = {
      ...candidate,
      content: {
        ...candidate.content,
        basics: {
          ...candidate.content.basics,
          summary: 'Reviewed TypeScript APIs.',
        },
      },
    }
    const request = {
      yaml: stringify(draft),
      confirmed: true,
      baseVersionId: 'generated',
      idempotencyKey: 'http-save',
    }
    const saved = await fetch(`${path}/versions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    })
    expect(saved.status).toBe(201)
    const version = (await saved.json()) as {
      data: {
        id: string
        kind: string
        variants: Array<{ artifacts: Array<{ format: string }> }>
      }
    }
    expect(version.data.kind).toBe('user')
    expect(
      version.data.variants[0].artifacts.map((artifact) => artifact.format)
    ).toEqual(expect.arrayContaining(['yaml', 'html']))
    const reopened = await (
      await fetch(`${path}/versions/${version.data.id}`)
    ).json()
    expect(reopened.data).toEqual(version.data)
    const list = (await (await fetch(`${path}/versions`)).json()) as {
      data: unknown[]
    }
    expect(list.data).toHaveLength(2)
    const after = await (await fetch(path)).json()
    expect(after.data).toEqual(before.data)
  })
}, 30_000)

async function withServer<T>(
  callback: (baseUrl: string) => Promise<T>,
  agent = fakeAgent(),
  runService?: ResumeAgentRunService
): Promise<T> {
  const server = createAgentApiServer({
    agent,
    ...(runService ? { runService } : {}),
  })
  await new Promise<void>((resolve) => server.listen(0, resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('Server did not start')
  }

  try {
    return await callback(`http://127.0.0.1:${address.port}`)
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((closeError) =>
        closeError ? reject(closeError) : resolve()
      )
    )
  }
}

describe('agent API', () => {
  it('accepts a chat message without requiring uploads', async () => {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/v1/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: '你好，我想做一份简历' }),
      })
      expect(response.status).toBe(200)
      await expect(response.json()).resolves.toMatchObject({
        data: {
          reply: '可以，先告诉我你的目标职位。',
          readyToGenerate: false,
        },
      })
    })
  })

  it('recovers a committed SQLite task when the local runtime starts', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'resume-agent-recovery-'))
    const databasePath = join(directory, 'runs.sqlite')
    const now = new Date(Date.now() - 1_000).toISOString()
    const store = await SqliteRunStore.open(databasePath)
    try {
      await store.createWithTask(
        {
          revision: 0,
          snapshot: {
            id: 'run-recovered-by-api',
            status: 'queued',
            createdAt: now,
            updatedAt: now,
          },
          request: {
            jobDescription:
              'We need a TypeScript Engineer to build reliable systems.',
            candidate: { resume: candidate },
          },
        },
        {
          id: 'run-recovered-by-api:prepare:0',
          runId: 'run-recovered-by-api',
          kind: 'prepare',
          createdAt: now,
        }
      )
    } finally {
      store.close()
    }

    const runtime = await startAgentApiServer({
      agent: fakeAgent(),
      env: {
        RESUME_AGENT_RUN_DB_PATH: databasePath,
        RESUME_AGENT_AUTH_MODE: 'disabled',
      },
      port: 0,
      logger: () => undefined,
    })
    try {
      expect(runtime.recoveredTasks).toBe(1)
      let status: string | undefined
      for (let attempt = 0; attempt < 20; attempt += 1) {
        await new Promise<void>((resolve) => setImmediate(resolve))
        const response = await fetch(
          `${runtime.url}/v1/runs/run-recovered-by-api`
        )
        const payload = (await response.json()) as {
          data?: { status?: string }
        }
        status = payload.data?.status
        if (status === 'completed') break
      }
      expect(status).toBe('completed')
    } finally {
      await runtime.close()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('persists runs across local API runtime restarts by default', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'resume-agent-api-'))
    const env = {
      RESUME_AGENT_RUN_DB_PATH: join(directory, 'runs.sqlite'),
      RESUME_AGENT_AUTH_MODE: 'disabled',
    }
    let firstRuntime:
      | Awaited<ReturnType<typeof startAgentApiServer>>
      | undefined
    let secondRuntime:
      | Awaited<ReturnType<typeof startAgentApiServer>>
      | undefined

    try {
      firstRuntime = await startAgentApiServer(
        {
          agent: fakeAgent(),
          env,
          port: 0,
          logger: () => undefined,
        },
        0
      )
      const createResponse = await fetch(`${firstRuntime.url}/v1/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobDescription:
            'We need a TypeScript Engineer to build reliable systems.',
          candidate: { resume: candidate },
        }),
      })
      const created = (await createResponse.json()) as {
        data?: { id?: string }
      }
      expect(createResponse.status).toBe(202)
      expect(created.data?.id).toBeTypeOf('string')

      let status: string | undefined
      for (let attempt = 0; attempt < 20 && created.data?.id; attempt += 1) {
        await new Promise<void>((resolve) => setImmediate(resolve))
        const response = await fetch(
          `${firstRuntime.url}/v1/runs/${created.data.id}`
        )
        const payload = (await response.json()) as {
          data?: { status?: string }
        }
        status = payload.data?.status
        if (status === 'completed') break
      }
      expect(status).toBe('completed')

      await firstRuntime.close()
      firstRuntime = undefined
      secondRuntime = await startAgentApiServer(
        {
          agent: fakeAgent(),
          env,
          port: 0,
          logger: () => undefined,
        },
        0
      )

      const restoredResponse = await fetch(
        `${secondRuntime.url}/v1/runs/${created.data?.id}`
      )
      const restored = (await restoredResponse.json()) as {
        data?: { status?: string; result?: { status?: string } }
      }
      expect(restoredResponse.status).toBe(200)
      expect(restored.data?.status).toBe('completed')
      expect(restored.data?.result?.status).toBe('completed')
    } finally {
      await firstRuntime?.close()
      await secondRuntime?.close()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('rejects a public deployment profile before creating configured SQLite state', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'yamlresume-public-guard-'))
    const runDatabasePath = join(directory, 'not-created', 'runs.sqlite')
    try {
      await expect(
        startAgentApiServer({
          agent: fakeAgent(),
          env: {
            RESUME_AGENT_DEPLOYMENT: 'public',
            RESUME_AGENT_RUN_DB_PATH: runDatabasePath,
          },
          port: 0,
        })
      ).rejects.toThrow('Public service configuration is invalid.')
      await expect(access(runDatabasePath)).rejects.toMatchObject({
        code: 'ENOENT',
      })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform === 'win32')(
    'repairs permissive POSIX SQLite artifacts when the local runtime reopens',
    async () => {
      const directory = await mkdtemp(
        join(tmpdir(), 'resume-agent-private-db-')
      )
      const databasePath = join(directory, 'private', 'runs.sqlite')
      const artifacts = [
        databasePath,
        `${databasePath}-wal`,
        `${databasePath}-shm`,
      ]
      let firstRuntime:
        | Awaited<ReturnType<typeof startAgentApiServer>>
        | undefined
      let secondRuntime:
        | Awaited<ReturnType<typeof startAgentApiServer>>
        | undefined

      try {
        const env = {
          RESUME_AGENT_AUTH_MODE: 'disabled',
          RESUME_AGENT_RUN_DB_PATH: databasePath,
        }
        firstRuntime = await startAgentApiServer({
          agent: fakeAgent(),
          env,
          port: 0,
          logger: () => undefined,
        })
        const response = await fetch(`${firstRuntime.url}/v1/runs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jobDescription: 'Synthetic local permission check.',
            candidate: { resume: candidate },
          }),
        })
        expect(response.status).toBe(202)
        await Promise.all(artifacts.map((path) => chmod(path, 0o644)))
        await firstRuntime.close()
        firstRuntime = undefined

        secondRuntime = await startAgentApiServer({
          agent: fakeAgent(),
          env,
          port: 0,
          logger: () => undefined,
        })

        await expect(
          Promise.all(
            artifacts.map(async (path) => (await stat(path)).mode & 0o777)
          )
        ).resolves.toEqual([0o600, 0o600, 0o600])
        expect((await stat(join(directory, 'private'))).mode & 0o777).toBe(
          0o700
        )
      } finally {
        await firstRuntime?.close()
        await secondRuntime?.close()
        await rm(directory, { recursive: true, force: true })
      }
    }
  )

  it('rejects invalid durable worker timing configuration before listening', async () => {
    let runtime: Awaited<ReturnType<typeof startAgentApiServer>> | undefined
    try {
      const outcome = await startAgentApiServer({
        agent: fakeAgent(),
        env: {
          RESUME_AGENT_AUTH_MODE: 'disabled',
          RESUME_AGENT_RUN_STORE: 'memory',
          RESUME_AGENT_TASK_LEASE_MS: 'not-a-number',
        },
        port: 0,
      }).then(
        (started) => {
          runtime = started
          return started
        },
        (error: unknown) => error
      )

      expect(outcome).toMatchObject({ code: 'invalid_configuration' })
    } finally {
      await runtime?.close()
    }
  })

  it('rejects an invalid task retry elapsed limit before listening', async () => {
    let runtime: Awaited<ReturnType<typeof startAgentApiServer>> | undefined
    try {
      const outcome = await startAgentApiServer({
        agent: fakeAgent(),
        env: {
          RESUME_AGENT_AUTH_MODE: 'disabled',
          RESUME_AGENT_RUN_STORE: 'memory',
          RESUME_AGENT_TASK_RETRY_ELAPSED_MS: '999',
        },
        port: 0,
      }).then(
        (started) => {
          runtime = started
          return started
        },
        (error: unknown) => error
      )

      expect(outcome).toMatchObject({ code: 'invalid_configuration' })
    } finally {
      await runtime?.close()
    }
  })

  it('announces semantic evidence matching only when it is switched on', async () => {
    async function runtimeOf(env: NodeJS.ProcessEnv) {
      const server = createAgentApiServer({ env })
      await new Promise<void>((resolve) => server.listen(0, resolve))
      const address = server.address()
      if (!address || typeof address === 'string') {
        throw new Error('Server did not start')
      }
      try {
        const response = await fetch(
          `http://127.0.0.1:${address.port}/v1/capabilities`
        )
        const payload = (await response.json()) as {
          data?: { runtime?: Record<string, unknown> }
        }
        return payload.data?.runtime ?? {}
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve()))
        )
      }
    }
    expect(await runtimeOf({})).not.toHaveProperty('semanticMatching')
    expect(
      await runtimeOf({ RESUME_AGENT_SEMANTIC_MATCHING: 'hash' })
    ).toMatchObject({ semanticMatching: 'hash' })
    expect(() =>
      createAgentApiServer({ env: { RESUME_AGENT_SEMANTIC_MATCHING: 'nope' } })
    ).toThrow()
  })

  it('stays discoverable without provider credentials and fails work safely', async () => {
    const server = createAgentApiServer({ env: {} })
    await new Promise<void>((resolve) => server.listen(0, resolve))
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Server did not start')
    }
    const baseUrl = `http://127.0.0.1:${address.port}`

    try {
      const healthResponse = await fetch(`${baseUrl}/healthz`)
      expect(healthResponse.status).toBe(200)

      const capabilitiesResponse = await fetch(`${baseUrl}/v1/capabilities`)
      const capabilitiesPayload = (await capabilitiesResponse.json()) as {
        data?: { runtime?: { providerConfigured?: boolean } }
      }
      expect(capabilitiesPayload.data?.runtime?.providerConfigured).toBe(false)
      expect(capabilitiesPayload.data?.endpoints?.chat).toBe('POST /v1/chat')
      expect(capabilitiesPayload.data?.input?.fileTypes).toContain(
        'application/rtf'
      )
      expect(capabilitiesPayload.data?.input?.fileTypes).toContain(
        'application/msword'
      )

      const request = {
        jobDescription:
          'We need a TypeScript Engineer to build reliable systems.',
        candidate: { resume: candidate },
      }
      const syncResponse = await fetch(`${baseUrl}/v1/tailor-resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      })
      const syncPayload = (await syncResponse.json()) as {
        error?: { code?: string; message?: string }
      }
      expect(syncResponse.status).toBe(503)
      expect(syncPayload.error).toEqual({
        code: 'llm_not_configured',
        message: 'LLM provider is not configured.',
      })

      const createResponse = await fetch(`${baseUrl}/v1/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      })
      const created = (await createResponse.json()) as {
        data?: { id?: string }
      }
      expect(createResponse.status).toBe(202)

      let run:
        | { status?: string; error?: { code?: string; message?: string } }
        | undefined
      for (let attempt = 0; attempt < 20 && created.data?.id; attempt += 1) {
        await new Promise<void>((resolve) => setImmediate(resolve))
        const runResponse = await fetch(`${baseUrl}/v1/runs/${created.data.id}`)
        const payload = (await runResponse.json()) as {
          data?: typeof run
        }
        run = payload.data
        if (run?.status === 'failed') break
      }
      expect(run).toMatchObject({
        status: 'failed',
        error: {
          code: 'llm_not_configured',
          message: 'LLM provider is not configured.',
        },
      })
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((closeError) =>
          closeError ? reject(closeError) : resolve()
        )
      )
    }
  })

  it('reports provider mode from the selected runtime client without guessing injected agents', async () => {
    async function providerModeOf(
      env: NodeJS.ProcessEnv,
      agent?: ResumeTailoringAgent
    ) {
      const server = createAgentApiServer({
        env,
        ...(agent ? { agent } : {}),
      })
      await new Promise<void>((resolve) => server.listen(0, resolve))
      const address = server.address()
      if (!address || typeof address === 'string') {
        throw new Error('Server did not start')
      }
      try {
        const response = await fetch(
          `http://127.0.0.1:${address.port}/v1/capabilities`
        )
        const payload = (await response.json()) as {
          data?: {
            runtime?: {
              providerConfigured?: boolean
              providerMode?: string
            }
          }
        }
        return payload.data?.runtime ?? {}
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve()))
        )
      }
    }

    expect(
      await providerModeOf({ RESUME_AGENT_LLM_PROVIDER: 'offline' })
    ).toMatchObject({ providerConfigured: true, providerMode: 'offline' })
    expect(await providerModeOf({})).toMatchObject({
      providerConfigured: false,
      providerMode: 'unconfigured',
    })
    expect(
      await providerModeOf({
        OPENAI_API_KEY: 'test-key',
        OPENAI_BASE_URL: 'https://llm.example/v1',
        OPENAI_MODEL: 'test-model',
      })
    ).toMatchObject({ providerConfigured: true, providerMode: 'model' })

    const injectedOfflineClient = new ResumeTailoringAgent(
      createOfflineLlmClient()
    )
    expect(
      await providerModeOf(
        { RESUME_AGENT_LLM_PROVIDER: 'offline' },
        injectedOfflineClient
      )
    ).not.toHaveProperty('providerMode')
  })

  it('preserves the selected provider mode through local runtime assembly', async () => {
    async function runtimeProviderModeOf(
      env: NodeJS.ProcessEnv,
      agent?: ResumeTailoringAgent
    ) {
      const runtime = await startAgentApiServer({
        env: {
          RESUME_AGENT_AUTH_MODE: 'disabled',
          RESUME_AGENT_RUN_STORE: 'memory',
          ...env,
        },
        port: 0,
        host: '127.0.0.1',
        ...(agent ? { agent } : {}),
      })
      try {
        const response = await fetch(`${runtime.url}/v1/capabilities`)
        const payload = (await response.json()) as {
          data?: {
            runtime?: {
              providerConfigured?: boolean
              providerMode?: string
            }
          }
        }
        return payload.data?.runtime ?? {}
      } finally {
        await runtime.close()
      }
    }

    expect(
      await runtimeProviderModeOf({ RESUME_AGENT_LLM_PROVIDER: 'offline' })
    ).toMatchObject({ providerConfigured: true, providerMode: 'offline' })
    expect(await runtimeProviderModeOf({})).toMatchObject({
      providerConfigured: false,
      providerMode: 'unconfigured',
    })
    expect(
      await runtimeProviderModeOf({
        OPENAI_API_KEY: 'test-key',
        OPENAI_BASE_URL: 'https://llm.example/v1',
        OPENAI_MODEL: 'test-model',
      })
    ).toMatchObject({ providerConfigured: true, providerMode: 'model' })

    const injectedOfflineClient = new ResumeTailoringAgent(
      createOfflineLlmClient()
    )
    expect(
      await runtimeProviderModeOf(
        { RESUME_AGENT_LLM_PROVIDER: 'offline' },
        injectedOfflineClient
      )
    ).not.toHaveProperty('providerMode')
  })

  it('documents backend capabilities for frontend clients', async () => {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/v1/capabilities`, {
        headers: { 'X-Request-Id': 'frontend-test' },
      })
      const payload = (await response.json()) as {
        data?: {
          endpoints?: { suggestRewrite?: string }
          input?: { fileTypes?: string[] }
          output?: {
            formats?: string[]
            styles?: unknown[]
            studentResumeTemplates?: Array<{ id: string; label: string }>
          }
        }
        meta?: { requestId?: string }
      }

      expect(response.status).toBe(200)
      expect(response.headers.get('x-request-id')).toBe('frontend-test')
      expect(payload.meta?.requestId).toBe('frontend-test')
      expect(payload.data?.input?.fileTypes).toContain(
        'application/vnd.oasis.opendocument.text'
      )
      expect(payload.data?.input?.fileTypes).toContain('application/msword')
      expect(payload.data?.endpoints?.suggestRewrite).toBe(
        'POST /v1/runs/:id/rewrite-suggestion'
      )
      expect(payload.data?.output?.formats).toContain('docx')
      expect(payload.data?.output?.formats).toContain('txt')
      expect(payload.data?.output?.formats).toContain('rtf')
      expect(payload.data?.output?.formats).toContain('odt')
      expect(payload.data?.output?.styles).toHaveLength(9)
      expect(payload.data?.output?.studentResumeTemplates).toEqual(
        expect.arrayContaining(
          ['rr-bronzor', 'rr-leafish', 'rr-pikachu'].map((id) =>
            expect.objectContaining({ id })
          )
        )
      )
      expect(payload.data?.output?.styles).toEqual(
        expect.arrayContaining(
          [
            'executive-serif',
            'creative-sidebar',
            'technical-compact',
            'editorial-modern',
          ].map((id) => expect.objectContaining({ id }))
        )
      )
    })
  })

  it('validates JSON requests and returns a tailored resume result', async () => {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/v1/tailor-resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobDescription:
            'We need a TypeScript Engineer to build reliable systems.',
          candidate: { resume: candidate },
        }),
      })
      const payload = (await response.json()) as {
        data?: { status: string; rendered?: { artifacts?: unknown[] } }
        meta?: { requestId?: string }
      }
      expect(response.status).toBe(200)
      expect(payload.data?.status).toBe('completed')
      expect(payload.data?.rendered?.artifacts).toHaveLength(5)
      expect(payload.meta?.requestId).toBe(response.headers.get('x-request-id'))
    })
  })

  it('accepts an ODT job file through the synchronous HTTP contract', async () => {
    const rendered = await renderResumeVariant(
      candidate as Parameters<typeof renderResumeVariant>[0],
      'ats-compact',
      { formats: ['odt'] }
    )
    const odt = rendered.artifacts.find((artifact) => artifact.format === 'odt')
    expect(odt?.encoding).toBe('base64')

    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/v1/tailor-resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobFiles: [
            {
              filename: 'role.odt',
              contentBase64: odt?.content,
            },
          ],
          candidate: { resume: candidate },
          preferences: { formats: ['yaml'] },
        }),
      })
      const payload = (await response.json()) as {
        data?: { status?: string; jobSpec?: { targetTitle?: string } }
      }

      expect(response.status).toBe(200)
      expect(payload.data?.status).toBe('completed')
      expect(payload.data?.jobSpec?.targetTitle).toBe('TypeScript Engineer')
    })
  })

  it('accepts an RTF job file through the synchronous HTTP contract', async () => {
    const rtf = Buffer.from(
      String.raw`{\rtf1\ansi\deff0\uc1 Platform Engineer\par Build reliable TypeScript platforms.}`
    )

    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/v1/tailor-resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobFiles: [
            {
              filename: 'role.rtf',
              contentBase64: rtf.toString('base64'),
            },
          ],
          candidate: { resume: candidate },
          preferences: { formats: ['yaml'] },
        }),
      })
      const payload = (await response.json()) as {
        data?: { status?: string; jobSpec?: { targetTitle?: string } }
      }

      expect(response.status).toBe(200)
      expect(payload.data?.status).toBe('completed')
      expect(payload.data?.jobSpec?.targetTitle).toBe('TypeScript Engineer')
    })
  })

  it('returns a private-safe HTTP error for a corrupted ODT upload', async () => {
    const privateMarker = 'PRIVATE_ODT_JOB_DETAIL_57326'
    const privateResume = {
      ...candidate,
      content: {
        ...candidate.content,
        basics: { ...candidate.content.basics, name: privateMarker },
      },
    }
    const rendered = await renderResumeVariant(
      privateResume as Parameters<typeof renderResumeVariant>[0],
      'ats-compact',
      { formats: ['odt'] }
    )
    const odt = rendered.artifacts.find((artifact) => artifact.format === 'odt')
    const corrupted = Buffer.from(odt?.content ?? '', 'base64')
    const markerOffset = corrupted.indexOf(privateMarker)
    expect(markerOffset).toBeGreaterThan(0)
    corrupted[markerOffset] = (corrupted[markerOffset] ?? 0) ^ 0x01

    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/v1/tailor-resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobFiles: [
            {
              filename: 'role.odt',
              contentBase64: corrupted.toString('base64'),
            },
          ],
          candidate: { resume: candidate },
        }),
      })
      const payload = (await response.json()) as {
        error?: { code?: string; message?: string }
      }

      expect(response.status).toBe(422)
      expect(payload.error).toEqual({
        code: 'corrupt_document',
        message: 'Document archive is invalid or unsupported.',
      })
      expect(JSON.stringify(payload)).not.toContain(privateMarker)
    })
  })

  it('returns a stable input error when uploaded content contradicts its type', async () => {
    const privateMarker = 'PRIVATE_CANDIDATE_DETAIL_72891'

    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/v1/tailor-resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobDescription:
            'We need a TypeScript Engineer to build reliable systems.',
          candidate: {
            files: [
              {
                filename: 'candidate.txt',
                mediaType: 'text/plain',
                contentBase64: Buffer.from(
                  `%PDF-1.7\n${privateMarker}`,
                  'utf8'
                ).toString('base64'),
              },
            ],
          },
        }),
      })
      const payload = (await response.json()) as {
        error?: { code?: string; message?: string }
      }

      expect(response.status).toBe(422)
      expect(payload.error).toEqual({
        code: 'file_type_mismatch',
        message: 'File type does not match its content.',
      })
      expect(JSON.stringify(payload)).not.toContain(privateMarker)
    })
  })

  it('delivers a requested ODT package through the HTTP contract', async () => {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/v1/tailor-resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobDescription:
            'We need a TypeScript Engineer to build reliable systems.',
          candidate: { resume: candidate },
          preferences: { formats: ['odt'] },
        }),
      })
      const payload = (await response.json()) as {
        data?: {
          rendered?: {
            artifacts?: Array<{
              format?: string
              filename?: string
              mediaType?: string
              encoding?: string
              content?: string
              sizeBytes?: number
            }>
          }
        }
      }

      expect(response.status).toBe(200)
      const artifact = payload.data?.rendered?.artifacts?.[0]
      expect(artifact).toMatchObject({
        format: 'odt',
        filename: 'resume-ats-compact.odt',
        mediaType: 'application/vnd.oasis.opendocument.text',
        encoding: 'base64',
      })
      const decoded = Buffer.from(artifact?.content ?? '', 'base64')
      expect(decoded.subarray(0, 4)).toEqual(Buffer.from('PK\u0003\u0004'))
      expect(decoded.includes(Buffer.from('META-INF/manifest.xml'))).toBe(true)
      expect(decoded.includes(Buffer.from('content.xml'))).toBe(true)
      expect(artifact?.sizeBytes).toBe(decoded.byteLength)
    })
  })

  it('creates an asynchronous run and exposes its terminal result', async () => {
    await withServer(async (baseUrl) => {
      const createdResponse = await fetch(`${baseUrl}/v1/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobDescription:
            'We need a TypeScript Engineer to build reliable systems.',
          candidate: { resume: candidate },
        }),
      })
      const createdPayload = (await createdResponse.json()) as {
        data?: { id?: string; status?: string }
      }

      expect(createdResponse.status).toBe(202)
      expect(createdPayload.data?.id).toBeTypeOf('string')
      expect(createdPayload.data?.status).toBe('queued')

      const runId = createdPayload.data?.id
      let terminalPayload:
        | { data?: { status?: string; result?: { status?: string } } }
        | undefined
      for (let attempt = 0; attempt < 20 && runId; attempt += 1) {
        const runResponse = await fetch(`${baseUrl}/v1/runs/${runId}`)
        terminalPayload = (await runResponse.json()) as {
          data?: { status?: string; result?: { status?: string } }
        }
        if (terminalPayload.data?.status === 'completed') break
      }

      expect(terminalPayload?.data?.status).toBe('completed')
      expect(terminalPayload?.data?.result?.status).toBe('completed')
    })
  })

  it('accepts a structured answer and resumes a paused run', async () => {
    const tasks: Array<() => Promise<void>> = []
    let modelCalls = 0
    const llm: LlmClient = {
      async completeJson<T>() {
        modelCalls += 1
        const data =
          modelCalls === 1
            ? {
                resume: candidate,
                sourceArtifactIds: ['candidate-source'],
                questions: [
                  {
                    field: 'content.basics.name',
                    question: 'What is your full name?',
                    reason: 'The source did not contain a reliable name.',
                    severity: 'blocking',
                  },
                ],
                warnings: [],
              }
            : modelCalls === 2
              ? {
                  targetTitle: 'TypeScript Engineer',
                  seniority: 'junior',
                  summary: 'TypeScript engineer',
                  requirements: [],
                  keywords: [],
                }
              : {
                  resume: candidate,
                  selectedEvidenceIds: [],
                  questions: [],
                  notes: [],
                }
        return {
          data: data as T,
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const agent = new ResumeTailoringAgent(llm)
    const runService = new ResumeAgentRunService(agent, {
      idFactory: () => 'run-answer-api',
      schedule: (task) => tasks.push(task),
    })

    await withServer(
      async (baseUrl) => {
        await fetch(`${baseUrl}/v1/runs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jobDescription:
              'We need a TypeScript Engineer to build reliable systems.',
            candidate: {
              resume: candidate,
              files: [
                {
                  id: 'candidate-source',
                  filename: 'candidate.txt',
                  text: 'Candidate profile.',
                },
              ],
            },
          }),
        })
        await tasks[0]?.()
        const pending = await runService.get('run-answer-api')
        const interactionId = pending?.interactions?.[0]?.id
        if (!interactionId) throw new Error('Run is not waiting for input')

        const invalidResponse = await fetch(
          `${baseUrl}/v1/runs/run-answer-api/answers`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              interactionId,
              idempotencyKey: 'answer-api-empty',
              value: '   ',
            }),
          }
        )
        const invalidPayload = (await invalidResponse.json()) as {
          error?: { code?: string }
        }
        expect(invalidResponse.status).toBe(400)
        expect(invalidPayload.error?.code).toBe('invalid_answer')
        expect(tasks).toHaveLength(1)

        const response = await fetch(
          `${baseUrl}/v1/runs/run-answer-api/answers`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              interactionId,
              idempotencyKey: 'answer-api-1',
              value: 'Ada Lovelace',
            }),
          }
        )
        const payload = (await response.json()) as {
          data?: { status?: string; interactions?: unknown }
        }

        expect(response.status).toBe(202)
        expect(payload.data?.status).toBe('analyzing_jd')
        expect(payload.data?.interactions).toBeUndefined()
        expect(tasks).toHaveLength(2)
      },
      agent,
      runService
    )
  })

  it('accepts a file answer as multipart and re-ingests the uploaded binary', async () => {
    // The `file` control cannot be answered with JSON alone: the answer
    // references uploaded files, so the binaries ride along in the same
    // multipart request as the answer body.
    const tasks: Array<() => Promise<void>> = []
    let modelCalls = 0
    const llm: LlmClient = {
      async completeJson<T>() {
        modelCalls += 1
        const data =
          modelCalls === 1
            ? {
                resume: candidate,
                sourceArtifactIds: ['candidate-source'],
                questions: [
                  {
                    field: 'content.basics.name',
                    question: 'Which file contains your full legal name?',
                    reason: 'The extracted material never stated it.',
                    severity: 'blocking',
                    control: {
                      type: 'file',
                      acceptedMediaTypes: ['text/plain'],
                      maxFiles: 1,
                    },
                  },
                ],
                warnings: [],
              }
            : modelCalls === 2
              ? {
                  resume: {
                    ...candidate,
                    content: {
                      ...candidate.content,
                      basics: {
                        ...candidate.content.basics,
                        name: 'Ada Lovelace',
                      },
                    },
                  },
                  sourceArtifactIds: ['candidate-source', 'answer-file-1'],
                  questions: [],
                  warnings: [],
                }
              : {
                  targetTitle: 'TypeScript Engineer',
                  seniority: 'junior',
                  summary: 'TypeScript engineer',
                  requirements: [],
                  keywords: [],
                }
        return {
          data: data as T,
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const agent = new ResumeTailoringAgent(llm)
    const runService = new ResumeAgentRunService(agent, {
      idFactory: () => 'run-file-answer-api',
      schedule: (task) => tasks.push(task),
    })

    await withServer(
      async (baseUrl) => {
        await fetch(`${baseUrl}/v1/runs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jobDescription:
              'We need a TypeScript Engineer to build reliable systems.',
            candidate: {
              files: [
                {
                  id: 'candidate-source',
                  filename: 'candidate.txt',
                  text: 'Candidate profile without a legal name.',
                },
              ],
            },
          }),
        })
        await tasks[0]?.()
        const pending = await runService.get('run-file-answer-api')
        const interactionId = pending?.interactions?.[0]?.id
        if (!interactionId) throw new Error('Run is not waiting for input')

        const form = new FormData()
        form.set(
          'answer',
          JSON.stringify({
            interactionId,
            idempotencyKey: 'answer-file-1',
            value: [{ fileId: 'answer-file-1', mediaType: 'text/plain' }],
          })
        )
        form.append(
          'file:answer-file-1',
          new Blob(['My full legal name is Ada Lovelace.'], {
            type: 'text/plain',
          }),
          'legal-name.txt'
        )

        const response = await fetch(
          `${baseUrl}/v1/runs/run-file-answer-api/answers`,
          {
            method: 'POST',
            body: form,
          }
        )
        const payload = (await response.json()) as {
          data?: { status?: string }
          error?: { code?: string }
        }

        expect(response.status).toBe(202)
        expect(payload.data?.status).toBe('analyzing_jd')
        expect(tasks).toHaveLength(2)
      },
      agent,
      runService
    )
  })

  it('rejects a multipart file answer whose reference has no upload', async () => {
    const tasks: Array<() => Promise<void>> = []
    const llm: LlmClient = {
      async completeJson<T>() {
        return {
          data: {
            resume: candidate,
            sourceArtifactIds: [],
            questions: [
              {
                field: 'content.basics.name',
                question: 'Which file contains your full legal name?',
                reason: 'The extracted material never stated it.',
                severity: 'blocking',
                control: {
                  type: 'file',
                  acceptedMediaTypes: ['text/plain'],
                  maxFiles: 1,
                },
              },
            ],
            warnings: [],
          } as T,
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const agent = new ResumeTailoringAgent(llm)
    const runService = new ResumeAgentRunService(agent, {
      idFactory: () => 'run-file-missing-api',
      schedule: (task) => tasks.push(task),
    })

    await withServer(
      async (baseUrl) => {
        await fetch(`${baseUrl}/v1/runs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jobDescription:
              'We need a TypeScript Engineer to build reliable systems.',
            candidate: {
              files: [
                {
                  id: 'candidate-source',
                  filename: 'candidate.txt',
                  text: 'Candidate profile.',
                },
              ],
            },
          }),
        })
        await tasks[0]?.()
        const pending = await runService.get('run-file-missing-api')
        const interactionId = pending?.interactions?.[0]?.id
        if (!interactionId) throw new Error('Run is not waiting for input')

        const form = new FormData()
        form.set(
          'answer',
          JSON.stringify({
            interactionId,
            idempotencyKey: 'answer-missing-1',
            value: [{ fileId: 'never-uploaded', mediaType: 'text/plain' }],
          })
        )

        const response = await fetch(
          `${baseUrl}/v1/runs/run-file-missing-api/answers`,
          {
            method: 'POST',
            body: form,
          }
        )
        const payload = (await response.json()) as {
          error?: { code?: string }
        }
        expect(response.status).toBe(400)
        expect(payload.error?.code).toBe('invalid_answer')
        // The run is untouched: still waiting for the same question.
        const paused = await runService.get('run-file-missing-api')
        expect(paused?.status).toBe('needs_input')
        expect(tasks).toHaveLength(1)
      },
      agent,
      runService
    )
  })

  it('returns stable validation and not-found errors for answers', async () => {
    await withServer(async (baseUrl) => {
      const invalidResponse = await fetch(
        `${baseUrl}/v1/runs/missing-run/answers`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        }
      )
      const invalidPayload = (await invalidResponse.json()) as {
        error?: { code?: string }
      }
      expect(invalidResponse.status).toBe(400)
      expect(invalidPayload.error?.code).toBe('invalid_answer')

      const missingResponse = await fetch(
        `${baseUrl}/v1/runs/missing-run/answers`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            interactionId: 'question:000000000000',
            idempotencyKey: 'missing-run-answer',
            value: 'Ada Lovelace',
          }),
        }
      )
      const missingPayload = (await missingResponse.json()) as {
        error?: { code?: string }
      }
      expect(missingResponse.status).toBe(404)
      expect(missingPayload.error?.code).toBe('run_not_found')
    })
  })

  it('returns a conflict when a run is not waiting for input', async () => {
    const tasks: Array<() => Promise<void>> = []
    const agent = fakeAgent()
    const runService = new ResumeAgentRunService(agent, {
      idFactory: () => 'run-not-waiting',
      schedule: (task) => tasks.push(task),
    })
    await runService.start({
      jobDescription:
        'We need a TypeScript Engineer to build reliable systems.',
      candidate: { resume: candidate },
    })

    await withServer(
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/v1/runs/run-not-waiting/answers`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              interactionId: 'question:000000000000',
              idempotencyKey: 'wrong-state-answer',
              value: 'Ada Lovelace',
            }),
          }
        )
        const payload = (await response.json()) as {
          error?: { code?: string }
        }

        expect(response.status).toBe(409)
        expect(payload.error?.code).toBe('run_not_waiting_for_input')
        expect(tasks).toHaveLength(1)
      },
      agent,
      runService
    )
  })

  it('returns a stable not-found error for an unknown run', async () => {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/v1/runs/run-that-does-not-exist`)
      const payload = (await response.json()) as {
        error?: { code?: string; message?: string }
      }

      expect(response.status).toBe(404)
      expect(payload.error).toEqual({
        code: 'run_not_found',
        message: 'Run not found',
      })
    })
  })

  it('accepts multipart job files for browser uploads', async () => {
    await withServer(async (baseUrl) => {
      const form = new FormData()
      form.set('candidate', JSON.stringify({ resume: candidate }))
      form.append(
        'jobFiles',
        new Blob(['TypeScript Engineer role building reliable API systems.'], {
          type: 'text/plain',
        }),
        'job.txt'
      )

      const response = await fetch(`${baseUrl}/v1/tailor-resume`, {
        method: 'POST',
        body: form,
      })
      const payload = (await response.json()) as {
        data?: { status?: string }
      }

      expect(response.status).toBe(200)
      expect(payload.data?.status).toBe('completed')
    })
  })

  it('preserves a valid YAMLResume uploaded as a candidate file', async () => {
    const offlineAgent = new ResumeTailoringAgent(createOfflineLlmClient())

    await withServer(async (baseUrl) => {
      const form = new FormData()
      form.set(
        'jobDescription',
        'We need a TypeScript Engineer to build reliable API systems.'
      )
      form.set('preferences', JSON.stringify({ formats: ['yaml'] }))
      form.append(
        'candidateFiles',
        new Blob(
          [
            [
              'content:',
              '  basics:',
              '    name: Ada Lovelace',
              '    email: ada@example.com',
              '  education: []',
              'layouts:',
              '  - engine: html',
              '    template: calm',
            ].join('\n'),
          ],
          { type: 'application/yaml' }
        ),
        'resume.yml'
      )

      const response = await fetch(`${baseUrl}/v1/tailor-resume`, {
        method: 'POST',
        body: form,
      })
      const payload = (await response.json()) as {
        data?: { resume?: { content?: { basics?: { name?: string } } } }
      }

      expect(response.status).toBe(200)
      expect(payload.data?.resume?.content?.basics?.name).toBe('Ada Lovelace')
    }, offlineAgent)
  })

  it('preserves a valid JSON YAMLResume uploaded as a candidate file', async () => {
    const offlineAgent = new ResumeTailoringAgent(createOfflineLlmClient())

    await withServer(async (baseUrl) => {
      const form = new FormData()
      form.set(
        'jobDescription',
        'We need a TypeScript Engineer to build reliable API systems.'
      )
      form.set('preferences', JSON.stringify({ formats: ['yaml'] }))
      form.append(
        'candidateFiles',
        new Blob([JSON.stringify(candidate)], { type: 'application/json' }),
        'resume.json'
      )

      const response = await fetch(`${baseUrl}/v1/tailor-resume`, {
        method: 'POST',
        body: form,
      })
      const payload = (await response.json()) as {
        data?: { resume?: { content?: { basics?: { name?: string } } } }
      }

      expect(response.status).toBe(200)
      expect(payload.data?.resume?.content?.basics?.name).toBe('Ada Lovelace')
    }, offlineAgent)
  })

  it('asks about a contradiction between two multipart text materials', async () => {
    const tasks: Array<() => Promise<void>> = []
    const llm: LlmClient = {
      async completeJson<T>() {
        return {
          data: {
            resume: {
              ...candidate,
              content: {
                ...candidate.content,
                basics: {
                  ...candidate.content.basics,
                  phone: '+44 20 7946 0001',
                },
              },
            },
            artifactResumes: [
              {
                artifactId: 'notes-a.txt',
                resume: {
                  content: {
                    basics: {
                      name: 'Ada Lovelace',
                      phone: '+44 20 7946 0001',
                    },
                    education: [],
                  },
                  layouts: [{ engine: 'latex', template: 'jake' }],
                },
              },
              {
                artifactId: 'notes-b.txt',
                resume: {
                  content: {
                    basics: {
                      name: 'Ada Lovelace',
                      phone: '+44 20 7946 0002',
                    },
                    education: [],
                  },
                  layouts: [{ engine: 'latex', template: 'jake' }],
                },
              },
            ],
            sourceArtifactIds: ['notes-a.txt', 'notes-b.txt'],
            questions: [],
            warnings: [],
          } as T,
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const agent = new ResumeTailoringAgent(llm)
    const runService = new ResumeAgentRunService(agent, {
      idFactory: () => 'run-multipart-conflict',
      schedule: (task) => tasks.push(task),
    })

    await withServer(
      async (baseUrl) => {
        const form = new FormData()
        form.set('jobDescription', 'We need a TypeScript Engineer.')
        form.append(
          'candidateFiles',
          new Blob(['Ada Lovelace can be reached on +44 20 7946 0001.'], {
            type: 'text/plain',
          }),
          'notes-a.txt'
        )
        form.append(
          'candidateFiles',
          new Blob(['Ada Lovelace can be reached on +44 20 7946 0002.'], {
            type: 'text/plain',
          }),
          'notes-b.txt'
        )

        const create = await fetch(`${baseUrl}/v1/runs`, {
          method: 'POST',
          body: form,
        })
        expect(create.status).toBe(202)
        await tasks[0]?.()

        const pausedResponse = await fetch(
          `${baseUrl}/v1/runs/run-multipart-conflict`
        )
        const paused = (await pausedResponse.json()) as {
          data?: {
            status?: string
            interactions?: Array<{
              id?: string
              field?: string
              control?: { type?: string }
            }>
          }
        }
        expect(paused.data?.status).toBe('needs_input')
        const interaction = paused.data?.interactions?.[0]
        expect(interaction?.field).toBe('content.basics.phone')
        expect(interaction?.id).toMatch(
          /^conflict:content\.basics\.phone:[0-9a-f]{12}$/
        )
        expect(interaction?.control?.type).toBe('single_choice')

        const answer = await fetch(
          `${baseUrl}/v1/runs/run-multipart-conflict/answers`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              interactionId: interaction?.id,
              idempotencyKey: 'multipart-conflict-answer',
              value: '+44 20 7946 0002',
            }),
          }
        )
        const answered = (await answer.json()) as {
          data?: { status?: string }
        }
        expect(answer.status).toBe(202)
        expect(answered.data?.status).toBe('analyzing_jd')
      },
      agent,
      runService
    )
  })

  it('accepts a real legacy Word document through the multipart contract', async () => {
    const fixture = await readFile(
      new URL(
        '../../resume-agent/src/input/fixtures/legacy-word-test.doc',
        import.meta.url
      )
    )

    await withServer(async (baseUrl) => {
      const form = new FormData()
      form.set('candidate', JSON.stringify({ resume: candidate }))
      form.append(
        'jobFiles',
        new Blob([fixture], { type: 'application/msword' }),
        'job.doc'
      )

      const response = await fetch(`${baseUrl}/v1/tailor-resume`, {
        method: 'POST',
        body: form,
      })
      const payload = (await response.json()) as {
        data?: { status?: string }
      }

      expect(response.status).toBe(200)
      expect(payload.data?.status).toBe('completed')
    })
  })

  it('returns structured validation details for malformed requests', async () => {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/v1/tailor-resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const payload = (await response.json()) as {
        error?: { code: string; details?: Array<{ path?: string }> }
      }
      expect(response.status).toBe(400)
      expect(payload.error?.code).toBe('invalid_request')
      expect(payload.error?.details?.length).toBeGreaterThan(0)
    })
  })

  it('rejects unsupported request content types', async () => {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/v1/tailor-resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/xml' },
        body: '<resume />',
      })
      const payload = (await response.json()) as {
        error?: { code?: string }
      }

      expect(response.status).toBe(415)
      expect(payload.error?.code).toBe('invalid_request')
    })
  })

  it('returns a safe domain error when structured-output repair is exhausted', async () => {
    const llm: LlmClient = {
      async completeJson() {
        return {
          data: { privateValue: 'sensitive-model-output' },
          metadata: {
            provider: 'fake',
            model: 'fake-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const agent = new ResumeTailoringAgent(llm)

    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/v1/tailor-resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobDescription:
            'Secret Company needs a TypeScript Engineer for private systems.',
          candidate: { resume: candidate },
        }),
      })
      const responseText = await response.text()
      const payload = JSON.parse(responseText) as {
        error?: { code?: string }
      }

      expect(response.status).toBe(502)
      expect(payload.error?.code).toBe('structured_output_validation_failed')
      expect(responseText).not.toContain('Secret Company')
      expect(responseText).not.toContain('sensitive-model-output')
    }, agent)
  })

  it('exposes only a stable validation stage for provider-produced resume errors', async () => {
    const agent = {
      async run() {
        throw new CandidateValidationError(
          'Candidate resume does not match YAMLResume schema (content)',
          'candidate_normalization'
        )
      },
    } as unknown as ResumeTailoringAgent

    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/v1/tailor-resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobDescription:
            'Secret Company needs a TypeScript Engineer for private systems.',
          candidate: { resume: candidate },
        }),
      })
      const responseText = await response.text()
      const payload = JSON.parse(responseText) as {
        error?: { code?: string; stage?: string; message?: string }
      }

      expect(response.status).toBe(422)
      expect(payload.error).toMatchObject({
        code: 'agent_validation_failed',
        stage: 'candidate_normalization',
      })
      expect(responseText).not.toContain('Secret Company')
      expect(responseText).not.toContain('private systems')
    }, agent)
  })
})
