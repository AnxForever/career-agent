/**
 * MIT License
 *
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
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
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
// workspace/chats/chat-page.tsx header and workspace-sidebar-trigger.tsx.
// Product title/actions are passed as children; no source backend hooks imported.
import { PanelLeftCloseIcon, PanelLeftOpenIcon } from 'lucide-react'
import type { ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import { useSidebar } from '@/components/ui/sidebar'
import { cn } from '@/lib/utils'

export function WorkspaceHeader({
  className,
  children,
  welcome = false,
  floating = false,
  ...props
}: ComponentProps<'header'> & { welcome?: boolean; floating?: boolean }) {
  return (
    <header
      className={cn(
        'top-0 right-0 left-0 flex h-12 shrink-0 items-center gap-2 px-2 sm:px-4',
        floating ? 'absolute' : 'relative',
        welcome
          ? 'bg-background/0 z-40 backdrop-blur-none'
          : 'bg-background/80 z-30 shadow-xs backdrop-blur',
        className
      )}
      {...props}
    >
      {children}
    </header>
  )
}

export function WorkspaceSidebarTrigger({
  className,
  onClick,
  ...props
}: ComponentProps<typeof Button>) {
  const { isMobile, open, openMobile, toggleSidebar } = useSidebar()
  const expanded = isMobile ? openMobile : open
  return (
    <Button
      type="button"
      data-sidebar="trigger"
      data-slot="sidebar-trigger"
      variant="ghost"
      size="icon"
      className={cn('size-7 opacity-50 hover:opacity-100', className)}
      {...props}
      aria-label={isMobile ? '打开导航' : '切换导航'}
      aria-expanded={expanded}
      aria-haspopup={isMobile ? 'dialog' : undefined}
      onClick={(event) => {
        onClick?.(event)
        if (event.defaultPrevented) return
        if (isMobile && !openMobile) event.currentTarget.focus()
        toggleSidebar()
      }}
    >
      {expanded ? <PanelLeftCloseIcon /> : <PanelLeftOpenIcon />}
    </Button>
  )
}
