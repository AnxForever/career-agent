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

import { getResumeRenderer, type Resume, ResumeSchema } from '@yamlresume/core'
import { describe, expect, it } from 'vitest'

import {
  applyStylePreset,
  getStylePreset,
  resolveStyleIDs,
} from '@/rendering/styles'
import { StudentResumeTemplateSchema } from '@/student/contracts'
import { STUDENT_TEMPLATE_STYLE } from '@/student/document'

const source: Resume = {
  content: {
    basics: { name: 'Ada Lovelace', summary: '分析系统工程师' },
  },
  layouts: [
    {
      engine: 'latex',
      template: 'moderncv-casual',
      page: { paperSize: 'letter', showPageNumbers: true },
    },
    { engine: 'html', template: 'vscode' },
  ],
}

describe('style presets', () => {
  it('offers seven validated, different student presentations of the same facts', () => {
    const resume: Resume = {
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
    }
    const original = structuredClone(resume)
    const templates = [
      'campus-clean',
      'modern-professional',
      'academic-classic',
      'executive-serif',
      'creative-sidebar',
      'technical-compact',
      'editorial-modern',
    ] as const
    const documents = templates.map((template) => {
      expect(StudentResumeTemplateSchema.parse(template)).toBe(template)
      const styled = applyStylePreset(resume, STUDENT_TEMPLATE_STYLE[template])
      expect(ResumeSchema.safeParse(styled).success).toBe(true)
      expect(styled.content).toEqual(original.content)
      return getResumeRenderer(styled, 0).render()
    })
    expect(resume).toEqual(original)
    expect(new Set(documents).size).toBe(7)
    expect(documents[4]).toContain('\\begin{paracol}{2}')
    expect(documents[3]).toContain('\\setCJKmainfont{Noto Serif CJK SC}')
    expect(documents[6]).toContain('\\moderncvstyle{casual}')
  })

  it('exposes stable labels and LaTeX templates for every preset', () => {
    expect(
      [
        'ats-compact',
        'modern-professional',
        'modern-classic',
        'modern-casual',
        'developer-two-column',
      ].map((style) => {
        const preset = getStylePreset(style)
        return [preset.id, preset.label, preset.template]
      })
    ).toEqual([
      ['ats-compact', 'ATS Compact', 'jake'],
      ['modern-professional', 'Modern Professional', 'moderncv-banking'],
      ['modern-classic', 'Modern Classic', 'moderncv-classic'],
      ['modern-casual', 'Modern Casual', 'moderncv-casual'],
      ['developer-two-column', 'Developer Two Column', 'deedy'],
    ])
  })

  it('deduplicates requested styles without changing their first-seen order', () => {
    expect(
      resolveStyleIDs({
        styles: ['modern-classic', 'ats-compact', 'modern-classic'],
      })
    ).toEqual(['modern-classic', 'ats-compact'])
    expect(resolveStyleIDs({ template: 'deedy' })).toEqual([
      'developer-two-column',
    ])
  })

  it('applies each preset without modifying or contaminating the source', () => {
    const before = structuredClone(source)

    const compact = applyStylePreset(source, 'ats-compact')
    const classic = applyStylePreset(source, 'modern-classic')

    expect(source).toEqual(before)
    expect(
      compact.layouts?.find((layout) => layout.engine === 'latex')
    ).toMatchObject({
      template: 'jake',
      page: { paperSize: 'letter', showPageNumbers: true },
      typography: { fontSize: '11pt', lineSpacing: 'snug' },
      advanced: { presentation: 'professional', showIcons: false },
    })
    expect(
      classic.layouts?.find((layout) => layout.engine === 'latex')
    ).toMatchObject({
      template: 'moderncv-classic',
      typography: { fontSize: '11pt', lineSpacing: 'normal' },
      advanced: { presentation: 'professional' },
    })
    expect(
      source.layouts?.find((layout) => layout.engine === 'latex')
    ).toMatchObject({ template: 'moderncv-casual' })
  })
})
