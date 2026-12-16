/**
 * MIT License
 *
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 * Copyright (c) 2025 Bytedance Ltd. and/or its affiliates
 * Copyright (c) 2025-2026 DeerFlow Authors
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

// Source: bytedance/deer-flow@a68dc2a1a01d776e45cee10b600105beef44f059, frontend/src/components/ai-elements/streamdown.tsx.
'use client'

import { Component, type ComponentProps, type ReactNode } from 'react'
import { Streamdown } from 'streamdown'
import { installClipboardFallback } from './clipboard'
import { stripLeakedSystemTags } from './preprocess'

export type ClipboardSafeStreamdownProps = ComponentProps<typeof Streamdown>

// Only patch browser globals in client context; skip during SSR
if (typeof document !== 'undefined') {
  installClipboardFallback()
}

// marked (used by Streamdown to split content into blocks) has mutually
// recursive tokenizers — blockquote/list nesting a couple thousand levels
// deep overflows the call stack during render and would otherwise take down
// the whole route. When rendering a message throws, fall back to showing
// that message as plain pre-formatted text instead.
class StreamdownFallbackBoundary extends Component<
  { raw: ClipboardSafeStreamdownProps['children']; children: ReactNode },
  { errored: boolean; prevRaw: ClipboardSafeStreamdownProps['children'] }
> {
  override state = { errored: false, prevRaw: this.props.raw }

  static getDerivedStateFromError() {
    return { errored: true }
  }

  static getDerivedStateFromProps(
    props: { raw: ClipboardSafeStreamdownProps['children'] },
    state: {
      errored: boolean
      prevRaw: ClipboardSafeStreamdownProps['children']
    }
  ) {
    // Retry rendering when the content changes (e.g. the next streaming chunk).
    if (props.raw !== state.prevRaw) {
      return { errored: false, prevRaw: props.raw }
    }
    return null
  }

  override render() {
    if (this.state.errored) {
      return (
        <div className="break-words whitespace-pre-wrap">
          {typeof this.props.raw === 'string' ? this.props.raw : null}
        </div>
      )
    }
    return this.props.children
  }
}

export function ClipboardSafeStreamdown({
  children,
  ...props
}: ClipboardSafeStreamdownProps) {
  // Strip leaked system-internal tags (<memory>, <system-reminder>, etc.)
  // that would cause React to log "unrecognized tag" console errors when
  // the markdown renderer passes them through as raw HTML.
  const sanitizedChildren =
    typeof children === 'string' ? stripLeakedSystemTags(children) : children

  return (
    <StreamdownFallbackBoundary raw={sanitizedChildren}>
      <Streamdown {...props}>{sanitizedChildren}</Streamdown>
    </StreamdownFallbackBoundary>
  )
}
