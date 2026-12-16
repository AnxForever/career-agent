/**
 * MIT License
 *
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { CircleCheck, FileText, Info, TriangleAlert } from 'lucide-react'
import type { ReactElement } from 'react'
import { Loader } from '@/components/deerflow/ai-elements/loader'
import { Task } from '@/components/deerflow/ai-elements/task'
import { DeerflowSettingsSection } from '@/components/deerflow/settings-section'
import { Button } from '@/components/deerflow/ui/button'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import type {
  StudentPdfInspection,
  StudentPdfInspectionCheck,
  StudentPdfInspectionCheckId,
  StudentPdfInspectionCode,
  StudentPdfInspectionStatus,
} from '@/lib/api/types'

export interface DeliveryCheckProps {
  inspection?: StudentPdfInspection
  integrity?: 'verified' | 'not_verified'
  stale: boolean
  rendering: boolean
  hasPdf: boolean
  generationError?: string
  onRecheck: () => void
  onEdit?: (fieldPath?: string) => void
  onShowPage?: (page: number) => void
  onReturnToConversation: () => void
}

const CHECK_TITLES: Readonly<Record<StudentPdfInspectionCheckId, string>> = {
  page_count: '实际页数',
  extractable_text: '文字可读取性',
  short_last_page: '末页内容',
  key_text: '关键信息',
  glyphs: '字体与缺字',
  provenance: '内容来源',
}

const STATUS_LABELS: Readonly<Record<StudentPdfInspectionStatus, string>> = {
  passed: '已通过',
  warning: '需调整',
  blocking: '需先处理',
  not_checked: '未检查',
}

const STATUS_ORDER: readonly StudentPdfInspectionStatus[] = [
  'passed',
  'warning',
  'blocking',
  'not_checked',
]

const CHECK_DESCRIPTIONS: Readonly<Record<StudentPdfInspectionCode, string>> = {
  pages_measured: '已从这份 PDF 读取实际页数。',
  text_extracted: '已读取到 PDF 文字，可继续对照本次资料核对关键信息。',
  no_extractable_text:
    '有页面未提取到可核对的文字，请查看对应页面，确认是否为空白或图片。',
  short_last_page: '末页可读取的文字较少，建议查看是否有零散内容被推到下一页。',
  no_short_last_page: '未发现明显偏短的文字末页，仍可查看预览确认内容分布。',
  single_page: '单页文件无需比较末页与前一页的文字分布。',
  geometry_not_supported: '当前文件暂不支持这项分页检查，请在预览中确认末页。',
  key_text_retained: '已在 PDF 文字中找到本次可核对的关键信息。',
  key_text_missing: '部分关键信息未在可读取文字中找到，请对照预览核对。',
  no_expected_keys:
    '当前资料没有可用于这项对照的字段，请先检查姓名、学校和项目名称等信息。',
  glyph_review_required:
    '本次文件检查未验证字形显示，请在预览确认文字没有方框、缺字或异常替换。',
  provenance_review_required:
    '自动检查不能认证经历和数字，请确认内容与你的原始材料一致。',
  inspection_partial: '这项自动核对未完整完成，请结合预览继续检查。',
  inspection_unavailable:
    '本次未能完成这项检查。你可以重新生成后再试，或先查看预览。',
  inspection_limit: '这份文件超出了本次自动核对的范围，请直接查看预览确认。',
}

function checkDescription(check: StudentPdfInspectionCheck): string {
  if (check.code === 'key_text_missing' && check.count && check.count > 0) {
    return `有 ${check.count} 项关键信息未在可读取文字中找到，请对照预览核对。`
  }
  if (check.code === 'no_extractable_text' && check.id !== 'extractable_text') {
    return '未获得足够的可读取文字，这项对照尚未进行。'
  }
  return CHECK_DESCRIPTIONS[check.code]
}

function fieldLabel(path: string): string {
  const basics: Readonly<Record<string, string>> = {
    'basics.name': '姓名',
    'basics.email': '邮箱',
    'basics.phone': '电话',
  }
  if (basics[path]) return basics[path]
  const match =
    /^(education|internships|projects|campusActivities|awards|skills)\.(\d+)\.(institution|name|organization|title)$/.exec(
      path
    )
  if (!match) return '相关字段'
  const [, collection, index] = match
  const row = Number(index) + 1
  switch (collection) {
    case 'education':
      return `第${row}条教育经历 · 学校`
    case 'internships':
      return `第${row}条实习经历 · 单位名称`
    case 'projects':
      return `第${row}条项目经历 · 项目名称`
    case 'campusActivities':
      return `第${row}条校园活动 · 组织名称`
    case 'awards':
      return `第${row}条获奖经历 · 奖项名称`
    case 'skills':
      return `第${row}组专业技能 · 技能类别`
    default:
      return '相关字段'
  }
}

function InspectionItem({
  check,
  onEdit,
  onShowPage,
}: {
  check: StudentPdfInspectionCheck
  onEdit?: DeliveryCheckProps['onEdit']
  onShowPage?: DeliveryCheckProps['onShowPage']
}) {
  const title = CHECK_TITLES[check.id]
  const fields = check.fields ?? []
  const remaining = Math.max(0, (check.count ?? fields.length) - fields.length)
  const icon =
    check.status === 'passed' ? (
      <CircleCheck aria-hidden="true" className="size-4 text-success-strong" />
    ) : check.status === 'warning' ? (
      <TriangleAlert
        aria-hidden="true"
        className="size-4 text-warning-strong"
      />
    ) : check.status === 'blocking' ? (
      <TriangleAlert aria-hidden="true" className="size-4 text-destructive" />
    ) : (
      <Info aria-hidden="true" className="size-4 text-muted-foreground" />
    )

  return (
    <section aria-label={`${title}检查`}>
      <Task
        title={`${STATUS_LABELS[check.status]} · ${title}`}
        icon={icon}
        defaultOpen={check.status !== 'passed'}
      >
        <p className="text-sm leading-6">{checkDescription(check)}</p>
        {check.pages?.length ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>位置：</span>
            {check.pages.map((page) =>
              onShowPage ? (
                <Button
                  key={page}
                  type="button"
                  variant="link"
                  size="sm"
                  aria-label={`查看${title}涉及的第${page}页`}
                  onClick={() => onShowPage(page)}
                  className="h-auto min-h-8 px-0"
                >
                  第{page}页
                </Button>
              ) : (
                <span key={page}>第{page}页</span>
              )
            )}
          </div>
        ) : null}
        {fields.length ? (
          <ul className="space-y-1 text-sm">
            {fields.map((path) => (
              <li key={path}>
                {onEdit ? (
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto min-h-8 max-w-full justify-start whitespace-normal px-0 text-left"
                    aria-label={`编辑${fieldLabel(path)}`}
                    onClick={() => onEdit(path)}
                  >
                    {fieldLabel(path)}
                  </Button>
                ) : (
                  fieldLabel(path)
                )}
              </li>
            ))}
          </ul>
        ) : null}
        {check.id === 'key_text' && remaining > 0 ? (
          <p className="text-xs leading-5 text-muted-foreground">
            另有 {remaining} 项未展开，请结合预览继续核对。
          </p>
        ) : null}
      </Task>
    </section>
  )
}

type UnavailableState = {
  title: string
  description: string
  icon: 'rendering' | 'file' | 'warning' | 'info'
}

function unavailableState({
  rendering,
  hasPdf,
  stale,
  integrity,
  inspection,
  generationError,
}: DeliveryCheckProps): UnavailableState | null {
  if (rendering) {
    return {
      title: '正在重新生成',
      description: '正在重新排版，完成后再查看本次文件的检查结果。',
      icon: 'rendering',
    }
  }
  if (generationError) {
    return {
      title: hasPdf ? '新文件暂未生成' : '暂未生成文件',
      description: `${generationError}${hasPdf ? ' 上次成功生成的文件仍然保留。' : ''}`,
      icon: 'warning',
    }
  }
  if (!hasPdf) {
    return {
      title: '先生成简历文件',
      description: '生成 PDF 后，才能核对实际页数、文字和关键信息。',
      icon: 'file',
    }
  }
  if (stale) {
    return {
      title: '检查已过期',
      description: '简历已有变化。重新生成后，再查看当前版本的检查结果。',
      icon: 'warning',
    }
  }
  if (integrity !== 'verified') {
    return {
      title: '文件核对未完成',
      description: '未检查：还没有确认报告对应当前文件，请重新生成并检查。',
      icon: 'info',
    }
  }
  if (!inspection) {
    return {
      title: '本次文件暂无可用报告',
      description:
        '未检查：当前 PDF 没有可展示的检查结果，可以重新生成并检查。',
      icon: 'info',
    }
  }
  return null
}

// Source presentation: existing actual DeerFlow SettingsSection and Task
// disclosure. Report contents and explicit callbacks are Career Agent data.
export function DeliveryCheck(props: DeliveryCheckProps): ReactElement {
  const {
    inspection,
    rendering,
    onRecheck,
    onEdit,
    onShowPage,
    onReturnToConversation,
  } = props
  const unavailable = unavailableState(props)
  const counts: Record<StudentPdfInspectionStatus, number> = {
    passed: 0,
    warning: 0,
    blocking: 0,
    not_checked: 0,
  }
  if (!unavailable && inspection) {
    for (const check of inspection.checks) counts[check.status] += 1
  }

  return (
    <section aria-label="简历交付检查" className="space-y-6">
      <DeerflowSettingsSection
        title={<h2>交付检查</h2>}
        description="检查本次 PDF 的分页和可读取文字；显示效果与经历事实仍需你确认。"
      >
        {unavailable ? (
          <Alert>
            {unavailable.icon === 'rendering' ? (
              <Loader size={16} aria-hidden="true" />
            ) : unavailable.icon === 'file' ? (
              <FileText aria-hidden="true" />
            ) : unavailable.icon === 'warning' ? (
              <TriangleAlert aria-hidden="true" />
            ) : (
              <Info aria-hidden="true" />
            )}
            <AlertTitle>{unavailable.title}</AlertTitle>
            <AlertDescription>{unavailable.description}</AlertDescription>
          </Alert>
        ) : inspection ? (
          <div className="space-y-6">
            <div className="space-y-2">
              <p className="text-lg font-semibold">
                {inspection.actualPages === undefined
                  ? '页数尚未确认'
                  : `实际 ${inspection.actualPages} 页`}
              </p>
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {STATUS_ORDER.map((status) => (
                  <li key={status}>
                    {STATUS_LABELS[status]} {counts[status]} 项
                  </li>
                ))}
              </ul>
              {inspection.coverage !== 'complete' ? (
                <p className="text-xs leading-5 text-muted-foreground">
                  {inspection.coverage === 'partial'
                    ? '部分检查已完成；其余项目会标为未检查，请结合预览核对。'
                    : '尚未完成自动检查，请查看预览并确认下面的未检查项目。'}
                </p>
              ) : null}
            </div>
            <div className="space-y-5">
              {inspection.checks.map((check) => (
                <InspectionItem
                  key={`${inspection.pdfSha256}:${check.id}`}
                  check={check}
                  onEdit={onEdit}
                  onShowPage={onShowPage}
                />
              ))}
            </div>
          </div>
        ) : null}
      </DeerflowSettingsSection>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={onRecheck} disabled={rendering}>
          重新生成并检查
        </Button>
        {onEdit ? (
          <Button type="button" variant="outline" onClick={() => onEdit()}>
            去辅助编辑
          </Button>
        ) : null}
        <Button type="button" variant="ghost" onClick={onReturnToConversation}>
          回到对话调整
        </Button>
      </div>
    </section>
  )
}
