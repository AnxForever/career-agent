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

import { createHash, randomUUID } from 'node:crypto'
import { type Resume, ResumeSchema } from '@yamlresume/core'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import {
  type RenderedVariant,
  type ResumeDiff,
  type StylePresetID,
  StylePresetSchema,
} from '@/contracts'
import { renderResumeVariant } from '@/rendering/artifacts'
import { STYLE_PRESETS } from '@/rendering/styles'
import { buildResumeDiff } from '@/transparency/diff'
import type { RunStore, StoredResumeAgentRun } from '@/workflow/run'

export const SaveResumeVersionSchema = z.object({
  yaml: z.string().min(1).max(200_000),
  baseVersionId: z.string().min(1).max(100),
  idempotencyKey: z.string().min(1).max(120),
  title: z.string().trim().min(1).max(80).optional(),
  style: StylePresetSchema.default('ats-compact'),
  confirmed: z.literal(true),
})
export interface ResumeVersionSummary {
  id: string
  parentId?: string
  kind: 'generated' | 'user'
  title: string
  createdAt: string
}
export interface ResumeVersion extends ResumeVersionSummary {
  yaml: string
  resume: Resume
  variants: RenderedVariant[]
  diff: ResumeDiff
}
export interface StoredResumeVersion extends ResumeVersion {
  requestKey: string
  fingerprint: string
}
export class ResumeVersionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number
  ) {
    super(message)
    this.name = 'ResumeVersionError'
  }
}
type VersionRenderer = (
  resume: Resume,
  style: StylePresetID
) => Promise<RenderedVariant>
interface VersionServiceOptions {
  render?: VersionRenderer
  idFactory?: () => string
  now?: () => Date
}
async function renderVersion(
  resume: Resume,
  style: StylePresetID
): Promise<RenderedVariant> {
  const rendered = await renderResumeVariant(resume, style, {
    formats: ['yaml', 'html', 'pdf'],
  })
  return {
    style,
    label: STYLE_PRESETS[style].label,
    template: STYLE_PRESETS[style].template,
    artifacts: rendered.artifacts,
    failures: rendered.failures,
  }
}
function summary(version: ResumeVersion): ResumeVersionSummary {
  const { id, parentId, kind, title, createdAt } = version
  return { id, ...(parentId ? { parentId } : {}), kind, title, createdAt }
}
function publicVersion(version: StoredResumeVersion): ResumeVersion {
  const { requestKey: _key, fingerprint: _fingerprint, ...result } = version
  return structuredClone(result)
}
function discardedFields(input: unknown, output: unknown): boolean {
  if (!input || typeof input !== 'object') return false
  if (!output || typeof output !== 'object')
    return Object.keys(input).length > 0
  return Object.keys(input).some(
    (key) => !(key in output) || discardedFields(input[key], output[key])
  )
}
function reviewedDiff(source: Resume, draft: Resume): ResumeDiff {
  const diff = buildResumeDiff(source, draft)
  for (const field of ['layouts', 'locale'] as const) {
    if (
      JSON.stringify(source[field] ?? null) !==
      JSON.stringify(draft[field] ?? null)
    ) {
      diff.changes.push({
        type: 'changed',
        path: field,
        section: field === 'layouts' ? '排版' : '语言',
        before: source[field],
        after: draft[field],
      })
      diff.counts.changed += 1
    }
  }
  return diff
}
const FIELD_NAMES: Record<string, string> = {
  content: '简历',
  basics: '个人信息',
  name: '名称',
  email: '邮箱',
  phone: '电话',
  summary: '说明',
  headline: '方向',
  projects: '项目',
  work: '工作',
  education: '教育',
  skills: '技能',
  institution: '学校',
  degree: '学位',
  area: '专业',
  level: '等级',
  url: '链接',
  startDate: '开始日期',
  endDate: '结束日期',
  layouts: '排版',
  locale: '语言',
  language: '语言',
  template: '模板',
  engine: '引擎',
}
function generated(record: StoredResumeAgentRun): ResumeVersion {
  const result = record.snapshot.result
  if (!result)
    throw new ResumeVersionError(
      'run_not_completed',
      '运行完成后才能编辑。',
      409
    )
  const normalized = ResumeSchema.safeParse(result.resume)
  if (!normalized.success)
    throw new ResumeVersionError(
      'invalid_baseline',
      '原稿结构不兼容，请重新导入有效材料。',
      409
    )
  return {
    id: 'generated',
    kind: 'generated',
    title: '模型原稿',
    createdAt: record.snapshot.updatedAt,
    yaml: stringify(normalized.data),
    resume: normalized.data,
    variants: result.variants,
    diff: {
      changes: [],
      counts: { added: 0, removed: 0, changed: 0, reordered: 0 },
    },
  }
}
export class ResumeVersionService {
  private readonly render: VersionRenderer
  private readonly idFactory: () => string
  private readonly now: () => Date
  constructor(
    private readonly store: RunStore,
    options: VersionServiceOptions = {}
  ) {
    this.render = options.render ?? renderVersion
    this.idFactory = options.idFactory ?? randomUUID
    this.now = options.now ?? (() => new Date())
  }
  private async completed(runId: string): Promise<StoredResumeAgentRun> {
    const record = await this.store.get(runId)
    if (!record)
      throw new ResumeVersionError('run_not_found', '未找到运行记录。', 404)
    if (record.snapshot.status !== 'completed' || !record.snapshot.result) {
      throw new ResumeVersionError(
        'run_not_completed',
        '运行完成后才能编辑。',
        409
      )
    }
    return record
  }
  async list(runId: string): Promise<ResumeVersionSummary[]> {
    const record = await this.completed(runId)
    return [summary(generated(record)), ...(record.versions ?? []).map(summary)]
  }
  async get(runId: string, versionId: string): Promise<ResumeVersion> {
    const record = await this.completed(runId)
    if (versionId === 'generated') return generated(record)
    const version = record.versions?.find((entry) => entry.id === versionId)
    if (!version)
      throw new ResumeVersionError('version_not_found', '未找到这个版本。', 404)
    return publicVersion(version)
  }
  async save(runId: string, input: unknown): Promise<ResumeVersion> {
    const request = SaveResumeVersionSchema.safeParse(input)
    if (!request.success)
      throw new ResumeVersionError(
        'invalid_version',
        '请核对版本信息，并确认经历与数字后保存。',
        400
      )
    const payload = request.data
    const fingerprint = createHash('sha256')
      .update(JSON.stringify(payload))
      .digest('hex')
    let prepared: StoredResumeVersion | undefined
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const record = await this.completed(runId)
      const versions = record.versions ?? []
      const receipt = versions.find(
        (version) => version.requestKey === payload.idempotencyKey
      )
      if (receipt) {
        if (receipt.fingerprint !== fingerprint)
          throw new ResumeVersionError(
            'idempotency_conflict',
            '同一保存请求不能用于不同内容。',
            409
          )
        return publicVersion(receipt)
      }
      const latest = versions.at(-1)?.id ?? 'generated'
      if (payload.baseVersionId !== latest)
        throw new ResumeVersionError(
          'version_conflict',
          '已有更新的版本，请先查看版本历史并合并修改。',
          409
        )
      if (versions.length >= 20)
        throw new ResumeVersionError(
          'version_limit',
          '每次运行最多保存 20 个修改版本。',
          409
        )
      if (!prepared) {
        let resume: Resume
        try {
          const raw: unknown = parse(payload.yaml)
          const validation = ResumeSchema.safeParse(raw)
          if (!validation.success) {
            const fields = validation.error.issues
              .slice(0, 4)
              .map((issue) =>
                issue.path
                  .map((key) =>
                    typeof key === 'number'
                      ? `第${key + 1}项`
                      : (FIELD_NAMES[String(key)] ?? '字段')
                  )
                  .join(' / ')
              )
            throw new ResumeVersionError(
              'invalid_resume',
              `简历未通过结构校验，请检查：${fields.join('；')}。`,
              400
            )
          }
          if (discardedFields(raw, validation.data))
            throw new ResumeVersionError(
              'invalid_resume',
              '包含不支持的简历字段。请在 YAML 源码中核对后保存，原有内容不会被静默删除。',
              400
            )
          resume = validation.data
        } catch (validationError) {
          if (validationError instanceof ResumeVersionError)
            throw validationError
          throw new ResumeVersionError(
            'invalid_resume',
            '简历未通过结构校验，请检查 YAML、必填字段与日期。',
            400
          )
        }
        let variant: RenderedVariant
        try {
          variant = await this.render(structuredClone(resume), payload.style)
          if (variant.artifacts.length === 0) throw new Error('empty')
        } catch {
          throw new ResumeVersionError(
            'version_render_failed',
            '本次版本未能生成文件，修改内容尚未保存，请重试。',
            502
          )
        }
        prepared = {
          id: this.idFactory(),
          parentId: latest,
          kind: 'user',
          title: payload.title ?? `修改稿 ${versions.length + 1}`,
          createdAt: this.now().toISOString(),
          yaml: stringify(resume),
          resume,
          variants: [variant],
          diff: reviewedDiff(generated(record).resume, resume),
          requestKey: payload.idempotencyKey,
          fingerprint,
        }
      }
      if (
        await this.store.compareAndSet({
          ...record,
          versions: [...versions, prepared],
        })
      )
        return publicVersion(prepared)
    }
    throw new ResumeVersionError(
      'version_conflict',
      '同时发生了其他保存，请查看最新版本后重试。',
      409
    )
  }
}
