/**
 * MIT License
 *
 * Copyright (c) 2025 ShadcnStore
 *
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

// Page composition adapted from ShadcnStore app/(dashboard)/settings/user/page.tsx.
// Pinned commit: 866423741fa4b62d5e9427603cb2174aedf00f80 (MIT).
// Existing Career Agent controllers and visible actions remain authoritative.

'use client'
import { Bot, Plus, Trash2 } from 'lucide-react'
import { useId } from 'react'
import { stringify } from 'yaml'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  type RewriteTargetPath,
  reviewDocument,
  SECTION_LABELS,
} from '@/lib/review-document'

const FIELDS: Record<string, string> = {
  name: '名称',
  headline: '求职方向',
  email: '邮箱',
  phone: '电话',
  url: '链接',
  summary: '说明',
  description: '简介',
  startDate: '开始时间',
  endDate: '结束时间',
  position: '职位',
  institution: '学校',
  degree: '学位',
  area: '专业',
  location: '地点',
  level: '等级',
  keywords: '关键词（逗号分隔）',
}
const SECTION_FIELDS: Record<string, string[]> = {
  work: ['name', 'position', 'startDate', 'endDate', 'summary', 'keywords'],
  projects: [
    'name',
    'startDate',
    'endDate',
    'url',
    'description',
    'summary',
    'keywords',
  ],
  education: [
    'institution',
    'degree',
    'area',
    'startDate',
    'endDate',
    'summary',
  ],
  skills: ['name', 'level', 'keywords'],
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function setField(
  source: Record<string, unknown>,
  field: string,
  value: string
): Record<string, unknown> {
  const next = { ...source }
  if (value.trim() === '') delete next[field]
  else next[field] = value
  return next
}
function rewritePathFor(
  section: string,
  index: number,
  field: string
): RewriteTargetPath | null {
  if (section === 'work' && field === 'summary')
    return `/content/work/${index}/summary`
  if (section === 'projects' && field === 'summary')
    return `/content/projects/${index}/summary`
  if (section === 'projects' && field === 'description')
    return `/content/projects/${index}/description`
  return null
}
function EditableField({
  label,
  value,
  multiline,
  rewrite,
  onSelectRewrite,
  onChange,
}: {
  label: string
  value: string
  multiline?: boolean
  rewrite?: { path: RewriteTargetPath; label: string }
  onSelectRewrite?: (target: {
    path: RewriteTargetPath
    label: string
    originalText: string
  }) => void
  onChange: (value: string) => void
}) {
  const id = useId()
  const props = {
    id,
    value,
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
    ) => onChange(event.target.value),
  }
  return (
    <Field className="min-w-0">
      <div className="flex items-center justify-between gap-2">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {rewrite && onSelectRewrite ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`用 AI 改写${rewrite.label}`}
            className="h-7 gap-1.5 px-2 text-xs text-secondary-emphasis"
            onClick={() => onSelectRewrite({ ...rewrite, originalText: value })}
          >
            <Bot size={13} />
            AI 改写
          </Button>
        ) : null}
      </div>
      {multiline ? (
        <Textarea
          {...props}
          rows={3}
          className="resize-y text-sm leading-relaxed"
        />
      ) : (
        <Input {...props} className="w-full text-sm" />
      )}
    </Field>
  )
}
export function VisualResumeEditor({
  yaml,
  onChange,
  onSelectRewrite,
}: {
  yaml: string
  onChange: (yaml: string) => void
  onSelectRewrite?: (target: {
    path: RewriteTargetPath
    label: string
    originalText: string
  }) => void
}) {
  const parsed = reviewDocument(yaml)
  if (!parsed || !isRecord(parsed.document.content))
    return (
      <p className="rounded-lg bg-warning-subtle p-3 text-xs">
        当前 YAML 无法解析。可展开下方源码修正，已有文字仍保留。
      </p>
    )
  const document = parsed.document
  const content = parsed.document.content
  const basics = isRecord(content.basics) ? content.basics : {}
  const write = (next: Record<string, unknown>) =>
    onChange(stringify({ ...document, content: next }))
  const update = (
    section: string,
    index: number,
    field: string,
    value: string
  ) => {
    const rows = Array.isArray(content[section]) ? [...content[section]] : []
    const current = isRecord(rows[index]) ? rows[index] : {}
    rows[index] = {
      ...current,
      [field]:
        field === 'keywords'
          ? value
              .split(/[,，]/)
              .map((v) => v.trim())
              .filter(Boolean)
          : value,
    }
    if (field !== 'keywords') rows[index] = setField(current, field, value)
    write({ ...content, [section]: rows })
  }
  return (
    <section
      data-ui-source="shadcnstore/settings/user"
      className="space-y-6"
      aria-label="可视化简历编辑"
    >
      <details open className="rounded-lg border">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">
          个人信息与简介
        </summary>
        <div className="grid gap-6 border-t p-4 sm:grid-cols-2">
          {['name', 'headline', 'email', 'phone', 'url', 'summary'].map(
            (field) => (
              <div
                key={field}
                className={field === 'summary' ? 'sm:col-span-2' : ''}
              >
                <EditableField
                  label={
                    field === 'name'
                      ? '姓名'
                      : field === 'summary'
                        ? '个人简介'
                        : FIELDS[field]
                  }
                  value={typeof basics[field] === 'string' ? basics[field] : ''}
                  rewrite={
                    field === 'summary'
                      ? {
                          path: '/content/basics/summary',
                          label: '个人简介',
                        }
                      : undefined
                  }
                  onSelectRewrite={onSelectRewrite}
                  multiline={field === 'summary'}
                  onChange={(value) =>
                    write({
                      ...content,
                      basics: setField(basics, field, value),
                    })
                  }
                />
              </div>
            )
          )}
        </div>
      </details>
      {[
        'work',
        'projects',
        'education',
        'skills',
        ...parsed.sections.filter(
          (section) =>
            !['basics', 'work', 'projects', 'education', 'skills'].includes(
              section
            )
        ),
      ].map((section) => {
        const rows = Array.isArray(content[section]) ? content[section] : []
        if (!SECTION_FIELDS[section] && rows.length === 0) return null
        return (
          <details key={section} className="rounded-lg border">
            <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">
              {SECTION_LABELS[section] ?? section}
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {rows.length} 项
              </span>
            </summary>
            <div className="space-y-6 border-t p-4">
              {rows.map((row, index) => {
                if (!isRecord(row)) return null
                const fields = [
                  ...new Set([
                    ...(SECTION_FIELDS[section] ?? []),
                    ...Object.keys(row).filter(
                      (key) =>
                        typeof row[key] === 'string' || key === 'keywords'
                    ),
                  ]),
                ]
                return (
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: Entries have no stable ID; every field is controlled by the YAML document.
                    key={index}
                    className="space-y-4 border-b pb-6 last:border-0 last:pb-0"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium">
                        {SECTION_LABELS[section]} {index + 1}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={
                          '删除' +
                          SECTION_LABELS[section] +
                          '第' +
                          (index + 1) +
                          '项'
                        }
                        onClick={() =>
                          write({
                            ...content,
                            [section]: rows.filter((_, i) => i !== index),
                          })
                        }
                      >
                        <Trash2 size={13} />
                      </Button>
                    </div>
                    <div className="grid gap-6 sm:grid-cols-2">
                      {fields.map((field) => {
                        const path = rewritePathFor(section, index, field)
                        return (
                          <div
                            key={field}
                            className={
                              field === 'summary' ? 'sm:col-span-2' : ''
                            }
                          >
                            <EditableField
                              label={
                                (SECTION_LABELS[section] ?? section) +
                                (index + 1) +
                                ' · ' +
                                (FIELDS[field] ?? field)
                              }
                              value={
                                Array.isArray(row[field])
                                  ? row[field].join(', ')
                                  : typeof row[field] === 'string'
                                    ? row[field]
                                    : ''
                              }
                              rewrite={
                                path
                                  ? {
                                      path,
                                      label:
                                        `${SECTION_LABELS[section]} ${index + 1} · ` +
                                        (field === 'summary' ? '摘要' : '说明'),
                                    }
                                  : undefined
                              }
                              onSelectRewrite={onSelectRewrite}
                              multiline={
                                field === 'summary' || field === 'description'
                              }
                              onChange={(value) =>
                                update(section, index, field, value)
                              }
                            />
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
            <Button
              variant="outline"
              size="sm"
              className="mx-4 mb-4"
              onClick={() =>
                write({
                  ...content,
                  [section]: [
                    ...rows,
                    ...(section === 'education'
                      ? [
                          {
                            institution: '',
                            degree: '',
                            area: '',
                            startDate: '',
                          },
                        ]
                      : section === 'skills'
                        ? [{ name: '', keywords: [] }]
                        : [{ name: '', startDate: '', summary: '' }]),
                  ],
                })
              }
            >
              <Plus size={13} />
              添加{SECTION_LABELS[section]}
            </Button>
          </details>
        )
      })}
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        日期请填写真实年月或日期；新增条目留空的必填字段会在保存时提示。保存前请核对个人信息与经历。
      </p>
    </section>
  )
}
