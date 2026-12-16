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

import { ClipboardCheck, ListChecks, Tags } from 'lucide-react'
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { SidebarMenuSkeleton } from '@/components/ui/sidebar'
import { StatusBadge } from '@/components/ui/status-badge'
import type {
  Evidence,
  JobSpec,
  MatchReport,
  QualityReport,
  ResumeDiff,
} from '@/lib/api/types'
import { cx } from '@/lib/cx'

function Section({
  title,
  children,
  aside,
}: {
  title: string
  children: React.ReactNode
  aside?: React.ReactNode
}) {
  return (
    <section data-ui-source="shadcnstore/settings/user">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{title}</h2>
          </CardTitle>
          {aside ? <CardAction>{aside}</CardAction> : null}
        </CardHeader>
        <CardContent>{children}</CardContent>
      </Card>
    </section>
  )
}

export function JobSpecPanel({ jobSpec }: { jobSpec: JobSpec }) {
  return (
    <Section
      title="岗位分析"
      aside={
        <span className="text-foreground-subtle text-xs">
          {jobSpec.seniority}
        </span>
      }
    >
      <p className="text-foreground-strong text-base font-medium">
        {jobSpec.targetTitle}
        {jobSpec.company ? (
          <span className="text-foreground-muted font-normal">
            {' '}
            · {jobSpec.company}
          </span>
        ) : null}
      </p>
      <p className="text-foreground mt-2 text-sm leading-relaxed">
        {jobSpec.summary}
      </p>
      {jobSpec.requirements.length > 0 ? (
        <ul className="mt-4 flex flex-col gap-2">
          {jobSpec.requirements.map((requirement) => (
            <li key={requirement.id} className="flex gap-2 text-sm">
              <StatusBadge
                tone={
                  requirement.importance === 'must-have' ? 'accent' : 'mute'
                }
                className="shrink-0"
              >
                {requirement.importance === 'must-have' ? '必须' : '加分'}
              </StatusBadge>
              <span className="text-foreground leading-relaxed">
                {requirement.text}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {jobSpec.keywords.length > 0 ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {jobSpec.keywords.map((keyword) => (
            <span
              key={keyword}
              className="bg-[var(--overlay-subtle)] text-foreground-muted rounded-full px-2 py-1 text-xs"
            >
              {keyword}
            </span>
          ))}
        </div>
      ) : null}
    </Section>
  )
}

const MATCH_STATUS_META = {
  matched: { label: '有经历证据', tone: 'done' },
  partial: { label: '部分有证据', tone: 'warn' },
  missing: { label: '待补充内容', tone: 'fail' },
} as const

function evidenceSourceLabel(evidence: Evidence): string {
  return evidence.section === 'uploaded-document' ||
    evidence.id.startsWith('artifact.')
    ? '上传材料提取文本'
    : '候选档案归一化条目'
}

export function MatchPanel({
  match,
  evidence,
}: {
  match: MatchReport
  evidence?: Evidence[]
}) {
  const evidenceById = new Map((evidence ?? []).map((item) => [item.id, item]))
  const items = [...match.matchedRequirements, ...match.missingRequirements]
  return (
    <Section
      title="岗位需求与经历证据"
      aside={
        <span className="text-foreground-muted text-sm tabular-nums">
          覆盖参考值 {match.score}
        </span>
      }
    >
      <p className="mb-4 text-xs leading-relaxed text-foreground-muted">
        对照岗位要求和当前简历材料，帮助发现待补充内容；不代表录用概率。
      </p>
      {items.length === 0 ? (
        <p className="text-foreground-muted text-sm">暂无匹配结果。</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((item) => {
            const meta = MATCH_STATUS_META[item.status]
            return (
              <li key={item.requirementId} className="flex flex-col gap-2">
                <div className="flex items-start justify-between gap-3">
                  <span className="text-foreground-strong text-sm leading-relaxed">
                    {item.requirement}
                  </span>
                  <StatusBadge tone={meta.tone as 'done'} className="shrink-0">
                    {meta.label}
                  </StatusBadge>
                </div>
                {item.evidenceIds.length > 0 ? (
                  <div className="flex flex-col gap-2">
                    <p className="text-foreground-muted text-xs leading-relaxed">
                      如已保存，下方内容展示流程使用的归一化候选条目或上传材料提取文本，不代表原文件逐字引文。
                    </p>
                    <ul className="flex flex-col gap-2">
                      {item.evidenceIds.map((evidenceId) => {
                        const source = evidenceById.get(evidenceId)
                        return (
                          <li key={evidenceId}>
                            <details className="rounded-xs bg-[var(--overlay-subtle)] px-3 py-2">
                              <summary className="text-foreground-muted cursor-pointer break-anywhere font-mono text-[11px]">
                                展开证据 · {evidenceId}
                              </summary>
                              <div className="mt-2 flex flex-col gap-1 text-xs">
                                {source ? (
                                  <>
                                    <span className="text-foreground-subtle">
                                      {evidenceSourceLabel(source)}
                                    </span>
                                    <span className="text-foreground-muted break-anywhere font-mono">
                                      字段位置 / ID：{source.path} · {source.id}
                                    </span>
                                    <p className="text-foreground whitespace-pre-wrap break-words leading-relaxed">
                                      {source.text}
                                    </p>
                                  </>
                                ) : (
                                  <>
                                    <span className="text-foreground-subtle">
                                      仅保存字段位置
                                    </span>
                                    <p className="text-foreground-muted leading-relaxed">
                                      未保存对应的证据内容快照，目前只能查看字段位置。
                                    </p>
                                    <span className="text-foreground-muted break-anywhere font-mono">
                                      {evidenceId}
                                    </span>
                                  </>
                                )}
                              </div>
                            </details>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                ) : null}
                {item.rationale ? (
                  <p className="text-foreground-muted text-xs leading-relaxed">
                    {item.rationale}
                  </p>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </Section>
  )
}

const DIFF_SYMBOLS: Record<string, string> = {
  added: '+',
  removed: '−',
  changed: '~',
  reordered: '↕',
}

/** Spoken form of each change type, for the screen-reader-only prefix. */
const DIFF_LABELS: Record<string, string> = {
  added: '新增',
  removed: '删除',
  changed: '修改',
  reordered: '移动',
}

const DIFF_TONES = {
  added: 'text-success-emphasis',
  removed: 'text-error-emphasis',
  changed: 'text-warning-emphasis',
  reordered: 'text-secondary-emphasis',
} as const

export function DiffPanel({
  diff,
  title = '源简历 → 定制简历',
}: {
  diff: ResumeDiff
  title?: string
}) {
  return (
    <Section
      title={title}
      aside={
        <span className="text-foreground-muted text-xs tabular-nums">
          {Object.entries(diff.counts)
            .filter(([, count]) => count > 0)
            .map(([type, count]) => `${DIFF_SYMBOLS[type]}${count}`)
            .join(' ')}
        </span>
      }
    >
      {diff.changes.length === 0 ? (
        <p className="text-foreground-muted text-sm">
          与源简历一致，没有变更。
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {diff.changes.map((change, index) => (
            // Type + path + position: same-path changes (e.g. multiple edits
            // in one section) still need distinct list keys.
            <li
              key={`${change.type}:${change.path}:${index}`}
              className="flex flex-col gap-1"
            >
              <div className="flex items-start gap-2">
                <span
                  className={cx(
                    'w-5 shrink-0 text-center font-mono text-sm font-semibold',
                    DIFF_TONES[change.type]
                  )}
                  aria-hidden="true"
                >
                  {DIFF_SYMBOLS[change.type]}
                </span>
                {/* The glyph and its color are the only visible signal for the
                    change type, so the meaning is spelled out for screen
                    readers instead of being conveyed by color alone. */}
                <span className="sr-only">{DIFF_LABELS[change.type]}：</span>
                <span className="min-w-0 flex-1">
                  <code className="text-foreground-muted break-anywhere text-xs">
                    {change.section} · {change.path}
                  </code>
                  {change.type === 'changed' &&
                  change.before !== undefined &&
                  change.after !== undefined ? (
                    <span className="text-foreground mt-1 block text-xs leading-relaxed">
                      <span className="text-error-emphasis line-through decoration-[1.5px]">
                        {String(change.before)}
                      </span>
                      <span className="text-success-emphasis">
                        {' '}
                        → {String(change.after)}
                      </span>
                    </span>
                  ) : null}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

function coverageLabel(value: number): string {
  return `${Math.round(value * 100)}%`
}

export function QualityPanel({ quality }: { quality: QualityReport }) {
  return (
    <Section title="质量报告">
      {/* ShadcnStore users/components/stat-cards.tsx: real coverage values
          replace demo metrics; no invented previous value or growth badge. */}
      <div
        data-ui-source="shadcnstore/users/stat-cards"
        className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
      >
        {(
          [
            ['必须项覆盖', quality.mustHaveCoverage, ClipboardCheck],
            ['需求覆盖', quality.requirementCoverage, ListChecks],
            ['关键词覆盖', quality.keywordCoverage, Tags],
          ] as const
        ).map(([label, value, Icon]) => (
          <Card key={label} className="border">
            <CardContent className="flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <Icon
                  aria-hidden="true"
                  className="size-6 text-muted-foreground"
                />
              </div>
              <div className="flex flex-col gap-2">
                <p className="text-sm font-medium text-muted-foreground">
                  {label}
                </p>
                <div className="text-2xl font-bold">{coverageLabel(value)}</div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {quality.missingMustHave.length > 0 ? (
        <div className="mt-4">
          <p className="text-foreground-muted text-xs font-medium">
            缺失的必须项
          </p>
          <ul className="mt-2 flex flex-col gap-1">
            {quality.missingMustHave.map((item) => (
              <li key={item} className="text-error-emphasis text-sm">
                {item}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {quality.missingKeywords.length > 0 ? (
        <div className="mt-4">
          <p className="text-foreground-muted text-xs font-medium">
            缺失关键词
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {quality.missingKeywords.map((keyword) => (
              <span
                key={keyword}
                className="bg-warning-subtle text-warning-emphasis rounded-full px-2 py-1 text-xs"
              >
                {keyword}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {quality.warnings.length > 0 ? (
        <ul className="mt-4 flex flex-col gap-2">
          {quality.warnings.map((warning) => (
            <li
              key={warning.code}
              className="flex items-start gap-2 text-xs leading-relaxed"
            >
              <StatusBadge
                tone={warning.severity === 'warning' ? 'warn' : 'mute'}
                className="shrink-0"
              >
                {warning.severity}
              </StatusBadge>
              <span className="text-foreground-muted">{warning.message}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </Section>
  )
}

export function StageSkeleton({ label }: { label: string }) {
  return (
    <Card data-ui-source="shadcnstore/sidebar-menu-skeleton" aria-hidden="true">
      <CardHeader>
        <CardTitle>{label}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-1">
        <SidebarMenuSkeleton />
        <SidebarMenuSkeleton />
        <SidebarMenuSkeleton />
        <SidebarMenuSkeleton />
      </CardContent>
    </Card>
  )
}
