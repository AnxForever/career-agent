/**
 * MIT License
 *
 * Copyright (c) 2025 ShadcnStore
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

'use client'

// Domain-specific job list/detail extension. The resizable primitive remains
// sourced from the prior MIT template; messages now reuse the selected DeerFlow
// ai-elements family directly. This is not a claim DeerFlow has a job board.

import {
  Children,
  type ReactElement,
  type ReactNode,
  useEffect,
  useState,
} from 'react'
import { Message, MessageContent } from '@/components/deerflow/messages'
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable'

export function JobMailPanels({
  children,
}: {
  children: ReactNode
}): ReactElement {
  const [compact, setCompact] = useState(false)
  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)')
    const update = () => setCompact(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  const panes = Children.toArray(children)
  return (
    <ResizablePanelGroup
      orientation={compact ? 'vertical' : 'horizontal'}
      className="min-h-[920px] flex-1 items-stretch overflow-hidden md:min-h-[640px]"
    >
      <ResizablePanel
        defaultSize={compact ? '360px' : '32%'}
        minSize={compact ? '320px' : '25%'}
      >
        {panes[0]}
      </ResizablePanel>
      <ResizableHandle withHandle />
      <ResizablePanel defaultSize="68%" minSize={compact ? '480px' : '40%'}>
        {panes[1]}
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}

export function JobChatMessage({
  own = false,
  children,
}: {
  own?: boolean
  children: ReactNode
}): ReactElement {
  return (
    <Message from={own ? 'user' : 'assistant'}>
      <MessageContent>{children}</MessageContent>
    </Message>
  )
}
