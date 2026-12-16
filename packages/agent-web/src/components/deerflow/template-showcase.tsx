/**
 * MIT License
 *
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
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

// Source: DeerFlow a68dc2a1a01d776e45cee10b600105beef44f059,
// landing/sections/case-study-section.tsx and components/ui/card.tsx.
// The source card, thumbnail frame, hover and responsive grid are retained.
// Portrait previews use contain; captions move below the paper so they never
// obscure it. Existing template data/callbacks replace demo-thread navigation.
import { ArrowUpRight, Check, ChevronRight } from 'lucide-react'
import Image from 'next/image'
import type { ComponentProps, ReactElement } from 'react'
import type { StudentResumeTemplate } from '@/lib/api/types'
import {
  RESUME_TEMPLATE_LABELS,
  resumeTemplateOriginLabel,
  resumeTemplateSamplePath,
  STUDENT_RESUME_TEMPLATES,
  type StudentTemplateOption,
} from '@/lib/student-templates'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'

const FEATURED_TEMPLATE_IDS: readonly StudentResumeTemplate[] = [
  'rr-pikachu',
  'rr-leafish',
  'rr-bronzor',
]

const FEATURED_TEMPLATES = FEATURED_TEMPLATE_IDS.map((id) =>
  STUDENT_RESUME_TEMPLATES.find((template) => template.id === id)
).filter((template): template is StudentTemplateOption => Boolean(template))

export interface TemplateShowcaseProps {
  selectedTemplate: StudentResumeTemplate
  disabled?: boolean
  onSelectTemplate: (template: StudentResumeTemplate) => void
  onOpenTemplates: () => void
}

function CaseStudyCard({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="card"
      className={cn(
        'bg-card text-card-foreground flex flex-col gap-6 rounded-xl border py-6 shadow-sm',
        className
      )}
      {...props}
    />
  )
}

export function TemplateShowcase({
  selectedTemplate,
  disabled = false,
  onSelectTemplate,
  onOpenTemplates,
}: TemplateShowcaseProps): ReactElement {
  const selected = STUDENT_RESUME_TEMPLATES.find(
    (template) => template.id === selectedTemplate
  )

  return (
    <section aria-label="简历模板" className="@container w-full space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base font-semibold">简历模板</h2>
          <p className="text-muted-foreground text-xs">
            原版布局与经典预设，先看样张再选择
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onOpenTemplates}
          disabled={disabled}
        >
          查看全部模板
          <ChevronRight aria-hidden="true" className="size-4" />
        </Button>
      </header>
      <div className="grid grid-cols-1 gap-4 @md:grid-cols-2 @2xl:grid-cols-3">
        {FEATURED_TEMPLATES.map((template) => {
          const current = selectedTemplate === template.id
          return (
            <article
              key={template.id}
              aria-label={`${template.label}模板`}
              className="min-w-0"
            >
              <CaseStudyCard
                className={cn(
                  'group/card relative h-full gap-0 overflow-hidden py-0',
                  current && 'border-primary'
                )}
              >
                <a
                  href={resumeTemplateSamplePath(template.id, 'pdf')}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`查看${template.label}完整合成样张（新标签页）`}
                  className="focus-visible:ring-ring relative block h-64 overflow-hidden border-b bg-white outline-none focus-visible:ring-2 focus-visible:ring-inset"
                >
                  <Image
                    src={resumeTemplateSamplePath(template.id)}
                    alt={`${template.label}简历合成示例`}
                    width={640}
                    height={906}
                    loading="lazy"
                    decoding="async"
                    sizes="(min-width: 1024px) 272px, (min-width: 768px) 50vw, 100vw"
                    className="absolute inset-0 z-0 h-full w-full object-contain p-3 transition-all duration-300 group-hover/card:scale-110 motion-reduce:transform-none motion-reduce:transition-none"
                  />
                </a>
                <div className="flex flex-1 flex-col gap-3 p-4">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold">{template.label}</h3>
                    <p className="text-muted-foreground text-xs">
                      {resumeTemplateOriginLabel(template)}
                    </p>
                    <p className="text-muted-foreground text-xs leading-5">
                      {template.structure}
                    </p>
                    <p className="text-muted-foreground flex items-center gap-1 text-[10px] leading-5">
                      合成示例 · 点击图片查看完整样张
                      <ArrowUpRight aria-hidden="true" className="size-3" />
                    </p>
                  </div>
                  {template.source ? (
                    <a
                      href={template.source.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`查看 ${RESUME_TEMPLATE_LABELS[template.templateFamily]} 模板源码`}
                      title={`${template.source.name} · ${RESUME_TEMPLATE_LABELS[template.templateFamily]} · ${template.source.license}`}
                      className="w-fit text-xs text-muted-foreground underline underline-offset-4"
                    >
                      模板来源 · {template.source.name}
                    </a>
                  ) : null}
                  <Button
                    type="button"
                    variant={current ? 'secondary' : 'outline'}
                    size="sm"
                    aria-pressed={current}
                    disabled={disabled}
                    onClick={() => onSelectTemplate(template.id)}
                    className="mt-auto w-full"
                  >
                    {current ? (
                      <Check aria-hidden="true" className="size-4" />
                    ) : null}
                    使用{template.label}模板
                  </Button>
                </div>
              </CaseStudyCard>
            </article>
          )
        })}
      </div>
      <p className="text-muted-foreground text-xs" aria-live="polite">
        当前：{selected?.label ?? '未选择'}
        。样张使用合成经历，选择版式后可继续上传你的材料。
      </p>
    </section>
  )
}
