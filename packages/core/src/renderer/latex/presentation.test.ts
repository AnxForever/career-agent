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

import { describe, expect, it } from 'vitest'

import type { LatexLayout, Resume } from '@/models'
import { ResumeSchema } from '@/schema'
import { getResumeRenderer } from '../index'

function resumeWith(layout: LatexLayout): Resume {
  return {
    content: {
      basics: { name: '林沐', headline: '软件开发工程师' },
      education: [
        {
          institution: '示例大学',
          degree: 'Bachelor',
          area: '计算机科学',
          startDate: '2022',
        },
      ],
    },
    locale: { language: 'zh-hans' },
    layouts: [layout],
  }
}

describe('explicit resume presentation', () => {
  it.each([
    'jake',
    'moderncv-banking',
    'moderncv-classic',
    'moderncv-casual',
    'deedy',
  ] as const)(
    'uses a restrained header only when %s explicitly selects the profile',
    (template) => {
      const native = getResumeRenderer(
        resumeWith({ engine: 'latex', template }),
        0
      ).render()
      const styled = getResumeRenderer(
        resumeWith({
          engine: 'latex',
          template,
          advanced: { presentation: 'professional' },
        }),
        0
      ).render()
      expect(styled).toContain('\\fontsize{24}{28}')
      expect(styled).toContain('\\fontsize{12}{16}')
      expect(styled).toContain('label=\\textbullet')
      expect(native).not.toContain('\\fontsize{24}{28}')
      expect(native).not.toContain('label=\\textbullet')
    }
  )

  it('keeps project identity dominant and destinations intact in the professional Classic profile', () => {
    const resume = resumeWith({
      engine: 'latex',
      template: 'moderncv-classic',
      advanced: { presentation: 'professional' },
    })
    resume.content.projects = [
      {
        name: '资料检索工具',
        description: '负责接口开发',
        startDate: '1998-09',
        endDate: '2001-06',
        url: 'https://example.invalid/demo',
        summary: '- 完成真实来源引用',
        keywords: ['Python', 'API'],
      },
    ]
    const rendered = getResumeRenderer(resume, 0).render()
    expect(rendered).toMatch(
      /\\cventry\{1998\.09–2001\.06\}\s+\{资料检索工具\}\s+\{负责接口开发\}/
    )
    expect(rendered).toContain(
      '\\href{https://example.invalid/demo}{{\\normalfont\\small 项目链接}}'
    )
    expect(rendered).toContain('{\\small\\color{black!70}关键字：Python、API}')
    expect(rendered).toContain('\\xeCJKsetup{CheckSingle=true}')
    expect(resume.content.projects[0].startDate).toBe('1998-09')
    expect(resume.content.projects[0].summary).toBe('- 完成真实来源引用')
  })

  it('does not print a header for an empty name or Chinese link labels for Japanese resumes', () => {
    const empty = resumeWith({
      engine: 'latex',
      template: 'jake',
      advanced: { presentation: 'professional' },
    })
    empty.content.basics.name = ''
    const output = getResumeRenderer(empty, 0).render()
    expect(output).not.toContain('\\fontsize{24}{28}')
    const japanese = resumeWith({
      engine: 'latex',
      template: 'deedy',
      advanced: { presentation: 'professional' },
    })
    japanese.locale = { language: 'ja' }
    japanese.content.basics.url = 'https://example.invalid/home'
    japanese.content.projects = [
      {
        name: 'Lookup',
        description: 'Build API',
        url: 'https://example.invalid/demo',
        startDate: '2020-01',
        summary: '- Build the documented API',
      },
    ]
    const rendered = getResumeRenderer(japanese, 0).render()
    expect(rendered).toContain('{Website}')
    expect(rendered).toContain('Project link')
    expect(rendered).not.toContain('项目链接')
    expect(rendered).not.toContain('个人主页')
  })

  it('preserves validated theme and CJK family without accepting TeX values', () => {
    const parsed = ResumeSchema.parse(
      resumeWith({
        engine: 'latex',
        template: 'moderncv-banking',
        theme: { color: '#244F73' },
        typography: { cjkFontFamily: 'serif' },
      })
    )
    expect(parsed.layouts?.[0]).toMatchObject({
      theme: { color: '#244F73' },
      typography: { cjkFontFamily: 'serif' },
    })
    expect(
      ResumeSchema.safeParse(
        resumeWith({
          engine: 'latex',
          template: 'jake',
          theme: { color: '#000000}\\input{file}' },
        })
      ).success
    ).toBe(false)
  })

  it('colors Moderncv headings only when the resume explicitly sets a theme', () => {
    const plain = getResumeRenderer(
      resumeWith({ engine: 'latex', template: 'moderncv-banking' }),
      0
    ).render()
    const styled = getResumeRenderer(
      resumeWith({
        engine: 'latex',
        template: 'moderncv-banking',
        theme: { color: '#244F73' },
      }),
      0
    ).render()
    expect(plain).toContain('\\moderncvcolor{black}')
    expect(plain).not.toContain('\\definecolor{color1}')
    expect(styled).toContain('\\definecolor{color1}{HTML}{244F73}')
  })

  it('uses the chosen color on an actual two-column Deedy layout', () => {
    const result = getResumeRenderer(
      resumeWith({
        engine: 'latex',
        template: 'deedy',
        theme: { color: '#137C76' },
      }),
      0
    ).render()
    expect(result).toContain('\\begin{paracol}{2}')
    expect(result).toContain('\\definecolor{deedyprimary}{HTML}{137C76}')
  })

  it('makes a serif CJK choice real in the generated PDF input', () => {
    const result = getResumeRenderer(
      resumeWith({
        engine: 'latex',
        template: 'moderncv-banking',
        typography: { cjkFontFamily: 'serif' },
      }),
      0
    ).render()
    expect(result).toContain('\\setCJKmainfont{Noto Serif CJK SC}')
    expect(result).not.toContain('\\setCJKmainfont{Noto Sans CJK SC}')
    expect(result).toContain('\\setCJKmainfont{SimSun}')
    expect(result).not.toContain('\\setCJKmainfont{Noto Serif SC}')
  })

  it('ignores an unsafe color even when a caller bypasses validation', () => {
    const result = getResumeRenderer(
      resumeWith({
        engine: 'latex',
        template: 'moderncv-banking',
        theme: { color: '}\\input{unexpected}' },
      }),
      0
    ).render()
    expect(result).not.toContain('\\input{unexpected}')
    expect(result).toContain('\\moderncvcolor{black}')
  })

  it('supports a left-aligned technical header without changing the default', () => {
    const result = getResumeRenderer(
      resumeWith({
        engine: 'latex',
        template: 'jake',
        advanced: { headerAlignment: 'left' },
      }),
      0
    ).render()
    expect(result).toContain('\\begin{flushleft}')
    expect(result).not.toContain('\\begin{center}')
    const original = getResumeRenderer(
      resumeWith({ engine: 'latex', template: 'jake' }),
      0
    ).render()
    expect(original).toContain('\\begin{center}')
  })

  it('gives Casual Chinese dates enough space and hides technical skill labels', () => {
    const resume = resumeWith({
      engine: 'latex',
      template: 'moderncv-casual',
      advanced: { showSkillLevels: false },
    })
    resume.content.skills = [
      { name: '应用开发', keywords: ['TypeScript', 'React'] },
    ]
    const renderer = getResumeRenderer(resume, 0)
    expect(renderer.render()).toContain(
      '\\setlength{\\hintscolumnwidth}{0.28\\textwidth}'
    )
    expect(renderer.renderSkills()).toContain(
      '\\cvline{应用开发}{TypeScript、React}'
    )
    expect(renderer.renderSkills()).not.toContain('关键词')
    expect(renderer.renderSkills()).not.toContain('\\hfill')
  })
})
