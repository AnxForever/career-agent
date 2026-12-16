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
  InMemoryRunStore,
  type LlmClient,
  ResumeAgentRunService,
  ResumeTailoringAgent,
} from '@yamlresume/resume-agent'
import { afterEach, describe, expect, it } from 'vitest'

import { createAgentApiServer } from './server'
import { InMemoryStudentResumeDocumentStore } from './student-resume-store'

const servers: Server[] = []

interface AssistantHttpStep {
  tool: string
  status: string
  result?: {
    kind: string
    runId?: string
    resumeId?: string
    resumeRevision?: number
  }
}

interface AssistantHttpTurn {
  id: string
  idempotencyKey: string
  message: string
  status: string
  steps: AssistantHttpStep[]
}

interface AssistantHttpSession {
  revision: number
  turns: AssistantHttpTurn[]
}

async function withLocalServer<T>(callback: (baseUrl: string) => Promise<T>) {
  const server = createAgentApiServer({
    agent: new ResumeTailoringAgent(createOfflineLlmClient()),
    runtime: { providerMode: 'offline' },
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('Server did not start')
  }
  return callback(`http://127.0.0.1:${address.port}`)
}

afterEach(async () => {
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
})

describe('job assistant API', () => {
  it('returns a persistent per-job session slot without starting model work on GET', async () => {
    await withLocalServer(async (baseUrl) => {
      const jobId = randomUUID()
      const created = await fetch(`${baseUrl}/v1/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: jobId,
          job: {
            title: 'Synthetic Intern',
            company: 'Synthetic Lab',
            location: '',
            sourceUrl: '',
            jobDescription: 'A synthetic internship for assistant API testing.',
            status: 'saved',
            notes: '',
            appliedOn: null,
            nextActionOn: null,
          },
        }),
      })
      expect(created.status).toBe(201)

      const assistant = await fetch(`${baseUrl}/v1/jobs/${jobId}/assistant`)
      expect(assistant.status).toBe(200)
      expect(await assistant.json()).toMatchObject({
        data: { session: null, mode: 'offline' },
      })
    })
  })

  it('stores one user turn and replays an identical idempotency key', async () => {
    await withLocalServer(async (baseUrl) => {
      const jobId = randomUUID()
      await fetch(`${baseUrl}/v1/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: jobId,
          job: {
            title: 'Synthetic Intern',
            company: 'Synthetic Lab',
            location: '',
            sourceUrl: '',
            jobDescription: 'A synthetic internship for assistant API testing.',
            status: 'saved',
            notes: '',
            appliedOn: null,
            nextActionOn: null,
          },
        }),
      })
      const body = {
        idempotencyKey: 'assistant-message-key-1',
        message: '请分析这个岗位，并告诉我需要确认哪些信息。',
        expectedRevision: 0,
        expectedSessionId: null,
      }
      const send = () =>
        fetch(`${baseUrl}/v1/jobs/${jobId}/assistant/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      const first = await send()
      expect(first.status).toBe(202)
      const firstSession = (await first.json()).data.session
      expect(firstSession.turns).toHaveLength(1)
      expect(firstSession.turns[0]).toMatchObject({
        idempotencyKey: body.idempotencyKey,
        message: body.message,
      })

      const duplicate = await send()
      expect(duplicate.status).toBe(202)
      const duplicateSession = (await duplicate.json()).data.session
      expect(duplicateSession.turns).toHaveLength(1)
      expect(duplicateSession.turns[0].id).toBe(firstSession.turns[0].id)
    })
  })

  it('lets the model propose tailoring but starts the Job Run only after approval', async () => {
    const resumeStore = new InMemoryStudentResumeDocumentStore()
    const draft = createEmptyStudentResumeDraft()
    draft.basics.name = 'Synthetic Applicant'
    draft.template = 'academic-classic'
    const savedResume = await resumeStore.put('local', draft, 0)
    expect(savedResume.kind).toBe('saved')
    if (savedResume.kind !== 'saved') return

    const calls: string[] = []
    const llm: LlmClient = {
      async completeJson<T>(request) {
        calls.push(request.schemaName)
        return {
          data: {
            kind: 'tool',
            tool: 'tailor_resume',
            purpose: '准备针对该岗位生成定制简历',
          } as T,
          metadata: {
            provider: 'synthetic-test',
            model: 'assistant-fake',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const runStore = new InMemoryRunStore()
    const runService = new ResumeAgentRunService(
      new ResumeTailoringAgent(llm),
      { store: runStore, schedule: () => undefined }
    )
    const serverOptions = {
      agent: new ResumeTailoringAgent(llm),
      assistantLlm: llm,
      runService,
      studentResumeStore: resumeStore,
      runtime: { providerMode: 'model' as const },
    } as unknown as Parameters<typeof createAgentApiServer>[0]
    const server = createAgentApiServer(serverOptions)
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, resolve))
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Server did not start')
    }
    const baseUrl = `http://127.0.0.1:${address.port}`
    const jobId = randomUUID()
    const jobCreate = await fetch(`${baseUrl}/v1/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: jobId,
        job: {
          title: 'Synthetic Intern',
          company: 'Synthetic Lab',
          location: '',
          sourceUrl: '',
          jobDescription: 'A synthetic internship for assistant API testing.',
          status: 'saved',
          notes: '',
          appliedOn: null,
          nextActionOn: null,
        },
      }),
    })
    expect(jobCreate.status).toBe(201)

    const message = await fetch(
      `${baseUrl}/v1/jobs/${jobId}/assistant/messages`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey: 'assistant-propose-tailoring-1',
          message: '请为这个岗位准备一份定制简历。',
          expectedRevision: 0,
          expectedSessionId: null,
        }),
      }
    )
    const messageBody = await message.json()
    expect(message.status, JSON.stringify(messageBody)).toBe(202)

    let session: AssistantHttpSession | null = null
    for (let attempt = 0; attempt < 50; attempt++) {
      const response = await fetch(`${baseUrl}/v1/jobs/${jobId}/assistant`)
      session = (await response.json()).data
        .session as AssistantHttpSession | null
      if (session?.turns[0]?.status === 'awaiting_confirmation') break
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    const pendingSession = session
    const pendingTurn = pendingSession?.turns[0]
    if (!pendingSession || !pendingTurn)
      throw new Error('No assistant turn was stored')
    expect(pendingTurn.steps[0]).toMatchObject({
      tool: 'tailor_resume',
      status: 'awaiting_confirmation',
    })
    expect(pendingTurn.steps[0]?.result?.kind).toBe('tailor_proposal')
    expect(pendingTurn.steps[0]?.result).toMatchObject({
      kind: 'tailor_proposal',
      preferences: {
        formats: ['yaml', 'html', 'pdf'],
        styles: ['modern-classic'],
      },
    })
    expect(calls).toEqual(['CareerAssistantDecision'])
    await expect(
      (await fetch(`${baseUrl}/v1/jobs/${jobId}`)).json()
    ).resolves.toMatchObject({ data: { job: { runs: [] } } })

    const confirmationPath = `${baseUrl}/v1/jobs/${jobId}/assistant/turns/${pendingTurn.id}/confirm`
    const confirmationBody = {
      expectedRevision: pendingSession.revision,
      expectedSessionId: pendingSession.id,
      decision: 'approve',
    }
    const confirm = () =>
      fetch(confirmationPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(confirmationBody),
      })
    const confirmation = await confirm()
    expect(confirmation.status).toBe(202)
    const updated = (await confirmation.json()).data
      .session as AssistantHttpSession
    const updatedTurn = updated.turns[0]
    if (!updatedTurn) throw new Error('The approved turn is missing')
    const runReference = updatedTurn.steps.at(-1)
    expect(runReference).toMatchObject({
      tool: 'run_reference',
      status: 'succeeded',
      result: {
        kind: 'run_reference',
        resumeId: savedResume.document.id,
        resumeRevision: savedResume.document.revision,
      },
    })
    const job = (await (await fetch(`${baseUrl}/v1/jobs/${jobId}`)).json()).data
      .job
    expect(job.runs).toHaveLength(1)
    expect(job.runs[0].runId).toBe(runReference?.result?.runId)
    const replayedConfirmation = await confirm()
    expect(replayedConfirmation.status).toBe(202)
    const replayedSession = (await replayedConfirmation.json()).data.session
    expect(replayedSession.turns[0].steps.at(-1).result.runId).toBe(
      runReference?.result?.runId
    )
    const jobAfterReplay = (
      await (await fetch(`${baseUrl}/v1/jobs/${jobId}`)).json()
    ).data.job
    expect(jobAfterReplay.runs).toHaveLength(1)
  })

  it('does not recreate a deleted thread or recharge a replayed first message key', async () => {
    await withLocalServer(async (baseUrl) => {
      const jobId = randomUUID()
      await fetch(`${baseUrl}/v1/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: jobId,
          job: {
            title: 'Synthetic Intern',
            company: 'Synthetic Lab',
            location: '',
            sourceUrl: '',
            jobDescription: 'A synthetic internship for assistant API testing.',
            status: 'saved',
            notes: '',
            appliedOn: null,
            nextActionOn: null,
          },
        }),
      })
      const body = {
        idempotencyKey: 'assistant-first-message-key',
        message: '分析这个岗位的主要要求。',
        expectedRevision: 0,
        expectedSessionId: null,
      }
      const create = await fetch(
        `${baseUrl}/v1/jobs/${jobId}/assistant/messages`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      )
      expect(create.status).toBe(202)

      let session: AssistantHttpSession | null = null
      for (let attempt = 0; attempt < 80; attempt++) {
        const response = await fetch(`${baseUrl}/v1/jobs/${jobId}/assistant`)
        session = (await response.json()).data
          .session as AssistantHttpSession | null
        if (session?.turns[0]?.status === 'completed') break
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      if (!session) throw new Error('Expected a persisted assistant session')

      const deleted = await fetch(`${baseUrl}/v1/jobs/${jobId}/assistant`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedSessionId: session.id,
          expectedRevision: session.revision,
          confirmed: true,
        }),
      })
      expect(deleted.status).toBe(204)
      await expect(
        (await fetch(`${baseUrl}/v1/jobs/${jobId}/assistant`)).json()
      ).resolves.toMatchObject({ data: { session: null } })

      const replay = await fetch(
        `${baseUrl}/v1/jobs/${jobId}/assistant/messages`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      )
      expect(replay.status).toBe(409)
      expect(await replay.json()).toMatchObject({
        error: { code: 'assistant_session_deleted' },
      })
      await expect(
        (await fetch(`${baseUrl}/v1/jobs/${jobId}/assistant`)).json()
      ).resolves.toMatchObject({ data: { session: null } })
    })
  })
})
