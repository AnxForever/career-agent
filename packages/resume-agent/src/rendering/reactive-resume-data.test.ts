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

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createEmptyStudentResumeDraft,
  StudentResumeDraftSchema,
} from '@/student/contracts'
import {
  type ReactiveResumeBaseData,
  toReactiveResumeData,
} from './reactive-resume-data'

function defaults(): ReactiveResumeBaseData {
  const section = () => ({
    title: '',
    icon: 'none',
    columns: 1,
    hidden: false,
    showHeading: true,
    keepTogether: false,
    startOnNewPage: false,
    items: [{ id: 'untrusted-seed', name: 'Not the applicant' }],
  })
  return {
    picture: { hidden: false, url: 'https://seed.invalid/photo.jpg', size: 80 },
    basics: { customFields: [{ text: 'Do not copy seed content' }] },
    summary: { title: '', hidden: false, content: 'Do not copy seed content' },
    sections: {
      profiles: section(),
      experience: section(),
      education: section(),
      projects: section(),
      skills: { ...section(), layout: 'default', keywordLayout: 'inline' },
      languages: section(),
      interests: section(),
      awards: section(),
      certifications: section(),
      publications: section(),
      volunteer: section(),
      references: section(),
    },
    customSections: [{ title: 'Not the applicant' }],
    metadata: {
      template: 'onyx',
      layout: { sidebarWidth: 29, pages: [] },
      page: { locale: 'en-US', marginX: 24, marginY: 22 },
      typography: { body: { fontSize: 10 }, heading: { fontSize: 14 } },
      design: { colors: { primary: '#536d7a' } },
      notes: 'Private seed notes',
      styleRules: [],
    },
  }
}

function applicant() {
  const draft = createEmptyStudentResumeDraft()
  draft.basics = {
    name: '李澄',
    headline: 'Agent / AI 应用工程师',
    email: 'licheng@example.invalid',
    phone: '13800000000',
    location: '西安',
    url: 'https://example.invalid/profile?q=1&lang=zh',
    summary: '使用 TypeScript 与 Python；只描述已验证的工作。',
  }
  draft.education = [
    {
      id: 'edu-1',
      institution: '示例大学',
      url: 'https://example.invalid/school',
      degree: 'Bachelor',
      area: '软件工程',
      startDate: '2022-09',
      endDate: '预计 2026-06',
      score: '87/100',
      courses: '数据库、操作系统;软件测试',
      summary: '保留毕业设计复现报告。',
    },
  ]
  draft.projects = [
    {
      id: 'project-1',
      name: '事实检索 & 任务助手',
      description: '个人项目 <尚未公开>',
      url: 'https://example.invalid/project?a=1&b=2',
      startDate: '2025-11',
      endDate: '至今',
      keywords: 'Node.js,SQLite、Tool Calling',
      summary: '- 处理 12 种异常，保留失败原文。\n- 校验参数 A < B & C > D。',
    },
  ]
  draft.internships = [
    {
      id: 'work-1',
      name: '示例科技',
      position: '应用开发实习生',
      startDate: '2025-07',
      endDate: '2025-10',
      summary: '联调接口并编写复现步骤。',
      keywords: 'React;TypeScript',
      url: 'https://example.invalid/company',
    },
  ]
  draft.campusActivities = [
    {
      id: 'campus-1',
      organization: '技术社团',
      position: '项目负责人',
      startDate: '2024',
      endDate: '2025',
      summary: '组织项目复盘。',
      url: 'https://example.invalid/club',
    },
  ]
  draft.awards = [
    {
      id: 'award-1',
      title: '示例竞赛二等奖',
      awarder: '示例协会',
      date: '2025 年秋季',
      summary: '与三名同学共同完成。',
    },
  ]
  draft.skills = [
    {
      id: 'skill-1',
      name: '工程实践',
      level: 'Advanced',
      keywords: 'Git、测试;SQL',
    },
  ]
  return StudentResumeDraftSchema.parse(draft)
}

afterEach(() => vi.unstubAllGlobals())

describe('Reactive Resume data mapping', () => {
  it('retains every supported fact, identifier and original link without inventing proficiency scores', () => {
    const draft = applicant()
    const result = toReactiveResumeData(draft, 'bronzor', defaults())
    expect(result.basics).toMatchObject({
      name: draft.basics.name,
      headline: draft.basics.headline,
      email: draft.basics.email,
      phone: draft.basics.phone,
      location: draft.basics.location,
      website: { url: draft.basics.url, label: '个人主页' },
      customFields: [],
    })
    expect(result.summary.content).toContain(draft.basics.summary)
    expect(result.sections.education.items[0]).toMatchObject({
      id: 'edu-1',
      school: '示例大学',
      degree: '学士',
      area: '软件工程',
      grade: '87/100',
      website: { url: draft.education[0]?.url },
    })
    expect(result.sections.education.items[0]?.description).toContain(
      '数据库、操作系统;软件测试'
    )
    expect(result.sections.education.items[0]?.description).toContain(
      '保留毕业设计复现报告。'
    )
    expect(result.sections.projects.items[0]).toMatchObject({
      id: 'project-1',
      name: draft.projects[0]?.name,
      website: { url: draft.projects[0]?.url },
    })
    const project = result.sections.projects.items[0]?.description
    expect(project).toContain('个人项目 &lt;尚未公开&gt;')
    expect(project).toContain('<ul><li>处理 12 种异常，保留失败原文。</li>')
    expect(project).toContain('A &lt; B &amp; C &gt; D')
    expect(project).toContain('Node.js,SQLite、Tool Calling')
    expect(result.sections.experience.items[0]).toMatchObject({
      id: 'work-1',
      company: '示例科技',
      position: '应用开发实习生',
      roles: [],
      website: { url: draft.internships[0]?.url },
    })
    expect(result.sections.experience.items[0]?.description).toContain(
      'React;TypeScript'
    )
    expect(result.sections.volunteer.items[0]?.description).toContain(
      '项目负责人'
    )
    expect(result.sections.volunteer.items[0]?.description).toContain(
      '组织项目复盘。'
    )
    expect(result.sections.volunteer.items[0]?.website.url).toBe(
      draft.campusActivities[0]?.url
    )
    expect(result.sections.awards.items[0]).toMatchObject({
      id: 'award-1',
      title: '示例竞赛二等奖',
      awarder: '示例协会',
      description: '<p>与三名同学共同完成。</p>',
    })
    expect(result.sections.skills.items[0]).toMatchObject({
      id: 'skill-1',
      name: '工程实践',
      proficiency: '高级',
      level: 0,
      keywords: ['Git', '测试', 'SQL'],
    })
  })

  it('keeps user date text verbatim across ranges, open-ended dates and approximate award dates', () => {
    const result = toReactiveResumeData(applicant(), 'leafish', defaults())
    expect(result.sections.education.items[0]?.dates).toEqual({
      start: null,
      end: null,
      present: false,
      raw: '2022-09 – 预计 2026-06',
    })
    expect(result.sections.projects.items[0]?.period).toBe('2025-11 – 至今')
    expect(result.sections.awards.items[0]?.dates.raw).toBe('2025 年秋季')
    const draft = applicant()
    const internship = draft.internships[0]
    if (!internship) throw new Error('Missing fixture internship')
    internship.endDate = ''
    expect(
      toReactiveResumeData(draft, 'leafish', defaults()).sections.experience
        .items[0]?.period
    ).toBe('2025-07')
  })

  it('escapes uploaded markup and never loads a picture, material URL or stylesheet', () => {
    const fetch = vi.fn(() => {
      throw new Error('Unexpected network request')
    })
    vi.stubGlobal('fetch', fetch)
    const draft = applicant()
    draft.basics.summary =
      '<img src="https://untrusted.invalid/track"> & <script>run()</script>'
    const result = toReactiveResumeData(draft, 'pikachu', defaults())
    expect(result.summary.content).toContain('&lt;img src=&quot;')
    expect(result.summary.content).not.toContain('<img')
    expect(result.summary.content).not.toContain('<script>')
    expect(result.picture).toMatchObject({ hidden: true, url: '' })
    expect(result.metadata).toMatchObject({ notes: '', styleRules: [] })
    expect(fetch).not.toHaveBeenCalled()
    const project = draft.projects[0]
    if (!project) throw new Error('Missing fixture project')
    project.url = 'javascript:alert(1)'
    expect(() => toReactiveResumeData(draft, 'pikachu', defaults())).toThrow(
      'Unsupported resume link'
    )
  })

  it('leaves the draft and upstream defaults untouched, removes seed content and ignores empty auxiliary rows', () => {
    const draft = applicant()
    draft.skills.push({ id: 'empty-row', name: '', level: '', keywords: '' })
    const base = defaults()
    const original = JSON.stringify({ draft, base })
    const result = toReactiveResumeData(draft, 'bronzor', base)
    expect(JSON.stringify({ draft, base })).toBe(original)
    expect(JSON.stringify(result)).not.toContain('Not the applicant')
    expect(JSON.stringify(result)).not.toContain('untrusted-seed')
    expect(result.customSections).toEqual([])
    expect(result.sections.profiles.items).toEqual([])
    expect(result.sections.skills.items).toHaveLength(1)
    expect(result.metadata.typography).toEqual(base.metadata.typography)
    expect(result.metadata.page).toMatchObject({
      locale: 'zh-CN',
      marginX: 24,
      marginY: 22,
    })
  })

  it('assigns every content section once using the original one-column and two-column template mechanisms', () => {
    for (const template of ['bronzor', 'leafish', 'pikachu'] as const) {
      const result = toReactiveResumeData(applicant(), template, defaults())
      const page = result.metadata.layout.pages[0]
      if (!page) throw new Error('Missing mapped page')
      expect(result.metadata.template).toBe(template)
      expect([...page.main, ...page.sidebar].sort()).toEqual(
        [
          'summary',
          'education',
          'projects',
          'experience',
          'volunteer',
          'awards',
          'skills',
        ].sort()
      )
      expect(page.fullWidth).toBe(template === 'bronzor')
      if (template !== 'bronzor')
        expect(page.sidebar).toEqual(['skills', 'education', 'awards'])
    }
  })
})
