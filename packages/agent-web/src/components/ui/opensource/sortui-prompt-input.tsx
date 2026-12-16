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

import {
  ArrowUpIcon,
  FileTextIcon,
  PaperclipIcon,
  SquareIcon,
  XIcon,
} from 'lucide-react'
import {
  type ComponentType,
  type ReactElement,
  type ReactNode,
  type Ref,
  useRef,
} from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
} from './sortui-attachment'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from './sortui-input-group'

export interface PromptInputProps {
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
  inputLabel?: string
  fileInputLabel?: string
  uploadLabel?: string
  submitLabel?: string
  stopLabel?: string
  hint?: ReactNode
  maxLength?: number
  autoFocus?: boolean
  className?: string
  textareaRef?: Ref<HTMLTextAreaElement>
}

/**
 * SortUI's Prompt Input block, adapted to the application's existing state owner.
 * Picking/removing files and submitting only emit intents. Validation, persistence
 * and successful-send cleanup belong to the conversation controller.
 */
export function PromptInput({
  value,
  onValueChange,
  files,
  onFilesSelected,
  onRemoveFile,
  onSubmit,
  onStop,
  status = 'ready',
  disabled = false,
  placeholder = '说说你的经历，或者把已有材料放进来…',
  accept,
  inputLabel = '写下你做过的事情',
  fileInputLabel = '选择简历或经历材料',
  uploadLabel = '上传已有材料',
  submitLabel = '发送',
  stopLabel = '停止当前采访',
  hint,
  maxLength = 4000,
  autoFocus,
  className,
  textareaRef,
}: PromptInputProps): ReactElement {
  const fileInput = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  const busy = status === 'busy'
  const canSend =
    !disabled && !busy && (value.trim().length > 0 || files.length > 0)
  function submit(): void {
    if (canSend && !composing.current) onSubmit()
  }

  return (
    <form
      className={cn('w-full', className)}
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
      onDragOver={(event) => {
        if (!disabled && !busy && event.dataTransfer.types.includes('Files')) {
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
        }
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length === 0) return
        event.preventDefault()
        if (!disabled && !busy)
          onFilesSelected(Array.from(event.dataTransfer.files))
      }}
    >
      <InputGroup className="rounded-3xl bg-background p-1 shadow-[0_4px_24px_-12px_color-mix(in_srgb,var(--foreground)_25%,transparent)] [--ig-body:--spacing(4)]">
        {files.length > 0 && (
          <InputGroupAddon align="block-start" className="flex-wrap gap-2 pt-3">
            {files.map((file, index) => (
              <Attachment
                key={`${file.name}:${file.size}:${file.lastModified}`}
                type="file"
                state="idle"
                className="max-w-full sm:w-60"
              >
                <AttachmentMedia variant="icon">
                  <FileTextIcon />
                </AttachmentMedia>
                <AttachmentContent>
                  <AttachmentTitle>{file.name}</AttachmentTitle>
                  <AttachmentDescription>
                    {formatSize(file.size)}
                  </AttachmentDescription>
                </AttachmentContent>
                <AttachmentActions>
                  <AttachmentAction
                    type="button"
                    aria-label={`移除 ${file.name}`}
                    onClick={() => onRemoveFile(index)}
                    disabled={disabled || busy}
                  >
                    <XIcon />
                  </AttachmentAction>
                </AttachmentActions>
              </Attachment>
            ))}
          </InputGroupAddon>
        )}
        <InputGroupTextarea
          ref={textareaRef}
          aria-label={inputLabel}
          placeholder={placeholder}
          autoFocus={autoFocus}
          value={value}
          maxLength={maxLength}
          disabled={disabled || busy}
          onChange={(event) => onValueChange(event.target.value)}
          onCompositionStart={() => {
            composing.current = true
          }}
          onCompositionEnd={() => {
            composing.current = false
          }}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !composing.current &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              event.keyCode !== 229
            ) {
              event.preventDefault()
              submit()
            }
          }}
          className="max-h-52 min-h-28 pt-4 text-[15px] leading-7"
        />
        <InputGroupAddon align="block-end" className="gap-2 pb-3">
          <InputGroupButton
            size="sm"
            variant="ghost"
            className="h-9 gap-2 rounded-xl px-2 text-muted-foreground"
            aria-label={uploadLabel}
            onClick={() => fileInput.current?.click()}
            disabled={disabled || busy}
          >
            <PaperclipIcon />
            <span>{uploadLabel}</span>
          </InputGroupButton>
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden text-[11px] font-normal text-muted-foreground sm:block">
              Enter 发送 · Shift + Enter 换行
            </span>
            {busy ? (
              <InputGroupButton
                size="icon-sm"
                variant="default"
                className="size-9 rounded-full"
                aria-label={stopLabel}
                onClick={onStop}
                disabled={!onStop}
              >
                <SquareIcon className="size-3 fill-current" />
              </InputGroupButton>
            ) : (
              <InputGroupButton
                type="submit"
                size="icon-sm"
                variant="default"
                className="size-9 rounded-full"
                aria-label={submitLabel}
                disabled={!canSend}
              >
                <ArrowUpIcon />
              </InputGroupButton>
            )}
          </div>
        </InputGroupAddon>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          accept={accept}
          aria-label={fileInputLabel}
          disabled={disabled || busy}
          onChange={(event) => {
            const picked = Array.from(event.target.files ?? [])
            if (picked.length > 0) onFilesSelected(picked)
            event.target.value = ''
          }}
        />
      </InputGroup>
      {hint ? (
        <div className="mt-2 px-2 text-xs leading-5 text-muted-foreground">
          {hint}
        </div>
      ) : null}
    </form>
  )
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export interface ChatSuggestion {
  label: string
  prompt: string
  icon?: ComponentType<{ className?: string }>
}

export function ChatWelcome({
  greeting = '从你的经历开始，做一份属于你的简历',
  description,
  suggestions = [],
  onSuggestion,
  children,
  className,
}: {
  greeting?: ReactNode
  description?: ReactNode
  suggestions?: ChatSuggestion[]
  onSuggestion?: (prompt: string) => void
  children?: ReactNode
  className?: string
}): ReactElement {
  return (
    <div
      className={cn(
        'mx-auto flex w-full max-w-3xl flex-col items-center gap-7 px-2',
        className
      )}
    >
      <div className="space-y-3 text-center">
        <h2 className="text-balance text-2xl font-semibold tracking-tight sm:text-3xl">
          {greeting}
        </h2>
        {description ? (
          <div className="mx-auto max-w-xl text-sm leading-7 text-muted-foreground">
            {description}
          </div>
        ) : null}
      </div>
      {children}
      {suggestions.length > 0 ? (
        <div className="flex flex-wrap justify-center gap-2">
          {suggestions.map(({ label, prompt, icon: Icon }) => (
            <Button
              key={label}
              variant="outline"
              size="sm"
              className="h-9 gap-2 rounded-full px-3.5"
              onClick={() => onSuggestion?.(prompt)}
            >
              {Icon ? <Icon className="size-3.5" /> : null}
              {label}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
