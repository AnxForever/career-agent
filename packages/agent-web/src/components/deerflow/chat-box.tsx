/**
 * MIT License
 * Copyright (c) 2025 Bytedance Ltd. and/or its affiliates
 * Copyright (c) 2025-2026 DeerFlow Authors
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 *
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

'use client'

// Source: DeerFlow a68dc2a1a01d776e45cee10b600105beef44f059,
// frontend/src/components/workspace/chats/chat-box.tsx. Actual source desktop
// panels + mobile Sheet, with thread/artifact providers replaced by controlled
// props. The left tree remains mounted when the media query changes because
// Career Agent's controller owns pending input and in-flight requests there.
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import {
  type Layout,
  type PanelSize,
  usePanelRef,
} from 'react-resizable-panels'
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { cn } from '@/lib/utils'

export function DeerflowChatBox({
  children,
  artifact,
  open,
  mobile,
  onOpenChange,
  initialArtifactSize = '40%',
}: {
  children: ReactNode
  artifact: ReactNode
  open: boolean
  mobile: boolean
  onOpenChange: (open: boolean) => void
  initialArtifactSize?: string
}) {
  const id = useId()
  const panel = usePanelRef()
  const desktopOpen = open && !mobile
  // Source chat-box open/close lifecycle: remember drag size, pin content during
  // the 280ms open/close transition, and never interpolate an active drag.
  const openSizeRef = useRef(initialArtifactSize)
  const [pinnedContentWidth, setPinnedContentWidth] = useState<string | null>(
    null
  )
  const [animatingRightPanel, setAnimatingRightPanel] = useState(false)
  const rightPanelOpenRef = useRef(desktopOpen)
  const [initialRightPanelSize] = useState(() =>
    desktopOpen ? initialArtifactSize : '0%'
  )
  const [renderedArtifact, setRenderedArtifact] = useState(open)

  const handleSidePanelResize = useCallback((size: PanelSize) => {
    if (!rightPanelOpenRef.current || size.asPercentage <= 0) return
    openSizeRef.current = `${size.asPercentage}%`
  }, [])
  const handlePanelGroupLayoutChanged = useCallback(
    (layout: Layout) => {
      if (!rightPanelOpenRef.current || layout[`${id}-side`] !== 0) return
      // The library emits this only after the pointer is released. Reaching 0%
      // and reversing during a single drag must not close the file selection.
      onOpenChange(false)
    },
    [id, onOpenChange]
  )

  useEffect(() => {
    if (rightPanelOpenRef.current === desktopOpen) return undefined
    rightPanelOpenRef.current = desktopOpen
    setAnimatingRightPanel(true)
    if (!desktopOpen) {
      const size = panel.current?.getSize().asPercentage ?? 0
      if (size > 0) openSizeRef.current = `${size}%`
    }
    const openPercentage = Number.parseFloat(openSizeRef.current)
    setPinnedContentWidth(
      Number.isFinite(openPercentage) ? `${openPercentage}cqw` : null
    )
    if (desktopOpen) panel.current?.resize(openSizeRef.current)
    else panel.current?.collapse()
    const timeout = window.setTimeout(() => {
      setAnimatingRightPanel(false)
      setPinnedContentWidth(null)
    }, 280)
    return () => window.clearTimeout(timeout)
  }, [desktopOpen, panel])

  useEffect(() => {
    if (open) {
      setRenderedArtifact(true)
      return undefined
    }
    const timeout = window.setTimeout(() => setRenderedArtifact(false), 280)
    return () => window.clearTimeout(timeout)
  }, [open])

  return (
    <>
      <ResizablePanelGroup
        id={`${id}-group`}
        orientation="horizontal"
        onLayoutChanged={handlePanelGroupLayoutChanged}
        className={cn(
          'size-full min-h-0 [container-type:inline-size]',
          animatingRightPanel &&
            '[&>[data-panel]]:transition-[flex-grow] [&>[data-panel]]:duration-[280ms] [&>[data-panel]]:ease-out motion-reduce:[&>[data-panel]]:transition-none'
        )}
      >
        <ResizablePanel
          id={`${id}-chat`}
          minSize="30%"
          className="relative min-h-0 min-w-0"
        >
          <div className="relative size-full min-h-0 min-w-0" id="chat">
            {children}
          </div>
        </ResizablePanel>
        <ResizableHandle
          id={`${id}-separator`}
          withHandle
          disabled={!open || mobile}
          className={cn(
            'opacity-33 transition-opacity duration-200 ease-out hover:opacity-100 motion-reduce:transition-none',
            (!open || mobile) && 'pointer-events-none opacity-0'
          )}
        />
        <ResizablePanel
          id={`${id}-side`}
          panelRef={panel}
          collapsible
          collapsedSize="0%"
          defaultSize={initialRightPanelSize}
          minSize="20%"
          onResize={handleSidePanelResize}
          className="min-h-0 min-w-0"
        >
          <aside
            aria-hidden={!open || mobile}
            className={cn(
              'size-full min-h-0 min-w-0 overflow-hidden transition-opacity duration-[280ms] ease-out motion-reduce:transition-none',
              open && !mobile ? 'opacity-100' : 'pointer-events-none opacity-0'
            )}
            id="artifacts"
          >
            <div
              className="ml-auto h-full p-4"
              style={
                pinnedContentWidth === null
                  ? undefined
                  : { width: pinnedContentWidth }
              }
            >
              {!mobile && renderedArtifact ? artifact : null}
            </div>
          </aside>
        </ResizablePanel>
      </ResizablePanelGroup>
      <Sheet open={open && mobile} onOpenChange={onOpenChange}>
        <SheetContent
          className="w-[calc(100vw-1rem)] max-w-none gap-0 p-0 sm:max-w-md"
          side="right"
          showCloseButton={false}
        >
          <SheetHeader className="sr-only">
            <SheetTitle>简历文件</SheetTitle>
            <SheetDescription>
              查看、编辑并下载这次对话生成的简历文件。
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 p-3 pt-10">
            {mobile ? artifact : null}
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
