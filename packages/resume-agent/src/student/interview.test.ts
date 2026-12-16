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

import { StudentResumeDraftSchema } from './contracts'
import {
  createGuidedStudentResumeInterview,
  interviewStudentResume,
  type StudentResumeInterviewRequest,
} from './interview'

const request: StudentResumeInterviewRequest = {
  requestId: 'request-12345678',
  draftRevision: 4,
  currentDraft: StudentResumeDraftSchema.parse({
    basics: { name: '林同学' },
    education: [
      {
        id: 'education-1',
        institution: '东南大学',
        degree: 'Bachelor',
        area: '软件工程',
        startDate: '2022-09',
      },
    ],
  }),
  message: '我参加了校园二手平台课程项目，用 React 做了商品搜索页面。',
  recentHistory: [
    {
      id: 'message-1',
      role: 'user',
      content: '我就读东南大学，软件工程专业。',
    },
    { id: 'message-2', role: 'assistant', content: '有没有做过课程项目？' },
  ],
}

const metadata = {
  provider: 'fake',
  model: 'fake-student-interview',
  durationMs: 1,
  attempt: 1,
}

function llmWith(response: unknown): {
  llm: LlmClient
  request: ReturnType<typeof vi.fn>
} {
  const complete = vi.fn(async (_request: JsonCompletionRequest) => ({
    data: response,
    metadata,
  }))
  return { llm: { completeJson: complete }, request: complete }
}

function modelResponse(overrides: Record<string, unknown> = {}) {
  return {
    reply: '我整理出了课程项目名称和你提到的工具。',
    proposals: [
      {
        collection: 'projects',
        entryId: null,
        fields: [
          {
            field: 'name',
            value: '校园二手平台课程项目',
            source: {
              messageId: request.requestId,
              quote: '校园二手平台课程项目',
            },
          },
          {
            field: 'keywords',
            value: 'React',
            source: { messageId: request.requestId, quote: '用 React' },
          },
        ],
      },
    ],
    nextQuestion: {
      collection: 'projects',
      field: 'summary',
      question: '你在项目里具体负责了哪些内容？',
      reason: '补充你的实际贡献。',
      optional: true,
    },
    status: 'continue',
    ...overrides,
  }
}

describe('student resume interview', () => {
  it('keeps an explicit target role and six unrated skills alongside other supplied facts', async () => {
    const names = ['TypeScript', 'React', 'Next.js', 'Python', 'FastAPI', 'SQL']
    const userText =
      '求职方向是 AI 应用工程师，技能包括 TypeScript、React、Next.js、Python、FastAPI、SQL。还做过课程项目甲和课程项目乙。'
    const source = (quote: string) => ({ messageId: request.requestId, quote })
    const response = modelResponse({
      proposals: [
        {
          collection: 'basics',
          entryId: null,
          fields: [
            {
              field: 'headline',
              value: 'AI 应用工程师',
              source: source('AI 应用工程师'),
            },
          ],
        },
        ...names.map((name) => ({
          collection: 'skills',
          entryId: null,
          fields: [{ field: 'name', value: name, source: source(name) }],
        })),
        ...['课程项目甲', '课程项目乙'].map((name) => ({
          collection: 'projects',
          entryId: null,
          fields: [{ field: 'name', value: name, source: source(name) }],
        })),
      ],
      nextQuestion: null,
    })
    const { llm, request: complete } = llmWith(response)

    const result = await interviewStudentResume(llm, {
      ...request,
      message: userText,
    })

    expect(complete).toHaveBeenCalledOnce()
    expect(result.candidates).toHaveLength(9)
    expect(result.candidates[0]?.fields[0]?.value).toBe('AI 应用工程师')
    expect(
      result.candidates.filter((candidate) => candidate.collection === 'skills')
    ).toHaveLength(6)
    expect(
      result.candidates
        .flatMap((candidate) => candidate.fields)
        .some((field) => field.field === 'level')
    ).toBe(false)
    expect(result.nextQuestion?.field).not.toBe('level')
  })

  it('returns grouped proposals with exact user quotes and one optional follow-up', async () => {
    const { llm, request: complete } = llmWith(modelResponse())
    const original = structuredClone(request.currentDraft)

    const result = await interviewStudentResume(llm, request)

    expect(complete).toHaveBeenCalledOnce()
    expect(complete.mock.calls[0]?.[0]?.schemaName).toBe(
      'StudentResumeInterviewTurn'
    )
    expect(result).toMatchObject({
      mode: 'model',
      requestId: request.requestId,
      draftRevision: request.draftRevision,
      status: 'continue',
      candidates: [
        {
          collection: 'projects',
          isNewEntry: true,
          fields: [
            { field: 'name', source: { quote: '校园二手平台课程项目' } },
            { field: 'keywords', source: { quote: '用 React' } },
          ],
        },
      ],
      nextQuestion: {
        field: 'summary',
        optional: false,
        canSkip: true,
      },
    })
    expect(result.candidates[0]?.entryId).toBeTruthy()
    expect(request.currentDraft).toEqual(original)
    expect(result.warnings[0]).toContain('不能证明整理结果完全准确')
  })

  it('removes proposals with fabricated quotes or assistant-only citations', async () => {
    const fabricated = modelResponse({
      proposals: [
        {
          collection: 'projects',
          entryId: null,
          fields: [
            {
              field: 'name',
              value: '做过生产系统',
              source: { messageId: request.requestId, quote: '做过生产系统' },
            },
          ],
        },
      ],
    })
    const { llm: fabricatedClient } = llmWith(fabricated)
    expect(
      (await interviewStudentResume(fabricatedClient, request)).candidates
    ).toEqual([])

    const assistantCitation = modelResponse({
      proposals: [
        {
          collection: 'projects',
          entryId: null,
          fields: [
            {
              field: 'name',
              value: '课程项目',
              source: {
                messageId: 'message-2',
                quote: '有没有做过课程项目？',
              },
            },
          ],
        },
      ],
    })
    const { llm: assistantClient } = llmWith(assistantCitation)
    expect(
      (await interviewStudentResume(assistantClient, request)).candidates
    ).toEqual([])
  })

  it('keeps valid Chinese education and unrated skills, normalizes dates and degree, and asks the next required project field', async () => {
    const message =
      '我叫林同学，就读于示例大学计算机科学与技术专业，本科学历，2022年9月入学，示例大学2010年建校，预计2026年6月毕业。我做过校园图书查询课程项目，用 React 实现搜索表单和结果列表，交付了课程演示，没有真实用户数量或性能提升数据。'
    const studentRequest = {
      ...request,
      currentDraft: StudentResumeDraftSchema.parse({}),
      message,
    }
    const response = modelResponse({
      proposals: [
        {
          collection: 'basics',
          entryId: null,
          fields: [
            {
              field: 'name',
              value: '林同学',
              source: { messageId: request.requestId, quote: '我叫林同学' },
            },
          ],
        },
        {
          collection: 'education',
          entryId: null,
          fields: [
            {
              field: 'institution',
              value: '示例大学',
              source: { messageId: request.requestId, quote: '就读于示例大学' },
            },
            {
              field: 'area',
              value: '计算机科学与技术',
              source: {
                messageId: request.requestId,
                quote: '计算机科学与技术专业',
              },
            },
            {
              field: 'degree',
              value: 'Bachelor',
              source: { messageId: request.requestId, quote: '本科学历' },
            },
            {
              field: 'startDate',
              value: '2022年9月',
              source: { messageId: request.requestId, quote: '2022年9月入学' },
            },
            {
              field: 'endDate',
              value: '2010-99',
              source: {
                messageId: request.requestId,
                quote: '2010年建校，预计2026年6月毕业',
              },
            },
          ],
        },
        {
          collection: 'projects',
          entryId: null,
          fields: [
            {
              field: 'name',
              value: '校园图书查询课程项目',
              source: {
                messageId: request.requestId,
                quote: '校园图书查询课程项目',
              },
            },
            {
              field: 'summary',
              value: '实现搜索表单和结果列表，交付课程演示。',
              source: {
                messageId: request.requestId,
                quote: '实现搜索表单和结果列表，交付了课程演示',
              },
            },
          ],
        },
        {
          collection: 'skills',
          entryId: null,
          fields: [
            {
              field: 'name',
              value: 'React',
              source: { messageId: request.requestId, quote: '用 React' },
            },
          ],
        },
      ],
      nextQuestion: {
        collection: 'campusActivities',
        field: 'organization',
        question: '你参加过什么校园社团？',
        reason: '校园经历可以丰富简历。',
        optional: true,
      },
    })
    const { llm } = llmWith(response)

    const result = await interviewStudentResume(llm, studentRequest)
    const education = result.candidates.find(
      (candidate) => candidate.collection === 'education'
    )

    expect(education?.fields).toMatchObject([
      { field: 'institution', value: '示例大学' },
      { field: 'area', value: '计算机科学与技术' },
      { field: 'degree', value: 'Bachelor' },
      { field: 'startDate', value: '2022-09' },
    ])
    expect(education?.fields.some((field) => field.field === 'endDate')).toBe(
      false
    )
    const skill = result.candidates.find(
      (candidate) => candidate.collection === 'skills'
    )
    expect(skill?.fields).toMatchObject([{ field: 'name', value: 'React' }])
    expect(skill?.fields.some((field) => field.field === 'level')).toBe(false)
    expect(result.warnings.some((warning) => warning.includes('日期'))).toBe(
      true
    )
    expect(
      result.warnings.some((warning) => warning.includes('熟练程度'))
    ).toBe(false)
    expect(result.nextQuestion).toMatchObject({
      collection: 'projects',
      field: 'startDate',
      optional: false,
      canSkip: true,
    })
  })

  it('filters only an unsupported degree field while keeping the rest of the education group', async () => {
    const studentRequest = {
      ...request,
      currentDraft: StudentResumeDraftSchema.parse({}),
      message:
        '我叫林同学，就读于示例大学，本科学历，计算机专业，2022年9月入学。',
    }
    const response = modelResponse({
      proposals: [
        {
          collection: 'basics',
          entryId: null,
          fields: [
            {
              field: 'name',
              value: '林同学',
              source: {
                messageId: request.requestId,
                quote: '我叫林同学',
              },
            },
          ],
        },
        {
          collection: 'education',
          entryId: null,
          fields: [
            {
              field: 'institution',
              value: '示例大学',
              source: {
                messageId: request.requestId,
                quote: '就读于示例大学',
              },
            },
            {
              field: 'degree',
              value: 'Doctor',
              source: {
                messageId: request.requestId,
                quote: '本科学历',
              },
            },
            {
              field: 'area',
              value: '计算机',
              source: {
                messageId: request.requestId,
                quote: '计算机专业',
              },
            },
            {
              field: 'startDate',
              value: '2022-09',
              source: {
                messageId: request.requestId,
                quote: '2022年9月入学',
              },
            },
          ],
        },
      ],
    })
    const { llm } = llmWith(response)

    const result = await interviewStudentResume(llm, studentRequest)
    const education = result.candidates.find(
      (candidate) => candidate.collection === 'education'
    )

    expect(education?.fields.map((field) => field.field)).toEqual([
      'institution',
      'area',
      'startDate',
    ])
    expect(result.warnings.some((warning) => warning.includes('学历'))).toBe(
      true
    )
    expect(result.nextQuestion).toMatchObject({
      collection: 'education',
      field: 'degree',
    })
  })

  it('normalizes an explicitly stated Chinese skill level to the supported enum', async () => {
    const message = '我熟练掌握 React。'
    const response = modelResponse({
      proposals: [
        {
          collection: 'skills',
          entryId: null,
          fields: [
            {
              field: 'name',
              value: 'React',
              source: { messageId: request.requestId, quote: 'React' },
            },
            {
              field: 'level',
              value: 'Advanced',
              source: { messageId: request.requestId, quote: '熟练掌握' },
            },
          ],
        },
      ],
    })
    const { llm } = llmWith(response)

    const result = await interviewStudentResume(llm, {
      ...request,
      message,
    })
    const skill = result.candidates.find(
      (candidate) => candidate.collection === 'skills'
    )

    expect(skill?.fields).toMatchObject([
      { field: 'name', value: 'React' },
      { field: 'level', value: 'Advanced' },
    ])
  })

  it('drops targets outside the current draft and unknown field paths', async () => {
    const invalidFields = modelResponse({
      proposals: [
        {
          collection: 'projects',
          entryId: null,
          fields: [
            {
              field: '__proto__',
              value: 'value',
              source: { messageId: request.requestId, quote: 'React' },
            },
          ],
        },
      ],
    })
    const { llm: fieldsClient } = llmWith(invalidFields)
    expect(
      (await interviewStudentResume(fieldsClient, request)).candidates
    ).toEqual([])

    const invalidId = modelResponse({
      proposals: [
        {
          collection: 'education',
          entryId: 'not-in-this-draft',
          fields: [
            {
              field: 'institution',
              value: '新学校',
              source: { messageId: request.requestId, quote: 'React' },
            },
          ],
        },
      ],
    })
    const { llm: idClient } = llmWith(invalidId)
    expect(
      (await interviewStudentResume(idClient, request)).candidates
    ).toEqual([])
  })

  it.each([
    [
      'an unsupported user count and percentage',
      'projects',
      null,
      [
        {
          field: 'summary',
          value: '服务10万用户，性能提升40%',
          quote: '商品搜索页面',
        },
      ],
    ],
    [
      'a phone number absent from the quote',
      'basics',
      null,
      [{ field: 'phone', value: '13800138000', quote: '商品搜索页面' }],
    ],
    [
      'a school name absent from the quote',
      'education',
      'education-1',
      [{ field: 'institution', value: '清华大学', quote: '商品搜索页面' }],
    ],
    [
      'an unmentioned technology',
      'projects',
      null,
      [{ field: 'keywords', value: 'React', quote: '商品搜索页面' }],
    ],
  ] as const)(
    'does not return a candidate that adds %s',
    async (_description, collection, entryId, fields) => {
      const response = modelResponse({
        proposals: [
          {
            collection,
            entryId,
            fields: fields.map(({ field, value, quote }) => ({
              field,
              value,
              source: { messageId: request.requestId, quote },
            })),
          },
        ],
      })
      const { llm } = llmWith(response)

      const result = await interviewStudentResume(llm, request)

      expect(result.candidates).toEqual([])
      expect(
        result.warnings.some((warning) => warning.includes('暂时略过'))
      ).toBe(true)
    }
  )

  it('allows ordinary lack of internship experience and stays bound to the draft revision', async () => {
    const { llm } = llmWith(
      modelResponse({ proposals: [], nextQuestion: null, status: 'complete' })
    )
    const result = await interviewStudentResume(llm, {
      ...request,
      message: '没有实习，不过课程项目我已经写好了。',
    })

    expect(result.draftRevision).toBe(4)
    expect(result.status).toBe('complete')
    expect(result.nextQuestion).toBeNull()
  })

  it.each([
    ['结束采访', 'complete'],
    ['跳过', 'skipped'],
    ['没有实习经历', 'continue'],
  ] as const)(
    'handles stop choice without treating absence as stop: %s',
    async (message, status) => {
      const { llm, request: complete } = llmWith(modelResponse())
      const result = await interviewStudentResume(llm, { ...request, message })

      expect(result.status).toBe(status)
      expect(result.candidates).toEqual([])
      if (status === 'continue') expect(complete).toHaveBeenCalledOnce()
      else expect(complete).not.toHaveBeenCalled()
    }
  )

  it('provides an explicitly form-only guide when no model is configured', async () => {
    const result = await interviewStudentResume(null, request)

    expect(result).toMatchObject({
      mode: 'guided',
      candidates: [],
      status: 'continue',
      nextQuestion: {
        collection: 'projects',
        field: 'name',
        optional: true,
        canSkip: true,
      },
    })
    expect(result.reply).toContain('不会被自动转换成简历字段')
  })

  it('redirects an internship question to a student experience after a user says they have none', async () => {
    const response = modelResponse({
      proposals: [],
      reply: '你提到没有实习，再补充一段实习经历吧。',
      nextQuestion: {
        collection: 'internships',
        field: 'name',
        question: '你在哪家单位实习？',
        reason: '补充你的实习经历。',
        optional: true,
      },
    })
    const { llm } = llmWith(response)

    const result = await interviewStudentResume(llm, {
      ...request,
      message: '没有实习经历。',
    })

    expect(result.nextQuestion).toMatchObject({
      collection: 'projects',
      field: 'name',
      optional: true,
    })
    expect(result.reply).toContain('没有实习也没关系')
  })

  it('removes unsupported names from follow-up questions and metrics from the reply', async () => {
    const { llm } = llmWith(
      modelResponse({
        reply: '你已经提升了40%的性能。',
        nextQuestion: {
          collection: 'education',
          field: 'institution',
          question: '你在清华大学做过哪些课程项目？',
          reason: '结合学校项目提供建议。',
          optional: true,
        },
      })
    )

    const result = await interviewStudentResume(llm, request)

    expect(result.reply).toBe('我会围绕你已经提供的经历继续提问。')
    expect(result.reply).not.toContain('40%')
    expect(result.nextQuestion).toMatchObject({
      collection: 'projects',
      field: 'summary',
      canSkip: true,
    })
    expect(result.nextQuestion.question).not.toContain('清华大学')
    expect(result.warnings).toContain(
      '回复中的名称或数字缺少原话支持，已省略。'
    )
  })

  it('asks for a name before optional sections in form-only mode', () => {
    const result = createGuidedStudentResumeInterview({
      ...request,
      currentDraft: StudentResumeDraftSchema.parse({}),
    })

    expect(result.mode).toBe('guided')
    expect(result.candidates).toEqual([])
    expect(result.nextQuestion).toMatchObject({
      collection: 'basics',
      field: 'name',
      optional: false,
    })
  })

  it.each([
    ['负责活动报名页面和状态提示，完成演示。', true],
    ['', false],
  ])(
    'names the specific project and reuses an existing responsibility description (%s)',
    (description, reuseExisting) => {
      const result = createGuidedStudentResumeInterview({
        ...request,
        currentDraft: StudentResumeDraftSchema.parse({
          ...request.currentDraft,
          projects: [
            {
              id: 'complete-project',
              name: '资料检索平台',
              startDate: '2025-01',
              summary: '实现资料搜索和引用展示。',
            },
            {
              id: 'missing-project',
              name: '校园志愿平台',
              startDate: '2025-03',
              description,
            },
          ],
        }),
      })

      expect(result.nextQuestion).toMatchObject({
        collection: 'projects',
        field: 'summary',
      })
      expect(result.nextQuestion?.question).toContain('校园志愿平台')
      expect(result.nextQuestion?.question).not.toContain('资料检索平台')
      if (reuseExisting) {
        expect(result.nextQuestion?.question).toContain('现有说明')
        expect(result.nextQuestion?.question).toContain('整理承担内容')
        expect(result.nextQuestion?.question).not.toContain('重新输入')
      } else {
        expect(result.nextQuestion?.question).toContain('具体做了什么')
        expect(result.nextQuestion?.question).not.toContain('根据现有说明')
      }
    }
  )

  it('blocks an oversized context before calling the model', async () => {
    const { llm, request: complete } = llmWith(modelResponse())
    const oversized = StudentResumeDraftSchema.parse({
      projects: Array.from({ length: 16 }, (_unused, index) => ({
        id: index.toString(),
        summary: 'x'.repeat(4_000),
      })),
    })

    await expect(
      interviewStudentResume(llm, { ...request, currentDraft: oversized })
    ).rejects.toMatchObject({ code: 'student_interview_context_too_large' })
    expect(complete).not.toHaveBeenCalled()
  })

  it('forwards cancellation and makes only one model request', async () => {
    const controller = new AbortController()
    const { llm, request: complete } = llmWith(modelResponse())

    await interviewStudentResume(llm, request, { signal: controller.signal })

    expect(complete).toHaveBeenCalledOnce()
    expect(complete.mock.calls[0]?.[1]?.signal).toBe(controller.signal)
  })
})
