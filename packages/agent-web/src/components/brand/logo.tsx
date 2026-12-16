/**
 * MIT License
 *
 * Copyright (c) 2025 Bytedance Ltd. and/or its affiliates
 * Copyright (c) 2025-2026 DeerFlow Authors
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

import { FileCheck2 } from 'lucide-react'
import { cx } from '@/lib/cx'

/**
 * A reviewed document, using the same Lucide vocabulary as the workspace.
 */
export function LogoMark({
  size = 40,
  className,
}: {
  size?: number
  className?: string
}) {
  return (
    <span
      className={cx(
        'bg-primary text-primary-foreground inline-flex shrink-0 items-center justify-center rounded-lg',
        className
      )}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <FileCheck2 size={size * 0.58} strokeWidth={1.8} />
    </span>
  )
}

/**
 * DeerFlow's source sidebar uses a small serif wordmark rather than a mark box.
 * Source: workspace/workspace-header.tsx at a68dc2a1a01d776e45cee10b600105beef44f059.
 */
export function Logo({ className }: { className?: string }) {
  return (
    <span className={cx('text-primary font-serif', className)}>
      Career Agent
    </span>
  )
}
