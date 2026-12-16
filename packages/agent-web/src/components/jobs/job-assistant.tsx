/**
 * MIT License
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

// Chat composition adapted from ShadcnStore (MIT), Copyright (c) 2025 ShadcnStore.
// Source: 866423741fa4b62d5e9427603cb2174aedf00f80, chat/components/*.tsx.
'use client'

import {
  AlertCircle,
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  LoaderCircle,
  MessageSquareText,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { MessageResponse } from '@/components/deerflow/messages'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/jobs/shadcnstore-accordion'
import { JobChatMessage } from '@/components/jobs/shadcnstore-layout'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  InputGroup,
  InputGroupTextarea,
} from '@/components/ui/opensource/sortui-input-group'
import { JobSpecPanel, MatchPanel } from '@/components/workbench/stage-panels'
import type { AgentApiClient } from '@/lib/api/client'
import type {
  JobAssistantAnswerSubmission,
  JobAssistantInterviewFeedback,
  JobAssistantResponse,
  JobAssistantRunReference,
  JobAssistantSession,
  JobAssistantStep,
  JobAssistantToolName,
  JobAssistantTurn,
  JobRecord,
} from '@/lib/api/types'
import { cx } from '@/lib/cx'

const TOOL_LABELS: Record<JobAssistantToolName, string> = {
  analyze_job: '分析岗位要求',
  match_resume: '对照已有经历',
  prepare_interview: '准备面试问题',
  review_interview_answer: '回顾面试回答',
  tailor_resume: '准备定制简历',
  run_reference: '定制任务已创建',
}

const TURN_STATUS_LABELS: Record<JobAssistantTurn['status'], string> = {
  running: '正在处理',
  awaiting_confirmation: '等待你确认',
  completed: '已完成',
  failed: '未完成',
  cancelled: '本轮已停止',
  interrupted: '连接中断',
  outcome_unknown: '结果尚未确认',
}

const STEP_STATUS_LABELS: Record<JobAssistantStep['status'], string> = {
  running: '处理中',
  succeeded: '已完成',
  awaiting_confirmation: '等待你确认',
  failed: '未完成',
}

const RUN_STATUS_LABELS: Record<string, string> = {
  queued: '排队中',
  ingesting_inputs: '准备材料',
  normalizing_candidate: '整理经历',
  analyzing_jd: '分析岗位',
  matching_evidence: '匹配经历',
  drafting: '准备简历',
  validating: '检查内容',
  rendering: '生成文件',
  needs_input: '等待补充',
  completed: '已完成',
  failed: '未完成',
}

const RELOAD_SESSION_ERROR_CODES = new Set([
  'assistant_revision_conflict',
  'assistant_session_conflict',
  'assistant_session_deleted',
])

type AssistantClient = Pick<
  AgentApiClient,
  | 'getJobAssistant'
  | 'sendJobAssistantMessage'
  | 'retryJobAssistantTurn'
  | 'cancelJobAssistantTurn'
  | 'confirmJobAssistantTurn'
  | 'deleteJobAssistant'
>

type TurnAction = 'send' | 'retry' | 'cancel' | 'confirm' | 'delete' | null

export interface JobAssistantPanelProps {
  client: AssistantClient
  job: JobRecord
  currentResume: { id: string; revision: number } | null
  messageDraft: string
  pendingMessage: JobAssistantPendingMessage | null
  practiceSelection: JobAssistantAnswerSubmission | null
  onMessageDraftChange: (value: string) => void
  onPendingMessageChange: (pending: JobAssistantPendingMessage | null) => void
  onPracticeSelectionChange: (
    selection: JobAssistantAnswerSubmission | null
  ) => void
  onRefreshContext: () => void
  onMessageSent: () => void
  onOpenRun: (runId: string, jobId: string) => void
  onRunCreated?: (run: JobAssistantRunReference) => void
}

export interface JobAssistantPendingMessage {
  idempotencyKey: string
  message: string
  expectedSessionId: string | null
  expectedRevision: number
  answerSubmission?: JobAssistantAnswerSubmission
}

type InterviewPreparationResult = Extract<
  NonNullable<JobAssistantStep['result']>,
  { kind: 'interview_preparation' }
>

type InterviewFeedbackResult = Extract<
  NonNullable<JobAssistantStep['result']>,
  { kind: 'interview_feedback' }
>

type InterviewQuestion = InterviewPreparationResult['questions'][number]

interface ResolvedInterviewQuestion {
  sourceTurn: JobAssistantTurn
  sourceResult: InterviewPreparationResult
  question: InterviewQuestion
}

const FEEDBACK_DIMENSION_LABELS: Record<
  JobAssistantInterviewFeedback['dimensions'][number]['dimension'],
  string
> = {
  relevance: '是否回应岗位问题',
  structure: '表达结构',
  specificity: '个人行动',
  evidence: '证据与结果',
}

const FEEDBACK_STATUS_LABELS: Record<
  JobAssistantInterviewFeedback['dimensions'][number]['status'],
  string
> = {
  clear: '回答中已体现',
  partial: '还可以补充',
  missing: '本次回答未体现',
}

function createId(): string | null {
  try {
    return globalThis.crypto.randomUUID()
  } catch {
    // RFC 4122 v4 fallback for browsers that do not expose randomUUID().
  }
  try {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
    bytes[6] = (bytes[6] ?? 0) & 0x0f
    bytes[6] = (bytes[6] ?? 0) | 0x40
    bytes[8] = (bytes[8] ?? 0) & 0x3f
    bytes[8] = (bytes[8] ?? 0) | 0x80
    const hex = Array.from(bytes, (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  } catch {
    return null
  }
}

function latestTurn(
  session: JobAssistantSession | null
): JobAssistantTurn | null {
  return session?.turns.at(-1) ?? null
}

function isStartingConfirmedRun(turn: JobAssistantTurn): boolean {
  return (
    turn.status === 'running' &&
    turn.steps.some(
      (step) =>
        step.tool === 'tailor_resume' &&
        step.status === 'running' &&
        step.result?.kind === 'tailor_proposal'
    )
  )
}

function runReferenceOf(
  turn: JobAssistantTurn
): JobAssistantRunReference | null {
  for (let index = turn.steps.length - 1; index >= 0; index -= 1) {
    const result = turn.steps[index]?.result
    if (result?.kind === 'run_reference') return result
  }
  return null
}

function resolveInterviewQuestion(
  session: JobAssistantSession | null,
  source: JobAssistantAnswerSubmission
): ResolvedInterviewQuestion | null {
  const sourceTurn = session?.turns.find(
    (turn) => turn.id === source.sourceTurnId
  )
  const sourceStep = sourceTurn?.steps.find(
    (step) =>
      step.tool === 'prepare_interview' &&
      step.result?.kind === 'interview_preparation'
  )
  const sourceResult = sourceStep?.result
  if (sourceResult?.kind !== 'interview_preparation') return null
  const question = sourceResult.questions.find(
    (entry) => entry.id === source.questionId
  )
  if (!question || !sourceTurn) return null
  return { sourceTurn, sourceResult, question }
}

function isQuestionSourceCurrent(
  sourceTurn: JobAssistantTurn,
  job: JobRecord,
  currentResume: { id: string; revision: number } | null
): boolean {
  return (
    sourceTurn.jobRevision === job.revision &&
    sourceTurn.resumeId === currentResume?.id &&
    sourceTurn.resumeRevision === currentResume?.revision
  )
}

function interviewFeedbackOf(
  turn: JobAssistantTurn | undefined
): InterviewFeedbackResult | null {
  const step = turn?.steps.find(
    (entry) => entry.result?.kind === 'interview_feedback'
  )
  return step?.result?.kind === 'interview_feedback' ? step.result : null
}

function errorText(error: { code: string; message: string }): string {
  if (error.code === 'assistant_revision_conflict') {
    return '对话在其他页面有更新，已重新读取当前会话。请核对后再继续。'
  }
  if (error.code === 'assistant_session_conflict') {
    return '这个岗位助手会话已在其他页面更换。当前未发送的消息仍保留，请核对后再继续。'
  }
  if (error.code === 'assistant_session_deleted') {
    return '原岗位助手会话已清除。当前消息仍保留，可确认后发到新的会话。'
  }
  if (error.code === 'assistant_turn_active') {
    return '当前还有一轮助手任务正在处理。可以先停止本轮，或等它完成。'
  }
  if (error.code === 'assistant_interview_source_invalid') {
    return '这道题已不在当前会话中，答案没有提交。请重新准备问题；当前输入仍保留。'
  }
  if (error.code === 'assistant_context_stale') {
    return '岗位或基础简历已更新，这次答案没有提交。答案仍保留，请按当前版本重新准备问题。'
  }
  if (error.code === 'assistant_turn_idempotency_conflict') {
    return '这次提交与未确认的请求不一致。答案仍保留，请重新读取岗位助手后再继续。'
  }
  if (error.code === 'student_resume_not_ready') {
    return '基础简历还缺少生成定制简历所需的信息，请先补全后再确认。'
  }
  return error.message || '操作暂时未完成，请保留当前内容后重试。'
}

function InterviewQuestionList({
  result,
  sourceTurn,
  allTurns,
  job,
  currentResume,
  onPractice,
  onPrepareCurrentQuestions,
}: {
  result: InterviewPreparationResult
  sourceTurn: JobAssistantTurn
  allTurns: JobAssistantTurn[]
  job: JobRecord
  currentResume: { id: string; revision: number } | null
  onPractice: (source: JobAssistantAnswerSubmission) => void
  onPrepareCurrentQuestions: () => void
}) {
  const [open, setOpen] = useState(false)
  const evidenceById = new Map(result.evidence.map((item) => [item.id, item]))
  const isCurrent = isQuestionSourceCurrent(sourceTurn, job, currentResume)
  return (
    <Accordion
      className="mt-3 gap-4"
      value={open ? ['questions'] : []}
      onValueChange={(value) => setOpen(value.includes('questions'))}
    >
      <AccordionItem
        value="questions"
        className="rounded-md border bg-background"
      >
        <AccordionTrigger className="cursor-pointer items-center px-4 hover:no-underline">
          面试准备问题（{result.questions.length}）
        </AccordionTrigger>
        <AccordionContent className="px-4 text-muted-foreground">
          <ol className="flex flex-col divide-y">
            {result.questions.map((question, index) => (
              <li key={question.id} className="py-4 first:pt-0">
                <p className="text-sm font-medium text-foreground">
                  {index + 1}. {question.question}
                </p>
                {result.sourceRequirements.find(
                  (requirement) =>
                    requirement.requirementId === question.requirementId
                ) ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    对应岗位要求：
                    {
                      result.sourceRequirements.find(
                        (requirement) =>
                          requirement.requirementId === question.requirementId
                      )?.text
                    }
                  </p>
                ) : null}
                {question.evidenceIds.length > 0 ? (
                  <div className="mt-2 border-l-2 border-primary/30 pl-2.5 text-xs text-muted-foreground">
                    <p className="font-medium">已保存经历参考：</p>
                    {question.evidenceIds.map((evidenceId) => {
                      const evidence = evidenceById.get(evidenceId)
                      if (!evidence) return null
                      return (
                        <p key={evidence.id} className="mt-1 leading-relaxed">
                          {evidence.section}：{evidence.text}
                        </p>
                      )
                    })}
                  </div>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">
                    暂无对应的已保存经历参考。
                  </p>
                )}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2.5">
                  <span className="text-[11px] text-muted-foreground">
                    岗位第 {sourceTurn.jobRevision} 版 · 基础简历第{' '}
                    {sourceTurn.resumeRevision ?? '未知'} 版
                    {!isCurrent ? ' · 题目来源已更新' : ''}
                  </span>
                  {isCurrent ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        onPractice({
                          sourceTurnId: sourceTurn.id,
                          questionId: question.id,
                        })
                      }
                    >
                      练习这题
                    </Button>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] text-warning-emphasis">
                        旧题可回看；练习请先使用当前资料重新准备。
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={onPrepareCurrentQuestions}
                      >
                        重新准备当前版本的问题
                      </Button>
                    </div>
                  )}
                  {allTurns.filter(
                    (turn) =>
                      turn.practice?.sourceTurnId === sourceTurn.id &&
                      turn.practice.questionId === question.id
                  ).length > 0 ? (
                    <span className="text-[11px] text-muted-foreground">
                      已练习{' '}
                      {
                        allTurns.filter(
                          (turn) =>
                            turn.practice?.sourceTurnId === sourceTurn.id &&
                            turn.practice.questionId === question.id
                        ).length
                      }{' '}
                      次
                    </span>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  )
}

function ReadonlyReport({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mt-3">
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-expanded={open}
        className="w-full justify-between border-border/70 text-foreground"
        onClick={() => setOpen((value) => !value)}
      >
        {open ? `收起${title}` : `展开${title}`}
        <ChevronDown
          className={cx('size-4 transition-transform', open && 'rotate-180')}
        />
      </Button>
      {open ? <div className="mt-3 flex flex-col gap-3">{children}</div> : null}
    </div>
  )
}

function InterviewFeedbackCard({
  turn,
  result,
  allTurns,
  canPractice,
  onPractice,
}: {
  turn: JobAssistantTurn
  result: InterviewFeedbackResult
  allTurns: JobAssistantTurn[]
  canPractice: boolean
  onPractice: (source: JobAssistantAnswerSubmission) => void
}) {
  const previousAttemptTurnId =
    turn.practice?.previousAttemptTurnId ?? result.previousAttemptTurnId
  const previousAttempt = previousAttemptTurnId
    ? allTurns.find((entry) => entry.id === previousAttemptTurnId)
    : undefined
  const previousFeedback = interviewFeedbackOf(previousAttempt)
  const evidenceById = new Map(result.evidence.map((item) => [item.id, item]))

  return (
    <Card className="mt-3 bg-background">
      <CardHeader>
        <CardTitle className="text-sm">本次回答反馈</CardTitle>
        <CardDescription>{result.summary}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">
          对应岗位要求：{result.sourceRequirement.text}
        </p>
        <p className="text-[11px] text-muted-foreground">
          岗位第 {result.sourceJobRevision} 版 · 基础简历第{' '}
          {result.sourceResumeRevision} 版
        </p>
        <details className="rounded-lg border border-border/60 bg-muted/25 px-3 py-2">
          <summary className="cursor-pointer text-xs font-medium text-foreground">
            查看回答原文
          </summary>
          <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
            {turn.message}
          </p>
        </details>
        <div className="grid gap-2 sm:grid-cols-2">
          {result.dimensions.map((dimension) => (
            <section
              key={dimension.dimension}
              className="rounded-lg border border-border/60 bg-muted/20 p-3"
              aria-label={FEEDBACK_DIMENSION_LABELS[dimension.dimension]}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h5 className="text-xs font-semibold text-foreground">
                  {FEEDBACK_DIMENSION_LABELS[dimension.dimension]}
                </h5>
                <span className="text-[10px] text-muted-foreground">
                  {FEEDBACK_STATUS_LABELS[dimension.status]}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {dimension.feedback}
              </p>
              {dimension.answerQuotes.length > 0 ? (
                <div className="mt-2 border-l-2 border-primary/30 pl-2.5">
                  <p className="text-[10px] font-medium text-muted-foreground">
                    回答原话
                  </p>
                  {dimension.answerQuotes.map((quote, index) => (
                    <blockquote
                      key={`${dimension.dimension}-quote-${index}`}
                      className="mt-1 text-xs leading-relaxed text-foreground"
                    >
                      “{quote}”
                    </blockquote>
                  ))}
                </div>
              ) : null}
              {dimension.evidenceIds.length > 0 ? (
                <div className="mt-2 text-xs text-muted-foreground">
                  <p className="font-medium">已保存经历参考</p>
                  {dimension.evidenceIds.map((evidenceId) => {
                    const evidence = evidenceById.get(evidenceId)
                    if (!evidence) return null
                    return (
                      <p key={evidence.id} className="mt-1 leading-relaxed">
                        {evidence.section}：{evidence.text}
                      </p>
                    )
                  })}
                </div>
              ) : null}
            </section>
          ))}
        </div>
        {result.claimsToVerify.length > 0 ? (
          <section className="rounded-lg border border-warning-emphasis/25 bg-warning-subtle/40 p-3">
            <h5 className="text-xs font-semibold text-warning-emphasis">
              待核实说法
            </h5>
            <ul className="mt-2 flex flex-col gap-2">
              {result.claimsToVerify.map((claim, index) => (
                <li
                  key={`${claim.quote}-${index}`}
                  className="text-xs leading-relaxed text-foreground"
                >
                  <blockquote>“{claim.quote}”</blockquote>
                  <p className="mt-0.5 text-muted-foreground">{claim.reason}</p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {result.improvements.length > 0 ? (
          <section>
            <h5 className="text-xs font-semibold text-foreground">
              下一步建议
            </h5>
            <ul className="mt-1 list-disc pl-4 text-xs leading-relaxed text-muted-foreground">
              {result.improvements.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ) : null}
        {result.followUps.length > 0 ? (
          <section>
            <h5 className="text-xs font-semibold text-foreground">
              可以继续追问
            </h5>
            <ul className="mt-1 list-disc pl-4 text-xs leading-relaxed text-muted-foreground">
              {result.followUps.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ) : null}
        {previousAttemptTurnId ? (
          <details className="rounded-lg border border-border/60 px-3 py-2">
            <summary className="cursor-pointer text-xs font-medium text-foreground">
              对比上一版回答
            </summary>
            {previousAttempt ? (
              <div className="mt-2 flex flex-col gap-2">
                <div>
                  <p className="text-[10px] font-medium text-muted-foreground">
                    上一版回答
                  </p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground">
                    {previousAttempt.message}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-medium text-muted-foreground">
                    上一版反馈
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-foreground">
                    {previousFeedback?.summary ?? '上一版反馈暂不可用。'}
                  </p>
                  {previousFeedback ? (
                    <ul className="mt-1 flex flex-col gap-1 text-xs text-muted-foreground">
                      {previousFeedback.dimensions.map((dimension) => (
                        <li key={dimension.dimension}>
                          {FEEDBACK_DIMENSION_LABELS[dimension.dimension]}：
                          {FEEDBACK_STATUS_LABELS[dimension.status]}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </div>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">
                上一版回答不在当前会话记录中。
              </p>
            )}
          </details>
        ) : null}
      </CardContent>
      <CardFooter className="justify-end">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!canPractice}
          onClick={() =>
            onPractice({
              sourceTurnId: result.sourceTurnId,
              questionId: result.questionId,
            })
          }
        >
          再答一次
        </Button>
      </CardFooter>
    </Card>
  )
}

function StepResult({
  step,
  turn,
  job,
  currentResume,
  allTurns,
  busy,
  onConfirm,
  onOpenRun,
  onPractice,
  onPrepareCurrentQuestions,
}: {
  step: JobAssistantStep
  turn: JobAssistantTurn
  job: JobRecord
  currentResume: { id: string; revision: number } | null
  allTurns: JobAssistantTurn[]
  busy: TurnAction
  onConfirm: (decision: 'approve' | 'reject', turn: JobAssistantTurn) => void
  onOpenRun: (runId: string, jobId: string) => void
  onPractice: (source: JobAssistantAnswerSubmission) => void
  onPrepareCurrentQuestions: () => void
}) {
  const result = step.result
  if (!result) return null
  if (result.kind === 'job_analysis') {
    return (
      <ReadonlyReport title="岗位分析报告">
        <JobSpecPanel jobSpec={result.jobSpec} />
      </ReadonlyReport>
    )
  }
  if (result.kind === 'resume_match') {
    return (
      <ReadonlyReport title="匹配分析报告">
        <JobSpecPanel jobSpec={result.jobSpec} />
        <MatchPanel match={result.matchReport} evidence={result.evidence} />
      </ReadonlyReport>
    )
  }
  if (result.kind === 'interview_preparation') {
    return (
      <InterviewQuestionList
        result={result}
        sourceTurn={turn}
        allTurns={allTurns}
        job={job}
        currentResume={currentResume}
        onPractice={onPractice}
        onPrepareCurrentQuestions={onPrepareCurrentQuestions}
      />
    )
  }
  if (result.kind === 'interview_feedback') {
    const sourceIsCurrent = Boolean(
      turn.practice &&
        turn.practice.sourceJobRevision === job.revision &&
        turn.practice.sourceResumeId === currentResume?.id &&
        turn.practice.sourceResumeRevision === currentResume?.revision
    )
    return (
      <InterviewFeedbackCard
        turn={turn}
        result={result}
        allTurns={allTurns}
        canPractice={sourceIsCurrent}
        onPractice={onPractice}
      />
    )
  }
  if (result.kind === 'tailor_proposal') {
    const canConfirm =
      turn.status === 'awaiting_confirmation' &&
      step.status === 'awaiting_confirmation'
    return (
      <Card className="mt-3 bg-background">
        <CardHeader>
          <CardTitle className="text-sm">生成定制简历前请确认</CardTitle>
          <CardDescription>{result.summary}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>岗位：{result.jobTitle}</span>
          <span>基础简历第 {result.resumeRevision} 版</span>
          <span>岗位信息第 {result.jobRevision} 版</span>
        </CardContent>
        {canConfirm ? (
          <CardFooter className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onClick={() => onConfirm('reject', turn)}
            >
              暂不生成
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={busy !== null}
              onClick={() => onConfirm('approve', turn)}
            >
              {busy === 'confirm' ? '正在确认…' : '确认生成定制简历'}
            </Button>
          </CardFooter>
        ) : null}
      </Card>
    )
  }
  const currentRun = job.runs.find((run) => run.runId === result.runId)
  const isMissing = currentRun?.state === 'missing'
  const currentStatus = currentRun ? currentRun.runStatus : result.runStatus
  const statusLabel = currentStatus
    ? (RUN_STATUS_LABELS[currentStatus] ?? '处理中')
    : '状态暂时不可用'
  return (
    <Card className="mt-3 bg-background">
      <CardHeader>
        <CardTitle className="text-sm">
          {isMissing ? '这份定制记录已删除。' : '定制简历任务已创建'}
        </CardTitle>
        {isMissing ? (
          <CardDescription>这份岗位定制记录已不再可用。</CardDescription>
        ) : (
          <CardDescription>
            状态：{statusLabel} · 基础简历第 {result.resumeRevision} 版 · 岗位第{' '}
            {result.jobRevision} 版。投递阶段仍由你手动记录。
          </CardDescription>
        )}
      </CardHeader>
      {!isMissing ? (
        <CardFooter className="justify-end">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onOpenRun(result.runId, job.id)}
          >
            查看匹配与简历 <ArrowUpRight className="size-4" />
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  )
}

function AssistantTurnCard({
  turn,
  job,
  currentResume,
  allTurns,
  busy,
  onRetry,
  onCancel,
  onConfirm,
  onOpenRun,
  onPractice,
  onPrepareCurrentQuestions,
}: {
  turn: JobAssistantTurn
  job: JobRecord
  currentResume: { id: string; revision: number } | null
  allTurns: JobAssistantTurn[]
  busy: TurnAction
  onRetry: (turn: JobAssistantTurn) => void
  onCancel: (turn: JobAssistantTurn) => void
  onConfirm: (decision: 'approve' | 'reject', turn: JobAssistantTurn) => void
  onOpenRun: (runId: string, jobId: string) => void
  onPractice: (source: JobAssistantAnswerSubmission) => void
  onPrepareCurrentQuestions: () => void
}) {
  const runReference = runReferenceOf(turn)
  const currentRun = runReference
    ? job.runs.find((run) => run.runId === runReference.runId)
    : undefined
  const runExists = Boolean(runReference && currentRun?.state !== 'missing')
  return (
    <article className="flex flex-col gap-3" aria-label="助手处理记录">
      <JobChatMessage own>
        <p className="whitespace-pre-wrap break-words">{turn.message}</p>
      </JobChatMessage>
      <JobChatMessage>
        {turn.reply ? (
          <MessageResponse mode="static">{turn.reply}</MessageResponse>
        ) : null}
        {turn.needsInput && turn.status !== 'awaiting_confirmation' ? (
          <p className="mt-2 text-xs text-muted-foreground">
            还需要你补充信息后，助手才能继续。
          </p>
        ) : null}
        {turn.error ? (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {turn.error.message}
          </p>
        ) : null}
        <div className="mt-3 flex flex-col gap-3">
          {turn.steps.map((step) => (
            <section
              key={step.id}
              aria-label={`真实操作：${TOOL_LABELS[step.tool]}`}
            >
              <Card className="bg-background">
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-sm">
                      {TOOL_LABELS[step.tool]}
                    </CardTitle>
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      {step.status === 'running' ? (
                        <LoaderCircle className="size-3.5 animate-spin" />
                      ) : step.status === 'succeeded' ? (
                        <Check className="size-3.5 text-success-emphasis" />
                      ) : step.status === 'awaiting_confirmation' ? (
                        <span className="size-1.5 rounded-full bg-warning-emphasis" />
                      ) : (
                        <AlertCircle className="size-3.5 text-destructive" />
                      )}
                      {STEP_STATUS_LABELS[step.status]}
                    </span>
                  </div>
                  <CardDescription>{step.summary}</CardDescription>
                </CardHeader>
                <CardContent>
                  {step.error ? (
                    <p role="alert" className="mt-2 text-xs text-destructive">
                      {step.error.message}
                    </p>
                  ) : null}
                  <StepResult
                    step={step}
                    turn={turn}
                    job={job}
                    currentResume={currentResume}
                    allTurns={allTurns}
                    busy={busy}
                    onConfirm={onConfirm}
                    onOpenRun={onOpenRun}
                    onPractice={onPractice}
                    onPrepareCurrentQuestions={onPrepareCurrentQuestions}
                  />
                </CardContent>
              </Card>
            </section>
          ))}
        </div>
        <footer className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <span>
              {turn.status === 'cancelled'
                ? '本轮已停止，岗位会话仍可继续。'
                : TURN_STATUS_LABELS[turn.status]}
            </span>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px]">
              {turn.mode === 'offline' ? '规则演示' : '模型协作'}
            </span>
          </div>
          {turn.status === 'running' && isStartingConfirmedRun(turn) ? (
            <span className="text-xs text-muted-foreground">
              已确认，正在启动简历任务。
            </span>
          ) : turn.status === 'running' ? (
            <span className="inline-flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy !== null}
                onClick={() => onCancel(turn)}
              >
                {busy === 'cancel' ? '正在停止…' : '停止助手本轮'}
              </Button>
            </span>
          ) : null}
          {['failed', 'interrupted', 'outcome_unknown'].includes(
            turn.status
          ) ? (
            <div className="flex flex-col items-end gap-1">
              {turn.status === 'outcome_unknown' ? (
                <span className="max-w-sm text-right text-[11px] text-warning-emphasis">
                  之前的请求结果尚未确认；明确重试可能再次调用模型。
                </span>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy !== null}
                onClick={() => onRetry(turn)}
              >
                {busy === 'retry' ? '正在重试…' : '重试助手本轮'}
              </Button>
            </div>
          ) : null}
          {runExists ? (
            <span className="text-xs text-muted-foreground">
              停止助手不会中止已创建的定制任务。
            </span>
          ) : null}
        </footer>
      </JobChatMessage>
    </article>
  )
}

export function JobAssistantPanel({
  client,
  job,
  currentResume,
  messageDraft,
  pendingMessage,
  practiceSelection,
  onMessageDraftChange,
  onPendingMessageChange,
  onPracticeSelectionChange,
  onRefreshContext,
  onMessageSent,
  onOpenRun,
  onRunCreated,
}: JobAssistantPanelProps) {
  const [assistant, setAssistant] = useState<JobAssistantResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState<TurnAction>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const scopeGeneration = useRef(0)
  const requestGeneration = useRef(0)
  const mounted = useRef(false)
  const pendingMessageRef = useRef<JobAssistantPendingMessage | null>(
    pendingMessage
  )
  const pendingMessageChangeRef = useRef(onPendingMessageChange)
  const messageSentRef = useRef(onMessageSent)
  const autoOpenTurnId = useRef<string | null>(null)
  const reportedRunIds = useRef(new Set<string>())
  const assistantRef = useRef<JobAssistantResponse | null>(null)
  pendingMessageRef.current = pendingMessage
  pendingMessageChangeRef.current = onPendingMessageChange
  messageSentRef.current = onMessageSent
  const turn = latestTurn(assistant?.session ?? null)
  const turnIsRunning = turn?.status === 'running'
  const turnIsStartingRun = turn ? isStartingConfirmedRun(turn) : false
  const practiceQuestion = practiceSelection
    ? resolveInterviewQuestion(assistant?.session ?? null, practiceSelection)
    : null
  const practiceSourceIsCurrent = Boolean(
    practiceQuestion &&
      isQuestionSourceCurrent(practiceQuestion.sourceTurn, job, currentResume)
  )

  const commitAssistant = useCallback((next: JobAssistantResponse) => {
    assistantRef.current = next
    setAssistant(next)
  }, [])

  const reportRunReferences = useCallback(
    (value: JobAssistantResponse) => {
      for (const entry of value.session?.turns ?? []) {
        for (const step of entry.steps) {
          const result = step.result
          if (
            result?.kind !== 'run_reference' ||
            reportedRunIds.current.has(result.runId)
          ) {
            continue
          }
          reportedRunIds.current.add(result.runId)
          onRunCreated?.(result)
        }
      }
    },
    [onRunCreated]
  )

  const loadSession = useCallback(
    async (
      scope: number,
      showLoading: boolean
    ): Promise<JobAssistantResponse | null> => {
      const request = ++requestGeneration.current
      if (showLoading) setLoading(true)
      const result = await client.getJobAssistant(job.id)
      if (
        !mounted.current ||
        scopeGeneration.current !== scope ||
        requestGeneration.current !== request
      ) {
        return null
      }
      if (result.kind === 'error') {
        setLoadError(result.error.message)
        setLoading(false)
        return null
      }
      if (result.data.session && result.data.session.jobId !== job.id) {
        setLoadError('会话与当前岗位不匹配，已隐藏其内容。请重新读取。')
        setLoading(false)
        return null
      }
      const previousSessionId = assistantRef.current?.session?.id ?? null
      const nextSessionId = result.data.session?.id ?? null
      if (previousSessionId && previousSessionId !== nextSessionId) {
        pendingMessageRef.current = null
        pendingMessageChangeRef.current(null)
        setActionError(
          '岗位助手会话已在其他页面清除或重新创建。当前未发送的消息仍保留，请核对后再发送。'
        )
      }
      const pendingMessage = pendingMessageRef.current
      if (
        pendingMessage &&
        result.data.session?.turns.some(
          (turn) => turn.idempotencyKey === pendingMessage.idempotencyKey
        )
      ) {
        pendingMessageRef.current = null
        pendingMessageChangeRef.current(null)
        messageSentRef.current()
      }
      setLoadError('')
      setLoading(false)
      commitAssistant(result.data)
      reportRunReferences(result.data)
      return result.data
    },
    [client, job.id, commitAssistant, reportRunReferences]
  )

  useEffect(() => {
    mounted.current = true
    const scope = ++scopeGeneration.current
    assistantRef.current = null
    setAssistant(null)
    setLoadError('')
    void loadSession(scope, true)
    return () => {
      mounted.current = false
      scopeGeneration.current += 1
      requestGeneration.current += 1
    }
  }, [loadSession])

  useEffect(() => {
    if (!turnIsRunning || busy !== null || !assistant) return undefined
    let cancelled = false
    const scope = scopeGeneration.current
    let delay = 1_000
    const poll = async () => {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, delay)
      })
      if (cancelled || scope !== scopeGeneration.current) return
      const next = await loadSession(scope, false)
      if (cancelled || scope !== scopeGeneration.current) return
      if (next?.session?.turns.at(-1)?.status === 'running') {
        delay = Math.min(delay * 2, 8_000)
        void poll()
      } else if (
        !next &&
        assistantRef.current?.session?.turns.at(-1)?.status === 'running'
      ) {
        delay = Math.min(delay * 2, 8_000)
        void poll()
      }
    }
    void poll()
    return () => {
      cancelled = true
    }
  }, [turnIsRunning, busy, assistant, loadSession])

  useEffect(() => {
    if (!assistant || !autoOpenTurnId.current) return
    const expectedTurn = assistant.session?.turns.find(
      (entry) => entry.id === autoOpenTurnId.current
    )
    const reference = expectedTurn ? runReferenceOf(expectedTurn) : null
    if (!expectedTurn || !reference) return
    autoOpenTurnId.current = null
    onRunCreated?.(reference)
    onOpenRun(reference.runId, job.id)
  }, [assistant, job.id, onOpenRun, onRunCreated])

  const isCurrentScope = (scope: number): boolean =>
    mounted.current && scopeGeneration.current === scope

  const selectPracticeQuestion = (selection: JobAssistantAnswerSubmission) => {
    if (
      practiceSelection?.sourceTurnId === selection.sourceTurnId &&
      practiceSelection.questionId === selection.questionId
    ) {
      return
    }
    if (pendingMessage) {
      setActionError('上一条消息结果尚未确认，请先恢复原请求。')
      return
    }
    const source = resolveInterviewQuestion(
      assistant?.session ?? null,
      selection
    )
    if (!source) {
      setActionError('这道题已不在当前会话中，请重新准备面试问题。')
      return
    }
    if (!isQuestionSourceCurrent(source.sourceTurn, job, currentResume)) {
      setActionError('题目来源已更新，请按当前岗位和基础简历重新准备问题。')
      return
    }
    if (
      messageDraft.trim() &&
      !window.confirm('当前未发送的输入会被清空并切换到这道面试题，是否继续？')
    ) {
      return
    }
    if (messageDraft.trim()) onMessageDraftChange('')
    onPracticeSelectionChange(selection)
    setActionError('')
  }

  const prepareCurrentQuestions = () => {
    if (pendingMessage) {
      setActionError('上一条消息结果尚未确认，请先恢复原请求。')
      return
    }
    const prompt = '请按当前保存的岗位和基础简历重新准备面试问题。'
    if (
      messageDraft.trim() &&
      !window.confirm(
        '当前未发送的输入会被替换为重新准备问题的请求，是否继续？'
      )
    ) {
      return
    }
    onPracticeSelectionChange(null)
    onMessageDraftChange(prompt)
    setActionError('')
  }

  const leavePractice = () => {
    if (pendingMessage) {
      setActionError('上一条面试回答结果尚未确认，请先恢复原请求。')
      return
    }
    if (
      messageDraft.trim() &&
      !window.confirm(
        '面试回答尚未发送。返回普通对话会清空这段回答，是否继续？'
      )
    ) {
      return
    }
    if (messageDraft.trim()) onMessageDraftChange('')
    onPracticeSelectionChange(null)
    setActionError('')
  }

  const sendMessage = async () => {
    const content = messageDraft.trim()
    if (
      !content ||
      busy ||
      (turn && ['running', 'awaiting_confirmation'].includes(turn.status)) ||
      assistant?.session?.status === 'stopped'
    ) {
      return
    }
    if (practiceSelection && !practiceQuestion) {
      setActionError(
        '这道题已不在当前会话中，答案没有提交。请重新准备面试问题。'
      )
      return
    }
    if (practiceSelection && !practiceSourceIsCurrent) {
      setActionError(
        errorText({
          code: 'assistant_context_stale',
          message: '',
        })
      )
      void onRefreshContext()
      return
    }
    if (pendingMessage && pendingMessage.message !== content) {
      setActionError(
        '上一条消息的结果尚未确认。请先恢复原文重试，或重新读取会话。'
      )
      return
    }
    if (
      pendingMessage?.answerSubmission &&
      (!practiceSelection ||
        pendingMessage.answerSubmission.sourceTurnId !==
          practiceSelection.sourceTurnId ||
        pendingMessage.answerSubmission.questionId !==
          practiceSelection.questionId)
    ) {
      setActionError('这条未确认请求属于另一道题，请先恢复原请求。')
      return
    }
    const request =
      pendingMessage ??
      (() => {
        const idempotencyKey = createId()
        return idempotencyKey
          ? {
              idempotencyKey,
              message: content,
              expectedRevision: assistant?.session?.revision ?? 0,
              expectedSessionId: assistant?.session?.id ?? null,
              ...(practiceSelection
                ? { answerSubmission: practiceSelection }
                : {}),
            }
          : null
      })()
    if (!request) {
      setActionError(
        '当前浏览器无法安全创建消息编号，请在 HTTPS 或 localhost 页面重试。'
      )
      return
    }
    pendingMessageRef.current = request
    pendingMessageChangeRef.current(request)
    const scope = scopeGeneration.current
    requestGeneration.current += 1
    setBusy('send')
    setActionError('')
    try {
      const result = await client.sendJobAssistantMessage(job.id, {
        idempotencyKey: request.idempotencyKey,
        message: request.message,
        expectedRevision: request.expectedRevision,
        expectedSessionId: request.expectedSessionId,
        ...(request.answerSubmission
          ? { answerSubmission: request.answerSubmission }
          : {}),
      })
      if (!isCurrentScope(scope)) return
      if (result.kind === 'error') {
        setActionError(errorText(result.error))
        const uncertain =
          !result.error.status ||
          result.error.status >= 500 ||
          result.error.code === 'network_error' ||
          result.error.code === 'timeout'
        if (
          !uncertain &&
          !['assistant_session_conflict', 'assistant_session_deleted'].includes(
            result.error.code
          )
        ) {
          pendingMessageRef.current = null
          pendingMessageChangeRef.current(null)
        }
        if (RELOAD_SESSION_ERROR_CODES.has(result.error.code)) {
          void loadSession(scope, false)
        }
        if (result.error.code === 'assistant_context_stale') {
          void onRefreshContext()
        }
        return
      }
      pendingMessageRef.current = null
      pendingMessageChangeRef.current(null)
      messageSentRef.current()
      commitAssistant(result.data)
      reportRunReferences(result.data)
    } catch {
      if (isCurrentScope(scope)) {
        setActionError('没有收到确认。输入仍保留；重试会复用本次消息编号。')
      }
    } finally {
      if (isCurrentScope(scope)) setBusy(null)
    }
  }

  const retryTurn = async (target: JobAssistantTurn) => {
    const session = assistant?.session
    if (!session || busy) return
    const scope = scopeGeneration.current
    requestGeneration.current += 1
    setBusy('retry')
    setActionError('')
    try {
      const result = await client.retryJobAssistantTurn(job.id, target.id, {
        expectedSessionId: session.id,
        expectedRevision: session.revision,
      })
      if (!isCurrentScope(scope)) return
      if (result.kind === 'error') {
        setActionError(errorText(result.error))
        if (RELOAD_SESSION_ERROR_CODES.has(result.error.code)) {
          void loadSession(scope, false)
        }
        return
      }
      commitAssistant(result.data)
      reportRunReferences(result.data)
    } catch {
      if (isCurrentScope(scope)) {
        setActionError('没有收到重试结果。会话仍保留，可以重新读取后继续。')
      }
    } finally {
      if (isCurrentScope(scope)) setBusy(null)
    }
  }

  const cancelTurn = async (target: JobAssistantTurn) => {
    const session = assistant?.session
    if (!session || busy) return
    const scope = scopeGeneration.current
    requestGeneration.current += 1
    setBusy('cancel')
    setActionError('')
    try {
      const result = await client.cancelJobAssistantTurn(job.id, target.id, {
        expectedSessionId: session.id,
        expectedRevision: session.revision,
      })
      if (!isCurrentScope(scope)) return
      if (result.kind === 'error') {
        setActionError(errorText(result.error))
        if (RELOAD_SESSION_ERROR_CODES.has(result.error.code)) {
          void loadSession(scope, false)
        }
        return
      }
      commitAssistant(result.data)
    } catch {
      if (isCurrentScope(scope)) {
        setActionError('没有收到停止结果。助手会话仍保留，请重新读取状态。')
      }
    } finally {
      if (isCurrentScope(scope)) setBusy(null)
    }
  }

  const confirmProposal = async (
    decision: 'approve' | 'reject',
    target: JobAssistantTurn
  ) => {
    const session = assistant?.session
    if (!session || busy) return
    const scope = scopeGeneration.current
    if (decision === 'approve') autoOpenTurnId.current = target.id
    requestGeneration.current += 1
    setBusy('confirm')
    setActionError('')
    try {
      const result = await client.confirmJobAssistantTurn(job.id, target.id, {
        expectedSessionId: session.id,
        expectedRevision: session.revision,
        decision,
      })
      if (!isCurrentScope(scope)) return
      if (result.kind === 'error') {
        if (autoOpenTurnId.current === target.id) {
          autoOpenTurnId.current = null
        }
        setActionError(errorText(result.error))
        if (RELOAD_SESSION_ERROR_CODES.has(result.error.code)) {
          void loadSession(scope, false)
        }
        return
      }
      commitAssistant(result.data)
      reportRunReferences(result.data)
      if (decision === 'approve') {
        const reference = result.data.session?.turns
          .find((entry) => entry.id === target.id)
          ?.steps.map((step) => step.result)
          .find((value) => value?.kind === 'run_reference')
        if (reference?.kind === 'run_reference') {
          autoOpenTurnId.current = null
          onOpenRun(reference.runId, job.id)
        }
      }
    } catch {
      if (isCurrentScope(scope)) {
        setActionError('没有收到确认结果。请重新读取会话，确认后再重试。')
      }
    } finally {
      if (isCurrentScope(scope)) setBusy(null)
    }
  }

  const deleteSession = async () => {
    const session = assistant?.session
    if (!session || busy) return
    const scope = scopeGeneration.current
    requestGeneration.current += 1
    setBusy('delete')
    setActionError('')
    try {
      const result = await client.deleteJobAssistant(job.id, {
        expectedSessionId: session.id,
        expectedRevision: session.revision,
        confirmed: true,
      })
      if (!isCurrentScope(scope)) return
      if (result.kind === 'error') {
        setActionError(errorText(result.error))
        if (RELOAD_SESSION_ERROR_CODES.has(result.error.code)) {
          void loadSession(scope, false)
        }
        return
      }
      autoOpenTurnId.current = null
      pendingMessageRef.current = null
      assistantRef.current = { session: null, mode: assistant.mode }
      setAssistant({ session: null, mode: assistant.mode })
      setDeleteOpen(false)
    } catch {
      if (isCurrentScope(scope)) {
        setActionError('会话删除结果尚未确认，请重新读取后再试。')
      }
    } finally {
      if (isCurrentScope(scope)) setBusy(null)
    }
  }

  const latest = latestTurn(assistant?.session ?? null)
  const pendingMatchesPractice =
    !pendingMessage ||
    (Boolean(pendingMessage.answerSubmission) === Boolean(practiceSelection) &&
      (!pendingMessage.answerSubmission ||
        (pendingMessage.answerSubmission.sourceTurnId ===
          practiceSelection?.sourceTurnId &&
          pendingMessage.answerSubmission.questionId ===
            practiceSelection?.questionId)))
  const canSend =
    messageDraft.trim().length > 0 &&
    busy === null &&
    !loading &&
    loadError.length === 0 &&
    pendingMatchesPractice &&
    (!practiceSelection ||
      Boolean(practiceQuestion && practiceSourceIsCurrent)) &&
    assistant?.session?.status !== 'stopped' &&
    (!pendingMessage || pendingMessage.message === messageDraft.trim()) &&
    (!latest ||
      !['running', 'awaiting_confirmation', 'outcome_unknown'].includes(
        latest.status
      ))

  return (
    <section
      aria-label="岗位助手"
      className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-background"
    >
      <header className="flex min-h-20 shrink-0 flex-wrap items-center justify-between gap-3 border-b p-4">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar className="size-10">
            <AvatarFallback>
              <Bot className="size-5" />
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <h3 className="truncate font-semibold">岗位助手</h3>
            <p className="text-xs text-muted-foreground">
              {assistant?.mode === 'offline'
                ? '规则演示'
                : '围绕这个岗位和已保存经历协作'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className="text-foreground"
            aria-label="重新读取岗位助手"
            disabled={loading || busy !== null}
            onClick={() => void loadSession(scopeGeneration.current, true)}
          >
            <RefreshCw className={cx('size-4', loading && 'animate-spin')} />
          </Button>
          {assistant?.session ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="text-foreground"
              disabled={
                busy !== null ||
                turnIsRunning ||
                latest?.status === 'awaiting_confirmation'
              }
              title={
                turnIsRunning || latest?.status === 'awaiting_confirmation'
                  ? '请先停止或完成当前操作'
                  : undefined
              }
              onClick={() => {
                setActionError('')
                setDeleteOpen(true)
              }}
            >
              <Trash2 className="size-3.5" />
              清除岗位对话
            </Button>
          ) : null}
        </div>
      </header>

      {assistant?.mode === 'offline' ? (
        <p className="shrink-0 border-b border-warning-emphasis/20 bg-warning-subtle px-4 py-2 text-xs text-warning-emphasis sm:px-5">
          规则演示：当前服务没有调用在线模型，结果仅用于验证流程。
        </p>
      ) : null}

      <section
        aria-label="岗位助手会话"
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4"
      >
        {loading ? (
          <output className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            正在读取岗位会话…
          </output>
        ) : loadError ? (
          <div
            role="alert"
            className="rounded-xl border border-destructive/25 bg-destructive/5 p-4"
          >
            <p className="text-sm text-destructive">
              会话暂时无法读取：{loadError}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="mt-3"
              onClick={() => void loadSession(scopeGeneration.current, true)}
            >
              重试读取
            </Button>
          </div>
        ) : assistant?.session?.turns.length ? (
          assistant.session.turns.map((entry) => (
            <AssistantTurnCard
              key={entry.id}
              turn={entry}
              job={job}
              currentResume={currentResume}
              allTurns={assistant.session?.turns ?? []}
              busy={busy}
              onRetry={(target) => void retryTurn(target)}
              onCancel={(target) => void cancelTurn(target)}
              onConfirm={(decision, target) =>
                void confirmProposal(decision, target)
              }
              onOpenRun={onOpenRun}
              onPractice={selectPracticeQuestion}
              onPrepareCurrentQuestions={prepareCurrentQuestions}
            />
          ))
        ) : assistant?.session?.status === 'stopped' ? (
          <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-border px-5 py-8 text-center">
            <p className="text-sm font-medium text-foreground">
              这个岗位助手会话已停止。
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              清除会话后可以重新开始；岗位和已有定制结果会保留。
            </p>
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center px-5 py-8 text-center">
            <span className="flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <MessageSquareText className="size-5" />
            </span>
            <p className="mt-3 text-sm font-medium text-foreground">
              你想先了解或准备什么？
            </p>
            <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
              助手会根据你的目标选择岗位分析、经历匹配、面试准备或定制简历。生成简历前会先让你确认。
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {[
                '分析岗位要求',
                '看看我的经历哪里匹配或待补充',
                '准备面试问题',
                '为这个岗位生成定制简历',
              ].map((prompt) => (
                <Button
                  key={prompt}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onMessageDraftChange(prompt)}
                >
                  {prompt}
                </Button>
              ))}
            </div>
          </div>
        )}
      </section>

      {actionError ? (
        <p
          role="alert"
          className="mx-4 mb-2 shrink-0 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-sm text-destructive sm:mx-5"
        >
          {actionError}
        </p>
      ) : null}

      {turnIsRunning && !turnIsStartingRun ? (
        <p className="shrink-0 px-4 pb-2 text-xs text-muted-foreground sm:px-5">
          停止助手本轮不会取消已创建的独立定制任务。
        </p>
      ) : null}
      {practiceSelection ? (
        <section
          aria-label="当前面试练习"
          className="mx-4 mb-2 flex shrink-0 flex-wrap items-start justify-between gap-3 rounded-lg border bg-muted p-3"
        >
          <div className="min-w-0 flex-1">
            {loading ? (
              <p className="text-xs text-muted-foreground">正在读取题目来源…</p>
            ) : practiceQuestion ? (
              <>
                <p className="text-xs font-medium text-foreground">
                  正在练习：{practiceQuestion.question.question}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  岗位第 {practiceQuestion.sourceTurn.jobRevision} 版 ·
                  基础简历第{' '}
                  {practiceQuestion.sourceTurn.resumeRevision ?? '未知'} 版
                </p>
                {!practiceSourceIsCurrent ? (
                  <p className="mt-1 text-xs text-warning-emphasis">
                    题目来源已更新。旧题仍可回看，但不能按新资料直接批改。
                  </p>
                ) : null}
              </>
            ) : (
              <p className="text-xs text-warning-emphasis">
                这道题已不在当前会话中，答案不会作为普通对话发送。
              </p>
            )}
            {practiceQuestion && !practiceSourceIsCurrent ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={prepareCurrentQuestions}
              >
                重新准备当前版本的问题
              </Button>
            ) : null}
            {!practiceQuestion && !loading ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={prepareCurrentQuestions}
              >
                重新准备当前版本的问题
              </Button>
            ) : null}
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="shrink-0 text-foreground"
            disabled={Boolean(pendingMessage)}
            onClick={leavePractice}
          >
            返回普通对话
          </Button>
        </section>
      ) : null}
      <form
        className="shrink-0 border-t p-4"
        onSubmit={(event) => {
          event.preventDefault()
          void sendMessage()
        }}
      >
        <div className="flex items-end gap-2">
          <InputGroup className="min-w-0 flex-1">
            <InputGroupTextarea
              aria-label={
                practiceSelection ? '面试题目回答' : '发给岗位助手的消息'
              }
              value={messageDraft}
              onChange={(event) => onMessageDraftChange(event.target.value)}
              disabled={
                loading ||
                Boolean(loadError) ||
                busy !== null ||
                turnIsRunning ||
                turn?.status === 'awaiting_confirmation' ||
                Boolean(pendingMessage) ||
                assistant?.session?.status === 'stopped'
              }
              rows={1}
              maxLength={4_000}
              placeholder={
                practiceSelection
                  ? '围绕这道题写下你的回答…'
                  : '描述你希望针对这个岗位做什么…'
              }
              className="max-h-[120px] min-h-[40px] resize-none"
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault()
                  void sendMessage()
                }
              }}
            />
          </InputGroup>
          <Button
            type="submit"
            size="sm"
            aria-label={practiceSelection ? '提交面试回答' : '发送给岗位助手'}
            disabled={!canSend}
            className="shrink-0 gap-1.5"
          >
            {busy === 'send'
              ? practiceSelection
                ? '正在提交…'
                : '正在发送…'
              : pendingMessage
                ? practiceSelection
                  ? '重试提交面试回答'
                  : '重试发送'
                : practiceSelection
                  ? '提交回答'
                  : '发送'}
            <Send className="size-3.5" />
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {practiceSelection
            ? '提交后回答和反馈会保存在此岗位的会话中。'
            : '对话会保存，刷新后可以继续。'}
        </p>
      </form>

      <AlertDialog
        open={deleteOpen}
        onOpenChange={(open) => {
          if (busy !== 'delete') setDeleteOpen(open)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>清除这个岗位的助手会话？</AlertDialogTitle>
            <AlertDialogDescription>
              只清除该岗位助手的消息和步骤记录，不会删除岗位、基础简历或已生成的定制结果。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {actionError ? (
            <p
              role="alert"
              className="rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            >
              {actionError}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy === 'delete'}>
              保留会话
            </AlertDialogCancel>
            <AlertDialogAction
              type="button"
              variant="destructive"
              disabled={busy === 'delete'}
              onClick={() => void deleteSession()}
            >
              {busy === 'delete' ? '正在清除…' : '清除会话'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
