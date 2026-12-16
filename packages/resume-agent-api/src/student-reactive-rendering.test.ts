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
  createEmptyStudentResumeDraft,
  type StudentResumeTemplate,
} from '@yamlresume/resume-agent'
import { describe, expect, it, vi } from 'vitest'
import { renderStudentResumePdf } from './student-resume-http'

const PDF = Buffer.from('%PDF-1.7\nsynthetic-reader-contract\n%%EOF\n')

function fixture(template: StudentResumeTemplate) {
  const draft = createEmptyStudentResumeDraft()
  draft.template = template
  draft.basics.name = '林澈'
  draft.basics.headline = 'AI 应用工程师'
  draft.basics.summary =
    '负责资料整理工具的前后端开发、结构化数据处理和功能验证，参与需求梳理与使用问题修复。'
  return draft
}

describe('Reactive Resume PDF dispatch', () => {
  it.each([
    ['rr-bronzor', 'bronzor'],
    ['rr-leafish', 'leafish'],
    ['rr-pikachu', 'pikachu'],
  ] as const)(
    'renders %s with the actual named engine rather than its validation preset',
    async (template, engineTemplate) => {
      const latex = { compile: vi.fn().mockResolvedValue(PDF) }
      const reactive = { compile: vi.fn().mockResolvedValue(PDF) }
      const result = await renderStudentResumePdf(fixture(template), latex, {
        env: { RESUME_AGENT_PDF_MODE: 'native' },
        reactiveCompiler: reactive,
      })

      expect(latex.compile).not.toHaveBeenCalled()
      expect(reactive.compile).toHaveBeenCalledWith(
        expect.objectContaining({
          template: engineTemplate,
          data: expect.objectContaining({
            basics: expect.objectContaining({
              name: '林澈',
              headline: 'AI 应用工程师',
            }),
          }),
        }),
        60_000
      )
      expect(result).toEqual({
        kind: 'ready',
        pdf: PDF,
        template,
        style: template,
      })
    }
  )

  it('validates factual content before invoking either engine', async () => {
    const draft = fixture('rr-bronzor')
    draft.basics.name = ''
    const latex = { compile: vi.fn() }
    const reactive = { compile: vi.fn() }
    const result = await renderStudentResumePdf(draft, latex, {
      reactiveCompiler: reactive,
    })
    expect(result.kind).toBe('incomplete')
    expect(latex.compile).not.toHaveBeenCalled()
    expect(reactive.compile).not.toHaveBeenCalled()
  })

  it.each([
    ['disabled', 'pdf_disabled'],
    ['isolated', 'pdf_sandbox_unavailable'],
  ] as const)(
    'honors the server %s policy even with an injected renderer',
    async (mode, code) => {
      const reactive = { compile: vi.fn().mockResolvedValue(PDF) }
      const result = await renderStudentResumePdf(
        fixture('rr-leafish'),
        undefined,
        {
          env: { RESUME_AGENT_PDF_MODE: mode },
          reactiveCompiler: reactive,
        }
      )
      expect(result).toEqual({ kind: 'failed', code })
      expect(reactive.compile).not.toHaveBeenCalled()
    }
  )

  it('does not return a corrupt successful renderer response as PDF', async () => {
    const result = await renderStudentResumePdf(
      fixture('rr-pikachu'),
      undefined,
      {
        reactiveCompiler: {
          compile: vi.fn().mockResolvedValue(Buffer.from('not a PDF')),
        },
      }
    )
    expect(result).toEqual({ kind: 'failed', code: 'pdf_render_failed' })
  })

  it('reports a safe failure without exposing renderer diagnostics', async () => {
    const result = await renderStudentResumePdf(
      fixture('rr-bronzor'),
      undefined,
      {
        reactiveCompiler: {
          compile: vi
            .fn()
            .mockRejectedValue(new Error('private-resume-details')),
        },
      }
    )
    expect(result).toEqual({ kind: 'failed', code: 'pdf_render_failed' })
    expect(JSON.stringify(result)).not.toContain('private-resume-details')
  })

  it('retains the original LaTeX path for existing templates', async () => {
    const latex = { compile: vi.fn().mockResolvedValue(PDF) }
    const reactive = { compile: vi.fn() }
    const result = await renderStudentResumePdf(
      fixture('campus-clean'),
      latex,
      {
        reactiveCompiler: reactive,
      }
    )
    expect(result.kind).toBe('ready')
    expect(latex.compile).toHaveBeenCalledOnce()
    expect(reactive.compile).not.toHaveBeenCalled()
  })
})
