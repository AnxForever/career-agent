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

// Source: bytedance/deer-flow@a68dc2a1a01d776e45cee10b600105beef44f059, frontend/src/components/workspace/input-box.tsx; frontend/src/components/ai-elements/prompt-input.tsx.
// Controlled data callbacks replace product-specific network hooks; visual structure retained.
'use client'
import { FileText, Paperclip, X } from 'lucide-react'
import { type ReactElement, type ReactNode, useRef } from 'react'
import { cn } from '@/lib/utils'
import {
  PromptInput,
  PromptInputButton,
  PromptInputFooter,
  PromptInputHeader,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
} from './ai-elements/prompt-input'
import { Button } from './ui/button'
// Composition from workspace/input-box.tsx at the pinned source: actual prompt
// header, textarea, tools/footer and disclaimer. Unsupported voice/model/skills
// controls are omitted. The existing owner remains authoritative for all files.
export interface InputBoxProps {
  value: string
  onValueChange: (value: string) => void
  files: File[]
  onFilesSelected: (files: File[]) => void
  onRemoveFile: (index: number) => void
  onSubmit: () => void
  onStop?: () => void
  status?: 'ready' | 'busy'
  disabled?: boolean
  placeholder?: string
  accept?: string
  isWelcomeMode?: boolean
  tools?: ReactNode
  hint?: ReactNode
  className?: string
  welcome?: ReactNode
  suggestions?: ReactNode
  inputLabel?: string
  fileInputLabel?: string
  uploadLabel?: string
  submitLabel?: string
  maxLength?: number
  submitDisabled?: boolean
  fileKey?: (file: File, index: number) => string
}
export function InputBox({
  value,
  onValueChange,
  files,
  onFilesSelected,
  onRemoveFile,
  onSubmit,
  onStop,
  status = 'ready',
  disabled = false,
  placeholder,
  accept,
  isWelcomeMode = false,
  tools,
  hint,
  className,
  welcome,
  suggestions,
  inputLabel = '写下你做过的事情',
  fileInputLabel = '选择简历或经历材料',
  uploadLabel = '上传已有材料',
  submitLabel = '发送',
  maxLength = 4000,
  submitDisabled = false,
  fileKey,
}: InputBoxProps): ReactElement {
  const fileInput = useRef<HTMLInputElement>(null)
  const busy = status === 'busy'
  const canSend =
    !disabled &&
    !busy &&
    !submitDisabled &&
    Boolean(value.trim() || files.length)
  return (
    <div
      className={cn(
        'relative flex min-w-0 flex-col',
        isWelcomeMode ? 'gap-4' : 'gap-2',
        className
      )}
    >
      <PromptInput
        className="bg-background/85 relative z-10 rounded-2xl backdrop-blur-sm transition-all duration-300 ease-out *:data-[slot='input-group']:rounded-2xl"
        accept={accept}
        fileInputLabel={fileInputLabel}
        disabled={disabled || busy}
        fileInputRef={fileInput}
        onFilesSelected={onFilesSelected}
        aria-busy={busy}
        onSubmit={(event) => {
          event.preventDefault()
          if (canSend) onSubmit()
        }}
      >
        {welcome ? (
          <div className="absolute top-0 right-0 left-0 z-10">
            <div className="absolute right-0 bottom-0 left-0 flex items-center justify-center">
              {welcome}
            </div>
          </div>
        ) : null}
        {files.length ? (
          <PromptInputHeader className="flex-wrap px-3 pt-3 pb-0 empty:hidden">
            {files.map((file, index) => (
              <div
                key={
                  fileKey?.(file, index) ??
                  `${file.name}:${file.size}:${file.lastModified}:${index}`
                }
                className="group border-border hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50 relative flex h-8 max-w-60 cursor-pointer items-center gap-1.5 rounded-md border px-1.5 text-sm font-medium transition-all select-none"
              >
                <FileText
                  className="text-muted-foreground size-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span className="flex-1 truncate">{file.name}</span>
                <Button
                  aria-label={`移除 ${file.name}`}
                  className="size-5 cursor-pointer rounded p-0 [&>svg]:size-2.5"
                  disabled={disabled || busy}
                  type="button"
                  variant="ghost"
                  onClick={() => onRemoveFile(index)}
                >
                  <X />
                </Button>
              </div>
            ))}
          </PromptInputHeader>
        ) : null}
        <div className="min-h-16 w-full min-w-0 px-3 py-3">
          <PromptInputTextarea
            className="min-h-6! w-full min-w-0 p-0! leading-6!"
            aria-label={inputLabel}
            value={value}
            maxLength={maxLength}
            onChange={(event) => onValueChange(event.target.value)}
            disabled={disabled || busy}
            autoFocus={isWelcomeMode}
            placeholder={placeholder}
          />
        </div>
        <PromptInputFooter className="flex-wrap items-center">
          <PromptInputTools>
            <PromptInputButton
              aria-label={uploadLabel}
              title="上传已有材料 · PDF、Word、文本、图片 · 最多12份 · 单个12MB/合计30MB"
              size="icon-sm"
              disabled={disabled || busy}
              onClick={() => fileInput.current?.click()}
            >
              <Paperclip className="size-4" />
            </PromptInputButton>
            {tools}
            {hint ? <div className="sr-only">{hint}</div> : null}
          </PromptInputTools>
          <PromptInputTools>
            {busy ? (
              <PromptInputSubmit
                type="button"
                aria-label="停止当前采访"
                className="rounded-full"
                variant="outline"
                status="streaming"
                disabled={!onStop}
                onClick={onStop}
              />
            ) : (
              <PromptInputSubmit
                aria-label={submitLabel}
                className="rounded-full"
                variant="outline"
                status="ready"
                disabled={!canSend}
              />
            )}
          </PromptInputTools>
        </PromptInputFooter>
      </PromptInput>
      {suggestions ? (
        <div className="flex items-center justify-center pt-2">
          {suggestions}
        </div>
      ) : null}
      <p
        className={cn(
          'text-muted-foreground/67 z-10 px-4 text-center text-xs leading-4',
          !isWelcomeMode && 'absolute top-full right-0 left-0'
        )}
        title="启用 AI 时，发送会将提取内容或图片交给当前配置的 AI 服务。建议经你确认后才写入简历。"
      >
        内容由 AI 生成，重要信息请务必核查
      </p>
    </div>
  )
}
