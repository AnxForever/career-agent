/**
 * MIT License
 *
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 * Copyright (c) 2026 Career Agent contributors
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
  defaultResumeData,
  parseResumeData as parseUpstreamResumeData,
} from '../vendor/runtime.mjs'
import type { ReactiveResumeData, ReactiveResumeTemplate } from './types.js'

// Geometry and hierarchy measured from the official gallery PDFs; these are
// Chinese adaptations, not unpublished official gallery fixture metadata.
const TEMPLATE_PROFILES = {
  bronzor: {
    sidebarWidth: 22,
    bodySize: 10,
    headingSize: 12.4,
    headingFamily: 'Noto Sans SC',
    primary: 'rgba(36, 78, 130, 1)',
  },
  leafish: {
    sidebarWidth: 31,
    bodySize: 10,
    headingSize: 12.7,
    headingFamily: 'Noto Sans SC',
    primary: 'rgba(77, 103, 155, 1)',
  },
  pikachu: {
    sidebarWidth: 31,
    bodySize: 10.9,
    headingSize: 13.8,
    headingFamily: 'Noto Serif SC',
    primary: 'rgba(152, 81, 105, 1)',
  },
} as const

/** Clone upstream defaults, then apply an audited per-template Chinese profile. */
export function getDefaultResumeData(
  template: ReactiveResumeTemplate = 'bronzor'
): ReactiveResumeData {
  const data = structuredClone(defaultResumeData) as ReactiveResumeData
  const profile = TEMPLATE_PROFILES[template]
  data.metadata.template = template
  data.picture.hidden = true
  data.picture.url = ''
  data.metadata.typography.body.fontFamily = 'Noto Sans SC'
  data.metadata.typography.body.fontWeights = ['400', '700']
  data.metadata.typography.body.fontSize = profile.bodySize
  data.metadata.typography.body.lineHeight = 1.35
  data.metadata.typography.heading.fontFamily = profile.headingFamily
  data.metadata.typography.heading.fontWeights = ['600']
  data.metadata.typography.heading.fontSize = profile.headingSize
  data.metadata.typography.heading.lineHeight = 1.35
  data.metadata.page.marginX = 28
  data.metadata.page.marginY = 18
  data.metadata.layout.sidebarWidth = profile.sidebarWidth
  data.metadata.design.level.type = 'hidden'
  data.metadata.design.colors.primary = profile.primary
  if (template === 'bronzor') {
    const skills = data.sections.skills
    const languages = data.sections.languages
    if (skills) skills.columns = 3
    if (languages) languages.columns = 2
  }
  return data
}

/** The pinned upstream Zod validator performs its original date upgrades and schema checks. */
export function parseResumeData(input: unknown): ReactiveResumeData {
  return parseUpstreamResumeData(input) as ReactiveResumeData
}
