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

import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { stringify } from 'yaml'
import { ResumeReview } from '@/components/workbench/resume-review'
import { AgentApiClient } from '@/lib/api/client'
import type { RenderedVariant, ResumeVersion } from '@/lib/api/types'

const resume = {
  content: {
    basics: { name: 'Demo Candidate', summary: 'Original APIs.' },
    projects: [
      { name: 'Service', description: 'Built a service for internal teams.' },
    ],
    education: [],
  },
}
function variant(text: string): RenderedVariant {
  return {
    style: 'ats-compact',
    label: 'ATS',
    template: 'jake',
    failures: [],
    artifacts: [
      {
        format: 'html',
        style: 'ats-compact',
        filename: 'resume.html',
        mediaType: 'text/html',
        encoding: 'utf8',
        content: `<main>${text}</main>`,
        sizeBytes: text.length,
      },
    ],
  }
}
const result = {
  resume,
  variants: [variant('Original APIs.')],
  sourceEvidence: [
    {
      id: 'candidate.projects.0',
      path: 'projects[0].summary',
      section: '项目经历',
      text: 'Source evidence describing the shipped compiler.',
    },
  ],
}
function setup() {
  const client = new AgentApiClient({ baseUrl: 'http://localhost:8787' })
  vi.spyOn(client, 'listVersions').mockResolvedValue({
    kind: 'ok',
    data: [
      {
        id: 'generated',
        title: '模型原稿',
        kind: 'generated',
        createdAt: '2026-10-20T00:00:00Z',
      },
    ],
  })
  const dirty = vi.fn()
  render(
    <ResumeReview
      runId="demo"
      client={client}
      result={result}
      onDirtyChange={dirty}
    />
  )
  return { client, dirty }
}
function edit() {
  fireEvent.click(screen.getByRole('button', { name: '编辑简历' }))
  fireEvent.click(screen.getByText('YAML 源码'))
  const yaml = stringify({
    content: {
      ...resume.content,
      basics: { ...resume.content.basics, summary: 'Reviewed APIs.' },
    },
  })
  fireEvent.change(screen.getByLabelText('简历 YAML'), {
    target: { value: yaml },
  })
  return yaml
}
describe('review, save and export', () => {
  it('retains an unsaved draft and blocks stale preview/downloads', async () => {
    const { dirty } = setup()
    const yaml = edit()
    expect(dirty).toHaveBeenCalledWith(true)
    fireEvent.click(screen.getByRole('button', { name: '预览与导出' }))
    expect(screen.getByText('还有未保存的修改')).toBeDefined()
    expect(screen.queryByTitle('简历预览')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '返回编辑' }))
    expect(
      (screen.getByLabelText('简历 YAML') as HTMLTextAreaElement).value
    ).toBe(yaml)
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: '校验并保存新版本' })
      ).toBeDefined()
    )
  })
  it('requires confirmation, preserves a failed save and retries with the same key before updating artifacts', async () => {
    const { client } = setup()
    const yaml = edit()
    const saved: ResumeVersion = {
      id: 'user-1',
      parentId: 'generated',
      kind: 'user',
      title: '修改稿 1',
      createdAt: '2026-10-20T01:00:00Z',
      yaml,
      resume,
      variants: [variant('Reviewed APIs.')],
      diff: {
        changes: [],
        counts: { added: 0, removed: 0, changed: 0, reordered: 0 },
      },
    }
    const save = vi
      .spyOn(client, 'saveVersion')
      .mockResolvedValueOnce({
        kind: 'error',
        error: { code: 'network_error', message: '临时断网' },
      })
      .mockResolvedValueOnce({ kind: 'ok', data: saved })
    const button = screen.getByRole('button', {
      name: '校验并保存新版本',
    }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: '已核对本版本中的个人信息、经历和数字',
      })
    )
    await waitFor(() => expect(button.disabled).toBe(false))
    fireEvent.click(button)
    await waitFor(() => expect(screen.getByText('临时断网')).toBeDefined())
    expect(
      (screen.getByLabelText('简历 YAML') as HTMLTextAreaElement).value
    ).toBe(yaml)
    fireEvent.click(screen.getByRole('button', { name: '校验并保存新版本' }))
    await waitFor(() =>
      expect(
        screen.getByText('版本已保存，预览和下载文件均已更新。')
      ).toBeDefined()
    )
    expect(save.mock.calls[0][1].idempotencyKey).toBe(
      save.mock.calls[1][1].idempotencyKey
    )
    expect(screen.getByTitle('简历预览').getAttribute('srcdoc')).toContain(
      'Reviewed APIs.'
    )
  })
  it('does not put personal editing text into browser storage', async () => {
    const set = vi.spyOn(Storage.prototype, 'setItem')
    setup()
    edit()
    await waitFor(() =>
      expect(screen.getByLabelText('简历 YAML')).toBeDefined()
    )
    expect(set).not.toHaveBeenCalled()
  })

  it('completes select, request, compare, reject, accept, undo, and save as an explicit version', async () => {
    const { client } = setup()
    const suggest = vi.spyOn(client, 'suggestRewrite').mockResolvedValue({
      kind: 'ok',
      data: {
        targetPath: '/content/basics/summary',
        originalText: 'Original APIs.',
        suggestedText: 'Built reliable APIs for three teams.',
        explanation: 'Makes the result easier to assess.',
        evidenceIds: ['candidate.projects.0'],
        warnings: [
          'Evidence links help you review the suggestion but do not certify that its meaning is true; verify every claim before accepting it.',
          'Model-specific warning: check the scope before using this sentence.',
        ],
      },
    })
    const save = vi.spyOn(client, 'saveVersion')
    fireEvent.click(screen.getByRole('button', { name: '编辑简历' }))
    fireEvent.click(screen.getByRole('button', { name: '用 AI 改写个人简介' }))
    fireEvent.change(screen.getByRole('textbox', { name: '改写要求' }), {
      target: { value: '突出结果，不新增未经材料支持的事实。' },
    })
    fireEvent.click(screen.getByRole('button', { name: '生成改写建议' }))

    await waitFor(() =>
      expect(
        within(screen.getByLabelText('改写前后对比')).getByText(
          'Built reliable APIs for three teams.'
        ).textContent
      ).toBe('Built reliable APIs for three teams.')
    )
    expect(suggest).toHaveBeenCalledWith(
      'demo',
      expect.objectContaining({
        targetPath: '/content/basics/summary',
        originalText: 'Original APIs.',
        instruction: '突出结果，不新增未经材料支持的事实。',
      })
    )
    expect(
      within(screen.getByLabelText('改写前后对比')).getByText('Original APIs.')
    ).toBeDefined()
    expect(screen.getByText(/引用只能帮助核对，不能证明内容属实/)).toBeDefined()
    expect(
      screen.getByText(
        'Model-specific warning: check the scope before using this sentence.'
      )
    ).toBeDefined()
    fireEvent.click(screen.getByText('查看 1 条引用依据'))
    expect(
      screen.getByText('Source evidence describing the shipped compiler.')
    ).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: '放弃建议' }))
    expect(
      (screen.getByLabelText('个人简介') as HTMLTextAreaElement).value
    ).toBe('Original APIs.')
    expect(save).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '用 AI 改写个人简介' }))
    fireEvent.change(screen.getByRole('textbox', { name: '改写要求' }), {
      target: { value: '突出结果，不新增未经材料支持的事实。' },
    })
    fireEvent.click(screen.getByRole('button', { name: '生成改写建议' }))
    await waitFor(() =>
      expect(
        within(screen.getByLabelText('改写前后对比')).getByText(
          'Built reliable APIs for three teams.'
        ).textContent
      ).toBe('Built reliable APIs for three teams.')
    )
    fireEvent.click(screen.getByRole('button', { name: '接受到草稿' }))
    expect(
      (screen.getByLabelText('个人简介') as HTMLTextAreaElement).value
    ).toBe('Built reliable APIs for three teams.')
    expect(save).not.toHaveBeenCalled()

    fireEvent.click(
      screen.getByRole('button', { name: '撤销上次改写 · 个人简介' })
    )
    expect(
      (screen.getByLabelText('个人简介') as HTMLTextAreaElement).value
    ).toBe('Original APIs.')

    fireEvent.click(screen.getByRole('button', { name: '用 AI 改写个人简介' }))
    fireEvent.change(screen.getByRole('textbox', { name: '改写要求' }), {
      target: { value: '突出结果，不新增未经材料支持的事实。' },
    })
    fireEvent.click(screen.getByRole('button', { name: '生成改写建议' }))
    await waitFor(() =>
      expect(
        within(screen.getByLabelText('改写前后对比')).getByText(
          'Built reliable APIs for three teams.'
        ).textContent
      ).toBe('Built reliable APIs for three teams.')
    )
    fireEvent.click(screen.getByRole('button', { name: '接受到草稿' }))
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: '已核对本版本中的个人信息、经历和数字',
      })
    )

    const saved: ResumeVersion = {
      id: 'rewrite-version',
      parentId: 'generated',
      kind: 'user',
      title: '修改稿 1',
      createdAt: '2026-10-27T01:00:00Z',
      yaml: '',
      resume,
      variants: [variant('Built reliable APIs for three teams.')],
      diff: {
        changes: [],
        counts: { added: 0, removed: 0, changed: 0, reordered: 0 },
      },
    }
    save.mockResolvedValue({ kind: 'ok', data: saved })
    fireEvent.click(screen.getByRole('button', { name: '校验并保存新版本' }))
    await waitFor(() =>
      expect(
        screen.getByText('版本已保存，预览和下载文件均已更新。')
      ).toBeDefined()
    )
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0][1].yaml).toContain(
      'Built reliable APIs for three teams.'
    )
    expect(screen.getByTitle('简历预览').getAttribute('srcdoc')).toContain(
      'Built reliable APIs for three teams.'
    )
  })

  it('requires confirmation before undo replaces a later manual edit to the same paragraph', async () => {
    const { client } = setup()
    vi.spyOn(client, 'suggestRewrite').mockResolvedValue({
      kind: 'ok',
      data: {
        targetPath: '/content/basics/summary',
        originalText: 'Original APIs.',
        suggestedText: 'Built reliable APIs for three teams.',
        explanation: '',
        evidenceIds: [],
        warnings: [],
      },
    })
    fireEvent.click(screen.getByRole('button', { name: '编辑简历' }))
    fireEvent.click(screen.getByRole('button', { name: '用 AI 改写个人简介' }))
    fireEvent.change(screen.getByRole('textbox', { name: '改写要求' }), {
      target: { value: '突出结果。' },
    })
    fireEvent.click(screen.getByRole('button', { name: '生成改写建议' }))
    await waitFor(() =>
      expect(
        within(screen.getByLabelText('改写前后对比')).getByText(
          'Built reliable APIs for three teams.'
        )
      ).toBeDefined()
    )
    fireEvent.click(screen.getByRole('button', { name: '接受到草稿' }))
    fireEvent.change(screen.getByLabelText('个人简介'), {
      target: { value: 'A later manual correction.' },
    })
    fireEvent.click(
      screen.getByRole('button', { name: '撤销上次改写 · 个人简介' })
    )
    expect(screen.getByText(/确认撤销会恢复接受前的原文/)).toBeDefined()
    expect(
      (screen.getByLabelText('个人简介') as HTMLTextAreaElement).value
    ).toBe('A later manual correction.')
    fireEvent.click(screen.getByRole('button', { name: '保留后续修改' }))
    expect(
      (screen.getByLabelText('个人简介') as HTMLTextAreaElement).value
    ).toBe('A later manual correction.')
  })

  it('shows offline errors, permits retry, and marks a completed suggestion stale after its source changes', async () => {
    const { client } = setup()
    vi.spyOn(client, 'suggestRewrite')
      .mockResolvedValueOnce({
        kind: 'error',
        error: {
          code: 'rewrite_unavailable_offline',
          message: 'offline',
          status: 503,
        },
      })
      .mockResolvedValueOnce({
        kind: 'ok',
        data: {
          targetPath: '/content/basics/summary',
          originalText: 'Original APIs.',
          suggestedText: 'Built reliable APIs.',
          explanation: '',
          evidenceIds: [],
          warnings: [],
        },
      })
    fireEvent.click(screen.getByRole('button', { name: '编辑简历' }))
    fireEvent.click(screen.getByRole('button', { name: '用 AI 改写个人简介' }))
    fireEvent.change(screen.getByRole('textbox', { name: '改写要求' }), {
      target: { value: '突出结果。' },
    })
    fireEvent.click(screen.getByRole('button', { name: '生成改写建议' }))
    await screen.findByText(/离线模式不能生成改写建议/)
    fireEvent.click(screen.getByRole('button', { name: '重新生成建议' }))
    const comparison = await screen.findByLabelText('改写前后对比')
    expect(within(comparison).getByText('Built reliable APIs.')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('个人简介'), {
      target: { value: 'A newer source paragraph.' },
    })
    expect(screen.getByRole('alert').textContent).toContain('当前段落已变化')
    expect(screen.queryByRole('button', { name: '接受到草稿' })).toBeNull()
    expect(
      (screen.getByLabelText('个人简介') as HTMLTextAreaElement).value
    ).toBe('A newer source paragraph.')
  })
})
