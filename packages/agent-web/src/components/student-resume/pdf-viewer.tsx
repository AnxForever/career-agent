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

'use client'

// This is EmbedPDF's complete open-source viewer, including its actual toolbar,
// selection, menus and mobile UI. Provenance and the scoped dependency decision
// live beside this wrapper in pdf-viewer.provenance.json.
import type {
  EmbedPdfViewerElement,
  PDFViewerProps,
  ViewerConfig,
} from '@embedpdf/viewer-react'
import dynamic from 'next/dynamic'
import { useTheme } from 'next-themes'
import { type CSSProperties, useCallback, useEffect, useRef } from 'react'

// The engine includes a separate Node transport. A synchronous client-module
// import still gives Next's SSR compiler a route into that transport; load the
// complete viewer only in the browser so Turbopack keeps the bundled browser
// worker and WASM path without trying to place a Node asset in the SSR chunk.
const PDFViewer = dynamic<PDFViewerProps>(
  () => import('@embedpdf/viewer-react').then((module) => module.PDFViewer),
  { ssr: false }
)

const readingConfig: ViewerConfig = {
  locale: 'zh-CN',
  readOnly: true,
  warnBeforeLeaving: false,
  features: {
    'documents.open': false,
    'documents.download': false,
    'documents.print': false,
    'documents.tabs': false,
    annotations: false,
    comments: false,
    forms: false,
    signatures: false,
    shapes: false,
    stamps: false,
    attachments: false,
  },
  plugins: {
    // Generated LaTeX PDFs contain /OpenAction /Fit. Keep initial reading
    // width under app control; leave the default policy for user links intact.
    actions: { openSequence: 'off' },
    stage: {
      zoom: { mode: 'fit-width' },
      padding: { top: 12, right: 12, bottom: 56, left: 12 },
      responsive: [],
      scrollChaining: false,
    },
    stamp: { standard: false },
  },
  // Keep the upstream chrome; make its existing full-screen command visible
  // without requiring the user to discover it in the document menu.
  layout: (layout) =>
    layout
      .tabs('never')
      .add('view:fullscreen', { to: 'main', section: 'end' })
      .place('pager', { float: 'bottom', hideWhenIdle: false }),
}

// Resolve application variables outside the viewer's shadow tree. Its own
// styles define names such as --foreground and --background; referring to them
// from the viewer's tokens would read that internal palette instead of ours.
const themeBridge = {
  '--resume-pdf-accent': 'var(--primary)',
  '--resume-pdf-background': 'var(--background)',
  '--resume-pdf-surface': 'var(--background)',
  '--resume-pdf-surface-raised': 'var(--popover)',
  '--resume-pdf-text': 'var(--foreground)',
  '--resume-pdf-text-muted': 'var(--muted-foreground)',
  '--resume-pdf-border': 'var(--border)',
  '--resume-pdf-hover': 'var(--muted)',
  '--resume-pdf-canvas': 'var(--muted)',
  '--resume-pdf-font': 'var(--font-sans)',
} as CSSProperties

const themeTokens = {
  accent: 'var(--resume-pdf-accent)',
  background: 'var(--resume-pdf-background)',
  surface: 'var(--resume-pdf-surface)',
  'surface-raised': 'var(--resume-pdf-surface-raised)',
  text: 'var(--resume-pdf-text)',
  'text-muted': 'var(--resume-pdf-text-muted)',
  border: 'var(--resume-pdf-border)',
  hover: 'var(--resume-pdf-hover)',
  canvas: 'var(--resume-pdf-canvas)',
  font: 'var(--resume-pdf-font)',
}

export interface ResumePdfNavigation {
  src: string
  /** Report page numbers are one-based, unlike the Stage API. */
  page: number
  requestId: number
}

type ResumeViewer = Parameters<NonNullable<ViewerConfig['onReady']>>[0]

interface ResumePdfViewerProps {
  /** The workspace's existing object URL; the workspace also downloads it. */
  src: string
  title?: string
  onError?: (error: Error) => void
  onPageCount?: (pages: number) => void
  navigation?: ResumePdfNavigation
}

export function ResumePdfViewer({
  src,
  title = '当前已保存版本的真实 PDF 简历预览',
  onError,
  onPageCount,
  navigation,
}: ResumePdfViewerProps) {
  const { resolvedTheme } = useTheme()
  const sourceRef = useRef(src)
  sourceRef.current = src
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError
  const onPageCountRef = useRef(onPageCount)
  onPageCountRef.current = onPageCount
  const elementRef = useRef<EmbedPdfViewerElement | null>(null)
  const viewerRef = useRef<ResumeViewer | null>(null)
  const navigationRef = useRef(navigation)
  navigationRef.current = navigation
  const openedDocumentRef = useRef<{
    id: string
    src: string
    pageCount: number
  } | null>(null)
  const appliedNavigationRef = useRef<
    (ResumePdfNavigation & { documentId: string }) | null
  >(null)
  const navigationFrameRef = useRef<number | null>(null)
  const activeDocumentRef = useRef<{ id: string; src: string } | null>(null)
  const unsubscribeRef = useRef<(() => void) | undefined>(undefined)

  const cancelNavigation = useCallback(() => {
    if (navigationFrameRef.current !== null) {
      cancelAnimationFrame(navigationFrameRef.current)
      navigationFrameRef.current = null
    }
  }, [])

  const navigateWhenReady = useCallback(() => {
    cancelNavigation()
    const desired = navigationRef.current
    const opened = openedDocumentRef.current
    if (
      !desired ||
      !opened ||
      desired.src !== sourceRef.current ||
      opened.src !== desired.src ||
      !Number.isInteger(desired.page) ||
      desired.page < 1 ||
      desired.page > opened.pageCount
    )
      return
    const applied = appliedNavigationRef.current
    if (
      applied?.src === desired.src &&
      applied.page === desired.page &&
      applied.requestId === desired.requestId &&
      applied.documentId === opened.id
    )
      return

    // The report panel may have just unhidden this viewer. Wait until the next
    // frame and consult the public Stage viewport, not its shadow DOM internals.
    navigationFrameRef.current = requestAnimationFrame(() => {
      navigationFrameRef.current = null
      const viewer = viewerRef.current
      if (
        !viewer ||
        navigationRef.current !== desired ||
        openedDocumentRef.current !== opened ||
        sourceRef.current !== desired.src ||
        viewer.documents.getActiveId() !== opened.id
      )
        return
      try {
        const stage = viewer.forDocument(opened.id).tryGet('stage')
        const viewport = stage?.getViewportSize()
        if (!stage || !viewport || viewport.width <= 0 || viewport.height <= 0)
          return
        stage.goToPage(desired.page - 1, { behavior: 'instant' })
        appliedNavigationRef.current = { ...desired, documentId: opened.id }
      } catch {
        // Navigation is auxiliary: a closed/unready Stage is not a PDF failure.
        // The public watcher below retries once that document becomes ready.
      }
    })
  }, [cancelNavigation])

  useEffect(() => {
    if (openedDocumentRef.current?.src !== src) {
      openedDocumentRef.current = null
    }
    if (navigation?.src === src) navigateWhenReady()
    else cancelNavigation()
    return cancelNavigation
  }, [src, navigation, navigateWhenReady, cancelNavigation])

  const onDocumentChange = useCallback<
    NonNullable<ViewerConfig['onDocumentChange']>
  >(
    (id) => {
      // Opening is asynchronous: an error can refer to the provisional document
      // id before the engine replaces it with the source URL. Use the viewer's
      // actual active-id notification rather than assuming the id equals src.
      activeDocumentRef.current = id ? { id, src: sourceRef.current } : null
      const opened = openedDocumentRef.current
      if (opened?.id === id) {
        navigateWhenReady()
      } else if (viewerRef.current?.documents.getActiveId() !== opened?.id) {
        openedDocumentRef.current = null
        cancelNavigation()
      }
    },
    [cancelNavigation, navigateWhenReady]
  )

  const onReady = useCallback<NonNullable<ViewerConfig['onReady']>>(
    (viewer) => {
      unsubscribeRef.current?.()
      const readySource = sourceRef.current
      viewerRef.current = viewer
      openedDocumentRef.current = null
      appliedNavigationRef.current = null
      const offFailure = viewer.documents.onOpenFailed(
        ({ documentId, error }) => {
          // A previous PDF may finish failing after a newer saved revision
          // started opening. It must not put the newer preview into an error.
          if (
            documentId !== activeDocumentRef.current?.id ||
            activeDocumentRef.current.src !== sourceRef.current ||
            error.code === 'operation-cancelled'
          )
            return
          onErrorRef.current?.(new Error(error.message))
        }
      )
      const offOpened = viewer.documents.onOpened(({ documentId, info }) => {
        if (
          viewerRef.current === viewer &&
          readySource === sourceRef.current &&
          documentId === viewer.documents.getActiveId()
        ) {
          openedDocumentRef.current = {
            id: documentId,
            src: readySource,
            pageCount: info.pageCount,
          }
          onPageCountRef.current?.(info.pageCount)
          navigateWhenReady()
        }
      })
      const offStageReady = viewer.watch(
        () => {
          const opened = openedDocumentRef.current
          if (
            viewerRef.current !== viewer ||
            !opened ||
            opened.src !== readySource ||
            sourceRef.current !== readySource
          )
            return null
          const stage = viewer.forDocument(opened.id).tryGet('stage')
          const viewport = stage?.getViewportSize()
          return viewport && viewport.width > 0 && viewport.height > 0
            ? stage
            : null
        },
        () => navigateWhenReady(),
        { immediate: true }
      )

      const host = elementRef.current
      const ownerDocument = host?.ownerDocument
      // EmbedPDF's full-screen target is inside its shadow root. Native full
      // screen retargets document.fullscreenElement to the host; its iPhone
      // window fallback marks the upstream root and emits a popover toggle.
      const root = host?.shadowRoot?.querySelector('[data-embedpdf-root]')
      let wasFullscreen = false
      let frame = 0
      const onFullscreenChange = () => {
        const fullscreen = Boolean(
          host &&
            (ownerDocument?.fullscreenElement === host ||
              root?.hasAttribute('data-epdf-fills-window'))
        )
        if (fullscreen === wasFullscreen) return
        wasFullscreen = fullscreen
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => {
          // 100% is readable even when a browser's full-screen resize observer
          // reports the old side-panel box. Exit re-fits the actual panel.
          void viewer.commands
            .execute(fullscreen ? 'zoom:100' : 'zoom:fit-width')
            .catch(() => {})
        })
      }
      ownerDocument?.addEventListener('fullscreenchange', onFullscreenChange)
      root?.addEventListener('toggle', onFullscreenChange)
      unsubscribeRef.current = () => {
        offFailure()
        offOpened()
        offStageReady()
        cancelNavigation()
        if (viewerRef.current === viewer) {
          viewerRef.current = null
          openedDocumentRef.current = null
          appliedNavigationRef.current = null
        }
        ownerDocument?.removeEventListener(
          'fullscreenchange',
          onFullscreenChange
        )
        root?.removeEventListener('toggle', onFullscreenChange)
        cancelAnimationFrame(frame)
      }
    },
    [cancelNavigation, navigateWhenReady]
  )

  useEffect(() => () => unsubscribeRef.current?.(), [])

  return (
    <section
      title={title}
      aria-label={title}
      className="size-full min-h-0 overflow-hidden"
      style={themeBridge}
    >
      <PDFViewer
        {...readingConfig}
        src={src}
        onReady={onReady}
        onDocumentChange={onDocumentChange}
        elementRef={elementRef}
        theme={{
          preference: resolvedTheme === 'dark' ? 'dark' : 'light',
          tokens: themeTokens,
        }}
        style={{ height: '100%', width: '100%', display: 'block' }}
      />
    </section>
  )
}
