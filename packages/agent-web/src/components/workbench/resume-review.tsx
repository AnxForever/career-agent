/**
 * MIT License
 *
 * Copyright (c) 2025 Bytedance Ltd. and/or its affiliates
 * Copyright (c) 2025-2026 DeerFlow Authors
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

'use client'
import {
  Bot,
  Check,
  Download,
  History,
  LoaderCircle,
  PencilLine,
  RotateCcw,
  Save,
  Sparkles,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { ArtifactHeader } from '@/components/deerflow/artifact-panel'
import { Button } from '@/components/deerflow/ui/button'
import { Textarea } from '@/components/deerflow/ui/textarea'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { DiffView } from '@/components/ui/opensource/sortui-diff-view'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  ArtifactPane,
  downloadArtifact,
} from '@/components/workbench/artifact-pane'
import { SectionOrder } from '@/components/workbench/section-order'
import { Checkbox } from '@/components/workbench/source-checkbox'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/workbench/source-table'
import { DiffPanel } from '@/components/workbench/stage-panels'
import { VisualResumeEditor } from '@/components/workbench/visual-resume-editor'
import type { AgentApiClient } from '@/lib/api/client'
import type {
  ParagraphRewriteSuggestion,
  ResumeVersion,
  ResumeVersionSummary,
  TailorResumeResult,
} from '@/lib/api/types'
import { initialReviewYaml, reviewDocument } from '@/lib/review-document'
import { createReviewStore } from '@/lib/review-store'
import { cn } from '@/lib/utils'

/**
 * Page composition: ShadcnStore mail/mail-display and tasks/data-table,
 * commit 866423741fa4b62d5e9427603cb2174aedf00f80 (MIT).
 * The existing controller owns the entire review lifecycle. Comparison uses
 * the vendored SortUI DiffView; upstream mock data/actions are not copied.
 */

function rewriteFailureMessage(code: string, status?: number): string {
  if (code === 'rewrite_unavailable_offline')
    return '离线模式不能生成改写建议。请配置真实模型服务后重试。'
  if (code === 'missing_rewrite_evidence')
    return '当前材料没有足够依据支持改写。请补充真实经历后重试。'
  if (code === 'unsupported_rewrite_fact')
    return '建议包含了材料无法支持的事实，已拒绝。你可以调整要求后重试。'
  if (code === 'stale_rewrite_target')
    return '当前段落已变化，请根据最新内容重新生成。'
  if (code === 'unsupported_rewrite_target') return '这个字段暂不支持 AI 改写。'
  if (status === 429) return '请求较多，请稍等片刻再试。'
  if (status === 503) return '改写服务暂不可用，请稍后重试。'
  return '暂时无法生成改写建议。原文和当前草稿都已保留，请稍后重试。'
}

function rewriteWarningLabel(warning: string): string {
  if (
    warning ===
    'Evidence links help you review the suggestion but do not certify that its meaning is true; verify every claim before accepting it.'
  )
    return '引用只能帮助核对，不能证明内容属实。接受前请核对改写与原始经历一致。'
  if (
    warning ===
    'No saved run evidence was available; this suggestion is grounded only in the selected paragraph.'
  )
    return '旧运行无来源快照，本次仅依据所选段落。'
  return warning
}

export function ResumeReview({
  runId,
  client,
  result,
  onDirtyChange,
  styleOptions,
}: {
  runId: string
  client: AgentApiClient
  result: Pick<TailorResumeResult, 'resume' | 'variants'> &
    Partial<Pick<TailorResumeResult, 'sourceEvidence'>>
  onDirtyChange?: (dirty: boolean) => void
  styleOptions?: Array<{ id: string; label: string }>
}) {
  const initialYaml = useMemo(
    () => initialReviewYaml(result.resume),
    [result.resume]
  )
  const [store] = useState(() => createReviewStore(initialYaml, runId))
  const state = useStore(store)
  const [versions, setVersions] = useState<ResumeVersionSummary[]>([
    { id: 'generated', kind: 'generated', title: '模型原稿', createdAt: '' },
  ])
  const [selected, setSelected] = useState<ResumeVersion | null>(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [style, setStyle] = useState(
    result.variants?.[0]?.style ?? 'ats-compact'
  )
  const dirty =
    state.draft !== state.saved ||
    state.forceDirty ||
    title.trim().length > 0 ||
    style !==
      (selected?.variants[0]?.style ??
        result.variants?.[0]?.style ??
        'ats-compact')
  const [notice, setNotice] = useState('')
  const [pendingUndo, setPendingUndo] = useState<{
    label: string
    currentText: string
  } | null>(null)
  const [rewriteNotice, setRewriteNotice] = useState<string | null>(null)
  const alive = useRef(true)
  const request = useRef<{ signature: string; key: string } | null>(null)
  const selectionGeneration = useRef(0)
  const latest = versions.at(-1)?.id ?? 'generated'
  const activeTitle = selected?.title ?? '模型原稿'
  const variants = selected?.variants ?? result.variants ?? []
  const rewriteInProgress = state.rewrite.status === 'requesting'
  const lastAcceptedRewrite = state.acceptedRewrites.at(-1)
  const showComparison =
    state.rewrite.suggestion !== null &&
    ['ready', 'accepted', 'stale'].includes(state.rewrite.status)
  const stale = state.baseId !== latest

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useEffect(() => {
    onDirtyChange?.(dirty)
    const prevent = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    if (dirty) window.addEventListener('beforeunload', prevent)
    return () => {
      window.removeEventListener('beforeunload', prevent)
      onDirtyChange?.(false)
    }
  }, [dirty, onDirtyChange])
  useEffect(() => {
    if (state.tab === 'preview') return undefined
    let cancelled = false
    void client
      .listVersions(runId)
      .then((response) => {
        if (cancelled) return
        if (response.kind === 'ok') setVersions(response.data)
        else setError('版本记录暂时无法读取。原稿仍可下载；请稍后重试。')
      })
      .catch(() => {
        if (!cancelled) setError('无法连接版本服务，请重试。')
      })
    return () => {
      cancelled = true
    }
  }, [client, runId, state.tab])

  async function openVersion(versionId: string) {
    if (
      dirty &&
      !window.confirm('当前有未保存的修改。切换版本会放弃这些修改，是否继续？')
    )
      return
    const generation = ++selectionGeneration.current
    setLoading(true)
    setError(null)
    try {
      const response = await client.getVersion(runId, versionId)
      if (!alive.current || generation !== selectionGeneration.current) return
      if (response.kind === 'ok') {
        setPendingUndo(null)
        setSelected(response.data)
        setStyle(response.data.variants[0]?.style ?? 'ats-compact')
        store.getState().open(response.data.id, response.data.yaml)
        setTitle('')
        setNotice('')
      } else setError('未能打开这个版本，当前内容已保留。')
    } catch {
      if (alive.current) setError('版本读取失败，当前内容已保留。')
    } finally {
      if (alive.current && generation === selectionGeneration.current)
        setLoading(false)
    }
  }

  async function requestRewrite() {
    const ticket = store.getState().beginRewrite()
    if (!ticket) return
    setRewriteNotice(null)
    try {
      const response = await client.suggestRewrite(runId, {
        documentYaml: store.getState().draft,
        targetPath: ticket.targetPath,
        originalText: ticket.originalText,
        instruction: ticket.instruction,
      })
      if (response.kind === 'error') {
        store
          .getState()
          .failRewrite(
            ticket,
            rewriteFailureMessage(response.error.code, response.error.status)
          )
        return
      }
      store
        .getState()
        .resolveRewrite(ticket, response.data as ParagraphRewriteSuggestion)
    } catch {
      store
        .getState()
        .failRewrite(
          ticket,
          '连接改写服务失败。当前简历草稿仍保留，请检查连接后重试。'
        )
    }
  }

  function undoLastRewrite(expectedCurrentText?: string) {
    const result = store.getState().undoRewrite(expectedCurrentText)
    if (
      result.kind === 'confirmation_required' ||
      result.kind === 'changed_again'
    ) {
      setPendingUndo({
        label: result.label,
        currentText: result.currentText,
      })
      setRewriteNotice(null)
      return
    }
    if (result.kind === 'undone') {
      setPendingUndo(null)
      setRewriteNotice(`已撤销“${result.label}”的 AI 改写。`)
    } else if (result.kind === 'unavailable') {
      setRewriteNotice('无法安全定位这次改写对应的段落，请先检查简历内容。')
    }
  }
  async function save() {
    if (busy || !dirty || !state.confirmed || stale) return
    if (!reviewDocument(state.draft)) {
      setError('YAML 无法解析或缺少 content，修改内容已保留。')
      return
    }
    const fields = {
      yaml: state.draft,
      baseVersionId: state.baseId,
      confirmed: true as const,
      ...(title.trim() ? { title: title.trim() } : {}),
      style,
    }
    const signature = JSON.stringify(fields)
    if (request.current?.signature !== signature)
      request.current = { signature, key: crypto.randomUUID() }
    setBusy(true)
    setError(null)
    setNotice('')
    try {
      const response = await client.saveVersion(runId, {
        ...fields,
        idempotencyKey: request.current.key,
      })
      if (!alive.current) return
      if (response.kind === 'error') {
        setError(response.error.message)
        if (response.error.code === 'version_conflict') {
          const list = await client.listVersions(runId)
          if (alive.current && list.kind === 'ok') setVersions(list.data)
        }
        return
      }
      const version = response.data
      setSelected(version)
      setStyle(version.variants[0]?.style ?? 'ats-compact')
      setVersions((entries) => [
        ...entries.filter((entry) => entry.id !== version.id),
        version,
      ])
      store.getState().open(version.id, version.yaml)
      store.getState().setTab('preview')
      setPendingUndo(null)
      setTitle('')
      setNotice('版本已保存，预览和下载文件均已更新。')
      request.current = null
    } catch {
      if (alive.current)
        setError('保存连接中断。修改已保留，直接重试会复用同一保存请求。')
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  function downloadDraft() {
    const style = variants[0]?.style ?? 'ats-compact'
    downloadArtifact({
      format: 'yaml',
      style,
      filename: 'resume-draft-unsaved.yaml',
      mediaType: 'application/yaml',
      encoding: 'utf8',
      content: state.draft,
      sizeBytes: new TextEncoder().encode(state.draft).length,
    })
  }
  return (
    <section
      data-ui-source="deerflow/artifact/domain-resume-review"
      className="flex h-full min-h-[500px] min-w-0 flex-col bg-background"
      aria-label="简历审阅与版本"
    >
      <ArtifactHeader className="min-h-12 flex-wrap gap-2 py-2">
        <fieldset className="flex items-center gap-1" aria-label="审阅视图">
          {(
            [
              ['preview', '预览与导出'],
              ['edit', '编辑简历'],
              ['history', '版本历史'],
            ] as const
          ).map(([tab, label]) => (
            <Button
              key={tab}
              size="sm"
              variant={state.tab === tab ? 'secondary' : 'ghost'}
              aria-pressed={state.tab === tab}
              disabled={busy || loading}
              onClick={() => store.getState().setTab(tab)}
            >
              {label}
            </Button>
          ))}
        </fieldset>
        <span className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
          <span
            className={cn(
              'size-1.5 rounded-full',
              dirty ? 'bg-warning-emphasis' : 'bg-success-emphasis'
            )}
          />
          {dirty ? '有未保存的修改' : activeTitle}
        </span>
      </ArtifactHeader>
      {notice ? (
        <output className="flex items-center gap-2 rounded-lg bg-success-subtle p-3 text-xs text-success-emphasis">
          <Check size={14} />
          {notice}
        </output>
      ) : null}
      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-error-subtle p-3 text-sm text-error-emphasis"
        >
          {error}
        </div>
      ) : null}
      {state.tab === 'edit' ? (
        <div className="grid min-h-0 flex-1 grid-cols-1 xl:grid-cols-[minmax(0,1fr)_20rem]">
          {showComparison && state.rewrite.suggestion ? (
            <section
              className="border-b bg-background p-4 xl:col-span-2"
              aria-label="改写前后对比"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <Sparkles size={15} className="text-secondary-emphasis" />
                  原文与建议
                </h2>
                <span className="text-xs text-muted-foreground">
                  {state.rewrite.target?.label}
                </span>
              </div>
              <DiffView
                before={
                  state.rewrite.suggestion.originalText || '（当前段落为空）'
                }
                after={state.rewrite.suggestion.suggestedText}
                beforeLabel="修改前"
                afterLabel="AI 建议"
              />
              <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                {state.rewrite.suggestion.explanation}
              </p>
              {state.rewrite.suggestion.warnings.length > 0 ? (
                <ul className="mt-2 space-y-1 text-xs text-warning-emphasis">
                  {state.rewrite.suggestion.warnings.map((warning) => (
                    <li key={warning}>{rewriteWarningLabel(warning)}</li>
                  ))}
                </ul>
              ) : null}
              {state.rewrite.suggestion.evidenceIds.length > 0 ? (
                <details className="mt-3 text-xs">
                  <summary className="w-fit cursor-pointer text-muted-foreground">
                    查看 {state.rewrite.suggestion.evidenceIds.length}{' '}
                    条引用依据
                  </summary>
                  <ul className="mt-2 divide-y divide-border-muted">
                    {state.rewrite.suggestion.evidenceIds.map((id) => {
                      const evidence = result.sourceEvidence?.find(
                        (entry) => entry.id === id
                      )
                      return (
                        <li key={id} className="py-2 first:pt-0 last:pb-0">
                          {evidence ? (
                            <>
                              <p className="text-[11px] font-medium text-foreground-muted">
                                {evidence.section} · {evidence.path}
                              </p>
                              <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-foreground">
                                {evidence.text}
                              </p>
                              <code className="mt-1 block text-[10px] text-muted-foreground">
                                {id}
                              </code>
                            </>
                          ) : (
                            <p className="text-xs text-muted-foreground">
                              来源内容无法从这条运行中读取。
                              <code className="ml-1 font-mono text-[10px]">
                                {id}
                              </code>
                            </p>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </details>
              ) : null}
              {state.rewrite.status === 'ready' ? (
                <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-border-muted pt-3">
                  <Button
                    variant="outline"
                    disabled={pendingUndo !== null}
                    onClick={() => {
                      store.getState().clearRewrite()
                      setRewriteNotice('已放弃这条改写建议。')
                    }}
                  >
                    放弃建议
                  </Button>
                  <Button
                    disabled={pendingUndo !== null}
                    onClick={() => {
                      const accepted = store.getState().acceptRewrite()
                      if (accepted.kind === 'accepted') {
                        setPendingUndo(null)
                        setRewriteNotice(null)
                      }
                    }}
                  >
                    接受到草稿
                  </Button>
                </div>
              ) : null}
              {state.rewrite.status === 'accepted' ? (
                <output className="mt-4 block border-t border-border-muted pt-3 text-xs leading-relaxed text-success-emphasis">
                  已加入未保存草稿。核对事实并保存版本后才会更新导出。
                </output>
              ) : null}
              {lastAcceptedRewrite ? (
                <Button
                  variant="outline"
                  className="mt-3"
                  disabled={busy || rewriteInProgress || pendingUndo !== null}
                  onClick={() => undoLastRewrite()}
                >
                  <RotateCcw size={14} />
                  撤销上次改写 · {lastAcceptedRewrite.label}
                </Button>
              ) : null}
              {pendingUndo ? (
                <div
                  role="alert"
                  className="mt-3 rounded-xl bg-warning-subtle p-3 text-xs leading-relaxed text-warning-emphasis"
                >
                  <p>
                    “{pendingUndo.label}
                    ”在接受改写后又被修改。确认撤销会恢复接受前的原文，并替换这次后续修改。
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      onClick={() => undoLastRewrite(pendingUndo.currentText)}
                    >
                      确认撤销该段修改
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setPendingUndo(null)}
                    >
                      保留后续修改
                    </Button>
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}

          <fieldset
            disabled={busy || loading}
            className="flex min-h-0 min-w-0 flex-col gap-6 overflow-auto border-0 p-4 sm:p-6"
          >
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <PencilLine size={15} />
                投递版本
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                改动先保存在本次草稿中。核对事实并明确保存后，预览和导出才会更新。
              </p>
            </div>
            {stale ? (
              <div className="rounded-lg bg-warning-subtle p-3 text-xs">
                <p>
                  当前查看的版本不是最新稿。可保留当前内容，明确创建下一份修改稿。
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  onClick={() => {
                    store.getState().branch(latest)
                    setPendingUndo(null)
                  }}
                >
                  从当前内容创建新修改稿
                </Button>
              </div>
            ) : null}
            <label
              className="text-xs font-medium"
              htmlFor={`review-title-${runId}`}
            >
              版本名称
              <Input
                id={`review-title-${runId}`}
                aria-label="版本名称"
                value={title}
                maxLength={80}
                placeholder="例如：AI 应用开发投递版"
                onChange={(event) => setTitle(event.target.value)}
                className="mt-1 w-full"
              />
            </label>
            <SectionOrder yaml={state.draft} onChange={store.getState().edit} />
            <Field>
              <FieldLabel htmlFor={`review-style-${runId}`}>
                输出样式
              </FieldLabel>
              <Select
                items={(styleOptions?.length
                  ? styleOptions
                  : (result.variants ?? [])
                ).map((entry) => ({
                  value: 'id' in entry ? entry.id : entry.style,
                  label: entry.label,
                }))}
                value={style}
                onValueChange={(value) => {
                  if (value !== null) setStyle(value as typeof style)
                }}
              >
                <SelectTrigger
                  id={`review-style-${runId}`}
                  aria-label="输出样式"
                  className="w-full"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(styleOptions?.length
                    ? styleOptions
                    : (result.variants ?? [])
                  ).map((entry) => (
                    <SelectItem
                      key={'id' in entry ? entry.id : entry.style}
                      value={'id' in entry ? entry.id : entry.style}
                    >
                      {entry.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <VisualResumeEditor
              yaml={state.draft}
              onChange={store.getState().edit}
              onSelectRewrite={(target) => {
                store.getState().selectRewriteTarget(target)
                setRewriteNotice(null)
              }}
            />
            <details className="rounded-lg border bg-background p-4">
              <summary className="cursor-pointer text-xs font-medium">
                YAML 源码
              </summary>
              <p className="my-2 text-xs text-muted-foreground">
                模板、字体与页边距由上方输出样式统一设置；文字、章节顺序和语言以当前内容为准。
              </p>
              <label className="sr-only" htmlFor={`review-yaml-${runId}`}>
                简历 YAML
              </label>
              <Textarea
                id={`review-yaml-${runId}`}
                value={state.draft}
                spellCheck={false}
                onChange={(event) => store.getState().edit(event.target.value)}
                className="min-h-[340px] flex-1 resize-y font-mono text-xs leading-relaxed"
              />
            </details>
            <label
              htmlFor={`review-confirm-${runId}`}
              className="flex items-start gap-2 text-xs leading-relaxed"
            >
              <Checkbox
                id={`review-confirm-${runId}`}
                checked={state.confirmed}
                disabled={rewriteInProgress}
                onCheckedChange={(checked) => store.getState().confirm(checked)}
                className="mt-0.5"
              />
              已核对本版本中的个人信息、经历和数字
            </label>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={
                  !dirty ||
                  !state.confirmed ||
                  busy ||
                  rewriteInProgress ||
                  stale
                }
                onClick={() => void save()}
              >
                <Save size={14} />
                {busy ? '正在校验并生成文件…' : '校验并保存新版本'}
              </Button>
              <Button variant="outline" disabled={busy} onClick={downloadDraft}>
                <Download size={14} />
                下载未保存草稿
              </Button>
            </div>
          </fieldset>

          <aside
            aria-label="AI 段落改写"
            className="min-w-0 border-t bg-background p-4 xl:border-t-0 xl:border-l"
          >
            <div className="flex items-center gap-2">
              <Sparkles size={16} className="text-secondary-emphasis" />
              <h2 className="text-sm font-semibold">AI 改写</h2>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              先选择一段简介或经历，再描述你想怎么表达。建议不会直接写进简历。
            </p>
            {state.rewrite.target ? (
              <div className="mt-4 rounded-lg border p-4">
                <p className="text-xs font-medium text-foreground-strong">
                  {state.rewrite.target.label}
                </p>
                {showComparison ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    原文和建议已显示在编辑区上方。
                  </p>
                ) : (
                  <p className="mt-2 line-clamp-4 whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground-muted">
                    {state.rewrite.target.originalText || '当前段落为空'}
                  </p>
                )}
              </div>
            ) : (
              <div className="mt-4 p-4 text-center">
                <Bot size={18} className="mx-auto text-muted-foreground" />
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  从简历中选择个人简介、工作摘要或项目说明，开始改写。
                </p>
              </div>
            )}
            <label
              className="mt-4 block text-xs font-medium"
              htmlFor={`rewrite-instruction-${runId}`}
            >
              修改要求
              <Textarea
                id={`rewrite-instruction-${runId}`}
                aria-label="改写要求"
                rows={4}
                maxLength={2000}
                value={state.rewrite.instruction}
                disabled={!state.rewrite.target || rewriteInProgress || busy}
                onChange={(event) =>
                  store.getState().setRewriteInstruction(event.target.value)
                }
                placeholder="例如：突出我负责的部分和实际结果，不新增材料里没有的数字。"
                className="mt-2 resize-y text-sm leading-relaxed"
              />
            </label>
            <Button
              className="mt-3 w-full"
              disabled={
                !state.rewrite.target ||
                state.rewrite.instruction.trim().length === 0 ||
                rewriteInProgress ||
                busy ||
                pendingUndo !== null
              }
              onClick={() => void requestRewrite()}
            >
              {rewriteInProgress ? (
                <>
                  <LoaderCircle size={14} className="animate-spin" />
                  正在生成建议…
                </>
              ) : state.rewrite.status === 'error' ||
                state.rewrite.status === 'stale' ? (
                '重新生成建议'
              ) : (
                '生成改写建议'
              )}
            </Button>
            {state.rewrite.error ? (
              <p
                role="alert"
                className="mt-3 rounded-lg bg-error-subtle px-3 py-2 text-xs leading-relaxed text-error-emphasis"
              >
                {state.rewrite.error}
              </p>
            ) : null}
            {lastAcceptedRewrite && !showComparison ? (
              <Button
                variant="outline"
                className="mt-3 w-full"
                disabled={busy || rewriteInProgress || pendingUndo !== null}
                onClick={() => undoLastRewrite()}
              >
                <RotateCcw size={14} />
                撤销上次改写 · {lastAcceptedRewrite.label}
              </Button>
            ) : null}
            {pendingUndo && !showComparison ? (
              <div
                role="alert"
                className="mt-3 rounded-xl bg-warning-subtle p-3 text-xs leading-relaxed text-warning-emphasis"
              >
                <p>
                  “{pendingUndo.label}
                  ”在接受改写后又被修改。确认撤销会恢复接受前的原文，并替换这次后续修改。
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => undoLastRewrite(pendingUndo.currentText)}
                  >
                    确认撤销该段修改
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setPendingUndo(null)}
                  >
                    保留后续修改
                  </Button>
                </div>
              </div>
            ) : null}
            {rewriteNotice ? (
              <output className="mt-3 block text-xs leading-relaxed text-muted-foreground">
                {rewriteNotice}
              </output>
            ) : null}
          </aside>
        </div>
      ) : state.tab === 'history' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <History size={15} />
            版本历史
          </h2>
          <p className="text-xs text-muted-foreground">
            模型原稿和每次明确保存的修改稿分别保留。打开旧版本可查看并下载对应文件；每次运行最多保存
            20 份修改稿。
          </p>
          <div
            data-ui-source="shadcnstore/tasks/data-table"
            className="rounded-md border"
          >
            <Table aria-label="已保存的简历版本">
              <TableHeader>
                <TableRow>
                  <TableHead>版本名称</TableHead>
                  <TableHead>类型</TableHead>
                  <TableHead>保存时间</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...versions].reverse().map((version) => (
                  <TableRow
                    key={version.id}
                    data-state={
                      state.activeId === version.id ? 'selected' : undefined
                    }
                  >
                    <TableCell>
                      <Button
                        variant="ghost"
                        disabled={busy || loading}
                        aria-pressed={state.activeId === version.id}
                        className="h-auto max-w-full justify-start px-0 py-1 text-left"
                        onClick={() => void openVersion(version.id)}
                      >
                        <span className="max-w-64 truncate">
                          {version.title}
                        </span>
                      </Button>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {version.kind === 'generated' ? '原稿' : '修改稿'}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {new Date(version.createdAt).toLocaleString('zh-CN')}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {selected?.kind === 'user' ? (
            <>
              <p className="text-xs leading-relaxed text-warning-emphasis">
                这是用户修改稿。下方差异相对模型原稿；原匹配评分不会因人工修改自动更新，新增事实需要自行核对。
              </p>
              <DiffPanel diff={selected.diff} title="模型原稿 → 当前修改稿" />
            </>
          ) : null}
          <Button
            variant="outline"
            disabled={busy || loading}
            onClick={() => store.getState().setTab('preview')}
          >
            查看所选版本的文件
          </Button>
        </div>
      ) : dirty ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <h2 className="font-semibold">还有未保存的修改</h2>
          <p className="text-sm text-muted-foreground">
            先保存并生成新版本，再查看预览或下载。当前草稿保留在编辑页。
          </p>
          <Button onClick={() => store.getState().setTab('edit')}>
            返回编辑
          </Button>
        </div>
      ) : (
        <>
          <p className="border-b px-4 py-3 text-xs text-muted-foreground">
            当前文件：{activeTitle}。
            {selected?.kind === 'user'
              ? '人工修改稿已通过结构校验，新增事实请自行核对。'
              : '结合左侧依据审阅后，再用于投递。'}
          </p>
          <ArtifactPane key={state.activeId} variants={variants} />
        </>
      )}
    </section>
  )
}
