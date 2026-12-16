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
  DefaultPdfCompiler,
  isReactiveResumeStudentTemplate,
  prepareReactiveResumeInput,
  ReactivePdfCompiler,
  renderResumeVariant,
  STUDENT_TEMPLATE_STYLE,
  type StudentResumeDraft,
  StudentResumeDraftSchema,
  StudentResumeInterviewRequestSchema,
  type StudentResumeIssue,
  type StudentResumeTemplate,
  toStudentResume,
} from '@yamlresume/resume-agent'
import { z } from 'zod'
import { StudentResumeConfirmationFollowUpSchema } from './student-resume-confirmation'

export const StudentResumeSaveRequestSchema = z.strictObject({
  draft: StudentResumeDraftSchema,
  expectedRevision: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER - 1),
  followUp: StudentResumeConfirmationFollowUpSchema.optional(),
})

/** API-only continuation identity is stripped before entering the strict domain runner. */
export const StudentResumeInterviewHttpRequestSchema =
  StudentResumeInterviewRequestSchema.extend({
    continuationId: z.string().min(1).max(128).optional(),
  })

export const StudentResumePdfRequestSchema = z.strictObject({
  expectedRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
})

export type StudentResumePdfRenderResult =
  | {
      kind: 'incomplete'
      errors: StudentResumeIssue[]
    }
  | {
      kind: 'ready'
      pdf: Buffer
      template: StudentResumeTemplate
      style: string
    }
  | { kind: 'failed'; code: string }

export interface StudentResumePdfCompiler {
  compile(latex: string, timeoutMs: number): Promise<Buffer>
}

export interface StudentReactivePdfCompiler {
  compile(input: unknown, timeoutMs: number): Promise<Buffer>
}

export interface StudentResumePdfRenderOptions {
  env?: NodeJS.ProcessEnv
  reactiveCompiler?: StudentReactivePdfCompiler
}

export async function renderStudentResumePdf(
  draftValue: StudentResumeDraft,
  compiler: StudentResumePdfCompiler = new DefaultPdfCompiler(),
  options: StudentResumePdfRenderOptions = {}
): Promise<StudentResumePdfRenderResult> {
  const draft = StudentResumeDraftSchema.parse(draftValue)
  const converted = toStudentResume(draft)
  if (!converted.resume || converted.errors.length > 0) {
    return { kind: 'incomplete', errors: converted.errors }
  }
  const style = STUDENT_TEMPLATE_STYLE[draft.template]
  try {
    if (isReactiveResumeStudentTemplate(draft.template)) {
      const policyCompiler = new ReactivePdfCompiler({ env: options.env })
      policyCompiler.assertExecutionAllowed()
      const input = await prepareReactiveResumeInput(draft, draft.template)
      const pdf = await (options.reactiveCompiler ?? policyCompiler).compile(
        input,
        60_000
      )
      if (
        !Buffer.isBuffer(pdf) ||
        pdf.byteLength > 12 * 1024 * 1024 ||
        !pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))
      )
        return { kind: 'failed', code: 'pdf_render_failed' }
      return {
        kind: 'ready',
        pdf,
        template: draft.template,
        style: draft.template,
      }
    }
    const rendered = await renderResumeVariant(
      converted.resume,
      style,
      { formats: ['pdf'], pdfTimeoutMs: 60_000 },
      compiler
    )
    const artifact = rendered.artifacts.find((entry) => entry.format === 'pdf')
    if (!artifact || artifact.encoding !== 'base64') {
      return {
        kind: 'failed',
        code:
          rendered.failures.find((entry) => entry.format === 'pdf')?.code ??
          'pdf_render_failed',
      }
    }
    const pdf = Buffer.from(artifact.content, 'base64')
    if (!pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      return { kind: 'failed', code: 'pdf_render_failed' }
    }
    return { kind: 'ready', pdf, template: draft.template, style }
  } catch (renderError) {
    if (
      renderError instanceof Error &&
      'code' in renderError &&
      (renderError.code === 'pdf_disabled' ||
        renderError.code === 'pdf_sandbox_unavailable')
    )
      return { kind: 'failed', code: renderError.code }
    return { kind: 'failed', code: 'pdf_render_failed' }
  }
}
