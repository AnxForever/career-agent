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
  interviewStudentResume,
  StudentResumeInterviewCandidateSchema,
  StudentResumeInterviewFieldSchema,
  StudentResumeInterviewResponseSchema,
} from './interview'

const metadata = {
  provider: 'fake',
  model: 'fake-professional-compose',
  durationMs: 1,
  attempt: 1,
  usage: { inputTokens: 120, outputTokens: 80 },
}

const draft = StudentResumeDraftSchema.parse({
  basics: { name: '林同学', email: 'lin@example.com', headline: '前端开发' },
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
      keywords: 'React',
      description: '课程团队项目，我负责搜索页面。',
      summary: '我用 React 做搜索，处理了空结果和接口失败时的页面。',
    },
    {
      id: 'project-2',
      name: '文档资料库',
      startDate: '2025-06',
      keywords: 'Python',
      summary: '使用 Python 清洗了 200 条公开文档。',
    },
  ],
})

function request() {
  return {
    intent: 'compose' as const,
    requestId: 'compose-12345678',
    draftRevision: 3,
    currentDraft: structuredClone(draft),
    message: '请把已确认的材料整理成专业简历。',
    recentHistory: [],
  }
}

function output(overrides: Record<string, unknown> = {}) {
  return {
    reply: '已整理项目描述，请核对后采纳。',
    proposals: [
      {
        collection: 'projects',
        entryId: 'project-1',
        fields: [
          {
            field: 'summary',
            value: '- 使用 React 实现商品搜索页面，处理空结果与接口失败状态。',
            source: {
              messageId: 'draft:projects:0',
              quote: '我用 React 做搜索，处理了空结果和接口失败时的页面。',
            },
          },
        ],
      },
    ],
    nextQuestion: null,
    status: 'complete',
    ...overrides,
  }
}

function firstProposal(response: ReturnType<typeof output>) {
  const proposal = response.proposals[0]
  if (!proposal) throw new Error('The composition fixture needs one proposal.')
  return proposal
}

function firstField(response: ReturnType<typeof output>) {
  const field = firstProposal(response).fields[0]
  if (!field) throw new Error('The composition fixture needs one field.')
  return field
}

function firstProject() {
  const project = draft.projects[0]
  if (!project) throw new Error('The draft fixture needs one project.')
  return project
}

function descriptionClear() {
  return {
    operation: 'clear' as const,
    field: 'description' as const,
    value: '' as const,
    source: {
      messageId: 'draft:projects:0',
      quote: firstProject().description,
    },
  }
}

function clearOutput(summary = firstProject().summary) {
  return output({
    proposals: [
      {
        collection: 'projects',
        entryId: 'project-1',
        fields: [
          descriptionClear(),
          {
            field: 'summary',
            value: summary,
            source: {
              messageId: 'draft:projects:0',
              quote: firstProject().summary,
            },
          },
        ],
      },
    ],
  })
}

function llmWith(...responses: unknown[]) {
  let index = 0
  const complete = vi.fn(async (_request: JsonCompletionRequest) => ({
    data: responses[Math.min(index++, responses.length - 1)],
    metadata,
  }))
  return { llm: { completeJson: complete } as LlmClient, complete }
}

describe('professional student resume composition', () => {
  it.each(['summary', 'description'] as const)(
    'repairs %s-only writing that repeats the untouched project field',
    async (field) => {
      const input = request()
      const project = input.currentDraft.projects[0]
      if (!project) throw new Error('The fixture needs a project.')
      const duty =
        '我使用 React 开发搜索结果展示页面，并处理空结果及接口失败时的页面提示。'
      project.description = `课程团队项目。${duty}`
      project.summary = duty
      const source = { messageId: 'draft:projects:0', quote: duty }
      const repeated = output({
        proposals: [
          {
            collection: 'projects',
            entryId: project.id,
            fields: [{ field, value: `- ${duty}`, source }],
          },
        ],
      })
      const repaired = output({
        proposals: [
          {
            collection: 'projects',
            entryId: project.id,
            fields: [
              {
                field: 'description',
                value: '课程团队项目。',
                source: { ...source, quote: '课程团队项目。' },
              },
              { field: 'summary', value: `- ${duty}`, source },
            ],
          },
        ],
      })
      const original = structuredClone(input.currentDraft)
      const { llm, complete } = llmWith(repeated, repaired)

      const result = await interviewStudentResume(llm, input)

      expect(complete).toHaveBeenCalledTimes(2)
      expect(complete.mock.calls[1]?.[0].user).toContain('description')
      expect(result.candidates[0]?.fields).toHaveLength(2)
      expect(input.currentDraft).toEqual(original)
    }
  )

  it('stops after the existing single repair when project clauses still repeat', async () => {
    const input = request()
    const project = input.currentDraft.projects[0]
    if (!project) throw new Error('The fixture needs a project.')
    const duty = '使用 React 开发搜索结果展示页面，并处理接口失败及空结果提示。'
    project.description = duty
    const response = output()
    Object.assign(firstField(response), {
      value: `- ${duty}`,
      source: { messageId: 'draft:projects:0', quote: duty },
    })
    const { llm, complete } = llmWith(response)

    await expect(interviewStudentResume(llm, input)).rejects.toMatchObject({
      code: 'invalid_student_interview_output',
    })
    expect(complete).toHaveBeenCalledTimes(2)
  })

  it('does not force a rewrite of an unchanged repetitive project', async () => {
    const input = request()
    const project = input.currentDraft.projects[0]
    if (!project) throw new Error('The fixture needs a project.')
    const duty = '使用 React 开发搜索结果展示页面，并处理接口失败及空结果提示。'
    project.description = duty
    project.summary = duty
    const response = output()
    Object.assign(firstField(response), {
      value: duty,
      source: { messageId: 'draft:projects:0', quote: duty },
    })
    const { llm, complete } = llmWith(response)

    expect((await interviewStudentResume(llm, input)).candidates).toEqual([])
    expect(complete).toHaveBeenCalledOnce()
  })

  it('can move one supported duty into one bullet without inventing project background', async () => {
    const input = request()
    const project = input.currentDraft.projects[0]
    if (!project) throw new Error('The fixture needs a project.')
    const duty = '使用 React 开发搜索页面，处理了空结果和接口失败时的页面。'
    project.description = duty
    project.summary = ''
    const source = { messageId: 'draft:projects:0', quote: duty }
    const fields = [
      { ...descriptionClear(), source },
      { field: 'summary', value: `- ${duty}`, source },
    ]
    const { llm, complete } = llmWith(
      output({ proposals: [{ ...firstProposal(output()), fields }] })
    )

    const result = await interviewStudentResume(llm, input)

    expect(result.candidates[0]?.fields).toEqual(fields)
    expect(complete).toHaveBeenCalledOnce()
  })

  it('rejects a public candidate that both clears and sets the same description', () => {
    expect(
      StudentResumeInterviewCandidateSchema.safeParse({
        proposalId: 'duplicate-description',
        collection: 'projects',
        entryId: 'project-1',
        isNewEntry: false,
        fields: [
          descriptionClear(),
          { ...firstField(output()), field: 'description' },
          firstField(output()),
        ],
      }).success
    ).toBe(false)
  })

  it('requires a nonblank locating quote for each field in a clear group', () => {
    const clear = descriptionClear()
    clear.source.quote = ' '
    expect(
      StudentResumeInterviewCandidateSchema.safeParse({
        proposalId: 'blank-clear-quote',
        collection: 'projects',
        entryId: 'project-1',
        isNewEntry: false,
        fields: [clear, firstField(output())],
      }).success
    ).toBe(false)
  })

  it.each([
    ['new project', { isNewEntry: true }],
    ['another collection', { collection: 'education' }],
  ])('rejects a clear on a %s', (_label, change) => {
    expect(
      StudentResumeInterviewCandidateSchema.safeParse({
        proposalId: 'invalid-clear-target',
        collection: 'projects',
        entryId: 'project-1',
        isNewEntry: false,
        fields: [descriptionClear(), firstField(output())],
        ...change,
      }).success
    ).toBe(false)
  })

  it('keeps an unchanged summary as review context when clearing an existing project description', async () => {
    const input = request()
    const original = structuredClone(input.currentDraft)
    const response = output({
      proposals: [
        {
          collection: 'projects',
          entryId: 'project-1',
          fields: [
            {
              operation: 'clear',
              field: 'description',
              value: '',
              source: {
                messageId: 'draft:projects:0',
                quote: firstProject().description,
              },
            },
            {
              field: 'summary',
              value: firstProject().summary,
              source: {
                messageId: 'draft:projects:0',
                quote: firstProject().summary,
              },
            },
          ],
        },
      ],
    })
    const { llm, complete } = llmWith(response)

    const result = await interviewStudentResume(llm, input)

    expect(complete).toHaveBeenCalledOnce()
    expect(result.candidateOperation).toBe('compose_resume')
    expect(result.candidates[0]?.fields).toEqual(response.proposals[0]?.fields)
    expect(input.currentDraft).toEqual(original)
  })

  it.each([
    ['empty ordinary set', { field: 'description', value: '' }],
    ['whitespace ordinary set', { field: 'description', value: '  ' }],
    ['clear with a nonempty value', { ...descriptionClear(), value: '旧背景' }],
    ['clear with whitespace', { ...descriptionClear(), value: ' ' }],
    ['clear of summary', { ...descriptionClear(), field: 'summary' }],
    ['unknown operation', { ...descriptionClear(), operation: 'delete' }],
    ['clear without value', { operation: 'clear', field: 'description' }],
  ])('rejects %s without relaxing ordinary set values', (_label, field) => {
    expect(
      StudentResumeInterviewFieldSchema.safeParse({
        source: descriptionClear().source,
        ...field,
      }).success
    ).toBe(false)
  })

  it('does not allow a collection response to clear a field', async () => {
    const { llm, complete } = llmWith(clearOutput())
    await expect(
      interviewStudentResume(llm, { ...request(), intent: 'collect' })
    ).rejects.toMatchObject({ code: 'invalid_student_interview_output' })
    expect(complete).toHaveBeenCalledOnce()
  })

  it.each([
    ['collect', { candidateOperation: 'collect_facts' }],
    ['guided', { mode: 'guided' }],
    ['legacy', { candidateOperation: undefined }],
  ])('rejects %s provenance on a clear response', async (_label, change) => {
    const { llm } = llmWith(clearOutput())
    const response = await interviewStudentResume(llm, request())
    expect(
      StudentResumeInterviewResponseSchema.safeParse({ ...response, ...change })
        .success
    ).toBe(false)
  })

  it.each([
    ['a missing companion summary', [descriptionClear()]],
    [
      'a companion summary from a different source',
      [
        descriptionClear(),
        {
          ...firstField(output()),
          source: {
            messageId: 'draft:projects:1',
            quote: '使用 Python 清洗了 200 条公开文档。',
          },
        },
      ],
    ],
    [
      'fabricated metrics in the companion summary',
      [
        descriptionClear(),
        {
          ...firstField(output()),
          value: '使用 React 实现搜索，性能提升 50%。',
        },
      ],
    ],
  ])('rejects %s atomically after one repair', async (_label, fields) => {
    const response = output({
      proposals: [{ ...firstProposal(output()), fields }],
    })
    const input = request()
    const original = structuredClone(input.currentDraft)
    const { llm, complete } = llmWith(response)
    await expect(interviewStudentResume(llm, input)).rejects.toMatchObject({
      code: 'invalid_student_interview_output',
    })
    expect(complete).toHaveBeenCalledTimes(2)
    expect(input.currentDraft).toEqual(original)
  })

  it('filters a clear and its unchanged review context when the background is already empty', async () => {
    const input = request()
    const project = input.currentDraft.projects[0]
    if (!project) throw new Error('The fixture needs a project.')
    project.description = ''
    const response = clearOutput()
    firstField(response).source.quote = project.summary
    const { llm, complete } = llmWith(response)

    const result = await interviewStudentResume(llm, input)

    expect(result.candidates).toEqual([])
    expect(complete).toHaveBeenCalledOnce()
  })

  it('keeps a changed summary while dropping a no-op clear of an empty background', async () => {
    const input = request()
    const project = input.currentDraft.projects[0]
    if (!project) throw new Error('The fixture needs a project.')
    project.description = ''
    const response = clearOutput(firstField(output()).value)
    firstField(response).source.quote = project.summary
    const { llm } = llmWith(response)

    const result = await interviewStudentResume(llm, input)

    expect(result.candidates[0]?.fields).toEqual([firstField(output())])
  })

  it('passes concise profile defaults and explicit writing preferences in one bounded request', async () => {
    const input = {
      ...request(),
      message: '个人简介请写中文120字，项目职责分点写。',
    }
    const { llm, complete } = llmWith(output())

    await interviewStudentResume(llm, input)

    expect(complete).toHaveBeenCalledOnce()
    const prompt = complete.mock.calls[0]?.[0]
    expect(prompt?.system).toContain('one or two sentences')
    expect(prompt?.system).toContain('80–160 Chinese characters')
    expect(prompt?.system).toContain('40–70 English words')
    expect(prompt?.system).toContain(
      'explicit writing-style or length preference'
    )
    expect(prompt?.system).toContain(
      'responsibilities, methods and deliverables belong in summary'
    )
    expect(prompt?.user).toContain(input.message)
  })

  it('rewrites existing confirmed material without repeating facts in chat', async () => {
    const input = request()
    const original = structuredClone(input.currentDraft)
    const { llm, complete } = llmWith(output())

    const result = await interviewStudentResume(llm, input)

    expect(complete).toHaveBeenCalledOnce()
    expect(complete.mock.calls[0]?.[0].schemaName).toBe(
      'StudentResumeProfessionalComposition'
    )
    expect(complete.mock.calls[0]?.[0].system).toContain('action')
    expect(complete.mock.calls[0]?.[0].user).toContain('draft:projects:0')
    expect(result.candidates).toHaveLength(1)
    expect(result.candidates[0]).toMatchObject({
      collection: 'projects',
      entryId: 'project-1',
      isNewEntry: false,
      fields: [{ field: 'summary', source: { messageId: 'draft:projects:0' } }],
    })
    expect(input.currentDraft).toEqual(original)
    expect(result.warnings.join(' ')).toContain('核对')
  })

  it('allows entry-wide confirmed facts while keeping the exact locating quote', async () => {
    const response = output()
    firstField(response).source.quote = '处理了空结果和接口失败时的页面。'
    const { llm } = llmWith(response)

    const result = await interviewStudentResume(llm, request())

    expect(result.candidates[0]?.fields[0]?.value).toContain('React')
  })

  it.each([
    [
      'cross-entry evidence',
      {
        source: {
          messageId: 'draft:projects:1',
          quote: '使用 Python 清洗了 200 条公开文档。',
        },
      },
    ],
    [
      'fabricated quote',
      {
        source: {
          messageId: 'draft:projects:0',
          quote: '我完成了真实商业系统。',
        },
      },
    ],
    ['new metrics', { value: '使用 React 实现搜索，性能提升 50%。' }],
    [
      'new lowercase technology',
      { value: '使用 React 与 kubernetes 实现搜索。' },
    ],
    [
      'role inflation',
      { value: '主导校园旧物平台开发，使用 React 实现搜索。' },
    ],
    ['skill inflation', { value: '精通 React，独立负责平台架构。' }],
  ])('rejects %s after one bounded repair', async (_label, change) => {
    const response = output()
    Object.assign(firstField(response), change)
    const { llm, complete } = llmWith(response)
    const input = request()
    const original = structuredClone(input.currentDraft)

    await expect(interviewStudentResume(llm, input)).rejects.toMatchObject({
      code: 'invalid_student_interview_output',
    })
    expect(complete).toHaveBeenCalledTimes(2)
    expect(input.currentDraft).toEqual(original)
  })

  it('never edits identity fields or adds entries in composition', async () => {
    const response = output({
      proposals: [
        {
          collection: 'basics',
          entryId: null,
          fields: [
            {
              field: 'name',
              value: '新名字',
              source: { messageId: 'draft:basics', quote: '林同学' },
            },
          ],
        },
      ],
    })
    const { llm, complete } = llmWith(response)
    await expect(interviewStudentResume(llm, request())).rejects.toMatchObject({
      code: 'invalid_student_interview_output',
    })
    expect(complete).toHaveBeenCalledTimes(2)

    const newEntry = output({
      proposals: [{ ...firstProposal(output()), entryId: null }],
    })
    const { llm: newEntryClient } = llmWith(newEntry)
    await expect(
      interviewStudentResume(newEntryClient, request())
    ).rejects.toMatchObject({
      code: 'invalid_student_interview_output',
    })
  })

  it('repairs a malformed first draft once, then returns review candidates', async () => {
    const { llm, complete } = llmWith({ reply: '不完整结果' }, output())
    const result = await interviewStudentResume(llm, request())

    expect(complete).toHaveBeenCalledTimes(2)
    expect(complete.mock.calls[1]?.[0].system).toContain('repair')
    expect(result.candidates).toHaveLength(1)
  })

  it.each([
    ['summary', '搜索页面。'.repeat(220)],
    ['description', '课程搜索项目。'.repeat(25)],
  ])(
    'repairs an overlong generated %s before it can block PDF export',
    async (field, value) => {
      const longDraft = output()
      Object.assign(firstField(longDraft), { field, value })
      const { llm, complete } = llmWith(longDraft, output())

      const result = await interviewStudentResume(llm, request())

      expect(complete).toHaveBeenCalledTimes(2)
      expect(complete.mock.calls[1]?.[0].user).toContain(
        field === 'description' ? '128' : '1024'
      )
      expect(result.candidates[0]?.fields[0]?.value.length).toBeLessThanOrEqual(
        1024
      )
    }
  )

  it('requires duplicate entry or field proposals to be repaired before review', async () => {
    const duplicate = output()
    duplicate.proposals.push(structuredClone(firstProposal(duplicate)))
    const { llm, complete } = llmWith(duplicate, output())

    const result = await interviewStudentResume(llm, request())

    expect(complete).toHaveBeenCalledTimes(2)
    expect(result.candidates).toHaveLength(1)
  })

  it('filters unchanged writing instead of presenting it as an improvement', async () => {
    const response = output()
    firstField(response).value = firstProject().summary
    const { llm } = llmWith(response)
    const result = await interviewStudentResume(llm, request())

    expect(result.candidates).toEqual([])
    expect(result.reply).toContain('原稿保持不变')
  })

  it('can compose more than six existing entries without mixing their sources', async () => {
    const input = request()
    input.currentDraft.projects = Array.from({ length: 8 }, (_, index) => ({
      ...firstProject(),
      id: `project-${index + 1}`,
      name: `课程项目${index + 1}`,
    }))
    const response = output({
      proposals: input.currentDraft.projects.map((project, index) => ({
        collection: 'projects',
        entryId: project.id,
        fields: [
          {
            field: 'summary',
            value: '- 使用 React 实现搜索页面，处理空结果和接口失败状态。',
            source: {
              messageId: `draft:projects:${index}`,
              quote: project.summary,
            },
          },
        ],
      })),
    })
    const { llm } = llmWith(response)

    expect((await interviewStudentResume(llm, input)).candidates).toHaveLength(
      8
    )
  })

  it('does not call a provider for an already cancelled composition', async () => {
    const controller = new AbortController()
    controller.abort()
    const { llm, complete } = llmWith(output())

    await expect(
      interviewStudentResume(llm, request(), {
        signal: controller.signal,
      })
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(complete).not.toHaveBeenCalled()
  })

  it('discards a late completion after cancellation and never repairs it', async () => {
    const controller = new AbortController()
    const complete = vi.fn(async (_request: JsonCompletionRequest) => {
      controller.abort()
      return { data: {}, metadata }
    })

    await expect(
      interviewStudentResume({ completeJson: complete }, request(), {
        signal: controller.signal,
      })
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(complete).toHaveBeenCalledOnce()
  })

  it('does not repair a completion that exceeds the token ceiling', async () => {
    const complete = vi.fn(async (_request: JsonCompletionRequest) => ({
      data: output(),
      metadata: {
        ...metadata,
        usage: { inputTokens: 80_001, outputTokens: 1 },
      },
    }))

    await expect(
      interviewStudentResume({ completeJson: complete }, request())
    ).rejects.toMatchObject({
      code: 'token_limit_exceeded',
    })
    expect(complete).toHaveBeenCalledOnce()
  })

  it('asks for material rather than fabricating an empty resume', async () => {
    const { llm, complete } = llmWith(output())
    const result = await interviewStudentResume(llm, {
      ...request(),
      currentDraft: StudentResumeDraftSchema.parse({}),
    })

    expect(complete).not.toHaveBeenCalled()
    expect(result.candidates).toEqual([])
    expect(result.nextQuestion).not.toBeNull()
  })

  it('does not label guided mode as professional model composition', async () => {
    const result = await interviewStudentResume(null, request())
    expect(result.mode).toBe('guided')
    expect(result.candidates).toEqual([])
    expect(result.reply).toContain('模型')
  })

  it('forwards cancellation and does not repair unknown transport results', async () => {
    const controller = new AbortController()
    const failure = new Error('transport result unknown')
    const complete = vi.fn(
      async (
        _request: JsonCompletionRequest,
        options?: { signal?: AbortSignal }
      ) => {
        expect(options?.signal).toBe(controller.signal)
        throw failure
      }
    )

    await expect(
      interviewStudentResume({ completeJson: complete }, request(), {
        signal: controller.signal,
      })
    ).rejects.toBe(failure)
    expect(complete).toHaveBeenCalledOnce()
  })
})
