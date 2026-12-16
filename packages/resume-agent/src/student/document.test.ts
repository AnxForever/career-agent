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

import {
  getResumeRenderer,
  MarkdownParser,
  type Resume,
  ResumeSchema,
} from '@yamlresume/core'
import { describe, expect, it } from 'vitest'
import { applyStylePreset } from '@/rendering/styles'
import {
  createEmptyStudentResumeDraft,
  type StudentResumeDraft,
  type StudentResumeTemplate,
} from '@/student/contracts'
import { STUDENT_TEMPLATE_STYLE, toStudentResume } from '@/student/document'

function completeDraft(): StudentResumeDraft {
  return {
    ...createEmptyStudentResumeDraft(),
    basics: {
      name: '林青',
      email: '',
      phone: '',
      headline: '软件工程实习生',
      url: '',
      location: '杭州',
      summary: '参与课程项目开发，并负责界面交互与功能联调。',
    },
    education: [
      {
        id: 'education-1',
        institution: '东湖大学',
        url: '',
        degree: 'Bachelor',
        area: '软件工程',
        startDate: '2023',
        endDate: '2026',
        score: '',
        courses: '数据结构，数据库',
        summary: '',
      },
    ],
    projects: [
      {
        id: 'project-1',
        name: '课程选课系统',
        description: '课程设计',
        url: '',
        startDate: '2025',
        endDate: '2025',
        keywords: 'TypeScript, React',
        summary: '实现课程检索和选课功能，并根据同学反馈修复列表交互问题。',
      },
    ],
  }
}

describe('student resume document adapter', () => {
  it('exports the three model-authored glyph bullets as three Markdown and LaTeX list items without changing facts or the draft', () => {
    // Sanitized synthetic 02-sufficient candidate from the writing-quality eval.
    const facts = [
      '负责前端页面，使用 TypeScript 与 React 实现展品列表、关键词检索及详情页。',
      '联调队友提供的 3 个只读接口，处理加载、空结果和接口失败状态。',
      '交付可本地启动的前端原型及 README 启动说明，并用 12 条合成展品记录逐项核对列表、搜索和详情展示。',
    ]
    const draft = completeDraft()
    draft.projects[0].summary = facts.map((fact) => `• ${fact}`).join('\n')
    const before = structuredClone(draft)

    const { resume, errors } = toStudentResume(draft)
    expect(errors).toEqual([])
    if (!resume) throw new Error('Expected a valid Core resume')
    const markdown = getResumeRenderer(
      { ...resume, layouts: [{ engine: 'markdown' }] },
      0
    ).render()
    expect(new MarkdownParser().parse(markdown)).toMatchObject({
      content: expect.arrayContaining([
        {
          type: 'bulletList',
          content: facts.map((text) => ({
            type: 'listItem',
            content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
          })),
        },
      ]),
    })
    const latexIndex = resume.layouts?.findIndex(
      (layout) => layout.engine === 'latex'
    )
    const latex = getResumeRenderer(resume, latexIndex ?? 0).render()
    for (const fact of facts) expect(latex).toContain(`\\item ${fact}`)
    expect(resume.content.projects?.[0].summary).toBe(
      facts.map((fact) => `- ${fact}`).join('\n')
    )
    expect(draft).toEqual(before)
  })

  it('normalizes narrative summaries consistently while preserving line breaks and a cleared description', () => {
    const draft = completeDraft()
    const summary = '• 第一条事实。\r\n  • 第二条事实。\r\n\r\n•\t第三条事实。'
    const expected = '- 第一条事实。\r\n  - 第二条事实。\r\n\r\n-\t第三条事实。'
    draft.basics.summary = summary
    draft.education[0].summary = summary
    draft.projects[0].summary = summary
    draft.projects[0].description = ''
    draft.internships = [
      {
        id: 'internship-1',
        name: '示例公司',
        position: '实习生',
        startDate: '2025',
        endDate: '',
        summary,
        url: '',
        keywords: '',
      },
    ]
    draft.campusActivities = [
      {
        id: 'campus-1',
        organization: '校园科技社',
        position: '成员',
        startDate: '2025',
        endDate: '',
        summary,
        url: '',
      },
    ]
    draft.awards = [
      {
        id: 'award-1',
        title: '课程展示奖',
        awarder: '学院',
        date: '',
        summary,
      },
    ]
    const before = structuredClone(draft)

    const { resume, errors } = toStudentResume(draft)
    expect(errors).toEqual([])
    expect(resume?.content.basics.summary).toBe(expected)
    for (const section of [
      'education',
      'projects',
      'work',
      'volunteer',
      'awards',
    ] as const) {
      expect(resume?.content[section]?.[0].summary).toBe(expected)
    }
    expect(resume?.content.projects?.[0]).not.toHaveProperty('description')
    expect(draft).toEqual(before)
    expect(draft.projects[0]).toHaveProperty('description', '')
  })

  it.each([
    '- 第一条\n* 第二条\n+ 第三条\n1. 第四条\n2) 第五条',
    '前端 • React；公式 a • b、x · y、x − y；`• code`。',
    '•没有空白\n\\• 转义符号\n· 数学符号\n— 长破折号',
    '    • 缩进代码\n\t• 制表符缩进代码',
    '```text\n• 代码示例\n```',
    '~~~text\n• 代码示例\n~~~',
    '````text\n```\n• 仍在代码围栏中\n````',
    '行内 `跨行代码\n• 保留代码里的符号\n` 结束。',
    '$$\n• 数学表达式保留原始符号\n$$',
    '\\[\n• 数学表达式保留原始符号\n\\]',
  ])('preserves existing Markdown, symbols, math and code: %s', (summary) => {
    const draft = completeDraft()
    draft.projects[0].summary = summary
    const before = structuredClone(draft)

    const { resume, errors } = toStudentResume(draft)
    expect(errors).toEqual([])
    expect(resume?.content.projects?.[0].summary).toBe(summary.trim())
    expect(draft).toEqual(before)
  })

  it('resumes bullet normalization after code and math blocks end', () => {
    const draft = completeDraft()
    draft.projects[0].summary =
      '~~~text\n• 原样代码\n~~~~\n• 实际职责\n\n$$\n• 数学示例\n$$\n• 另一职责'

    const { resume, errors } = toStudentResume(draft)
    expect(errors).toEqual([])
    expect(resume?.content.projects?.[0].summary).toBe(
      '~~~text\n• 原样代码\n~~~~\n- 实际职责\n\n$$\n• 数学示例\n$$\n- 另一职责'
    )
  })

  it.each(['\n', '\n\n'])(
    'does not let an unmatched backtick suppress later prose bullets across %j',
    (separator) => {
      const draft = completeDraft()
      draft.projects[0].summary = `说明里有一个 \` 字符。${separator}• 已完成的实际职责。`

      const { resume, errors } = toStudentResume(draft)
      expect(errors).toEqual([])
      expect(resume?.content.projects?.[0].summary).toBe(
        `说明里有一个 \` 字符。${separator}- 已完成的实际职责。`
      )
    }
  )

  it.each<StudentResumeTemplate>(['rr-bronzor', 'rr-leafish', 'rr-pikachu'])(
    'validates the same facts for %s while leaving rendering to its own engine',
    (template) => {
      const original = completeDraft()
      const expected = toStudentResume(original)
      const result = toStudentResume({ ...original, template })
      expect(result.errors).toEqual([])
      expect(result.resume?.content).toEqual(expected.resume?.content)
      expect(original.template).toBe('campus-clean')
    }
  )

  it('requires an actual name before a Core resume can be rendered', () => {
    const result = toStudentResume(createEmptyStudentResumeDraft())

    expect(result.resume).toBeNull()
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        code: 'required_field',
        path: 'basics.name',
      })
    )
  })

  it('filters empty editor rows and keeps optional sections absent', () => {
    const draft = completeDraft()
    draft.internships.push({
      id: 'internship-empty',
      name: '',
      position: '',
      startDate: '',
      endDate: '',
      summary: '',
      url: '',
      keywords: '',
    })

    const result = toStudentResume(draft)

    expect(result.errors).toEqual([])
    expect(result.resume?.content).not.toHaveProperty('work')
    expect(result.resume?.content.education).toHaveLength(1)
    expect(result.resume?.content.projects).toHaveLength(1)
    expect(ResumeSchema.safeParse(result.resume).success).toBe(true)
  })

  it('blocks a partially filled row instead of losing it during export', () => {
    const draft = completeDraft()
    const project = draft.projects[0]
    if (!project) throw new Error('Expected a project fixture')
    project.summary = ''

    const result = toStudentResume(draft)

    expect(result.resume).toBeNull()
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        code: 'required_field',
        path: 'projects.project-1.summary',
        entryId: 'project-1',
      })
    )
  })

  it('rejects invalid Core fields instead of exporting an unchecked resume', () => {
    const draft = completeDraft()
    draft.basics.email = 'not-an-email'

    const result = toStudentResume(draft)

    expect(result.resume).toBeNull()
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        code: 'invalid_resume',
        path: 'basics.email',
      })
    )
  })

  it('maps Core validation errors back to stable entry IDs', () => {
    const draft = completeDraft()
    const project = draft.projects[0]
    if (!project) throw new Error('Expected a project fixture')
    project.url = 'javascript:alert(1)'

    const result = toStudentResume(draft)

    expect(result.resume).toBeNull()
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        code: 'invalid_resume',
        path: 'projects.project-1.url',
        entryId: 'project-1',
      })
    )
  })

  it('keeps field errors attached to the row after an empty row is filtered', () => {
    const draft = completeDraft()
    draft.education.unshift({
      id: 'education-empty',
      institution: '',
      url: '',
      degree: '',
      area: '',
      startDate: '',
      endDate: '',
      score: '',
      courses: '',
      summary: '',
    })
    const education = draft.education[1]
    if (!education) throw new Error('Expected an education fixture')
    education.startDate = 'not-a-date'

    const result = toStudentResume(draft)

    expect(result.resume).toBeNull()
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        code: 'invalid_resume',
        path: 'education.education-1.startDate',
        entryId: 'education-1',
      })
    )
  })

  it('renders campus activity as 校园经历 and applies the selected template', () => {
    const draft = completeDraft()
    draft.template = 'academic-classic'
    draft.campusActivities = [
      {
        id: 'campus-1',
        organization: '校园科技社',
        position: '活动组织者',
        startDate: '2024',
        endDate: '2025',
        summary: '协助组织校内技术分享活动，并负责活动通知和现场协调。',
        url: '',
      },
    ]

    const result = toStudentResume(draft)
    const resume = result.resume as Resume
    const latexLayout = resume.layouts?.find(
      (layout) => layout.engine === 'latex'
    )
    const latexIndex = resume.layouts?.findIndex(
      (layout) => layout.engine === 'latex'
    )

    expect(result.errors).toEqual([])
    expect(STUDENT_TEMPLATE_STYLE[draft.template]).toBe('modern-classic')
    expect(resume.content.volunteer).toEqual([
      {
        organization: '校园科技社',
        position: '活动组织者',
        startDate: '2024',
        endDate: '2025',
        summary: '协助组织校内技术分享活动，并负责活动通知和现场协调。',
      },
    ])
    expect(latexLayout).toMatchObject({
      template: 'moderncv-classic',
      sections: {
        aliases: { volunteer: '校园经历' },
        order: [
          'basics',
          'education',
          'projects',
          'work',
          'volunteer',
          'awards',
          'skills',
        ],
      },
    })
    const latex = getResumeRenderer(resume, latexIndex ?? 0).render()
    expect(latex.includes('校园经历')).toBe(true)
    expect(latex.indexOf('课程选课系统')).toBeLessThan(
      latex.indexOf('校园科技社')
    )

    const reStyled = applyStylePreset(resume, 'ats-compact')
    const reStyledLatex = reStyled.layouts?.find(
      (layout) => layout.engine === 'latex'
    )
    expect(reStyledLatex).toMatchObject({
      sections: {
        aliases: { volunteer: '校园经历' },
        order: [
          'basics',
          'education',
          'projects',
          'work',
          'volunteer',
          'awards',
          'skills',
        ],
      },
    })
  })

  it('keeps a skill without requiring or inventing a proficiency rating', () => {
    const draft = completeDraft()
    draft.skills = [
      {
        id: 'skill-1',
        name: 'TypeScript',
        level: '',
        keywords: 'React, Node.js',
      },
    ]

    const result = toStudentResume(draft)

    expect(result.errors).toEqual([])
    expect(result.resume?.content.skills).toEqual([
      { name: 'TypeScript', keywords: ['React', 'Node.js'] },
    ])
    expect(result.resume?.content.skills?.[0]).not.toHaveProperty('level')
  })

  it('locates overlong descriptions and summaries without truncating saved facts', () => {
    const draft = completeDraft()
    draft.projects[0].description = '项'.repeat(129)
    draft.projects[0].summary = '责'.repeat(1025)
    const before = structuredClone(draft)

    const result = toStudentResume(draft)

    expect(result.resume).toBeNull()
    expect(draft).toEqual(before)
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'invalid_resume',
          entryId: 'project-1',
          path: 'projects.project-1.description',
          message: expect.stringContaining('128'),
        }),
        expect.objectContaining({
          code: 'invalid_resume',
          entryId: 'project-1',
          path: 'projects.project-1.summary',
          message: expect.stringContaining('1024'),
        }),
      ])
    )
  })
})
