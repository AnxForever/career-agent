/**
 * MIT License
 *
 * Copyright (c) 2025 Bytedance Ltd. and/or affiliates.
 * Copyright (c) 2025-2026 DeerFlow Authors.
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

// Source: bytedance/deer-flow@a68dc2a1a01d776e45cee10b600105beef44f059,
// frontend/src/components/workspace/settings/settings-section.tsx.
// The body is a div instead of main so this section can sit inside a page main.
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function DeerflowSettingsSection({
  className,
  title,
  description,
  children,
}: {
  className?: string
  title: ReactNode
  description?: ReactNode
  children: ReactNode
}) {
  return (
    <section className={cn(className)}>
      <header className="space-y-2">
        <div className="text-lg font-semibold">{title}</div>
        {description && (
          <div className="text-muted-foreground text-sm">{description}</div>
        )}
      </header>
      <div className="mt-4">{children}</div>
    </section>
  )
}
