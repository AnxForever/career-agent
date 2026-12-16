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

// Adapted from sortui/ui 664a42e05aef13fee59c8da5209eef3ef9a84d4f (MIT).
// See provenance.json for source URLs and explicit adaptations.

'use client'

import type { ReactElement } from 'react'
import { cn } from '@/lib/utils'

export interface DiffViewProps {
  before: string
  after: string
  beforeLabel?: string
  afterLabel?: string
  className?: string
}

/**
 * The split-pane/row presentation from SortUI Diff, limited to whole-field prose
 * proposals. It deliberately performs no token/semantic diff and has no accept
 * callback: the parent owns explicit batch confirmation.
 */
export function DiffView({
  before,
  after,
  beforeLabel = '原有内容',
  afterLabel = '建议内容',
  className,
}: DiffViewProps): ReactElement {
  const changed = before !== after
  return (
    <div className="@container/diff min-w-0">
      <div
        data-slot="diff-content"
        className={cn(
          'grid min-w-0 overflow-hidden rounded-xl border border-border text-sm @lg/diff:grid-cols-2',
          className
        )}
      >
        <DiffPane
          label={beforeLabel}
          content={before}
          kind={changed ? 'removed' : 'context'}
        />
        <DiffPane
          label={afterLabel}
          content={after}
          kind={changed ? 'added' : 'context'}
        />
      </div>
    </div>
  )
}

function DiffPane({
  label,
  content,
  kind,
}: {
  label: string
  content: string
  kind: 'context' | 'added' | 'removed'
}): ReactElement {
  const rowTint = {
    context: 'bg-background',
    added: 'bg-emerald-50/60 dark:bg-emerald-950/20',
    removed: 'bg-muted/60',
  }
  const numberColor = {
    context: 'text-muted-foreground',
    added: 'text-emerald-700 dark:text-emerald-300',
    removed: 'text-muted-foreground',
  }
  return (
    <section
      data-slot="diff-pane"
      aria-label={label}
      className="flex min-w-0 flex-col even:border-t even:border-border @lg/diff:even:border-t-0 @lg/diff:even:border-l"
    >
      <div className="border-b border-border bg-muted/50 px-3 py-2 text-xs font-medium text-muted-foreground">
        {label}
      </div>
      <div
        className={cn(
          'flex min-h-20 flex-1 items-start py-3 pr-3',
          rowTint[kind]
        )}
      >
        <span
          aria-hidden="true"
          className={cn('w-7 shrink-0 pl-3', numberColor[kind])}
        >
          {kind === 'added' ? '+' : kind === 'removed' ? '−' : ' '}
        </span>
        {kind !== 'context' ? (
          <span className="sr-only">
            {kind === 'added' ? '建议替换为：' : '替换前：'}
          </span>
        ) : null}
        <div className="min-w-0 flex-1 whitespace-pre-wrap break-words pl-2 leading-6 [overflow-wrap:anywhere]">
          {content || <span className="text-muted-foreground">暂无内容</span>}
        </div>
      </div>
    </section>
  )
}
