/**
 * MIT License
 *
 * Copyright (c) 2025 Bytedance Ltd. and/or its affiliates
 * Copyright (c) 2025-2026 DeerFlow Authors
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

// Source: ai-elements/task.tsx at DeerFlow a68dc2a1a01d776e45cee10b600105beef44f059.
// Base UI supplies equivalent disclosure semantics; source row/content styles retained.
import { Collapsible } from '@base-ui/react/collapsible'
import { ChevronDownIcon, SearchIcon } from 'lucide-react'
import type { ReactNode } from 'react'

export function Task({
  title,
  children,
  defaultOpen = false,
  icon,
}: {
  title: string
  children: ReactNode
  defaultOpen?: boolean
  /** Domain status may supply an existing icon; source task default is search. */
  icon?: ReactNode
}) {
  return (
    <Collapsible.Root defaultOpen={defaultOpen}>
      <Collapsible.Trigger className="group text-muted-foreground hover:text-foreground flex w-full cursor-pointer items-center gap-2 text-sm transition-colors">
        {icon ?? <SearchIcon className="size-4" aria-hidden="true" />}
        <p className="text-sm">{title}</p>
        <ChevronDownIcon
          className="size-4 transition-transform group-data-open:rotate-180"
          aria-hidden="true"
        />
      </Collapsible.Trigger>
      <Collapsible.Panel
        keepMounted
        className="text-popover-foreground outline-none"
      >
        <div className="border-muted mt-4 space-y-2 border-l-2 pl-4">
          {children}
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  )
}
