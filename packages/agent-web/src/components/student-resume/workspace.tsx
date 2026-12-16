/**
 * MIT License
 *
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 * Copyright (c) 2025 ShadcnStore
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

// Complete workspace layout adapted from DeerFlow chat-page/chat-box and
// ai-elements/artifact at a68dc2a1a01d776e45cee10b600105beef44f059 (MIT).
// Existing Career Agent state and persistence remain the implementation owners.

import {
  ArrowDownToLine,
  Award,
  BookOpen,
  BriefcaseBusiness,
  Check,
  ChevronDown,
  ChevronUp,
  CircleHelp,
  Eye,
  Files,
  FileText,
  GraduationCap,
  ListChecks,
  LoaderCircle,
  MessageSquare,
  Pencil,
  Plus,
  RotateCw,
  Save,
  Trash2,
  UsersRound,
  Wrench,
  X,
} from 'lucide-react'
import Image from 'next/image'
import {
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  Artifact,
  ArtifactActions,
  ArtifactContent,
  ArtifactHeader,
  ArtifactTitle,
} from '@/components/deerflow/artifact-panel'
import { DeerflowChatBox } from '@/components/deerflow/chat-box'
import { Button } from '@/components/deerflow/ui/button'
import {
  WorkspaceHeader,
  WorkspaceSidebarTrigger,
} from '@/components/deerflow/workspace-header'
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
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import type { AgentApiClient, ApiResult } from '@/lib/api/client'
import type {
  StudentAwardDraft,
  StudentCampusActivityDraft,
  StudentEducationDraft,
  StudentInternshipDraft,
  StudentProjectDraft,
  StudentResumeDocument,
  StudentResumeDraft,
  StudentResumeInterviewCandidate,
  StudentResumePdf,
  StudentResumeSaveRequest,
  StudentResumeTemplate,
  StudentSkillDraft,
} from '@/lib/api/types'
import { cx } from '@/lib/cx'
import {
  clearStudentConversationSession,
  serializeStudentDraftSnapshot as serializeDraft,
} from '@/lib/student-conversation-session'
import {
  RESUME_TEMPLATE_LABELS,
  resumeTemplateOriginLabel,
  resumeTemplateSamplePath,
  STUDENT_RESUME_TEMPLATES,
  type StudentTemplateOption,
} from '@/lib/student-templates'
import {
  type ConversationWorkflowState,
  type StudentCandidateAcceptance,
  type StudentCandidateSaveReceipt,
  StudentResumeConversation,
} from './conversation'
import { DeliveryCheck } from './delivery-check'
import { ResumePdfViewer } from './pdf-viewer'

type SaveStatus = 'loading' | 'new' | 'saving' | 'saved' | 'error'
type PreviewStatus = 'empty' | 'rendering' | 'ready' | 'incomplete' | 'error'

type StudentClient = Pick<
  AgentApiClient,
  | 'getCurrentStudentResume'
  | 'saveCurrentStudentResume'
  | 'deleteCurrentStudentResume'
  | 'renderCurrentStudentResumePdf'
  | 'interviewStudentResume'
  | 'importStudentResumeMaterials'
  | 'getStudentResumeTask'
>

interface StudentResumeWorkspaceProps {
  client: StudentClient
  scopeKey: string
  onUnsavedChange?: (dirty: boolean) => void
}

interface AppliedInterviewFillReceipt {
  beforeDraft: StudentResumeDraft
  afterFingerprint: string
  count: number
}

const EMPTY_DRAFT = (): StudentResumeDraft => ({
  schemaVersion: 1,
  template: 'campus-clean',
  basics: {
    name: '',
    email: '',
    phone: '',
    headline: '',
    url: '',
    location: '',
    summary: '',
  },
  education: [],
  internships: [],
  projects: [],
  campusActivities: [],
  awards: [],
  skills: [],
})

const TEMPLATE_OPTIONS = STUDENT_RESUME_TEMPLATES

const DEGREE_CHOICES = [
  { value: 'Diploma', label: '专科 / 大专' },
  { value: 'Associate', label: '副学士' },
  { value: 'Bachelor', label: '本科' },
  { value: 'Master', label: '硕士' },
  { value: 'Doctor', label: '博士' },
  { value: 'High School', label: '高中' },
  { value: 'Middle School', label: '初中' },
]

const SKILL_LEVEL_CHOICES = [
  { value: 'Novice', label: '初学' },
  { value: 'Beginner', label: '入门' },
  { value: 'Intermediate', label: '熟悉' },
  { value: 'Advanced', label: '熟练' },
  { value: 'Expert', label: '精通' },
  { value: 'Master', label: '专家' },
]

function choicesForField(key: string): Array<{ value: string; label: string }> {
  if (key === 'degree') return DEGREE_CHOICES
  if (key === 'level') return SKILL_LEVEL_CHOICES
  return []
}

type CollectionKey =
  | 'education'
  | 'internships'
  | 'projects'
  | 'campusActivities'
  | 'awards'
  | 'skills'

type StudentEntry =
  | StudentEducationDraft
  | StudentInternshipDraft
  | StudentProjectDraft
  | StudentCampusActivityDraft
  | StudentAwardDraft
  | StudentSkillDraft

type EntryText = Record<string, string>

interface EntryField {
  key: string
  label: string
  placeholder: string
  multiline?: boolean
  half?: boolean
}

interface CollectionDefinition {
  key: CollectionKey
  label: string
  addLabel: string
  icon: typeof GraduationCap
  intro: string
  fields: EntryField[]
}

const COLLECTIONS: CollectionDefinition[] = [
  {
    key: 'education',
    label: '教育经历',
    addLabel: '添加教育经历',
    icon: GraduationCap,
    intro: '学校、专业和预计毕业时间会帮助招聘者快速了解你的背景。',
    fields: [
      { key: 'institution', label: '学校', placeholder: '例如：XX 大学' },
      {
        key: 'area',
        label: '专业',
        placeholder: '例如：计算机科学与技术',
        half: true,
      },
      { key: 'degree', label: '学历', placeholder: '选择学历', half: true },
      {
        key: 'startDate',
        label: '开始时间',
        placeholder: '例如：2022-09',
        half: true,
      },
      {
        key: 'endDate',
        label: '毕业时间',
        placeholder: '例如：2026-06（在读可填预计时间）',
        half: true,
      },
      {
        key: 'score',
        label: '成绩 / 排名（选填）',
        placeholder: '只填写准确且愿意展示的信息',
        half: true,
      },
      {
        key: 'courses',
        label: '相关课程（选填）',
        placeholder: '例如：数据结构、概率统计、数据库',
        multiline: true,
      },
      {
        key: 'summary',
        label: '补充说明（选填）',
        placeholder: '研究方向、课程设计等能证明能力的内容',
        multiline: true,
      },
    ],
  },
  {
    key: 'projects',
    label: '项目经历',
    addLabel: '添加项目经历',
    icon: FileText,
    intro: '课程设计、个人项目、开源贡献和毕业设计都可以写在这里。',
    fields: [
      { key: 'name', label: '项目名称', placeholder: '项目或课程设计名称' },
      { key: 'url', label: '项目链接（选填）', placeholder: 'https://…' },
      {
        key: 'startDate',
        label: '开始时间',
        placeholder: '例如：2025-03',
        half: true,
      },
      {
        key: 'endDate',
        label: '结束时间（选填）',
        placeholder: '例如：2025-06',
        half: true,
      },
      {
        key: 'summary',
        label: '你负责什么，做出了什么',
        placeholder:
          '描述个人负责部分、技术方法和实际结果。没有数字也可以写可展示的产物。',
        multiline: true,
      },
      {
        key: 'description',
        label: '补充背景（选填）',
        placeholder: '项目服务于什么问题？只写你确定的信息。',
        multiline: true,
      },
      {
        key: 'keywords',
        label: '技能与技术（选填）',
        placeholder: '用逗号分隔，例如：Python, FastAPI, PostgreSQL',
        multiline: true,
      },
    ],
  },
  {
    key: 'internships',
    label: '实习经历',
    addLabel: '添加实习经历',
    icon: BriefcaseBusiness,
    intro: '还没有实习经历很正常，可以先填写项目和校园经历。',
    fields: [
      { key: 'name', label: '公司 / 组织', placeholder: '实际工作或实习单位' },
      { key: 'position', label: '职位', placeholder: '岗位或团队角色' },
      {
        key: 'startDate',
        label: '开始时间',
        placeholder: '例如：2025-06',
        half: true,
      },
      {
        key: 'endDate',
        label: '结束时间（选填）',
        placeholder: '例如：2025-09',
        half: true,
      },
      {
        key: 'summary',
        label: '工作内容与成果',
        placeholder: '写清自己的任务、行动和交付结果；没有把握的数字可以不写。',
        multiline: true,
      },
      { key: 'url', label: '相关链接（选填）', placeholder: 'https://…' },
      {
        key: 'keywords',
        label: '技能与关键词（选填）',
        placeholder: '用逗号分隔',
        multiline: true,
      },
    ],
  },
  {
    key: 'campusActivities',
    label: '校园经历',
    addLabel: '添加校园经历',
    icon: UsersRound,
    intro: '社团、学生组织、志愿服务、竞赛中的实际工作都可以记录。',
    fields: [
      {
        key: 'organization',
        label: '组织 / 活动',
        placeholder: '例如：学院学生会',
      },
      {
        key: 'position',
        label: '担任角色（选填）',
        placeholder: '例如：活动组织成员',
      },
      {
        key: 'startDate',
        label: '开始时间',
        placeholder: '例如：2024-09',
        half: true,
      },
      {
        key: 'endDate',
        label: '结束时间（选填）',
        placeholder: '例如：2025-06',
        half: true,
      },
      {
        key: 'summary',
        label: '参与内容与实际结果',
        placeholder: '写你本人做了什么、和谁合作以及完成了什么。',
        multiline: true,
      },
      { key: 'url', label: '相关链接（选填）', placeholder: 'https://…' },
    ],
  },
  {
    key: 'awards',
    label: '竞赛与奖项',
    addLabel: '添加奖项',
    icon: Award,
    intro: '仅填写获得的奖项和对应的组织方，保留名称与时间准确。',
    fields: [
      { key: 'title', label: '奖项 / 竞赛名称', placeholder: '准确的奖项名称' },
      {
        key: 'awarder',
        label: '颁发机构（选填）',
        placeholder: '组织或颁奖单位',
      },
      {
        key: 'date',
        label: '获得时间（选填）',
        placeholder: '例如：2025-05',
        half: true,
      },
      {
        key: 'summary',
        label: '补充说明（选填）',
        placeholder: '个人承担的工作或参赛项目',
        multiline: true,
      },
    ],
  },
  {
    key: 'skills',
    label: '专业技能',
    addLabel: '添加技能组',
    icon: Wrench,
    intro: '选用能在课程、项目或作品中举例说明的技能。',
    fields: [
      { key: 'name', label: '技能类别', placeholder: '例如：编程语言' },
      {
        key: 'keywords',
        label: '掌握的技能',
        placeholder: '例如：Python、TypeScript、SQL',
        multiline: true,
      },
      {
        key: 'level',
        label: '熟悉程度（选填）',
        placeholder: '例如：熟悉 / 了解',
      },
    ],
  },
]

const TEMPLATE_OPTIONS_FOR_ENTRY: Record<
  CollectionKey,
  Omit<StudentEntry, 'id'>
> = {
  education: {
    institution: '',
    url: '',
    degree: '',
    area: '',
    startDate: '',
    endDate: '',
    score: '',
    courses: '',
    summary: '',
  } as Omit<StudentEducationDraft, 'id'>,
  internships: {
    name: '',
    position: '',
    startDate: '',
    endDate: '',
    summary: '',
    url: '',
    keywords: '',
  } as Omit<StudentInternshipDraft, 'id'>,
  projects: {
    name: '',
    description: '',
    url: '',
    startDate: '',
    endDate: '',
    keywords: '',
    summary: '',
  } as Omit<StudentProjectDraft, 'id'>,
  campusActivities: {
    organization: '',
    position: '',
    startDate: '',
    endDate: '',
    summary: '',
    url: '',
  } as Omit<StudentCampusActivityDraft, 'id'>,
  awards: { awarder: '', title: '', date: '', summary: '' } as Omit<
    StudentAwardDraft,
    'id'
  >,
  skills: { name: '', level: '', keywords: '' } as Omit<
    StudentSkillDraft,
    'id'
  >,
}

function createEntryId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `student-entry-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function emptyDraft(): StudentResumeDraft {
  return EMPTY_DRAFT()
}

function hasDraftContent(draft: StudentResumeDraft): boolean {
  if (Object.values(draft.basics).some((value) => value.trim().length > 0)) {
    return true
  }
  return (
    [
      draft.education,
      draft.internships,
      draft.projects,
      draft.campusActivities,
      draft.awards,
      draft.skills,
    ] as const
  ).some((entries) =>
    entries.some((entry) =>
      Object.entries(entry).some(
        ([key, value]) =>
          key !== 'id' && typeof value === 'string' && value.trim().length > 0
      )
    )
  )
}

const EMPTY_WORKFLOW: ConversationWorkflowState = {
  busy: false,
  hasConversation: false,
  hasMaterials: false,
  hasPendingReview: false,
}

const INTERVIEW_BASICS_FIELDS = new Set([
  'name',
  'email',
  'phone',
  'headline',
  'url',
  'location',
  'summary',
])

function applyInterviewCandidates(
  draft: StudentResumeDraft,
  candidates: StudentResumeInterviewCandidate[],
  allowProjectBackgroundClear = false
): StudentResumeDraft | null {
  const next: StudentResumeDraft = {
    ...draft,
    basics: { ...draft.basics },
    education: [...draft.education],
    internships: [...draft.internships],
    projects: [...draft.projects],
    campusActivities: [...draft.campusActivities],
    awards: [...draft.awards],
    skills: [...draft.skills],
  }
  const proposalIds = new Set<string>()
  const targets = new Set<string>()
  const entryIds = new Set(
    COLLECTIONS.flatMap((collection) =>
      next[collection.key].map((entry) => entry.id)
    )
  )

  for (const candidate of candidates) {
    if (
      !candidate.proposalId ||
      proposalIds.has(candidate.proposalId) ||
      candidate.fields.length === 0
    )
      return null
    proposalIds.add(candidate.proposalId)

    if (candidate.collection === 'basics') {
      if (candidate.isNewEntry) return null
      const target = `basics:${candidate.entryId}`
      if (targets.has(target)) return null
      targets.add(target)
      const fields = new Set<string>()
      for (const field of candidate.fields) {
        if (
          !INTERVIEW_BASICS_FIELDS.has(field.field) ||
          fields.has(field.field) ||
          field.operation !== undefined ||
          !field.value.trim() ||
          !field.source.quote.trim()
        )
          return null
        fields.add(field.field)
        next.basics[field.field as keyof StudentResumeDraft['basics']] =
          field.value
      }
      continue
    }

    const definition = COLLECTIONS.find(
      (collection) => collection.key === candidate.collection
    )
    if (!definition) return null
    const target = `${candidate.collection}:${candidate.entryId}`
    if (targets.has(target)) return null
    targets.add(target)

    const entries = next[candidate.collection] as StudentEntry[]
    const existingIndex = entries.findIndex(
      (entry) => entry.id === candidate.entryId
    )
    if (candidate.isNewEntry) {
      if (existingIndex !== -1 || entryIds.has(candidate.entryId)) return null
      entryIds.add(candidate.entryId)
    } else if (existingIndex === -1) {
      return null
    }

    const hasClear = candidate.fields.some(
      (field) => field.operation === 'clear'
    )
    if (
      hasClear &&
      (!allowProjectBackgroundClear ||
        candidate.collection !== 'projects' ||
        candidate.isNewEntry ||
        !candidate.fields.some(
          (field) =>
            field.operation === undefined &&
            field.field === 'summary' &&
            field.value.trim()
        ))
    )
      return null

    const acceptedFields = new Set<string>()
    for (const field of candidate.fields) {
      // Validate the wire operation without narrowing away malformed input.
      const operation: unknown = field.operation
      if (
        !definition.fields.some((allowed) => allowed.key === field.field) ||
        acceptedFields.has(field.field) ||
        (operation === 'clear'
          ? field.field !== 'description' || field.value !== ''
          : operation !== undefined || !field.value.trim()) ||
        !field.source.quote.trim()
      )
        return null
      acceptedFields.add(field.field)
    }

    const existing =
      existingIndex === -1
        ? {
            ...TEMPLATE_OPTIONS_FOR_ENTRY[candidate.collection],
            id: candidate.entryId,
          }
        : entries[existingIndex]
    const updated = { ...existing } as unknown as Record<string, string>
    for (const field of candidate.fields) updated[field.field] = field.value
    const candidateEntries = [...entries]
    if (existingIndex === -1)
      candidateEntries.push(updated as unknown as StudentEntry)
    else candidateEntries[existingIndex] = updated as unknown as StudentEntry
    ;(next[candidate.collection] as StudentEntry[]) = candidateEntries
  }

  return next
}

function ApiError({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-destructive/25 bg-destructive/5 px-3 py-2.5 text-sm leading-relaxed text-destructive"
    >
      {message}
    </div>
  )
}

function formatApiDetails(
  details: Array<{ path?: string; message: string }> | undefined
): string {
  if (!details?.length) return ''
  return [...new Set(details.map((detail) => detail.message))].join('；')
}

function StatusMark({ status }: { status: SaveStatus }) {
  const copy: Record<SaveStatus, { label: string; className: string }> = {
    loading: { label: '正在读取草稿', className: 'text-muted-foreground' },
    new: { label: '新建草稿', className: 'text-muted-foreground' },
    saving: { label: '保存中', className: 'text-muted-foreground' },
    saved: {
      label: '已保存',
      className: 'text-emerald-700 dark:text-emerald-400',
    },
    error: { label: '保存未完成', className: 'text-destructive' },
  }
  const current = copy[status]
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 text-xs',
        current.className
      )}
      aria-live="polite"
    >
      {status === 'saving' || status === 'loading' ? (
        <LoaderCircle className="size-3.5 animate-spin" />
      ) : status === 'saved' ? (
        <Check className="size-3.5" />
      ) : null}
      {current.label}
    </span>
  )
}

function FormField({
  id,
  label,
  value,
  placeholder,
  multiline,
  onChange,
}: Omit<EntryField, 'key'> & {
  id: string
  value: string
  onChange: (value: string) => void
}) {
  const choices = choicesForField(id.split('-').at(-1) ?? '')
  return (
    <div className={cx('min-w-0 space-y-1.5', multiline && 'sm:col-span-2')}>
      <label className="text-sm font-medium" htmlFor={id}>
        {label}
      </label>
      {choices.length > 0 ? (
        <Select
          items={[{ value: '', label: placeholder ?? '请选择' }, ...choices]}
          value={value}
          onValueChange={(next) => onChange(next ?? '')}
        >
          <SelectTrigger id={id} className="w-full">
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">{placeholder ?? '请选择'}</SelectItem>
            {choices.map((choice) => (
              <SelectItem key={choice.value} value={choice.value}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : multiline ? (
        <Textarea
          id={id}
          value={value}
          placeholder={placeholder}
          rows={3}
          onChange={(event) => onChange(event.currentTarget.value)}
          className="min-h-[86px] resize-y text-sm leading-relaxed"
        />
      ) : (
        <Input
          id={id}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.currentTarget.value)}
          className="h-10 text-sm"
        />
      )}
    </div>
  )
}

function TemplateTile({
  option,
  selected,
  disabled,
  onSelect,
}: {
  option: StudentTemplateOption
  selected: boolean
  disabled: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={option.label}
      aria-describedby={`template-description-${option.id}`}
      disabled={disabled}
      className={cx(
        'group flex min-w-0 flex-col gap-2 rounded-md border-2 p-4 text-left transition-colors',
        selected ? 'border-primary' : 'border-muted hover:border-accent'
      )}
    >
      <span className="relative flex w-full shrink-0 justify-center rounded-md border bg-muted p-3">
        <TemplatePaper option={option} />
        <span
          aria-hidden="true"
          className="absolute bottom-1 right-1.5 text-[9px] text-muted-foreground"
        >
          合成示例
        </span>
      </span>
      <span className="min-w-0 pt-0.5">
        <span className="block text-sm font-medium text-foreground">
          {option.label}
        </span>
        <span className="mt-1 block text-xs text-muted-foreground">
          {resumeTemplateOriginLabel(option)}
        </span>
        <span
          id={`template-description-${option.id}`}
          className="mt-1 block text-xs leading-relaxed text-muted-foreground"
        >
          {option.description}
        </span>
        <span className="mt-2 block text-xs leading-relaxed text-muted-foreground">
          {option.structure}
        </span>
        {selected ? (
          <span className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-primary">
            <Check className="size-3" />
            当前模板
          </span>
        ) : null}
      </span>
    </button>
  )
}

function TemplatePaper({
  option,
}: {
  option: StudentTemplateOption
}): ReactElement {
  return (
    <Image
      src={resumeTemplateSamplePath(option.id)}
      alt=""
      aria-hidden="true"
      loading="lazy"
      width={144}
      height={204}
      sizes="144px"
      className="h-[204px] w-[144px] rounded-[2px] bg-white object-contain shadow-sm ring-1 ring-black/5"
    />
  )
}

export function StudentResumeWorkspace({
  client,
  scopeKey,
  onUnsavedChange,
}: StudentResumeWorkspaceProps): ReactElement {
  const [draft, setDraft] = useState<StudentResumeDraft>(emptyDraft)
  const [loaded, setLoaded] = useState(false)
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('loading')
  const [saveError, setSaveError] = useState('')
  const [revision, setRevision] = useState(0)

  const [previewStatus, setPreviewStatus] = useState<PreviewStatus>('empty')
  const [previewError, setPreviewError] = useState('')
  const [previewRevision, setPreviewRevision] = useState<number | null>(null)
  const [previewFilename, setPreviewFilename] = useState('resume.pdf')
  const [pdfUrl, setPdfUrl] = useState('')
  const [previewPageInfo, setPreviewPageInfo] = useState<{
    src: string
    count: number
  } | null>(null)
  const [previewMetadata, setPreviewMetadata] = useState<
    | (Pick<
        StudentResumePdf,
        'revision' | 'template' | 'sha256' | 'integrity' | 'inspection'
      > & { url: string })
    | null
  >(null)
  const [downloadWarning, setDownloadWarning] = useState<{
    url: string
    revision: number
    template: StudentResumeTemplate
    sha256: string
  } | null>(null)
  const [previewNavigation, setPreviewNavigation] = useState<{
    src: string
    page: number
    requestId: number
  }>()
  const navigationId = useRef(0)
  const [focusField, setFocusField] = useState<string>()
  const [editorMode, setEditorMode] = useState<'chat' | 'edit' | 'check'>(
    'chat'
  )
  const [conversationEpoch, setConversationEpoch] = useState(0)
  const [compact, setCompact] = useState(false)
  const [showTemplates, setShowTemplates] = useState(false)
  const [previewRequested, setPreviewRequested] = useState(false)
  const [artifactClosed, setArtifactClosed] = useState(false)
  const [workflow, setWorkflow] =
    useState<ConversationWorkflowState>(EMPTY_WORKFLOW)
  const [showRestartConfirmation, setShowRestartConfirmation] = useState(false)
  const [restartError, setRestartError] = useState('')
  const [restarting, setRestarting] = useState(false)
  const [appliedInterviewFill, setAppliedInterviewFill] =
    useState<AppliedInterviewFillReceipt | null>(null)
  const [notice, setNotice] = useState('')
  const scopeGeneration = useRef(0)
  const revisionRef = useRef(0)
  const documentIdRef = useRef<string | null>(null)
  const deliveryStageRef = useRef<
    'draft' | 'facts_confirmed' | 'professional' | 'legacy'
  >('draft')
  const acceptancePendingRef = useRef(false)
  const pendingConfirmationRef = useRef<{
    beforeDraft: StudentResumeDraft
    beforeFingerprint: string
    fingerprint: string
    payload: StudentResumeSaveRequest
  } | null>(null)
  const draftRef = useRef(draft)
  const savedFingerprintRef = useRef('')
  const mountedRef = useRef(false)
  const lastScopeKey = useRef(scopeKey)
  const maintenance = useRef<'idle' | 'clearing'>('idle')
  const savingPromiseRef = useRef<Promise<void> | null>(null)
  const previewGeneration = useRef(0)
  const initialPreviewAttempted = useRef(false)
  const draftFingerprint = useMemo(() => serializeDraft(draft), [draft])
  const dirty = loaded && draftFingerprint !== savedFingerprintRef.current
  const documentHasContent = useMemo(() => hasDraftContent(draft), [draft])
  const showDocumentStage =
    !artifactClosed &&
    (documentHasContent || previewRequested || Boolean(pdfUrl))

  const reportWorkflowState = useCallback((next: ConversationWorkflowState) => {
    setWorkflow((current) =>
      current.busy === next.busy &&
      current.hasConversation === next.hasConversation &&
      current.hasMaterials === next.hasMaterials &&
      current.hasPendingReview === next.hasPendingReview
        ? current
        : next
    )
  }, [])

  useEffect(() => {
    onUnsavedChange?.(dirty)
  }, [dirty, onUnsavedChange])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      scopeGeneration.current += 1
      previewGeneration.current += 1
    }
  }, [])

  useEffect(() => {
    const scopeChanged = lastScopeKey.current !== scopeKey
    lastScopeKey.current = scopeKey
    const generation = ++scopeGeneration.current
    previewGeneration.current += 1
    initialPreviewAttempted.current = false
    const reset = emptyDraft()
    setAppliedInterviewFill(null)
    draftRef.current = reset
    savedFingerprintRef.current = serializeDraft(reset)
    revisionRef.current = 0
    documentIdRef.current = null
    deliveryStageRef.current = 'draft'
    acceptancePendingRef.current = false
    pendingConfirmationRef.current = null
    setDraft(reset)
    setRevision(0)
    setLoaded(false)
    setPreviewMetadata(null)
    setDownloadWarning(null)
    setPreviewNavigation(undefined)
    setFocusField(undefined)
    setSaveStatus('loading')
    setSaveError('')
    setPreviewStatus('empty')
    setPreviewRevision(null)
    setPreviewError('')
    setPreviewRequested(false)
    setArtifactClosed(false)
    setWorkflow(EMPTY_WORKFLOW)
    setNotice('')
    if (scopeChanged) {
      setConversationEpoch((epoch) => epoch + 1)
      setEditorMode('chat')
    }
    setPdfUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous)
      return ''
    })

    void client
      .getCurrentStudentResume()
      .then((result) => {
        if (!mountedRef.current || generation !== scopeGeneration.current)
          return
        if (result.kind === 'error') {
          setSaveStatus('error')
          setSaveError(result.error.message || '简历草稿读取失败，请重试。')
          setLoaded(true)
          return
        }
        if (result.data) {
          draftRef.current = result.data.draft
          savedFingerprintRef.current = serializeDraft(result.data.draft)
          revisionRef.current = result.data.revision
          documentIdRef.current = result.data.id
          deliveryStageRef.current = result.data.metadata?.stage ?? 'legacy'
          setDraft(result.data.draft)
          setRevision(result.data.revision)
          setSaveStatus('saved')
        } else {
          setSaveStatus('new')
        }
        setLoaded(true)
      })
      .catch((error: unknown) => {
        if (!mountedRef.current || generation !== scopeGeneration.current)
          return
        setSaveStatus('error')
        setSaveError(
          error instanceof Error ? error.message : '简历草稿读取失败，请重试。'
        )
        setLoaded(true)
      })
  }, [client, scopeKey])

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined
    const media = window.matchMedia('(max-width: 767px)')
    const update = () => setCompact(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  const updateDraft = useCallback(
    (updater: (current: StudentResumeDraft) => StudentResumeDraft) => {
      const next = updater(draftRef.current)
      draftRef.current = next
      setDraft(next)
      setNotice('')
      setPreviewStatus((status) => (status === 'ready' ? 'ready' : status))
    },
    []
  )

  const persistLatest = useCallback(async () => {
    if (!loaded || maintenance.current === 'clearing') return
    if (acceptancePendingRef.current) return
    if (pendingConfirmationRef.current) {
      setSaveError(
        '本次确认尚未保存。请回到对话重试确认，或撤销本次填入后继续。'
      )
      return
    }
    if (savingPromiseRef.current) return savingPromiseRef.current
    const generation = scopeGeneration.current
    const operation = (async () => {
      let attempts = 0
      while (
        mountedRef.current &&
        generation === scopeGeneration.current &&
        maintenance.current === 'idle' &&
        !acceptancePendingRef.current &&
        !pendingConfirmationRef.current &&
        serializeDraft(draftRef.current) !== savedFingerprintRef.current
      ) {
        attempts += 1
        if (attempts > 20) {
          setSaveStatus('error')
          setSaveError('修改次数过多，保存暂时停止。请稍后重试。')
          return
        }
        const snapshot = draftRef.current
        const fingerprint = serializeDraft(snapshot)
        setSaveStatus('saving')
        setSaveError('')
        const result = await client.saveCurrentStudentResume({
          draft: snapshot,
          expectedRevision: revisionRef.current,
        })
        if (!mountedRef.current || generation !== scopeGeneration.current)
          return
        if (result.kind === 'error') {
          setSaveStatus('error')
          setSaveError(
            result.error.code === 'student_resume_revision_conflict'
              ? '另一处已经保存了更新的草稿。请重新读取后再继续，避免覆盖新内容。'
              : result.error.message || '草稿保存失败，当前编辑仍保留在页面中。'
          )
          return
        }
        revisionRef.current = result.data.revision
        documentIdRef.current = result.data.id
        if (result.data.metadata)
          deliveryStageRef.current = result.data.metadata.stage
        setRevision(result.data.revision)
        savedFingerprintRef.current = fingerprint
        if (serializeDraft(draftRef.current) === fingerprint) {
          setSaveStatus('saved')
        }
      }
      if (mountedRef.current && generation === scopeGeneration.current) {
        setSaveStatus('saved')
      }
    })()
    savingPromiseRef.current = operation
    try {
      await operation
    } finally {
      if (savingPromiseRef.current === operation)
        savingPromiseRef.current = null
    }
  }, [client, loaded])

  useEffect(() => {
    if (!loaded || draftFingerprint === savedFingerprintRef.current)
      return undefined
    const timer = window.setTimeout(() => void persistLatest(), 550)
    return () => window.clearTimeout(timer)
  }, [draftFingerprint, loaded, persistLatest])

  useEffect(
    () => () => {
      if (pdfUrl) URL.revokeObjectURL(pdfUrl)
    },
    [pdfUrl]
  )

  const renderPdf = useCallback(async () => {
    if (!loaded) return
    setPreviewRequested(true)
    const generation = ++previewGeneration.current
    const scope = scopeGeneration.current
    setPreviewStatus('rendering')
    setPreviewError('')
    if (!draftRef.current.basics.name.trim()) {
      setPreviewStatus('incomplete')
      setPreviewError(
        '请先补充姓名。可以继续对话或使用辅助编辑，已有内容会保留。'
      )
      return
    }
    if (serializeDraft(draftRef.current) !== savedFingerprintRef.current) {
      setNotice('正在先保存最新修改，保存完成后再生成预览。')
      await persistLatest()
      if (
        !mountedRef.current ||
        scope !== scopeGeneration.current ||
        generation !== previewGeneration.current
      )
        return
      if (serializeDraft(draftRef.current) !== savedFingerprintRef.current) {
        setSaveError(
          (previous) => previous || '尚有修改未保存，预览暂不能更新。'
        )
        setPreviewStatus('error')
        setPreviewError('最新修改未能保存，请先重试保存，再更新预览。')
        return
      }
    }
    const expectedRevision = revisionRef.current
    const fingerprint = serializeDraft(draftRef.current)
    setNotice('')
    const result: ApiResult<StudentResumePdf> =
      await client.renderCurrentStudentResumePdf({ expectedRevision })
    if (
      !mountedRef.current ||
      generation !== previewGeneration.current ||
      revisionRef.current !== expectedRevision ||
      serializeDraft(draftRef.current) !== fingerprint
    ) {
      if (mountedRef.current && generation === previewGeneration.current) {
        setPreviewStatus(pdfUrl ? 'ready' : 'empty')
      }
      return
    }
    if (result.kind === 'error') {
      setPreviewStatus(
        result.error.code === 'student_resume_not_ready'
          ? 'incomplete'
          : 'error'
      )
      setPreviewError(
        result.error.code === 'student_resume_not_ready'
          ? `请根据检查补充信息：${formatApiDetails(result.error.details) || result.error.message}。可以继续对话，确认后再更新预览。`
          : `${result.error.message || 'PDF 生成失败，请检查内容后重试。'}${formatApiDetails(result.error.details) ? `（${formatApiDetails(result.error.details)}）` : ''}`
      )
      return
    }
    if (
      result.data.revision !== expectedRevision ||
      result.data.template !== draftRef.current.template
    ) {
      setPreviewStatus('empty')
      return
    }
    const nextUrl = URL.createObjectURL(result.data.blob)
    const report = result.data.inspection
    const inspection =
      result.data.integrity === 'verified' &&
      report?.revision === result.data.revision &&
      report.template === result.data.template &&
      report.pdfSha256 === result.data.sha256
        ? report
        : undefined
    setPreviewMetadata({
      url: nextUrl,
      revision: result.data.revision,
      template: result.data.template,
      sha256: result.data.sha256,
      integrity: result.data.integrity,
      inspection,
    })
    setPdfUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous)
      return nextUrl
    })
    setPreviewRevision(result.data.revision)
    setPreviewFilename(result.data.filename)
    setPreviewStatus('ready')
    setNotice(
      inspection
        ? 'PDF 已生成，可以查看交付检查，并核对预览中的显示效果和经历事实。'
        : 'PDF 已生成。自动检查尚未完成，可以打开交付检查查看。'
    )
  }, [client, loaded, persistLatest, pdfUrl])

  useEffect(() => {
    if (!loaded || initialPreviewAttempted.current) return
    initialPreviewAttempted.current = true
    if (
      revisionRef.current > 0 &&
      draftRef.current.basics.name.trim() &&
      ['professional', 'legacy'].includes(deliveryStageRef.current)
    )
      void renderPdf()
  }, [loaded, renderPdf])

  const selectTemplate = useCallback(
    (template: StudentResumeTemplate) => {
      if (!loaded) return
      updateDraft((current) => ({ ...current, template }))
      setShowTemplates(false)
      if (
        draftRef.current.basics.name.trim() &&
        deliveryStageRef.current !== 'facts_confirmed'
      ) {
        setArtifactClosed(false)
        void renderPdf()
      } else {
        setNotice(
          '已选择排版风格。确认专业初稿后生成 PDF，也可以明确预览当前草稿。'
        )
      }
    },
    [loaded, renderPdf, updateDraft]
  )

  const downloadPdf = useCallback(() => {
    if (
      !pdfUrl ||
      previewStatus !== 'ready' ||
      previewRevision !== revisionRef.current ||
      dirty
    )
      return
    const anchor = document.createElement('a')
    anchor.href = pdfUrl
    anchor.download = previewFilename
    anchor.click()
    setNotice('已发起当前已保存版本的 PDF 下载，请在浏览器下载列表查看。')
  }, [dirty, pdfUrl, previewFilename, previewRevision, previewStatus])

  const prepareInterview = useCallback(
    async (expectedFingerprint?: string) => {
      const generation = scopeGeneration.current
      if (
        expectedFingerprint &&
        serializeDraft(draftRef.current) !== expectedFingerprint
      )
        throw new Error('确认后简历又有修改，已暂停自动生成。')
      if (serializeDraft(draftRef.current) !== savedFingerprintRef.current) {
        await persistLatest()
      }
      if (serializeDraft(draftRef.current) !== savedFingerprintRef.current) {
        throw new Error('草稿尚未保存。请先处理保存提示，再继续采访。')
      }
      if (
        !mountedRef.current ||
        generation !== scopeGeneration.current ||
        maintenance.current !== 'idle' ||
        (expectedFingerprint &&
          serializeDraft(draftRef.current) !== expectedFingerprint)
      )
        throw new Error('简历已变化或当前操作已停止，已暂停生成。')
      return { draft: draftRef.current, revision: revisionRef.current }
    },
    [persistLatest]
  )

  const addEntry = useCallback(
    (collection: CollectionKey) => {
      const entry = {
        id: createEntryId(),
        ...TEMPLATE_OPTIONS_FOR_ENTRY[collection],
      }
      updateDraft((current) => ({
        ...current,
        [collection]: [...current[collection], entry],
      }))
    },
    [updateDraft]
  )

  const patchEntry = useCallback(
    (collection: CollectionKey, id: string, key: string, value: string) => {
      updateDraft((current) => ({
        ...current,
        [collection]: current[collection].map((entry) =>
          entry.id === id ? { ...entry, [key]: value } : entry
        ),
      }))
    },
    [updateDraft]
  )

  const removeEntry = useCallback(
    (collection: CollectionKey, id: string) => {
      updateDraft((current) => ({
        ...current,
        [collection]: current[collection].filter((entry) => entry.id !== id),
      }))
    },
    [updateDraft]
  )

  const applyInterviewCandidatesFromResponse = useCallback(
    async (
      candidates: StudentResumeInterviewCandidate[],
      expectedFingerprint: string,
      acceptance: StudentCandidateAcceptance
    ): Promise<StudentCandidateSaveReceipt> => {
      if (acceptancePendingRef.current)
        return { kind: 'failed', message: '正在保存本次确认，请稍候。' }
      const generation = scopeGeneration.current
      const documentId = documentIdRef.current
      const hasClear = candidates.some((candidate) =>
        candidate.fields.some((field) => field.operation === 'clear')
      )
      const stillCurrent = () =>
        mountedRef.current &&
        generation === scopeGeneration.current &&
        maintenance.current === 'idle' &&
        !acceptance.signal.aborted
      let saveOperation: Promise<void> | null = null
      let saved = false
      acceptancePendingRef.current = true
      try {
        // Finish a preceding autosave before applying this exact candidate batch.
        // Its loop sees acceptancePending and cannot save the accepted facts alone.
        if (savingPromiseRef.current) await savingPromiseRef.current
        const retry = pendingConfirmationRef.current
        const isRetry = Boolean(
          retry &&
            retry.beforeFingerprint === expectedFingerprint &&
            retry.payload.followUp?.confirmationId ===
              acceptance.followUp?.confirmationId &&
            retry.fingerprint === serializeDraft(draftRef.current)
        )
        if (
          !stillCurrent() ||
          documentIdRef.current !== documentId ||
          (!isRetry && serializeDraft(draftRef.current) !== expectedFingerprint)
        )
          return {
            kind: 'superseded',
            message: '简历内容已变化或确认已取消，本次生成已暂停。',
          }
        const beforeDraft =
          isRetry && retry ? retry.beforeDraft : draftRef.current
        const allowProjectBackgroundClear = Boolean(
          client.getStudentResumeTask &&
            acceptance.afterApply === 'save-and-preview' &&
            acceptance.sourceResponse?.mode === 'model' &&
            acceptance.sourceResponse.candidateOperation === 'compose_resume' &&
            acceptance.followUp?.kind === 'accept_professional' &&
            acceptance.sourceResponse.requestId ===
              acceptance.followUp.sourceRequestId
        )
        if (!allowProjectBackgroundClear && hasClear)
          return {
            kind: 'failed',
            message:
              '清空项目背景需要核对已保存的专业候选后确认，请重新读取任务。',
          }
        const nextDraft =
          isRetry && retry
            ? retry.payload.draft
            : applyInterviewCandidates(
                beforeDraft,
                candidates,
                allowProjectBackgroundClear
              )
        if (!nextDraft)
          return {
            kind: 'failed',
            message:
              '部分建议无法安全匹配当前简历，没有写入任何字段。请重新提问。',
          }
        const fingerprint = serializeDraft(nextDraft)
        setAppliedInterviewFill({
          beforeDraft,
          afterFingerprint: fingerprint,
          count: candidates.length,
        })
        updateDraft(() => nextDraft)
        // Accepting facts is not an automatic delivery request, even on an old API.
        if (acceptance.afterApply !== 'save-and-preview')
          deliveryStageRef.current = 'facts_confirmed'
        setSaveStatus('saving')
        setSaveError('')
        const payload: StudentResumeSaveRequest =
          isRetry && retry
            ? retry.payload
            : {
                draft: nextDraft,
                expectedRevision: revisionRef.current,
                ...(acceptance.followUp
                  ? {
                      followUp: {
                        ...acceptance.followUp,
                        expectedDocumentId: documentId,
                      },
                    }
                  : {}),
              }
        pendingConfirmationRef.current = {
          beforeDraft,
          beforeFingerprint: expectedFingerprint,
          fingerprint,
          payload,
        }
        const matchesSavedConfirmation = (
          document: StudentResumeDocument | null
        ): document is StudentResumeDocument =>
          Boolean(
            document &&
              (documentId === null || document.id === documentId) &&
              document.revision === payload.expectedRevision + 1 &&
              serializeDraft(document.draft) === fingerprint &&
              (!hasClear || document.metadata?.stage === 'professional') &&
              (payload.followUp?.kind !== 'compose' ||
                document.continuation?.confirmationId ===
                  payload.followUp.confirmationId)
          )
        let reconciled: StudentResumeDocument | null = null
        if (isRetry) {
          const current = await client.getCurrentStudentResume()
          if (!stillCurrent())
            return { kind: 'superseded', message: '确认已取消，没有开始生成。' }
          if (current.kind === 'ok' && matchesSavedConfirmation(current.data))
            reconciled = current.data
        }
        const save = reconciled
          ? Promise.resolve({ kind: 'ok' as const, data: reconciled })
          : client.saveCurrentStudentResume(payload, {
              signal: acceptance.signal,
            })
        const operation = save.then(
          () => undefined,
          () => undefined
        )
        saveOperation = operation
        savingPromiseRef.current = operation
        let result = await save
        if (savingPromiseRef.current === operation)
          savingPromiseRef.current = null
        if (!mountedRef.current || generation !== scopeGeneration.current)
          return {
            kind: 'superseded',
            message: '当前简历已切换，本次生成已暂停。',
          }
        if (result.kind === 'error') {
          // An uncertain HTTP response may follow a committed transaction. Read
          // the canonical receipt before offering the same confirmation again.
          if (
            stillCurrent() &&
            result.error.code !== 'student_resume_revision_conflict'
          ) {
            try {
              const current = await client.getCurrentStudentResume()
              if (
                current.kind === 'ok' &&
                matchesSavedConfirmation(current.data)
              )
                result = { kind: 'ok', data: current.data }
            } catch {
              /* Keep the exact pending confirmation for explicit retry. */
            }
          }
        }
        if (!mountedRef.current || generation !== scopeGeneration.current)
          return {
            kind: 'superseded',
            message: '当前简历已切换，本次生成已暂停。',
          }
        if (result.kind === 'error') {
          const message =
            result.error.code === 'student_resume_revision_conflict'
              ? '另一处已经保存了更新的草稿。请重新读取后再继续，避免覆盖新内容。'
              : result.error.message ||
                '确认内容未能保存；当前编辑仍保留，没有开始生成。'
          setSaveStatus('error')
          setSaveError(message)
          return { kind: 'failed', message, retryFingerprint: fingerprint }
        }
        if (
          serializeDraft(result.data.draft) !== fingerprint ||
          (documentId !== null && result.data.id !== documentId) ||
          (hasClear && result.data.metadata?.stage !== 'professional')
        ) {
          setSaveStatus('error')
          setSaveError('保存结果与本次确认不一致，已暂停生成。请重新读取草稿。')
          return {
            kind: 'failed',
            message: '保存结果与本次确认不一致，已暂停生成。',
            retryFingerprint: fingerprint,
          }
        }
        revisionRef.current = result.data.revision
        documentIdRef.current = result.data.id
        savedFingerprintRef.current = fingerprint
        saved = true
        pendingConfirmationRef.current = null
        if (result.data.metadata)
          deliveryStageRef.current = result.data.metadata.stage
        setRevision(result.data.revision)
        if (!stillCurrent() || serializeDraft(draftRef.current) !== fingerprint)
          return {
            kind: 'superseded',
            message:
              '确认已保存，但期间内容发生变化或操作已取消，已暂停自动生成。',
          }
        if (
          acceptance.afterApply === 'save-and-compose' &&
          result.data.continuation &&
          (result.data.continuation.documentId !== result.data.id ||
            result.data.continuation.draftRevision !== result.data.revision ||
            result.data.continuation.confirmationId !==
              acceptance.followUp?.confirmationId ||
            result.data.continuation.sourceRequestId !==
              acceptance.followUp?.sourceRequestId)
        )
          return {
            kind: 'failed',
            message: '生成授权与本次保存不一致，已暂停生成。请重新读取任务。',
          }
        setSaveStatus('saved')
        setNotice(`已确认并保存 ${candidates.length} 组建议。`)
        if (acceptance.afterApply === 'save-and-preview') void renderPdf()
        return {
          kind: 'saved',
          snapshot: { draft: nextDraft, revision: result.data.revision },
          fingerprint,
          continuation: result.data.continuation,
        }
      } catch (error) {
        const message =
          error instanceof Error ? error.message : '保存未完成，已暂停生成。'
        if (mountedRef.current && generation === scopeGeneration.current) {
          setSaveStatus('error')
          setSaveError(message)
        }
        return {
          kind: 'failed',
          message,
          retryFingerprint: pendingConfirmationRef.current?.fingerprint,
        }
      } finally {
        if (saveOperation && savingPromiseRef.current === saveOperation)
          savingPromiseRef.current = null
        if (generation === scopeGeneration.current) {
          acceptancePendingRef.current = false
          // A manual edit made while confirmation was saving remains a separate save.
          if (serializeDraft(draftRef.current) !== savedFingerprintRef.current)
            setSaveStatus((status) => (status === 'saving' ? 'new' : status))
          if (
            saved &&
            stillCurrent() &&
            serializeDraft(draftRef.current) !== savedFingerprintRef.current
          )
            void persistLatest()
        }
      }
    },
    [client, updateDraft, renderPdf, persistLatest]
  )

  const undoInterviewFill = useCallback(() => {
    if (!appliedInterviewFill) return
    if (
      serializeDraft(draftRef.current) !== appliedInterviewFill.afterFingerprint
    ) {
      setAppliedInterviewFill(null)
      setEditorMode('edit')

      setNotice(
        '写入后简历又有修改。为保留这些内容，请手动恢复需要撤回的字段。'
      )
      return
    }
    pendingConfirmationRef.current = null
    updateDraft(() => appliedInterviewFill.beforeDraft)
    setAppliedInterviewFill(null)
    setNotice(
      `已撤销本次 ${appliedInterviewFill.count} 组建议。草稿会重新保存。`
    )
  }, [appliedInterviewFill, updateDraft])

  const restartResume = useCallback(async () => {
    if (restarting) return
    maintenance.current = 'clearing'
    setRestarting(true)
    setRestartError('')
    await savingPromiseRef.current
    let result: ApiResult<null>
    try {
      result = await client.deleteCurrentStudentResume()
    } catch (deleteError) {
      setRestarting(false)
      maintenance.current = 'idle'
      setRestartError(
        deleteError instanceof Error
          ? deleteError.message
          : '简历未能删除，现有内容仍保留。'
      )
      return
    }
    setRestarting(false)
    maintenance.current = 'idle'
    if (result.kind === 'error') {
      setRestartError(result.error.message || '简历未能删除，现有内容仍保留。')
      return
    }
    const reset = emptyDraft()
    clearStudentConversationSession(scopeKey)
    setAppliedInterviewFill(null)
    revisionRef.current = 0
    documentIdRef.current = null
    deliveryStageRef.current = 'draft'
    pendingConfirmationRef.current = null
    draftRef.current = reset
    savedFingerprintRef.current = serializeDraft(reset)
    setRevision(0)
    setDraft(reset)
    setSaveStatus('new')
    setPreviewMetadata(null)
    setDownloadWarning(null)
    setPreviewNavigation(undefined)
    setFocusField(undefined)
    setSaveError('')
    setPreviewStatus('empty')
    setPreviewRevision(null)
    setPreviewError('')
    previewGeneration.current += 1
    setPreviewRequested(false)
    setWorkflow(EMPTY_WORKFLOW)
    setNotice('已清除当前简历，可以从空白草稿重新开始。')
    setConversationEpoch((epoch) => epoch + 1)
    setEditorMode('chat')

    setPdfUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous)
      return ''
    })
    setShowRestartConfirmation(false)
  }, [client, restarting, scopeKey])

  const currentTemplate =
    TEMPLATE_OPTIONS.find((option) => option.id === draft.template) ??
    TEMPLATE_OPTIONS[0]
  const previewIsStale = Boolean(
    pdfUrl && (dirty || previewRevision !== revision)
  )
  const currentPdfMetadata =
    previewMetadata?.url === pdfUrl &&
    previewMetadata.revision === previewRevision
      ? previewMetadata
      : null
  const currentInspection = currentPdfMetadata?.inspection
  const previewPageCount =
    (previewPageInfo?.src === pdfUrl ? previewPageInfo.count : null) ??
    currentInspection?.actualPages ??
    null
  const hasBlockingInspection =
    currentInspection?.checks.some((check) => check.status === 'blocking') ??
    false
  const documentTitle = draft.basics.name.trim()
    ? `${draft.basics.name.trim()}的简历`
    : '简历工作台'
  const hasWorkspaceTitle = documentHasContent || workflow.hasConversation

  const openArtifact = (mode: 'chat' | 'edit' | 'check' = 'chat') => {
    setArtifactClosed(false)
    setPreviewRequested(true)
    setEditorMode(mode)
  }
  const closeArtifact = () => {
    setArtifactClosed(true)
    setEditorMode('chat')
  }
  const requestPdfDownload = () => {
    if (
      hasBlockingInspection &&
      !previewIsStale &&
      previewStatus === 'ready' &&
      currentPdfMetadata
    ) {
      setDownloadWarning({
        url: pdfUrl,
        revision: currentPdfMetadata.revision,
        template: currentPdfMetadata.template,
        sha256: currentPdfMetadata.sha256,
      })
      return
    }
    downloadPdf()
  }

  useEffect(() => {
    if (editorMode !== 'edit' || !focusField) return
    const parts = focusField.split('.')
    let targetId: string | undefined
    if (
      parts[0] === 'basics' &&
      ['name', 'email', 'phone'].includes(parts[1])
    ) {
      targetId = `basics-${parts[1]}`
    } else {
      const collection = COLLECTIONS.find((item) => item.key === parts[0])
      const index = Number(parts[1])
      if (
        collection &&
        Number.isSafeInteger(index) &&
        index >= 0 &&
        collection.fields.some((field) => field.key === parts[2])
      ) {
        const entry = (draftRef.current[collection.key] as StudentEntry[])[
          index
        ]
        if (entry) targetId = `${collection.key}-${entry.id}-${parts[2]}`
      }
    }
    if (targetId) {
      const target = document.getElementById(targetId)
      target?.focus({ preventScroll: true })
      target?.scrollIntoView?.({ block: 'center' })
    }
    setFocusField(undefined)
  }, [editorMode, focusField])
  const artifact = (
    <Artifact className="size-full">
      <ArtifactHeader className="px-2">
        <div className="flex min-w-0 items-center gap-1">
          <ArtifactTitle className="min-w-0">
            <div className="truncate px-2" title={previewFilename}>
              {pdfUrl ? previewFilename : '简历文件'}
            </div>
          </ArtifactTitle>
          {previewPageCount ? (
            <output
              aria-label="实际 PDF 页数"
              className="shrink-0 text-xs text-muted-foreground"
            >
              {previewPageCount} 页
            </output>
          ) : null}
        </div>
        <ArtifactActions>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="手动编辑"
            title="手动编辑"
            onClick={() => openArtifact('edit')}
            className="size-8 text-muted-foreground hover:text-foreground"
          >
            <Pencil className="size-4" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="查看 PDF 预览"
            title="简历预览"
            onClick={() => setEditorMode('chat')}
            className="size-8 text-muted-foreground hover:text-foreground"
          >
            <Eye className="size-4" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="更换模板"
            title="更换模板"
            onClick={() => setShowTemplates(true)}
            className="size-8 text-muted-foreground hover:text-foreground"
          >
            <BookOpen className="size-4" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label="交付检查"
            title="交付检查"
            onClick={() => setEditorMode('check')}
            className="h-8 gap-1 px-2 text-muted-foreground hover:text-foreground"
          >
            <ListChecks className="size-4" />
            <span className="hidden sm:inline">检查</span>
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={pdfUrl ? '更新预览' : '生成 PDF'}
            title={pdfUrl ? '更新预览' : '生成 PDF'}
            onClick={() => void renderPdf()}
            disabled={!loaded || previewStatus === 'rendering'}
            className="size-8 text-muted-foreground hover:text-foreground"
          >
            {previewStatus === 'rendering' ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <RotateCw className="size-4" />
            )}
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="下载当前 PDF"
            title="下载当前 PDF"
            onClick={requestPdfDownload}
            disabled={!pdfUrl || previewIsStale || previewStatus !== 'ready'}
            className="size-8 text-muted-foreground hover:text-foreground"
          >
            <ArrowDownToLine className="size-4" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="关闭简历文件"
            title="关闭简历文件"
            onClick={closeArtifact}
            className="size-8 text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" />
          </Button>
        </ArtifactActions>
      </ArtifactHeader>
      <ArtifactContent className="flex min-h-0 flex-col p-0">
        <section
          aria-label="简历预览"
          hidden={editorMode !== 'chat'}
          className="flex min-h-0 flex-1 flex-col"
        >
          <span className="sr-only">
            {currentTemplate.label} ·{' '}
            {previewStatus === 'ready' ? `版本 ${previewRevision}` : '真实 PDF'}
          </span>
          <div className="relative size-full min-h-0 overflow-hidden">
            <div className="relative size-full overflow-hidden">
              {pdfUrl ? (
                <ResumePdfViewer
                  key={pdfUrl}
                  src={pdfUrl}
                  navigation={
                    previewNavigation?.src === pdfUrl
                      ? previewNavigation
                      : undefined
                  }
                  onPageCount={(count) =>
                    setPreviewPageInfo({ src: pdfUrl, count })
                  }
                />
              ) : null}
              {!pdfUrl ? (
                <PreviewEmpty
                  status={previewStatus}
                  name={draft.basics.name}
                  error={previewError}
                  factsConfirmed={
                    deliveryStageRef.current === 'facts_confirmed'
                  }
                />
              ) : null}
              {previewStatus === 'rendering' ? (
                <div
                  aria-live="polite"
                  className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/85 px-6 text-center backdrop-blur-[2px]"
                >
                  <LoaderCircle className="size-7 animate-spin text-primary" />
                  <p className="text-sm font-medium">正在排版并生成 PDF</p>
                  <p className="text-xs text-muted-foreground">
                    生成后这里的文件会用于下载。
                  </p>
                </div>
              ) : null}
              {previewIsStale && previewStatus !== 'rendering' ? (
                <div
                  aria-live="polite"
                  className="absolute inset-x-4 top-4 flex items-center justify-between gap-3 rounded-lg border border-amber-500/20 bg-background/95 px-3 py-2.5 shadow-sm backdrop-blur"
                >
                  <span className="text-xs leading-relaxed text-foreground">
                    内容或模板已有修改。这是上次保存版本的预览。
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void renderPdf()}
                    className="shrink-0"
                  >
                    更新
                  </Button>
                </div>
              ) : null}
              {previewStatus === 'incomplete' && previewError && pdfUrl ? (
                <output className="absolute inset-x-4 bottom-4 rounded-lg border border-border bg-background/95 p-3 text-xs leading-relaxed text-muted-foreground">
                  {previewError}
                </output>
              ) : null}
              {previewStatus === 'error' && previewError ? (
                <div
                  role="alert"
                  className="absolute inset-x-4 bottom-4 rounded-lg border border-destructive/20 bg-background/95 p-3 shadow-sm backdrop-blur"
                >
                  <p className="text-xs leading-relaxed text-destructive">
                    {previewError}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void renderPdf()}
                    className="mt-2"
                  >
                    重试
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        </section>
        <div
          hidden={editorMode !== 'check'}
          className="min-h-0 flex-1 overflow-y-auto p-4"
        >
          <DeliveryCheck
            inspection={currentInspection}
            integrity={currentPdfMetadata?.integrity}
            stale={previewIsStale}
            rendering={previewStatus === 'rendering'}
            hasPdf={Boolean(pdfUrl)}
            generationError={previewError || undefined}
            onRecheck={() => void renderPdf()}
            onEdit={(fieldPath) => {
              setEditorMode('edit')
              setFocusField(fieldPath)
            }}
            onShowPage={(page) => {
              if (
                previewIsStale ||
                !pdfUrl ||
                !Number.isSafeInteger(page) ||
                page < 1 ||
                page > (previewPageCount ?? currentInspection?.actualPages ?? 0)
              )
                return
              setEditorMode('chat')
              setPreviewNavigation({
                src: pdfUrl,
                page,
                requestId: ++navigationId.current,
              })
            }}
            onReturnToConversation={closeArtifact}
          />
        </div>
        <div
          hidden={editorMode !== 'edit'}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="min-h-0 w-full flex-1 space-y-6 overflow-y-auto p-4">
            {saveStatus === 'error' && saveError ? (
              <ApiError message={saveError} />
            ) : null}
            {!loaded ? (
              <output aria-label="正在读取简历草稿" className="block space-y-4">
                <Skeleton className="h-24" />
                <Skeleton className="h-36" />
              </output>
            ) : null}

            {loaded ? (
              <>
                <section aria-labelledby="student-basics-title">
                  <Card>
                    <CardHeader className="flex flex-row items-start justify-between gap-3">
                      <div>
                        <CardTitle>
                          <h3 id="student-basics-title">基本信息</h3>
                        </CardTitle>
                        <CardDescription className="mt-1">
                          联系方式方便招聘者找到你。简介可以稍后再写。
                        </CardDescription>
                      </div>
                      <span className="rounded-full bg-muted px-2 py-1 text-[10px] text-muted-foreground">
                        必填：姓名
                      </span>
                    </CardHeader>
                    <CardContent className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                      {[
                        {
                          key: 'name',
                          label: '姓名',
                          placeholder: '你的姓名',
                        },
                        {
                          key: 'headline',
                          label: '求职方向（选填）',
                          placeholder: '例如：前端开发实习生',
                        },
                        {
                          key: 'email',
                          label: '邮箱（选填）',
                          placeholder: 'name@example.com',
                        },
                        {
                          key: 'phone',
                          label: '手机（选填）',
                          placeholder: '方便联系的手机号码',
                        },
                        {
                          key: 'location',
                          label: '所在城市（选填）',
                          placeholder: '例如：杭州',
                        },
                        {
                          key: 'url',
                          label: '作品集 / 主页（选填）',
                          placeholder: 'https://…',
                        },
                      ].map((field) => (
                        <FormField
                          key={field.key}
                          id={`basics-${field.key}`}
                          label={field.label}
                          placeholder={field.placeholder}
                          value={
                            draft.basics[field.key as keyof typeof draft.basics]
                          }
                          onChange={(value) =>
                            updateDraft((current) => ({
                              ...current,
                              basics: {
                                ...current.basics,
                                [field.key]: value,
                              },
                            }))
                          }
                        />
                      ))}
                      <div className="sm:col-span-2">
                        <FormField
                          id="basics-summary"
                          label="个人简介（选填）"
                          placeholder="用两三句话概括你在寻找的方向和最相关的能力。不会写也可以先留空。"
                          value={draft.basics.summary}
                          multiline
                          onChange={(value) =>
                            updateDraft((current) => ({
                              ...current,
                              basics: { ...current.basics, summary: value },
                            }))
                          }
                        />
                      </div>
                    </CardContent>
                  </Card>
                </section>

                {COLLECTIONS.map((collection) => {
                  const entries = draft[collection.key] as StudentEntry[]
                  return (
                    <section
                      key={collection.key}
                      aria-labelledby={`${collection.key}-title`}
                    >
                      <Card>
                        <CardHeader className="flex flex-row items-start justify-between gap-3">
                          <div className="min-w-0">
                            <CardTitle>
                              <h3 id={`${collection.key}-title`}>
                                {collection.label}
                                <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                                  {entries.length || '选填'}
                                </span>
                              </h3>
                            </CardTitle>
                            <CardDescription className="mt-1">
                              {collection.intro}
                            </CardDescription>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => addEntry(collection.key)}
                            className="shrink-0 gap-1 px-2.5"
                          >
                            <Plus className="size-3.5" />
                            添加
                          </Button>
                        </CardHeader>

                        <CardContent className="flex flex-col gap-6">
                          {entries.map((entry, index) => (
                            <article
                              key={entry.id}
                              className="border-b pb-6 last:border-b-0 last:pb-0"
                            >
                              <header className="mb-3 flex items-center justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-2">
                                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] text-muted-foreground">
                                    {index + 1}
                                  </span>
                                  <span className="truncate text-xs font-medium text-muted-foreground">
                                    {entryHeading(collection.key, entry) ||
                                      `${collection.label.slice(0, -2)} ${index + 1}`}
                                  </span>
                                </div>
                                <div className="flex items-center gap-0.5">
                                  <button
                                    type="button"
                                    aria-label={`上移${collection.label} ${index + 1}`}
                                    disabled={index === 0}
                                    onClick={() =>
                                      updateDraft((current) =>
                                        moveEntry(
                                          current,
                                          collection.key,
                                          entry.id,
                                          -1
                                        )
                                      )
                                    }
                                    className="rounded-md p-1.5 text-muted-foreground hover:bg-muted disabled:opacity-30"
                                  >
                                    <ChevronUp className="size-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`下移${collection.label} ${index + 1}`}
                                    disabled={index === entries.length - 1}
                                    onClick={() =>
                                      updateDraft((current) =>
                                        moveEntry(
                                          current,
                                          collection.key,
                                          entry.id,
                                          1
                                        )
                                      )
                                    }
                                    className="rounded-md p-1.5 text-muted-foreground hover:bg-muted disabled:opacity-30"
                                  >
                                    <ChevronDown className="size-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`删除${collection.label} ${index + 1}`}
                                    onClick={() =>
                                      removeEntry(collection.key, entry.id)
                                    }
                                    className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                  >
                                    <X className="size-3.5" />
                                  </button>
                                </div>
                              </header>
                              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                                {collection.fields.map((field) => (
                                  <FormField
                                    key={field.key}
                                    id={`${collection.key}-${entry.id}-${field.key}`}
                                    label={field.label}
                                    placeholder={field.placeholder}
                                    multiline={field.multiline}
                                    half={field.half}
                                    value={String(
                                      (entry as unknown as EntryText)[
                                        field.key
                                      ] ?? ''
                                    )}
                                    onChange={(value) =>
                                      patchEntry(
                                        collection.key,
                                        entry.id,
                                        field.key,
                                        value
                                      )
                                    }
                                  />
                                ))}
                              </div>
                            </article>
                          ))}
                          {entries.length === 0 ? (
                            <button
                              type="button"
                              onClick={() => addEntry(collection.key)}
                              className="group flex w-full items-center justify-between rounded-xl border border-dashed border-border/80 bg-muted/15 px-3.5 py-3 text-left transition-colors hover:border-primary/35 hover:bg-primary/[0.025]"
                            >
                              <span className="text-xs text-muted-foreground">
                                添加你已有的
                                {collection.label.replace('经历', '经历')}
                                。没有的话可以跳过。
                              </span>
                              <Plus className="size-4 text-muted-foreground transition-colors group-hover:text-primary" />
                            </button>
                          ) : null}
                        </CardContent>
                      </Card>
                    </section>
                  )
                })}
              </>
            ) : null}
          </div>

          <footer className="sticky bottom-0 z-10 flex items-center justify-between gap-3 border-t border-border/60 bg-background/95 px-4 py-3 backdrop-blur sm:px-7 lg:static">
            <div className="min-w-0">
              <p className="truncate text-xs text-muted-foreground">
                {notice ||
                  (saveStatus === 'error'
                    ? '页面里的修改仍然保留。'
                    : '没有实习经历也可以先用项目和教育经历。')}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setArtifactClosed(false)
                  void renderPdf()
                }}
                disabled={!loaded || saveStatus === 'loading'}
                className="gap-1.5"
              >
                <FileText className="size-3.5" />
                <span className="hidden sm:inline">生成预览</span>
                <span className="sm:hidden">预览</span>
              </Button>
            </div>
          </footer>
        </div>
      </ArtifactContent>
    </Artifact>
  )

  return (
    <section aria-label="学生简历工作区" className="size-full min-h-0 min-w-0">
      <DeerflowChatBox
        initialArtifactSize="60%"
        open={
          showDocumentStage &&
          !(
            compact &&
            (showTemplates ||
              Boolean(downloadWarning) ||
              showRestartConfirmation)
          )
        }
        mobile={compact}
        onOpenChange={(open) => {
          if (!open) closeArtifact()
        }}
        artifact={artifact}
      >
        <div className="relative flex size-full min-h-0 justify-between">
          <WorkspaceHeader floating welcome={!hasWorkspaceTitle}>
            <WorkspaceSidebarTrigger className="md:hidden" />
            <div className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium">
              <h1
                className={cx(
                  'min-w-0 truncate font-medium',
                  !hasWorkspaceTitle && 'sr-only'
                )}
                title={documentTitle}
              >
                {documentTitle}
              </h1>
              <span className="sr-only">
                <StatusMark status={saveStatus} />
              </span>
              <span className="sr-only" aria-live="polite">
                {workflow.hasPendingReview
                  ? '有待确认的建议'
                  : previewStatus === 'ready' && !previewIsStale
                    ? '预览已更新'
                    : '确认内容后生成简历'}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1 sm:gap-2">
              {hasWorkspaceTitle && appliedInterviewFill ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="撤销本次填入"
                  title="撤销本次填入"
                  onClick={undoInterviewFill}
                >
                  <RotateCw className="size-4 -scale-x-100" />
                </Button>
              ) : null}
              {hasWorkspaceTitle ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="对话"
                  title="对话"
                  onClick={() => {
                    setEditorMode('chat')
                    if (compact) closeArtifact()
                  }}
                >
                  <MessageSquare className="size-4" />
                </Button>
              ) : null}
              {hasWorkspaceTitle ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="保存草稿"
                  title="保存草稿"
                  disabled={!loaded || !dirty || saveStatus === 'saving'}
                  onClick={() => void persistLatest()}
                >
                  <Save className="size-4" />
                </Button>
              ) : null}
              {hasWorkspaceTitle ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="下载 PDF"
                  title="下载 PDF"
                  disabled={
                    !pdfUrl || previewIsStale || previewStatus !== 'ready'
                  }
                  onClick={requestPdfDownload}
                >
                  <ArrowDownToLine className="size-4" />
                  <span className="hidden sm:inline">导出</span>
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label="简历预览"
                title="简历预览"
                aria-pressed={showDocumentStage}
                onClick={() => openArtifact()}
              >
                <Files className="size-4" />
                {hasWorkspaceTitle ? (
                  <span className="hidden sm:inline">文件</span>
                ) : null}
              </Button>
            </div>
          </WorkspaceHeader>
          <main className="flex min-h-0 max-w-full grow flex-col">
            <section
              aria-label="简历制作"
              data-presentation={showDocumentStage ? 'document' : 'start'}
              className="flex min-h-0 min-w-0 flex-1 flex-col"
            >
              {loaded ? (
                <StudentResumeConversation
                  key={`${scopeKey}:${conversationEpoch}`}
                  sessionKey={scopeKey}
                  documentId={documentIdRef.current}
                  savedDraftFingerprint={savedFingerprintRef.current}
                  client={client}
                  draft={draft}
                  revision={revision}
                  presentation={showDocumentStage ? 'workspace' : 'start'}
                  onWorkflowStateChange={reportWorkflowState}
                  prepareInterview={prepareInterview}
                  applyAllCandidates={applyInterviewCandidatesFromResponse}
                  active={!compact || !showDocumentStage}
                  onEdit={() => openArtifact('edit')}
                  onPreview={() => {
                    openArtifact()
                    void renderPdf()
                  }}
                  onApplyTemplate={selectTemplate}
                  onOpenTemplates={() => setShowTemplates(true)}
                />
              ) : (
                <output className="p-8 text-sm text-muted-foreground">
                  正在读取简历草稿…
                </output>
              )}
              {editorMode === 'chat' && saveError ? (
                <div className="px-5 py-2">
                  <ApiError message={saveError} />
                </div>
              ) : null}
              {editorMode === 'chat' && notice ? (
                <output className="px-5 py-2 text-xs text-muted-foreground">
                  {notice}
                </output>
              ) : null}
            </section>
          </main>
        </div>
      </DeerflowChatBox>

      <StudentTemplateDialog
        open={showTemplates}
        onOpenChange={setShowTemplates}
        selected={draft.template}
        disabled={!loaded}
        onRestart={() => {
          setShowTemplates(false)
          setShowRestartConfirmation(true)
        }}
        onSelect={selectTemplate}
      />
      <AlertDialog
        open={showRestartConfirmation}
        onOpenChange={setShowRestartConfirmation}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>清除这份简历并重新开始？</AlertDialogTitle>
            <AlertDialogDescription>
              当前简历和保存的草稿会从账户中删除，无法撤销。已下载的 PDF
              会保留在你的设备上；个人档案和岗位记录不受影响。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {restartError ? <ApiError message={restartError} /> : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={restarting}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={restarting}
              onClick={(event) => {
                event.preventDefault()
                void restartResume()
              }}
            >
              {restarting ? '正在删除…' : '删除并重新开始'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={Boolean(downloadWarning)}
        onOpenChange={(open) => {
          if (!open) setDownloadWarning(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>先核对这份文件再下载？</AlertDialogTitle>
            <AlertDialogDescription>
              自动检查未在文件文字中找到部分关键信息。建议先查看预览并核对，你也可以明确选择下载这份文件。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => {
                setDownloadWarning(null)
                setEditorMode('check')
              }}
            >
              返回交付检查
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const snapshot = downloadWarning
                setDownloadWarning(null)
                if (
                  !snapshot ||
                  previewIsStale ||
                  previewStatus !== 'ready' ||
                  snapshot.url !== pdfUrl ||
                  snapshot.revision !== currentPdfMetadata?.revision ||
                  snapshot.template !== currentPdfMetadata.template ||
                  snapshot.sha256 !== currentPdfMetadata.sha256
                ) {
                  setNotice('文件已经更新，请查看新文件的检查结果后再下载。')
                  return
                }
                downloadPdf()
              }}
            >
              仍然下载这份文件
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

function StudentTemplateDialog({
  open,
  onOpenChange,
  selected,
  disabled,
  onRestart,
  onSelect,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  selected: StudentResumeTemplate
  disabled: boolean
  onRestart: () => void
  onSelect: (template: StudentResumeTemplate) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>选择简历模板</DialogTitle>
          <DialogDescription>
            包含 Reactive Resume 的 Bronzor、Leafish、Pikachu 三款独立原版布局，
            以及原有七种经典排版预设。原有预设基于 YAMLResume 的 Jake、ModernCV
            和本地扩展的 Deedy；样张均使用合成经历。
            你可以先选版式，补齐资料后再生成自己的 PDF。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {TEMPLATE_OPTIONS.map((option) => (
            <TemplateTile
              key={option.id}
              option={option}
              selected={selected === option.id}
              disabled={disabled}
              onSelect={() => onSelect(option.id)}
            />
          ))}
        </div>
        <nav
          className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground"
          aria-label="原版模板来源"
        >
          {TEMPLATE_OPTIONS.filter((option) => option.source).map((option) => (
            <a
              key={option.id}
              href={option.source?.url}
              target="_blank"
              rel="noopener noreferrer"
              title={`${option.source?.name} · ${option.source?.license}`}
              className="underline underline-offset-4"
            >
              {RESUME_TEMPLATE_LABELS[option.templateFamily]} 源码
            </a>
          ))}
        </nav>
        <a
          href="/resume-templates/yamlresume-original.pdf"
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm text-muted-foreground underline underline-offset-4"
        >
          查看 YAMLResume 仓库原始 PDF 样张
        </a>
        <DialogFooter className="sm:justify-between">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              onOpenChange(false)
            }}
            className="text-muted-foreground"
          >
            完成
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={onRestart}
            className="text-muted-foreground"
          >
            <Trash2 className="size-3.5" />
            重新开始
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PreviewEmpty({
  status,
  name,
  error,
  factsConfirmed,
}: {
  status: PreviewStatus
  name: string
  error: string
  factsConfirmed: boolean
}) {
  if ((status === 'error' || status === 'incomplete') && error) {
    return (
      <div className="flex min-h-[420px] items-center justify-center p-8 text-center">
        <div className="max-w-sm space-y-2">
          <CircleHelp className="mx-auto size-7 text-muted-foreground" />
          <p className="text-sm font-medium">
            {status === 'incomplete' ? '还差一点信息' : '还不能生成 PDF'}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {error}
          </p>
        </div>
      </div>
    )
  }
  return (
    <div className="flex min-h-[520px] flex-col items-center justify-center px-8 py-12 text-center">
      <p className="text-sm font-medium text-foreground">
        {status === 'rendering'
          ? '正在准备简历'
          : factsConfirmed
            ? '经历已保存'
            : name
              ? `${name} 的简历`
              : '你的简历会显示在这里'}
      </p>
      <p className="mt-1.5 max-w-[285px] text-xs leading-relaxed text-muted-foreground">
        {factsConfirmed
          ? '在左侧继续整理并确认专业初稿，随后在这里查看排版。'
          : '在左侧聊聊你的经历。你确认的内容会在这里排版，不用先准备一份完整简历。'}
      </p>
    </div>
  )
}

function entryHeading(collection: CollectionKey, entry: StudentEntry): string {
  const text = entry as unknown as Record<string, string>
  switch (collection) {
    case 'education':
      return text.institution || ''
    case 'internships':
      return text.name || text.position || ''
    case 'projects':
      return text.name || ''
    case 'campusActivities':
      return text.organization || text.position || ''
    case 'awards':
      return text.title || ''
    case 'skills':
      return text.name || ''
  }
}

function moveEntry(
  draft: StudentResumeDraft,
  collection: CollectionKey,
  id: string,
  delta: -1 | 1
): StudentResumeDraft {
  const entries = [...draft[collection]]
  const index = entries.findIndex((entry) => entry.id === id)
  const nextIndex = index + delta
  if (index < 0 || nextIndex < 0 || nextIndex >= entries.length) return draft
  ;[entries[index], entries[nextIndex]] = [entries[nextIndex], entries[index]]
  return { ...draft, [collection]: entries }
}
