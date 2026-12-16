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

// Workspace frame follows DeerFlow's workspace-container.tsx and chats/chat-box.tsx,
// commit a68dc2a1a01d776e45cee10b600105beef44f059 (MIT). Resume-specific diagnostics
// remain Career Agent extensions; the existing controller stays authoritative.

'use client'

import { ArrowLeft, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/deerflow/ui/button'
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable'
import { StatusBadge } from '@/components/ui/status-badge'
import { ArtifactPane } from '@/components/workbench/artifact-pane'
import {
  type AnswerPayload,
  InteractionCard,
} from '@/components/workbench/interaction-card'
import { ResumeReview } from '@/components/workbench/resume-review'
import {
  DiffPanel,
  JobSpecPanel,
  MatchPanel,
  QualityPanel,
  StageSkeleton,
} from '@/components/workbench/stage-panels'
import {
  STAGE_LABELS,
  StageTimeline,
} from '@/components/workbench/stage-timeline'
import { useRunStream } from '@/components/workbench/use-run-stream'
import type { AgentApiClient } from '@/lib/api/client'

const STATUS_META: Record<
  string,
  { label: string; tone: 'accent' | 'done' | 'warn' | 'fail' | 'mute' }
> = {
  idle: { label: '等待中', tone: 'mute' },
  running: { label: '运行中', tone: 'accent' },
  needs_input: { label: '等待回答', tone: 'warn' },
  completed: { label: '已完成', tone: 'done' },
  failed: { label: '失败', tone: 'fail' },
  lost: { label: '记录丢失', tone: 'fail' },
}

export interface WorkbenchViewProps {
  runId: string
  client: AgentApiClient
  onBack: () => void
  backLabel?: string
  /** Escape hatch when a question cannot be answered here. */
  onStartNew: () => void
  /** Reports observed status changes so run history can reflect backend state. */
  onRunStatusChange?: (runId: string, status: string) => void
  onUnsavedChange?: (dirty: boolean) => void
  styleOptions?: Array<{ id: string; label: string }>
}

export function WorkbenchView({
  runId,
  client,
  onBack,
  backLabel = '返回运行记录',
  onStartNew,
  onRunStatusChange,
  onUnsavedChange,
  styleOptions,
}: WorkbenchViewProps) {
  const { state, stop, reconnect } = useRunStream(runId, client)
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const query = window.matchMedia('(max-width: 1023px)')
    const update = () => setNarrow(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const [answerSubmitting, setAnswerSubmitting] = useState(false)
  const [answerError, setAnswerError] = useState<string | null>(null)

  useEffect(() => {
    onRunStatusChange?.(runId, state.status)
  }, [onRunStatusChange, runId, state.status])

  const statusMeta = STATUS_META[state.status] ?? STATUS_META.idle
  const runningStage = state.stages.find((stage) => stage.state === 'running')
  const pending = state.pendingInteractions[0]
  const result = state.result

  async function handleAnswer(payload: AnswerPayload) {
    setAnswerSubmitting(true)
    setAnswerError(null)
    const { files, ...answer } = payload
    const response = await client.answerRun(runId, answer, files)
    if (response.kind === 'error') {
      setAnswerError(
        response.error.code === 'stale_interaction'
          ? '这个问题已经过期，正在刷新最新状态…'
          : response.error.code === 'idempotency_conflict'
            ? '这个回答的幂等键已用于其他内容，请重新提交。'
            : `回答失败：${response.error.message}`
      )
    }
    setAnswerSubmitting(false)
  }

  return (
    <div
      data-ui-source="deerflow/workspace/chat-box"
      className="relative flex min-h-0 w-full flex-1 flex-col overflow-hidden"
    >
      <div className="flex h-10 shrink-0 items-center gap-2 px-4">
        <Button
          variant="ghost"
          size="icon"
          type="button"
          onClick={onBack}
          aria-label={backLabel}
          className="shrink-0"
        >
          <ArrowLeft size={17} />
        </Button>
        <h1 className="sr-only">定制工作台</h1>
        <span className="min-w-0 flex-1 truncate text-sm">
          <span
            title={runId}
            className="text-foreground-muted font-mono text-xs font-normal"
          >
            {runId.slice(0, 8)}
          </span>
        </span>
        <StatusBadge tone={statusMeta.tone} dot>
          {statusMeta.label}
        </StatusBadge>
      </div>

      {/* Stage changes are announced for assistive tech; never rely on color
          or a spinner alone. */}
      <p aria-live="polite" className="sr-only">
        {state.status === 'needs_input'
          ? '运行暂停，等待你的回答'
          : runningStage
            ? `正在${STAGE_LABELS[runningStage.stage] ?? '执行'}`
            : state.status === 'completed'
              ? '运行完成'
              : state.status === 'failed'
                ? '运行失败'
                : state.status === 'lost'
                  ? '运行记录已丢失'
                  : ''}
      </p>

      {result && state.status === 'completed' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-background">
          <ResumeReview
            key={runId}
            runId={runId}
            client={client}
            result={result}
            onDirtyChange={onUnsavedChange}
            styleOptions={styleOptions}
          />
          <details className="border-t p-4">
            <summary className="cursor-pointer text-sm font-medium">
              来源与运行诊断
            </summary>
            <div className="mt-4 flex flex-col gap-4">
              <section className="rounded-lg border bg-background p-4">
                <h2 className="text-xs font-semibold">处理进度</h2>
                <div className="mt-3">
                  <StageTimeline stages={state.stages} needsInput={false} />
                </div>
              </section>
              {result.warnings.length > 0 ? (
                <section
                  aria-label="本次运行提示"
                  className="rounded-lg border bg-background p-4"
                >
                  <h2 className="text-xs font-semibold">本次运行提示</h2>
                  <ul className="mt-2 list-inside list-disc text-sm leading-relaxed text-foreground-muted">
                    {result.warnings.map((warning) => (
                      <li key={warning}>
                        {warning.startsWith('Offline provider:')
                          ? '离线演示结果：本次没有调用模型，简历正文未改写。'
                          : warning}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
              <div className="grid gap-4 xl:grid-cols-2">
                <div className="flex flex-col gap-4">
                  <JobSpecPanel jobSpec={result.jobSpec} />
                  <MatchPanel
                    match={result.matchReport}
                    evidence={result.sourceEvidence}
                  />
                </div>
                <div className="flex flex-col gap-4">
                  <DiffPanel diff={result.diff} />
                  <QualityPanel quality={result.quality} />
                </div>
              </div>
              <section className="rounded-lg border bg-background p-4">
                <h2 className="text-xs font-semibold">运行统计</h2>
                <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-5">
                  {(
                    [
                      ['模型调用', String(state.telemetry.modelCalls)],
                      ['结构修复', String(state.telemetry.repairAttempts)],
                      ['传输重试', String(state.telemetry.transportAttempts)],
                      [
                        '输入 token',
                        state.telemetry.inputTokens?.toLocaleString() ?? '—',
                      ],
                      [
                        '输出 token',
                        state.telemetry.outputTokens?.toLocaleString() ?? '—',
                      ],
                    ] as const
                  ).map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-xs text-muted-foreground">{label}</dt>
                      <dd className="mt-1 font-mono text-sm tabular-nums text-foreground-strong">
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                  统计不包含 JD、简历正文或模型原文。
                </p>
              </section>
            </div>
          </details>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <ResizablePanelGroup
            orientation={narrow ? 'vertical' : 'horizontal'}
            className="h-full items-stretch overflow-hidden bg-background"
            style={{ minHeight: narrow ? 1100 : 0 }}
          >
            <ResizablePanel id="evidence" defaultSize="35%" minSize="25%">
              <section className="flex h-full flex-col overflow-y-auto">
                <details
                  open={state.status !== 'completed'}
                  className="border-b bg-background"
                >
                  <summary className="flex h-[52px] cursor-pointer items-center border-b px-4 text-sm font-semibold">
                    处理进度
                  </summary>
                  <StageTimeline
                    stages={state.stages}
                    needsInput={state.status === 'needs_input'}
                  />
                </details>

                <div className="flex flex-col gap-4 p-4">
                  {pending ? (
                    // `key` is load-bearing: without it React reuses the same
                    // InteractionCard instance for the next question, so the answer
                    // text, the multi-select state, and — worst — the idempotency
                    // key from the previous question all survive into the new one.
                    // The backend then sees an old key with new content and answers
                    // 409 forever.
                    <InteractionCard
                      key={pending.id}
                      request={pending}
                      submitting={answerSubmitting}
                      answerError={answerError}
                      onSubmit={handleAnswer}
                      onStartNew={onStartNew}
                    />
                  ) : null}

                  {state.status === 'lost' ? (
                    <div className="rounded-lg border bg-background p-4">
                      <h2 className="text-foreground-strong text-[15px] font-semibold">
                        未找到这条运行记录
                      </h2>
                      <p className="text-foreground-muted mt-2 text-sm leading-relaxed">
                        这可能是服务或账号已切换、记录过期，或记录已被删除。你可以回到新建页检查当前会话保留的输入并重新发起；页面刷新后，已选附件需要重新选择。
                      </p>
                      <Button
                        type="button"
                        onClick={onStartNew}
                        className="mt-4"
                      >
                        返回新建页检查材料
                      </Button>
                    </div>
                  ) : null}

                  {state.status === 'failed' ? (
                    <div
                      role="alert"
                      className="rounded-lg border bg-background p-4"
                    >
                      <h2 className="text-foreground-strong text-[15px] font-semibold">
                        运行失败
                      </h2>
                      {state.error ? (
                        <p className="text-foreground-muted mt-2 text-sm leading-relaxed">
                          <code className="text-error-emphasis font-mono text-xs">
                            {state.error.code}
                          </code>
                          {'　'}
                          {state.error.message}
                        </p>
                      ) : null}
                      <p className="text-foreground-muted mt-3 text-xs leading-relaxed">
                        你可以返回新建页检查输入后再试；再次运行仍可能遇到同样的问题。
                      </p>
                      <Button
                        type="button"
                        onClick={onStartNew}
                        className="mt-4"
                      >
                        返回新建页检查材料
                      </Button>
                    </div>
                  ) : null}

                  {result ? (
                    <>
                      {result.warnings.length > 0 ? (
                        <section
                          aria-label="本次运行提示"
                          className="rounded-lg border bg-background p-4"
                        >
                          <h2 className="text-foreground-strong text-sm font-medium">
                            本次运行提示
                          </h2>
                          <ul className="text-foreground-muted mt-2 list-inside list-disc text-sm leading-relaxed">
                            {result.warnings.map((warning) => (
                              <li key={warning}>
                                {warning.startsWith('Offline provider:')
                                  ? '离线演示结果：本次没有调用模型，简历正文未改写。'
                                  : warning}
                              </li>
                            ))}
                          </ul>
                        </section>
                      ) : null}
                      <JobSpecPanel jobSpec={result.jobSpec} />
                      <MatchPanel
                        match={result.matchReport}
                        evidence={result.sourceEvidence}
                      />
                      <DiffPanel diff={result.diff} />
                      <QualityPanel quality={result.quality} />
                    </>
                  ) : (
                    <StageSkeleton
                      label={
                        state.status === 'needs_input'
                          ? '回答后继续执行'
                          : runningStage
                            ? (STAGE_LABELS[runningStage.stage] ?? '执行中')
                            : state.status === 'running'
                              ? '等待后端开始'
                              : '暂无内容'
                      }
                    />
                  )}

                  {stop?.reason === 'unreachable' ? (
                    <div
                      role="alert"
                      className="rounded-lg border bg-background p-4"
                    >
                      <h2 className="text-foreground-strong text-[15px] font-semibold">
                        与后端的连接已断开
                      </h2>
                      <p className="text-foreground-muted mt-2 text-sm leading-relaxed">
                        运行可能仍在后端执行，只是当前无法查询。重新连接不会重复创建任务。
                      </p>
                      <Button
                        className="mt-3"
                        variant="outline"
                        onClick={reconnect}
                      >
                        <RefreshCw size={14} />
                        重新连接
                      </Button>
                    </div>
                  ) : null}
                </div>
              </section>
            </ResizablePanel>

            <ResizableHandle withHandle aria-label="调整依据和简历面板宽度" />
            <ResizablePanel id="resume" defaultSize="65%" minSize="30%">
              <div className="flex h-full min-h-0 flex-col">
                {result ? (
                  <ResumeReview
                    key={runId}
                    runId={runId}
                    client={client}
                    result={result}
                    onDirtyChange={onUnsavedChange}
                    styleOptions={styleOptions}
                  />
                ) : (
                  <ArtifactPane variants={[]} />
                )}
              </div>
            </ResizablePanel>
          </ResizablePanelGroup>
        </div>
      )}
    </div>
  )
}
