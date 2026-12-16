/**
 * MIT License
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
 * of the Software, and to permit persons to whom the Software is furnished to
 * do so, subject to the following conditions:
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

import type { PDFViewerProps, ViewerConfig } from '@embedpdf/viewer-react'
import {
  act,
  cleanup,
  fireEvent,
  render as renderBase,
  screen,
} from '@testing-library/react'
import type { ReactElement, Ref } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ResumePdfViewer } from './pdf-viewer'

const state = vi.hoisted(() => ({
  props: undefined as ViewerConfig | undefined,
  resolvedTheme: 'light',
}))

// jsdom cannot run the WebAssembly/worker PDF engine. This mock deliberately
// supplies no iframe or reading toolbar: these tests cover the adapter contract,
// while real PDF reading and the vendor UI need actual browser acceptance.
vi.mock('@embedpdf/viewer-react', () => ({
  PDFViewer: (props: PDFViewerProps) => {
    state.props = props
    return (
      <div
        data-testid="pdf-engine-contract-mock"
        ref={props.elementRef as unknown as Ref<HTMLDivElement>}
      />
    )
  },
}))

vi.mock('next-themes', () => ({
  useTheme: () => ({ resolvedTheme: state.resolvedTheme }),
}))

async function render(ui: ReactElement) {
  const result = renderBase(ui)
  // Exercise the real next/dynamic browser-only boundary; only the expensive
  // PDF engine behind it is mocked, rather than making loading synchronous.
  await screen.findByTestId('pdf-engine-contract-mock')
  return result
}

function connectViewer(
  documentId = 'opened-document',
  initiallyAvailable = true,
  initiallyVisible = true
) {
  type Viewer = Parameters<NonNullable<ViewerConfig['onReady']>>[0]
  type Failure = Parameters<
    Parameters<Viewer['documents']['onOpenFailed']>[0]
  >[0]
  let fail: ((event: Failure) => void) | undefined
  let opened: Parameters<Viewer['documents']['onOpened']>[0] | undefined
  let stageAvailable = initiallyAvailable
  let stageVisible = initiallyVisible
  let stageRead: (() => unknown) | undefined
  let stageChanged: ((value: unknown, previous: unknown) => void) | undefined
  const goToPage = vi.fn()
  const stage = {
    goToPage,
    getViewportSize: () =>
      stageVisible ? { width: 800, height: 600 } : { width: 0, height: 0 },
  }
  const offWatch = vi.fn()
  const execute = vi.fn().mockResolvedValue({ status: 'executed' })
  const unsubscribe = vi.fn()
  const viewer = {
    commands: { execute },
    forDocument: vi.fn(() => ({
      tryGet: vi.fn(() => (stageAvailable ? stage : null)),
    })),
    watch: vi.fn((read, changed, options) => {
      stageRead = read
      stageChanged = changed
      if (options?.immediate) changed(read(), undefined)
      return offWatch
    }),
    documents: {
      getActiveId: () => documentId,
      onOpened: vi.fn((listener) => {
        opened = listener
        return vi.fn()
      }),
      onOpenFailed: vi.fn((listener: (event: Failure) => void) => {
        fail = listener
        return unsubscribe
      }),
    },
  } as unknown as Viewer
  act(() => state.props?.onReady?.(viewer))
  return {
    execute,
    goToPage,
    offWatch,
    unsubscribe,
    stageReady: () =>
      act(() => {
        stageAvailable = true
        stageChanged?.(stageRead?.(), null)
      }),
    showViewport: () =>
      act(() => {
        stageVisible = true
        stageChanged?.(stageRead?.(), null)
      }),
    opened: (pageCount: number) =>
      act(() =>
        opened?.({
          documentId,
          info: { pageCount },
        } as Parameters<NonNullable<typeof opened>>[0])
      ),
    fail: (documentId: string, code = 'operation-failed') =>
      act(() =>
        fail?.({
          documentId,
          error: {
            code,
            capability: 'documents',
            message: 'PDF 无法打开',
            permission: null,
          },
        } as Failure)
      ),
  }
}

function animationFrames() {
  const queued = new Map<number, FrameRequestCallback>()
  let sequence = 0
  const cancel = vi.fn((id: number) => queued.delete(id))
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = ++sequence
    queued.set(id, callback)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', cancel)
  return {
    cancel,
    flush: () =>
      act(() => {
        const callbacks = [...queued.values()]
        queued.clear()
        for (const callback of callbacks) callback(0)
      }),
  }
}

beforeEach(() => {
  state.props = undefined
  state.resolvedTheme = 'light'
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, 'fullscreenElement')
})

describe('ResumePdfViewer adapter (mocked engine)', () => {
  it('reads the workspace object URL without replacing the file or exporting it', async () => {
    await render(
      <ResumePdfViewer src="blob:http://localhost/saved-revision-3" />
    )
    expect(screen.getByTitle('当前已保存版本的真实 PDF 简历预览')).toBeTruthy()
    expect(state.props?.src).toBe('blob:http://localhost/saved-revision-3')
    expect(state.props?.locale).toBe('zh-CN')
    expect(state.props?.readOnly).toBe(true)
    expect(state.props?.features).toMatchObject({
      'documents.open': false,
      'documents.download': false,
      'documents.print': false,
      'documents.tabs': false,
      attachments: false,
    })
    // No CDN or remote/cloud engine is configured. The package's local engine
    // must still be verified in a real Next.js build and browser network log.
    expect(state.props?.engine).toBeUndefined()
    expect(state.props?.plugins?.stage).toMatchObject({
      zoom: { mode: 'fit-width' },
      scrollChaining: false,
    })
  })

  it('keeps upstream chrome and promotes its actual full-screen command', async () => {
    await render(<ResumePdfViewer src="blob:saved" />)
    const layout = {
      tabs: vi.fn().mockReturnThis(),
      add: vi.fn().mockReturnThis(),
      place: vi.fn().mockReturnThis(),
    }
    const configure = state.props?.layout as (layout: unknown) => unknown
    expect(configure(layout)).toBe(layout)
    expect(layout.tabs).toHaveBeenCalledWith('never')
    expect(layout.add).toHaveBeenCalledWith('view:fullscreen', {
      to: 'main',
      section: 'end',
    })
    expect(layout.place).toHaveBeenCalledWith('pager', {
      float: 'bottom',
      hideWhenIdle: false,
    })
  })

  it('keeps resume width under application control while retaining the default user action policy', async () => {
    await render(<ResumePdfViewer src="blob:latex-with-fit-open-action" />)
    // LaTeX PDFs carry /OpenAction /Fit. The upstream automatic opening
    // sequence can run after onOpened and overwrite Stage's initial fit-width.
    expect(state.props?.plugins?.actions?.openSequence).toBe('off')
    expect(state.props?.plugins?.actions?.policy).toBeUndefined()
    expect(state.props?.plugins?.actions?.triggers).toBeUndefined()
    expect(state.props?.plugins?.stage?.zoom).toEqual({ mode: 'fit-width' })
  })

  it('follows the existing application theme and a changed saved source', async () => {
    const { rerender } = await render(
      <ResumePdfViewer src="blob:old" title="简历 PDF" />
    )
    state.resolvedTheme = 'dark'
    rerender(<ResumePdfViewer src="blob:new" title="简历 PDF" />)
    expect(state.props?.src).toBe('blob:new')
    expect(state.props?.theme).toMatchObject({
      preference: 'dark',
      tokens: {
        surface: 'var(--resume-pdf-surface)',
        canvas: 'var(--resume-pdf-canvas)',
        text: 'var(--resume-pdf-text)',
      },
    })
    const wrapper = screen.getByTitle('简历 PDF')
    expect(wrapper.style.getPropertyValue('--resume-pdf-text')).toBe(
      'var(--foreground)'
    )
    expect(wrapper.style.getPropertyValue('--resume-pdf-surface')).toBe(
      'var(--background)'
    )
  })

  it('reports only the current source failure and releases old subscriptions', async () => {
    const onError = vi.fn()
    const { rerender, unmount } = await render(
      <ResumePdfViewer src="blob:old" onError={onError} />
    )
    const first = connectViewer()
    act(() => state.props?.onDocumentChange?.('provisional-old'))
    rerender(<ResumePdfViewer src="blob:new" onError={onError} />)
    first.fail('provisional-old')
    act(() => state.props?.onDocumentChange?.('provisional-new'))
    first.fail('provisional-old')
    first.fail('provisional-new', 'operation-cancelled')
    expect(onError).not.toHaveBeenCalled()
    first.fail('provisional-new')
    expect(onError).toHaveBeenCalledWith(new Error('PDF 无法打开'))
    const second = connectViewer()
    expect(first.unsubscribe).toHaveBeenCalledTimes(1)
    unmount()
    expect(second.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('reports the actual opened PDF page count including a one-page PDF', async () => {
    const onPageCount = vi.fn()
    await render(
      <ResumePdfViewer src="blob:one-page" onPageCount={onPageCount} />
    )
    const viewer = connectViewer()
    act(() => state.props?.onDocumentChange?.('opened-document'))
    viewer.opened(1)
    expect(onPageCount).toHaveBeenCalledWith(1)
  })

  it('uses upstream zoom commands for readable full screen and refits on exit', async () => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0)
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    await render(<ResumePdfViewer src="blob:one-page" />)
    const viewer = connectViewer()
    const host = screen.getByTestId('pdf-engine-contract-mock')
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      value: host,
    })
    fireEvent(document, new Event('fullscreenchange'))
    expect(viewer.execute).toHaveBeenLastCalledWith('zoom:100')
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      value: null,
    })
    fireEvent(document, new Event('fullscreenchange'))
    expect(viewer.execute).toHaveBeenLastCalledWith('zoom:fit-width')
  })

  it('waits for the matching document and public stage before navigating to a one-based report page', async () => {
    const frames = animationFrames()
    await render(
      <ResumePdfViewer
        src="blob:saved"
        navigation={{ src: 'blob:saved', page: 3, requestId: 1 }}
      />
    )
    const viewer = connectViewer('document-3', false)
    frames.flush()
    expect(viewer.goToPage).not.toHaveBeenCalled()
    // onOpened is authoritative even if the React active-id notification
    // hasn't arrived yet; callback ordering must not drop a queued request.
    viewer.opened(3)
    frames.flush()
    expect(viewer.goToPage).not.toHaveBeenCalled()
    viewer.stageReady()
    frames.flush()
    expect(viewer.goToPage).toHaveBeenCalledExactlyOnceWith(2, {
      behavior: 'instant',
    })
  })

  it('allows a new request for the same page without replaying an already applied request', async () => {
    const frames = animationFrames()
    const view = await render(
      <ResumePdfViewer
        src="blob:saved"
        navigation={{ src: 'blob:saved', page: 2, requestId: 1 }}
      />
    )
    const viewer = connectViewer()
    act(() => state.props?.onDocumentChange?.('opened-document'))
    viewer.opened(3)
    frames.flush()
    viewer.opened(3)
    frames.flush()
    expect(viewer.goToPage).toHaveBeenCalledTimes(1)
    view.rerender(
      <ResumePdfViewer
        src="blob:saved"
        navigation={{ src: 'blob:saved', page: 2, requestId: 1 }}
      />
    )
    frames.flush()
    expect(viewer.goToPage).toHaveBeenCalledTimes(1)
    view.rerender(
      <ResumePdfViewer
        src="blob:saved"
        navigation={{ src: 'blob:saved', page: 2, requestId: 2 }}
      />
    )
    frames.flush()
    expect(viewer.goToPage).toHaveBeenCalledTimes(2)
    expect(viewer.goToPage).toHaveBeenLastCalledWith(1, { behavior: 'instant' })
  })

  it('keeps a request pending while the existing Stage has a hidden zero-size viewport', async () => {
    const frames = animationFrames()
    await render(
      <ResumePdfViewer
        src="blob:saved"
        navigation={{ src: 'blob:saved', page: 2, requestId: 1 }}
      />
    )
    const viewer = connectViewer('opened-document', true, false)
    viewer.opened(3)
    frames.flush()
    expect(viewer.goToPage).not.toHaveBeenCalled()
    viewer.showViewport()
    frames.flush()
    expect(viewer.goToPage).toHaveBeenCalledExactlyOnceWith(1, {
      behavior: 'instant',
    })
  })

  it('ignores invalid page requests and report requests for another PDF', async () => {
    const frames = animationFrames()
    const view = await render(<ResumePdfViewer src="blob:saved" />)
    const viewer = connectViewer()
    act(() => state.props?.onDocumentChange?.('opened-document'))
    viewer.opened(3)
    for (const [requestId, page] of [
      0,
      -1,
      1.5,
      4,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ].entries()) {
      view.rerender(
        <ResumePdfViewer
          src="blob:saved"
          navigation={{ src: 'blob:saved', page, requestId }}
        />
      )
      frames.flush()
    }
    view.rerender(
      <ResumePdfViewer
        src="blob:saved"
        navigation={{ src: 'blob:older', page: 1, requestId: 7 }}
      />
    )
    frames.flush()
    expect(viewer.goToPage).not.toHaveBeenCalled()
  })

  it('cancels queued navigation on a changed source and ignores an old viewer opening late', async () => {
    const frames = animationFrames()
    const view = await render(
      <ResumePdfViewer
        src="blob:old"
        navigation={{ src: 'blob:old', page: 3, requestId: 1 }}
      />
    )
    const first = connectViewer('old-document')
    act(() => state.props?.onDocumentChange?.('old-document'))
    first.opened(3)
    view.rerender(
      <ResumePdfViewer
        src="blob:new"
        navigation={{ src: 'blob:old', page: 3, requestId: 1 }}
      />
    )
    frames.flush()
    expect(first.goToPage).not.toHaveBeenCalled()
    const second = connectViewer('new-document')
    act(() => state.props?.onDocumentChange?.('new-document'))
    second.opened(3)
    view.rerender(
      <ResumePdfViewer
        src="blob:new"
        navigation={{ src: 'blob:new', page: 2, requestId: 2 }}
      />
    )
    first.opened(3)
    frames.flush()
    expect(first.goToPage).not.toHaveBeenCalled()
    expect(second.goToPage).toHaveBeenCalledExactlyOnceWith(1, {
      behavior: 'instant',
    })
  })

  it('releases navigation subscriptions and cancels an unapplied animation frame on unmount', async () => {
    const frames = animationFrames()
    const view = await render(
      <ResumePdfViewer
        src="blob:saved"
        navigation={{ src: 'blob:saved', page: 2, requestId: 1 }}
      />
    )
    const viewer = connectViewer()
    act(() => state.props?.onDocumentChange?.('opened-document'))
    viewer.opened(3)
    view.unmount()
    frames.flush()
    expect(viewer.goToPage).not.toHaveBeenCalled()
    expect(viewer.offWatch).toHaveBeenCalledOnce()
    expect(frames.cancel).toHaveBeenCalled()
  })
})
