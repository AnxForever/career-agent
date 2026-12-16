/**
 * MIT License
 *
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 * Copyright (c) 2025 Bytedance Ltd. and/or its affiliates
 * Copyright (c) 2025-2026 DeerFlow Authors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stripLeakedSystemTags } from './ai-elements/preprocess'
import { MessageResponse } from './messages'

afterEach(async () => {
  await act(async () => {
    cleanup()
  })
  vi.restoreAllMocks()
})

describe('actual DeerFlow assistant Markdown rendering', () => {
  it('renders headings, lists, emphasis, tables and code through the real Streamdown renderer', () => {
    const markdown = [
      '# 材料整理建议',
      '',
      '请先核对 **项目职责**。',
      '',
      '- 补充个人贡献',
      '- 保留可验证成果',
      '',
      '| 字段 | 建议 |',
      '| --- | --- |',
      '| 项目 | 补充链接 |',
      '',
      '```python',
      'print("resume")',
      '```',
    ].join('\n')
    const { container } = render(
      <MessageResponse mode="static">{markdown}</MessageResponse>
    )

    expect(screen.getByRole('heading', { name: '材料整理建议' })).toBeTruthy()
    expect(
      within(screen.getByRole('list')).getAllByRole('listitem')
    ).toHaveLength(2)
    const emphasis = container.querySelector('[data-streamdown="strong"]')
    expect(emphasis?.textContent).toBe('项目职责')
    expect(emphasis?.classList.contains('font-semibold')).toBe(true)
    expect(within(screen.getByRole('table')).getByText('补充链接')).toBeTruthy()
    expect(container.querySelector('pre')?.textContent).toContain(
      'print("resume")'
    )
    expect(container.textContent).not.toContain('# 材料整理建议')
    expect(container.textContent).not.toContain('**项目职责**')
  })

  it('keeps default Streamdown sanitization for malicious HTML and unsafe links', () => {
    const markdown = [
      '# 可见标题',
      '',
      '<script>globalThis.__unsafeResume = true</script>',
      '<iframe src="https://example.invalid/unsafe"></iframe>',
      '<img src="x" onerror="alert(1)">',
      '[危险链接](javascript:alert(1))',
      '',
      '[正常来源](https://example.com/source)',
    ].join('\n')
    const { container } = render(
      <MessageResponse mode="static">{markdown}</MessageResponse>
    )

    expect(screen.getByRole('heading', { name: '可见标题' })).toBeTruthy()
    expect(container.querySelector('script, iframe, [onerror]')).toBeNull()
    expect(
      [...container.querySelectorAll('a[href]')].some((link) =>
        link.getAttribute('href')?.startsWith('javascript:')
      )
    ).toBe(false)
    // The exact source renderer uses its link-safety button/modal by default.
    expect(screen.getByRole('button', { name: '正常来源' })).toBeTruthy()
  })

  it('falls back to safe text if a renderer throws and retries the next message', () => {
    const expectedError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    const BrokenParagraph = (): never => {
      throw new Error('Intentional Markdown renderer fault')
    }
    const { container, rerender } = render(
      <MessageResponse mode="static" components={{ p: BrokenParagraph }}>
        {'A message that must survive a renderer fault.'}
      </MessageResponse>
    )

    expect(container.textContent).toBe(
      'A message that must survive a renderer fault.'
    )
    expect(container.querySelector('script')).toBeNull()
    expect(expectedError).toHaveBeenCalled()

    rerender(
      <MessageResponse mode="static">{'# 恢复后的消息'}</MessageResponse>
    )
    expect(screen.getByRole('heading', { name: '恢复后的消息' })).toBeTruthy()
  })

  it('strips leaked internal marker tags while preserving literal code examples', () => {
    const markdown =
      '<memory>公开示例内容</memory>\n\n```xml\n<project>code example</project>\n```'
    const cleaned = stripLeakedSystemTags(markdown)

    expect(cleaned).toContain('公开示例内容')
    expect(cleaned).not.toContain('<memory>')
    expect(cleaned).toContain('<project>code example</project>')
  })
})
