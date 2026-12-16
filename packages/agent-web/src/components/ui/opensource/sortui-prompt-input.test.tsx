/**
 * MIT License
 *
 * Copyright (c) 2026 SortUI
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

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PromptInput } from './sortui-prompt-input'

afterEach(cleanup)

describe('controlled SortUI prompt input', () => {
  const base = () => ({
    value: '做过一个简历 Agent',
    onValueChange: vi.fn(),
    files: [] as File[],
    onFilesSelected: vi.fn(),
    onRemoveFile: vi.fn(),
    onSubmit: vi.fn(),
  })

  it('hands submission to the owner without clearing unsaved material', () => {
    const props = base()
    render(<PromptInput {...props} />)
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(props.onSubmit).toHaveBeenCalledOnce()
    expect(props.onValueChange).not.toHaveBeenCalled()
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(
      props.value
    )
  })

  it('keeps composition confirmation separate from submitting', () => {
    const props = base()
    render(<PromptInput {...props} />)
    fireEvent.keyDown(screen.getByRole('textbox'), {
      key: 'Enter',
      isComposing: true,
      keyCode: 229,
    })
    expect(props.onSubmit).not.toHaveBeenCalled()
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    expect(props.onSubmit).toHaveBeenCalledOnce()
  })

  it('passes picked files for validation without adding them locally', () => {
    const props = base()
    render(<PromptInput {...props} />)
    const file = new File(['resume'], '经历.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText('选择简历或经历材料'), {
      target: { files: [file] },
    })
    expect(props.onFilesSelected).toHaveBeenCalledWith([file])
    expect(screen.queryByText('经历.pdf')).toBeNull()
  })

  it('guards composition sessions when the keyboard event omits its composing flag', () => {
    const props = base()
    render(<PromptInput {...props} />)
    const textarea = screen.getByRole('textbox')
    fireEvent.compositionStart(textarea)
    fireEvent.keyDown(textarea, { key: 'Enter' })
    fireEvent.submit(textarea.closest('form') as HTMLFormElement)
    expect(props.onSubmit).not.toHaveBeenCalled()
    fireEvent.compositionEnd(textarea)
    fireEvent.keyDown(textarea, { key: 'Enter' })
    expect(props.onSubmit).toHaveBeenCalledOnce()
  })

  it('hands dropped files to the same validation boundary as the file picker', () => {
    const props = base()
    render(<PromptInput {...props} />)
    const file = new File(['resume'], '材料.pdf', { type: 'application/pdf' })
    const form = screen.getByRole('textbox').closest('form') as HTMLFormElement
    fireEvent.drop(form, { dataTransfer: { files: [file] } })
    expect(props.onFilesSelected).toHaveBeenCalledWith([file])
    expect(screen.queryByText('材料.pdf')).toBeNull()
  })

  it('keeps stop available while a busy request disables editing', () => {
    const props = base()
    const stop = vi.fn()
    render(<PromptInput {...props} status="busy" disabled onStop={stop} />)
    fireEvent.click(screen.getByRole('button', { name: '停止当前采访' }))
    expect(stop).toHaveBeenCalledOnce()
    expect(props.onSubmit).not.toHaveBeenCalled()
  })
})
