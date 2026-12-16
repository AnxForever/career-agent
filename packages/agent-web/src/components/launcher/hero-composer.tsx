/**
 * MIT License
 *
 * Copyright (c) 2025 ShadcnStore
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

// Legacy compatibility component (not mounted by current LauncherView).
// Layout: ShadcnStore settings/account + chat/message-input,
// commit 866423741fa4b62d5e9427603cb2174aedf00f80 (MIT).
'use client'

import { ArrowUp, FileText, LoaderCircle, Paperclip, X } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { PresetSelect } from '@/components/launcher/preset-select'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { ChatMessage } from '@/lib/api/client'
import { cx } from '@/lib/cx'
import type { AttachedFile } from '@/lib/draft'
import type { ScenarioPreset } from '@/lib/presets'
import { useAutoGrow } from '@/lib/use-auto-grow'

const JD_MAX_CHARS = 100_000
const JD_MAX_HEIGHT = 280
const YAML_MAX_HEIGHT = 220

function formatSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

interface FileChipsProps {
  files: AttachedFile[]
  onRemove: (id: string) => void
}

function FileChips({ files, onRemove }: FileChipsProps) {
  if (files.length === 0) {
    return null
  }
  return (
    <ul className="flex flex-wrap gap-2 px-1 pb-1">
      {files.map((file) => (
        <li
          key={file.id}
          className="bg-[var(--overlay-subtle)] text-foreground flex items-center gap-2 rounded-full py-1 pl-3 pr-2 text-xs"
        >
          <FileText size={14} className="text-foreground-muted" />
          <span className="max-w-[160px] truncate">{file.name}</span>
          <span className="text-foreground-subtle">
            {formatSize(file.size)}
          </span>
          <Button
            type="button"
            onClick={() => onRemove(file.id)}
            aria-label={`移除 ${file.name}`}
            variant="ghost"
            size="icon-xs"
          >
            <X size={12} />
          </Button>
        </li>
      ))}
    </ul>
  )
}

export interface HeroComposerProps {
  jobDescription: string
  onJobDescriptionChange: (value: string) => void
  candidateYaml: string
  onCandidateYamlChange: (value: string) => void
  files: AttachedFile[]
  onAddFiles: (files: FileList, role: 'job' | 'candidate') => void
  onRemoveFile: (id: string) => void
  presets: ScenarioPreset[]
  presetId: string
  onPresetChange: (id: string) => void
  blockers: string[]
  submitting: boolean
  onSubmit: () => void
  chatInput: string
  onChatInputChange: (value: string) => void
  chatMessages: ChatMessage[]
  chatBusy: boolean
  chatError: string | null
  onChat: () => void
  chatReady: boolean
  onGenerateFromChat: () => void
}

export function HeroComposer({
  jobDescription,
  onJobDescriptionChange,
  candidateYaml,
  onCandidateYamlChange,
  files,
  onAddFiles,
  onRemoveFile,
  presets,
  presetId,
  onPresetChange,
  blockers,
  submitting,
  onSubmit,
  chatInput,
  onChatInputChange,
  chatMessages,
  chatBusy,
  chatError,
  onChat,
  chatReady,
  onGenerateFromChat,
}: HeroComposerProps) {
  const jobFileInput = useRef<HTMLInputElement>(null)
  const candidateFileInput = useRef<HTMLInputElement>(null)
  const candidateFieldId = useId()
  const jobFieldId = useId()
  const jobHintId = useId()
  const candidateHintId = useId()
  const jobRequirementId = useId()
  const candidateRequirementId = useId()
  const blockerId = useId()
  const [dragTarget, setDragTarget] = useState<'job' | 'candidate' | null>(null)

  const jobTextRef = useAutoGrow<HTMLTextAreaElement>(
    jobDescription,
    JD_MAX_HEIGHT
  )
  const yamlTextRef = useAutoGrow<HTMLTextAreaElement>(
    candidateYaml,
    YAML_MAX_HEIGHT
  )

  const jobFiles = files.filter((file) => file.role === 'job')
  const candidateFiles = files.filter((file) => file.role === 'candidate')
  const canSubmit = blockers.length === 0 && !submitting

  // A draft has two mandatory halves: the JD and the candidate materials.
  // Each missing half gets a visible call-out instead of only a footer hint,
  // so a disabled send button always explains itself next to what is missing.
  const jobMissing = jobDescription.trim().length < 20 && jobFiles.length === 0
  const candidateMissing =
    candidateYaml.trim().length === 0 && candidateFiles.length === 0

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (
      (event.metaKey || event.ctrlKey) &&
      event.key === 'Enter' &&
      canSubmit
    ) {
      event.preventDefault()
      onSubmit()
    }
  }

  function makeDropHandlers(role: 'job' | 'candidate') {
    return {
      onDragOver: (event: React.DragEvent) => {
        if (event.dataTransfer.types.includes('Files')) {
          event.preventDefault()
          setDragTarget(role)
        }
      },
      onDragLeave: (event: React.DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          setDragTarget(null)
        }
      },
      onDrop: (event: React.DragEvent) => {
        event.preventDefault()
        setDragTarget(null)
        if (event.dataTransfer.files?.length) {
          onAddFiles(event.dataTransfer.files, role)
        }
      },
    }
  }

  return (
    <div className="flex w-full flex-col gap-6">
      <Card aria-label="Agent 输入">
        <CardHeader>
          <CardTitle>告诉我你要做什么</CardTitle>
          <CardDescription>
            可以直接聊天，也可以附加简历或 JD 文件。
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex max-h-48 flex-col gap-4 overflow-y-auto">
            {chatMessages.map((entry, index) => (
              <p
                key={`${entry.role}-${index}`}
                className={cx(
                  'max-w-[85%] whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-sm',
                  entry.role === 'user'
                    ? 'self-end bg-primary text-primary-foreground'
                    : 'self-start bg-muted'
                )}
              >
                {entry.content}
              </p>
            ))}
          </div>
          {chatError ? (
            <p role="alert" className="text-sm text-destructive">
              {chatError}
            </p>
          ) : null}
          <div className="flex gap-2 border-t pt-4">
            <Input
              value={chatInput}
              onChange={(event) => onChatInputChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing)
                  void onChat()
              }}
              placeholder="例如：我想做一份后端工程师简历"
            />
            <Button
              type="button"
              onClick={onChat}
              disabled={chatBusy || chatInput.trim().length === 0}
            >
              {chatBusy ? '发送中…' : '发送'}
            </Button>
          </div>
          {chatReady ? (
            <Button
              type="button"
              onClick={onGenerateFromChat}
              disabled={submitting}
            >
              根据这段对话生成简历
            </Button>
          ) : null}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>定制材料</CardTitle>
          <CardDescription>提供岗位要求和真实经历后开始定制。</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <div
            {...makeDropHandlers('job')}
            className={cx(
              'flex flex-col gap-2',
              dragTarget === 'job' && 'rounded-md ring-2 ring-ring'
            )}
          >
            <label htmlFor={jobFieldId} className="text-sm font-medium">
              岗位 JD
            </label>
            {jobMissing ? (
              <p id={jobRequirementId} className="text-sm text-destructive">
                必填：粘贴 JD 或上传岗位文件
              </p>
            ) : null}
            <Textarea
              id={jobFieldId}
              ref={jobTextRef}
              value={jobDescription}
              onChange={(event) =>
                onJobDescriptionChange(
                  event.target.value.slice(0, JD_MAX_CHARS)
                )
              }
              onKeyDown={handleKeyDown}
              rows={4}
              aria-describedby={`${jobHintId}${jobMissing ? ` ${jobRequirementId}` : ''}${canSubmit ? '' : ` ${blockerId}`}`}
              placeholder="粘贴目标岗位 JD，交给我来帮你定制简历"
            />
            <p id={jobHintId} className="text-xs text-muted-foreground">
              必填。粘贴岗位描述原文，或上传岗位文件。至少 20 个字符。
            </p>
            <FileChips files={jobFiles} onRemove={onRemoveFile} />
            <div className="flex items-center gap-2">
              <input
                ref={jobFileInput}
                type="file"
                multiple
                hidden
                onChange={(event) => {
                  if (event.target.files?.length)
                    onAddFiles(event.target.files, 'job')
                  event.target.value = ''
                }}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => jobFileInput.current?.click()}
              >
                <Paperclip size={16} />
                岗位文件
              </Button>
              {jobDescription.length > 0 ? (
                <span className="text-xs text-muted-foreground">
                  {jobDescription.length.toLocaleString()} 字
                </span>
              ) : null}
            </div>
          </div>
          <div
            {...makeDropHandlers('candidate')}
            className={cx(
              'flex flex-col gap-2 border-t pt-6',
              dragTarget === 'candidate' && 'rounded-md ring-2 ring-ring'
            )}
          >
            <label htmlFor={candidateFieldId} className="text-sm font-medium">
              你的材料
            </label>
            {candidateMissing ? (
              <p
                id={candidateRequirementId}
                className="text-sm text-destructive"
              >
                必填：上传简历，或粘贴文本
              </p>
            ) : null}
            <Textarea
              id={candidateFieldId}
              ref={yamlTextRef}
              value={candidateYaml}
              onChange={(event) => onCandidateYamlChange(event.target.value)}
              rows={3}
              aria-describedby={`${candidateHintId}${candidateMissing ? ` ${candidateRequirementId}` : ''}${canSubmit ? '' : ` ${blockerId}`}`}
              placeholder="有现成的简历就上传 PDF / Word；也可以直接粘贴简历文本或 YAMLResume 内容"
            />
            <p
              id={candidateHintId}
              className="text-xs leading-relaxed text-muted-foreground"
            >
              必填。支持 PDF、Word、Markdown、纯文本和
              YAMLResume；项目说明、作品集、证书也可以一起传。
            </p>
            <FileChips files={candidateFiles} onRemove={onRemoveFile} />
            <input
              ref={candidateFileInput}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                if (event.target.files?.length)
                  onAddFiles(event.target.files, 'candidate')
                event.target.value = ''
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="self-start"
              onClick={() => candidateFileInput.current?.click()}
            >
              <Paperclip size={16} />
              上传简历文件
            </Button>
          </div>
          <div className="flex flex-col gap-3 border-t pt-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="w-full sm:max-w-xs">
              <PresetSelect
                presets={presets}
                value={presetId}
                onChange={onPresetChange}
              />
            </div>
            <Button
              type="button"
              onClick={onSubmit}
              disabled={!canSubmit}
              aria-label={submitting ? '正在提交' : '开始定制'}
              aria-busy={submitting}
              aria-describedby={canSubmit ? undefined : blockerId}
            >
              {submitting ? (
                <LoaderCircle size={18} className="animate-spin" />
              ) : (
                <ArrowUp size={18} />
              )}
              开始定制
            </Button>
          </div>
          {submitting ? (
            <p aria-live="polite" className="text-sm text-muted-foreground">
              正在创建运行…这一步可能要几十秒，先别关页面。
            </p>
          ) : blockers.length > 0 ? (
            <p
              id={blockerId}
              aria-live="polite"
              className="text-sm text-destructive"
            >
              还不能发送：{blockers[0]}
            </p>
          ) : (
            <p id={blockerId} className="text-xs text-muted-foreground">
              ⌘/Ctrl + Enter 开始 · 可把文件拖到字段区域
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
