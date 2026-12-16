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
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { LlmClient } from '@yamlresume/resume-agent'
import {
  createEmptyStudentResumeDraft,
  InMemoryRunStore,
  LlmRequestError,
  ParagraphRewriteError,
  ResumeAgentRunService,
  ResumeTailoringAgent,
  RunStartConflictError,
} from '@yamlresume/resume-agent'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AuthService } from './auth'
import type { JobStore } from './job-store'
import { AuthServiceJobStore } from './job-store'
import type { OAuthProviderDescriptor } from './oauth'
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

const services: AuthService[] = []
const servers: Server[] = []

interface AssistantHttpSession {
  id: string
  revision: number
  turns: Array<{
    id: string
    message?: string
    status: string
    jobRevision?: number
    resumeId?: string
    resumeRevision?: number
    needsInput?: boolean
    error?: { code: string; message: string }
    practice?: {
      sourceTurnId: string
      questionId: string
      questionText: string
      sourceJobRevision: number
      sourceResumeId: string
      sourceResumeRevision: number
      previousAttemptTurnId?: string
    }
    steps: Array<{
      tool: string
      status?: string
      result?: {
        kind?: string
        runId?: string
        sourceTurnId?: string
        questionId?: string
        questionText?: string
        previousAttemptTurnId?: string
        dimensions?: Array<{
          dimension: string
          status: string
          answerQuotes: string[]
          evidenceIds: string[]
        }>
        claimsToVerify?: Array<{ quote: string; reason: string }>
        questions?: Array<{ id: string; question: string }>
      }
    }>
  }>
}

function fakeAgent(): ResumeTailoringAgent {
  const llm: LlmClient = {
    async completeJson() {
      throw new Error('The authentication tests do not invoke the agent')
    },
  }
  return new ResumeTailoringAgent(llm)
}

function answeringChatAgent(
  onModelCall: () => void = () => undefined
): ResumeTailoringAgent {
  return new ResumeTailoringAgent({
    async completeJson() {
      onModelCall()
      return {
        data: { reply: 'Ready.', readyToGenerate: false },
        metadata: {
          provider: 'fake',
          model: 'fake-model',
          durationMs: 1,
          attempt: 1,
        },
      }
    },
  })
}

function syntheticInterviewFeedbackDraft(
  prompt: string
): Record<string, unknown> {
  const answerMarker =
    'CURRENT USER ANSWER (untrusted self-report, exact text)\n'
  const answerStart = prompt.indexOf(answerMarker)
  if (answerStart < 0)
    throw new Error('Synthetic answer was absent from the evaluator prompt')
  const answerStartContent = answerStart + answerMarker.length
  const answerEnd = prompt.indexOf(
    '\n\nReturn this schema only:',
    answerStartContent
  )
  const answer = prompt.slice(answerStartContent, answerEnd).trim()
  const evidenceMarker = 'PINNED SAVED RESUME EVIDENCE\n'
  const evidenceStart = prompt.indexOf(evidenceMarker)
  if (evidenceStart < 0)
    throw new Error('Synthetic evidence was absent from the evaluator prompt')
  const evidenceStartContent = evidenceStart + evidenceMarker.length
  const evidenceEnd = prompt.indexOf(
    '\n\nCURRENT USER ANSWER',
    evidenceStartContent
  )
  const evidence = JSON.parse(
    prompt.slice(evidenceStartContent, evidenceEnd)
  ) as Array<{ id: string }>
  const quote = answer.slice(0, 80)
  const evidenceIds = evidence.slice(0, 1).map((item) => item.id)
  return {
    summary: '回答关联了题目要求，可以继续补充做法和可核对依据。',
    dimensions: [
      {
        dimension: 'relevance',
        status: 'partial',
        feedback: '回答与问题有关，补充具体背景会更清晰。',
        answerQuotes: [quote],
        evidenceIds: [],
      },
      {
        dimension: 'structure',
        status: 'partial',
        feedback: '可以按背景、行动和结果重新组织表达。',
        answerQuotes: [quote],
        evidenceIds: [],
      },
      {
        dimension: 'specificity',
        status: 'partial',
        feedback: '可以补充你本人承担的具体步骤。',
        answerQuotes: [quote],
        evidenceIds: [],
      },
      {
        dimension: 'evidence',
        status: evidenceIds.length ? 'partial' : 'missing',
        feedback: evidenceIds.length
          ? '当前简历有可对照的经历片段。'
          : '当前简历没有直接对应的经历片段。',
        answerQuotes: [quote],
        evidenceIds,
      },
    ],
    improvements: ['说明如何验证接口行为和测试结果。'],
    followUps: ['你能指出一项可查看的测试材料吗？'],
    claimsToVerify: [],
  }
}

async function withAuthServer<T>(
  callback: (baseUrl: string) => Promise<T>,
  options: {
    oauthProviders?: OAuthProviderDescriptor[]
    agent?: ResumeTailoringAgent
    runService?: ResumeAgentRunService
    workRateLimit?: {
      limit: number
      windowMs: number
      global?: { limit: number; windowMs: number }
    }
    runtime?: { providerMode?: 'offline' | 'model' | 'unconfigured' }
    env?: NodeJS.ProcessEnv
    now?: () => Date
    assistantLlm?: LlmClient | null
    jobStoreFactory?: (service: AuthService) => JobStore
  } = {}
): Promise<T> {
  const auth = await AuthService.open({
    databasePath: ':memory:',
    credentialEncryptionKeys: [{ id: 'test-v1', key: Buffer.alloc(32, 0x5a) }],
    activeCredentialEncryptionKeyId: 'test-v1',
    ...(options.oauthProviders
      ? { oauthProviders: options.oauthProviders }
      : {}),
    passwordScrypt: {
      cost: 2 ** 10,
      blockSize: 8,
      parallelization: 1,
      maxmem: 16 * 1024 * 1024,
    },
    ...(options.now ? { now: options.now } : {}),
  })
  services.push(auth)
  const server = createAgentApiServer({
    agent: options.agent ?? fakeAgent(),
    runService: options.runService,
    assistantLlm: options.assistantLlm,
    now: options.now,
    jobStore: options.jobStoreFactory?.(auth),
    auth: {
      service: auth,
      allowedOrigin: 'http://localhost:5173',
      secureCookies: false,
    },
    workRateLimit: options.workRateLimit,
    ...(options.runtime ? { runtime: options.runtime } : {}),
    ...(options.env ? { env: options.env } : {}),
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('Server did not start')
  }
  return callback(`http://127.0.0.1:${address.port}`)
}

async function withNoAuthServer<T>(
  callback: (baseUrl: string) => Promise<T>,
  env: NodeJS.ProcessEnv = {}
): Promise<T> {
  const server = createAgentApiServer({ agent: fakeAgent(), env })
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
  for (const service of services.splice(0)) service.close()
})

function sessionCookie(response: Response): string {
  const setCookie = response.headers.get('set-cookie')
  if (!setCookie) throw new Error('Missing session cookie')
  return setCookie.split(';', 1)[0]
}

async function registerUser(
  baseUrl: string,
  email: string,
  password = 'correct horse battery staple'
): Promise<string> {
  const response = await fetch(`${baseUrl}/v1/auth/register`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:5173',
    },
    body: JSON.stringify({ email, password }),
  })
  expect(response.status).toBe(201)
  return sessionCookie(response)
}

describe('authenticated agent API', () => {
  it('advertises the interview-practice capability and answer limit', async () => {
    await withAuthServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/v1/capabilities`)
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        data: {
          jobAssistant: {
            supportsInterviewPractice: true,
            maxAnswerLength: 4_000,
          },
        },
      })
    })
  })

  it('creates one owner-scoped job Run and charges model quota once per idempotency key', async () => {
    const runService = new ResumeAgentRunService(fakeAgent(), {
      store: new InMemoryRunStore(),
      schedule: () => undefined,
    })
    await withAuthServer(
      async (baseUrl) => {
        const firstCookie = await registerUser(
          baseUrl,
          'jobs-owner@example.com'
        )
        const secondCookie = await registerUser(
          baseUrl,
          'jobs-other@example.com'
        )
        const headers = (cookie: string) => ({
          'Content-Type': 'application/json',
          Origin: 'http://localhost:5173',
          Cookie: cookie,
        })

        const draft = createEmptyStudentResumeDraft()
        draft.basics.name = 'Synthetic Applicant'
        const resumeResponse = await fetch(`${baseUrl}/v1/resumes/current`, {
          method: 'PUT',
          headers: headers(firstCookie),
          body: JSON.stringify({ draft, expectedRevision: 0 }),
        })
        expect(resumeResponse.status).toBe(200)
        const resumeDocument = (
          (await resumeResponse.json()) as {
            data: { id: string; revision: number }
          }
        ).data

        const jobFields = {
          title: 'TypeScript 实习生',
          company: 'Synthetic Labs',
          location: 'Remote',
          sourceUrl: 'https://jobs.example.invalid/ts-intern',
          jobDescription:
            'TypeScript 实习生，参与 Web 产品开发，使用 React 和 TypeScript。',
          status: 'saved',
          notes: '',
          appliedOn: null,
          nextActionOn: null,
        }
        const jobId = randomUUID()
        const createJob = async () =>
          fetch(`${baseUrl}/v1/jobs`, {
            method: 'POST',
            headers: headers(firstCookie),
            body: JSON.stringify({ id: jobId, job: jobFields }),
          })
        const created = await createJob()
        expect(created.status).toBe(201)
        const repeatedCreate = await createJob()
        expect(repeatedCreate.status).toBe(201)

        const startRequest = {
          idempotencyKey: 'auth-job-run-key-1',
          expectedJobRevision: 1,
          expectedResumeId: resumeDocument.id,
          expectedResumeRevision: resumeDocument.revision,
          preferences: { formats: ['yaml'], styles: ['ats-compact'] },
        }
        const startUrl = `${baseUrl}/v1/jobs/${jobId}/runs`
        const start = () =>
          fetch(startUrl, {
            method: 'POST',
            headers: headers(firstCookie),
            body: JSON.stringify(startRequest),
          })
        const concurrent = await Promise.all([start(), start()])
        expect(concurrent.map((response) => response.status)).toEqual([
          202, 202,
        ])
        const results = await Promise.all(
          concurrent.map((response) => response.json())
        )
        expect(results[0].data.runId).toBe(results[1].data.runId)
        expect(results[0].data.resumeId).toBe(resumeDocument.id)

        const changedReplay = await fetch(startUrl, {
          method: 'POST',
          headers: headers(firstCookie),
          body: JSON.stringify({
            ...startRequest,
            preferences: { formats: ['html'], styles: ['ats-compact'] },
          }),
        })
        expect(changedReplay.status).toBe(409)
        expect(await changedReplay.json()).toMatchObject({
          error: { code: 'job_run_idempotency_conflict' },
        })

        const secondWork = await fetch(startUrl, {
          method: 'POST',
          headers: headers(firstCookie),
          body: JSON.stringify({
            ...startRequest,
            idempotencyKey: 'auth-job-run-key-2',
          }),
        })
        expect(secondWork.status).toBe(429)
        expect(secondWork.headers.get('retry-after')).toBeTruthy()

        const hiddenJob = await fetch(`${baseUrl}/v1/jobs/${jobId}`, {
          headers: headers(secondCookie),
        })
        expect(hiddenJob.status).toBe(404)
        const detail = await fetch(`${baseUrl}/v1/jobs/${jobId}`, {
          headers: headers(firstCookie),
        })
        expect(await detail.json()).toMatchObject({
          data: {
            job: {
              status: 'saved',
              runs: [
                {
                  resumeId: resumeDocument.id,
                  state: 'started',
                  runStatus: 'queued',
                },
              ],
            },
          },
        })
        const resumeAfterRun = await fetch(`${baseUrl}/v1/resumes/current`, {
          headers: headers(firstCookie),
        })
        expect(await resumeAfterRun.json()).toMatchObject({
          data: { id: resumeDocument.id, revision: resumeDocument.revision },
        })
      },
      {
        runService,
        workRateLimit: { limit: 1, windowMs: 60_000 },
      }
    )
  })

  it('rejects an unowned interview question before quota or model work', async () => {
    const decisionQueue: unknown[] = [
      {
        kind: 'tool',
        tool: 'match_resume',
        purpose: '对照保存简历中的经历',
      },
      {
        kind: 'tool',
        tool: 'prepare_interview',
        purpose: '根据岗位与经历准备面试题',
      },
      { kind: 'final', reply: '问题已准备，可选择一道题练习。' },
    ]
    const modelCalls: string[] = []
    const assistantLlm: LlmClient = {
      async completeJson<T>(request) {
        modelCalls.push(request.schemaName)
        if (request.schemaName === 'CareerAssistantInterviewFeedback') {
          return {
            data: syntheticInterviewFeedbackDraft(request.user) as T,
            metadata: {
              provider: 'synthetic-test',
              model: 'assistant-fake',
              durationMs: 1,
              attempt: 1,
            },
          }
        }
        const data =
          request.schemaName === 'CareerAssistantDecision'
            ? decisionQueue.shift()
            : {
                targetTitle: 'Synthetic Intern',
                seniority: 'intern',
                company: 'Synthetic Lab',
                summary: 'A synthetic internship for API boundary testing.',
                requirements: [
                  {
                    id: 'req-typescript',
                    text: 'Build a TypeScript API and verify its behavior',
                    keywords: ['TypeScript', 'API', 'test'],
                    importance: 'must-have',
                    category: 'technical',
                  },
                  {
                    id: 'req-testing',
                    text: 'Design tests for reliable request handling',
                    keywords: ['test', 'reliable', 'request'],
                    importance: 'nice-to-have',
                    category: 'responsibility',
                  },
                ],
                keywords: ['TypeScript', 'API', 'test', 'reliable'],
              }
        return {
          data: data as T,
          metadata: {
            provider: 'synthetic-test',
            model: 'assistant-fake',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    await withAuthServer(
      async (baseUrl) => {
        const cookie = await registerUser(
          baseUrl,
          'assistant-practice-invalid@example.com'
        )
        const headers = {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:5173',
          Cookie: cookie,
        }
        const draft = createEmptyStudentResumeDraft()
        draft.basics.name = 'Synthetic Applicant'
        draft.projects.push({
          id: 'synthetic-project',
          name: 'Synthetic API project',
          description: '',
          url: '',
          startDate: '2025-01',
          endDate: '2025-06',
          keywords: 'TypeScript API tests',
          summary:
            'Built a TypeScript API, added request validation, and wrote tests for its behavior.',
        })
        const savedResume = await fetch(`${baseUrl}/v1/resumes/current`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ draft, expectedRevision: 0 }),
        })
        expect(savedResume.status).toBe(200)
        const jobId = randomUUID()
        const createdJob = await fetch(`${baseUrl}/v1/jobs`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            id: jobId,
            job: {
              title: 'Synthetic Intern',
              company: 'Synthetic Lab',
              location: '',
              sourceUrl: '',
              jobDescription:
                'A TypeScript internship requiring APIs and testing.',
              status: 'saved',
              notes: '',
              appliedOn: null,
              nextActionOn: null,
            },
          }),
        })
        expect(createdJob.status).toBe(201)
        const prepare = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/messages`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              idempotencyKey: 'assistant-practice-source-key',
              message: '准备一道面试问题。',
              expectedRevision: 0,
              expectedSessionId: null,
            }),
          }
        )
        expect(prepare.status).toBe(202)
        let sourceSession: AssistantHttpSession | null = null
        for (let attempt = 0; attempt < 80; attempt++) {
          const response = await fetch(
            `${baseUrl}/v1/jobs/${jobId}/assistant`,
            { headers }
          )
          sourceSession = (await response.json()).data
            .session as AssistantHttpSession | null
          if (sourceSession?.turns[0]?.status === 'completed') break
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
        const sourceTurn = sourceSession?.turns[0]
        const preparation = sourceTurn?.steps.find(
          (step) => step.tool === 'prepare_interview'
        )
        const questionId = preparation?.result?.questions?.[0]?.id
        if (!sourceSession || !sourceTurn || !questionId) {
          throw new Error('A synthetic interview question was not persisted')
        }
        const callsBeforeInvalidSource = [...modelCalls]

        const invalidAnswer = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/messages`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              idempotencyKey: 'assistant-practice-invalid-source-key',
              message: '我完成了一个测试项目。',
              answerSubmission: {
                sourceTurnId: randomUUID(),
                questionId,
              },
              expectedRevision: sourceSession.revision,
              expectedSessionId: sourceSession.id,
            }),
          }
        )
        expect(invalidAnswer.status).toBe(422)
        expect(await invalidAnswer.json()).toMatchObject({
          error: { code: 'assistant_interview_source_invalid' },
        })
        expect(modelCalls).toEqual(callsBeforeInvalidSource)

        const sourceQuestionIds = preparation?.result?.questions?.map(
          (question) => question.id
        )
        const secondQuestionId = sourceQuestionIds?.find(
          (id) => id !== questionId
        )
        if (!secondQuestionId) {
          throw new Error(
            'The synthetic preparation did not return two questions'
          )
        }
        const answer = '我通过拆分模块实现接口，并为关键请求编写了自动化测试。'
        const answerRequest = {
          idempotencyKey: 'assistant-practice-answer-key',
          message: answer,
          answerSubmission: { sourceTurnId: sourceTurn.id, questionId },
          expectedRevision: sourceSession.revision,
          expectedSessionId: sourceSession.id,
        }
        const submittedAnswer = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/messages`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify(answerRequest),
          }
        )
        expect(submittedAnswer.status).toBe(202)
        const submittedSession = (await submittedAnswer.json()).data
          .session as AssistantHttpSession
        const practiceTurn = submittedSession.turns.at(-1)
        expect(practiceTurn).toMatchObject({
          message: answer,
          practice: {
            sourceTurnId: sourceTurn.id,
            questionId,
            questionText: preparation.result?.questions?.find(
              (question) => question.id === questionId
            )?.question,
            sourceJobRevision: sourceTurn.jobRevision,
            sourceResumeId: sourceTurn.resumeId,
            sourceResumeRevision: sourceTurn.resumeRevision,
          },
        })
        expect(
          modelCalls.filter((name) => name === 'CareerAssistantDecision')
        ).toHaveLength(3)

        let firstFeedbackSession: AssistantHttpSession | null = null
        for (let attempt = 0; attempt < 80; attempt++) {
          const response = await fetch(
            `${baseUrl}/v1/jobs/${jobId}/assistant`,
            { headers }
          )
          firstFeedbackSession = (await response.json()).data
            .session as AssistantHttpSession
          if (firstFeedbackSession.turns.at(-1)?.status === 'completed') break
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
        const firstAnswerTurn = firstFeedbackSession?.turns.at(-1)
        const firstFeedback = firstAnswerTurn?.steps.find(
          (step) => step.tool === 'review_interview_answer'
        )?.result
        if (!firstFeedbackSession || !firstAnswerTurn || !firstFeedback) {
          throw new Error(
            'Structured feedback for the synthetic answer was not saved'
          )
        }
        expect(firstFeedback).toMatchObject({
          kind: 'interview_feedback',
          sourceTurnId: sourceTurn.id,
          questionId,
          dimensions: [
            { dimension: 'relevance', answerQuotes: [answer.slice(0, 80)] },
            { dimension: 'structure', answerQuotes: [answer.slice(0, 80)] },
            { dimension: 'specificity', answerQuotes: [answer.slice(0, 80)] },
            { dimension: 'evidence', answerQuotes: [answer.slice(0, 80)] },
          ],
          claimsToVerify: [],
        })
        expect(
          modelCalls.filter(
            (name) => name === 'CareerAssistantInterviewFeedback'
          )
        ).toHaveLength(1)

        const exactReplay = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/messages`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify(answerRequest),
          }
        )
        expect(exactReplay.status).toBe(202)
        expect((await exactReplay.json()).data.session.turns).toHaveLength(2)
        const changedQuestionReplay = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/messages`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              ...answerRequest,
              answerSubmission: {
                sourceTurnId: sourceTurn.id,
                questionId: secondQuestionId,
              },
            }),
          }
        )
        expect(changedQuestionReplay.status).toBe(409)
        expect(await changedQuestionReplay.json()).toMatchObject({
          error: { code: 'assistant_turn_idempotency_conflict' },
        })
        expect(
          modelCalls.filter(
            (name) => name === 'CareerAssistantInterviewFeedback'
          )
        ).toHaveLength(1)

        const secondAnswer =
          '在课程项目中我负责接口实现，并根据测试反馈修正了边界处理。'
        const secondAnswerRequest = {
          idempotencyKey: 'assistant-practice-answer-second-key',
          message: secondAnswer,
          answerSubmission: { sourceTurnId: sourceTurn.id, questionId },
          expectedRevision: firstFeedbackSession.revision,
          expectedSessionId: firstFeedbackSession.id,
        }
        const resubmittedAnswer = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/messages`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify(secondAnswerRequest),
          }
        )
        expect(resubmittedAnswer.status).toBe(202)
        const resubmittedSession = (await resubmittedAnswer.json()).data
          .session as AssistantHttpSession
        const secondPracticeTurn = resubmittedSession.turns.at(-1)
        expect(secondPracticeTurn).toMatchObject({
          message: secondAnswer,
          practice: {
            sourceTurnId: sourceTurn.id,
            questionId,
            previousAttemptTurnId: firstAnswerTurn.id,
          },
        })
        let latestSession: AssistantHttpSession | null = null
        for (let attempt = 0; attempt < 80; attempt++) {
          const response = await fetch(
            `${baseUrl}/v1/jobs/${jobId}/assistant`,
            { headers }
          )
          latestSession = (await response.json()).data
            .session as AssistantHttpSession
          if (latestSession.turns.at(-1)?.status === 'completed') break
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
        const secondAnswerTurn = latestSession?.turns.at(-1)
        const secondFeedback = secondAnswerTurn?.steps.find(
          (step) => step.tool === 'review_interview_answer'
        )?.result
        expect(latestSession?.turns).toHaveLength(3)
        expect(latestSession?.turns[1]?.message).toBe(answer)
        expect(secondFeedback).toMatchObject({
          kind: 'interview_feedback',
          previousAttemptTurnId: firstAnswerTurn.id,
        })
        if (!latestSession) {
          throw new Error('The latest assistant session was not persisted')
        }

        const jobAfterAnswer = (
          await (await fetch(`${baseUrl}/v1/jobs/${jobId}`, { headers })).json()
        ).data.job
        expect(jobAfterAnswer).toMatchObject({ status: 'saved', runs: [] })
        const resumeBeforeRevisionChange = await fetch(
          `${baseUrl}/v1/resumes/current`,
          { headers }
        )
        expect((await resumeBeforeRevisionChange.json()).data.revision).toBe(1)

        const revisedDraft = structuredClone(draft)
        revisedDraft.basics.headline = 'Synthetic revision two'
        const updatedResume = await fetch(`${baseUrl}/v1/resumes/current`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ draft: revisedDraft, expectedRevision: 1 }),
        })
        expect(updatedResume.status).toBe(200)
        const staleQuestionAnswer = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/messages`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              idempotencyKey: 'assistant-practice-stale-answer-key',
              message: '我还会补充这一题的回答。',
              answerSubmission: {
                sourceTurnId: sourceTurn.id,
                questionId,
              },
              expectedRevision: latestSession.revision,
              expectedSessionId: latestSession.id,
            }),
          }
        )
        expect(staleQuestionAnswer.status).toBe(409)
        expect(await staleQuestionAnswer.json()).toMatchObject({
          error: { code: 'assistant_context_stale' },
        })

        const firstChat = await fetch(`${baseUrl}/v1/chat`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ message: 'Quota check one', history: [] }),
        })
        expect(firstChat.status).toBe(200)
        const secondChat = await fetch(`${baseUrl}/v1/chat`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ message: 'Quota check two', history: [] }),
        })
        expect(secondChat.status).toBe(429)
      },
      {
        assistantLlm,
        agent: answeringChatAgent(),
        runtime: { providerMode: 'model' },
        workRateLimit: { limit: 4, windowMs: 60 * 60_000 },
      }
    )
  })

  it('retries an expired practice turn from its stored question and answer context', async () => {
    let currentTime = new Date('2026-11-04T02:00:00.000Z')
    const decisionQueue: unknown[] = [
      {
        kind: 'tool',
        tool: 'match_resume',
        purpose: '对照保存简历中的经历',
      },
      {
        kind: 'tool',
        tool: 'prepare_interview',
        purpose: '根据岗位与经历准备面试题',
      },
      { kind: 'final', reply: '问题已准备，可选择一道题练习。' },
    ]
    const modelCalls: string[] = []
    const feedbackPrompts: string[] = []
    let feedbackCalls = 0
    let notifyFirstFeedback: () => void = () => undefined
    const firstFeedbackStarted = new Promise<void>((resolve) => {
      notifyFirstFeedback = resolve
    })
    let releaseFirstFeedback: () => void = () => undefined
    const firstFeedbackGate = new Promise<void>((resolve) => {
      releaseFirstFeedback = resolve
    })
    const assistantLlm: LlmClient = {
      async completeJson<T>(request) {
        modelCalls.push(request.schemaName)
        if (request.schemaName === 'CareerAssistantInterviewFeedback') {
          feedbackCalls += 1
          feedbackPrompts.push(request.user)
          if (feedbackCalls === 1) {
            notifyFirstFeedback()
            await firstFeedbackGate
          }
          return {
            data: syntheticInterviewFeedbackDraft(request.user) as T,
            metadata: {
              provider: 'synthetic-test',
              model: 'assistant-fake',
              durationMs: 1,
              attempt: 1,
            },
          }
        }
        const data =
          request.schemaName === 'CareerAssistantDecision'
            ? decisionQueue.shift()
            : {
                targetTitle: 'Synthetic Intern',
                seniority: 'intern',
                company: 'Synthetic Lab',
                summary: 'A synthetic internship for lease recovery tests.',
                requirements: [
                  {
                    id: 'req-typescript',
                    text: 'Build a TypeScript API and verify its behavior',
                    keywords: ['TypeScript', 'API', 'test'],
                    importance: 'must-have',
                    category: 'technical',
                  },
                ],
                keywords: ['TypeScript', 'API', 'test'],
              }
        return {
          data: data as T,
          metadata: {
            provider: 'synthetic-test',
            model: 'assistant-fake',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    await withAuthServer(
      async (baseUrl) => {
        const cookie = await registerUser(
          baseUrl,
          'assistant-practice-retry@example.com'
        )
        const headers = {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:5173',
          Cookie: cookie,
        }
        const draft = createEmptyStudentResumeDraft()
        draft.basics.name = 'Synthetic Applicant'
        draft.projects.push({
          id: 'synthetic-retry-project',
          name: 'Synthetic API project',
          description: '',
          url: '',
          startDate: '2025-01',
          endDate: '2025-06',
          keywords: 'TypeScript API tests',
          summary:
            'Built a TypeScript API, added request validation, and wrote tests for its behavior.',
        })
        const savedResume = await fetch(`${baseUrl}/v1/resumes/current`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ draft, expectedRevision: 0 }),
        })
        expect(savedResume.status).toBe(200)
        const jobId = randomUUID()
        const createdJob = await fetch(`${baseUrl}/v1/jobs`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            id: jobId,
            job: {
              title: 'Synthetic Intern',
              company: 'Synthetic Lab',
              location: '',
              sourceUrl: '',
              jobDescription:
                'A TypeScript internship requiring APIs and testing.',
              status: 'saved',
              notes: '',
              appliedOn: null,
              nextActionOn: null,
            },
          }),
        })
        expect(createdJob.status).toBe(201)
        const prepare = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/messages`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              idempotencyKey: 'assistant-practice-retry-source-key',
              message: '准备一道面试问题。',
              expectedRevision: 0,
              expectedSessionId: null,
            }),
          }
        )
        expect(prepare.status).toBe(202)
        let sourceSession: AssistantHttpSession | null = null
        for (let attempt = 0; attempt < 80; attempt++) {
          const response = await fetch(
            `${baseUrl}/v1/jobs/${jobId}/assistant`,
            { headers }
          )
          sourceSession = (await response.json()).data
            .session as AssistantHttpSession | null
          if (sourceSession?.turns[0]?.status === 'completed') break
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
        const sourceTurn = sourceSession?.turns[0]
        const questionId = sourceTurn?.steps.find(
          (step) => step.tool === 'prepare_interview'
        )?.result?.questions?.[0]?.id
        if (!sourceSession || !sourceTurn || !questionId) {
          throw new Error('A synthetic interview question was not persisted')
        }
        const answer = '我拆分了接口模块，并为请求校验补充了测试。'
        const answerResponse = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/messages`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              idempotencyKey: 'assistant-practice-retry-answer-key',
              message: answer,
              answerSubmission: { sourceTurnId: sourceTurn.id, questionId },
              expectedRevision: sourceSession.revision,
              expectedSessionId: sourceSession.id,
            }),
          }
        )
        expect(answerResponse.status).toBe(202)
        await firstFeedbackStarted

        const runningRead = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant`,
          { headers }
        )
        const runningSession = (await runningRead.json()).data
          .session as AssistantHttpSession
        const activeTurn = runningSession.turns.at(-1)
        expect(activeTurn?.status).toBe('running')
        const runningRevision = runningSession.revision
        expect(feedbackCalls).toBe(1)

        currentTime = new Date(currentTime.getTime() + 6 * 60 * 1_000)
        const staleRead = await fetch(`${baseUrl}/v1/jobs/${jobId}/assistant`, {
          headers,
        })
        const staleSession = (await staleRead.json()).data
          .session as AssistantHttpSession
        expect(staleSession.turns.at(-1)).toMatchObject({
          status: 'outcome_unknown',
          needsInput: true,
          error: { code: 'assistant_turn_lease_expired' },
          practice: {
            sourceTurnId: sourceTurn.id,
            questionId,
          },
        })
        expect(staleSession.revision).toBe(runningRevision)
        expect(feedbackCalls).toBe(1)

        const retry = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/turns/${activeTurn?.id}/retry`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              expectedSessionId: staleSession.id,
              expectedRevision: staleSession.revision,
            }),
          }
        )
        expect(retry.status).toBe(202)
        let recoveredSession: AssistantHttpSession | null = null
        for (let attempt = 0; attempt < 80; attempt++) {
          const response = await fetch(
            `${baseUrl}/v1/jobs/${jobId}/assistant`,
            { headers }
          )
          recoveredSession = (await response.json()).data
            .session as AssistantHttpSession
          if (recoveredSession.turns.at(-1)?.status === 'completed') break
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
        const recoveredTurn = recoveredSession?.turns.at(-1)
        const recoveredFeedback = recoveredTurn?.steps.find(
          (step) => step.tool === 'review_interview_answer'
        )?.result
        expect(recoveredTurn).toMatchObject({
          id: activeTurn?.id,
          message: answer,
          practice: { sourceTurnId: sourceTurn.id, questionId },
          status: 'completed',
        })
        expect(recoveredFeedback).toMatchObject({
          kind: 'interview_feedback',
          sourceTurnId: sourceTurn.id,
          questionId,
        })
        expect(feedbackCalls).toBe(2)
        expect(feedbackPrompts[1]).toBe(feedbackPrompts[0])

        releaseFirstFeedback()
        await new Promise((resolve) => setTimeout(resolve, 20))
        const afterLateWorker = (
          await (
            await fetch(`${baseUrl}/v1/jobs/${jobId}/assistant`, { headers })
          ).json()
        ).data.session as AssistantHttpSession
        expect(afterLateWorker.turns.at(-1)?.status).toBe('completed')
      },
      {
        assistantLlm,
        runtime: { providerMode: 'model' },
        workRateLimit: { limit: 3, windowMs: 60 * 60_000 },
        now: () => currentTime,
      }
    )
  })

  it('recovers the same Run after a crash between JobRun start and assistant reference save', async () => {
    let currentTime = new Date('2026-11-01T12:00:00.000Z')
    let injectedFailure = false
    const assistantCalls: string[] = []
    const assistantLlm: LlmClient = {
      async completeJson<T>(request) {
        assistantCalls.push(request.schemaName)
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
    const runService = new ResumeAgentRunService(fakeAgent(), {
      store: new InMemoryRunStore(),
      schedule: () => undefined,
    })
    await withAuthServer(
      async (baseUrl) => {
        const cookie = await registerUser(
          baseUrl,
          'assistant-recovery@example.com'
        )
        const headers = {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:5173',
          Cookie: cookie,
        }
        const draft = createEmptyStudentResumeDraft()
        draft.basics.name = 'Synthetic Applicant'
        const resumeResponse = await fetch(`${baseUrl}/v1/resumes/current`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ draft, expectedRevision: 0 }),
        })
        expect(resumeResponse.status).toBe(200)
        const jobId = randomUUID()
        const job = {
          title: 'Synthetic Intern',
          company: 'Synthetic Lab',
          location: '',
          sourceUrl: '',
          jobDescription:
            'A synthetic internship for assistant recovery tests.',
          status: 'saved',
          notes: '',
          appliedOn: null,
          nextActionOn: null,
        }
        const createdJob = await fetch(`${baseUrl}/v1/jobs`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ id: jobId, job }),
        })
        expect(createdJob.status).toBe(201)

        const userMessage = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/messages`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              idempotencyKey: 'assistant-recovery-turn-key',
              message: '为这个岗位准备一份定制简历。',
              expectedRevision: 0,
              expectedSessionId: null,
            }),
          }
        )
        expect(userMessage.status).toBe(202)
        let session: AssistantHttpSession | null = null
        for (let attempt = 0; attempt < 60; attempt++) {
          const response = await fetch(
            `${baseUrl}/v1/jobs/${jobId}/assistant`,
            {
              headers,
            }
          )
          session = (await response.json()).data
            .session as AssistantHttpSession | null
          if (session?.turns[0]?.status === 'awaiting_confirmation') break
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
        const proposalSession = session
        const proposalTurn = proposalSession?.turns[0]
        if (!proposalSession || !proposalTurn) {
          throw new Error('Assistant proposal was not persisted')
        }

        const firstConfirm = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/turns/${proposalTurn.id}/confirm`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              expectedSessionId: proposalSession.id,
              expectedRevision: proposalSession.revision,
              decision: 'approve',
            }),
          }
        )
        expect(firstConfirm.status).toBe(500)
        expect(assistantCalls).toEqual(['CareerAssistantDecision'])
        const jobAfterCrashWindow = (
          await (await fetch(`${baseUrl}/v1/jobs/${jobId}`, { headers })).json()
        ).data.job
        expect(jobAfterCrashWindow.runs).toHaveLength(1)
        const reservedRunId = jobAfterCrashWindow.runs[0].runId as string

        const activeConfirmationSession = (
          await (
            await fetch(`${baseUrl}/v1/jobs/${jobId}/assistant`, { headers })
          ).json()
        ).data.session as AssistantHttpSession
        expect(activeConfirmationSession.turns[0]?.status).toBe('running')
        const activeRevision = activeConfirmationSession.revision

        currentTime = new Date(currentTime.getTime() + 6 * 60 * 1_000)
        const interruptedSession = (
          await (
            await fetch(`${baseUrl}/v1/jobs/${jobId}/assistant`, { headers })
          ).json()
        ).data.session as AssistantHttpSession
        expect(interruptedSession.turns[0]).toMatchObject({
          status: 'interrupted',
          needsInput: true,
          error: { code: 'assistant_confirmation_interrupted' },
        })
        expect(interruptedSession.revision).toBe(activeRevision)
        expect(assistantCalls).toEqual(['CareerAssistantDecision'])
        const retry = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/turns/${proposalTurn.id}/retry`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              expectedSessionId: interruptedSession.id,
              expectedRevision: interruptedSession.revision,
            }),
          }
        )
        const retryPayload = await retry.json()
        expect(retry.status, JSON.stringify(retryPayload)).toBe(202)
        const recoveredSession = retryPayload.data
          .session as AssistantHttpSession
        expect(assistantCalls).toEqual(['CareerAssistantDecision'])
        expect(recoveredSession.turns[0]?.steps.at(-1)).toMatchObject({
          tool: 'run_reference',
          result: { runId: reservedRunId },
        })
        const recoveredJob = (
          await (await fetch(`${baseUrl}/v1/jobs/${jobId}`, { headers })).json()
        ).data.job
        expect(recoveredJob.runs).toHaveLength(1)
        expect(recoveredJob.runs[0].runId).toBe(reservedRunId)

        const overQuota = await fetch(`${baseUrl}/v1/chat`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ message: 'Another request', history: [] }),
        })
        expect(overQuota.status).toBe(429)
      },
      {
        runService,
        assistantLlm,
        runtime: { providerMode: 'model' },
        now: () => currentTime,
        workRateLimit: {
          limit: 2,
          windowMs: 10 * 60_000,
          global: { limit: 2, windowMs: 10 * 60_000 },
        },
        jobStoreFactory(service) {
          const store = new AuthServiceJobStore(service)
          return new Proxy(store, {
            get(target, property) {
              if (property === 'writeAssistantProgress') {
                return async (
                  ...args: Parameters<JobStore['writeAssistantProgress']>
                ) => {
                  const payload = args[7]
                  const session = JSON.parse(payload) as {
                    turns?: Array<{ steps?: Array<{ tool?: string }> }>
                  }
                  const containsRunReference = session.turns?.some((turn) =>
                    turn.steps?.some((step) => step.tool === 'run_reference')
                  )
                  if (containsRunReference && !injectedFailure) {
                    injectedFailure = true
                    throw new Error('Injected failure after JobRun creation')
                  }
                  return target.writeAssistantProgress(...args)
                }
              }
              const value = Reflect.get(target, property, target)
              return typeof value === 'function' ? value.bind(target) : value
            },
          }) as JobStore
        },
      }
    )
  })

  it('projects an expired planner lease for explicit retry without GET work', async () => {
    let currentTime = new Date()
    let announceFirstModelCall: () => void = () => undefined
    const firstModelCallStarted = new Promise<void>((resolve) => {
      announceFirstModelCall = resolve
    })
    let releaseFirstModelCall: () => void = () => undefined
    const firstModelCallGate = new Promise<void>((resolve) => {
      releaseFirstModelCall = resolve
    })
    let modelCalls = 0
    const modelRequests: string[] = []
    let firstCallSignal: AbortSignal | undefined
    const assistantLlm: LlmClient = {
      async completeJson<T>(request, options) {
        modelCalls += 1
        modelRequests.push(
          JSON.stringify({ system: request.system, user: request.user })
        )
        if (modelCalls === 1) {
          firstCallSignal = options?.signal
          announceFirstModelCall()
          await firstModelCallGate
        }
        return {
          data: { kind: 'final', reply: '已基于原岗位资料继续完成分析。' } as T,
          metadata: {
            provider: 'synthetic-test',
            model: 'assistant-fake',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    await withAuthServer(
      async (baseUrl) => {
        const cookie = await registerUser(
          baseUrl,
          'assistant-expired-lease@example.com'
        )
        const headers = {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:5173',
          Cookie: cookie,
        }
        const jobId = randomUUID()
        const jobDescription =
          'A synthetic internship requiring TypeScript and documented testing.'
        const createdJob = await fetch(`${baseUrl}/v1/jobs`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            id: jobId,
            job: {
              title: 'Synthetic Intern',
              company: 'Synthetic Lab',
              location: '',
              sourceUrl: '',
              jobDescription,
              status: 'saved',
              notes: '',
              appliedOn: null,
              nextActionOn: null,
            },
          }),
        })
        expect(createdJob.status).toBe(201)
        const message = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/messages`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              idempotencyKey: 'assistant-expired-planner-key',
              message: '分析这个岗位的要求。',
              expectedRevision: 0,
              expectedSessionId: null,
            }),
          }
        )
        expect(message.status).toBe(202)
        await firstModelCallStarted

        const activeRead = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant`,
          { headers }
        )
        const activeSession = (await activeRead.json()).data
          .session as AssistantHttpSession
        expect(activeSession.turns[0]?.status).toBe('running')
        expect(firstCallSignal?.aborted).toBe(false)
        const activeRevision = activeSession.revision

        currentTime = new Date(currentTime.getTime() + 6 * 60 * 1_000)
        const staleRead = await fetch(`${baseUrl}/v1/jobs/${jobId}/assistant`, {
          headers,
        })
        const staleSession = (await staleRead.json()).data
          .session as AssistantHttpSession
        expect(staleSession.turns[0]).toMatchObject({
          status: 'outcome_unknown',
          needsInput: true,
          error: { code: 'assistant_turn_lease_expired' },
        })
        expect(staleSession.revision).toBe(activeRevision)
        const staleAgain = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant`,
          { headers }
        )
        expect((await staleAgain.json()).data.session).toEqual(staleSession)
        expect(modelCalls).toBe(1)

        const retry = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/turns/${staleSession.turns[0]?.id}/retry`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              expectedSessionId: staleSession.id,
              expectedRevision: staleSession.revision,
            }),
          }
        )
        expect(retry.status).toBe(202)
        let finishedSession: AssistantHttpSession | null = null
        for (let attempt = 0; attempt < 60; attempt++) {
          const read = await fetch(`${baseUrl}/v1/jobs/${jobId}/assistant`, {
            headers,
          })
          finishedSession = (await read.json()).data
            .session as AssistantHttpSession
          if (finishedSession.turns[0]?.status === 'completed') break
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
        expect(finishedSession?.turns[0]?.status).toBe('completed')
        expect(modelCalls).toBe(2)
        expect(modelRequests[1]).toContain(jobDescription)

        const chat = (method: string) =>
          fetch(`${baseUrl}/v1/chat`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ message: method, history: [] }),
          })
        expect((await chat('Quota check one')).status).toBe(200)
        expect((await chat('Quota check two')).status).toBe(429)
        releaseFirstModelCall()
        await new Promise((resolve) => setTimeout(resolve, 20))
      },
      {
        agent: answeringChatAgent(),
        assistantLlm,
        runtime: { providerMode: 'model' },
        workRateLimit: { limit: 3, windowMs: 60 * 60_000 },
        now: () => currentTime,
      }
    )
  })

  it('does not cancel an assistant turn while its approved Job Run is being reserved', async () => {
    let announceReservation: () => void = () => undefined
    let releaseReservation: () => void = () => undefined
    const reservationEntered = new Promise<void>((resolve) => {
      announceReservation = resolve
    })
    const reservationGate = new Promise<void>((resolve) => {
      releaseReservation = resolve
    })
    const assistantCalls: string[] = []
    const assistantLlm: LlmClient = {
      async completeJson<T>(request) {
        assistantCalls.push(request.schemaName)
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
    const runService = new ResumeAgentRunService(fakeAgent(), {
      store: new InMemoryRunStore(),
      schedule: () => undefined,
    })
    await withAuthServer(
      async (baseUrl) => {
        const cookie = await registerUser(
          baseUrl,
          'assistant-cancel-race@example.com'
        )
        const headers = {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:5173',
          Cookie: cookie,
        }
        const draft = createEmptyStudentResumeDraft()
        draft.basics.name = 'Synthetic Applicant'
        const resumeResponse = await fetch(`${baseUrl}/v1/resumes/current`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ draft, expectedRevision: 0 }),
        })
        expect(resumeResponse.status).toBe(200)
        const jobId = randomUUID()
        const createdJob = await fetch(`${baseUrl}/v1/jobs`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            id: jobId,
            job: {
              title: 'Synthetic Intern',
              company: 'Synthetic Lab',
              location: '',
              sourceUrl: '',
              jobDescription:
                'A synthetic internship for cancellation race tests.',
              status: 'saved',
              notes: '',
              appliedOn: null,
              nextActionOn: null,
            },
          }),
        })
        expect(createdJob.status).toBe(201)
        const message = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/messages`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              idempotencyKey: 'assistant-cancel-race-message-key',
              message: '请为这个岗位准备一份定制简历。',
              expectedRevision: 0,
              expectedSessionId: null,
            }),
          }
        )
        expect(message.status).toBe(202)
        let proposalSession: AssistantHttpSession | null = null
        for (let attempt = 0; attempt < 60; attempt++) {
          const read = await fetch(`${baseUrl}/v1/jobs/${jobId}/assistant`, {
            headers,
          })
          proposalSession = (await read.json()).data
            .session as AssistantHttpSession | null
          if (proposalSession?.turns[0]?.status === 'awaiting_confirmation') {
            break
          }
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
        const proposal = proposalSession
        const turn = proposal?.turns[0]
        if (!proposal || !turn) {
          throw new Error('Assistant proposal was not persisted')
        }

        const confirming = fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/turns/${turn.id}/confirm`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              expectedSessionId: proposal.id,
              expectedRevision: proposal.revision,
              decision: 'approve',
            }),
          }
        )
        await reservationEntered
        const confirmingSession = (
          await (
            await fetch(`${baseUrl}/v1/jobs/${jobId}/assistant`, { headers })
          ).json()
        ).data.session as AssistantHttpSession
        const cancel = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/assistant/turns/${turn.id}/cancel`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              expectedSessionId: confirmingSession.id,
              expectedRevision: confirmingSession.revision,
            }),
          }
        )
        expect(cancel.status).toBe(409)
        expect(await cancel.json()).toMatchObject({
          error: { code: 'assistant_confirmation_in_progress' },
        })

        releaseReservation()
        const confirmed = await confirming
        const confirmedPayload = await confirmed.json()
        expect(confirmed.status, JSON.stringify(confirmedPayload)).toBe(202)
        expect(assistantCalls).toEqual(['CareerAssistantDecision'])
        const finalSession = (
          await (
            await fetch(`${baseUrl}/v1/jobs/${jobId}/assistant`, { headers })
          ).json()
        ).data.session as AssistantHttpSession
        expect(finalSession.turns[0]).toMatchObject({
          status: 'completed',
          steps: [
            expect.objectContaining({
              tool: 'tailor_resume',
              status: 'succeeded',
            }),
            expect.objectContaining({ tool: 'run_reference' }),
          ],
        })
        const job = (
          await (await fetch(`${baseUrl}/v1/jobs/${jobId}`, { headers })).json()
        ).data.job
        expect(job.runs).toHaveLength(1)
      },
      {
        runService,
        assistantLlm,
        runtime: { providerMode: 'model' },
        jobStoreFactory(service) {
          const store = new AuthServiceJobStore(service)
          return new Proxy(store, {
            get(target, property) {
              if (property === 'reserveJobRun') {
                return async (
                  ...args: Parameters<JobStore['reserveJobRun']>
                ) => {
                  announceReservation()
                  await reservationGate
                  return target.reserveJobRun(...args)
                }
              }
              const value = Reflect.get(target, property, target)
              return typeof value === 'function' ? value.bind(target) : value
            },
          }) as JobStore
        },
      }
    )
  })

  it('marks a non-reusable Run ID missing after request conflict and releases the pending Job', async () => {
    const runService = new ResumeAgentRunService(fakeAgent(), {
      store: new InMemoryRunStore(),
      schedule: () => undefined,
    })
    const startSpy = vi
      .spyOn(runService, 'start')
      .mockRejectedValue(new RunStartConflictError('request_mismatch'))

    await withAuthServer(
      async (baseUrl) => {
        const cookie = await registerUser(baseUrl, 'jobs-conflict@example.com')
        const headers = {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:5173',
          Cookie: cookie,
        }
        const draft = createEmptyStudentResumeDraft()
        draft.basics.name = 'Synthetic Applicant'
        const savedResume = await fetch(`${baseUrl}/v1/resumes/current`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ draft, expectedRevision: 0 }),
        })
        expect(savedResume.status).toBe(200)
        const resume = (await savedResume.json()).data
        const jobId = randomUUID()
        const job = {
          title: '实习生',
          company: '',
          location: '',
          sourceUrl: '',
          jobDescription: '实习生岗位，参与产品研发并协助团队完成开发任务。',
          status: 'saved',
          notes: '',
          appliedOn: null,
          nextActionOn: null,
        }
        const created = await fetch(`${baseUrl}/v1/jobs`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ id: jobId, job }),
        })
        expect(created.status).toBe(201)

        const start = await fetch(`${baseUrl}/v1/jobs/${jobId}/runs`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            idempotencyKey: 'conflict-run-key-1',
            expectedJobRevision: 1,
            expectedResumeId: resume.id,
            expectedResumeRevision: resume.revision,
          }),
        })
        expect(start.status).toBe(409)
        expect(await start.json()).toMatchObject({
          error: { code: 'job_run_start_conflict' },
        })
        expect(startSpy).toHaveBeenCalledTimes(1)

        const detail = await fetch(`${baseUrl}/v1/jobs/${jobId}`, { headers })
        const record = (await detail.json()).data.job
        expect(record.runs[0]).toMatchObject({
          state: 'missing',
          runStatus: null,
        })
        const retry = await fetch(
          `${baseUrl}/v1/jobs/${jobId}/runs/${record.runs[0].runId}/retry`,
          { method: 'POST', headers }
        )
        expect(retry.status).toBe(410)
        expect(startSpy).toHaveBeenCalledTimes(1)

        const deleted = await fetch(`${baseUrl}/v1/jobs/${jobId}`, {
          method: 'DELETE',
          headers,
          body: JSON.stringify({ expectedRevision: record.revision }),
        })
        expect(deleted.status).toBe(204)
      },
      { runService }
    )
  })

  it('registers, identifies, logs out, and logs a user back in with an HttpOnly cookie', async () => {
    await withAuthServer(async (baseUrl) => {
      const headers = {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
      }
      const registration = await fetch(`${baseUrl}/v1/auth/register`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          email: ' USER@example.com ',
          password: 'correct horse battery staple',
        }),
      })
      expect(registration.status).toBe(201)
      expect(registration.headers.get('access-control-allow-origin')).toBe(
        'http://localhost:5173'
      )
      expect(registration.headers.get('access-control-allow-credentials')).toBe(
        'true'
      )
      expect(registration.headers.get('set-cookie')).toMatch(
        /^yamlresume_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax/u
      )
      const cookie = sessionCookie(registration)
      const registered = (await registration.json()) as {
        data?: { user?: { email?: string }; token?: string }
      }
      expect(registered.data?.user?.email).toBe('user@example.com')
      expect(registered.data).not.toHaveProperty('token')

      const me = await fetch(`${baseUrl}/v1/auth/me`, {
        headers: { Cookie: cookie, Origin: 'http://localhost:5173' },
      })
      expect(me.status).toBe(200)
      expect((await me.json()) as unknown).toMatchObject({
        data: { email: 'user@example.com' },
      })
      const duplicateCookie = await fetch(`${baseUrl}/v1/auth/me`, {
        headers: { Cookie: `${cookie}; ${cookie}` },
      })
      expect(duplicateCookie.status).toBe(401)

      const logout = await fetch(`${baseUrl}/v1/auth/logout`, {
        method: 'POST',
        headers: { Cookie: cookie, Origin: 'http://localhost:5173' },
      })
      expect(logout.status).toBe(204)
      expect(logout.headers.get('set-cookie')).toContain('Max-Age=0')
      expect(
        await fetch(`${baseUrl}/v1/auth/me`, { headers: { Cookie: cookie } })
      ).toMatchObject({ status: 401 })

      const login = await fetch(`${baseUrl}/v1/auth/login`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          email: 'user@example.com',
          password: 'correct horse battery staple',
        }),
      })
      expect(login.status).toBe(200)
      expect(sessionCookie(login)).not.toBe(cookie)
    })
  })

  it('stores and deletes provider API keys without returning plaintext', async () => {
    await withAuthServer(async (baseUrl) => {
      const cookie = await registerUser(baseUrl, 'user@example.com')
      const headers = {
        Cookie: cookie,
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
      }
      const secret = 'sk-provider-secret'
      const put = await fetch(`${baseUrl}/v1/provider-credentials/openai`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ apiKey: secret }),
      })
      expect(put.status).toBe(200)
      expect(await put.text()).not.toContain(secret)

      const list = await fetch(`${baseUrl}/v1/provider-credentials`, {
        headers: { Cookie: cookie, Origin: 'http://localhost:5173' },
      })
      expect(list.status).toBe(200)
      const listed = await list.text()
      expect(listed).toContain('openai')
      expect(listed).not.toContain(secret)

      const deleted = await fetch(`${baseUrl}/v1/provider-credentials/openai`, {
        method: 'DELETE',
        headers,
      })
      expect(deleted.status).toBe(204)
      const empty = await fetch(`${baseUrl}/v1/provider-credentials`, {
        headers: { Cookie: cookie },
      })
      expect(await empty.json()).toMatchObject({ data: [] })
    })
  })

  it('accepts only the configured browser origin for credentialed mutations', async () => {
    await withAuthServer(async (baseUrl) => {
      const preflight = await fetch(`${baseUrl}/v1/auth/login`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:5173',
          'Access-Control-Request-Method': 'POST',
        },
      })
      expect(preflight.status).toBe(204)
      expect(preflight.headers.get('access-control-allow-origin')).toBe(
        'http://localhost:5173'
      )
      expect(preflight.headers.get('access-control-allow-credentials')).toBe(
        'true'
      )

      const rejected = await fetch(`${baseUrl}/v1/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example',
        },
        body: JSON.stringify({
          email: 'user@example.com',
          password: 'correct horse battery staple',
        }),
      })
      expect(rejected.status).toBe(403)
      expect(rejected.headers.get('access-control-allow-origin')).toBeNull()
    })
  })

  it.each(['http://localhost:3130', 'http://127.0.0.1:3130'])(
    'allows credentialed requests from the local browser origin %s without auth',
    async (origin) => {
      await withNoAuthServer(async (baseUrl) => {
        const preflight = await fetch(`${baseUrl}/v1/capabilities`, {
          method: 'OPTIONS',
          headers: {
            Origin: origin,
            'Access-Control-Request-Method': 'GET',
            'Access-Control-Request-Headers': 'X-Request-Id',
          },
        })

        expect(preflight.status).toBe(204)
        expect(preflight.headers.get('access-control-allow-origin')).toBe(
          origin
        )
        expect(preflight.headers.get('access-control-allow-credentials')).toBe(
          'true'
        )
        expect(preflight.headers.get('vary')).toContain('Origin')

        const capabilities = await fetch(`${baseUrl}/v1/capabilities`, {
          headers: { Origin: origin },
        })
        expect(capabilities.status).toBe(200)
        expect(capabilities.headers.get('access-control-allow-origin')).toBe(
          origin
        )
        expect(
          capabilities.headers.get('access-control-allow-credentials')
        ).toBe('true')
      })
    }
  )

  it.each([
    'https://evil.example',
    'http://localhost.evil:3130',
    'http://127.0.0.1.evil:3130',
    'http://localhost:3130/path',
    'http://localhost:3130@evil.example',
    'null',
    'not-an-origin',
  ])('rejects an untrusted no-auth Origin header %s', async (origin) => {
    await withNoAuthServer(async (baseUrl) => {
      const preflight = await fetch(`${baseUrl}/v1/chat`, {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'POST',
        },
      })

      expect(preflight.status).toBe(403)
      expect(preflight.headers.get('access-control-allow-origin')).toBeNull()
      expect(
        preflight.headers.get('access-control-allow-credentials')
      ).toBeNull()

      const get = await fetch(`${baseUrl}/v1/capabilities`, {
        headers: { Origin: origin },
      })
      expect(get.status).toBe(403)
      expect(get.headers.get('access-control-allow-origin')).toBeNull()

      const post = await fetch(`${baseUrl}/v1/chat`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'hello' }),
      })
      expect(post.status).toBe(403)
      expect(post.headers.get('access-control-allow-origin')).toBeNull()
    })
  })

  it('respects an explicit no-auth CORS_ORIGIN as one exact credentialed origin', async () => {
    await withNoAuthServer(
      async (baseUrl) => {
        const allowed = await fetch(`${baseUrl}/v1/capabilities`, {
          method: 'OPTIONS',
          headers: {
            Origin: 'https://resume.example',
            'Access-Control-Request-Method': 'GET',
          },
        })
        expect(allowed.status).toBe(204)
        expect(allowed.headers.get('access-control-allow-origin')).toBe(
          'https://resume.example'
        )
        expect(allowed.headers.get('access-control-allow-credentials')).toBe(
          'true'
        )

        const rejected = await fetch(`${baseUrl}/v1/capabilities`, {
          method: 'OPTIONS',
          headers: {
            Origin: 'https://other.example',
            'Access-Control-Request-Method': 'GET',
          },
        })
        expect(rejected.status).toBe(403)
        expect(rejected.headers.get('access-control-allow-origin')).toBeNull()
      },
      { CORS_ORIGIN: 'https://resume.example' }
    )
  })

  it('rejects an explicit wildcard no-auth CORS_ORIGIN', () => {
    expect(() =>
      createAgentApiServer({ agent: fakeAgent(), env: { CORS_ORIGIN: '*' } })
    ).toThrow('Agent API runtime configuration is invalid.')
  })

  it('returns stable client errors for malformed authentication and credential bodies', async () => {
    await withAuthServer(async (baseUrl) => {
      const malformedRegistration = await fetch(`${baseUrl}/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{',
      })
      expect(malformedRegistration.status).toBe(400)
      expect(await malformedRegistration.json()).toMatchObject({
        error: { code: 'invalid_registration' },
      })

      const cookie = await registerUser(baseUrl, 'user@example.com')
      const malformedCredential = await fetch(
        `${baseUrl}/v1/provider-credentials/openai`,
        {
          method: 'PUT',
          headers: {
            Cookie: cookie,
            'Content-Type': 'application/json',
          },
          body: '{',
        }
      )
      expect(malformedCredential.status).toBe(400)
      expect(await malformedCredential.json()).toMatchObject({
        error: { code: 'invalid_provider_credential' },
      })
    })
  })

  it('requires authentication and isolates asynchronous runs by owner', async () => {
    await withAuthServer(async (baseUrl) => {
      const request = {
        jobDescription:
          'We need a TypeScript Engineer to build reliable systems.',
        candidate: {
          resume: {
            content: {
              basics: { name: 'Ada Lovelace' },
              education: [],
            },
            layouts: [{ engine: 'html', template: 'calm' }],
          },
        },
      }
      const anonymous = await fetch(`${baseUrl}/v1/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      })
      expect(anonymous.status).toBe(401)

      const firstCookie = await registerUser(baseUrl, 'first@example.com')
      const secondCookie = await registerUser(
        baseUrl,
        'second@example.com',
        'another correct horse battery staple'
      )
      const create = await fetch(`${baseUrl}/v1/runs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: firstCookie,
        },
        body: JSON.stringify(request),
      })
      expect(create.status).toBe(202)
      const created = (await create.json()) as { data: { id: string } }

      const crossUser = await fetch(`${baseUrl}/v1/runs/${created.data.id}`, {
        headers: { Cookie: secondCookie },
      })
      expect(crossUser.status).toBe(404)
      expect(crossUser.headers.get('cache-control')).toBe('no-store')
      expect(crossUser.headers.get('pragma')).toBe('no-cache')
      for (const path of ['/versions', '/versions/generated']) {
        const hiddenVersion = await fetch(
          `${baseUrl}/v1/runs/${created.data.id}${path}`,
          { headers: { Cookie: secondCookie } }
        )
        expect(hiddenVersion.status).toBe(404)
      }
      const hiddenSave = await fetch(
        `${baseUrl}/v1/runs/${created.data.id}/versions`,
        {
          method: 'POST',
          headers: { Cookie: secondCookie, 'Content-Type': 'application/json' },
          body: '{}',
        }
      )
      expect(hiddenSave.status).toBe(404)
      const owner = await fetch(`${baseUrl}/v1/runs/${created.data.id}`, {
        headers: { Cookie: firstCookie },
      })
      expect(owner.status).toBe(200)
      expect(owner.headers.get('cache-control')).toBe('no-store')
      expect(owner.headers.get('pragma')).toBe('no-cache')
    })
  })

  it('returns an owner-only rewrite suggestion for a completed Run without saving it', async () => {
    const store = new InMemoryRunStore()
    const runId = 'run-paragraph-rewrite'
    const agent = fakeAgent()
    const suggestion = {
      targetPath: '/content/basics/summary',
      originalText: 'Original summary',
      suggestedText: 'A concise summary.',
      explanation: 'Shortened the sentence while keeping the same claim.',
      evidenceIds: ['trusted-evidence-1'],
      warnings: [],
    }
    const suggestRewrite = vi.fn(async () => suggestion)
    ;(
      agent as unknown as {
        suggestRewrite: (
          request: unknown,
          result: unknown,
          options?: { signal?: AbortSignal }
        ) => Promise<unknown>
      }
    ).suggestRewrite = suggestRewrite
    const runService = new ResumeAgentRunService(agent, {
      store,
      idFactory: () => runId,
      schedule: () => undefined,
    })

    await withAuthServer(
      async (baseUrl) => {
        const ownerCookie = await registerUser(
          baseUrl,
          'rewrite-owner@example.com'
        )
        const otherCookie = await registerUser(
          baseUrl,
          'rewrite-other@example.com'
        )
        const origin = 'http://localhost:5173'
        const runRequest = {
          jobDescription:
            'We need a TypeScript engineer to build reliable systems.',
          candidate: {
            resume: {
              content: {
                basics: {
                  name: 'Synthetic Rewrite Candidate',
                  summary: 'Original summary',
                },
                education: [],
              },
              layouts: [{ engine: 'html', template: 'calm' }],
            },
          },
        }
        const created = await fetch(`${baseUrl}/v1/runs`, {
          method: 'POST',
          headers: {
            Cookie: ownerCookie,
            Origin: origin,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(runRequest),
        })
        expect(created.status).toBe(202)

        const rewritePath = `${baseUrl}/v1/runs/${runId}/rewrite-suggestion`
        const input = {
          documentYaml:
            'content:\n  basics:\n    name: Synthetic Rewrite Candidate\n    summary: Original summary\n  education: []\nlayouts:\n  - engine: html\n    template: calm',
          targetPath: '/content/basics/summary',
          originalText: 'Original summary',
          instruction: 'Make it more concise.',
        }
        const anonymous = await fetch(rewritePath, {
          method: 'POST',
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        })
        expect(anonymous.status).toBe(401)
        expect(anonymous.headers.get('cache-control')).toBe('no-store')

        const hidden = await fetch(rewritePath, {
          method: 'POST',
          headers: {
            Cookie: otherCookie,
            Origin: origin,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(input),
        })
        expect(hidden.status).toBe(404)
        expect(await hidden.json()).toMatchObject({
          error: { code: 'run_not_found' },
        })

        const active = await fetch(rewritePath, {
          method: 'POST',
          headers: {
            Cookie: ownerCookie,
            Origin: origin,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(input),
        })
        expect(active.status).toBe(409)
        expect(await active.json()).toMatchObject({
          error: { code: 'run_not_completed' },
        })
        expect(suggestRewrite).not.toHaveBeenCalled()

        const stored = await store.get(runId)
        if (!stored) throw new Error('Expected the queued synthetic Run')
        const trustedResult = {
          status: 'completed',
          resume: runRequest.candidate.resume,
          sourceEvidence: [
            {
              id: 'trusted-evidence-1',
              path: 'work[0].summary',
              section: 'Work',
              text: 'Built reliable TypeScript systems.',
            },
          ],
        }
        const completedSnapshot = {
          ...stored.snapshot,
          status: 'completed' as const,
          result: trustedResult as never,
        }
        expect(
          await store.compareAndSet({ ...stored, snapshot: completedSnapshot })
        ).toBe(true)

        const stale = await fetch(rewritePath, {
          method: 'POST',
          headers: {
            Cookie: ownerCookie,
            Origin: origin,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ...input, originalText: 'Old summary' }),
        })
        expect(stale.status).toBe(409)
        expect(await stale.json()).toMatchObject({
          error: { code: 'stale_rewrite_target' },
        })
        expect(suggestRewrite).not.toHaveBeenCalled()

        const forgedEvidence = await fetch(rewritePath, {
          method: 'POST',
          headers: {
            Cookie: ownerCookie,
            Origin: origin,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ...input, evidenceIds: ['forged-evidence'] }),
        })
        expect(forgedEvidence.status).toBe(400)
        expect(await forgedEvidence.json()).toMatchObject({
          error: { code: 'invalid_rewrite_request' },
        })
        expect(suggestRewrite).not.toHaveBeenCalled()

        suggestRewrite.mockRejectedValueOnce(
          new LlmRequestError('secret provider response must stay private')
        )
        const failed = await fetch(rewritePath, {
          method: 'POST',
          headers: {
            Cookie: ownerCookie,
            Origin: origin,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(input),
        })
        const failureBody = await failed.json()
        expect(failed.status).toBe(502)
        expect(failureBody).toMatchObject({
          error: { code: 'llm_request_failed' },
        })
        expect(JSON.stringify(failureBody)).not.toContain('secret provider')

        suggestRewrite.mockRejectedValueOnce(
          new ParagraphRewriteError(
            'unsupported_rewrite_fact',
            'raw model output must stay private'
          )
        )
        const unsupportedFact = await fetch(rewritePath, {
          method: 'POST',
          headers: {
            Cookie: ownerCookie,
            Origin: origin,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(input),
        })
        const unsupportedFactBody = await unsupportedFact.json()
        expect(unsupportedFact.status).toBe(422)
        expect(unsupportedFactBody).toMatchObject({
          error: { code: 'unsupported_rewrite_fact' },
        })
        expect(JSON.stringify(unsupportedFactBody)).not.toContain('raw model')

        suggestRewrite.mockRejectedValueOnce(
          new LlmRequestError('private timeout details', { reason: 'timeout' })
        )
        const timedOut = await fetch(rewritePath, {
          method: 'POST',
          headers: {
            Cookie: ownerCookie,
            Origin: origin,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(input),
        })
        const timeoutBody = await timedOut.json()
        expect(timedOut.status).toBe(504)
        expect(timeoutBody).toMatchObject({
          error: { code: 'rewrite_timed_out' },
        })
        expect(JSON.stringify(timeoutBody)).not.toContain('private timeout')

        const rewritten = await fetch(rewritePath, {
          method: 'POST',
          headers: {
            Cookie: ownerCookie,
            Origin: origin,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(input),
        })
        expect(
          rewritten.status,
          JSON.stringify(await rewritten.clone().json())
        ).toBe(200)
        expect(rewritten.headers.get('cache-control')).toBe('no-store')
        expect(await rewritten.json()).toMatchObject({ data: suggestion })
        expect(suggestRewrite).toHaveBeenCalledWith(
          input,
          trustedResult,
          expect.objectContaining({ signal: expect.any(AbortSignal) })
        )
        expect(await store.get(runId)).toMatchObject({
          snapshot: completedSnapshot,
        })

        const limited = await fetch(rewritePath, {
          method: 'POST',
          headers: {
            Cookie: ownerCookie,
            Origin: origin,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(input),
        })
        expect(limited.status).toBe(429)
        expect(await limited.json()).toMatchObject({
          error: { code: 'work_rate_limited' },
        })
        expect(suggestRewrite).toHaveBeenCalledTimes(4)

        const shared = await fetch(`${baseUrl}/v1/chat`, {
          method: 'POST',
          headers: {
            Cookie: otherCookie,
            Origin: origin,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ message: 'Help me improve this resume.' }),
        })
        expect(shared.status).toBe(429)
        expect(await shared.json()).toMatchObject({
          error: { code: 'work_rate_limited' },
        })
      },
      {
        agent,
        runService,
        workRateLimit: {
          limit: 5,
          windowMs: 60_000,
          global: { limit: 5, windowMs: 60_000 },
        },
      }
    )
  })

  it('rejects rewrite suggestions in offline mode without spending work quota', async () => {
    const store = new InMemoryRunStore()
    const runId = 'run-offline-rewrite'
    const agent = answeringChatAgent()
    const suggestRewrite = vi.fn(async () => {
      throw new Error('offline rewrites must not reach the model method')
    })
    ;(
      agent as unknown as {
        suggestRewrite: (
          request: unknown,
          result: unknown,
          options?: { signal?: AbortSignal }
        ) => Promise<unknown>
      }
    ).suggestRewrite = suggestRewrite
    const runService = new ResumeAgentRunService(agent, {
      store,
      idFactory: () => runId,
      schedule: () => undefined,
    })

    await withAuthServer(
      async (baseUrl) => {
        const cookie = await registerUser(
          baseUrl,
          'offline-rewrite@example.com'
        )
        const origin = 'http://localhost:5173'
        const created = await fetch(`${baseUrl}/v1/runs`, {
          method: 'POST',
          headers: {
            Cookie: cookie,
            Origin: origin,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            jobDescription:
              'We need a TypeScript engineer to build reliable systems.',
            candidate: {
              resume: {
                content: {
                  basics: {
                    name: 'Synthetic Offline Candidate',
                    summary: 'Original summary',
                  },
                  education: [],
                },
                layouts: [{ engine: 'html', template: 'calm' }],
              },
            },
          }),
        })
        expect(created.status).toBe(202)
        const stored = await store.get(runId)
        if (!stored) throw new Error('Expected the queued synthetic Run')
        expect(
          await store.compareAndSet({
            ...stored,
            snapshot: {
              ...stored.snapshot,
              status: 'completed',
              result: {
                status: 'completed',
                resume: {
                  content: {
                    basics: {
                      name: 'Synthetic Offline Candidate',
                      summary: 'Original summary',
                    },
                    education: [],
                  },
                  layouts: [{ engine: 'html', template: 'calm' }],
                },
                sourceEvidence: [],
              } as never,
            },
          })
        ).toBe(true)

        const input = {
          documentYaml:
            'content:\n  basics:\n    name: Synthetic Offline Candidate\n    summary: Original summary\n  education: []\nlayouts:\n  - engine: html\n    template: calm',
          targetPath: '/content/basics/summary',
          originalText: 'Original summary',
          instruction: 'Make it more concise.',
        }
        const rewrite = await fetch(
          `${baseUrl}/v1/runs/${runId}/rewrite-suggestion`,
          {
            method: 'POST',
            headers: {
              Cookie: cookie,
              Origin: origin,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(input),
          }
        )
        expect(rewrite.status).toBe(503)
        expect(await rewrite.json()).toMatchObject({
          error: { code: 'rewrite_unavailable_offline' },
        })
        expect(rewrite.headers.get('cache-control')).toBe('no-store')
        expect(suggestRewrite).not.toHaveBeenCalled()

        const chat = await fetch(`${baseUrl}/v1/chat`, {
          method: 'POST',
          headers: {
            Cookie: cookie,
            Origin: origin,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ message: 'Help me improve this resume.' }),
        })
        expect(chat.status).toBe(200)
      },
      {
        agent,
        runService,
        runtime: { providerMode: 'offline' },
        workRateLimit: { limit: 2, windowMs: 60_000 },
      }
    )
  })

  it('aborts the provider signal when a rewrite caller disconnects', async () => {
    const store = new InMemoryRunStore()
    const runId = 'run-disconnected-rewrite'
    const agent = answeringChatAgent()
    let markStarted = () => undefined
    let markAborted = () => undefined
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    const aborted = new Promise<void>((resolve) => {
      markAborted = resolve
    })
    let providerSignal: AbortSignal | undefined
    const suggestRewrite = vi.fn(
      async (
        _request: unknown,
        _result: unknown,
        options?: { signal?: AbortSignal }
      ) => {
        providerSignal = options?.signal
        markStarted()
        if (!providerSignal) throw new Error('Expected an abort signal')
        if (providerSignal.aborted) {
          markAborted()
          return undefined
        }
        await new Promise<void>((resolve) => {
          providerSignal?.addEventListener(
            'abort',
            () => {
              markAborted()
              resolve()
            },
            { once: true }
          )
        })
        return undefined
      }
    )
    ;(
      agent as unknown as {
        suggestRewrite: (
          request: unknown,
          result: unknown,
          options?: { signal?: AbortSignal }
        ) => Promise<unknown>
      }
    ).suggestRewrite = suggestRewrite
    const runService = new ResumeAgentRunService(agent, {
      store,
      idFactory: () => runId,
      schedule: () => undefined,
    })

    await withAuthServer(
      async (baseUrl) => {
        const cookie = await registerUser(
          baseUrl,
          'disconnect-rewrite@example.com'
        )
        const origin = 'http://localhost:5173'
        const created = await fetch(`${baseUrl}/v1/runs`, {
          method: 'POST',
          headers: {
            Cookie: cookie,
            Origin: origin,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            jobDescription:
              'We need a TypeScript engineer to build reliable systems.',
            candidate: {
              resume: {
                content: {
                  basics: {
                    name: 'Synthetic Disconnect Candidate',
                    summary: 'Original summary',
                  },
                  education: [],
                },
                layouts: [{ engine: 'html', template: 'calm' }],
              },
            },
          }),
        })
        expect(created.status).toBe(202)
        const stored = await store.get(runId)
        if (!stored) throw new Error('Expected the queued synthetic Run')
        expect(
          await store.compareAndSet({
            ...stored,
            snapshot: {
              ...stored.snapshot,
              status: 'completed',
              result: {
                status: 'completed',
                resume: {
                  content: {
                    basics: {
                      name: 'Synthetic Disconnect Candidate',
                      summary: 'Original summary',
                    },
                    education: [],
                  },
                  layouts: [{ engine: 'html', template: 'calm' }],
                },
                sourceEvidence: [],
              } as never,
            },
          })
        ).toBe(true)

        const controller = new AbortController()
        const response = fetch(
          `${baseUrl}/v1/runs/${runId}/rewrite-suggestion`,
          {
            method: 'POST',
            headers: {
              Cookie: cookie,
              Origin: origin,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              documentYaml:
                'content:\n  basics:\n    name: Synthetic Disconnect Candidate\n    summary: Original summary\n  education: []\nlayouts:\n  - engine: html\n    template: calm',
              targetPath: '/content/basics/summary',
              originalText: 'Original summary',
              instruction: 'Make it more concise.',
            }),
            signal: controller.signal,
          }
        )
        await started
        controller.abort()
        await response.catch(() => undefined)
        await aborted
        expect(providerSignal?.aborted).toBe(true)
      },
      { agent, runService }
    )
  })

  it('deletes only the owner’s terminal Run and releases its ownership row', async () => {
    const store = new InMemoryRunStore()
    const runId = 'run-delete-over-http'
    const runService = new ResumeAgentRunService(fakeAgent(), {
      store,
      idFactory: () => runId,
      schedule: () => undefined,
    })

    await withAuthServer(
      async (baseUrl) => {
        const ownerCookie = await registerUser(
          baseUrl,
          'delete-owner@example.com'
        )
        const otherCookie = await registerUser(
          baseUrl,
          'delete-other@example.com'
        )
        const headers = {
          'Content-Type': 'application/json',
          Cookie: ownerCookie,
          Origin: 'http://localhost:5173',
        }
        const created = await fetch(`${baseUrl}/v1/runs`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            jobDescription:
              'We need a TypeScript engineer to build reliable systems.',
            candidate: {
              resume: {
                content: {
                  basics: { name: 'Synthetic Delete Candidate' },
                  education: [],
                },
                layouts: [{ engine: 'html', template: 'calm' }],
              },
            },
          }),
        })
        expect(created.status).toBe(202)
        expect((await store.get(runId))?.snapshot.status).toBe('queued')

        const ownerRead = await fetch(`${baseUrl}/v1/runs/${runId}`, {
          headers: { Cookie: ownerCookie, Origin: 'http://localhost:5173' },
        })
        expect(ownerRead.status).toBe(200)
        expect(ownerRead.headers.get('cache-control')).toBe('no-store')
        expect(ownerRead.headers.get('pragma')).toBe('no-cache')

        const hiddenDelete = await fetch(`${baseUrl}/v1/runs/${runId}`, {
          method: 'DELETE',
          headers: { Cookie: otherCookie, Origin: 'http://localhost:5173' },
        })
        expect(hiddenDelete.status).toBe(404)
        expect(await hiddenDelete.json()).toMatchObject({
          error: { code: 'run_not_found' },
        })

        const activeDelete = await fetch(`${baseUrl}/v1/runs/${runId}`, {
          method: 'DELETE',
          headers,
        })
        const activeDeletePayload = await activeDelete.json()
        expect(activeDelete.status, JSON.stringify(activeDeletePayload)).toBe(
          409
        )
        expect(activeDeletePayload).toMatchObject({
          error: { code: 'run_not_deletable' },
        })

        const current = await store.get(runId)
        if (!current) throw new Error('Expected stored Run')
        expect(
          await store.compareAndSet({
            ...current,
            snapshot: { ...current.snapshot, status: 'failed' },
          })
        ).toBe(true)

        const deleted = await fetch(`${baseUrl}/v1/runs/${runId}`, {
          method: 'DELETE',
          headers,
        })
        expect(deleted.status).toBe(204)
        expect(await deleted.text()).toBe('')
        expect(await store.get(runId)).toBeUndefined()

        for (const path of ['', '/versions', '/versions/generated']) {
          const missing = await fetch(`${baseUrl}/v1/runs/${runId}${path}`, {
            headers: { Cookie: ownerCookie, Origin: 'http://localhost:5173' },
          })
          expect(missing.status).toBe(404)
        }

        const repeated = await fetch(`${baseUrl}/v1/runs/${runId}`, {
          method: 'DELETE',
          headers,
        })
        expect(repeated.status).toBe(404)
        expect(await repeated.json()).toMatchObject({
          error: { code: 'run_not_found' },
        })
      },
      { runService }
    )
  })

  it('shares one persistent work limit across model-backed endpoints', async () => {
    let modelCalls = 0
    const agent = answeringChatAgent(() => {
      modelCalls += 1
    })

    await withAuthServer(
      async (baseUrl) => {
        const cookie = await registerUser(baseUrl, 'limited@example.com')
        const resumeRequest = {
          jobDescription:
            'We need a TypeScript Engineer to build reliable systems.',
          candidate: {
            resume: {
              content: {
                basics: { name: 'Ada Lovelace' },
                education: [],
              },
              layouts: [{ engine: 'html', template: 'calm' }],
            },
          },
        }
        const chat = await fetch(`${baseUrl}/v1/chat`, {
          method: 'POST',
          headers: {
            Cookie: cookie,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ message: 'Help with my resume.' }),
        })
        expect(chat.status).toBe(200)

        const synchronous = await fetch(`${baseUrl}/v1/tailor-resume`, {
          method: 'POST',
          headers: {
            Cookie: cookie,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(resumeRequest),
        })
        expect(synchronous.status).toBe(429)

        const run = await fetch(`${baseUrl}/v1/runs`, {
          method: 'POST',
          headers: {
            Cookie: cookie,
            'Content-Type': 'application/json',
            Origin: 'http://localhost:5173',
          },
          body: JSON.stringify(resumeRequest),
        })
        expect(run.status).toBe(429)
        expect(Number(run.headers.get('retry-after'))).toBeGreaterThan(0)
        expect(run.headers.get('access-control-expose-headers')).toContain(
          'Retry-After'
        )
        expect(await run.json()).toMatchObject({
          error: { code: 'work_rate_limited' },
        })
        expect(modelCalls).toBe(1)
      },
      { agent, workRateLimit: { limit: 1, windowMs: 60_000 } }
    )
  })

  it('does not charge invalid model-work requests against the account limit', async () => {
    const agent = answeringChatAgent()

    await withAuthServer(
      async (baseUrl) => {
        const cookie = await registerUser(baseUrl, 'validation@example.com')
        const headers = {
          Cookie: cookie,
          'Content-Type': 'application/json',
        }
        const invalid = await fetch(`${baseUrl}/v1/chat`, {
          method: 'POST',
          headers,
          body: JSON.stringify({}),
        })
        expect(invalid.status).toBe(400)

        const accepted = await fetch(`${baseUrl}/v1/chat`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ message: 'Help with my resume.' }),
        })
        expect(accepted.status).toBe(200)

        const limited = await fetch(`${baseUrl}/v1/chat`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ message: 'Try once more.' }),
        })
        expect(limited.status).toBe(429)
      },
      { agent, workRateLimit: { limit: 1, windowMs: 60_000 } }
    )
  })

  it('keeps model-work limits independent between accounts', async () => {
    const agent = answeringChatAgent()

    await withAuthServer(
      async (baseUrl) => {
        const firstCookie = await registerUser(
          baseUrl,
          'first-limit@example.com'
        )
        const secondCookie = await registerUser(
          baseUrl,
          'second-limit@example.com',
          'another correct horse battery staple'
        )
        const chat = (cookie: string, message: string) =>
          fetch(`${baseUrl}/v1/chat`, {
            method: 'POST',
            headers: {
              Cookie: cookie,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ message }),
          })

        expect(await chat(firstCookie, 'First account request.')).toMatchObject(
          {
            status: 200,
          }
        )
        expect(await chat(firstCookie, 'First account retry.')).toMatchObject({
          status: 429,
        })
        expect(
          await chat(secondCookie, 'Second account request.')
        ).toMatchObject({ status: 200 })
      },
      { agent, workRateLimit: { limit: 1, windowMs: 60_000 } }
    )
  })

  it('does not charge run reads against the model-work limit', async () => {
    const agent = answeringChatAgent()
    await withAuthServer(
      async (baseUrl) => {
        const cookie = await registerUser(baseUrl, 'run-reader@example.com')
        const headers = {
          Cookie: cookie,
          'Content-Type': 'application/json',
        }
        const create = await fetch(`${baseUrl}/v1/runs`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            jobDescription:
              'We need a TypeScript Engineer to build reliable systems.',
            candidate: {
              resume: {
                content: {
                  basics: { name: 'Ada Lovelace' },
                  education: [],
                },
                layouts: [{ engine: 'html', template: 'calm' }],
              },
            },
          }),
        })
        expect(create.status).toBe(202)
        const created = (await create.json()) as { data: { id: string } }

        const read = await fetch(`${baseUrl}/v1/runs/${created.data.id}`, {
          headers: { Cookie: cookie },
        })
        expect(read.status).toBe(200)

        const accepted = await fetch(`${baseUrl}/v1/chat`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ message: 'Use the remaining slot.' }),
        })
        expect(accepted.status).toBe(200)
        const limited = await fetch(`${baseUrl}/v1/chat`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ message: 'No slots remain.' }),
        })
        expect(limited.status).toBe(429)
      },
      { agent, workRateLimit: { limit: 2, windowMs: 60_000 } }
    )
  })

  it('does not charge answers that continue an admitted run', async () => {
    const tasks: Array<() => Promise<void>> = []
    const llm: LlmClient = {
      async completeJson<T>() {
        return {
          data: {
            resume: {
              content: {
                basics: { name: 'Ada Lovelace' },
                education: [],
              },
              layouts: [{ engine: 'html', template: 'calm' }],
            },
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
      idFactory: () => 'rate-limited-answer-run',
      schedule: (task) => tasks.push(task),
    })

    await withAuthServer(
      async (baseUrl) => {
        const cookie = await registerUser(baseUrl, 'answer-limit@example.com')
        const create = await fetch(`${baseUrl}/v1/runs`, {
          method: 'POST',
          headers: {
            Cookie: cookie,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            jobDescription:
              'We need a TypeScript Engineer to build reliable systems.',
            candidate: {
              resume: {
                content: {
                  basics: {
                    name: 'Ada Lovelace',
                    email: 'ada@example.com',
                  },
                  education: [],
                },
                layouts: [
                  { engine: 'latex', template: 'jake' },
                  { engine: 'html', template: 'calm' },
                ],
              },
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
        expect(create.status).toBe(202)
        await tasks[0]?.()
        const paused = await fetch(
          `${baseUrl}/v1/runs/rate-limited-answer-run`,
          { headers: { Cookie: cookie } }
        )
        const pausedPayload = (await paused.json()) as {
          data?: { interactions?: Array<{ id?: string }> }
        }
        expect(pausedPayload).toMatchObject({
          data: { status: 'needs_input' },
        })
        const interactionId = pausedPayload.data?.interactions?.[0]?.id
        if (!interactionId) throw new Error('Run is not waiting for input')

        const answer = await fetch(
          `${baseUrl}/v1/runs/rate-limited-answer-run/answers`,
          {
            method: 'POST',
            headers: {
              Cookie: cookie,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              interactionId,
              idempotencyKey: 'rate-limit-answer-1',
              value: 'Ada Lovelace',
            }),
          }
        )
        expect(answer.status).toBe(202)
      },
      {
        agent,
        runService,
        workRateLimit: { limit: 1, windowMs: 60_000 },
      }
    )
  })

  it('fails closed without an encryption key and persists login in an enabled runtime', async () => {
    await expect(
      startAgentApiServer({
        agent: fakeAgent(),
        env: { RESUME_AGENT_RUN_STORE: 'memory' },
        port: 0,
      })
    ).rejects.toMatchObject({ code: 'invalid_configuration' })

    const directory = await mkdtemp(join(tmpdir(), 'yamlresume-auth-runtime-'))
    const env = {
      RESUME_AGENT_RUN_STORE: 'memory',
      RESUME_AGENT_AUTH_MODE: 'enabled',
      RESUME_AGENT_AUTH_DB_PATH: join(directory, 'auth.sqlite'),
      RESUME_AGENT_CREDENTIAL_KEYS: JSON.stringify({
        'local-v1': Buffer.alloc(32, 0x7b).toString('base64'),
      }),
      RESUME_AGENT_CREDENTIAL_ACTIVE_KEY_ID: 'local-v1',
      RESUME_AGENT_ALLOWED_ORIGIN: 'http://localhost:5173',
      RESUME_AGENT_SECURE_COOKIES: 'false',
    }
    try {
      const first = await startAgentApiServer({
        agent: fakeAgent(),
        env,
        port: 0,
      })
      expect(first.authentication).toBe('enabled')
      const cookie = await registerUser(first.url, 'user@example.com')
      await first.close()

      const second = await startAgentApiServer({
        agent: fakeAgent(),
        env,
        port: 0,
      })
      try {
        const login = await fetch(`${second.url}/v1/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'http://localhost:5173',
          },
          body: JSON.stringify({
            email: 'user@example.com',
            password: 'correct horse battery staple',
          }),
        })
        expect(login.status).toBe(200)
        expect(sessionCookie(login)).not.toBe(cookie)

        const capabilities = await fetch(`${second.url}/v1/capabilities`)
        expect(await capabilities.json()).toMatchObject({
          data: { runtime: { authentication: 'enabled' } },
        })
      } finally {
        await second.close()
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('announces the configured account work limit in runtime capabilities', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'yamlresume-work-limit-'))
    const env = {
      RESUME_AGENT_RUN_STORE: 'memory',
      RESUME_AGENT_AUTH_MODE: 'enabled',
      RESUME_AGENT_AUTH_DB_PATH: join(directory, 'auth.sqlite'),
      RESUME_AGENT_CREDENTIAL_KEYS: JSON.stringify({
        'local-v1': Buffer.alloc(32, 0x7b).toString('base64'),
      }),
      RESUME_AGENT_CREDENTIAL_ACTIVE_KEY_ID: 'local-v1',
      RESUME_AGENT_ALLOWED_ORIGIN: 'http://localhost:5173',
      RESUME_AGENT_SECURE_COOKIES: 'false',
      RESUME_AGENT_WORK_RATE_LIMIT: '3',
      RESUME_AGENT_WORK_RATE_WINDOW_MS: '60000',
    }
    try {
      const runtime = await startAgentApiServer({
        agent: fakeAgent(),
        env,
        port: 0,
      })
      try {
        const response = await fetch(`${runtime.url}/v1/capabilities`)
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({
          data: {
            runtime: {
              authentication: 'enabled',
              workRateLimit: { limit: 3, windowSeconds: 60 },
            },
          },
        })
      } finally {
        await runtime.close()
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('fails closed when the configured account work limit is unsafe', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'yamlresume-bad-limit-'))
    try {
      await expect(
        startAgentApiServer({
          agent: fakeAgent(),
          env: {
            RESUME_AGENT_RUN_STORE: 'memory',
            RESUME_AGENT_AUTH_MODE: 'enabled',
            RESUME_AGENT_AUTH_DB_PATH: join(directory, 'auth.sqlite'),
            RESUME_AGENT_CREDENTIAL_KEYS: JSON.stringify({
              'local-v1': Buffer.alloc(32, 0x7b).toString('base64'),
            }),
            RESUME_AGENT_CREDENTIAL_ACTIVE_KEY_ID: 'local-v1',
            RESUME_AGENT_ALLOWED_ORIGIN: 'http://localhost:5173',
            RESUME_AGENT_SECURE_COOKIES: 'false',
            RESUME_AGENT_WORK_RATE_LIMIT: '0',
          },
          port: 0,
        })
      ).rejects.toMatchObject({ code: 'invalid_configuration' })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})

describe('OAuth HTTP routes', () => {
  /** A provider descriptor whose endpoints are never actually reached: these
   * tests cover the two server routes, not the exchange itself. */
  function descriptor(): OAuthProviderDescriptor {
    return {
      id: 'fake',
      label: 'Fake',
      clientId: 'client-id',
      clientSecret: 'client-secret',
      authorizeUrl: 'https://provider.test/authorize',
      tokenUrl: 'https://provider.test/token',
      userInfoUrl: 'https://provider.test/userinfo',
      scopes: ['email'],
      usesPkce: true,
      mapUserInfo: () => undefined,
    }
  }

  it('announces configured providers in capabilities', async () => {
    await withAuthServer(
      async (baseUrl) => {
        const response = await fetch(`${baseUrl}/v1/capabilities`)
        const body = (await response.json()) as {
          data: { runtime: { oauthProviders: unknown } }
        }
        expect(body.data.runtime.oauthProviders).toEqual([
          { id: 'fake', label: 'Fake' },
        ])
      },
      { oauthProviders: [descriptor()] }
    )
  })

  it('announces none when nothing is configured', async () => {
    await withAuthServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/v1/capabilities`)
      const body = (await response.json()) as {
        data: { runtime: { oauthProviders: unknown } }
      }
      expect(body.data.runtime.oauthProviders).toEqual([])
    })
  })

  it('redirects a start request to the provider with state', async () => {
    await withAuthServer(
      async (baseUrl) => {
        const response = await fetch(`${baseUrl}/v1/auth/oauth/fake/start`, {
          redirect: 'manual',
        })
        expect(response.status).toBe(302)
        const location = new URL(response.headers.get('location') ?? '')
        expect(location.origin + location.pathname).toBe(
          'https://provider.test/authorize'
        )
        expect(location.searchParams.get('state')).toHaveLength(43)
        expect(location.searchParams.get('redirect_uri')).toBe(
          `http://127.0.0.1:${new URL(baseUrl).port}/v1/auth/oauth/fake/callback`
        )
      },
      { oauthProviders: [descriptor()] }
    )
  })

  it('rejects a start request for an unconfigured provider', async () => {
    await withAuthServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/v1/auth/oauth/google/start`, {
        redirect: 'manual',
      })
      expect(response.status).toBe(400)
      const body = (await response.json()) as { error: { code: string } }
      expect(body.error.code).toBe('oauth_unavailable')
    })
  })

  it('sends a failed callback back to the app instead of a JSON error', async () => {
    await withAuthServer(
      async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/v1/auth/oauth/fake/callback?code=x&state=${'z'.repeat(43)}`,
          { redirect: 'manual' }
        )
        expect(response.status).toBe(302)
        expect(response.headers.get('location')).toBe(
          'http://localhost:5173/#auth_error=invalid_oauth_state'
        )
      },
      { oauthProviders: [descriptor()] }
    )
  })

  it('reports a callback with no parameters as a failure redirect', async () => {
    await withAuthServer(
      async (baseUrl) => {
        const response = await fetch(`${baseUrl}/v1/auth/oauth/fake/callback`, {
          redirect: 'manual',
        })
        expect(response.status).toBe(302)
        expect(response.headers.get('location')).toContain('auth_error=')
      },
      { oauthProviders: [descriptor()] }
    )
  })
})

describe('invitation-gated registration', () => {
  function withCodes<T>(
    codes: string,
    callback: (baseUrl: string) => Promise<T>
  ): Promise<T> {
    const previous = process.env.RESUME_AGENT_INVITE_CODES
    process.env.RESUME_AGENT_INVITE_CODES = codes
    return withAuthServer(callback).finally(() => {
      if (previous === undefined) {
        delete process.env.RESUME_AGENT_INVITE_CODES
      } else {
        process.env.RESUME_AGENT_INVITE_CODES = previous
      }
    })
  }

  function register(baseUrl: string, body: Record<string, unknown>) {
    return fetch(`${baseUrl}/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  }

  it('reports an open policy when no codes are configured', async () => {
    await withAuthServer(async (baseUrl) => {
      const body = (await (
        await fetch(`${baseUrl}/v1/capabilities`)
      ).json()) as {
        data: { runtime: { registration: string } }
      }
      expect(body.data.runtime.registration).toBe('open')
    })
  })

  it('declares an invite policy and enforces it', async () => {
    await withCodes('let-me-in', async (baseUrl) => {
      const capabilities = (await (
        await fetch(`${baseUrl}/v1/capabilities`)
      ).json()) as { data: { runtime: { registration: string } } }
      expect(capabilities.data.runtime.registration).toBe('invite')

      const withoutCode = await register(baseUrl, {
        email: 'a@example.com',
        password: 'correct horse battery staple',
      })
      expect(withoutCode.status).toBe(403)

      const wrongCode = await register(baseUrl, {
        email: 'b@example.com',
        password: 'correct horse battery staple',
        inviteCode: 'not-it',
      })
      expect(wrongCode.status).toBe(403)
      const wrongBody = (await wrongCode.json()) as { error: { code: string } }
      // The same answer whether the code was absent or wrong.
      expect(wrongBody.error.code).toBe('invalid_invite_code')

      const accepted = await register(baseUrl, {
        email: 'c@example.com',
        password: 'correct horse battery staple',
        inviteCode: 'let-me-in',
      })
      expect(accepted.status).toBe(201)
    })
  })

  it('accepts any of several configured codes', async () => {
    await withCodes('one, two ,three', async (baseUrl) => {
      const response = await register(baseUrl, {
        email: 'd@example.com',
        password: 'correct horse battery staple',
        inviteCode: 'two',
      })
      expect(response.status).toBe(201)
    })
  })

  it('leaves login unaffected by the invitation policy', async () => {
    await withCodes('let-me-in', async (baseUrl) => {
      await register(baseUrl, {
        email: 'e@example.com',
        password: 'correct horse battery staple',
        inviteCode: 'let-me-in',
      })
      const login = await fetch(`${baseUrl}/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'e@example.com',
          password: 'correct horse battery staple',
        }),
      })
      // No invite code needed to sign in to an account that already exists.
      expect(login.status).toBe(200)
    })
  })
})

const PROFILE_ORIGIN = 'http://localhost:5173'

function profileHeaders(cookie?: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Origin: PROFILE_ORIGIN,
    ...(cookie ? { Cookie: cookie } : {}),
  }
}

function material(id: string, kind: 'text' | 'link', value: string) {
  return {
    id,
    kind,
    title: `${kind}-${id}`,
    value,
    createdAt: '2026-09-16T12:00:00.000Z',
  }
}

describe('career profile over HTTP', () => {
  it('refuses every profile route without a session', async () => {
    await withAuthServer(async (baseUrl) => {
      for (const method of ['GET', 'PUT', 'DELETE']) {
        const response = await fetch(`${baseUrl}/v1/profile`, {
          method,
          headers: profileHeaders(),
          ...(method === 'PUT' ? { body: JSON.stringify({}) } : {}),
        })
        expect(response.status).toBe(401)
      }
    })
  })

  it('separates "never saved" from "saved", then round-trips and deletes', async () => {
    await withAuthServer(async (baseUrl) => {
      const cookie = await registerUser(baseUrl, 'profile@example.com')
      const headers = profileHeaders(cookie)

      // A missing profile is a 404, distinct from a saved-but-empty document:
      // the page must be able to tell "you have not set this up" from "yours
      // is blank", or it will show an empty editor to someone with no profile.
      const absent = await fetch(`${baseUrl}/v1/profile`, { headers })
      expect(absent.status).toBe(404)
      expect(await absent.json()).toMatchObject({
        error: { code: 'profile_not_found' },
      })

      const written = await fetch(`${baseUrl}/v1/profile`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          resumeYaml: 'basics:\n  name: Ada Lovelace\n',
          preferences: { styles: ['ats-compact'], formats: ['pdf'] },
          materials: [
            material('m1', 'text', '用 FastAPI 实现了…'),
            material('m2', 'link', 'https://github.com/example'),
          ],
        }),
      })
      expect(written.status).toBe(200)
      const summary = (await written.json()) as {
        data: { createdAt: string; updatedAt: string }
      }
      expect(summary.data.createdAt).toBe(summary.data.updatedAt)

      const read = await fetch(`${baseUrl}/v1/profile`, { headers })
      expect(read.status).toBe(200)
      expect(await read.json()).toMatchObject({
        data: {
          resumeYaml: 'basics:\n  name: Ada Lovelace\n',
          preferences: { styles: ['ats-compact'], formats: ['pdf'] },
          createdAt: summary.data.createdAt,
          updatedAt: summary.data.updatedAt,
        },
      })
      const body = (await (
        await fetch(`${baseUrl}/v1/profile`, { headers })
      ).json()) as { data: { materials: unknown[] } }
      expect(body.data.materials).toHaveLength(2)

      const removed = await fetch(`${baseUrl}/v1/profile`, {
        method: 'DELETE',
        headers,
      })
      expect(removed.status).toBe(204)
      expect((await fetch(`${baseUrl}/v1/profile`, { headers })).status).toBe(
        404
      )
      // Idempotent: deleting nothing is still a success.
      expect(
        (
          await fetch(`${baseUrl}/v1/profile`, {
            method: 'DELETE',
            headers,
          })
        ).status
      ).toBe(204)
    })
  })

  it('keeps one account’s profile invisible to another', async () => {
    await withAuthServer(async (baseUrl) => {
      const first = await registerUser(baseUrl, 'first@example.com')
      const second = await registerUser(baseUrl, 'second@example.com')

      await fetch(`${baseUrl}/v1/profile`, {
        method: 'PUT',
        headers: profileHeaders(first),
        body: JSON.stringify({ resumeYaml: 'first-only' }),
      })

      const other = await fetch(`${baseUrl}/v1/profile`, {
        headers: profileHeaders(second),
      })
      expect(other.status).toBe(404)

      const mine = await fetch(`${baseUrl}/v1/profile`, {
        headers: profileHeaders(first),
      })
      expect(await mine.json()).toMatchObject({
        data: { resumeYaml: 'first-only' },
      })
    })
  })

  it('rejects a bad payload with a field path, and stores nothing', async () => {
    await withAuthServer(async (baseUrl) => {
      const cookie = await registerUser(baseUrl, 'invalid@example.com')
      const headers = profileHeaders(cookie)

      const rejected = async (payload: unknown) => {
        const response = await fetch(`${baseUrl}/v1/profile`, {
          method: 'PUT',
          headers,
          body: JSON.stringify(payload),
        })
        expect(response.status).toBe(400)
        const body = (await response.json()) as {
          error: { code: string; details?: Array<{ path?: string }> }
        }
        expect(body.error.code).toBe('invalid_profile')
        return body
      }

      // A `javascript:` href would be stored XSS the moment the profile page
      // renders materials, so the scheme is refused at the boundary.
      const scripted = await rejected({
        materials: [material('m1', 'link', 'javascript:alert(1)')],
      })
      expect(scripted.error.details?.[0]?.path).toBe('materials.0.value')

      await rejected({
        materials: [material('m1', 'link', 'ftp://example.com/x')],
      })
      await rejected({
        materials: [material('m1', 'text', 'x')].concat(
          Array.from({ length: 50 }, (_, index) =>
            material(`extra-${index}`, 'text', 'x')
          )
        ),
      })
      await rejected({ preferences: { styles: ['not-a-style'] } })
      await rejected({ resumeYaml: 42 })

      // Nothing above may have landed: a rejected write is not a partial one.
      expect((await fetch(`${baseUrl}/v1/profile`, { headers })).status).toBe(
        404
      )
    })
  })

  it('accepts a profile with only the fields the client actually filled', async () => {
    await withAuthServer(async (baseUrl) => {
      const cookie = await registerUser(baseUrl, 'minimal@example.com')
      const headers = profileHeaders(cookie)

      // Every field is optional, so a blank save is a save — it must not be
      // mistaken for "no profile".
      const response = await fetch(`${baseUrl}/v1/profile`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({}),
      })
      expect(response.status).toBe(200)

      const read = await fetch(`${baseUrl}/v1/profile`, { headers })
      expect(read.status).toBe(200)
      expect(await read.json()).toMatchObject({
        data: { resumeYaml: '', preferences: null, materials: [] },
      })
    })
  })
})
