/**
 * MIT License
 *
 * Copyright (c) 2025 ShadcnStore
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

// Page composition adapted from ShadcnStore app/(dashboard)/mail/components/nav.tsx.
// Pinned commit: 866423741fa4b62d5e9427603cb2174aedf00f80 (MIT).
// Existing Career Agent controllers and visible actions remain authoritative.

'use client'

import { Check, LoaderCircle } from 'lucide-react'
import { cx } from '@/lib/cx'
import type { StageProgress } from '@/lib/run/state'

export const STAGE_LABELS: Record<string, string> = {
  ingesting_inputs: '读取输入',
  normalizing_candidate: '归一化档案',
  analyzing_jd: '分析 JD',
  matching_evidence: '证据匹配',
  drafting: '生成草稿',
  validating: '校验',
  rendering: '渲染产物',
}

function formatDuration(durationMs: number | undefined): string {
  if (durationMs === undefined) {
    return ''
  }
  if (durationMs < 1000) {
    return `${Math.round(durationMs)}ms`
  }
  return `${(durationMs / 1000).toFixed(1)}s`
}

export interface StageTimelineProps {
  stages: StageProgress[]
  needsInput: boolean
}

export function StageTimeline({ stages, needsInput }: StageTimelineProps) {
  return (
    <ol data-ui-source="shadcnstore/mail/nav" className="grid gap-1 px-2 py-2">
      {stages.map((stage, index) => {
        const isRunning = stage.state === 'running'
        const isDone = stage.state === 'done'
        return (
          <li
            key={stage.stage}
            className={cx(
              'rounded-md px-3 py-2 transition-colors',
              isRunning
                ? 'bg-secondary text-secondary-foreground'
                : 'text-muted-foreground'
            )}
          >
            <div
              className={cx(
                'flex items-center gap-2 text-sm',
                isRunning
                  ? 'text-foreground font-medium'
                  : isDone
                    ? 'text-foreground-muted'
                    : 'text-foreground-subtle'
              )}
              aria-current={isRunning ? 'step' : undefined}
            >
              <span
                className={cx(
                  'flex size-4 shrink-0 items-center justify-center font-mono text-[9px]',
                  isDone
                    ? 'text-success-emphasis'
                    : isRunning
                      ? 'text-foreground'
                      : 'text-foreground-subtle'
                )}
              >
                {isDone ? (
                  <Check size={12} strokeWidth={2.4} />
                ) : isRunning ? (
                  <LoaderCircle
                    size={12}
                    className="animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  String(index + 1).padStart(2, '0')
                )}
              </span>
              <span className="min-w-0 flex-1">
                {STAGE_LABELS[stage.stage] ?? stage.stage}
              </span>
              {isDone && stage.durationMs !== undefined ? (
                <span className="text-foreground-subtle font-mono text-[10px] tabular-nums">
                  {formatDuration(stage.durationMs)}
                </span>
              ) : null}
            </div>
          </li>
        )
      })}
      {needsInput ? (
        <li className="rounded-md bg-muted px-3 py-2">
          <div className="text-foreground flex items-center gap-2 text-sm font-medium">
            <span className="bg-warning-emphasis size-1.5" />
            等待你的回答
          </div>
        </li>
      ) : null}
    </ol>
  )
}
