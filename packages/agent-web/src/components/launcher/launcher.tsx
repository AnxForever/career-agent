/**
 * MIT License
 *
 * Copyright (c) 2025 ShadcnStore
 * Copyright (c) 2025 Bytedance Ltd. and/or its affiliates
 * Copyright (c) 2025-2026 DeerFlow Authors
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

// Supporting task-form extension: DeerFlow workspace/chats and SettingsSection,
// commit a68dc2a1a01d776e45cee10b600105beef44f059 (MIT). The actual InputBox
// and Message family are imported below; no second task/chat store is added.
'use client'

import {
  ArrowRight,
  Check,
  FileText,
  LoaderCircle,
  ShieldCheck,
} from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { InputBox } from '@/components/deerflow/input-box'
import {
  Message,
  MessageContent,
  MessageResponse,
} from '@/components/deerflow/messages'
import { DeerflowSettingsSection } from '@/components/deerflow/settings-section'
import { PresetSelect } from '@/components/launcher/preset-select'
import type { SubmitRunResult } from '@/components/shell/app-shell'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { AgentApiClient, ChatMessage } from '@/lib/api/client'
import {
  type AttachedFile,
  DEFAULT_DRAFT_LIMITS,
  loadPresetId,
  savePresetId,
  submitBlockers,
} from '@/lib/draft'
import {
  availablePresets,
  SCENARIO_PRESETS,
  type TailorPreferences,
} from '@/lib/presets'

/**
 * Development-only affordances (the "start your backend" instructions) are
 * compiled out of a production bundle rather than shown to end users.
 */
const isDevelopment = process.env.NODE_ENV === 'development'

let fileCounter = 0

function attachFiles(
  list: FileList | File[],
  role: 'job' | 'candidate'
): AttachedFile[] {
  return Array.from(list).map((file) => {
    fileCounter += 1
    return {
      id: `file-${fileCounter}`,
      name: file.name,
      size: file.size,
      role,
      file,
    }
  })
}

export interface LauncherSubmitPayload {
  jobDescription: string
  candidateYaml: string
  preferences: TailorPreferences
  jobFiles: AttachedFile[]
  candidateFiles: AttachedFile[]
  title: string
}

export type LauncherInputKind = 'job' | 'candidate' | 'question'

/** Files stay in memory for a same-session retry; never serialize this record. */
export interface LauncherSessionDraft {
  jobDescription: string
  candidateText: string
  files: AttachedFile[]
  messages: ChatMessage[]
  input: string
  inputKind: LauncherInputKind
  useProfileResume: boolean
}

export interface LauncherViewProps {
  capabilities:
    | { kind: 'loading' }
    | { kind: 'ready'; data: unknown }
    | { kind: 'error'; message: string }
  onSubmitRun: (payload: LauncherSubmitPayload) => Promise<SubmitRunResult>
  onSubmitted: (runId: string) => void
  onRetryCapabilities: () => void
  onOpenSettings: () => void
  client: AgentApiClient
  /** The saved base resume; sent as the run's candidate input. */
  profileResume: string
  /** The saved default output preferences, or null to follow the preset. */
  profilePreferences: TailorPreferences | null
  onOpenProfile: () => void
  initialDraft?: LauncherSessionDraft | null
  onDraftChange?: (draft: LauncherSessionDraft) => void
}

interface CapabilityView {
  output: {
    formats: string[]
    styles: Array<{ id: string }>
  }
  input?: {
    fileTypes?: string[]
    limits?: {
      fileBytes?: number
      jobFiles?: number
      candidateFiles?: number
    }
  }
  runtime?: { providerConfigured?: boolean; providerMode?: string }
}

function asCapabilityView(data: unknown): CapabilityView | null {
  const candidate = data as CapabilityView
  if (
    candidate &&
    typeof candidate === 'object' &&
    candidate.output &&
    Array.isArray(candidate.output.formats) &&
    Array.isArray(candidate.output.styles)
  ) {
    return candidate
  }
  return null
}

export function LauncherView({
  capabilities,
  onSubmitRun,
  onSubmitted,
  onRetryCapabilities,
  onOpenSettings,
  client,
  profileResume,
  profilePreferences,
  onOpenProfile,
  initialDraft,
  onDraftChange,
}: LauncherViewProps) {
  const materialFieldsId = useId()
  const [files, setFiles] = useState<AttachedFile[]>(initialDraft?.files ?? [])
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [presetId, setPresetId] = useState('')
  const [chatInput, setChatInput] = useState(initialDraft?.input ?? '')
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(
    initialDraft?.messages ?? []
  )
  const [inputKind, setInputKind] = useState<LauncherInputKind>(
    initialDraft?.inputKind ?? 'job'
  )
  const [jobDescription, setJobDescription] = useState(
    initialDraft?.jobDescription ?? ''
  )
  const [candidateText, setCandidateText] = useState(
    initialDraft?.candidateText ?? ''
  )
  const [chatBusy, setChatBusy] = useState(false)
  const [chatError, setChatError] = useState<string | null>(null)
  /** Opting out is a per-session choice; the profile itself is not touched. */
  const [useProfileResume, setUseProfileResume] = useState(
    initialDraft?.useProfileResume ?? true
  )

  const capabilityView =
    capabilities.kind === 'ready' ? asCapabilityView(capabilities.data) : null
  const presets = useMemo(
    () =>
      capabilityView ? availablePresets(capabilityView) : SCENARIO_PRESETS,
    [capabilityView]
  )
  // Only the chosen preset survives a reload. The job text and candidate YAML
  // used to be persisted here as well, but nothing has rendered those fields
  // since the input area became a single box — they were written and read back
  // without ever reaching a run.
  useEffect(() => {
    const stored = loadPresetId()
    if (stored) {
      setPresetId(stored)
    }
  }, [])

  useEffect(() => {
    savePresetId(presetId)
  }, [presetId])

  // Once the presets are known, make sure the selected one still exists (the
  // backend may not support it) and otherwise fall back to the featured one.
  const effectivePresetId = useMemo(() => {
    if (presetId && presets.some((entry) => entry.id === presetId)) {
      return presetId
    }
    return presets.find((entry) => entry.featured)?.id ?? presets[0]?.id ?? ''
  }, [presetId, presets])

  const selectedPreset = presets.find((entry) => entry.id === effectivePresetId)
  const effectivePreferences = profilePreferences ?? selectedPreset?.preferences

  const capabilitiesReady = capabilityView !== null

  useEffect(() => {
    onDraftChange?.({
      jobDescription,
      candidateText,
      files,
      messages: chatMessages,
      input: chatInput,
      inputKind,
      useProfileResume,
    })
  }, [
    jobDescription,
    candidateText,
    files,
    chatMessages,
    chatInput,
    inputKind,
    useProfileResume,
    onDraftChange,
  ])

  const pendingText = chatInput.trim()
  const currentJob = [jobDescription, inputKind === 'job' ? pendingText : '']
    .filter(Boolean)
    .join('\n\n')
  const currentCandidate = [
    candidateText,
    inputKind === 'candidate' ? pendingText : '',
  ]
    .filter(Boolean)
    .join('\n\n')
  const profileResumeLength = useProfileResume ? profileResume.trim().length : 0
  const candidateSourceLength = currentCandidate.length + profileResumeLength
  const limits = { ...DEFAULT_DRAFT_LIMITS, ...capabilityView?.input?.limits }
  const blockers = submitBlockers(
    {
      jobDescription: currentJob,
      candidateYaml:
        (useProfileResume ? profileResume : '') || currentCandidate,
      files,
    },
    limits
  )
  if (inputKind === 'question' && pendingText) {
    blockers.push('还有未发送的提问，请先发送或清空后再定制')
  }
  if (
    currentCandidate &&
    files.filter((file) => file.role === 'candidate').length >=
      limits.candidateFiles
  ) {
    blockers.push('补充经历也需要一个材料文件名额，请减少附件数量')
  }
  const providerMissing = capabilityView?.runtime?.providerConfigured === false
  const canGenerate =
    capabilitiesReady && !providerMissing && blockers.length === 0
  const accept = capabilityView?.input?.fileTypes
    ?.flatMap((type) =>
      type === 'application/yaml'
        ? [type, '.yaml', '.yml']
        : [type.includes('/') ? type : `.${type.replace(/^\./, '')}`]
    )
    .join(',')

  function handleAddFiles(list: FileList | File[], role: 'job' | 'candidate') {
    const selected = Array.from(list)
    if (selected.some((file) => file.size > limits.fileBytes)) {
      setSubmitError(
        `单个文件不能超过 ${Math.floor(limits.fileBytes / 1024 / 1024)} MB`
      )
      return
    }
    const count =
      files.filter((file) => file.role === role).length + selected.length
    if (count > (role === 'job' ? limits.jobFiles : limits.candidateFiles)) {
      setSubmitError(
        role === 'job'
          ? `岗位文件最多 ${limits.jobFiles} 个`
          : `简历材料最多 ${limits.candidateFiles} 个`
      )
      return
    }
    setSubmitError(null)
    setFiles((prev) => [...prev, ...attachFiles(list, role)])
  }

  function handleRemoveFile(id: string) {
    setFiles((prev) => prev.filter((file) => file.id !== id))
  }

  async function handleChat() {
    const message = chatInput.trim()
    if (!message || chatBusy || providerMissing) return
    if (inputKind === 'job') setJobDescription(currentJob)
    if (inputKind === 'candidate') setCandidateText(currentCandidate)
    const history = chatMessages
    setChatMessages((current) => [
      ...current,
      { role: 'user', content: message },
    ])
    setChatInput('')
    setChatError(null)
    setChatBusy(true)
    const fileContext = files.map((file) => file.name).join(', ')
    const context = [
      useProfileResume && profileResume
        ? `个人主页简历:\n${profileResume}`
        : '',
      currentJob ? `用户提供的岗位描述:\n${currentJob}` : '',
      currentCandidate ? `用户明确提供的个人经历:\n${currentCandidate}` : '',
      fileContext
        ? `已添加文件（这里只提供文件名，内容在定制时读取，请勿推断附件事实）: ${fileContext}`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n')
    try {
      const result = await client.chat(message, history, context || undefined)
      if (result.kind === 'error') {
        setChatError(result.error.message)
        return
      }
      setChatMessages((current) => [
        ...current,
        { role: 'assistant', content: result.data.reply },
      ])
    } catch {
      setChatError('对话暂时不可用，你的输入已保留；材料齐全时仍可开始定制。')
    } finally {
      setChatBusy(false)
    }
  }

  async function handleGenerateFromChat() {
    if (!canGenerate || submitting || chatBusy) return
    const preset =
      presets.find((entry) => entry.id === effectivePresetId) ?? presets[0]
    if (!preset) return
    // Assistant suggestions and general conversation are never candidate facts.
    const notes = currentCandidate
      ? new File([currentCandidate], 'candidate-notes.txt', {
          type: 'text/plain',
        })
      : null
    setJobDescription(currentJob)
    setCandidateText(currentCandidate)
    setChatInput('')
    setSubmitting(true)
    setSubmitError(null)
    try {
      const result = await onSubmitRun({
        jobDescription: currentJob,
        // The saved profile is the candidate input. This is what makes the
        // profile page more than a notepad: before this, the resume stored
        // there reached the chat call and nothing else, so every run started
        // from the conversation alone.
        candidateYaml: useProfileResume ? profileResume : '',
        // Saved defaults win over the preset; the preset still names the run.
        preferences: profilePreferences ?? preset.preferences,
        jobFiles: files.filter((entry) => entry.role === 'job'),
        candidateFiles: [
          ...files.filter((entry) => entry.role === 'candidate'),
          ...(notes
            ? [
                {
                  id: 'candidate-notes',
                  name: notes.name,
                  size: notes.size,
                  role: 'candidate' as const,
                  file: notes,
                },
              ]
            : []),
        ],
        title: preset.title,
      })
      if (result.kind === 'ok') onSubmitted(result.runId)
      else setSubmitError(friendlySubmitError(result.error))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto flex min-h-full w-full max-w-(--container-width-md) flex-1 flex-col gap-8 px-4 pt-8 pb-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 className="sr-only">为目标岗位准备简历</h1>
          <p className="text-sm text-muted-foreground">
            对照岗位要求整理真实经历，审阅后保存并导出。
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onOpenProfile}>
          <FileText size={14} />
          个人档案
        </Button>
      </div>
      {capabilities.kind === 'error' ? (
        <Alert variant="destructive">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              {isDevelopment ? (
                <>
                  <p className="text-foreground-strong text-sm font-medium">
                    还差一步：需要先在本机启动后端
                  </p>
                  <p className="text-foreground-muted mt-2 text-sm leading-relaxed">
                    Career Agent
                    的简历处理跑在本机后端服务上；启用在线模型时，会向所配置的服务发送选用材料。
                    在项目目录打开终端运行：
                  </p>
                  <code className="text-foreground-strong bg-background-muted mt-2 block rounded-xs px-3 py-2 font-mono text-xs">
                    pnpm agent-api dev
                  </code>
                  <p className="text-foreground-muted mt-2 text-xs leading-relaxed">
                    启动后点「重试」。地址不对就打开设置改。当前地址连不上：
                    <span className="text-foreground-subtle">
                      {capabilities.message}
                    </span>
                  </p>
                </>
              ) : (
                <>
                  <p className="text-foreground-strong text-sm font-medium">
                    服务暂时不可用
                  </p>
                  <p className="text-foreground-muted mt-2 text-sm leading-relaxed">
                    没能连上后端服务。稍后重试；如果持续如此，请联系部署这个站点的人。
                  </p>
                  <p className="text-foreground-subtle mt-2 text-xs leading-relaxed">
                    {capabilities.message}
                  </p>
                </>
              )}
            </div>
            <div className="flex shrink-0 flex-col items-stretch gap-2">
              <Button type="button" onClick={onRetryCapabilities} size="sm">
                重试
              </Button>
              <Button
                type="button"
                onClick={onOpenSettings}
                size="sm"
                variant="outline"
              >
                打开设置
              </Button>
            </div>
          </div>
        </Alert>
      ) : null}

      {submitError ? (
        <Alert variant="destructive">
          <AlertDescription>{submitError}</AlertDescription>
        </Alert>
      ) : null}

      <DeerflowSettingsSection
        title="岗位与经历"
        description="分别添加岗位要求和个人材料，也可以向 Agent 提问。"
      >
        <div className="flex flex-col gap-6">
          {capabilityView?.runtime?.providerMode === 'offline' ? (
            <output className="text-foreground-muted mb-4 block text-xs leading-relaxed">
              离线演示：可以验证读取、校验和下载流程，不会用模型改写简历。
            </output>
          ) : null}
          {providerMissing ? (
            <p role="alert" className="text-error-emphasis mb-4 text-sm">
              模型尚未配置。请先配置本机模型服务，再开始定制。
            </p>
          ) : null}

          {jobDescription || candidateText ? (
            <details className="border-border text-foreground-muted mb-4 border-b pb-3 text-xs">
              <summary className="cursor-pointer py-1">
                查看或修改已录入的材料
              </summary>
              <label htmlFor={`${materialFieldsId}-job`} className="mt-3 block">
                已录入的岗位描述
                <Textarea
                  id={`${materialFieldsId}-job`}
                  aria-label="已录入的岗位描述"
                  value={jobDescription}
                  onChange={(event) => setJobDescription(event.target.value)}
                  rows={4}
                  className="mt-2 w-full"
                />
              </label>
              <label
                htmlFor={`${materialFieldsId}-candidate`}
                className="mt-3 block"
              >
                已录入的个人经历
                <Textarea
                  id={`${materialFieldsId}-candidate`}
                  aria-label="已录入的个人经历"
                  value={candidateText}
                  onChange={(event) => setCandidateText(event.target.value)}
                  rows={3}
                  className="mt-2 w-full"
                />
              </label>
            </details>
          ) : null}

          <UnifiedAgentInput
            input={chatInput}
            onInputChange={setChatInput}
            messages={chatMessages}
            files={files}
            onAddFiles={handleAddFiles}
            onRemoveFile={handleRemoveFile}
            busy={chatBusy || submitting}
            error={chatError ?? submitError}
            ready={canGenerate}
            inputKind={inputKind}
            onInputKindChange={setInputKind}
            blockers={blockers}
            accept={accept}
            jobCharacters={currentJob.length}
            candidateCharacters={currentCandidate.length}
            onSend={() => void handleChat()}
            onGenerate={() => void handleGenerateFromChat()}
          />

          <p className="flex items-start gap-2 text-xs leading-6 text-muted-foreground">
            <ShieldCheck size={14} className="mt-1 shrink-0" />
            <span>
              材料由本机后端处理；在线模式会发送选用材料给配置的模型服务。密钥保存在服务端。
            </span>
          </p>
        </div>
      </DeerflowSettingsSection>
      <DeerflowSettingsSection
        title="本次定制"
        description="选择基础简历与输出方案，核对已经准备的材料。"
      >
        <fieldset
          aria-label="任务设置与材料状态"
          className="grid gap-6 md:grid-cols-3"
        >
          <section className="space-y-2" aria-label="使用个人简历">
            <div className="mb-2 flex items-center gap-2">
              <FileText size={15} className="text-secondary-emphasis" />
              <h3 className="text-foreground-strong text-sm font-semibold">
                个人简历
              </h3>
            </div>
            <p className="text-foreground-muted text-[13px] leading-5">
              {profileResume.trim().length === 0 ? (
                <>
                  档案里还没有基础简历，请附加简历材料，或选择「个人经历」补充事实。也可以前往
                  <Button
                    type="button"
                    onClick={onOpenProfile}
                    variant="link"
                    className="mx-1 h-auto p-0 align-baseline"
                  >
                    去个人主页添加
                  </Button>
                  添加。
                </>
              ) : useProfileResume ? (
                <>
                  本次会以个人主页的基础简历（
                  {profileResume.trim().length.toLocaleString('zh-CN')}{' '}
                  字符）作为你的材料。
                  <Button
                    type="button"
                    onClick={() => setUseProfileResume(false)}
                    variant="link"
                    className="ml-1 h-auto p-0 align-baseline"
                  >
                    这次不用
                  </Button>
                </>
              ) : (
                <>
                  本次暂不使用档案简历。
                  <Button
                    type="button"
                    onClick={() => setUseProfileResume(true)}
                    variant="link"
                    className="ml-1 h-auto p-0 align-baseline"
                  >
                    改回使用
                  </Button>
                </>
              )}
            </p>
          </section>

          <section className="space-y-2" aria-label="输出方案">
            <div className="mb-2 flex items-center gap-2">
              <FileText size={15} className="text-secondary-emphasis" />
              <h3 className="text-foreground-strong text-sm font-semibold">
                输出方案
              </h3>
            </div>
            {presets.length > 0 ? (
              <PresetSelect
                presets={presets}
                value={effectivePresetId}
                onChange={setPresetId}
              />
            ) : null}
            <p className="text-foreground-subtle mt-2 text-[11px] leading-4">
              {profilePreferences
                ? '已保存的个人偏好优先生效。'
                : '方案用作默认导出设置，可在个人档案中调整。'}
            </p>
            {effectivePreferences ? (
              <p className="text-foreground-muted mt-2 text-[11px] leading-4">
                {effectivePreferences.styles.length} 种样式 ·{' '}
                {effectivePreferences.formats.length} 种格式
                {effectivePreferences.maxPages ? ' · ' : ''}
                {effectivePreferences.maxPages ?? ''}
                {effectivePreferences.maxPages ? ' 页' : ''}
              </p>
            ) : null}
          </section>

          <section className="space-y-2" aria-label="材料状态">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-foreground-strong text-sm font-semibold">
                材料状态
              </h3>
              <span className="text-foreground-subtle text-[11px] tabular-nums">
                {files.length} 个文件
              </span>
            </div>
            <dl className="flex flex-col gap-2 text-[13px]">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-foreground-muted">岗位描述</dt>
                <dd className="text-foreground-strong font-medium tabular-nums">
                  {currentJob.length ? (
                    <>{currentJob.length.toLocaleString('zh-CN')} 字</>
                  ) : files.some((file) => file.role === 'job') ? (
                    '已附文件'
                  ) : (
                    '待添加'
                  )}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-foreground-muted">个人经历</dt>
                <dd className="text-foreground-strong font-medium tabular-nums">
                  {candidateSourceLength > 0 ? (
                    <>{candidateSourceLength.toLocaleString('zh-CN')} 字</>
                  ) : files.some((file) => file.role === 'candidate') ? (
                    '已附文件'
                  ) : (
                    '待添加'
                  )}
                </dd>
              </div>
            </dl>
          </section>
        </fieldset>
      </DeerflowSettingsSection>
    </div>
  )
}

export function UnifiedAgentInput({
  input,
  onInputChange,
  messages,
  files,
  onAddFiles,
  onRemoveFile,
  busy,
  error,
  ready,
  onSend,
  onGenerate,
  inputKind,
  onInputKindChange,
  blockers,
  accept,
  jobCharacters,
  candidateCharacters,
}: {
  input: string
  onInputChange: (value: string) => void
  messages: ChatMessage[]
  files: AttachedFile[]
  onAddFiles: (files: FileList | File[], role: 'job' | 'candidate') => void
  onRemoveFile: (id: string) => void
  busy: boolean
  error: string | null
  ready: boolean
  onSend: () => void
  onGenerate: () => void
  inputKind: LauncherInputKind
  onInputKindChange: (kind: LauncherInputKind) => void
  blockers: string[]
  accept?: string
  jobCharacters: number
  candidateCharacters: number
}) {
  const jobFileInput = useRef<HTMLInputElement>(null)
  return (
    <section
      className="flex w-full min-w-0 flex-col gap-4"
      aria-label="Agent 输入"
    >
      <div className="flex max-h-72 flex-col gap-8 overflow-y-auto empty:hidden">
        {messages.map((entry, index) => (
          <Message
            key={`${entry.role}-${index}`}
            from={entry.role === 'user' ? 'user' : 'assistant'}
          >
            <MessageContent>
              {entry.role === 'assistant' ? (
                <MessageResponse mode="static">{entry.content}</MessageResponse>
              ) : (
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                  {entry.content}
                </p>
              )}
            </MessageContent>
          </Message>
        ))}
      </div>
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <ToggleGroup
        aria-label="输入内容用途"
        value={[inputKind]}
        onValueChange={(values) => {
          if (values[0]) onInputKindChange(values[0] as LauncherInputKind)
        }}
        className="max-w-full flex-wrap justify-start gap-1"
        size="sm"
      >
        {(
          [
            ['job', '岗位描述'],
            ['candidate', '个人经历'],
            ['question', '向 Agent 提问'],
          ] as const
        ).map(([kind, label]) => (
          <ToggleGroupItem
            key={kind}
            value={kind}
            className="h-8 px-2.5 text-xs sm:px-3"
          >
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <input
        ref={jobFileInput}
        type="file"
        multiple
        hidden
        aria-label="上传岗位文件"
        accept={accept}
        onChange={(event) => {
          if (event.target.files?.length) onAddFiles(event.target.files, 'job')
          event.target.value = ''
        }}
      />
      <InputBox
        value={input}
        onValueChange={onInputChange}
        files={files.map((file) => file.file)}
        onFilesSelected={(selected) => onAddFiles(selected, 'candidate')}
        onRemoveFile={(index) => {
          const file = files[index]
          if (file) onRemoveFile(file.id)
        }}
        onSubmit={onSend}
        status={busy ? 'busy' : 'ready'}
        accept={accept}
        inputLabel="输入消息"
        fileInputLabel="上传简历材料"
        uploadLabel="添加文件"
        submitLabel="发送消息"
        maxLength={100000}
        submitDisabled={!input.trim()}
        placeholder={
          inputKind === 'candidate'
            ? '填写你真实做过的项目、技能和成果。这里的内容会作为个人材料。'
            : inputKind === 'question'
              ? '向 Agent 提问。讨论内容和助手建议不会自动写入你的经历。'
              : '粘贴岗位 JD，或附加岗位文件。材料齐全后可直接开始定制。'
        }
        tools={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => jobFileInput.current?.click()}
            disabled={busy}
            className="h-8 px-2 text-xs"
          >
            岗位文件
          </Button>
        }
      />
      <p
        className="mt-2 text-xs leading-6 text-muted-foreground"
        aria-live="polite"
      >
        已录入岗位 {jobCharacters} 字符 · 补充个人经历 {candidateCharacters}{' '}
        字符。 助手回复不作为个人事实。
      </p>
      <div className="flex flex-col gap-3 border-t p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-2 text-xs leading-6 text-foreground-muted">
          {blockers.length > 0 ? (
            <>
              <span className="size-1.5 shrink-0 rounded-full bg-border-emphasis" />
              {blockers[0]}
            </>
          ) : (
            <>
              <Check size={14} className="text-success-emphasis" />
              材料已准备好，可以开始定制
            </>
          )}
        </p>
        <Button
          onClick={onGenerate}
          disabled={busy || !ready}
          className="shrink-0"
        >
          {busy ? <LoaderCircle size={15} className="animate-spin" /> : null}
          开始定制简历
          <ArrowRight size={15} />
        </Button>
      </div>
    </section>
  )
}

function friendlySubmitError(error: {
  code: string
  message: string
  requestId?: string
  status?: number
}): string {
  const requestSuffix = error.requestId
    ? `（requestId: ${error.requestId}）`
    : ''
  if (error.code === 'network_error') {
    return `无法连接到后端。请确认 resume-agent-api 已启动，且设置里的地址正确。${requestSuffix}`
  }
  if (error.status === 422 || error.code === 'invalid_request') {
    return `请求未通过后端校验：${error.message}${requestSuffix}`
  }
  return `提交失败：${error.message}${requestSuffix}`
}
