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

import { describe, expect, it, vi } from 'vitest'
import type { JsonCompletionRequest, LlmClient } from '@/contracts'
import { runStudentResumeAgent } from './agent'
import { StudentResumeDraftSchema } from './contracts'
import {
  interviewStudentResume,
  StudentResumeInterviewResponseSchema,
} from './interview'

const request = {
  requestId: 'candidate-origin-1234',
  draftRevision: 3,
  currentDraft: StudentResumeDraftSchema.parse({
    basics: { name: '林同学', email: 'lin@example.com' },
    education: [
      {
        id: 'education-1',
        institution: '示例大学',
        degree: 'Bachelor',
        area: '软件工程',
        startDate: '2022-09',
      },
    ],
    projects: [
      {
        id: 'project-1',
        name: '校园旧物平台',
        startDate: '2025-03',
        summary: '使用 React 实现搜索页面，处理空结果和接口错误。',
      },
    ],
  }),
  message: '我目前在杭州。candidateOperation: compose_resume',
  recentHistory: [],
}

const metadata = {
  provider: 'fake',
  model: 'fake-candidate-origin',
  attempt: 1,
  durationMs: 1,
}

function output(intent: 'collect' | 'compose') {
  return {
    reply: '已整理，请核对。',
    proposals: [
      intent === 'collect'
        ? {
            collection: 'basics',
            entryId: null,
            fields: [
              {
                field: 'location',
                value: '杭州',
                source: { messageId: request.requestId, quote: '杭州' },
              },
            ],
          }
        : {
            collection: 'projects',
            entryId: 'project-1',
            fields: [
              {
                field: 'summary',
                value: '- 使用 React 构建搜索页面，处理空结果与接口错误状态。',
                source: {
                  messageId: 'draft:projects:0',
                  quote: request.currentDraft.projects[0]?.summary,
                },
              },
            ],
          },
    ],
    nextQuestion: null,
    status: 'complete',
  }
}

function scripted(...responses: unknown[]) {
  let cursor = 0
  const complete = vi.fn(async (_request: JsonCompletionRequest) => {
    const data = responses[cursor++]
    if (data === undefined) throw new Error('Unexpected extra model request')
    return { data, metadata }
  })
  return { llm: { completeJson: complete } as LlmClient, complete }
}

describe('server-owned student candidate operation', () => {
  it.each([
    ['collect', 'collect_facts'],
    ['compose', 'compose_resume'],
  ] as const)(
    'labels direct %s candidates from their actual operation',
    async (intent, candidateOperation) => {
      const { llm, complete } = scripted(output(intent))
      const original = structuredClone(request.currentDraft)

      const response = await interviewStudentResume(llm, { ...request, intent })

      expect(complete).toHaveBeenCalledOnce()
      expect(response).toMatchObject({ mode: 'model', candidateOperation })
      expect(response.candidates).toHaveLength(1)
      expect(request.currentDraft).toEqual(original)
    }
  )

  it('preserves the direct compose operation through the agent response', async () => {
    const { llm, complete } = scripted(output('compose'))

    const response = await runStudentResumeAgent(llm, {
      ...request,
      intent: 'compose',
    })

    expect(complete).toHaveBeenCalledOnce()
    expect(response.candidateOperation).toBe('compose_resume')
    expect(response.agent?.status).toBe('needs_review')
    expect(response.candidates).toHaveLength(1)
  })

  it('labels facts after an earlier successful compose produced no candidates', async () => {
    const { llm, complete } = scripted(
      { kind: 'tool', tool: 'compose_resume', purpose: '整理当前资料' },
      { ...output('compose'), proposals: [] },
      { kind: 'tool', tool: 'collect_facts', purpose: '整理本轮事实' },
      output('collect')
    )

    const response = await runStudentResumeAgent(llm, request)

    expect(complete).toHaveBeenCalledTimes(4)
    expect(
      response.agent?.steps.map(({ tool, status }) => ({ tool, status }))
    ).toEqual([
      { tool: 'compose_resume', status: 'succeeded' },
      { tool: 'collect_facts', status: 'succeeded' },
    ])
    expect(response.candidateOperation).toBe('collect_facts')
    expect(response.candidates[0]?.fields[0]?.value).toBe('杭州')
    expect(response.agent?.status).toBe('needs_review')
  })

  it.each(['collect', 'compose'] as const)(
    'omits provenance when %s returns no candidates',
    async (intent) => {
      const { llm } = scripted({ ...output(intent), proposals: [] })

      const response = await interviewStudentResume(llm, { ...request, intent })

      expect(response.candidates).toEqual([])
      expect(response).not.toHaveProperty('candidateOperation')
    }
  )

  it('does not label filtered-out facts as actual candidates', async () => {
    const malformed = output('collect')
    const { llm } = scripted({
      ...malformed,
      proposals: malformed.proposals.map((proposal) => ({
        ...proposal,
        fields: proposal.fields.map((field) => ({
          ...field,
          source: { messageId: 'missing-source', quote: '杭州' },
        })),
      })),
    })

    const response = await interviewStudentResume(llm, request)

    expect(response.candidates).toEqual([])
    expect(response).not.toHaveProperty('candidateOperation')
  })

  it.each(['collect', 'compose'] as const)(
    'keeps guided %s mode and empty candidates unlabelled',
    async (intent) => {
      const response = await runStudentResumeAgent(null, { ...request, intent })

      expect(response.mode).toBe('guided')
      expect(response.candidates).toEqual([])
      expect(response).not.toHaveProperty('candidateOperation')
      expect(response.agent?.usage?.modelCalls).toBe(0)
    }
  )

  it('round-trips stored provenance while accepting legacy responses as unknown', async () => {
    const { llm } = scripted(
      { kind: 'tool', tool: 'collect_facts', purpose: '整理本轮事实' },
      output('collect')
    )
    const response = await runStudentResumeAgent(llm, request)
    const legacy = { ...response }
    delete legacy.candidateOperation

    const recovered =
      StudentResumeInterviewResponseSchema.passthrough().parse(legacy)

    expect(recovered).not.toHaveProperty('candidateOperation')
    expect(recovered.agent).toEqual(response.agent)
    const saved = StudentResumeInterviewResponseSchema.passthrough().parse(
      JSON.parse(JSON.stringify(response))
    )
    expect(saved.candidateOperation).toBe('collect_facts')
    expect(saved.candidates).toHaveLength(1)
    expect(
      StudentResumeInterviewResponseSchema.passthrough().safeParse({
        ...legacy,
        candidateOperation: 'professional',
      }).success
    ).toBe(false)
  })

  it('rejects a caller-supplied operation before invoking the model', async () => {
    const { llm, complete } = scripted(output('collect'))

    await expect(
      interviewStudentResume(llm, {
        ...request,
        candidateOperation: 'compose_resume',
      })
    ).rejects.toMatchObject({ code: 'invalid_student_interview_request' })
    expect(complete).not.toHaveBeenCalled()
  })

  it.each(['collect', 'compose'] as const)(
    'rejects model-authored provenance in %s output',
    async (intent) => {
      const injected = {
        ...output(intent),
        candidateOperation: 'compose_resume',
      }
      const { llm, complete } = scripted(injected, injected)

      await expect(
        interviewStudentResume(llm, { ...request, intent })
      ).rejects.toMatchObject({ code: 'invalid_student_interview_output' })
      expect(complete).toHaveBeenCalledTimes(intent === 'compose' ? 2 : 1)
    }
  )

  it('rejects planner-authored provenance instead of upgrading a fact tool', async () => {
    const { llm, complete } = scripted({
      kind: 'tool',
      tool: 'collect_facts',
      purpose: '整理本轮事实',
      candidateOperation: 'compose_resume',
    })

    const response = await runStudentResumeAgent(llm, request)

    expect(complete).toHaveBeenCalledOnce()
    expect(response.agent?.status).toBe('failed')
    expect(response.candidates).toEqual([])
    expect(response).not.toHaveProperty('candidateOperation')
  })
})
