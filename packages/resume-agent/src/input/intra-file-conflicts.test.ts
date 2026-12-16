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

import type { Resume } from '@yamlresume/core'
import { describe, expect, it } from 'vitest'

import type { ExtractedArtifact } from '@/contracts'
import { intraFileConflictQuestions } from '@/input/intra-file-conflicts'
import { parseCandidateResume } from '@/validation/resume'

function artifact(id: string, filename: string): ExtractedArtifact {
  return {
    id,
    filename,
    mediaType: 'text/plain',
    kind: 'text',
    text: 'synthetic material',
    warnings: [],
  }
}

function resume(
  content: Record<string, unknown>,
  layouts = [{ engine: 'latex', template: 'jake' }]
): Resume {
  return parseCandidateResume({ resume: { content, layouts } })
}

const phoneResume = resume({
  basics: { name: 'Ada Lovelace', phone: '+44 20 7946 0001' },
  education: [],
})

describe('intraFileConflictQuestions', () => {
  it('asks about a fact one file states twice', () => {
    const result = intraFileConflictQuestions(
      phoneResume,
      [artifact('notes', 'notes.txt')],
      [
        {
          artifactId: 'notes',
          field: 'content.basics.phone',
          values: ['+44 20 7946 0001', '+44 20 7946 0002'],
        },
      ]
    )

    expect(result.questions).toHaveLength(1)
    const [question] = result.questions
    expect(question?.field).toBe('content.basics.phone')
    expect(question?.severity).toBe('blocking')
    expect(question?.control).toMatchObject({
      type: 'single_choice',
      allowCustom: true,
    })
    expect(
      question?.control?.type === 'single_choice' &&
        question.control.options.map((option) => option.value)
    ).toEqual(['+44 20 7946 0001', '+44 20 7946 0002'])
    expect(question?.id).toMatch(
      /^conflict:content\.basics\.phone:[0-9a-f]{12}$/
    )
    expect(question?.reason).toContain('notes.txt')
    expect(result.warnings).toEqual([])
  })

  it('maps a filename to the artifact it belongs to', () => {
    const result = intraFileConflictQuestions(
      phoneResume,
      [artifact('notes', 'notes.txt')],
      [
        {
          artifactId: 'notes.txt',
          field: 'content.basics.phone',
          values: ['+44 20 7946 0001', '+44 20 7946 0002'],
        },
      ]
    )

    expect(result.questions).toHaveLength(1)
    expect(result.questions[0]?.reason).toContain('notes.txt')
  })

  it('keeps the saved value as an option when the file does not repeat it', () => {
    const result = intraFileConflictQuestions(
      phoneResume,
      [artifact('notes', 'notes.txt')],
      [
        {
          artifactId: 'notes',
          field: 'content.basics.phone',
          values: ['+44 20 7946 0002', '+44 20 7946 0003'],
        },
      ]
    )

    expect(result.questions).toHaveLength(1)
    const control = result.questions[0]?.control
    expect(control?.type).toBe('single_choice')
    expect(
      control?.type === 'single_choice' &&
        control.options.map((option) => option.value)
    ).toEqual(['+44 20 7946 0002', '+44 20 7946 0003', '+44 20 7946 0001'])
  })

  it('merges reports for the same field from several files', () => {
    const result = intraFileConflictQuestions(
      phoneResume,
      [artifact('a', 'a.txt'), artifact('b', 'b.txt')],
      [
        {
          artifactId: 'a',
          field: 'content.basics.phone',
          values: ['+44 20 7946 0001', '+44 20 7946 0002'],
        },
        {
          artifactId: 'b',
          field: 'content.basics.phone',
          values: ['+44 20 7946 0003', '+44 20 7946 0002'],
        },
      ]
    )

    expect(result.questions).toHaveLength(1)
    expect(result.questions[0]?.reason).toContain('a.txt')
    expect(result.questions[0]?.reason).toContain('b.txt')
  })

  it('ignores a fact the normalized profile does not contain', () => {
    const result = intraFileConflictQuestions(
      phoneResume,
      [artifact('notes', 'notes.txt')],
      [
        {
          artifactId: 'notes',
          field: 'content.basics.address',
          values: ['London', 'Paris'],
        },
      ]
    )

    expect(result.questions).toEqual([])
    expect(result.warnings).toEqual([
      expect.stringContaining(
        'could not be verified against the normalized profile'
      ),
    ])
  })

  it('ignores a report that does not name two distinct values', () => {
    const result = intraFileConflictQuestions(
      phoneResume,
      [artifact('notes', 'notes.txt')],
      [
        {
          artifactId: 'notes',
          field: 'content.basics.phone',
          values: ['+44 20 7946 0001', '  +44 20 7946 0001  '],
        },
      ]
    )

    expect(result.questions).toEqual([])
    expect(result.warnings).toHaveLength(1)
  })

  it('ignores a value too long to offer as an option', () => {
    const long = 'a'.repeat(501)
    const result = intraFileConflictQuestions(
      phoneResume,
      [artifact('notes', 'notes.txt')],
      [
        {
          artifactId: 'notes',
          field: 'content.basics.phone',
          values: ['+44 20 7946 0002', long],
        },
      ]
    )

    // Only one usable value plus the saved one remain: still a choice.
    expect(result.questions).toHaveLength(1)
    const control = result.questions[0]?.control
    expect(control?.type === 'single_choice' && control.options).toHaveLength(2)
  })

  it('scopes an entry conflict id to the entry identity', () => {
    const withEntries = resume({
      basics: { name: 'Ada Lovelace' },
      work: [
        {
          name: 'Acme',
          position: 'Engineer',
          startDate: '1842-01-01',
          summary: 'Built the engine.',
        },
        {
          name: 'Analytical Engines',
          position: 'Author',
          startDate: '1833-01-01',
          summary: 'Wrote the notes.',
        },
      ],
      education: [],
    })
    const reported = (field: string) => ({
      artifactId: 'notes',
      field,
      values: ['1833-01-01', '1843-07-01'],
    })
    const result = intraFileConflictQuestions(
      withEntries,
      [artifact('notes', 'notes.txt')],
      [
        reported('content.work.0.startDate'),
        reported('content.work.1.startDate'),
      ]
    )

    expect(result.questions).toHaveLength(2)
    expect(result.questions[0]?.id).toMatch(
      /^conflict:e:content\.work\.startDate:[0-9a-f]{12}$/
    )
    expect(result.questions[1]?.id).toMatch(
      /^conflict:e:content\.work\.startDate:[0-9a-f]{12}$/
    )
    expect(result.questions[0]?.id).not.toBe(result.questions[1]?.id)
  })

  it('keeps a conflict about the identity key scoped by another fact', () => {
    const content = {
      basics: { name: 'Ada Lovelace' },
      work: [
        {
          name: 'Acme',
          position: 'Engineer',
          startDate: '1842-01-01',
          summary: 'Built the engine.',
        },
        {
          name: 'Analytical Engines',
          position: 'Author',
          startDate: '1833-01-01',
          summary: 'Wrote the notes.',
        },
      ],
      education: [],
    }
    const report = {
      artifactId: 'notes',
      field: 'content.work.0.name',
      values: ['Acme', 'ACME Corporation'],
    }
    const forward = intraFileConflictQuestions(
      resume(content),
      [artifact('notes', 'notes.txt')],
      [report]
    )

    expect(forward.questions[0]?.id).toMatch(
      /^conflict:e:content\.work\.name:[0-9a-f]{12}$/
    )
    // The position (not the answered name) scopes the id, so reordering the
    // entries does not change it.
    const reordered = intraFileConflictQuestions(
      resume({ ...content, work: [content.work[1], content.work[0]] }),
      [artifact('notes', 'notes.txt')],
      [{ ...report, field: 'content.work.1.name' }]
    )
    expect(reordered.questions[0]?.id).toBe(forward.questions[0]?.id)
  })
})
