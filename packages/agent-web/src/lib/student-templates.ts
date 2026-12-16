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

import type { StudentResumeTemplate } from '@/lib/api/types'

// A versioned path prevents the image optimizer from reusing superseded samples.
export function resumeTemplateSamplePath(
  template: StudentResumeTemplate,
  format: 'png' | 'pdf' = 'png'
): string {
  const directory = template.startsWith('rr-') ? 'reactive' : 'professional'
  return `/resume-templates/${directory}/${template}.${format}`
}

export type ResumeTemplateFamily =
  | 'jake'
  | 'moderncv-banking'
  | 'moderncv-classic'
  | 'moderncv-casual'
  | 'deedy'
  | 'bronzor'
  | 'leafish'
  | 'pikachu'

export type ResumeTemplateSource =
  | 'yamlresume'
  | 'local-extension'
  | 'reactive-resume'

export const REACTIVE_RESUME_SOURCE_COMMIT =
  'e09a4a8a8a78f8499f929733b65ff5bbb613ef31'

export const RESUME_TEMPLATE_LABELS: Readonly<
  Record<ResumeTemplateFamily, string>
> = {
  jake: 'Jake',
  'moderncv-banking': 'ModernCV（Banking）',
  'moderncv-classic': 'ModernCV（Classic）',
  'moderncv-casual': 'ModernCV（Casual）',
  deedy: 'Deedy（本地扩展）',
  bronzor: 'Bronzor',
  leafish: 'Leafish',
  pikachu: 'Pikachu',
}

export interface ResumeTemplateSourceReference {
  readonly name: string
  readonly url: string
  readonly license: 'MIT'
  readonly commit: string
}

function reactiveResumeSource(
  family: 'bronzor' | 'leafish' | 'pikachu',
  filename: 'BronzorPage' | 'LeafishPage' | 'PikachuPage'
): ResumeTemplateSourceReference {
  return {
    name: 'Reactive Resume',
    url: `https://github.com/reactive-resume/reactive-resume/blob/${REACTIVE_RESUME_SOURCE_COMMIT}/packages/pdf/src/templates/${family}/${filename}.tsx`,
    license: 'MIT',
    commit: REACTIVE_RESUME_SOURCE_COMMIT,
  }
}

/** Browser-safe mirror of the student renderer contract, without Node imports. */
export interface StudentTemplateOption {
  id: StudentResumeTemplate
  readonly templateFamily: ResumeTemplateFamily
  readonly templateSource: ResumeTemplateSource
  readonly source?: ResumeTemplateSourceReference
  label: string
  description: string
  structure: string
  layout:
    | 'single'
    | 'banking'
    | 'academic'
    | 'sidebar'
    | 'compact'
    | 'editorial'
  accent: string
  serif?: boolean
}

export const STUDENT_RESUME_TEMPLATES: readonly StudentTemplateOption[] = [
  {
    id: 'campus-clean',
    templateFamily: 'jake',
    templateSource: 'yamlresume',
    label: '校招清爽',
    description: '教育与项目优先，留白克制，适合校招和常规投递。',
    structure: '单栏 · 黑白 · 清爽',
    layout: 'single',
    accent: '#263341',
  },
  {
    id: 'modern-professional',
    templateFamily: 'moderncv-banking',
    templateSource: 'yamlresume',
    label: '现代专业',
    description: '深蓝层级与居中姓名，适合职能、产品与通用岗位。',
    structure: '单栏 · 深蓝 · 无衬线',
    layout: 'banking',
    accent: '#244F73',
  },
  {
    id: 'academic-classic',
    templateFamily: 'moderncv-classic',
    templateSource: 'yamlresume',
    label: '经典学术',
    description: '日期侧栏组织研究与教育经历，时间线更清晰。',
    structure: '日期侧栏 · 黑白 · 经典',
    layout: 'academic',
    accent: '#3D4248',
  },
  {
    id: 'executive-serif',
    templateFamily: 'moderncv-banking',
    templateSource: 'yamlresume',
    label: '衬线商务',
    description: '深棕衬线标题与舒展版心，适合商务和咨询方向。',
    structure: '单栏 · 深棕 · 衬线',
    layout: 'banking',
    accent: '#6B4734',
    serif: true,
  },
  {
    id: 'creative-sidebar',
    templateFamily: 'deedy',
    templateSource: 'local-extension',
    label: '创意双栏',
    description: '技能与主体经历分栏，让项目和作品链接更醒目。',
    structure: '真正双栏 · 青绿 · 层次鲜明',
    layout: 'sidebar',
    accent: '#137C76',
  },
  {
    id: 'technical-compact',
    templateFamily: 'jake',
    templateSource: 'yamlresume',
    label: '技术紧凑',
    description: '紧凑行距与更宽内容区，适合项目和技术经历较多的简历。',
    structure: '单栏 · 石墨 · 紧凑',
    layout: 'compact',
    accent: '#293442',
  },
  {
    id: 'editorial-modern',
    templateFamily: 'moderncv-casual',
    templateSource: 'yamlresume',
    label: '编辑精选',
    description: '非对称姓名与联系方式，适合强调表达和个人辨识度。',
    structure: '非对称头部 · 酒红 · 现代',
    layout: 'editorial',
    accent: '#883E55',
  },
  {
    id: 'rr-bronzor',
    templateFamily: 'bronzor',
    templateSource: 'reactive-resume',
    source: reactiveResumeSource('bronzor', 'BronzorPage'),
    label: 'Bronzor · 经典分区',
    description: '居中身份区、分节横线与左侧章节标签，让经历按区块清晰展开。',
    structure: '居中页头 · 章节标签列 · 连续正文',
    layout: 'academic',
    accent: '#365570',
  },
  {
    id: 'rr-leafish',
    templateFamily: 'leafish',
    templateSource: 'reactive-resume',
    source: reactiveResumeSource('leafish', 'LeafishPage'),
    label: 'Leafish · 浅色双栏',
    description: '全宽浅底页头与联系信息横带，经历主栏和技能辅助栏分别组织。',
    structure: '浅底页头 · 独立联系横带 · 右侧辅助栏',
    layout: 'sidebar',
    accent: '#536982',
  },
  {
    id: 'rr-pikachu',
    templateFamily: 'pikachu',
    templateSource: 'reactive-resume',
    source: reactiveResumeSource('pikachu', 'PikachuPage'),
    label: 'Pikachu · 色块双栏',
    description: '左侧资料栏搭配主栏顶部色块身份卡，突出姓名与不同内容层级。',
    structure: '左侧资料栏 · 色块页头 · 双栏',
    layout: 'sidebar',
    accent: '#96546C',
  },
]

export function resumeTemplateOriginLabel(
  option: StudentTemplateOption
): string {
  const family = RESUME_TEMPLATE_LABELS[option.templateFamily]
  if (option.templateSource === 'reactive-resume') {
    return `原版布局 · Reactive Resume · ${family}`
  }
  if (option.templateSource === 'local-extension') {
    return `本地扩展 · ${family.replace('（本地扩展）', '')}`
  }
  return `排版预设 · YAMLResume · ${family}`
}

export function isStudentResumeTemplate(
  value: unknown
): value is StudentResumeTemplate {
  return (
    typeof value === 'string' &&
    STUDENT_RESUME_TEMPLATES.some((option) => option.id === value)
  )
}
