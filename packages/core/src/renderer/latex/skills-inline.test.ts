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
import { getResumeRenderer } from '../index'

const templates = [
  'jake',
  'deedy',
  'moderncv-banking',
  'moderncv-classic',
  'moderncv-casual',
] as const

function rendererFor(
  template: LatexLayout['template'],
  skills: NonNullable<Resume['content']['skills']>
) {
  return getResumeRenderer(
    {
      content: { basics: { name: '示例候选人' }, education: [], skills },
      locale: { language: 'zh-hans' },
      layouts: [
        { engine: 'latex', template, advanced: { showSkillLevels: false } },
      ],
    },
    0
  )
}

describe.each(templates)('%s name-only skills', (template) => {
  it('keeps all original names in a single flowing paragraph without ratings', () => {
    const names = [
      'Python',
      'TypeScript',
      'SQL',
      'Docker',
      'React',
      'Git',
      '英语四级',
    ]
    const result = rendererFor(
      template,
      names.map((name) => ({ name }))
    ).renderSkills()

    for (const name of names) expect(result).toContain(name)
    expect(result.match(/\\textbullet\{\}/g)).toHaveLength(names.length - 1)
    expect(result).toContain('Python \\textbullet{} TypeScript')
    expect(result).not.toContain('\\cvline{Python}')
    expect(result).not.toContain('熟练')
    expect(result).not.toContain('Expert')
  })

  it('offers break opportunities inside long Latin names without changing text', () => {
    const names = [
      'PostgreSQLTransactionManagement',
      'DistributedObservabilityEngineering',
      'Research & Development',
    ]
    const result = rendererFor(
      template,
      names.map((name) => ({ name }))
    ).renderSkills()
    const visibleNames = result.split('\\allowbreak{}').join('')

    expect(result).toContain('\\allowbreak{}')
    expect(visibleNames).toContain(names[0])
    expect(visibleNames).toContain(names[1])
    expect(visibleNames).toContain('Research \\& Development')
    expect(result).not.toContain('\\mbox')
    expect(result).not.toContain('\\newline')
  })

  it('retains the existing per-entry presentation for a mixed skills group', () => {
    const result = rendererFor(template, [
      { name: 'Python' },
      { name: '后端开发', keywords: ['Node.js', 'SQLite'] },
    ]).renderSkills()

    expect(result).toContain('Python')
    expect(result).toContain('后端开发')
    expect(result).toContain('Node.js、SQLite')
    expect(result).not.toContain('\\textbullet{}')
    if (template.startsWith('moderncv')) {
      expect(result).not.toContain('\\cvline{Python}{}')
      expect(result).toContain('\\cvline{后端开发}{Node.js、SQLite}')
    }
  })

  it('does not replace a declared proficiency with inferred inline categories', () => {
    const result = rendererFor(template, [
      { name: 'Python', level: 'Advanced' },
      { name: 'SQL', level: 'Beginner' },
    ]).renderSkills()
    expect(result).toContain('Python')
    expect(result).toContain('SQL')
    expect(result).not.toContain('\\textbullet{}')
  })
})
