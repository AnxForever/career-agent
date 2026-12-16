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

import type {
  ReactiveResumeData,
  ReactiveResumeTemplate,
} from '@yamlresume/reactive-resume-renderer'
import type { StudentResumeDraft } from '@/student/contracts'
import type { ReactiveResumeStudentTemplate } from '@/student/template-catalog'
import { toReactiveResumeData } from './reactive-resume-data'

const TEMPLATE_IDS: Record<
  ReactiveResumeStudentTemplate,
  ReactiveResumeTemplate
> = {
  'rr-bronzor': 'bronzor',
  'rr-leafish': 'leafish',
  'rr-pikachu': 'pikachu',
}

export interface ReactiveResumeRenderInput {
  template: ReactiveResumeTemplate
  data: ReactiveResumeData
}

/** Load the independent renderer only for an actual RR request. */
export async function prepareReactiveResumeInput(
  draft: StudentResumeDraft,
  selectedTemplate: ReactiveResumeStudentTemplate
): Promise<ReactiveResumeRenderInput> {
  const { getDefaultResumeData, parseResumeData } = await import(
    '@yamlresume/reactive-resume-renderer'
  )
  const template = TEMPLATE_IDS[selectedTemplate]
  const data = toReactiveResumeData(
    draft,
    template,
    getDefaultResumeData(template)
  )
  return { template, data: parseResumeData(data) }
}
