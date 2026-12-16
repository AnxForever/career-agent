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
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SettingsDialog } from './settings-dialog'

afterEach(cleanup)

describe('settings section navigation', () => {
  it('brings an invalid connection field back into view when saving from another section', async () => {
    const onSave = vi.fn()
    const onClose = vi.fn()
    render(
      <SettingsDialog
        open
        settings={{ baseUrl: '' }}
        onSave={onSave}
        onClose={onClose}
      />
    )
    fireEvent.change(screen.getByLabelText('后端地址'), {
      target: { value: 'javascript:invalid' },
    })
    fireEvent.click(screen.getByRole('button', { name: '本地数据' }))
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy()
      expect(
        screen
          .getByRole('button', { name: '服务连接' })
          .getAttribute('aria-current')
      ).toBe('page')
    })
    expect(onSave).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('reopens at the saved connection without retaining an abandoned edit', async () => {
    const onSave = vi.fn()
    const onClose = vi.fn()
    const settings = { baseUrl: 'https://api.example.test' }
    const view = render(
      <SettingsDialog
        open
        settings={settings}
        onSave={onSave}
        onClose={onClose}
      />
    )
    fireEvent.change(screen.getByLabelText('后端地址'), {
      target: { value: 'https://abandoned.example.test' },
    })
    fireEvent.click(screen.getByRole('button', { name: '本地数据' }))
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(onClose).toHaveBeenCalledOnce()
    expect(onSave).not.toHaveBeenCalled()

    view.rerender(
      <SettingsDialog
        open={false}
        settings={settings}
        onSave={onSave}
        onClose={onClose}
      />
    )
    view.rerender(
      <SettingsDialog
        open
        settings={settings}
        onSave={onSave}
        onClose={onClose}
      />
    )
    await waitFor(() => {
      expect(screen.getByLabelText('后端地址')).toHaveProperty(
        'value',
        settings.baseUrl
      )
      expect(
        screen
          .getByRole('button', { name: '服务连接' })
          .getAttribute('aria-current')
      ).toBe('page')
    })
  })
})
