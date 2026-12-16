/**
 * MIT License
 *
 * Copyright (c) 2025 Bytedance Ltd. and/or affiliates.
 * Copyright (c) 2025-2026 DeerFlow Authors.
 *
 * Copyright (c) 2025 ShadcnStore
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

// Adapted from DeerFlow workspace/settings/settings-section.tsx at
// a68dc2a1a01d776e45cee10b600105beef44f059 (MIT). Existing anchors/actions retained.
import type { ReactNode } from 'react'
import { DeerflowSettingsSection } from '@/components/deerflow/settings-section'

export function SettingsSection({
  id,
  titleId,
  title,
  description,
  actions,
  children,
}: {
  id: string
  titleId: string
  title: string
  description?: ReactNode
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <section id={id} aria-labelledby={titleId} className="scroll-mt-20">
      <DeerflowSettingsSection
        title={
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h2 id={titleId}>{title}</h2>
            {actions}
          </div>
        }
        description={description}
      >
        <div className="space-y-4">{children}</div>
      </DeerflowSettingsSection>
    </section>
  )
}
