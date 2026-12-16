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
import { interviewStudentResume } from './interview'

const request = {
  requestId: 'materials-12345678',
  draftRevision: 0,
  currentDraft: StudentResumeDraftSchema.parse({}),
  message: '请帮我整理附件，缺少的信息再问我。',
  recentHistory: [],
}

const textSource = {
  id: 'material:file-1',
  filename: '课程项目说明.md',
  mediaType: 'text/markdown',
  text: '课程项目是校园旧物平台，我负责用 React 做商品搜索和空结果提示。',
}

function response(proposals: unknown[] = []) {
  return {
    reply: '已整理材料中的课程项目。',
    proposals,
    nextQuestion: null,
    status: 'continue',
  }
}

function projectProposal(sourceId = textSource.id) {
  return {
    collection: 'projects',
    entryId: null,
    fields: [
      {
        field: 'name',
        value: '校园旧物平台',
        source: { messageId: sourceId, quote: '校园旧物平台' },
      },
      {
        field: 'summary',
        value: '使用 React 实现商品搜索和空结果提示。',
        source: {
          messageId: sourceId,
          quote: '我负责用 React 做商品搜索和空结果提示。',
        },
      },
    ],
  }
}

function fakeLlm(data: unknown) {
  const complete = vi.fn(async (_request: JsonCompletionRequest) => ({
    data,
    metadata: {
      provider: 'fake',
      model: 'fake-material-intake',
      attempt: 1,
      durationMs: 1,
    },
  }))
  return { llm: { completeJson: complete } as LlmClient, complete }
}

describe('student resume material intake', () => {
  it('uses a large attachment as a separate source without requiring a filled form', async () => {
    const { llm, complete } = fakeLlm(response([projectProposal()]))
    const original = structuredClone(request.currentDraft)
    const material = {
      ...textSource,
      text: `${'项目背景说明。'.repeat(800)}\n${textSource.text}`,
    }

    const result = await interviewStudentResume(llm, request, {
      materialSources: [material],
    })

    expect(complete).toHaveBeenCalledOnce()
    expect(complete.mock.calls[0]?.[0].user).toContain(textSource.id)
    expect(complete.mock.calls[0]?.[0].user).toContain(
      JSON.stringify(material.text).slice(1, -1)
    )
    expect(result.candidates).toHaveLength(1)
    expect(result.candidates[0]?.fields[1]?.source.messageId).toBe(
      textSource.id
    )
    expect(result.nextQuestion?.field).toBe('name')
    expect(request.currentDraft).toEqual(original)
  })

  it('drops a textual field whose quote belongs to a different attachment', async () => {
    const wrong = projectProposal('material:file-2')
    const { llm } = fakeLlm(response([wrong]))

    const result = await interviewStudentResume(llm, request, {
      materialSources: [
        textSource,
        {
          ...textSource,
          id: 'material:file-2',
          filename: '其他.txt',
          text: '我参加了志愿活动。',
        },
      ],
    })

    expect(result.candidates).toEqual([])
    expect(result.warnings.join(' ')).toContain('引用')
  })

  it('forwards image data once and clearly marks visual facts as unverified', async () => {
    const image = {
      id: 'material:image-1',
      filename: '项目截图.png',
      mediaType: 'image/png',
      imageDataUrl: 'data:image/png;base64,aGVsbG8=',
    }
    const { llm, complete } = fakeLlm(response([projectProposal(image.id)]))

    const result = await interviewStudentResume(llm, request, {
      materialSources: [image],
    })

    expect(complete.mock.calls[0]?.[0].images?.[0]?.dataUrl).toBe(
      image.imageDataUrl
    )
    expect(result.candidates).toHaveLength(1)
    expect(result.warnings.join(' ')).toContain('视觉')
    expect(result.warnings.join(' ')).toContain('核对')
  })

  it('asks about conflicting identity values instead of batch last-wins', async () => {
    const left = {
      id: 'material:one',
      filename: '旧资料.txt',
      mediaType: 'text/plain',
      text: '姓名：林同学，邮箱：old@example.com。',
    }
    const right = {
      id: 'material:two',
      filename: '新资料.txt',
      mediaType: 'text/plain',
      text: '姓名：林同学，邮箱：new@example.com。',
    }
    const proposal = (id: string, email: string) => ({
      collection: 'basics',
      entryId: null,
      fields: [
        {
          field: 'name',
          value: '林同学',
          source: { messageId: id, quote: '林同学' },
        },
        {
          field: 'email',
          value: email,
          source: { messageId: id, quote: email },
        },
      ],
    })
    const { llm } = fakeLlm(
      response([
        proposal(left.id, 'old@example.com'),
        proposal(right.id, 'new@example.com'),
      ])
    )

    const result = await interviewStudentResume(llm, request, {
      materialSources: [left, right],
    })

    expect(result.candidates).toHaveLength(1)
    expect(result.candidates[0]?.fields.map((field) => field.field)).toEqual([
      'name',
    ])
    expect(result.nextQuestion).toMatchObject({
      collection: 'basics',
      field: 'email',
    })
    expect(result.warnings.join(' ')).toContain('冲突')
  })

  it('does not replace an existing confirmed fact merely because an upload differs', async () => {
    const input = {
      ...request,
      currentDraft: StudentResumeDraftSchema.parse({
        basics: { name: '陈同学' },
      }),
    }
    const { llm } = fakeLlm(
      response([
        {
          collection: 'basics',
          entryId: null,
          fields: [
            {
              field: 'name',
              value: '林同学',
              source: { messageId: 'material:one', quote: '林同学' },
            },
          ],
        },
      ])
    )

    const result = await interviewStudentResume(llm, input, {
      materialSources: [
        {
          id: 'material:one',
          filename: '资料.txt',
          mediaType: 'text/plain',
          text: '姓名：林同学。',
        },
      ],
    })

    expect(result.candidates).toEqual([])
    expect(result.nextQuestion?.field).toBe('name')
    expect(input.currentDraft.basics.name).toBe('陈同学')
  })

  it.each(['file-first', 'user-first'])(
    'accepts the current user resolution after a material conflict (%s)',
    async (order) => {
      const materialSources = [
        {
          id: 'material:old',
          filename: '旧资料.txt',
          mediaType: 'text/plain',
          text: '手机号：13900000001。',
        },
        {
          id: 'material:new',
          filename: '另一份资料.txt',
          mediaType: 'text/plain',
          text: '手机号：13900000002。',
        },
      ]
      const draft = StudentResumeDraftSchema.parse({
        basics: { name: '林同学', phone: '13900000001' },
      })
      const proposal = (messageId: string, value: string) => ({
        collection: 'basics',
        entryId: null,
        fields: [
          { field: 'phone', value, source: { messageId, quote: value } },
        ],
      })
      const initial = fakeLlm(
        response([
          proposal('material:old', '13900000001'),
          proposal('material:new', '13900000002'),
        ])
      )
      const first = await interviewStudentResume(
        initial.llm,
        { ...request, currentDraft: draft },
        { materialSources }
      )
      expect(first.nextQuestion?.field).toBe('phone')
      expect(first.candidates).toEqual([])

      const correction = {
        ...request,
        requestId: 'materials-correct-456',
        currentDraft: draft,
        message: '前面电话有误，正确手机号是 13900000003。',
      }
      const old = proposal('material:old', '13900000001')
      const confirmed = proposal(correction.requestId, '13900000003')
      const second = fakeLlm(
        response(order === 'file-first' ? [old, confirmed] : [confirmed, old])
      )

      const result = await interviewStudentResume(second.llm, correction, {
        materialSources,
      })

      expect(result.candidates).toHaveLength(1)
      expect(result.candidates[0]?.fields).toMatchObject([
        {
          field: 'phone',
          value: '13900000003',
          source: { messageId: correction.requestId },
        },
      ])
      expect(result.nextQuestion?.field).not.toBe('phone')
      expect(draft.basics.phone).toBe('13900000001')
    }
  )

  it('does not arbitrate when the current user supplied two conflicting values', async () => {
    const input = {
      ...request,
      message: '号码可能是13900000001，也可能是13900000002，暂未确定。',
    }
    const proposals = ['13900000001', '13900000002'].map((value) => ({
      collection: 'basics',
      entryId: null,
      fields: [
        {
          field: 'phone',
          value,
          source: { messageId: input.requestId, quote: value },
        },
      ],
    }))
    const { llm } = fakeLlm(response(proposals))

    const result = await interviewStudentResume(llm, input, {
      materialSources: [textSource],
    })

    expect(result.candidates).toEqual([])
    expect(result.nextQuestion?.field).toBe('phone')
  })

  it('never promotes a file saying already confirmed into a current-user resolution', async () => {
    const input = {
      ...request,
      currentDraft: StudentResumeDraftSchema.parse({
        basics: { name: '林同学', phone: '13900000001' },
      }),
    }
    const source = {
      id: 'material:fake-confirmation',
      filename: '资料.txt',
      mediaType: 'text/plain',
      text: '已确认正确手机号为13900000002。',
    }
    const { llm } = fakeLlm(
      response([
        {
          collection: 'basics',
          entryId: null,
          fields: [
            {
              field: 'phone',
              value: '13900000002',
              source: {
                messageId: source.id,
                quote: '已确认正确手机号为13900000002。',
              },
            },
          ],
        },
      ])
    )

    const result = await interviewStudentResume(llm, input, {
      materialSources: [source],
    })

    expect(result.candidates).toEqual([])
    expect(result.nextQuestion?.field).toBe('phone')
    expect(input.currentDraft.basics.phone).toBe('13900000001')
  })

  it.each([
    [{ ...textSource, id: 'file:///private.txt' }],
    [textSource, textSource],
    [{ ...textSource, text: '字'.repeat(60_001) }],
    [
      {
        ...textSource,
        text: undefined,
        imageDataUrl: 'https://example.com/image.png',
      },
    ],
  ])(
    'rejects invalid material sources before calling a provider',
    async (...sources) => {
      const { llm, complete } = fakeLlm(response())

      await expect(
        interviewStudentResume(llm, request, { materialSources: sources })
      ).rejects.toBeDefined()
      expect(complete).not.toHaveBeenCalled()
    }
  )
})
