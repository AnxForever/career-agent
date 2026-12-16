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

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isStudentResumeTemplate,
  resumeTemplateSamplePath,
  STUDENT_RESUME_TEMPLATES,
} from '@/lib/student-templates'
import { TemplateShowcase } from './template-showcase'

afterEach(cleanup)

describe('real resume template discovery', () => {
  it('shows three real Reactive Resume layouts with local sample PDFs and pinned source links', () => {
    const onSelectTemplate = vi.fn()
    render(
      <TemplateShowcase
        selectedTemplate="campus-clean"
        onSelectTemplate={onSelectTemplate}
        onOpenTemplates={vi.fn()}
      />
    )

    const bronzor = screen.getByRole('article', {
      name: 'Bronzor · 经典分区模板',
    })
    const preview = within(bronzor).getByRole('link', {
      name: '查看Bronzor · 经典分区完整合成样张（新标签页）',
    })
    expect(preview.getAttribute('href')).toBe(
      '/resume-templates/reactive/rr-bronzor.pdf'
    )
    expect(preview.getAttribute('target')).toBe('_blank')
    expect(preview.getAttribute('rel')).toContain('noopener')
    expect(
      within(bronzor).getByText('原版布局 · Reactive Resume · Bronzor')
    ).toBeTruthy()
    const source = within(bronzor).getByRole('link', {
      name: '查看 Bronzor 模板源码',
    })
    expect(source.getAttribute('href')).toBe(
      'https://github.com/reactive-resume/reactive-resume/blob/e09a4a8a8a78f8499f929733b65ff5bbb613ef31/packages/pdf/src/templates/bronzor/BronzorPage.tsx'
    )
    expect(source.getAttribute('title')).toContain('MIT')
    expect(within(bronzor).queryByText(/YAMLResume/)).toBeNull()
    expect(
      screen.getByRole('article', { name: 'Leafish · 浅色双栏模板' })
    ).toBeTruthy()
    expect(
      screen.getByRole('article', { name: 'Pikachu · 色块双栏模板' })
    ).toBeTruthy()
    expect(screen.getByText(/当前：校招清爽/)).toBeTruthy()
    expect(screen.getAllByRole('img')).toHaveLength(3)
    expect(onSelectTemplate).not.toHaveBeenCalled()
  })

  it('selects real supported style IDs and opens the full gallery through separate callbacks', () => {
    const onSelectTemplate = vi.fn()
    const onOpenTemplates = vi.fn()
    render(
      <TemplateShowcase
        selectedTemplate="rr-bronzor"
        onSelectTemplate={onSelectTemplate}
        onOpenTemplates={onOpenTemplates}
      />
    )

    fireEvent.click(
      screen.getByRole('button', { name: '使用Leafish · 浅色双栏模板' })
    )
    expect(onSelectTemplate).toHaveBeenCalledExactlyOnceWith('rr-leafish')
    expect(onOpenTemplates).not.toHaveBeenCalled()
    expect(
      screen
        .getByRole('button', { name: '使用Bronzor · 经典分区模板' })
        .getAttribute('aria-pressed')
    ).toBe('true')
    expect(
      screen
        .getByRole('button', { name: '使用Leafish · 浅色双栏模板' })
        .getAttribute('aria-pressed')
    ).toBe('false')

    fireEvent.click(screen.getByRole('button', { name: '查看全部模板' }))
    expect(onOpenTemplates).toHaveBeenCalledTimes(1)
    expect(onSelectTemplate).toHaveBeenCalledTimes(1)
  })

  it('keeps mutation and gallery callbacks inactive when its parent is unavailable', () => {
    const onSelectTemplate = vi.fn()
    const onOpenTemplates = vi.fn()
    render(
      <TemplateShowcase
        selectedTemplate="rr-pikachu"
        disabled
        onSelectTemplate={onSelectTemplate}
        onOpenTemplates={onOpenTemplates}
      />
    )

    fireEvent.click(
      screen.getByRole('button', { name: '使用Leafish · 浅色双栏模板' })
    )
    fireEvent.click(screen.getByRole('button', { name: '查看全部模板' }))
    expect(onSelectTemplate).not.toHaveBeenCalled()
    expect(onOpenTemplates).not.toHaveBeenCalled()
    expect(
      screen
        .getByRole('button', { name: '使用Pikachu · 色块双栏模板' })
        .getAttribute('aria-pressed')
    ).toBe('true')
  })

  it('retains all seven legacy IDs while distinguishing local extension and RR sample paths', () => {
    const legacy = [
      'campus-clean',
      'modern-professional',
      'academic-classic',
      'executive-serif',
      'creative-sidebar',
      'technical-compact',
      'editorial-modern',
    ]
    expect(STUDENT_RESUME_TEMPLATES).toHaveLength(10)
    for (const id of legacy) expect(isStudentResumeTemplate(id)).toBe(true)
    for (const id of ['rr-bronzor', 'rr-leafish', 'rr-pikachu']) {
      expect(isStudentResumeTemplate(id)).toBe(true)
      const option = STUDENT_RESUME_TEMPLATES.find(
        (template) => template.id === id
      )
      expect(option?.templateSource).toBe('reactive-resume')
      expect(option?.source?.license).toBe('MIT')
      expect(option?.source?.commit).toBe(
        'e09a4a8a8a78f8499f929733b65ff5bbb613ef31'
      )
    }
    expect(isStudentResumeTemplate('rr-fake')).toBe(false)
    expect(
      STUDENT_RESUME_TEMPLATES.find(
        (option) => option.id === 'creative-sidebar'
      )?.templateSource
    ).toBe('local-extension')
    expect(resumeTemplateSamplePath('campus-clean', 'pdf')).toBe(
      '/resume-templates/professional/campus-clean.pdf'
    )
    expect(resumeTemplateSamplePath('rr-bronzor')).toBe(
      '/resume-templates/reactive/rr-bronzor.png'
    )
  })
})
