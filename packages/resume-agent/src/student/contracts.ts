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

import { DEGREE_OPTIONS, LEVEL_OPTIONS } from '@yamlresume/core'
import { z } from 'zod'

const SHORT_TEXT = 300
const ENTRY_TEXT = 128
const URL_TEXT = 256
const DATE_TEXT = 32
const LIST_TEXT = 2_000
const LONG_TEXT = 4_000
const MAX_DRAFT_ENTRIES = 30

const EntryIdSchema = z.string().min(1).max(128)
const shortText = z.string().max(SHORT_TEXT).default('')
const entryText = z.string().max(ENTRY_TEXT).default('')
const urlText = z.string().max(URL_TEXT).default('')
const dateText = z.string().max(DATE_TEXT).default('')
const listText = z.string().max(LIST_TEXT).default('')
const longText = z.string().max(LONG_TEXT).default('')
const DraftItemBase = { id: EntryIdSchema }

export const StudentResumeTemplateSchema = z.enum([
  'campus-clean',
  'modern-professional',
  'academic-classic',
  'executive-serif',
  'creative-sidebar',
  'technical-compact',
  'editorial-modern',
  'rr-bronzor',
  'rr-leafish',
  'rr-pikachu',
])

export const StudentResumeBasicsDraftSchema = z.strictObject({
  name: entryText,
  email: z.string().max(254).default(''),
  phone: shortText,
  headline: shortText,
  url: urlText,
  location: shortText,
  summary: longText,
})

export const StudentEducationDraftSchema = z.strictObject({
  ...DraftItemBase,
  institution: entryText,
  url: urlText,
  degree: z.union([z.literal(''), z.enum(DEGREE_OPTIONS)]).default(''),
  area: shortText,
  startDate: dateText,
  endDate: dateText,
  score: shortText,
  courses: listText,
  summary: longText,
})

export const StudentInternshipDraftSchema = z.strictObject({
  ...DraftItemBase,
  name: entryText,
  position: shortText,
  startDate: dateText,
  endDate: dateText,
  summary: longText,
  url: urlText,
  keywords: listText,
})

export const StudentProjectDraftSchema = z.strictObject({
  ...DraftItemBase,
  name: entryText,
  description: longText,
  url: urlText,
  startDate: dateText,
  endDate: dateText,
  keywords: listText,
  summary: longText,
})

export const StudentCampusActivityDraftSchema = z.strictObject({
  ...DraftItemBase,
  organization: entryText,
  position: shortText,
  startDate: dateText,
  endDate: dateText,
  summary: longText,
  url: urlText,
})

export const StudentAwardDraftSchema = z.strictObject({
  ...DraftItemBase,
  awarder: entryText,
  title: entryText,
  date: dateText,
  summary: longText,
})

export const StudentSkillDraftSchema = z.strictObject({
  ...DraftItemBase,
  name: entryText,
  level: z.union([z.literal(''), z.enum(LEVEL_OPTIONS)]).default(''),
  keywords: listText,
})

export const StudentResumeDraftSchema = z
  .strictObject({
    schemaVersion: z.literal(1).default(1),
    template: StudentResumeTemplateSchema.default('campus-clean'),
    basics: StudentResumeBasicsDraftSchema.default({
      name: '',
      email: '',
      phone: '',
      headline: '',
      url: '',
      location: '',
      summary: '',
    }),
    education: z
      .array(StudentEducationDraftSchema)
      .max(MAX_DRAFT_ENTRIES)
      .default([]),
    internships: z
      .array(StudentInternshipDraftSchema)
      .max(MAX_DRAFT_ENTRIES)
      .default([]),
    projects: z
      .array(StudentProjectDraftSchema)
      .max(MAX_DRAFT_ENTRIES)
      .default([]),
    campusActivities: z
      .array(StudentCampusActivityDraftSchema)
      .max(MAX_DRAFT_ENTRIES)
      .default([]),
    awards: z.array(StudentAwardDraftSchema).max(MAX_DRAFT_ENTRIES).default([]),
    skills: z.array(StudentSkillDraftSchema).max(MAX_DRAFT_ENTRIES).default([]),
  })
  .superRefine((draft, context) => {
    const ids = new Set<string>()
    const groups = [
      'education',
      'internships',
      'projects',
      'campusActivities',
      'awards',
      'skills',
    ] as const

    for (const group of groups) {
      for (const [index, item] of draft[group].entries()) {
        if (ids.has(item.id)) {
          context.addIssue({
            code: 'custom',
            message: 'Entry IDs must be unique within a resume draft',
            path: [group, index, 'id'],
          })
        }
        ids.add(item.id)
      }
    }
  })

export type StudentResumeTemplate = z.infer<typeof StudentResumeTemplateSchema>
export type StudentResumeBasicsDraft = z.infer<
  typeof StudentResumeBasicsDraftSchema
>
export type StudentEducationDraft = z.infer<typeof StudentEducationDraftSchema>
export type StudentInternshipDraft = z.infer<
  typeof StudentInternshipDraftSchema
>
export type StudentProjectDraft = z.infer<typeof StudentProjectDraftSchema>
export type StudentCampusActivityDraft = z.infer<
  typeof StudentCampusActivityDraftSchema
>
export type StudentAwardDraft = z.infer<typeof StudentAwardDraftSchema>
export type StudentSkillDraft = z.infer<typeof StudentSkillDraftSchema>
export type StudentResumeDraft = z.infer<typeof StudentResumeDraftSchema>

/** Creates a new blank student resume without example or seeded entries. */
export function createEmptyStudentResumeDraft(): StudentResumeDraft {
  return StudentResumeDraftSchema.parse({})
}

export const STUDENT_RESUME_DRAFT_SCHEMA_VERSION = 1
export const STUDENT_RESUME_MAX_TEXT_LENGTH = LONG_TEXT
export const STUDENT_RESUME_MAX_ENTRIES_PER_SECTION = MAX_DRAFT_ENTRIES
