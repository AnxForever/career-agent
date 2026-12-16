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

// Source: bytedance/deer-flow@a68dc2a1a01d776e45cee10b600105beef44f059, frontend/src/components/ai-elements/prompt-input.tsx.
// Controlled data callbacks replace product-specific network hooks; visual structure retained.
'use client'
import { ArrowUpIcon, SquareIcon } from 'lucide-react'
import {
  type ComponentProps,
  createContext,
  type FormEventHandler,
  type ReactNode,
  type RefObject,
  useContext,
  useRef,
  useState,
} from 'react'
import { cn } from '@/lib/utils'
import { isCompositionConfirmEnter, isIMEComposing } from './ime'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from './input-group'

// Selected actual compound components from ai-elements/prompt-input.tsx.
// Career Agent already owns File objects, validation and success/failure clearing.
// Its callbacks replace only the source provider/upload state, never the markup.
const Uploads = createContext<((files: File[]) => void) | null>(null)
export function PromptInput({
  className,
  children,
  onFilesSelected,
  fileInputRef,
  accept,
  fileInputLabel = '选择简历或经历材料',
  disabled,
  onSubmit,
  ...props
}: Omit<ComponentProps<'form'>, 'onSubmit'> & {
  children: ReactNode
  onFilesSelected: (files: File[]) => void
  fileInputRef: RefObject<HTMLInputElement | null>
  accept?: string
  fileInputLabel?: string
  disabled?: boolean
  onSubmit: FormEventHandler<HTMLFormElement>
}) {
  return (
    <Uploads.Provider value={disabled ? null : onFilesSelected}>
      <input
        accept={accept}
        aria-label={fileInputLabel}
        className="hidden"
        multiple
        disabled={disabled}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          if (files.length) onFilesSelected(files)
          event.target.value = ''
        }}
        ref={fileInputRef}
        title="上传材料"
        type="file"
      />
      <form
        className={cn('w-full', className)}
        onSubmit={onSubmit}
        onDragOver={(event) => {
          if (!disabled && event.dataTransfer.types.includes('Files')) {
            event.preventDefault()
            event.dataTransfer.dropEffect = 'copy'
          }
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.files.length) return
          event.preventDefault()
          if (!disabled) onFilesSelected(Array.from(event.dataTransfer.files))
        }}
        {...props}
      >
        <InputGroup>{children}</InputGroup>
      </form>
    </Uploads.Provider>
  )
}
export function PromptInputTextarea({
  onChange,
  onKeyDown,
  className,
  placeholder = '今天我能为你做些什么？',
  ...props
}: ComponentProps<typeof InputGroupTextarea>) {
  const addFiles = useContext(Uploads)
  const [isComposing, setIsComposing] = useState(false)
  const compositionEndedAtRef = useRef(0)
  return (
    <InputGroupTextarea
      className={cn('field-sizing-content max-h-48 min-h-16', className)}
      name="message"
      onCompositionEnd={() => {
        compositionEndedAtRef.current = Date.now()
        setIsComposing(false)
      }}
      onCompositionStart={() => setIsComposing(true)}
      onKeyDown={(event) => {
        if (isCompositionConfirmEnter(event, compositionEndedAtRef.current)) {
          event.preventDefault()
          return
        }
        onKeyDown?.(event)
        if (event.defaultPrevented) return
        if (event.key === 'Enter') {
          if (isIMEComposing(event, isComposing) || event.shiftKey) return
          event.preventDefault()
          const form = event.currentTarget.form
          const button = form?.querySelector(
            'button[type="submit"]'
          ) as HTMLButtonElement | null
          if (button?.disabled) return
          form?.requestSubmit()
        }
      }}
      onPaste={(event) => {
        const files = Array.from(event.clipboardData?.items ?? []).flatMap(
          (item) => {
            const file = item.kind === 'file' ? item.getAsFile() : null
            return file ? [file] : []
          }
        )
        if (files.length && addFiles) {
          event.preventDefault()
          addFiles(files)
        }
      }}
      placeholder={placeholder}
      onChange={onChange}
      {...props}
    />
  )
}
export function PromptInputHeader({
  className,
  ...props
}: Omit<ComponentProps<typeof InputGroupAddon>, 'align'>) {
  return (
    <InputGroupAddon
      align="block-end"
      className={cn('order-first flex-wrap gap-1', className)}
      {...props}
    />
  )
}
export function PromptInputFooter({
  className,
  ...props
}: Omit<ComponentProps<typeof InputGroupAddon>, 'align'>) {
  return (
    <InputGroupAddon
      align="block-end"
      className={cn('justify-between gap-1', className)}
      {...props}
    />
  )
}
export function PromptInputTools({
  className,
  ...props
}: ComponentProps<'div'>) {
  return <div className={cn('flex items-center gap-1', className)} {...props} />
}
export function PromptInputButton({
  className,
  variant = 'ghost',
  ...props
}: ComponentProps<typeof InputGroupButton>) {
  return (
    <InputGroupButton
      className={cn(className)}
      size="sm"
      type="button"
      variant={variant}
      {...props}
    />
  )
}
export function PromptInputSubmit({
  className,
  variant = 'default',
  size = 'icon-sm',
  status,
  children,
  ...props
}: ComponentProps<typeof InputGroupButton> & {
  status?: 'ready' | 'streaming'
}) {
  return (
    <InputGroupButton
      aria-label="Submit"
      className={cn(className)}
      size={size}
      type="submit"
      variant={variant}
      {...props}
    >
      {children ??
        (status === 'streaming' ? (
          <SquareIcon className="size-4" />
        ) : (
          <ArrowUpIcon className="size-4" />
        ))}
    </InputGroupButton>
  )
}
