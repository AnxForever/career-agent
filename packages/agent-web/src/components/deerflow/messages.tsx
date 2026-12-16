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

// Source: bytedance/deer-flow@a68dc2a1a01d776e45cee10b600105beef44f059, frontend/src/components/ai-elements/message.tsx; workspace/welcome.tsx; workspace/messages/human-input-card.tsx.
// Controlled data callbacks replace product-specific network hooks; visual structure retained.
'use client'
import { MessageCircleQuestion, ShieldCheck } from 'lucide-react'
import {
  type ComponentProps,
  type HTMLAttributes,
  memo,
  type ReactNode,
} from 'react'
import { cn } from '@/lib/utils'
import { ClipboardSafeStreamdown } from './ai-elements/streamdown'
export type MessageProps = HTMLAttributes<HTMLElement> & {
  from: 'user' | 'assistant'
}

export const Message = ({ className, from, ...props }: MessageProps) => (
  <article
    className={cn(
      'group flex w-full flex-col gap-2',
      from === 'user' ? 'is-user ml-auto justify-end' : 'is-assistant',
      className
    )}
    {...props}
  />
)

export type MessageContentProps = HTMLAttributes<HTMLDivElement>

export const MessageContent = ({
  children,
  className,
  ...props
}: MessageContentProps) => (
  <div
    className={cn(
      'is-user:dark flex w-fit max-w-full min-w-0 flex-col gap-2 overflow-visible',
      'group-[.is-user]:overflow-hidden',
      'group-[.is-user]:bg-secondary group-[.is-user]:text-foreground group-[.is-user]:ml-auto group-[.is-user]:rounded-lg group-[.is-user]:px-4 group-[.is-user]:py-3',
      'group-[.is-assistant]:text-foreground',
      className
    )}
    {...props}
  >
    {children}
  </div>
)

export type MessageResponseProps = ComponentProps<
  typeof ClipboardSafeStreamdown
>

export const MessageResponse = memo(
  ({ className, ...props }: MessageResponseProps) => (
    <ClipboardSafeStreamdown
      className={cn(
        'size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0',
        className
      )}
      {...props}
    />
  ),
  (prevProps, nextProps) => prevProps.children === nextProps.children
)

MessageResponse.displayName = 'MessageResponse'

export function Welcome({ children }: { children?: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-full flex-col items-center justify-center gap-2 px-4 py-4 text-center sm:px-8">
      <h2 className="max-w-full text-2xl font-bold">
        <span className="flex max-w-full flex-wrap items-center justify-center gap-2">
          <span aria-hidden="true">👋</span>
          <span>你好，欢迎回来！</span>
        </span>
      </h2>
      <div className="text-muted-foreground max-w-full text-sm">
        <p className="max-w-full text-wrap break-words whitespace-pre-line">
          欢迎使用 Career Agent。上传已有简历、项目说明或截图，
          <br className="hidden sm:block" />
          我会整理材料、发现还可以补充的信息，并生成适合你的简历。
        </p>
      </div>
      {children}
    </div>
  )
}
export function HumanInputSurface({
  title,
  description,
  children,
  actions,
  approval = false,
  ...props
}: Omit<HTMLAttributes<HTMLElement>, 'title'> & {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  approval?: boolean
}) {
  const Icon = approval ? ShieldCheck : MessageCircleQuestion
  return (
    <section
      className="border-border bg-card/70 text-card-foreground rounded-lg border p-4 shadow-xs"
      {...props}
    >
      <div className="flex items-start gap-3">
        <div className="bg-primary/10 text-primary mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md">
          <Icon className="size-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <div className="text-sm leading-5 font-medium">{title}</div>
              {description ? (
                <div className="text-muted-foreground text-sm leading-6">
                  {description}
                </div>
              ) : null}
            </div>
          </div>
          {children}
          {actions ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {actions}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}

// Actual before/after presentation used by workspace/messages/human-input-card.tsx.
// Prose retains whitespace and the current resume's factual review labels.
export function ApprovalDiff({
  before,
  after,
}: {
  before: string
  after: string
}) {
  return (
    <div className="grid gap-2">
      <section aria-label="原有内容">
        <p className="mb-1 text-xs text-muted-foreground">原有内容</p>
        <pre className="bg-destructive/10 max-h-64 overflow-auto rounded p-2 text-sm whitespace-pre-wrap break-words">
          {before || '暂无内容'}
        </pre>
      </section>
      <section aria-label="建议内容">
        <p className="mb-1 text-xs text-muted-foreground">建议内容</p>
        <pre className="bg-primary/10 max-h-64 overflow-auto rounded p-2 text-sm whitespace-pre-wrap break-words">
          {after || '暂无内容'}
        </pre>
      </section>
    </div>
  )
}
