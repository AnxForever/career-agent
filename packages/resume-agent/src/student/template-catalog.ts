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

import { getStylePreset } from '@/rendering/styles'
import type { StudentResumeTemplate } from './contracts'
import { STUDENT_TEMPLATE_STYLE } from './document'

export type ReactiveResumeStudentTemplate = Extract<
  StudentResumeTemplate,
  `rr-${string}`
>

export interface StudentResumeTemplateMetadata {
  readonly template: StudentResumeTemplate
  readonly label: string
  readonly description: string
  readonly renderer: 'latex' | 'reactive-resume'
  readonly source: 'yamlresume' | 'local-extension' | 'reactive-resume'
}

const REACTIVE_TEMPLATE_DETAILS = {
  'rr-bronzor': {
    label: 'Reactive Resume · Bronzor',
    description:
      'Reactive Resume 原版结构：居中身份区、横线分节，左侧窄章节标签与右侧宽正文。',
  },
  'rr-leafish': {
    label: 'Reactive Resume · Leafish',
    description:
      'Reactive Resume 原版结构：全宽浅底身份区、独立联系信息横带，左侧主体与右侧技能教育栏。',
  },
  'rr-pikachu': {
    label: 'Reactive Resume · Pikachu',
    description:
      'Reactive Resume 原版结构：左侧技能教育栏，右侧主栏顶部为独立色块姓名卡。',
  },
} satisfies Record<
  ReactiveResumeStudentTemplate,
  Pick<StudentResumeTemplateMetadata, 'label' | 'description'>
>

export function isReactiveResumeStudentTemplate(
  template: StudentResumeTemplate
): template is ReactiveResumeStudentTemplate {
  return Object.hasOwn(REACTIVE_TEMPLATE_DETAILS, template)
}

/** Metadata describes the selected renderer, never its Core validation fallback. */
export function getStudentResumeTemplateMetadata(
  template: StudentResumeTemplate
): StudentResumeTemplateMetadata {
  if (isReactiveResumeStudentTemplate(template)) {
    return {
      template,
      ...REACTIVE_TEMPLATE_DETAILS[template],
      renderer: 'reactive-resume',
      source: 'reactive-resume',
    }
  }
  const preset = getStylePreset(STUDENT_TEMPLATE_STYLE[template])
  return {
    template,
    label: preset.label,
    description: preset.description,
    renderer: 'latex',
    source: template === 'creative-sidebar' ? 'local-extension' : 'yamlresume',
  }
}
