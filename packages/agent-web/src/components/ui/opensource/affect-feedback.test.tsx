/**
 * MIT License
 *
 * Copyright (c) 2026 Florian Höller (adfects)
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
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

// Vendored from affectui 46721aa59276d97927a8cb89ee898027b637834d (MIT).
// See provenance.json for source URLs and explicit adaptations.

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ThinkingLoader } from './affect-thinking-loader'
import { ToolCallCard, ToolCallGroup } from './affect-tool-call-card'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('honest upstream agent feedback', () => {
  it('holds the phase controlled by the request owner instead of implying unreported work', () => {
    vi.useFakeTimers()
    render(<ThinkingLoader phases={['正在整理材料', '已检索项目']} phase={0} />)
    act(() => {
      vi.advanceTimersByTime(8000)
    })
    expect(screen.queryByText('已检索项目')).toBeNull()
    expect(screen.getByText('正在整理材料')).toBeTruthy()
  })

  it('shows completed tool evidence without inventing an elapsed duration', () => {
    const { container } = render(
      <ToolCallCard
        name="材料整理"
        status="success"
        result="识别到 3 项经历"
        defaultOpen
      />
    )
    expect(screen.getByText('识别到 3 项经历')).toBeTruthy()
    expect(container.querySelector('.ui-tclc__time')?.textContent).toBe('')
    expect(screen.queryByText('正在等待处理结果…')).toBeNull()
  })

  it('keeps tool details behind a keyboard-operable group disclosure', () => {
    render(
      <ToolCallGroup label="本轮已完成 1 个步骤">
        <ToolCallCard
          key="material"
          name="材料整理"
          status="success"
          summary="找到 3 项经历"
        />
      </ToolCallGroup>
    )
    const toggle = screen.getByRole('button', { name: '本轮已完成 1 个步骤' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
  })

  it('does not report a successful copy when both browser clipboard methods fail', async () => {
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: vi
          .fn()
          .mockRejectedValue(new Error('Clipboard unavailable')),
      },
    })
    render(
      <ToolCallCard
        name="材料整理"
        status="success"
        result="识别到 3 项经历"
        defaultOpen
      />
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '复制处理结果' }))
    })
    expect(screen.queryByRole('button', { name: '已复制' })).toBeNull()
    expect(document.querySelector('textarea')).toBeNull()
  })
})
