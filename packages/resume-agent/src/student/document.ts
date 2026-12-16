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

import { type Resume, ResumeSchema } from '@yamlresume/core'

import type { StylePresetID } from '@/contracts'
import { applyStylePreset } from '@/rendering/styles'
import type {
  StudentResumeDraft,
  StudentResumeTemplate,
} from '@/student/contracts'

export type StudentResumeIssueCode = 'required_field' | 'invalid_resume'

export interface StudentResumeIssue {
  code: StudentResumeIssueCode
  path: string
  message: string
  entryId?: string
}

export interface StudentResumeConversionResult {
  resume: Resume | null
  errors: StudentResumeIssue[]
}

export const STUDENT_TEMPLATE_STYLE: Record<
  StudentResumeTemplate,
  StylePresetID
> = {
  'campus-clean': 'ats-compact',
  'modern-professional': 'modern-professional',
  'academic-classic': 'modern-classic',
  'executive-serif': 'executive-serif',
  'creative-sidebar': 'creative-sidebar',
  'technical-compact': 'technical-compact',
  'editorial-modern': 'editorial-modern',
  // Core content validation still expects a known legacy layout. These values
  // are validation fallbacks only: rr-* PDFs must use their independent renderer,
  // never renderResumeVariant with this fallback style.
  'rr-bronzor': 'ats-compact',
  'rr-leafish': 'ats-compact',
  'rr-pikachu': 'ats-compact',
}

const RESUME_SECTION_ORDER = [
  'basics',
  'education',
  'projects',
  'work',
  'volunteer',
  'awards',
  'skills',
] as const

function clean(value: string): string {
  return value.trim()
}

/** Adapt the supported prose bullet glyph without editing the saved draft. */
function cleanSummary(value: string): string {
  let codeFence = ''
  let mathCloser = ''
  let inlineCodeLength = 0
  // Keep the original line separators; normalize before trimming indentation.
  const lines = value.split(/(\r\n|\n|\r)/u)
  const normalized = lines
    .map((line, index) => {
      if (index % 2 === 1) return line
      const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line)
      if (codeFence) {
        if (
          fence &&
          fence[1][0] === codeFence[0] &&
          fence[1].length >= codeFence.length &&
          !fence[2].trim()
        )
          codeFence = ''
        return line
      }
      if (mathCloser) {
        if (line.trim() === mathCloser) mathCloser = ''
        return line
      }
      if (!inlineCodeLength) {
        if (fence) {
          codeFence = fence[1]
          return line
        }
        if (line.trim() === '$$' || line.trim() === '\\[') {
          mathCloser = line.trim() === '$$' ? '$$' : '\\]'
          return line
        }
        if (/^( {4}| *\t)/u.test(line)) return line
      }
      const startsInCode = inlineCodeLength > 0
      for (const delimiter of line.matchAll(/`+/gu)) {
        if (inlineCodeLength) {
          if (inlineCodeLength === delimiter[0].length) inlineCodeLength = 0
          continue
        }
        if (line[delimiter.index - 1] === '\\') continue
        // An unmatched backtick is prose, and a code span cannot cross a blank.
        const remaining = [line.slice(delimiter.index + delimiter[0].length)]
        for (
          let next = index + 2;
          next < lines.length && lines[next].trim();
          next += 2
        ) {
          remaining.push(lines[next])
        }
        if (
          remaining.some((text) =>
            [...text.matchAll(/`+/gu)].some(
              (run) => run[0].length === delimiter[0].length
            )
          )
        )
          inlineCodeLength = delimiter[0].length
      }
      return startsInCode ? line : line.replace(/^( {0,3})•(?=[ \t])/u, '$1-')
    })
    .join('')
  return clean(normalized)
}

function splitList(value: string): string[] | undefined {
  const entries = value
    .split(/[,，、;；\n]+/u)
    .map(clean)
    .filter(Boolean)
  return entries.length ? entries : undefined
}

function hasText(value: string): boolean {
  return clean(value).length > 0
}

function addMissingField(
  errors: StudentResumeIssue[],
  section: string,
  entryId: string | undefined,
  field: string,
  label: string
): void {
  errors.push({
    code: 'required_field',
    path: entryId ? `${section}.${entryId}.${field}` : `${section}.${field}`,
    message: `请补充${label}`,
    ...(entryId ? { entryId } : {}),
  })
}

function rowHasContent(item: object): boolean {
  return Object.entries(item).some(
    ([key, value]) =>
      key !== 'id' && typeof value === 'string' && hasText(value)
  )
}

function addRequiredFields<T extends { id: string }>(
  errors: StudentResumeIssue[],
  section: string,
  item: T,
  fields: Array<{ key: keyof T & string; label: string }>
): void {
  for (const field of fields) {
    const value = item[field.key]
    if (typeof value !== 'string' || !hasText(value)) {
      addMissingField(errors, section, item.id, field.key, field.label)
    }
  }
}

function optional(value: string): string | undefined {
  const normalized = clean(value)
  return normalized || undefined
}

function requireWebLinks(draft: StudentResumeDraft): StudentResumeIssue[] {
  const links: Array<{ path: string; entryId?: string; value: string }> = [
    { path: 'basics.url', value: draft.basics.url },
    ...draft.education.map((item) => ({
      path: `education.${item.id}.url`,
      entryId: item.id,
      value: item.url,
    })),
    ...draft.internships.map((item) => ({
      path: `internships.${item.id}.url`,
      entryId: item.id,
      value: item.url,
    })),
    ...draft.projects.map((item) => ({
      path: `projects.${item.id}.url`,
      entryId: item.id,
      value: item.url,
    })),
    ...draft.campusActivities.map((item) => ({
      path: `campusActivities.${item.id}.url`,
      entryId: item.id,
      value: item.url,
    })),
  ]

  const errors: StudentResumeIssue[] = []
  for (const link of links) {
    const value = optional(link.value)
    if (!value) continue
    let protocol = ''
    try {
      protocol = new URL(value).protocol
    } catch {
      continue
    }
    if (protocol === 'http:' || protocol === 'https:') continue
    errors.push({
      code: 'invalid_resume',
      path: link.path,
      message: '链接必须以 http:// 或 https:// 开头',
      ...(link.entryId ? { entryId: link.entryId } : {}),
    })
  }

  return errors
}

function styleResume(resume: Resume, template: StudentResumeTemplate): Resume {
  const styled = applyStylePreset(resume, STUDENT_TEMPLATE_STYLE[template])
  return {
    ...styled,
    layouts: styled.layouts?.map((layout) => ({
      ...layout,
      sections: {
        ...layout.sections,
        aliases: {
          ...layout.sections?.aliases,
          volunteer: '校园经历',
        },
        order: [...RESUME_SECTION_ORDER],
      },
    })),
  }
}

function stableIssueLocation(
  path: PropertyKey[],
  draft: StudentResumeDraft
): { entryId?: string; path: string } {
  if (path[0] !== 'content' || typeof path[1] !== 'string') {
    return { path: path.map(String).join('.') }
  }

  const [coreSection, indexValue, ...fields] = path.slice(1)
  if (typeof indexValue !== 'number') {
    return { path: path.slice(1).map(String).join('.') }
  }

  const sectionRows = {
    education: ['education', draft.education.filter(rowHasContent)],
    work: ['internships', draft.internships.filter(rowHasContent)],
    projects: ['projects', draft.projects.filter(rowHasContent)],
    volunteer: [
      'campusActivities',
      draft.campusActivities.filter(rowHasContent),
    ],
    awards: ['awards', draft.awards.filter(rowHasContent)],
    skills: ['skills', draft.skills.filter(rowHasContent)],
  } as const
  const mapping = sectionRows[coreSection as keyof typeof sectionRows]
  const row = mapping?.[1][indexValue]
  if (!mapping || !row) {
    return { path: path.slice(1).map(String).join('.') }
  }

  return {
    entryId: row.id,
    path: [mapping[0], row.id, ...fields].map(String).join('.'),
  }
}

function draftLengthIssues(draft: StudentResumeDraft): StudentResumeIssue[] {
  const issues: StudentResumeIssue[] = []
  if (clean(draft.basics.summary).length > 1024) {
    issues.push({
      code: 'invalid_resume',
      path: 'basics.summary',
      message: '个人简介最多 1024 个字符，请精简后再导出；原文已保留。',
    })
  }
  for (const section of [
    'education',
    'internships',
    'projects',
    'campusActivities',
    'awards',
  ] as const) {
    for (const item of draft[section]) {
      if (clean(item.summary).length <= 1024) continue
      issues.push({
        code: 'invalid_resume',
        path: `${section}.${item.id}.summary`,
        entryId: item.id,
        message:
          '单条经历描述最多 1024 个字符，请精简或拆分为多个条目；原文已保留。',
      })
    }
  }
  for (const project of draft.projects) {
    if (clean(project.description).length <= 128) continue
    issues.push({
      code: 'invalid_resume',
      path: `projects.${project.id}.description`,
      entryId: project.id,
      message:
        '项目简介最多 128 个字符，请精简简介，将完整职责放到“实际承担内容”；原文已保留。',
    })
  }
  return issues
}

/** Converts a partially filled student draft into a validated Core resume. */
export function toStudentResume(
  draft: StudentResumeDraft
): StudentResumeConversionResult {
  const errors: StudentResumeIssue[] = draftLengthIssues(draft)
  const basicsName = optional(draft.basics.name)

  if (!basicsName) {
    addMissingField(errors, 'basics', undefined, 'name', '姓名')
  }

  const education = draft.education.flatMap((item) => {
    if (!rowHasContent(item)) return []
    addRequiredFields(errors, 'education', item, [
      { key: 'institution', label: '学校名称' },
      { key: 'degree', label: '学历' },
      { key: 'area', label: '专业' },
      { key: 'startDate', label: '入学时间' },
    ])
    const degree = optional(item.degree)
    if (!degree) return []
    return [
      {
        institution: clean(item.institution),
        degree,
        area: clean(item.area),
        startDate: clean(item.startDate),
        ...(optional(item.endDate) ? { endDate: clean(item.endDate) } : {}),
        ...(optional(item.score) ? { score: clean(item.score) } : {}),
        ...(optional(item.url) ? { url: clean(item.url) } : {}),
        ...(splitList(item.courses)
          ? { courses: splitList(item.courses) }
          : {}),
        ...(optional(item.summary)
          ? { summary: cleanSummary(item.summary) }
          : {}),
      },
    ]
  })

  const work = draft.internships.flatMap((item) => {
    if (!rowHasContent(item)) return []
    addRequiredFields(errors, 'internships', item, [
      { key: 'name', label: '实习单位' },
      { key: 'position', label: '岗位' },
      { key: 'startDate', label: '开始时间' },
      { key: 'summary', label: '实际工作内容' },
    ])
    return [
      {
        name: clean(item.name),
        position: clean(item.position),
        startDate: clean(item.startDate),
        summary: cleanSummary(item.summary),
        ...(optional(item.endDate) ? { endDate: clean(item.endDate) } : {}),
        ...(optional(item.url) ? { url: clean(item.url) } : {}),
        ...(splitList(item.keywords)
          ? { keywords: splitList(item.keywords) }
          : {}),
      },
    ]
  })

  const projects = draft.projects.flatMap((item) => {
    if (!rowHasContent(item)) return []
    addRequiredFields(errors, 'projects', item, [
      { key: 'name', label: '项目名称' },
      { key: 'startDate', label: '开始时间' },
      { key: 'summary', label: '实际承担内容' },
    ])
    return [
      {
        name: clean(item.name),
        startDate: clean(item.startDate),
        summary: cleanSummary(item.summary),
        ...(optional(item.description)
          ? { description: clean(item.description) }
          : {}),
        ...(optional(item.endDate) ? { endDate: clean(item.endDate) } : {}),
        ...(optional(item.url) ? { url: clean(item.url) } : {}),
        ...(splitList(item.keywords)
          ? { keywords: splitList(item.keywords) }
          : {}),
      },
    ]
  })

  const volunteer = draft.campusActivities.flatMap((item) => {
    if (!rowHasContent(item)) return []
    addRequiredFields(errors, 'campusActivities', item, [
      { key: 'organization', label: '组织或社团名称' },
      { key: 'position', label: '职责' },
      { key: 'startDate', label: '开始时间' },
      { key: 'summary', label: '实际参与内容' },
    ])
    return [
      {
        organization: clean(item.organization),
        position: clean(item.position),
        startDate: clean(item.startDate),
        summary: cleanSummary(item.summary),
        ...(optional(item.endDate) ? { endDate: clean(item.endDate) } : {}),
        ...(optional(item.url) ? { url: clean(item.url) } : {}),
      },
    ]
  })

  const awards = draft.awards.flatMap((item) => {
    if (!rowHasContent(item)) return []
    addRequiredFields(errors, 'awards', item, [
      { key: 'awarder', label: '颁发机构' },
      { key: 'title', label: '奖项名称' },
    ])
    return [
      {
        awarder: clean(item.awarder),
        title: clean(item.title),
        ...(optional(item.date) ? { date: clean(item.date) } : {}),
        ...(optional(item.summary)
          ? { summary: cleanSummary(item.summary) }
          : {}),
      },
    ]
  })

  const skills = draft.skills.flatMap((item) => {
    if (!rowHasContent(item)) return []
    addRequiredFields(errors, 'skills', item, [
      { key: 'name', label: '技能名称' },
    ])
    return [
      {
        name: clean(item.name),
        ...(optional(item.level) ? { level: clean(item.level) } : {}),
        ...(splitList(item.keywords)
          ? { keywords: splitList(item.keywords) }
          : {}),
      },
    ]
  })

  if (errors.length > 0 || !basicsName) {
    return { resume: null, errors }
  }

  const linkErrors = requireWebLinks(draft)
  if (linkErrors.length > 0) {
    return { resume: null, errors: linkErrors }
  }

  const candidate: unknown = {
    locale: { language: 'zh-hans' },
    content: {
      basics: {
        name: basicsName,
        ...(optional(draft.basics.email)
          ? { email: clean(draft.basics.email) }
          : {}),
        ...(optional(draft.basics.phone)
          ? { phone: clean(draft.basics.phone) }
          : {}),
        ...(optional(draft.basics.headline)
          ? { headline: clean(draft.basics.headline) }
          : {}),
        ...(optional(draft.basics.url) ? { url: clean(draft.basics.url) } : {}),
        ...(optional(draft.basics.summary)
          ? { summary: cleanSummary(draft.basics.summary) }
          : {}),
      },
      education,
      ...(optional(draft.basics.location)
        ? { location: { city: clean(draft.basics.location) } }
        : {}),
      ...(work.length ? { work } : {}),
      ...(projects.length ? { projects } : {}),
      ...(volunteer.length ? { volunteer } : {}),
      ...(awards.length ? { awards } : {}),
      ...(skills.length ? { skills } : {}),
    },
  }

  const validated = ResumeSchema.safeParse(candidate)
  if (!validated.success) {
    return {
      resume: null,
      errors: validated.error.issues.map((issue) => {
        const location = stableIssueLocation(issue.path, draft)
        return {
          code: 'invalid_resume',
          ...location,
          message: '请检查字段格式后再导出',
        }
      }),
    }
  }

  return {
    resume: styleResume(validated.data as Resume, draft.template),
    errors: [],
  }
}
