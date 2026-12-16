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
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createEmptyStudentResumeDraft } from '@yamlresume/resume-agent'
import { afterEach, describe, expect, it } from 'vitest'

import { SqliteLocalJobStore } from './job-store'
import { startAgentApiServer } from './server'

const servers: Server[] = []
const directories: string[] = []
const runtimes: Array<{ close(): Promise<void> }> = []

async function listen(server: Server): Promise<string> {
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('Server did not start')
  }
  return `http://127.0.0.1:${address.port}`
}

async function request(baseUrl: string, path: string, body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    ...(body === undefined
      ? {}
      : {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
  })
  return {
    response,
    payload: (await response.json()) as {
      data?: Record<string, unknown>
      error?: { code?: string; message?: string }
    },
  }
}

afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((runtime) => runtime.close()))
  await Promise.all(
    servers
      .splice(0)
      .map(
        (server) =>
          new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve()))
          )
      )
  )
  while (directories.length) {
    const directory = directories.pop()
    if (directory) await rm(directory, { recursive: true, force: true })
  }
})

describe('real runtime Career Assistant HTTP path', () => {
  it('uses the configured OpenAI-compatible client for a model-selected read-only action', async () => {
    const mockResponses: unknown[] = [
      {
        kind: 'tool',
        tool: 'analyze_job',
        purpose: '提取岗位的主要要求',
      },
      {
        targetTitle: 'Synthetic Intern',
        seniority: 'intern',
        company: 'Synthetic Lab',
        summary: 'A synthetic internship role for an isolated API test.',
        requirements: [
          {
            id: 'req-typescript',
            text: 'Use TypeScript for frontend development',
            keywords: ['TypeScript'],
            importance: 'must-have',
            category: 'technical',
          },
        ],
        keywords: ['TypeScript'],
      },
      { kind: 'final', reply: '岗位分析完成，要求使用 TypeScript。' },
    ]
    const llmRequests: Array<{
      messages?: Array<{ role: string; content: string }>
    }> = []
    const llmServer = createServer(async (request, response) => {
      let raw = ''
      for await (const chunk of request) raw += chunk.toString()
      const body = JSON.parse(raw) as {
        messages?: Array<{ role: string; content: string }>
      }
      llmRequests.push(body)
      const data = mockResponses.shift()
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(
        JSON.stringify({
          id: 'synthetic-completion',
          model: 'synthetic-job-agent',
          choices: [{ message: { content: JSON.stringify(data) } }],
          usage: { prompt_tokens: 20, completion_tokens: 10 },
        })
      )
    })
    const llmBaseUrl = await listen(llmServer)
    const directory = await mkdtemp(join(tmpdir(), 'assistant-runtime-http-'))
    directories.push(directory)
    const databasePath = join(directory, 'assistant.sqlite')
    const runtime = await startAgentApiServer({
      port: 0,
      host: '127.0.0.1',
      env: {
        RESUME_AGENT_AUTH_MODE: 'disabled',
        RESUME_AGENT_LLM_PROVIDER: 'openai-compatible',
        RESUME_AGENT_RUN_STORE: 'sqlite',
        RESUME_AGENT_RUN_DB_PATH: databasePath,
        RESUME_AGENT_STUDENT_RESUME_DB_PATH: databasePath,
        OPENAI_API_KEY: 'synthetic-test-key',
        OPENAI_BASE_URL: `${llmBaseUrl}/v1`,
        OPENAI_MODEL: 'synthetic-job-agent',
      },
    })
    runtimes.push(runtime)

    const draft = createEmptyStudentResumeDraft()
    draft.basics.name = 'Synthetic Applicant'
    const resumeWrite = await fetch(`${runtime.url}/v1/resumes/current`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft, expectedRevision: 0 }),
    })
    expect(resumeWrite.status).toBe(200)
    const resume = (await resumeWrite.json()).data

    const jobId = crypto.randomUUID()
    const jobWrite = await request(runtime.url, '/v1/jobs', {
      id: jobId,
      job: {
        title: 'Synthetic Intern',
        company: 'Synthetic Lab',
        location: '',
        sourceUrl: '',
        jobDescription:
          'Synthetic internship requiring TypeScript frontend development.',
        status: 'saved',
        notes: '',
        appliedOn: null,
        nextActionOn: null,
      },
    })
    expect(jobWrite.response.status).toBe(201)

    const message = await request(
      runtime.url,
      `/v1/jobs/${jobId}/assistant/messages`,
      {
        idempotencyKey: crypto.randomUUID(),
        message: '分析岗位要求。',
        expectedRevision: 0,
        expectedSessionId: null,
      }
    )
    expect(message.response.status).toBe(202)
    const sessionId = (message.payload.data?.session as { id: string }).id
    let session: {
      turns: Array<{
        status: string
        steps: Array<{ tool: string; result?: { kind: string } }>
      }>
    } | null = null
    for (let attempt = 0; attempt < 100; attempt++) {
      const read = await request(runtime.url, `/v1/jobs/${jobId}/assistant`)
      session = read.payload.data?.session as typeof session
      if (session?.turns[0]?.status === 'completed') break
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(session?.turns[0]).toMatchObject({
      status: 'completed',
      steps: [{ tool: 'analyze_job', result: { kind: 'job_analysis' } }],
    })
    expect(llmRequests).toHaveLength(3)
    expect(mockResponses).toHaveLength(0)
    expect(sessionId).toBeTruthy()
    expect(resume.id).toBeTruthy()
    const job = (await request(runtime.url, `/v1/jobs/${jobId}`)).payload.data
      ?.job as {
      runs: unknown[]
    }
    expect(job.runs).toHaveLength(0)
  })

  it('awaits active-turn interruption before closing owned local stores', async () => {
    let announceModelCall: () => void = () => undefined
    const modelCallStarted = new Promise<void>((resolve) => {
      announceModelCall = resolve
    })
    const llmServer = createServer((_request, response) => {
      announceModelCall()
      response.on('close', () => undefined)
    })
    const llmBaseUrl = await listen(llmServer)
    const directory = await mkdtemp(join(tmpdir(), 'assistant-close-http-'))
    directories.push(directory)
    const databasePath = join(directory, 'assistant.sqlite')
    const runtime = await startAgentApiServer({
      port: 0,
      host: '127.0.0.1',
      env: {
        RESUME_AGENT_AUTH_MODE: 'disabled',
        RESUME_AGENT_LLM_PROVIDER: 'openai-compatible',
        RESUME_AGENT_RUN_STORE: 'sqlite',
        RESUME_AGENT_RUN_DB_PATH: databasePath,
        RESUME_AGENT_STUDENT_RESUME_DB_PATH: databasePath,
        OPENAI_API_KEY: 'synthetic-test-key',
        OPENAI_BASE_URL: `${llmBaseUrl}/v1`,
        OPENAI_MODEL: 'synthetic-job-agent',
      },
    })
    runtimes.push(runtime)
    const jobId = crypto.randomUUID()
    const created = await request(runtime.url, '/v1/jobs', {
      id: jobId,
      job: {
        title: 'Synthetic Intern',
        company: 'Synthetic Lab',
        location: '',
        sourceUrl: '',
        jobDescription: 'A synthetic role used to verify graceful shutdown.',
        status: 'saved',
        notes: '',
        appliedOn: null,
        nextActionOn: null,
      },
    })
    expect(created.response.status).toBe(201)
    const message = await request(
      runtime.url,
      `/v1/jobs/${jobId}/assistant/messages`,
      {
        idempotencyKey: crypto.randomUUID(),
        message: '分析岗位要求。',
        expectedRevision: 0,
        expectedSessionId: null,
      }
    )
    expect(message.response.status).toBe(202)
    await modelCallStarted

    await runtime.close()
    const jobs = await SqliteLocalJobStore.open(databasePath)
    try {
      const storedSession = await jobs.getAssistantSession('local', jobId)
      expect(storedSession).not.toBeNull()
      if (!storedSession) throw new Error('Assistant session was not persisted')
      const session = JSON.parse(storedSession.payload) as {
        turns: Array<{ id: string; status: string }>
      }
      expect(session.turns[0]?.status).toBe('interrupted')
      expect(
        await jobs.getAssistantTurn(
          'local',
          jobId,
          storedSession.id,
          session.turns[0]?.id ?? ''
        )
      ).toMatchObject({ state: 'interrupted' })
    } finally {
      jobs.close()
    }
  })
})
