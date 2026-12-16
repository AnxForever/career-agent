/**
 * MIT License
 *
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 * Copyright (c) 2025 Bytedance Ltd. and/or its affiliates
 * Copyright (c) 2025-2026 DeerFlow Authors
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

// Source: DeerFlow a68dc2a1a01d776e45cee10b600105beef44f059.
// The existing controller remains authoritative for input, material and review state.

import { Check, LoaderCircle, Paperclip, Sparkles } from 'lucide-react'
import {
  type ReactElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Loader } from '@/components/deerflow/ai-elements/loader'
import { PromptInputButton } from '@/components/deerflow/ai-elements/prompt-input'
import { Task } from '@/components/deerflow/ai-elements/task'
import { InputBox } from '@/components/deerflow/input-box'
import {
  ApprovalDiff,
  HumanInputSurface,
  Message,
  MessageContent,
  MessageResponse,
  Welcome,
} from '@/components/deerflow/messages'
import { TemplateShowcase } from '@/components/deerflow/template-showcase'
import { Button } from '@/components/deerflow/ui/button'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/plaza/source-accordion'
import type { AgentApiClient, ApiResult } from '@/lib/api/client'
import type {
  StudentInterviewCollection,
  StudentResumeAgentResult,
  StudentResumeConfirmationFollowUp,
  StudentResumeContinuation,
  StudentResumeDraft,
  StudentResumeInterviewCandidate,
  StudentResumeInterviewMessage,
  StudentResumeInterviewQuestion,
  StudentResumeInterviewRequest,
  StudentResumeInterviewResponse,
  StudentResumeTaskView,
  StudentResumeTemplate,
} from '@/lib/api/types'
import { cx } from '@/lib/cx'
import {
  readStudentConversationSession,
  rememberStudentConversationSession,
  type StudentConversationSession,
  serializeStudentDraftSnapshot as serializeDraft,
  studentConversationScopeVersion,
} from '@/lib/student-conversation-session'
import {
  isStudentResumeTemplate,
  STUDENT_RESUME_TEMPLATES,
} from '@/lib/student-templates'

const EXPERIENCE_GROUPS: Array<{
  collection: StudentInterviewCollection
  label: string
}> = [
  { collection: 'basics', label: '基本信息' },
  { collection: 'education', label: '教育经历' },
  { collection: 'projects', label: '项目经历' },
  { collection: 'internships', label: '实习经历' },
  { collection: 'campusActivities', label: '校园经历' },
  { collection: 'awards', label: '竞赛与奖项' },
  { collection: 'skills', label: '专业技能' },
]

const FIELD_LABELS: Record<string, string> = {
  name: '姓名',
  headline: '求职方向',
  email: '邮箱',
  phone: '手机',
  location: '所在城市',
  url: '相关链接',
  summary: '经历描述',
  institution: '学校名称',
  degree: '学历',
  area: '专业',
  startDate: '开始时间',
  endDate: '结束时间',
  courses: '相关课程',
  score: '成绩或排名',
  description: '项目背景',
  keywords: '关键词',
  position: '承担职责',
  organization: '组织名称',
  title: '名称',
  awarder: '颁发单位',
  date: '日期',
  level: '熟练程度',
}

const QUICK_STARTS = [
  { label: '课程项目', message: '我做过一个课程项目。' },
  { label: '竞赛经历', message: '我参加过一次竞赛。' },
  { label: '校园活动', message: '我参加过校园活动或社团。' },
]

const DEGREE_QUICK_ANSWERS = [
  { label: '本科', message: '我的学历是本科' },
  { label: '硕士', message: '我的学历是硕士' },
  { label: '大专', message: '我的学历是大专' },
  { label: '博士', message: '我的学历是博士' },
]

const HISTORY_LIMIT = 12
const HISTORY_MESSAGE_LIMIT = 2_000
const SCROLL_BOTTOM_TOLERANCE = 88
// Mirrors the material-upload contract; the server also sniffs content and
// enforces these bounds independently before any model call.
const MAX_MATERIAL_FILES = 12
const MAX_MATERIAL_BYTES = 12 * 1024 * 1024
const MAX_TOTAL_MATERIAL_BYTES = 30 * 1024 * 1024
const MATERIAL_FILE_ACCEPT =
  '.pdf,.docx,.doc,.txt,.md,.markdown,.yaml,.yml,.json,.rtf,.odt,.html,.htm,.png,.jpg,.jpeg,.webp,.gif'
const MATERIAL_EXTENSION =
  /\.(?:pdf|docx?|txt|md|markdown|ya?ml|json|rtf|odt|html?|png|jpe?g|webp|gif)$/iu

export interface StudentInterviewSnapshot {
  draft: StudentResumeDraft
  revision: number
}

export interface StudentCandidateAcceptance {
  afterApply: 'save-only' | 'save-and-compose' | 'save-and-preview'
  followUp?: Omit<StudentResumeConfirmationFollowUp, 'expectedDocumentId'>
  sourceResponse?: Pick<
    StudentResumeInterviewResponse,
    'mode' | 'candidateOperation' | 'requestId'
  >
  signal: AbortSignal
}

export type StudentCandidateSaveReceipt =
  | {
      kind: 'saved'
      snapshot: StudentInterviewSnapshot
      fingerprint: string
      continuation?: StudentResumeContinuation | null
    }
  | {
      kind: 'failed' | 'superseded'
      message: string
      retryFingerprint?: string
    }

/** Actual conversation state for workspace presentation; never a progress estimate. */
export interface ConversationWorkflowState {
  busy: boolean
  hasConversation: boolean
  hasMaterials: boolean
  hasPendingReview: boolean
}

export interface StudentResumeConversationProps {
  /** API + account scope; omitted isolated instances never retain private state. */
  sessionKey?: string
  documentId?: string | null
  savedDraftFingerprint?: string
  client: Pick<AgentApiClient, 'interviewStudentResume'> &
    Partial<
      Pick<
        AgentApiClient,
        'importStudentResumeMaterials' | 'getStudentResumeTask'
      >
    >
  draft: StudentResumeDraft
  revision: number
  prepareInterview: (
    expectedFingerprint?: string
  ) => Promise<StudentInterviewSnapshot>
  applyAllCandidates: (
    candidates: StudentResumeInterviewCandidate[],
    expectedFingerprint: string,
    acceptance: StudentCandidateAcceptance
  ) => Promise<StudentCandidateSaveReceipt>
  active?: boolean
  presentation?: 'start' | 'workspace'
  onWorkflowStateChange?: (state: ConversationWorkflowState) => void
  onEdit?: () => void
  onPreview?: () => void
  onApplyTemplate?: (template: StudentResumeTemplate) => void
  onOpenTemplates?: () => void
}

function createEntryId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `student-turn-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/** Preserve long input in bounded transport messages instead of rejecting the next turn. */
function requestHistory(
  history: StudentResumeInterviewMessage[]
): StudentResumeInterviewMessage[] {
  return history
    .flatMap((turn) => {
      if (turn.content.length <= HISTORY_MESSAGE_LIMIT) return [turn]
      const parts: StudentResumeInterviewMessage[] = []
      for (
        let offset = 0;
        offset < turn.content.length;
        offset += HISTORY_MESSAGE_LIMIT
      ) {
        parts.push({
          ...turn,
          id:
            offset === 0
              ? turn.id
              : `${turn.id.slice(0, 110)}:part${offset / HISTORY_MESSAGE_LIMIT + 1}`,
          content: turn.content.slice(offset, offset + HISTORY_MESSAGE_LIMIT),
        })
      }
      return parts
    })
    .slice(-HISTORY_LIMIT)
}

function fieldLabel(
  collection: StudentInterviewCollection,
  key: string
): string {
  if (key === 'name') {
    return (
      {
        basics: '姓名',
        projects: '项目名称',
        internships: '实习单位',
        skills: '技能名称',
      }[collection] ?? '名称'
    )
  }
  if (key === 'summary' && collection === 'basics') return '个人简介'
  return FIELD_LABELS[key] ?? key
}

function originalValue(
  draft: StudentResumeDraft,
  candidate: StudentResumeInterviewCandidate,
  field: string
): string {
  if (candidate.isNewEntry) return ''
  if (candidate.collection === 'basics') {
    const value = draft.basics[field as keyof StudentResumeDraft['basics']]
    return typeof value === 'string' ? value : ''
  }
  const entry = draft[candidate.collection].find(
    (item) => item.id === candidate.entryId
  )
  const value = entry?.[field as keyof typeof entry]
  return typeof value === 'string' ? value : ''
}

function groupLabel(collection: StudentInterviewCollection): string {
  return (
    EXPERIENCE_GROUPS.find((group) => group.collection === collection)?.label ??
    '相关经历'
  )
}

function candidateTitle(
  draft: StudentResumeDraft,
  candidate: StudentResumeInterviewCandidate
): string {
  const titleFields = ['name', 'institution', 'organization', 'title']
  for (const key of titleFields) {
    const value =
      candidate.fields.find((field) => field.field === key)?.value ||
      originalValue(draft, candidate, key)
    if (value.trim()) return value
  }
  return groupLabel(candidate.collection)
}

function candidateSignature(
  candidates: StudentResumeInterviewCandidate[]
): string {
  return JSON.stringify(
    candidates.map((candidate) => [
      candidate.proposalId,
      candidate.collection,
      candidate.entryId,
      candidate.isNewEntry,
      candidate.fields.map((field) => [
        field.operation ?? null,
        field.field,
        field.value,
        field.source.messageId,
        field.source.quote,
      ]),
    ])
  )
}

function displayFieldValue(
  collection: StudentInterviewCollection,
  field: string,
  value: string
): string {
  if (collection === 'education' && field === 'degree') {
    const labels: Record<string, string> = {
      'Middle School': '初中',
      'High School': '高中',
      Diploma: '专科 / 大专',
      Associate: '副学士',
      Bachelor: '本科',
      Master: '硕士',
      Doctor: '博士',
    }
    return labels[value] ?? value
  }
  if (collection === 'skills' && field === 'level') {
    const labels: Record<string, string> = {
      Novice: '初学',
      Beginner: '入门',
      Intermediate: '熟悉',
      Advanced: '熟练',
      Expert: '精通',
      Master: '专家',
    }
    return labels[value] ?? value
  }
  return value
}

const COMPOSE_MESSAGE =
  '请根据我已确认的经历整理一份专业简历，保留事实，不新增成果。'

function hasWritingMaterial(draft: StudentResumeDraft): boolean {
  return Boolean(
    draft.basics.summary.trim() ||
      draft.projects.some(
        (entry) => entry.description.trim() || entry.summary.trim()
      ) ||
      draft.internships.some((entry) => entry.summary.trim()) ||
      draft.campusActivities.some((entry) => entry.summary.trim()) ||
      draft.education.some((entry) => entry.summary.trim())
  )
}

function canComposeAfterAcceptance(
  response: StudentResumeInterviewResponse,
  draft: StudentResumeDraft
): boolean {
  return (
    response.mode === 'model' &&
    response.candidateOperation === 'collect_facts' &&
    response.candidates.length > 0 &&
    (!response.agent ||
      ['needs_review', 'completed'].includes(response.agent.status)) &&
    (hasWritingMaterial(draft) ||
      response.candidates.some((candidate) =>
        candidate.fields.some(
          (field) =>
            ['summary', 'description'].includes(field.field) &&
            field.value.trim()
        )
      ))
  )
}

export function StudentResumeConversation(
  props: StudentResumeConversationProps
): ReactElement {
  return (
    <StudentResumeConversationContent
      key={props.sessionKey ?? 'isolated'}
      {...props}
    />
  )
}

function StudentResumeConversationContent({
  sessionKey,
  documentId,
  savedDraftFingerprint,
  client,
  draft,
  revision,
  prepareInterview,
  applyAllCandidates,
  active = true,
  presentation = 'start',
  onWorkflowStateChange,
  onEdit,
  onPreview,
  onApplyTemplate,
  onOpenTemplates,
}: StudentResumeConversationProps): ReactElement {
  const [initialSession] = useState(() =>
    sessionKey ? readStudentConversationSession(sessionKey) : null
  )
  const scopeVersion = useRef(
    sessionKey ? studentConversationScopeVersion(sessionKey) : 0
  )
  const [history, setHistory] = useState<StudentResumeInterviewMessage[]>([])
  const [, rerenderScroll] = useState(0)
  const [message, setMessage] = useState(initialSession?.message ?? '')
  const [pendingMessage, setPendingMessage] = useState('')
  const [attachments, setAttachments] = useState<File[]>(
    initialSession?.attachments ?? []
  )
  const [attachmentError, setAttachmentError] = useState(
    initialSession?.attachmentError ?? ''
  )
  const [acceptedGuidance, setAcceptedGuidance] = useState<{
    agent?: StudentResumeAgentResult
    nextAction: 'compose' | 'preview'
  } | null>(null)
  const [response, setResponse] =
    useState<StudentResumeInterviewResponse | null>(null)
  const [followUpQuestion, setFollowUpQuestion] =
    useState<StudentResumeInterviewQuestion | null>(null)
  const [visibleQuestionMessageId, setVisibleQuestionMessageId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [restoringTask, setRestoringTask] = useState(
    Boolean(client.getStudentResumeTask)
  )
  const [taskRestoreError, setTaskRestoreError] = useState('')
  const [taskRestoreEpoch, setTaskRestoreEpoch] = useState(0)
  const [continuation, setContinuation] =
    useState<StudentResumeContinuation | null>(null)
  const continuationFingerprintRef = useRef('')
  const acceptanceRef = useRef<{
    responseId: string
    confirmationId: string
    beforeDraft: StudentResumeDraft
  } | null>(null)
  const acceptingRef = useRef(false)
  const acceptanceRetryRef = useRef<{
    fingerprint: string
    followUp: StudentCandidateAcceptance['followUp']
  } | null>(null)
  const [restoredMaterials, setRestoredMaterials] = useState<
    StudentResumeTaskView['materials']
  >([])
  const mounted = useRef(true)
  const inFlightRef = useRef(false)
  const requestIdRef = useRef('')
  const abortRef = useRef<AbortController | null>(null)
  const latestDraftRef = useRef(draft)
  const latestRevisionRef = useRef(revision)
  const latestDocumentIdRef = useRef(documentId)
  const latestSavedFingerprintRef = useRef(savedDraftFingerprint)
  const latestMessageRef = useRef(message)
  const pendingInputRef = useRef('')
  const attachmentsRef = useRef(attachments)
  const responseFingerprintRef = useRef('')
  const taskRestoreGeneration = useRef(0)
  const requestIntentRef =
    useRef<StudentResumeInterviewRequest['intent']>('agent')
  const sessionSnapshotRef = useRef<StudentConversationSession | null>(null)
  const messageViewportRef = useRef<HTMLDivElement>(null)
  const nearBottomRef = useRef(true)
  const forceScrollRef = useRef(false)
  const currentFingerprint = serializeDraft(draft)

  latestDraftRef.current = draft
  latestRevisionRef.current = revision
  latestDocumentIdRef.current = documentId
  latestSavedFingerprintRef.current = savedDraftFingerprint
  latestMessageRef.current = message
  attachmentsRef.current = attachments
  sessionSnapshotRef.current = {
    message:
      message ||
      (busy && requestIntentRef.current !== 'compose'
        ? pendingInputRef.current
        : ''),
    attachments,
    attachmentError,
  }

  useEffect(() => {
    if (sessionKey && sessionSnapshotRef.current) {
      rememberStudentConversationSession(
        sessionKey,
        sessionSnapshotRef.current,
        scopeVersion.current
      )
    }
  })

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      inFlightRef.current = false
      requestIdRef.current = createEntryId()
      abortRef.current?.abort()
      if (sessionKey && sessionSnapshotRef.current) {
        rememberStudentConversationSession(
          sessionKey,
          sessionSnapshotRef.current,
          scopeVersion.current
        )
      }
    }
  }, [sessionKey])

  useEffect(() => {
    if (!client.getStudentResumeTask) {
      setRestoringTask(false)
      return undefined
    }
    const generation = Math.max(
      taskRestoreGeneration.current + 1,
      taskRestoreEpoch + 1
    )
    taskRestoreGeneration.current = generation
    const controller = new AbortController()
    const restoringFingerprint = serializeDraft(latestDraftRef.current)
    setRestoringTask(true)
    setTaskRestoreError('')
    void client
      .getStudentResumeTask({ signal: controller.signal })
      .then((result) => {
        if (
          !mounted.current ||
          controller.signal.aborted ||
          generation !== taskRestoreGeneration.current
        )
          return
        setRestoringTask(false)
        if (result.kind === 'error') {
          setTaskRestoreError(
            result.error.message ||
              '对话暂时未能恢复。输入和文件仍保留，请重试。'
          )
          return
        }
        const task = result.data
        setHistory(task?.history ?? [])
        setRestoredMaterials(task?.materials ?? [])
        const current =
          task &&
          !task.stale &&
          task.draftRevision === latestRevisionRef.current &&
          restoringFingerprint === serializeDraft(latestDraftRef.current) &&
          (latestSavedFingerprintRef.current === undefined ||
            latestSavedFingerprintRef.current === restoringFingerprint) &&
          (!task.continuation ||
            latestDocumentIdRef.current === undefined ||
            task.continuation.documentId === latestDocumentIdRef.current)
        setContinuation(current ? (task.continuation ?? null) : null)
        continuationFingerprintRef.current = current
          ? serializeDraft(latestDraftRef.current)
          : ''
        const restoredResponse = current ? task.response : null
        responseFingerprintRef.current = restoredResponse
          ? serializeDraft(latestDraftRef.current)
          : ''
        setResponse(restoredResponse)
        setFollowUpQuestion(null)
        setAcceptedGuidance(null)
        const question = restoredResponse?.nextQuestion?.question
        setVisibleQuestionMessageId(
          question
            ? ([...(task?.history ?? [])]
                .reverse()
                .find(
                  (turn) =>
                    turn.role === 'assistant' && turn.content === question
                )?.id ?? '')
            : ''
        )
        if (task && !current)
          setNotice(
            '已恢复对话和材料记录。简历已有更新，旧候选不会恢复或写入，请按当前内容继续。'
          )
        else if (task?.continuation?.status === 'ready')
          setNotice(
            '经历已保存。点击继续生成初稿，会沿用已确认的这次生成操作。'
          )
        else if (task?.continuation?.status === 'unknown')
          setNotice(
            '上次生成结果尚不确定，可能已由 AI 服务处理。不会自动重复生成，请查询状态或明确重新尝试。'
          )
        else if (task?.status === 'interrupted')
          setNotice(
            '上次处理已中断，没有自动写入简历。可以继续补充要求或重新发送。'
          )
        else if (task?.status === 'running')
          setNotice(
            '上次处理仍在进行。可以稍后重新读取任务状态，已确认内容不会被自动覆盖。'
          )
        else if (task) setNotice('已恢复上次对话，可以接着核对候选或补充材料。')
      })
      .catch((restoreError: unknown) => {
        if (
          !mounted.current ||
          controller.signal.aborted ||
          generation !== taskRestoreGeneration.current
        )
          return
        setRestoringTask(false)
        setTaskRestoreError(
          restoreError instanceof Error
            ? restoreError.message
            : '对话暂时未能恢复，请重试。'
        )
      })
    return () => {
      taskRestoreGeneration.current += 1
      controller.abort()
    }
  }, [client, taskRestoreEpoch])

  useEffect(() => {
    if (
      acceptingRef.current ||
      acceptanceRetryRef.current?.fingerprint === currentFingerprint
    )
      return
    if (acceptanceRetryRef.current) acceptanceRetryRef.current = null
    if (
      continuation &&
      (continuation.draftRevision !== revision ||
        continuationFingerprintRef.current !== currentFingerprint)
    )
      setContinuation(null)
    if (
      response &&
      (response.draftRevision !== revision ||
        responseFingerprintRef.current !== currentFingerprint)
    ) {
      setResponse(null)
      setFollowUpQuestion(null)
      setVisibleQuestionMessageId('')
      setError('简历内容已修改。请根据当前草稿重新整理，旧建议不会被采纳。')
    }
  }, [continuation, currentFingerprint, response, revision])

  useLayoutEffect(() => {
    if (!active || !(forceScrollRef.current || nearBottomRef.current)) return
    const viewport = messageViewportRef.current
    if (viewport) viewport.scrollTop = viewport.scrollHeight
    forceScrollRef.current = false
    nearBottomRef.current = true
  })

  function requestScroll(): void {
    rerenderScroll((current) => current + 1)
  }

  function updateScrollPosition(): void {
    const viewport = messageViewportRef.current
    if (!viewport) return
    nearBottomRef.current =
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <
      SCROLL_BOTTOM_TOLERANCE
  }

  function updateMessage(value: string): void {
    latestMessageRef.current = value
    setMessage(value)
  }

  function restoreSubmittedMessage(value: string): void {
    if (!latestMessageRef.current) updateMessage(value)
  }

  function addMaterialFiles(files: FileList | File[]): void {
    if (busy || !active) return
    const current = attachmentsRef.current
    const errors: string[] = []
    const incoming = Array.from(files).filter((file) => {
      if (!MATERIAL_EXTENSION.test(file.name)) {
        errors.push(
          `${file.name}：暂不支持这个格式，请改用 PDF、Word、文本或图片。`
        )
        return false
      }
      if (file.size === 0 || file.size > MAX_MATERIAL_BYTES) {
        errors.push(
          `${file.name}：${file.size === 0 ? '文件为空' : '单个文件不能超过 12 MB'}。`
        )
        return false
      }
      return !current.some(
        (existing) =>
          existing.name === file.name &&
          existing.size === file.size &&
          existing.lastModified === file.lastModified
      )
    })
    const combined = [...current, ...incoming]
    if (combined.length > MAX_MATERIAL_FILES)
      errors.push('一次最多添加 12 份材料，请先移除部分文件。')
    else if (
      combined.reduce((bytes, file) => bytes + file.size, 0) >
      MAX_TOTAL_MATERIAL_BYTES
    )
      errors.push('材料合计不能超过 30 MB，请分批整理。')
    else {
      attachmentsRef.current = combined
      setAttachments(combined)
    }
    setAttachmentError(errors.join('\n'))
  }

  async function sendMessage(
    content?: string,
    intent: StudentResumeInterviewRequest['intent'] = 'agent',
    savedOperation?: {
      continuation: StudentResumeContinuation
      snapshot: StudentInterviewSnapshot
      fingerprint: string
    }
  ): Promise<void> {
    if (acceptanceRetryRef.current) {
      setError('本次确认尚未保存。请重试确认或撤销本次填入，再开始新一轮。')
      return
    }
    const rawMessage = content ?? latestMessageRef.current
    const cleanMessage = rawMessage.trim()
    const submittedFiles =
      intent === 'compose' ? [] : [...attachmentsRef.current]
    if (
      (!cleanMessage && submittedFiles.length === 0) ||
      restoringTask ||
      Boolean(taskRestoreError) ||
      inFlightRef.current ||
      continuation?.status === 'running' ||
      !active
    )
      return
    if (submittedFiles.length > 0 && !client.importStudentResumeMaterials) {
      setError('当前服务暂不支持材料上传，请保留文件并更新服务后重试。')
      return
    }

    if (savedOperation && savedOperation.continuation.status !== 'ready') {
      setError('简历已变化，这次生成已暂停。请按当前内容重新确认。')
      return
    }
    const id = savedOperation?.continuation.requestId ?? createEntryId()
    const controller = new AbortController()
    requestIdRef.current = id
    requestIntentRef.current = intent
    abortRef.current?.abort()
    abortRef.current = controller
    inFlightRef.current = true
    pendingInputRef.current = cleanMessage
    setBusy(true)
    if (!savedOperation) setContinuation(null)
    setAcceptedGuidance(null)
    setPendingMessage(
      cleanMessage ||
        `已上传 ${submittedFiles.length} 份材料：${submittedFiles.map((file) => file.name).join('、')}`
    )
    setError('')
    setNotice('')
    if (intent !== 'compose') setAttachmentError('')
    setResponse(null)
    setFollowUpQuestion(null)
    setVisibleQuestionMessageId('')
    if (intent !== 'compose') {
      if (content !== undefined) updateMessage(cleanMessage)
      if (latestMessageRef.current === cleanMessage) updateMessage('')
    }

    let snapshot: StudentInterviewSnapshot
    try {
      snapshot = await prepareInterview(savedOperation?.fingerprint)
      if (
        savedOperation &&
        (snapshot.revision !== savedOperation.snapshot.revision ||
          serializeDraft(snapshot.draft) !== savedOperation.fingerprint)
      )
        throw new Error(
          '已保存内容发生变化，已暂停自动生成。请按当前草稿重新确认。'
        )
    } catch (prepareError) {
      if (requestIdRef.current !== id || !mounted.current) return
      inFlightRef.current = false
      acceptingRef.current = false
      setBusy(false)
      setPendingMessage('')
      if (intent !== 'compose') restoreSubmittedMessage(cleanMessage)
      setError(
        prepareError instanceof Error
          ? prepareError.message
          : '草稿未能保存。请保留内容并重试。'
      )
      requestScroll()
      return
    }

    if (
      requestIdRef.current !== id ||
      controller.signal.aborted ||
      !mounted.current
    ) {
      return
    }

    const requestFingerprint = serializeDraft(snapshot.draft)
    if (savedOperation)
      setContinuation({ ...savedOperation.continuation, status: 'running' })
    const userMessage: StudentResumeInterviewMessage = {
      id: createEntryId(),
      role: 'user',
      content:
        cleanMessage ||
        `已上传材料：${submittedFiles.map((file) => file.name).join('、')}`,
    }
    forceScrollRef.current = true
    requestScroll()

    let result: ApiResult<StudentResumeInterviewResponse>
    try {
      result =
        submittedFiles.length > 0 && client.importStudentResumeMaterials
          ? await client.importStudentResumeMaterials(
              {
                requestId: id,
                draftRevision: snapshot.revision,
                message: cleanMessage,
                recentHistory: requestHistory(history),
              },
              submittedFiles,
              { signal: controller.signal }
            )
          : await client.interviewStudentResume(
              {
                requestId: id,
                draftRevision: snapshot.revision,
                currentDraft: snapshot.draft,
                message: cleanMessage,
                recentHistory: requestHistory(history),
                ...(intent ? { intent } : {}),
                ...(savedOperation
                  ? { continuationId: savedOperation.continuation.id }
                  : {}),
              },
              { signal: controller.signal }
            )
    } catch (requestError) {
      if (
        requestIdRef.current !== id ||
        controller.signal.aborted ||
        !mounted.current
      ) {
        return
      }
      inFlightRef.current = false
      setBusy(false)
      setPendingMessage('')
      if (intent !== 'compose') restoreSubmittedMessage(cleanMessage)
      setError(
        requestError instanceof Error
          ? requestError.message
          : '暂时没有收到回复，你可以重试。'
      )
      if (savedOperation)
        setContinuation({ ...savedOperation.continuation, status: 'unknown' })
      requestScroll()
      return
    }

    if (
      requestIdRef.current !== id ||
      controller.signal.aborted ||
      !mounted.current
    ) {
      return
    }
    inFlightRef.current = false
    setBusy(false)
    setPendingMessage('')

    let currentSnapshot =
      serializeDraft(latestDraftRef.current) === requestFingerprint
    if (savedOperation) {
      try {
        const verified = await prepareInterview(requestFingerprint)
        currentSnapshot =
          verified.revision === snapshot.revision &&
          serializeDraft(verified.draft) === requestFingerprint
      } catch {
        currentSnapshot = false
      }
      if (
        !mounted.current ||
        requestIdRef.current !== id ||
        controller.signal.aborted
      )
        return
    }
    if (!currentSnapshot) {
      if (intent !== 'compose') restoreSubmittedMessage(cleanMessage)
      setError('等待期间简历内容发生变化。为避免写错条目，请重新发送。')
      requestScroll()
      return
    }

    if (result.kind === 'error') {
      if (savedOperation)
        setContinuation({ ...savedOperation.continuation, status: 'unknown' })
      if (intent !== 'compose') restoreSubmittedMessage(cleanMessage)
      if (
        result.error.code !== 'aborted' &&
        result.error.code !== 'cancelled'
      ) {
        setError(result.error.message || '暂时没有收到回复，你可以重试。')
      }
      requestScroll()
      return
    }

    if (
      result.data.requestId !== id ||
      result.data.draftRevision !== snapshot.revision
    ) {
      if (intent !== 'compose') restoreSubmittedMessage(cleanMessage)
      setError('这条回复对应较早的草稿，已忽略。请按当前内容重新提问。')
      requestScroll()
      return
    }

    if (submittedFiles.length > 0 && !result.data.materials?.length) {
      restoreSubmittedMessage(cleanMessage)
      setError('未收到材料处理结果，文件和描述已保留，请重试。')
      return
    }

    const processingIncomplete =
      result.data.agent &&
      ['failed', 'limited', 'cancelled', 'outcome_unknown'].includes(
        result.data.agent.status
      )
    if (savedOperation)
      setContinuation({
        ...savedOperation.continuation,
        status:
          result.data.agent?.status === 'outcome_unknown'
            ? 'unknown'
            : processingIncomplete
              ? 'interrupted'
              : result.data.candidates.length
                ? 'needs_review'
                : 'needs_input',
      })
    if (processingIncomplete && intent !== 'compose')
      restoreSubmittedMessage(cleanMessage)
    if (submittedFiles.length > 0 && !processingIncomplete) {
      const retryNames = new Set(
        result.data.materials
          ?.filter((material) => material.status !== 'ready')
          .map((material) => material.filename)
      )
      const remaining = attachmentsRef.current.filter(
        (file) => !submittedFiles.includes(file) || retryNames.has(file.name)
      )
      attachmentsRef.current = remaining
      setAttachments(remaining)
    }

    responseFingerprintRef.current = requestFingerprint
    setResponse(result.data)
    if (
      !processingIncomplete &&
      intent !== 'compose' &&
      latestMessageRef.current === cleanMessage
    )
      updateMessage('')
    const assistantMessage: StudentResumeInterviewMessage = {
      id: createEntryId(),
      role: 'assistant',
      content: result.data.reply,
    }
    const questionMessage = result.data.nextQuestion
      ? {
          id: createEntryId(),
          role: 'assistant' as const,
          content: result.data.nextQuestion.question,
        }
      : null
    setVisibleQuestionMessageId(questionMessage?.id ?? '')
    setHistory((current) =>
      [
        ...current,
        userMessage,
        assistantMessage,
        ...(questionMessage ? [questionMessage] : []),
      ].slice(-HISTORY_LIMIT)
    )
    requestScroll()
  }

  function skipQuestion(): void {
    const question = response?.nextQuestion ?? followUpQuestion
    if (!question?.canSkip) return
    if (visibleQuestionMessageId) {
      setHistory((current) =>
        current.filter((message) => message.id !== visibleQuestionMessageId)
      )
    }
    setVisibleQuestionMessageId('')
    if (response?.nextQuestion) {
      setResponse((previous) =>
        previous ? { ...previous, nextQuestion: null } : previous
      )
    } else {
      setFollowUpQuestion(null)
    }
    setNotice(
      question.optional
        ? '已跳过这个问题，可以继续补充其他经历。'
        : '已先跳过导出需要的信息，之后可以手动补齐。'
    )
  }

  function stopInterview(): void {
    if (busy) {
      requestIdRef.current = createEntryId()
      abortRef.current?.abort()
      abortRef.current = null
      inFlightRef.current = false
      acceptingRef.current = false
      setBusy(false)
      setPendingMessage('')
      if (requestIntentRef.current !== 'compose')
        restoreSubmittedMessage(pendingInputRef.current)
      if (continuation?.status === 'running')
        setContinuation({ ...continuation, status: 'unknown' })
      setNotice(
        '本轮已停止。已确认的事实会保留，生成结果可稍后查询，不会自动重试。'
      )
      return
    }
    if (!response || response.status !== 'continue') return
    setResponse((previous) =>
      previous
        ? { ...previous, status: 'complete', nextQuestion: null }
        : previous
    )
    setNotice('已结束本轮提问。现有候选仍可核对、写入或忽略。')
  }

  async function acceptAll(): Promise<void> {
    if (!response || busy || inFlightRef.current || !active) return
    if (
      serializeDraft(latestDraftRef.current) !==
        responseFingerprintRef.current &&
      serializeDraft(latestDraftRef.current) !==
        acceptanceRetryRef.current?.fingerprint
    ) {
      setResponse(null)
      setFollowUpQuestion(null)
      setVisibleQuestionMessageId('')
      setError('草稿内容已更新。请重新整理候选，避免覆盖新的修改。')
      return
    }
    const acceptedResponse = response
    const expectedFingerprint = responseFingerprintRef.current
    const shouldCompose =
      Boolean(client.getStudentResumeTask) &&
      canComposeAfterAcceptance(response, latestDraftRef.current)
    const professional =
      response.mode === 'model' &&
      response.candidateOperation === 'compose_resume'
    const hasClear = response.candidates.some((candidate) =>
      candidate.fields.some((field) => field.operation === 'clear')
    )
    if (hasClear && (!professional || !client.getStudentResumeTask)) {
      setError('清空项目背景需要核对已保存的专业候选后确认，请重新读取任务。')
      return
    }
    const controller = new AbortController()
    const operationId = createEntryId()
    requestIdRef.current = operationId
    requestIntentRef.current = 'compose'
    abortRef.current = controller
    inFlightRef.current = true
    acceptingRef.current = true
    setBusy(true)
    setError('')
    if (acceptanceRef.current?.responseId !== response.requestId)
      acceptanceRef.current = {
        responseId: response.requestId,
        confirmationId: createEntryId(),
        beforeDraft: latestDraftRef.current,
      }
    const isCurrent = () =>
      mounted.current &&
      requestIdRef.current === operationId &&
      !controller.signal.aborted
    let receipt: StudentCandidateSaveReceipt
    try {
      let followUp: StudentCandidateAcceptance['followUp'] =
        acceptanceRetryRef.current?.followUp
      if (client.getStudentResumeTask && !acceptanceRetryRef.current) {
        const task = await client.getStudentResumeTask({
          signal: controller.signal,
        })
        if (!isCurrent()) return
        if (task.kind === 'error')
          throw new Error(
            task.error.message || '暂时无法核对已保存的对话，请重试。'
          )
        if (
          !task.data ||
          task.data.stale ||
          task.data.response?.requestId !== acceptedResponse.requestId ||
          task.data.draftRevision !== acceptedResponse.draftRevision
        )
          throw new Error('这组建议对应的对话已更新，请重新读取后再确认。')
        if (
          hasClear &&
          (task.data.response.mode !== 'model' ||
            task.data.response.candidateOperation !== 'compose_resume' ||
            candidateSignature(task.data.response.candidates) !==
              candidateSignature(acceptedResponse.candidates))
        )
          throw new Error(
            '专业候选与已保存的对话不一致，没有清空项目背景。请重新读取任务。'
          )
        followUp = {
          kind: shouldCompose
            ? 'compose'
            : professional
              ? 'accept_professional'
              : 'save_facts',
          sourceRequestId: acceptedResponse.requestId,
          expectedTaskId: task.data.taskId,
          expectedTaskRevision: task.data.revision,
          confirmationId: acceptanceRef.current.confirmationId,
        }
      }
      if (
        serializeDraft(latestDraftRef.current) !== expectedFingerprint &&
        serializeDraft(latestDraftRef.current) !==
          acceptanceRetryRef.current?.fingerprint
      )
        throw new Error(
          '确认期间简历已修改，已暂停保存和生成，请核对当前内容。'
        )
      receipt = await applyAllCandidates(
        acceptedResponse.candidates,
        expectedFingerprint,
        {
          afterApply: shouldCompose
            ? 'save-and-compose'
            : professional
              ? 'save-and-preview'
              : 'save-only',
          followUp,
          sourceResponse: {
            mode: acceptedResponse.mode,
            candidateOperation: acceptedResponse.candidateOperation,
            requestId: acceptedResponse.requestId,
          },
          signal: controller.signal,
        }
      )
      if (!isCurrent()) return
      if (receipt.kind !== 'saved') {
        if (receipt.retryFingerprint)
          acceptanceRetryRef.current = {
            fingerprint: receipt.retryFingerprint,
            followUp,
          }
        throw new Error(receipt.message)
      }
      acceptanceRetryRef.current = null
    } catch (saveError) {
      if (isCurrent())
        setError(
          saveError instanceof Error
            ? saveError.message
            : '确认内容未能保存，请重试。'
        )
      return
    } finally {
      if (requestIdRef.current === operationId) {
        inFlightRef.current = false
        acceptingRef.current = false
        if (mounted.current) setBusy(false)
      }
    }
    responseFingerprintRef.current = ''
    setContinuation(receipt.continuation ?? null)
    if (professional) setContinuation(null)
    setAcceptedGuidance({
      agent: response.agent,
      nextAction: professional ? 'preview' : 'compose',
    })
    setResponse(null)
    setFollowUpQuestion(response.nextQuestion)
    setError('')
    const accepted: StudentResumeInterviewMessage = {
      id: createEntryId(),
      role: 'assistant',
      content: '已将已确认的内容写入草稿。你可以继续补充其他经历。',
    }
    setHistory((current) => {
      const questionIndex = current.findIndex(
        (message) => message.id === visibleQuestionMessageId
      )
      const next =
        questionIndex === -1
          ? [...current, accepted]
          : [
              ...current.slice(0, questionIndex),
              accepted,
              ...current.slice(questionIndex),
            ]
      return next.slice(-HISTORY_LIMIT)
    })
    requestScroll()
    setNotice('已确认并保存草稿。')
    if (shouldCompose && receipt.continuation?.status === 'ready') {
      continuationFingerprintRef.current = receipt.fingerprint
      setContinuation(receipt.continuation)
      // Use this exact receipt, never prepare/save whichever draft is latest.
      await sendMessage(COMPOSE_MESSAGE, 'compose', {
        continuation: receipt.continuation,
        snapshot: receipt.snapshot,
        fingerprint: receipt.fingerprint,
      })
    }
  }

  function applyRecommendedTemplate(template: StudentResumeTemplate): void {
    if (
      busy ||
      !active ||
      !onApplyTemplate ||
      (response?.candidates.length ?? 0) > 0
    )
      return
    onApplyTemplate(template)
    setAcceptedGuidance({
      agent: response?.agent ?? acceptedGuidance?.agent,
      nextAction: 'preview',
    })
    setFollowUpQuestion(response?.nextQuestion ?? followUpQuestion)
    setResponse(null)
    setNotice('已选择推荐风格，预览会按保存后的版本更新。')
  }

  const responseIsCurrent = Boolean(
    response &&
      response.draftRevision === revision &&
      responseFingerprintRef.current === currentFingerprint
  )
  const hasConversation = Boolean(
    history.length ||
      pendingMessage ||
      response ||
      followUpQuestion ||
      acceptedGuidance
  )
  const hasMaterials = Boolean(
    attachments.length ||
      restoredMaterials.length ||
      response?.materials?.length
  )
  const hasPendingReview = Boolean(
    responseIsCurrent &&
      (response?.candidates.length || response?.agent?.styleRecommendation)
  )
  useEffect(() => {
    onWorkflowStateChange?.({
      busy,
      hasConversation,
      hasMaterials,
      hasPendingReview,
    })
  }, [
    busy,
    hasConversation,
    hasMaterials,
    hasPendingReview,
    onWorkflowStateChange,
  ])

  const isWelcome = history.length === 0 && !pendingMessage && !busy
  const inputDisabled =
    !active ||
    restoringTask ||
    Boolean(taskRestoreError) ||
    (continuation?.status === 'running' && !busy)
  const continuationCurrent = Boolean(
    continuation &&
      continuation.draftRevision === revision &&
      continuationFingerprintRef.current === currentFingerprint
  )
  const questionCardVisible = Boolean(
    response?.nextQuestion || followUpQuestion
  )

  return (
    <section
      aria-label="简历经历对话"
      aria-hidden={!active}
      data-presentation={presentation}
      className={cx(
        'relative flex min-h-0 min-w-0 flex-1 flex-col',
        active ? 'flex' : 'hidden'
      )}
    >
      <div
        role="log"
        ref={messageViewportRef}
        onScroll={updateScrollPosition}
        className={cx(
          'flex min-h-0 flex-1 flex-col overflow-y-auto',
          isWelcome && 'hidden'
        )}
        aria-label="经历对话记录"
        aria-live="polite"
      >
        <div className="mx-auto flex w-full max-w-(--container-width-md) flex-col gap-8 p-4 pt-8">
          {history
            .filter(
              (turn) =>
                !questionCardVisible || turn.id !== visibleQuestionMessageId
            )
            .map((turn) => (
              <Message
                key={turn.id}
                from={turn.role === 'user' ? 'user' : 'assistant'}
                aria-label={turn.role === 'user' ? '你的描述' : 'Agent 回复'}
              >
                <MessageContent
                  className={cx(
                    'break-words leading-relaxed',
                    turn.role === 'user' && 'whitespace-pre-wrap'
                  )}
                >
                  {turn.role === 'user' ? (
                    turn.content
                  ) : (
                    <MessageResponse mode="static">
                      {turn.content}
                    </MessageResponse>
                  )}
                </MessageContent>
              </Message>
            ))}

          {pendingMessage ? (
            <Message from="user" aria-label="你的描述">
              <MessageContent className="whitespace-pre-wrap break-words leading-relaxed">
                {pendingMessage}
              </MessageContent>
            </Message>
          ) : null}

          {busy ? (
            <output className="text-muted-foreground flex items-center gap-2 text-sm">
              <Loader size={16} />
              {attachments.length
                ? '正在读取材料并整理内容…'
                : '正在整理你提供的信息…'}
            </output>
          ) : null}

          {response ? (
            <StudentAgentResult
              agent={response.agent}
              currentTemplate={draft.template}
              reviewPending={response.candidates.length > 0}
              disabled={busy || !active}
              onApplyTemplate={
                onApplyTemplate ? applyRecommendedTemplate : undefined
              }
            />
          ) : null}

          {response ? (
            <InterviewResponseView
              response={response}
              draft={
                acceptanceRef.current?.responseId === response.requestId
                  ? acceptanceRef.current.beforeDraft
                  : draft
              }
              onApplyAll={() => void acceptAll()}
              disabled={busy || !active}
              autoCompose={
                Boolean(client.getStudentResumeTask) &&
                canComposeAfterAcceptance(response, draft)
              }
              onEdit={onEdit}
              onSkip={skipQuestion}
              onQuickAnswer={(answer) => void sendMessage(answer)}
            />
          ) : null}

          {continuationCurrent &&
          continuation &&
          ['ready', 'running', 'unknown', 'interrupted', 'blocked'].includes(
            continuation.status
          ) ? (
            <section aria-label="专业初稿生成" className="w-full space-y-3">
              <p className="text-xs text-muted-foreground">
                {continuation.status === 'ready'
                  ? '经历已保存，可继续本次专业初稿生成。'
                  : continuation.status === 'running'
                    ? '专业初稿正在生成。这里只查询原操作，不会重复提交。'
                    : continuation.status === 'unknown'
                      ? '生成结果尚不确定，重新尝试可能产生另一轮 AI 处理。'
                      : '本次生成未完成，已确认的经历仍保留。'}
              </p>
              <div className="flex flex-wrap gap-2">
                {continuation.status === 'ready' ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy || !active || restoringTask}
                    onClick={() =>
                      void sendMessage(COMPOSE_MESSAGE, 'compose', {
                        continuation,
                        snapshot: {
                          draft: latestDraftRef.current,
                          revision: latestRevisionRef.current,
                        },
                        fingerprint: continuationFingerprintRef.current,
                      })
                    }
                  >
                    继续生成初稿
                  </Button>
                ) : null}
                {continuation.status !== 'ready' &&
                client.getStudentResumeTask ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy || restoringTask}
                    onClick={() => setTaskRestoreEpoch((epoch) => epoch + 1)}
                  >
                    查询生成状态
                  </Button>
                ) : null}
                {['unknown', 'interrupted', 'blocked'].includes(
                  continuation.status
                ) ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy || !active || restoringTask}
                    onClick={() => void sendMessage(COMPOSE_MESSAGE, 'compose')}
                  >
                    重新尝试生成初稿
                  </Button>
                ) : null}
              </div>
            </section>
          ) : null}

          {!response && acceptedGuidance && !continuation ? (
            <section aria-label="简历下一步" className="w-full space-y-3">
              <p className="text-xs leading-relaxed text-foreground">
                {acceptedGuidance.nextAction === 'preview'
                  ? '本轮内容已确认。接下来查看排版，下载当前保存的简历。'
                  : '经历已确认。接下来可以整理专业表述，再选择风格预览。'}
              </p>
              {acceptedGuidance.agent?.styleRecommendation ? (
                <StudentAgentResult
                  agent={acceptedGuidance.agent}
                  currentTemplate={draft.template}
                  reviewPending={false}
                  contentAccepted
                  disabled={busy || !active}
                  onApplyTemplate={
                    onApplyTemplate ? applyRecommendedTemplate : undefined
                  }
                />
              ) : null}
              <div className="flex flex-wrap gap-2">
                {acceptedGuidance.nextAction === 'compose' ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy || !active}
                    onClick={() => void sendMessage(COMPOSE_MESSAGE, 'compose')}
                  >
                    生成专业简历
                  </Button>
                ) : null}
                {onPreview ? (
                  <Button
                    type="button"
                    size="sm"
                    variant={
                      acceptedGuidance.nextAction === 'preview'
                        ? 'default'
                        : 'outline'
                    }
                    disabled={busy || !active}
                    onClick={onPreview}
                  >
                    预览并下载
                  </Button>
                ) : null}
              </div>
            </section>
          ) : null}

          {!response && followUpQuestion ? (
            <NextQuestionCard
              question={followUpQuestion}
              onSkip={skipQuestion}
              onQuickAnswer={(answer) => void sendMessage(answer)}
            />
          ) : null}

          {error ? (
            <div
              role="alert"
              className="border-destructive/30 bg-destructive/5 space-y-3 rounded-lg border p-4 text-sm text-destructive"
            >
              {error}
            </div>
          ) : null}
          {notice ? (
            <output className="text-xs text-muted-foreground">{notice}</output>
          ) : null}
        </div>
      </div>

      <div
        className={cx(
          'right-0 bottom-0 left-0 flex justify-center px-3 sm:px-4',
          isWelcome
            ? 'relative z-20 min-h-0 flex-1 overflow-y-auto'
            : 'relative z-30 shrink-0 pb-4'
        )}
      >
        <div
          className={cx(
            'relative w-full',
            isWelcome
              ? 'mx-auto max-w-(--container-width-md) space-y-8 pt-12 pb-8'
              : 'max-w-(--container-width-md)'
          )}
        >
          <div
            className={cx(
              isWelcome && 'mx-auto w-full max-w-(--container-width-sm)'
            )}
          >
            {isWelcome ? <Welcome /> : null}
            {restoringTask ? (
              <output className="flex items-center gap-2 text-xs text-muted-foreground">
                <LoaderCircle
                  aria-hidden="true"
                  className="size-3.5 animate-spin"
                />
                正在恢复简历任务…
              </output>
            ) : null}
            {taskRestoreError ? (
              <div
                role="alert"
                className="border-destructive/30 bg-destructive/5 space-y-3 rounded-lg border p-4 text-sm text-destructive"
              >
                <p>{taskRestoreError}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setTaskRestoreEpoch((epoch) => epoch + 1)}
                >
                  重试恢复对话
                </Button>
              </div>
            ) : null}
            {restoredMaterials.length > 0 ? (
              <section
                aria-label="已恢复的材料"
                className="mb-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground"
              >
                <span className="sr-only">已恢复材料：</span>
                {restoredMaterials.map((material) => (
                  <span
                    key={material.id}
                    title={material.filename}
                    className="bg-muted text-muted-foreground flex h-7 max-w-60 items-center gap-1.5 rounded-full border py-0 pr-2 pl-2.5 text-xs font-medium"
                  >
                    <Paperclip className="size-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">{material.filename}</span>
                  </span>
                ))}
                {restoredMaterials.some(
                  (material) => material.requiresReupload
                ) ? (
                  <p className="w-full text-xs">
                    图片原件未存储；需要再次识别时，请重新上传原图。
                  </p>
                ) : null}
              </section>
            ) : null}
            {attachmentError ? (
              <p
                role="alert"
                className="mb-3 whitespace-pre-wrap text-xs leading-relaxed text-destructive"
              >
                {attachmentError}
              </p>
            ) : null}
            <InputBox
              isWelcomeMode={isWelcome}
              className="bg-background/5 w-full"
              suggestions={
                isWelcome ? (
                  <div className="flex min-h-16 w-full max-w-full flex-wrap items-center justify-center gap-2 px-4 sm:w-fit sm:px-0">
                    {QUICK_STARTS.map((starter) => (
                      <Button
                        key={starter.label}
                        type="button"
                        variant="outline"
                        size="sm"
                        className="text-muted-foreground cursor-pointer rounded-full px-4 text-xs font-normal"
                        disabled={inputDisabled}
                        onClick={() => void sendMessage(starter.message)}
                      >
                        {starter.label}
                      </Button>
                    ))}
                  </div>
                ) : undefined
              }
              tools={
                hasWritingMaterial(draft) ? (
                  <PromptInputButton
                    aria-label={
                      draft.basics.summary.trim() ||
                      draft.projects.some((entry) => entry.summary.trim()) ||
                      draft.internships.some((entry) => entry.summary.trim())
                        ? '润色现有内容'
                        : '生成专业初稿'
                    }
                    title="根据已确认资料整理专业表述"
                    size="icon-sm"
                    disabled={
                      busy ||
                      !active ||
                      restoringTask ||
                      Boolean(taskRestoreError) ||
                      continuation?.status === 'running'
                    }
                    onClick={() => void sendMessage(COMPOSE_MESSAGE, 'compose')}
                  >
                    <Sparkles className="size-4" />
                  </PromptInputButton>
                ) : undefined
              }
              value={message}
              onValueChange={updateMessage}
              files={attachments}
              onFilesSelected={addMaterialFiles}
              onRemoveFile={(index) => {
                const next = attachmentsRef.current.filter(
                  (_, selected) => selected !== index
                )
                attachmentsRef.current = next
                setAttachments(next)
                setAttachmentError('')
              }}
              onSubmit={() => void sendMessage()}
              onStop={active ? stopInterview : undefined}
              status={busy ? 'busy' : 'ready'}
              disabled={inputDisabled}
              accept={MATERIAL_FILE_ACCEPT}
              placeholder={
                attachments.length
                  ? '可以补充想投的方向，或直接发送材料…'
                  : '上传材料，或写下你的经历、求职方向和要求…'
              }
              hint={
                <div className="space-y-1 text-[11px] leading-5">
                  <div className="flex flex-wrap justify-between gap-x-3">
                    <span>PDF、Word、文本、图片 · 最多 12 份</span>
                    {attachments.length > 0 ? (
                      <span>单个 ≤12 MB，合计 ≤30 MB</span>
                    ) : null}
                  </div>
                  <p>
                    启用 AI 时，发送会将提取内容或图片交给当前配置的 AI
                    服务。建议经你确认后才写入简历。
                  </p>
                </div>
              }
            />
            {response?.status === 'continue' ? (
              <div className="mt-1 flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={stopInterview}
                  className="h-6 px-2 text-[11px]"
                >
                  结束采访
                </Button>
              </div>
            ) : null}
          </div>
          {isWelcome && onApplyTemplate && onOpenTemplates ? (
            <TemplateShowcase
              selectedTemplate={draft.template}
              disabled={inputDisabled || busy}
              onSelectTemplate={onApplyTemplate}
              onOpenTemplates={onOpenTemplates}
            />
          ) : null}
        </div>
      </div>
    </section>
  )
}

const AGENT_TOOL_LABELS: Record<
  StudentResumeAgentResult['steps'][number]['tool'],
  string
> = {
  read_resume: '检查已有资料',
  assess_resume: '检查待补信息',
  collect_facts: '整理经历事实',
  compose_resume: '组织专业表述',
  recommend_style: '选择合适风格',
}

const AGENT_STATUS_LABELS: Record<StudentResumeAgentResult['status'], string> =
  {
    completed: '本轮已完成',
    needs_input: '等你补充信息',
    needs_review: '等你核对候选',
    limited: '本轮已达处理上限',
    cancelled: '本轮已停止',
    outcome_unknown: '本轮结果待确认',
    failed: '本轮未完成',
  }

function StudentAgentResult({
  agent,
  currentTemplate,
  reviewPending,
  contentAccepted = false,
  disabled,
  onApplyTemplate,
}: {
  agent?: StudentResumeAgentResult
  currentTemplate: StudentResumeTemplate
  reviewPending: boolean
  contentAccepted?: boolean
  disabled: boolean
  onApplyTemplate?: (template: StudentResumeTemplate) => void
}): ReactElement | null {
  if (!agent) return null
  const recommendation = agent.styleRecommendation
  const recommendedOption =
    recommendation && isStudentResumeTemplate(recommendation.template)
      ? STUDENT_RESUME_TEMPLATES.find(
          (option) => option.id === recommendation.template
        )
      : null
  return (
    <section aria-label="Agent 本轮处理结果" className="w-full space-y-3">
      <p className="text-xs font-medium text-foreground">
        {contentAccepted && agent.status === 'needs_review'
          ? '本轮内容已确认'
          : AGENT_STATUS_LABELS[agent.status]}
      </p>
      {agent.steps.length > 0 ? (
        <Task
          title={`本轮实际执行 ${agent.steps.length} 步`}
          defaultOpen={agent.steps.some((step) => step.status === 'failed')}
        >
          {agent.steps.map((step) => (
            <div key={step.id} className="text-muted-foreground text-sm">
              <p className="font-medium">
                {AGENT_TOOL_LABELS[step.tool] ?? '处理资料'} ·{' '}
                {step.status === 'failed' ? '未完成' : '已完成'}
              </p>
              <p>
                {step.status === 'reused' ? '复用已有结果 · ' : ''}
                {step.summary}
              </p>
            </div>
          ))}
        </Task>
      ) : null}
      {agent.status === 'needs_input' ? (
        <p className="text-xs text-muted-foreground">
          下一步：继续补充缺少的信息，也可以上传已有材料。
        </p>
      ) : null}
      {['failed', 'limited', 'cancelled', 'outcome_unknown'].includes(
        agent.status
      ) ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          已确认简历未改变。调整输入后可重试；图片不在待发送列表时请重新上传。
        </p>
      ) : null}
      {reviewPending ? (
        <p className="text-xs text-muted-foreground">
          下一步：核对候选内容，确认后再写入简历。
        </p>
      ) : null}
      {recommendedOption && recommendation ? (
        <div className="space-y-2 border-t border-border/60 pt-2">
          <p className="text-xs font-medium">
            建议风格：{recommendedOption.label}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {recommendation.reason}
          </p>
          {onApplyTemplate ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={
                disabled ||
                reviewPending ||
                (!reviewPending && currentTemplate === recommendation.template)
              }
              onClick={() => onApplyTemplate(recommendation.template)}
            >
              {!reviewPending && currentTemplate === recommendation.template
                ? '已应用该风格'
                : '应用该风格'}
            </Button>
          ) : null}
          {reviewPending ? (
            <p className="text-[11px] text-muted-foreground">
              先确认这组内容，再应用风格，避免丢失待审建议。
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

function InterviewResponseView({
  response,
  draft,
  onApplyAll,
  onEdit,
  onSkip,
  onQuickAnswer,
  disabled,
  autoCompose,
}: {
  response: StudentResumeInterviewResponse
  draft: StudentResumeDraft
  onApplyAll: () => void
  onEdit?: () => void
  onSkip: () => void
  onQuickAnswer: (answer: string) => void
  disabled: boolean
  autoCompose: boolean
}): ReactElement {
  return (
    <div className="mr-auto w-full space-y-4">
      {response.materials?.length ? (
        <section aria-label="材料处理结果" className="w-full">
          <Task title="材料读取情况" defaultOpen>
            <ul className="space-y-2">
              {response.materials.map((material) => (
                <li key={material.id} className="text-xs leading-relaxed">
                  <p className="break-all font-medium">
                    {material.filename}{' '}
                    <span className="font-normal text-muted-foreground">
                      ·{' '}
                      {material.status === 'ready'
                        ? '已读取，待核对'
                        : material.status === 'needs_text'
                          ? '需要补充文字'
                          : '未能读取'}
                    </span>
                  </p>
                  {material.message ? (
                    <p className="mt-0.5 text-muted-foreground">
                      {material.message}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </Task>
        </section>
      ) : null}
      {response.mode === 'guided' && response.candidates.length === 0 ? (
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-muted-foreground">
            这次使用基础问题引导。你的回答不会自动变成简历字段，可以继续手动填写。
          </p>
          {onEdit ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onEdit}
              className="mt-3"
            >
              改用手动填写
            </Button>
          ) : null}
        </div>
      ) : null}

      {response.candidates.length > 0 ? (
        <HumanInputSurface
          aria-label="待确认内容"
          approval
          title={<h3>核对本轮内容</h3>}
          description={`${response.candidates.length} 组建议 · 尚未写入`}
          actions={
            <>
              <span className="mr-auto text-xs text-muted-foreground">
                核对后一起填入，随后仍可撤销。
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={onApplyAll}
                disabled={disabled}
              >
                <Check aria-hidden="true" className="size-3.5" />
                {autoCompose
                  ? '确认经历并生成专业初稿'
                  : `确认并填入全部（${response.candidates.length} 组）`}
              </Button>
            </>
          }
        >
          <Accordion multiple>
            {response.candidates.map((candidate) => (
              <AccordionItem
                key={candidate.proposalId}
                value={candidate.proposalId}
                className="border-border/70 mb-3 rounded-md border px-3"
                render={
                  <article
                    aria-label={`待确认的${groupLabel(candidate.collection)}`}
                  />
                }
              >
                <AccordionTrigger className="items-center gap-3 hover:no-underline">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">
                      {candidateTitle(draft, candidate)}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {groupLabel(candidate.collection)} ·{' '}
                      {candidate.isNewEntry ? '新增' : '修改'} ·{' '}
                      {candidate.fields.length} 项内容
                    </span>
                  </span>
                </AccordionTrigger>
                <AccordionContent keepMounted>
                  <dl className="space-y-4">
                    {candidate.fields.map((field) => {
                      const operation: unknown = field.operation
                      const original = originalValue(
                        draft,
                        candidate,
                        field.field
                      )
                      const label = fieldLabel(
                        candidate.collection,
                        field.field
                      )
                      return (
                        <div key={`${candidate.proposalId}-${field.field}`}>
                          <dt className="mb-2 text-xs font-medium text-foreground">
                            {label}
                            {field.field === 'summary' &&
                            field.value === original &&
                            candidate.fields.some(
                              (item) => item.operation === 'clear'
                            )
                              ? ' · 职责保持不变，供核对'
                              : ''}
                          </dt>
                          <dd className="space-y-2">
                            <ApprovalDiff
                              before={displayFieldValue(
                                candidate.collection,
                                field.field,
                                original
                              )}
                              after={
                                operation === 'clear'
                                  ? '清空项目背景'
                                  : displayFieldValue(
                                      candidate.collection,
                                      field.field,
                                      field.value
                                    )
                              }
                            />
                            {field.source.quote ? (
                              <Accordion>
                                <AccordionItem
                                  value={`${candidate.proposalId}-${field.field}-source`}
                                >
                                  <AccordionTrigger>
                                    查看{label}的依据
                                  </AccordionTrigger>
                                  <AccordionContent keepMounted>
                                    <p className="whitespace-pre-wrap break-words text-muted-foreground">
                                      {field.source.messageId.startsWith(
                                        'draft:'
                                      )
                                        ? '已确认草稿'
                                        : field.source.messageId.startsWith(
                                              'material:'
                                            )
                                          ? `材料「${response.materials?.find((material) => material.id === field.source.messageId)?.filename ?? '上传文件'}」（待核对）`
                                          : '用户原话'}
                                      ：“{field.source.quote}”
                                    </p>
                                  </AccordionContent>
                                </AccordionItem>
                              </Accordion>
                            ) : null}
                          </dd>
                        </div>
                      )
                    })}
                  </dl>
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </HumanInputSurface>
      ) : null}

      {response.nextQuestion ? (
        <NextQuestionCard
          question={response.nextQuestion}
          onSkip={onSkip}
          onQuickAnswer={onQuickAnswer}
        />
      ) : null}

      {response.status === 'skipped' ? (
        <p className="text-xs text-muted-foreground">
          已跳过这一轮，之后可以继续补充。
        </p>
      ) : null}

      {response.warnings.map((warning) => (
        <p key={warning} className="text-muted-foreground text-sm leading-6">
          {warning}
        </p>
      ))}

      {!response.nextQuestion && response.status === 'continue' ? (
        <p className="text-xs text-muted-foreground">
          还可以继续描述其他经历，或先查看简历预览。
        </p>
      ) : null}
    </div>
  )
}

function NextQuestionCard({
  question,
  onSkip,
  onQuickAnswer,
}: {
  question: StudentResumeInterviewQuestion
  onSkip: () => void
  onQuickAnswer: (answer: string) => void
}): ReactElement {
  const hasDegreeOptions =
    question.collection === 'education' && question.field === 'degree'
  return (
    <HumanInputSurface
      aria-label="后续问题"
      title={
        <>
          <p className="text-xs text-muted-foreground">再补充一点</p>
          <h3>{question.question}</h3>
        </>
      }
      description={
        <>
          {question.reason}
          {!question.optional ? ' 建议补充这项信息，也可以稍后再填。' : ''}
        </>
      }
      actions={
        question.canSkip ? (
          <>
            <span className="mr-auto text-xs text-muted-foreground">
              {question.optional ? '选填，可稍后补充' : '可以稍后手动补充'}
            </span>
            <Button type="button" size="sm" variant="ghost" onClick={onSkip}>
              跳过此问题
            </Button>
          </>
        ) : undefined
      }
    >
      {hasDegreeOptions ? (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            可点选，也可以在下方输入其他学历。
          </p>
          <fieldset className="flex min-w-0 flex-wrap gap-2 border-0 p-0">
            <legend className="sr-only">学历快捷回答</legend>
            {DEGREE_QUICK_ANSWERS.map((answer) => (
              <Button
                key={answer.label}
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onQuickAnswer(answer.message)}
              >
                {answer.label}
              </Button>
            ))}
          </fieldset>
        </div>
      ) : null}
    </HumanInputSurface>
  )
}
