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

// Page composition adapted from ShadcnStore (MIT), Copyright (c) 2025 ShadcnStore.
// Pinned source: 866423741fa4b62d5e9427603cb2174aedf00f80; mail and tasks pages.
'use client'

import {
  ArrowUpRight,
  BriefcaseBusiness,
  CalendarDays,
  CircleAlert,
  ExternalLink,
  FileText,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  JobAssistantPanel,
  type JobAssistantPendingMessage,
} from '@/components/jobs/job-assistant'
import { JobMailPanels } from '@/components/jobs/shadcnstore-layout'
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
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import type { AgentApiClient } from '@/lib/api/client'
import type {
  JobAssistantAnswerSubmission,
  JobAssistantRunReference,
  JobFields,
  JobRecord,
  JobRunSummary,
  JobStatus,
  StartJobRunRequest,
  StartJobRunResponse,
  StudentResumeDocument,
  TailorPreferences,
} from '@/lib/api/types'
import { cx } from '@/lib/cx'

const JOB_STATUS_OPTIONS: Array<{ value: JobStatus; label: string }> = [
  { value: 'saved', label: '已收藏' },
  { value: 'preparing', label: '准备申请' },
  { value: 'applied', label: '已投递' },
  { value: 'interview', label: '面试中' },
  { value: 'offer', label: '已获 Offer' },
  { value: 'rejected', label: '未通过' },
  { value: 'withdrawn', label: '已撤回' },
]

const RUN_STATUS_LABELS: Record<string, string> = {
  queued: '等待开始',
  ingesting_inputs: '准备材料',
  normalizing_candidate: '整理经历',
  analyzing_jd: '分析岗位',
  matching_evidence: '匹配经历',
  drafting: '准备简历',
  validating: '检查内容',
  rendering: '生成文件',
  needs_input: '等待你补充',
  completed: '已完成',
  failed: '未完成',
}

const STATUS_TONES: Record<JobStatus, string> = {
  saved: 'bg-muted text-muted-foreground',
  preparing: 'bg-warning-subtle text-warning-emphasis',
  applied: 'bg-primary/10 text-primary',
  interview: 'bg-accent text-accent-foreground',
  offer: 'bg-success-subtle text-success-emphasis',
  rejected: 'bg-muted text-muted-foreground',
  withdrawn: 'bg-muted text-muted-foreground',
}

const EMPTY_JOB = (): JobFields => ({
  title: '',
  company: '',
  location: '',
  sourceUrl: '',
  jobDescription: '',
  status: 'saved',
  notes: '',
  appliedOn: null,
  nextActionOn: null,
})

type JobClient = Pick<
  AgentApiClient,
  | 'getJobs'
  | 'getJob'
  | 'createJob'
  | 'updateJob'
  | 'deleteJob'
  | 'getCurrentStudentResume'
  | 'startJobRun'
  | 'retryJobRun'
  | 'getJobAssistant'
  | 'sendJobAssistantMessage'
  | 'retryJobAssistantTurn'
  | 'cancelJobAssistantTurn'
  | 'confirmJobAssistantTurn'
  | 'deleteJobAssistant'
>

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'error'; message: string; unsupported?: boolean }

type ResumeState =
  | { kind: 'loading' }
  | { kind: 'found'; document: StudentResumeDocument }
  | { kind: 'missing' }
  | { kind: 'error'; message: string }

type JobEditor =
  | { kind: 'create'; id: string; initial: JobFields }
  | { kind: 'edit'; job: JobRecord; initial: JobFields }

interface PendingCreate {
  id: string
  fields: JobFields
}

interface PendingStart {
  jobId: string
  request: StartJobRunRequest
}

type JobDetailTab = 'details' | 'assistant'

export interface JobWorkspaceProps {
  client: JobClient
  runPreferences: TailorPreferences | null
  initialSelectedJobId?: string | null
  initialTab?: 'details' | 'assistant'
  onRunsObserved?: (runs: JobRunHistoryEntry[]) => void
  onOpenRun: (runId: string, jobId: string, tab: JobDetailTab) => void
  onGoToResume: () => void
  onUnsavedChange?: (dirty: boolean) => void
}

export interface JobRunHistoryEntry {
  title: string
  company: string
  run: JobRunSummary
}

function clientId(): string | null {
  try {
    return globalThis.crypto.randomUUID()
  } catch {
    // RFC 4122 v4 fallback for browsers without randomUUID().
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

function errorMessage(error: {
  code: string
  message: string
  details?: Array<{ message: string }>
}): string {
  if (error.code === 'job_limit_reached') {
    return '岗位收藏已达到数量上限。删除已不需要的岗位后，可以继续收藏。'
  }
  if (error.code === 'job_run_limit_reached') {
    return '这条岗位已达到定制数量上限，已有结果仍可查看和导出。'
  }
  if (error.code === 'job_run_start_pending') {
    return '这份定制正在等待恢复，请在岗位详情中继续生成。'
  }
  const details = error.details?.map((detail) => detail.message).filter(Boolean)
  if (details?.length)
    return `${error.message} ${[...new Set(details)].join('；')}`
  return error.message || '操作暂时未完成，请保留修改后重试。'
}

function fieldsOf(job: JobRecord): JobFields {
  return {
    title: job.title,
    company: job.company,
    location: job.location,
    sourceUrl: job.sourceUrl,
    jobDescription: job.jobDescription,
    status: job.status,
    notes: job.notes,
    appliedOn: job.appliedOn,
    nextActionOn: job.nextActionOn,
  }
}

function sameFields(left: JobFields, right: JobFields): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function displayDate(value: string | null | undefined): string {
  if (!value) return ''
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? (() => {
        const [year, month, day] = value.split('-').map(Number)
        return new Date(year ?? 0, (month ?? 1) - 1, day ?? 1)
      })()
    : new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

function displayDateTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function safeSourceUrl(value: string): string | null {
  try {
    const url = new URL(value)
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.username.length > 0 ||
      url.password.length > 0
    ) {
      return null
    }
    return url.toString()
  } catch {
    return null
  }
}

function isUncertainWrite(error: { status?: number; code: string }): boolean {
  return (
    !error.status ||
    error.status >= 500 ||
    error.code === 'network_error' ||
    error.code === 'timeout'
  )
}

function JobStatusBadge({ status }: { status: JobStatus }) {
  const label = JOB_STATUS_OPTIONS.find(
    (option) => option.value === status
  )?.label
  return (
    <Badge variant="secondary" className={cx('text-xs', STATUS_TONES[status])}>
      {label ?? '已收藏'}
    </Badge>
  )
}

function JobField({
  label,
  id,
  required,
  children,
}: {
  label: string
  id: string
  required?: boolean
  children: React.ReactNode
}) {
  return (
    <Field className="min-w-0">
      <FieldLabel htmlFor={id}>
        {label}
        {required ? <span className="ml-1 text-destructive">*</span> : null}
      </FieldLabel>
      {children}
    </Field>
  )
}

function JobEditorDialog({
  editor,
  fields,
  saving,
  error,
  conflict,
  uncertainCreate,
  onFieldsChange,
  onOpenChange,
  onSave,
  onRetryCreate,
  onRefreshCreate,
  onReloadConflict,
}: {
  editor: JobEditor | null
  fields: JobFields
  saving: boolean
  error: string
  conflict: boolean
  uncertainCreate: boolean
  onFieldsChange: (fields: JobFields) => void
  onOpenChange: (open: boolean) => void
  onSave: () => void
  onRetryCreate: () => void
  onRefreshCreate: () => void
  onReloadConflict: () => void
}) {
  const creating = editor?.kind === 'create'
  const disabled = saving || uncertainCreate
  const update = <K extends keyof JobFields>(key: K, value: JobFields[K]) => {
    onFieldsChange({ ...fields, [key]: value })
  }

  return (
    <Dialog open={editor !== null} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-[600px]"
        showCloseButton={!saving}
      >
        <DialogHeader>
          <DialogTitle>
            {creating ? '收藏一个岗位' : '编辑岗位信息'}
          </DialogTitle>
          <DialogDescription>
            保存岗位说明后，可以随时从这条记录发起简历匹配与定制。
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <JobField label="岗位名称" id="job-title" required>
            <Input
              id="job-title"
              value={fields.title}
              maxLength={200}
              disabled={disabled}
              required
              onChange={(event) => update('title', event.target.value)}
              placeholder="例如：前端开发实习生"
            />
          </JobField>
          <JobField label="公司" id="job-company">
            <Input
              id="job-company"
              value={fields.company}
              maxLength={200}
              disabled={disabled}
              onChange={(event) => update('company', event.target.value)}
              placeholder="公司名称"
            />
          </JobField>
          <JobField label="工作地点" id="job-location">
            <Input
              id="job-location"
              value={fields.location}
              maxLength={200}
              disabled={disabled}
              onChange={(event) => update('location', event.target.value)}
              placeholder="城市或远程"
            />
          </JobField>
          <JobField label="岗位来源链接" id="job-source-url">
            <Input
              id="job-source-url"
              type="url"
              value={fields.sourceUrl}
              maxLength={2048}
              disabled={disabled}
              onChange={(event) => update('sourceUrl', event.target.value)}
              placeholder="https://…"
            />
          </JobField>
          <div className="sm:col-span-2">
            <JobField label="岗位说明" id="job-description">
              <Textarea
                id="job-description"
                value={fields.jobDescription}
                maxLength={30_000}
                disabled={disabled}
                rows={9}
                onChange={(event) =>
                  update('jobDescription', event.target.value)
                }
                placeholder="粘贴岗位职责与任职要求，后续匹配会以这份已保存内容为准。"
              />
            </JobField>
          </div>
          <JobField label="投递阶段" id="job-status">
            <Select
              items={JOB_STATUS_OPTIONS}
              value={fields.status}
              disabled={disabled}
              onValueChange={(value) =>
                value !== null && update('status', value)
              }
            >
              <SelectTrigger id="job-status" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {JOB_STATUS_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </JobField>
          <JobField label="投递日期" id="job-applied-on">
            <Input
              id="job-applied-on"
              type="date"
              value={fields.appliedOn ?? ''}
              disabled={disabled}
              onChange={(event) =>
                update('appliedOn', event.target.value || null)
              }
            />
          </JobField>
          <JobField label="下次跟进日期" id="job-next-action-on">
            <Input
              id="job-next-action-on"
              type="date"
              value={fields.nextActionOn ?? ''}
              disabled={disabled}
              onChange={(event) =>
                update('nextActionOn', event.target.value || null)
              }
            />
          </JobField>
          <div className="sm:col-span-2">
            <JobField label="备注" id="job-notes">
              <Textarea
                id="job-notes"
                value={fields.notes}
                maxLength={5000}
                disabled={disabled}
                rows={3}
                onChange={(event) => update('notes', event.target.value)}
                placeholder="记录联系人、准备事项或面试后的跟进内容。"
              />
            </JobField>
          </div>
          {error ? (
            <div
              role="alert"
              className="sm:col-span-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm text-destructive"
            >
              <p>{error}</p>
              {conflict && !creating ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  onClick={onReloadConflict}
                >
                  重新读取服务器版本
                </Button>
              ) : null}
              {creating && uncertainCreate ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={saving}
                    onClick={onRetryCreate}
                  >
                    {saving ? '正在确认…' : '用相同内容重试'}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={saving}
                    onClick={onRefreshCreate}
                  >
                    刷新列表核对
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button
            type="button"
            disabled={disabled}
            onClick={uncertainCreate ? onRetryCreate : onSave}
          >
            {saving
              ? '正在保存…'
              : uncertainCreate
                ? '重试保存'
                : creating
                  ? '保存岗位'
                  : '保存修改'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function JobWorkspace({
  client,
  runPreferences,
  initialSelectedJobId = null,
  initialTab = 'details',
  onRunsObserved,
  onOpenRun,
  onGoToResume,
  onUnsavedChange,
}: JobWorkspaceProps) {
  const [jobs, setJobs] = useState<JobRecord[]>([])
  const [selectedJobId, setSelectedJobId] = useState<string | null>(
    initialSelectedJobId
  )
  const [detailTab, setDetailTab] = useState<JobDetailTab>(initialTab)
  const [assistantDrafts, setAssistantDrafts] = useState<
    Record<string, string>
  >({})
  const [pendingAssistantMessages, setPendingAssistantMessages] = useState<
    Record<string, JobAssistantPendingMessage | undefined>
  >({})
  const [assistantPracticeSelections, setAssistantPracticeSelections] =
    useState<Record<string, JobAssistantAnswerSubmission | undefined>>({})
  const [loadState, setLoadState] = useState<LoadState>({ kind: 'loading' })
  const [resumeState, setResumeState] = useState<ResumeState>({
    kind: 'loading',
  })
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<JobStatus | 'all'>('all')
  const [editor, setEditor] = useState<JobEditor | null>(null)
  const [fields, setFields] = useState<JobFields>(EMPTY_JOB)
  const [saving, setSaving] = useState(false)
  const [editorError, setEditorError] = useState('')
  const [editorConflict, setEditorConflict] = useState(false)
  const [pendingCreate, setPendingCreate] = useState<PendingCreate | null>(null)
  const [deletingJob, setDeletingJob] = useState<JobRecord | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [actionError, setActionError] = useState('')
  const [actionNotice, setActionNotice] = useState('')
  const [pendingStart, setPendingStart] = useState<PendingStart | null>(null)
  const [startingJobId, setStartingJobId] = useState<string | null>(null)
  const [retryingRunId, setRetryingRunId] = useState<string | null>(null)
  const jobsGeneration = useRef(0)
  const resumeGeneration = useRef(0)
  const lifecycleGeneration = useRef(0)
  const mounted = useRef(false)
  const selectedJob = jobs.find((job) => job.id === selectedJobId) ?? null
  const selectedJobSourceUrl = selectedJob
    ? safeSourceUrl(selectedJob.sourceUrl)
    : null
  const editorDirty = editor !== null && !sameFields(fields, editor.initial)
  const hasUnsentAssistantDraft = Object.values(assistantDrafts).some((draft) =>
    draft.trim()
  )
  const rememberAssistantRun = useCallback(
    (reference: JobAssistantRunReference) => {
      if (!selectedJob) return
      const currentRun = selectedJob.runs.find(
        (run) => run.runId === reference.runId
      )
      onRunsObserved?.([
        {
          title: selectedJob.title,
          company: selectedJob.company,
          run: currentRun ?? {
            runId: reference.runId,
            state: 'started',
            runStatus: reference.runStatus,
            createdAt: reference.createdAt,
            resumeId: reference.resumeId,
            resumeRevision: reference.resumeRevision,
            jobRevision: reference.jobRevision,
          },
        },
      ])
    },
    [onRunsObserved, selectedJob]
  )

  useEffect(() => {
    onUnsavedChange?.(editorDirty || hasUnsentAssistantDraft)
  }, [editorDirty, hasUnsentAssistantDraft, onUnsavedChange])

  const refreshJobs = useCallback(async (): Promise<JobRecord[] | null> => {
    const generation = ++jobsGeneration.current
    setLoadState({ kind: 'loading' })
    const result = await client.getJobs()
    if (generation !== jobsGeneration.current) return null
    if (result.kind === 'error') {
      setLoadState({
        kind: 'error',
        message: result.error.message,
        unsupported: result.error.status === 404,
      })
      return null
    }
    const nextJobs = result.data.jobs
    const observedRuns = nextJobs
      .flatMap((job) =>
        job.runs
          .filter((run) => run.state !== 'pending')
          .map((run) => ({ title: job.title, company: job.company, run }))
      )
      .sort((left, right) =>
        right.run.createdAt.localeCompare(left.run.createdAt)
      )
      .slice(0, 50)
    onRunsObserved?.(observedRuns)
    setJobs(nextJobs)
    setSelectedJobId((current) =>
      current && nextJobs.some((job) => job.id === current)
        ? current
        : (nextJobs[0]?.id ?? null)
    )
    setLoadState({ kind: 'ready' })
    return nextJobs
  }, [client, onRunsObserved])

  const refreshResume = useCallback(async () => {
    const generation = ++resumeGeneration.current
    setResumeState({ kind: 'loading' })
    const result = await client.getCurrentStudentResume()
    if (generation !== resumeGeneration.current) return
    if (result.kind === 'error') {
      setResumeState({ kind: 'error', message: result.error.message })
      return
    }
    setResumeState(
      result.data
        ? { kind: 'found', document: result.data }
        : { kind: 'missing' }
    )
  }, [client])

  useEffect(() => {
    mounted.current = true
    const generation = ++lifecycleGeneration.current
    void refreshJobs()
    void refreshResume()
    return () => {
      mounted.current = false
      lifecycleGeneration.current = generation + 1
      jobsGeneration.current += 1
      resumeGeneration.current += 1
    }
  }, [refreshJobs, refreshResume])

  const filteredJobs = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase('zh-CN')
    return jobs.filter((job) => {
      if (statusFilter !== 'all' && job.status !== statusFilter) return false
      if (!normalizedQuery) return true
      return [
        job.title,
        job.company,
        job.location,
        job.notes,
        job.jobDescription,
      ]
        .join('\n')
        .toLocaleLowerCase('zh-CN')
        .includes(normalizedQuery)
    })
  }, [jobs, query, statusFilter])

  const openCreate = () => {
    const id = clientId()
    if (!id) {
      setActionError(
        '当前浏览器无法安全生成岗位编号，请在 HTTPS 或 localhost 页面重试。'
      )
      return
    }
    const initial = EMPTY_JOB()
    setEditor({ kind: 'create', id, initial })
    setFields(initial)
    setPendingCreate(null)
    setEditorError('')
    setEditorConflict(false)
  }

  const openEdit = (job: JobRecord) => {
    const initial = fieldsOf(job)
    setEditor({ kind: 'edit', job, initial })
    setFields(initial)
    setPendingCreate(null)
    setEditorError('')
    setEditorConflict(false)
  }

  const selectJob = (jobId: string) => {
    if (jobId === selectedJobId) return
    const currentDraft = selectedJobId
      ? (assistantDrafts[selectedJobId] ?? '')
      : ''
    if (
      currentDraft.trim() &&
      !window.confirm('这条消息还没有发送。切换岗位会丢弃这段输入，是否继续？')
    ) {
      return
    }
    if (currentDraft.trim() && selectedJobId) {
      setAssistantDrafts((current) => ({ ...current, [selectedJobId]: '' }))
      setPendingAssistantMessages((current) => ({
        ...current,
        [selectedJobId]: undefined,
      }))
    }
    setSelectedJobId(jobId)
    setActionError('')
    setActionNotice('')
  }

  const updateAssistantDraft = (jobId: string, draft: string) => {
    setAssistantDrafts((current) => ({ ...current, [jobId]: draft }))
  }

  const assistantMessageSent = useCallback(() => {
    if (!selectedJobId) return
    setAssistantDrafts((current) => ({ ...current, [selectedJobId]: '' }))
    setPendingAssistantMessages((current) => ({
      ...current,
      [selectedJobId]: undefined,
    }))
  }, [selectedJobId])

  const clearAssistantDraft = (jobId: string) => {
    setAssistantDrafts((current) => ({ ...current, [jobId]: '' }))
    setPendingAssistantMessages((current) => ({
      ...current,
      [jobId]: undefined,
    }))
  }

  const requestDeleteJob = (job: JobRecord) => {
    const unsent = assistantDrafts[job.id] ?? ''
    if (
      unsent.trim() &&
      !window.confirm(
        '这条岗位助手消息还没有发送。继续删除将放弃这段输入，是否继续？'
      )
    ) {
      return
    }
    if (unsent.trim()) clearAssistantDraft(job.id)
    setDeletingJob(job)
  }

  const closeEditor = () => {
    if (saving) return
    if (
      editorDirty &&
      !window.confirm('岗位信息尚未保存。关闭后会放弃当前修改，是否继续？')
    ) {
      return
    }
    setEditor(null)
    setEditorError('')
    setEditorConflict(false)
    setPendingCreate(null)
  }

  const completeSave = (job: JobRecord) => {
    setJobs((current) => [job, ...current.filter((item) => item.id !== job.id)])
    setSelectedJobId(job.id)
    setEditor(null)
    setEditorError('')
    setEditorConflict(false)
    setPendingCreate(null)
    setActionError('')
    setActionNotice('岗位信息已保存。')
  }

  const saveJob = async (snapshot = fields) => {
    if (!editor || saving) return
    if (!snapshot.title.trim()) {
      setEditorError('请填写岗位名称。')
      return
    }
    setSaving(true)
    setEditorError('')
    setEditorConflict(false)
    try {
      if (editor.kind === 'create') {
        const result = await client.createJob({ id: editor.id, job: snapshot })
        if (result.kind === 'error') {
          if (
            isUncertainWrite(result.error) ||
            result.error.code === 'job_id_conflict'
          ) {
            setPendingCreate({ id: editor.id, fields: snapshot })
            setEditorError(
              '暂时无法确认保存结果。你的岗位内容仍保留；请用相同内容重试，或刷新列表核对。'
            )
          } else {
            setEditorError(errorMessage(result.error))
          }
          return
        }
        completeSave(result.data.job)
        return
      }

      const result = await client.updateJob(editor.job.id, {
        expectedRevision: editor.job.revision,
        job: snapshot,
      })
      if (result.kind === 'error') {
        setEditorError(
          result.error.code === 'job_revision_conflict'
            ? '岗位已在其他页面更新。你的修改仍保留在此处。'
            : errorMessage(result.error)
        )
        setEditorConflict(result.error.code === 'job_revision_conflict')
        return
      }
      completeSave(result.data.job)
    } catch {
      if (editor.kind === 'create') {
        setPendingCreate({ id: editor.id, fields: snapshot })
        setEditorError(
          '暂时无法确认保存结果。你的岗位内容仍保留；请用相同内容重试，或刷新列表核对。'
        )
      } else {
        setEditorError('保存暂时未完成。你的修改仍保留在此处，请重试。')
      }
    } finally {
      setSaving(false)
    }
  }

  const retryCreate = () => {
    if (!pendingCreate || !editor || editor.kind !== 'create') return
    void saveJob(pendingCreate.fields)
  }

  const refreshCreate = async () => {
    if (!pendingCreate) return
    setSaving(true)
    const nextJobs = await refreshJobs()
    setSaving(false)
    const created = nextJobs?.find((job) => job.id === pendingCreate.id)
    if (created && sameFields(fieldsOf(created), pendingCreate.fields)) {
      completeSave(created)
      return
    }
    if (created) {
      setEditorError(
        '列表中已有同一岗位编号但内容不同的记录。请重新读取列表并手动核对，系统未覆盖现有内容。'
      )
      setEditorConflict(true)
      return
    }
    setEditorError('列表中暂未找到这条岗位；你可以使用相同内容重试保存。')
  }

  const reloadConflict = async () => {
    if (!editor || editor.kind !== 'edit') return
    const result = await client.getJob(editor.job.id)
    if (result.kind === 'error') {
      setEditorError(`暂时无法读取最新岗位：${result.error.message}`)
      return
    }
    const initial = fieldsOf(result.data.job)
    setJobs((current) =>
      current.map((job) =>
        job.id === result.data.job.id ? result.data.job : job
      )
    )
    setEditor({ kind: 'edit', job: result.data.job, initial })
    setFields(initial)
    setEditorError('')
    setEditorConflict(false)
  }

  const confirmDelete = async () => {
    if (!deletingJob || deleting) return
    setDeleting(true)
    setActionError('')
    const result = await client.deleteJob(deletingJob.id, deletingJob.revision)
    setDeleting(false)
    if (result.kind === 'error') {
      if (result.error.code === 'job_revision_conflict') {
        setActionError('岗位已在其他页面更新，记录仍保留。请刷新后再删除。')
      } else if (result.error.code === 'job_run_start_pending') {
        setActionError('这条岗位还有一份简历正在准备，完成或恢复后再删除。')
      } else if (result.error.code === 'assistant_turn_active') {
        setActionError(
          '岗位助手还有一轮任务正在处理。请先停止或完成确认，再删除岗位。'
        )
      } else {
        setActionError(errorMessage(result.error))
      }
      setDeletingJob(null)
      return
    }
    setJobs((current) => current.filter((job) => job.id !== deletingJob.id))
    setSelectedJobId((current) =>
      current === deletingJob.id
        ? (jobs.find((job) => job.id !== deletingJob.id)?.id ?? null)
        : current
    )
    setActionNotice('岗位已从看板移除；之前生成的定制内容不会随本次操作删除。')
    setDeletingJob(null)
  }

  const startRun = async (job: JobRecord, retry?: PendingStart) => {
    if (startingJobId) return
    const generation = lifecycleGeneration.current
    const isCurrent = () =>
      mounted.current && lifecycleGeneration.current === generation
    if (job.jobDescription.trim().length < 20) {
      setActionError('请先补充至少 20 个字的岗位说明，再开始匹配。')
      return
    }
    if (resumeState.kind !== 'found') {
      if (resumeState.kind === 'missing') {
        setActionError('先保存一份基础简历，再开始岗位匹配。')
      } else if (resumeState.kind === 'error') {
        setActionError(`暂时无法读取基础简历：${resumeState.message}`)
      }
      return
    }
    if (!runPreferences) {
      setActionError('当前服务没有提供可用的简历样式，请检查连接后重试。')
      return
    }

    setStartingJobId(job.id)
    setActionError('')
    setActionNotice('')
    try {
      let request = retry?.request
      if (!request) {
        const latestResume = await client.getCurrentStudentResume()
        if (!isCurrent()) return
        if (latestResume.kind === 'error') {
          setResumeState({ kind: 'error', message: latestResume.error.message })
          setActionError(`暂时无法读取基础简历：${latestResume.error.message}`)
          return
        }
        if (!latestResume.data) {
          setResumeState({ kind: 'missing' })
          setActionError('先保存一份基础简历，再开始岗位匹配。')
          return
        }
        if (
          latestResume.data.id !== resumeState.document.id ||
          latestResume.data.revision !== resumeState.document.revision
        ) {
          setResumeState({ kind: 'found', document: latestResume.data })
          setActionNotice(
            `基础简历已更新为第 ${latestResume.data.revision} 版。请确认后再次开始匹配。`
          )
          return
        }
        const idempotencyKey = clientId()
        if (!idempotencyKey) {
          setActionError(
            '当前浏览器无法安全开始定制，请在 HTTPS 或 localhost 页面重试。'
          )
          return
        }
        request = {
          idempotencyKey,
          expectedJobRevision: job.revision,
          expectedResumeId: latestResume.data.id,
          expectedResumeRevision: latestResume.data.revision,
          preferences: runPreferences,
        }
      }
      setPendingStart({ jobId: job.id, request })
      const result = await client.startJobRun(job.id, request)
      if (!isCurrent()) return
      if (result.kind === 'error') {
        if (result.error.code === 'student_resume_not_ready') {
          setPendingStart(null)
          const details = result.error.details?.map((detail) => detail.message)
          setActionError(
            `基础简历还缺少必要信息${details?.length ? `：${[...new Set(details)].join('；')}` : '。'}`
          )
        } else if (
          result.error.code === 'job_revision_conflict' ||
          result.error.code === 'student_resume_revision_conflict'
        ) {
          setPendingStart(null)
          setActionError(
            '岗位或基础简历已更新。请刷新内容后再次开始，避免使用旧版本。'
          )
          if (result.error.code === 'student_resume_revision_conflict') {
            void refreshResume()
          }
          void refreshJobs()
        } else if (result.error.code === 'job_run_start_pending') {
          setPendingStart(null)
          setActionError('这份定制尚未完成保存。你可以在下方用同一请求重试。')
          void refreshJobs()
        } else {
          if (
            result.error.status !== undefined &&
            result.error.status < 500 &&
            result.error.code !== 'network_error' &&
            result.error.code !== 'timeout'
          ) {
            setPendingStart(null)
          }
          setActionError(errorMessage(result.error))
        }
        return
      }
      setPendingStart(null)
      applyStartedRun(job, result.data)
      if (result.data.state === 'started') {
        onOpenRun(result.data.runId, job.id, detailTab)
      } else setActionNotice('定制请求已保存，稍后可在此继续生成。')
    } catch {
      if (!isCurrent()) return
      setActionError(
        '暂时无法确认定制是否开始。请保留此页面，并使用同一请求重试。'
      )
    } finally {
      if (isCurrent()) setStartingJobId(null)
    }
  }

  const applyStartedRun = (job: JobRecord, run: StartJobRunResponse) => {
    const updatedJob = {
      ...job,
      runs: [run, ...job.runs.filter((entry) => entry.runId !== run.runId)],
    }
    setJobs((current) =>
      current.map((job) => (job.id === updatedJob.id ? updatedJob : job))
    )
    if (run.state !== 'pending') {
      onRunsObserved?.([{ title: job.title, company: job.company, run }])
    }
  }

  const retryPendingRun = async (job: JobRecord, run: JobRunSummary) => {
    if (retryingRunId) return
    const generation = lifecycleGeneration.current
    const isCurrent = () =>
      mounted.current && lifecycleGeneration.current === generation
    setRetryingRunId(run.runId)
    setActionError('')
    try {
      const result = await client.retryJobRun(job.id, run.runId)
      if (!isCurrent()) return
      if (result.kind === 'error') {
        if (result.error.code === 'job_run_missing') {
          setActionNotice('这份定制记录已不存在，正在更新列表…')
        } else {
          setActionError(errorMessage(result.error))
        }
        void refreshJobs()
        return
      }
      applyStartedRun(job, result.data)
      if (result.data.state === 'started') {
        onOpenRun(result.data.runId, job.id, detailTab)
      } else setActionNotice('这份定制仍在准备中，请稍后重试。')
    } catch {
      if (isCurrent()) {
        setActionError('暂时无法恢复这份定制。请检查连接后重试。')
      }
    } finally {
      if (isCurrent()) setRetryingRunId(null)
    }
  }

  const activeStatusCount = jobs.filter(
    (job) => job.status !== 'rejected' && job.status !== 'withdrawn'
  ).length

  return (
    <section
      aria-label="求职看板"
      className="flex min-h-0 w-full flex-1 flex-col gap-4 px-4 pt-4 pb-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="sr-only">求职看板</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            收藏目标岗位，查看岗位需求与已有经历证据，再记录申请和跟进进度。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-muted-foreground">
            {activeStatusCount} 个进行中的岗位
          </span>
          <Button type="button" className="gap-2" onClick={openCreate}>
            <Plus className="size-4" />
            收藏岗位
          </Button>
        </div>
      </header>

      {actionError ? (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <p>{actionError}</p>
            {pendingStart ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={startingJobId !== null}
                className="mt-2"
                onClick={() => {
                  const job = jobs.find(
                    (entry) => entry.id === pendingStart.jobId
                  )
                  if (job) void startRun(job, pendingStart)
                }}
              >
                {startingJobId ? '正在确认…' : '用同一请求重试'}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {actionNotice ? (
        <output className="mt-4 rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
          {actionNotice}
        </output>
      ) : null}

      <JobMailPanels>
        <section
          aria-label="已收藏岗位"
          className="flex h-full min-h-0 min-w-0 flex-col bg-background"
        >
          <div className="flex min-h-[52px] items-center justify-between border-b px-4 py-1.5">
            <div>
              <h2 className="text-lg font-bold">已收藏岗位</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {filteredJobs.length} 条记录
              </p>
            </div>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="text-foreground"
              aria-label="刷新岗位列表"
              disabled={loadState.kind === 'loading'}
              onClick={() => void refreshJobs()}
            >
              <RefreshCw
                className={cx(
                  'size-4',
                  loadState.kind === 'loading' && 'animate-spin'
                )}
              />
            </Button>
          </div>

          <div className="flex flex-col gap-3 border-b bg-background p-4">
            <div className="relative w-full">
              <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="搜索职位"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索岗位、公司或备注"
                className="pl-9"
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="job-status-filter"
                className="text-xs text-muted-foreground"
              >
                筛选阶段
              </label>
              <Select
                items={[
                  { value: 'all', label: '全部阶段' },
                  ...JOB_STATUS_OPTIONS,
                ]}
                value={statusFilter}
                onValueChange={(value) =>
                  value !== null && setStatusFilter(value as JobStatus | 'all')
                }
              >
                <SelectTrigger
                  id="job-status-filter"
                  aria-label="筛选阶段"
                  className="w-36"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部阶段</SelectItem>
                  {JOB_STATUS_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {loadState.kind === 'loading' ? (
            <output className="px-5 py-8 text-sm text-muted-foreground">
              正在加载岗位…
            </output>
          ) : loadState.kind === 'error' ? (
            <div className="px-5 py-7">
              <p role="alert" className="text-sm text-destructive">
                {loadState.unsupported
                  ? '当前服务尚不支持求职看板，请更新服务后重试。'
                  : `岗位暂时无法加载：${loadState.message}`}
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-3"
                onClick={() => void refreshJobs()}
              >
                重试
              </Button>
            </div>
          ) : filteredJobs.length === 0 ? (
            <div className="flex min-h-52 flex-col items-center justify-center px-5 py-8 text-center">
              <span className="mb-3 flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                <BriefcaseBusiness className="size-5" />
              </span>
              <p className="text-sm font-medium text-foreground">
                {jobs.length === 0
                  ? '这个阶段还没有岗位。'
                  : '没有找到符合条件的岗位。'}
              </p>
              {jobs.length === 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={openCreate}
                >
                  收藏第一个岗位
                </Button>
              ) : null}
            </div>
          ) : (
            <ul className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-4">
              {filteredJobs.map((job) => {
                const active = job.id === selectedJobId
                const pendingCount = job.runs.filter(
                  (run) => run.state === 'pending'
                ).length
                return (
                  <li key={job.id}>
                    <button
                      type="button"
                      aria-current={active ? 'true' : undefined}
                      onClick={() => selectJob(job.id)}
                      className={cx(
                        'flex w-full min-w-0 cursor-pointer flex-col items-start gap-2 rounded-lg border p-3 text-left text-sm transition-all hover:bg-accent hover:text-accent-foreground',
                        active && 'bg-muted'
                      )}
                    >
                      <span className="flex min-w-0 items-start justify-between gap-3">
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-foreground">
                            {job.title}
                          </span>
                          <span className="mt-1 block truncate text-xs text-muted-foreground">
                            {[job.company, job.location]
                              .filter(Boolean)
                              .join(' · ') || '公司与地点待补充'}
                          </span>
                        </span>
                        <JobStatusBadge status={job.status} />
                      </span>
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                        <span>{job.runs.length} 份定制简历</span>
                        {pendingCount > 0 ? (
                          <span>{pendingCount} 份等待继续</span>
                        ) : null}
                        {job.nextActionOn ? (
                          <span>跟进 {displayDate(job.nextActionOn)}</span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section
          aria-label={detailTab === 'assistant' ? '岗位助手' : '岗位详情'}
          className="h-full min-h-0 min-w-0 overflow-hidden bg-background"
        >
          {!selectedJob ? (
            <div className="flex min-h-64 flex-col items-center justify-center px-6 py-10 text-center">
              <FileText className="size-6 text-muted-foreground" />
              <p className="mt-3 text-sm text-muted-foreground">
                {jobs.length > 0
                  ? '选择一个岗位查看需求和定制记录。'
                  : '保存岗位后，这里会显示匹配与申请进度。'}
              </p>
            </div>
          ) : (
            <div className="flex h-full min-h-0 min-w-0 flex-col">
              <div className="flex min-h-[52px] shrink-0 flex-wrap items-center justify-between gap-2 border-b p-2">
                <JobStatusBadge status={selectedJob.status} />
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => openEdit(selectedJob)}
                  >
                    编辑岗位
                  </Button>
                  <Separator orientation="vertical" className="h-6" />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="删除岗位"
                    onClick={() => requestDeleteJob(selectedJob)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              </div>
              <header className="flex shrink-0 items-start gap-4 border-b p-4 text-sm">
                <Avatar className="size-10 shrink-0">
                  <AvatarFallback>
                    {(selectedJob.company || selectedJob.title).slice(0, 2)}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="break-words font-semibold">
                      {selectedJob.title}
                    </h2>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {[selectedJob.company, selectedJob.location]
                      .filter(Boolean)
                      .join(' · ') || '公司与地点待补充'}
                  </p>
                </div>
              </header>

              <Tabs
                value={detailTab}
                onValueChange={(value) =>
                  setDetailTab((value as JobDetailTab | null) ?? 'details')
                }
                className="min-h-0 min-w-0 flex-1 overflow-hidden"
              >
                <TabsList className="mx-4 mt-4 shrink-0">
                  <TabsTrigger value="details">岗位详情</TabsTrigger>
                  <TabsTrigger value="assistant">岗位助手</TabsTrigger>
                </TabsList>
                <TabsContent
                  value="details"
                  className="min-h-0 min-w-0 overflow-y-auto"
                >
                  <div className="flex min-w-0 flex-col gap-6 p-4">
                    <div className="min-w-0 space-y-5">
                      <section aria-labelledby="job-description-title">
                        <div className="flex items-center justify-between gap-2">
                          <h3
                            id="job-description-title"
                            className="text-sm font-semibold text-foreground"
                          >
                            岗位说明
                          </h3>
                          {selectedJobSourceUrl ? (
                            <a
                              href={selectedJobSourceUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                            >
                              查看来源 <ExternalLink className="size-3" />
                            </a>
                          ) : null}
                        </div>
                        <p className="mt-3 max-h-72 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed">
                          {selectedJob.jobDescription ||
                            '尚未添加岗位说明。补充岗位职责和要求后，即可查看匹配与经历证据。'}
                        </p>
                      </section>

                      <section aria-labelledby="job-runs-title">
                        <div className="flex flex-wrap items-end justify-between gap-2">
                          <div>
                            <h3
                              id="job-runs-title"
                              className="text-sm font-semibold text-foreground"
                            >
                              为这个岗位准备的简历
                            </h3>
                            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                              每次定制都保留使用的基础简历版本，可继续审阅、保存和导出。
                            </p>
                          </div>
                          <span className="text-xs tabular-nums text-muted-foreground">
                            基础简历{' '}
                            {resumeState.kind === 'found'
                              ? `第 ${resumeState.document.revision} 版`
                              : '尚未准备'}
                          </span>
                        </div>

                        {resumeState.kind === 'missing' ? (
                          <div className="mt-3 flex flex-col items-start gap-2 rounded-xl border border-dashed border-border px-4 py-4">
                            <p className="text-sm text-foreground">
                              先保存一份基础简历，再开始岗位匹配。
                            </p>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={onGoToResume}
                            >
                              去我的简历
                            </Button>
                          </div>
                        ) : resumeState.kind === 'error' ? (
                          <div className="mt-3 rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive">
                            <p>基础简历暂时无法读取：{resumeState.message}</p>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="mt-2"
                              onClick={() => void refreshResume()}
                            >
                              重新读取
                            </Button>
                          </div>
                        ) : null}

                        <div className="mt-3 flex flex-col gap-2">
                          {selectedJob.runs.length === 0 ? (
                            <p className="rounded-xl border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">
                              还没有定制结果。准备好基础简历后，可以先看岗位需求与经历证据，再决定如何修改。
                            </p>
                          ) : (
                            [...selectedJob.runs]
                              .sort((left, right) =>
                                right.createdAt.localeCompare(left.createdAt)
                              )
                              .map((run, index, runs) => (
                                <JobRunCard
                                  key={run.runId}
                                  job={selectedJob}
                                  run={run}
                                  ordinal={runs.length - index}
                                  retrying={retryingRunId === run.runId}
                                  onOpen={(runId) =>
                                    onOpenRun(runId, selectedJob.id, 'details')
                                  }
                                  onRetry={() =>
                                    void retryPendingRun(selectedJob, run)
                                  }
                                />
                              ))
                          )}
                        </div>
                        {resumeState.kind === 'found' ? (
                          <>
                            <Button
                              type="button"
                              className="mt-3 w-full gap-2 sm:w-auto"
                              disabled={
                                startingJobId !== null ||
                                !runPreferences ||
                                selectedJob.jobDescription.trim().length < 20
                              }
                              onClick={() => void startRun(selectedJob)}
                            >
                              {startingJobId === selectedJob.id
                                ? '正在开始…'
                                : '匹配并生成定制简历'}
                              <ArrowUpRight className="size-4" />
                            </Button>
                            {selectedJob.jobDescription.trim().length < 20 ? (
                              <p className="mt-2 text-xs text-muted-foreground">
                                先补充至少 20
                                个字的岗位说明，才能分析需求与已有经历证据。
                                <button
                                  type="button"
                                  onClick={() => openEdit(selectedJob)}
                                  className="ml-1 text-primary underline underline-offset-2"
                                >
                                  编辑岗位
                                </button>
                              </p>
                            ) : null}
                          </>
                        ) : null}
                      </section>

                      {selectedJob.notes ? (
                        <section aria-labelledby="job-notes-title">
                          <h3
                            id="job-notes-title"
                            className="text-sm font-semibold text-foreground"
                          >
                            我的备注
                          </h3>
                          <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">
                            {selectedJob.notes}
                          </p>
                        </section>
                      ) : null}
                    </div>

                    <aside className="min-w-0 border-t pt-4">
                      <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                        <CalendarDays className="size-4 text-muted-foreground" />
                        申请进度
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                        阶段由你手动更新；生成简历不会自动标记为已投递。
                      </p>
                      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
                        <div>
                          <p className="text-[11px] text-muted-foreground">
                            当前阶段
                          </p>
                          <p className="mt-1 text-sm font-medium text-foreground">
                            {
                              JOB_STATUS_OPTIONS.find(
                                (option) => option.value === selectedJob.status
                              )?.label
                            }
                          </p>
                        </div>
                        {selectedJob.appliedOn ? (
                          <div>
                            <p className="text-[11px] text-muted-foreground">
                              投递日期
                            </p>
                            <p className="mt-1 text-sm font-medium text-foreground">
                              {displayDate(selectedJob.appliedOn)}
                            </p>
                          </div>
                        ) : null}
                        {selectedJob.nextActionOn ? (
                          <div>
                            <p className="text-[11px] text-muted-foreground">
                              下次跟进
                            </p>
                            <p className="mt-1 text-sm font-medium text-foreground">
                              {displayDate(selectedJob.nextActionOn)}
                            </p>
                          </div>
                        ) : null}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="mt-1 w-full"
                          onClick={() => openEdit(selectedJob)}
                        >
                          更新阶段或跟进
                        </Button>
                      </div>
                    </aside>
                  </div>
                </TabsContent>
                <TabsContent
                  value="assistant"
                  className="min-h-0 min-w-0 overflow-hidden"
                >
                  <JobAssistantPanel
                    key={selectedJob.id}
                    client={client}
                    job={selectedJob}
                    currentResume={
                      resumeState.kind === 'found'
                        ? {
                            id: resumeState.document.id,
                            revision: resumeState.document.revision,
                          }
                        : null
                    }
                    messageDraft={assistantDrafts[selectedJob.id] ?? ''}
                    pendingMessage={
                      pendingAssistantMessages[selectedJob.id] ?? null
                    }
                    practiceSelection={
                      assistantPracticeSelections[selectedJob.id] ?? null
                    }
                    onMessageDraftChange={(draft) =>
                      updateAssistantDraft(selectedJob.id, draft)
                    }
                    onMessageSent={assistantMessageSent}
                    onPendingMessageChange={(pending) =>
                      setPendingAssistantMessages((current) => ({
                        ...current,
                        [selectedJob.id]: pending ?? undefined,
                      }))
                    }
                    onPracticeSelectionChange={(selection) =>
                      setAssistantPracticeSelections((current) => ({
                        ...current,
                        [selectedJob.id]: selection ?? undefined,
                      }))
                    }
                    onRefreshContext={() => {
                      void refreshJobs()
                      void refreshResume()
                    }}
                    onOpenRun={(runId, jobId) =>
                      onOpenRun(runId, jobId, 'assistant')
                    }
                    onRunCreated={rememberAssistantRun}
                  />
                </TabsContent>
              </Tabs>
            </div>
          )}
        </section>
      </JobMailPanels>

      <JobEditorDialog
        editor={editor}
        fields={fields}
        saving={saving}
        error={editorError}
        conflict={editorConflict}
        uncertainCreate={pendingCreate !== null}
        onFieldsChange={setFields}
        onOpenChange={(open) => {
          if (!open) closeEditor()
        }}
        onSave={() => void saveJob()}
        onRetryCreate={retryCreate}
        onRefreshCreate={() => void refreshCreate()}
        onReloadConflict={() => void reloadConflict()}
      />

      <AlertDialog
        open={deletingJob !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeletingJob(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除这个岗位？</AlertDialogTitle>
            <AlertDialogDescription>
              删除“{deletingJob?.title}
              ”也会清除此岗位的助手对话和工具结果。基础简历及已生成的定制简历、版本不会被此操作删除；运行记录仅保留最近
              50 个入口，建议先下载需要的版本。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>保留岗位</AlertDialogCancel>
            <AlertDialogAction
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={() => void confirmDelete()}
            >
              {deleting ? '正在删除…' : '删除岗位'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

function JobRunCard({
  job,
  run,
  ordinal,
  retrying,
  onOpen,
  onRetry,
}: {
  job: JobRecord
  run: JobRunSummary
  ordinal: number
  retrying: boolean
  onOpen: (runId: string) => void
  onRetry: () => void
}) {
  if (run.state === 'missing') {
    return (
      <div className="rounded-xl border border-border/70 px-3.5 py-3">
        <p className="text-sm font-medium text-foreground">
          这份定制记录已删除。
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          岗位信息仍保留；如需查看结果，可以重新开始一次匹配。
        </p>
      </div>
    )
  }
  const status = run.runStatus
  const statusLabel = status
    ? (RUN_STATUS_LABELS[status] ?? '处理中')
    : '处理中'
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/70 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">
          第 {ordinal} 次定制 · {displayDateTime(run.createdAt)}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          基础简历第 {run.resumeRevision} 版 · 岗位第 {run.jobRevision} 版 ·{' '}
          {statusLabel}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {run.state === 'pending' ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={retrying}
            onClick={onRetry}
          >
            {retrying ? '正在继续…' : '继续生成这份简历'}
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onOpen(run.runId)}
          >
            查看匹配与简历
          </Button>
        )}
      </div>
      <span className="sr-only">{job.title}</span>
    </article>
  )
}
