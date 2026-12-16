/**
 * MIT License
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

import { getOptionTranslation } from '@yamlresume/core'
import type { StudentResumeDraft } from '@/student/contracts'

export type ReactiveResumeTemplate = 'bronzor' | 'leafish' | 'pikachu'

type SectionId =
  | 'profiles'
  | 'experience'
  | 'education'
  | 'projects'
  | 'skills'
  | 'languages'
  | 'interests'
  | 'awards'
  | 'certifications'
  | 'publications'
  | 'volunteer'
  | 'references'

/**
 * Minimum shape of the trusted upstream defaults, not a replacement schema.
 * The independent renderer must validate the mapped result with its actual
 * pinned Reactive Resume parser before rendering it.
 */
export interface ReactiveResumeBaseData {
  picture: Record<string, unknown>
  basics: Record<string, unknown>
  summary: Record<string, unknown>
  sections: Record<SectionId, Record<string, unknown>>
  customSections: readonly unknown[]
  metadata: Record<string, unknown> & {
    layout: Record<string, unknown>
    page: Record<string, unknown>
    typography: Record<string, unknown>
    design: Record<string, unknown>
  }
}

function trim(value: string): string {
  return value.trim()
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      default:
        return '&#39;'
    }
  })
}

/** Descriptions are plain draft text; source markup must not become PDF HTML. */
function paragraphs(value: string): string {
  const output: string[] = []
  let inList = false
  for (const sourceLine of value.split(/\r?\n/u)) {
    const line = trim(sourceLine)
    if (!line) {
      if (inList) output.push('</ul>')
      inList = false
      continue
    }
    const bullet = /^[-*•]\s+(.+)$/u.exec(line)
    if (bullet) {
      if (!inList) output.push('<ul>')
      output.push(`<li>${escapeHtml(bullet[1] ?? '')}</li>`)
      inList = true
      continue
    }
    if (inList) output.push('</ul>')
    inList = false
    output.push(`<p>${escapeHtml(line)}</p>`)
  }
  if (inList) output.push('</ul>')
  return output.join('')
}

function labelledParagraph(label: string, value: string): string {
  return trim(value) ? `<p>${label}${escapeHtml(trim(value))}</p>` : ''
}

function hasRowContent(item: object): boolean {
  return Object.entries(item).some(
    ([key, value]) => key !== 'id' && typeof value === 'string' && trim(value)
  )
}

function splitKeywords(value: string): string[] {
  return value
    .split(/[,，、;；\r\n]+/u)
    .map(trim)
    .filter(Boolean)
}

function link(value: string, label: string) {
  const url = trim(value)
  if (url) {
    let protocol: string
    try {
      protocol = new URL(url).protocol
    } catch {
      throw new TypeError('Unsupported resume link')
    }
    if (protocol !== 'https:' && protocol !== 'http:') {
      throw new TypeError('Unsupported resume link')
    }
  }
  return { url, label: url ? label : '', inlineLink: false }
}

function dateText(start: string, end = ''): string {
  return [trim(start), trim(end)].filter(Boolean).join(' – ')
}

function dates(raw: string) {
  // Raw dates are an upstream-supported representation. It prevents the
  // parser from inferring that an omitted end means "Present", changing
  // approximate/expected dates, or discarding an older original format.
  return { start: null, end: null, present: false, raw }
}

function buildReactiveData(
  draft: StudentResumeDraft,
  template: ReactiveResumeTemplate,
  base: ReactiveResumeBaseData
) {
  const defaults = structuredClone(base)
  const section = (id: SectionId, title: string) => ({
    ...defaults.sections[id],
    title,
    items: [],
  })
  const main = [
    'summary',
    'education',
    'projects',
    'experience',
    'volunteer',
    'awards',
    'skills',
  ]
  const split = template !== 'bronzor'

  return {
    ...defaults,
    picture: { ...defaults.picture, hidden: true, url: '' },
    basics: {
      name: trim(draft.basics.name),
      headline: trim(draft.basics.headline),
      email: trim(draft.basics.email),
      phone: trim(draft.basics.phone),
      location: trim(draft.basics.location),
      website: link(draft.basics.url, '个人主页'),
      customFields: [],
    },
    summary: {
      ...defaults.summary,
      title: '个人简介',
      content: paragraphs(draft.basics.summary),
    },
    sections: {
      profiles: section('profiles', '个人链接'),
      experience: {
        ...section('experience', '工作经历'),
        items: draft.internships.filter(hasRowContent).map((item) => {
          const period = dateText(item.startDate, item.endDate)
          return {
            id: item.id,
            hidden: false,
            company: trim(item.name),
            position: trim(item.position),
            location: '',
            period,
            dates: dates(period),
            website: link(item.url, '单位网站'),
            description:
              paragraphs(item.summary) +
              labelledParagraph('关键词：', item.keywords),
            roles: [],
          }
        }),
      },
      education: {
        ...section('education', '教育背景'),
        items: draft.education.filter(hasRowContent).map((item) => {
          const period = dateText(item.startDate, item.endDate)
          return {
            id: item.id,
            hidden: false,
            school: trim(item.institution),
            degree: item.degree
              ? getOptionTranslation('zh-hans', 'degrees', item.degree)
              : '',
            area: trim(item.area),
            grade: trim(item.score),
            location: '',
            period,
            dates: dates(period),
            website: link(item.url, '学校网站'),
            description:
              paragraphs(item.summary) +
              labelledParagraph('课程：', item.courses),
          }
        }),
      },
      projects: {
        ...section('projects', '项目经历'),
        items: draft.projects.filter(hasRowContent).map((item) => {
          const period = dateText(item.startDate, item.endDate)
          return {
            id: item.id,
            hidden: false,
            name: trim(item.name),
            period,
            dates: dates(period),
            website: link(item.url, '项目链接'),
            description:
              paragraphs(item.description) +
              paragraphs(item.summary) +
              labelledParagraph('关键词：', item.keywords),
          }
        }),
      },
      skills: {
        ...section('skills', '专业技能'),
        items: draft.skills.filter(hasRowContent).map((item) => ({
          id: item.id,
          hidden: false,
          name: trim(item.name),
          icon: '',
          iconColor: '',
          proficiency: item.level
            ? getOptionTranslation('zh-hans', 'skills', item.level)
            : '',
          level: 0,
          keywords: splitKeywords(item.keywords),
        })),
      },
      languages: section('languages', '语言能力'),
      interests: section('interests', '兴趣爱好'),
      awards: {
        ...section('awards', '荣誉奖项'),
        items: draft.awards.filter(hasRowContent).map((item) => ({
          id: item.id,
          hidden: false,
          title: trim(item.title),
          awarder: trim(item.awarder),
          date: trim(item.date),
          dates: dates(trim(item.date)),
          website: link('', ''),
          description: paragraphs(item.summary),
        })),
      },
      certifications: section('certifications', '资格证书'),
      publications: section('publications', '研究成果'),
      volunteer: {
        ...section('volunteer', '校园经历'),
        items: draft.campusActivities.filter(hasRowContent).map((item) => {
          const period = dateText(item.startDate, item.endDate)
          return {
            id: item.id,
            hidden: false,
            organization: trim(item.organization),
            location: '',
            period,
            dates: dates(period),
            website: link(item.url, '组织链接'),
            description:
              labelledParagraph('职责：', item.position) +
              paragraphs(item.summary),
          }
        }),
      },
      references: section('references', '推荐人'),
    },
    customSections: [],
    metadata: {
      ...defaults.metadata,
      template,
      layout: {
        ...defaults.metadata.layout,
        pages: [
          {
            fullWidth: !split,
            main: split
              ? ['summary', 'projects', 'experience', 'volunteer']
              : main,
            sidebar: split ? ['skills', 'education', 'awards'] : [],
          },
        ],
      },
      page: { ...defaults.metadata.page, locale: 'zh-CN' },
      // Private draft notes and arbitrary style rules are not source material.
      notes: '',
      styleRules: [],
    },
  }
}

/**
 * Converts confirmed draft facts into the pinned renderer's data model.
 * No network, model calls, template drawing or silent content shortening occurs.
 */
export function toReactiveResumeData(
  draft: StudentResumeDraft,
  template: ReactiveResumeTemplate,
  baseDefaults: ReactiveResumeBaseData
): ReturnType<typeof buildReactiveData> {
  return buildReactiveData(draft, template, baseDefaults)
}
