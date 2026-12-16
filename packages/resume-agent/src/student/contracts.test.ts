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

import {
  createEmptyStudentResumeDraft,
  StudentResumeDraftSchema,
} from '@/student/contracts'

describe('student resume draft contract', () => {
  it.each(['rr-bronzor', 'rr-leafish', 'rr-pikachu'])(
    'preserves the selected open-source template %s without changing facts',
    (template) => {
      const draft = createEmptyStudentResumeDraft()
      draft.basics.name = '合成候选人'
      const parsed = StudentResumeDraftSchema.parse({ ...draft, template })
      expect(parsed).toEqual({ ...draft, template })
      expect(
        StudentResumeDraftSchema.safeParse({ ...draft, template: 'rr-unknown' })
          .success
      ).toBe(false)
    }
  )

  it('creates a blank draft with no fabricated personal or work history', () => {
    expect(createEmptyStudentResumeDraft()).toEqual({
      schemaVersion: 1,
      template: 'campus-clean',
      basics: {
        name: '',
        email: '',
        phone: '',
        headline: '',
        url: '',
        location: '',
        summary: '',
      },
      education: [],
      internships: [],
      projects: [],
      campusActivities: [],
      awards: [],
      skills: [],
    })
  })

  it('preserves stable IDs and allows incomplete rows in an editable draft', () => {
    const parsed = StudentResumeDraftSchema.parse({
      basics: { name: '  Lin Q.  ' },
      education: [{ id: 'education-1', institution: 'North University' }],
      projects: [{ id: 'project-1', name: 'A class project' }],
    })

    expect(parsed.basics.name).toBe('  Lin Q.  ')
    expect(parsed.education[0]).toMatchObject({
      id: 'education-1',
      institution: 'North University',
      degree: '',
    })
    expect(parsed.projects[0]?.id).toBe('project-1')
  })

  it('rejects duplicate IDs so interview candidates cannot resolve ambiguously', () => {
    const parsed = StudentResumeDraftSchema.safeParse({
      education: [{ id: 'same' }],
      projects: [{ id: 'same' }],
    })

    expect(parsed.success).toBe(false)
    if (!parsed.success) {
      expect(parsed.error.issues).toContainEqual(
        expect.objectContaining({
          path: ['projects', 0, 'id'],
        })
      )
    }
  })

  it('rejects unsupported fields and entry counts above the bounded contract', () => {
    expect(
      StudentResumeDraftSchema.safeParse({ unexpected: 'must not be lost' })
        .success
    ).toBe(false)
    expect(
      StudentResumeDraftSchema.safeParse({
        skills: Array.from({ length: 31 }, (_, index) => ({
          id: `skill-${index}`,
        })),
      }).success
    ).toBe(false)
  })

  it('uses smaller bounds for short fields and keeps room for useful summaries', () => {
    expect(
      StudentResumeDraftSchema.safeParse({
        basics: { name: '林'.repeat(129) },
      }).success
    ).toBe(false)
    expect(
      StudentResumeDraftSchema.safeParse({
        basics: { summary: '研'.repeat(4_000) },
      }).success
    ).toBe(true)
  })
})
