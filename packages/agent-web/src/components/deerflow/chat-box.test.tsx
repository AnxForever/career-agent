/**
 * MIT License
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

import { act, cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DeerflowChatBox } from './chat-box'

const state = vi.hoisted(() => {
  let percentage = 40
  const api = {
    getSize: vi.fn(() => ({
      asPercentage: percentage,
      asPixels: percentage * 10,
    })),
    resize: vi.fn((size: string) => {
      percentage = Number.parseFloat(size)
    }),
    collapse: vi.fn(() => {
      percentage = 0
    }),
  }
  return {
    panel: { current: api },
    resize: undefined as
      | ((size: { asPercentage: number; asPixels: number }) => void)
      | undefined,
    settled: undefined as
      | ((layout: Record<string, number>) => void)
      | undefined,
    sideId: '',
    setPercentage: (value: number) => {
      percentage = value
    },
  }
})

vi.mock('react-resizable-panels', () => ({ usePanelRef: () => state.panel }))
vi.mock('@/components/ui/resizable', () => ({
  ResizablePanelGroup: ({
    children,
    className,
    onLayoutChanged,
  }: {
    children: ReactNode
    className?: string
    onLayoutChanged: (layout: Record<string, number>) => void
  }) => {
    state.settled = onLayoutChanged
    return (
      <div data-testid="panel-group" className={className}>
        {children}
      </div>
    )
  },
  ResizablePanel: ({
    id,
    children,
    onResize,
  }: {
    id: string
    children: ReactNode
    onResize?: (size: { asPercentage: number; asPixels: number }) => void
  }) => {
    if (onResize) {
      state.resize = onResize
      state.sideId = id
    }
    return <div>{children}</div>
  },
  ResizableHandle: () => null,
}))

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  state.setPercentage(40)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function props(open = true) {
  return {
    open,
    mobile: false,
    onOpenChange: vi.fn(),
    artifact: <div>Actual artifact</div>,
    children: <textarea aria-label="Draft" defaultValue="unsent draft" />,
  }
}

describe('DeerFlow panel interaction', () => {
  it('opens a reading-focused artifact at its requested size and retains later user resizing', () => {
    const initial = props(false)
    const view = render(
      <DeerflowChatBox {...initial} initialArtifactSize="60%" />
    )
    view.rerender(
      <DeerflowChatBox {...initial} initialArtifactSize="60%" open />
    )
    expect(state.panel.current.resize).toHaveBeenLastCalledWith('60%')
    act(() => {
      state.setPercentage(51)
      state.resize?.({ asPercentage: 51, asPixels: 510 })
    })
    view.rerender(<DeerflowChatBox {...initial} initialArtifactSize="60%" />)
    view.rerender(
      <DeerflowChatBox {...initial} initialArtifactSize="60%" open />
    )
    expect(state.panel.current.resize).toHaveBeenLastCalledWith('51%')
  })

  it('reopens at the dragged width and animates only open/close while keeping content pinned', () => {
    const initial = props()
    const view = render(<DeerflowChatBox {...initial} />)
    const composer = screen.getByRole('textbox', { name: 'Draft' })
    act(() => {
      state.setPercentage(57)
      state.resize?.({ asPercentage: 57, asPixels: 570 })
    })
    expect(screen.getByTestId('panel-group').className).not.toContain(
      'transition-[flex-grow]'
    )
    view.rerender(<DeerflowChatBox {...initial} open={false} />)
    expect(state.panel.current.collapse).toHaveBeenCalledOnce()
    expect(screen.getByTestId('panel-group').className).toContain(
      'transition-[flex-grow]'
    )
    expect(screen.getByText('Actual artifact').parentElement?.style.width).toBe(
      '57cqw'
    )
    expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(composer)
    act(() => vi.advanceTimersByTime(281))
    expect(screen.queryByText('Actual artifact')).toBeNull()
    expect(screen.getByTestId('panel-group').className).not.toContain(
      'transition-[flex-grow]'
    )
    view.rerender(<DeerflowChatBox {...initial} />)
    expect(state.panel.current.resize).toHaveBeenLastCalledWith('57%')
    act(() => vi.advanceTimersByTime(281))
    expect(screen.getByText('Actual artifact').parentElement?.style.width).toBe(
      ''
    )
  })

  it('does not close on a transient zero-width drag until the layout settles at zero', () => {
    const initial = props()
    render(<DeerflowChatBox {...initial} />)
    act(() => {
      state.resize?.({ asPercentage: 0, asPixels: 0 })
    })
    expect(initial.onOpenChange).not.toHaveBeenCalled()
    act(() => {
      state.resize?.({ asPercentage: 45, asPixels: 450 })
      state.settled?.({ [state.sideId]: 45 })
    })
    expect(initial.onOpenChange).not.toHaveBeenCalled()
    act(() => {
      state.resize?.({ asPercentage: 0, asPixels: 0 })
      state.settled?.({ [state.sideId]: 0 })
    })
    expect(initial.onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('does not interpret a responsive desktop collapse as closing the mobile file panel', () => {
    const initial = props()
    const view = render(<DeerflowChatBox {...initial} />)
    act(() => {
      state.setPercentage(63)
      state.resize?.({ asPercentage: 63, asPixels: 630 })
    })
    view.rerender(<DeerflowChatBox {...initial} mobile />)
    act(() => {
      state.settled?.({ [state.sideId]: 0 })
    })
    expect(initial.onOpenChange).not.toHaveBeenCalled()
    view.rerender(<DeerflowChatBox {...initial} />)
    expect(state.panel.current.resize).toHaveBeenLastCalledWith('63%')
  })
})
