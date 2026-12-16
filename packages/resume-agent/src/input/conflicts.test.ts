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

import { ResumeSchema } from '@yamlresume/core'
import { describe, expect, it } from 'vitest'

import type { CandidateMaterial, MaterialConflict } from '@/input/conflicts'
import {
  materialConflictQuestionId,
  materialConflictQuestions,
  mergeCandidateMaterials,
} from '@/input/conflicts'
import { parseCandidateResume } from '@/validation/resume'
import {
  applyInteractionAnswer,
  createInteractionRequests,
} from '@/workflow/interaction'

function material(
  id: string,
  content: Record<string, unknown>
): CandidateMaterial {
  return {
    id,
    label: `${id}.yaml`,
    resume: parseCandidateResume({
      resume: {
        content,
        layouts: [{ engine: 'latex', template: 'jake' }],
      },
    }),
  }
}

function workEntry(name: string, position: string, startDate = '2024') {
  return {
    name,
    position,
    startDate,
    summary: 'Built reliable systems.',
  }
}

describe('mergeCandidateMaterials', () => {
  it('records a conflict instead of overwriting a differing fact', () => {
    const first = material('first', {
      basics: { name: 'Ada Lovelace', phone: '+44 20 7946 0001' },
      education: [],
    })
    const second = material('second', {
      basics: { name: 'Ada Lovelace', phone: '+44 20 7946 0002' },
      education: [],
    })

    const result = mergeCandidateMaterials([first, second])

    expect(result.resume.content.basics.phone).toBe('+44 20 7946 0001')
    expect(result.conflicts).toEqual([
      {
        id: 'conflict:content.basics.phone',
        field: 'content.basics.phone',
        section: 'basics',
        defaultValue: '+44 20 7946 0001',
        values: [
          {
            value: '+44 20 7946 0001',
            sourceId: 'first',
            sourceLabel: 'first.yaml',
          },
          {
            value: '+44 20 7946 0002',
            sourceId: 'second',
            sourceLabel: 'second.yaml',
          },
        ],
      },
    ])
    expect(result.warnings).toEqual([])
  })

  it('fills a fact only one material supplies without a conflict', () => {
    const first = material('first', {
      basics: { name: 'Ada Lovelace', email: 'ada@example.com' },
      education: [],
    })
    const second = material('second', {
      basics: { name: 'Ada Lovelace', url: 'https://ada.example.com' },
      education: [],
    })

    const result = mergeCandidateMaterials([first, second])

    expect(result.resume.content.basics).toMatchObject({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      url: 'https://ada.example.com',
    })
    expect(result.conflicts).toEqual([])
  })

  it('keeps the first summary without treating wording as a conflict', () => {
    const first = material('first', {
      basics: { name: 'Ada Lovelace', summary: 'Analytical engines.' },
      education: [],
    })
    const second = material('second', {
      basics: { name: 'Ada Lovelace', summary: 'Pioneering programmer.' },
      education: [],
    })

    const result = mergeCandidateMaterials([first, second])

    expect(result.resume.content.basics.summary).toBe('Analytical engines.')
    expect(result.conflicts).toEqual([])
  })

  it('fills a missing summary from another material', () => {
    const first = material('first', {
      basics: { name: 'Ada Lovelace' },
      education: [],
    })
    const second = material('second', {
      basics: { name: 'Ada Lovelace', summary: 'Pioneering programmer.' },
      education: [],
    })

    const result = mergeCandidateMaterials([first, second])

    expect(result.resume.content.basics.summary).toBe('Pioneering programmer.')
    expect(result.conflicts).toEqual([])
  })

  it('pairs entries by name and drops the merged index from the conflict id', () => {
    const first = material('first', {
      basics: { name: 'Ada Lovelace' },
      education: [],
      work: [workEntry('Acme', 'Software Engineer')],
    })
    const second = material('second', {
      basics: { name: 'Ada Lovelace' },
      education: [],
      work: [workEntry('acme', 'Senior Software Engineer')],
    })

    const result = mergeCandidateMaterials([first, second])

    expect(result.resume.content.work).toHaveLength(1)
    expect(result.resume.content.work?.[0]?.position).toBe('Software Engineer')
    expect(result.conflicts).toEqual([
      expect.objectContaining({
        id: 'conflict:e:content.work.position',
        field: 'content.work.0.position',
        section: 'work',
        identity: 'acme',
        defaultValue: 'Software Engineer',
      }),
    ])
  })

  it('keeps the same conflict id when the entries are reordered', () => {
    const acme = workEntry('Acme', 'Software Engineer')
    const globex = workEntry('Globex', 'Engineer')
    const acmeChanged = workEntry('Acme', 'Senior Software Engineer')
    const globexChanged = workEntry('Globex', 'Senior Engineer')

    const forward = mergeCandidateMaterials([
      material('first', {
        basics: { name: 'Ada Lovelace' },
        education: [],
        work: [acme, globex],
      }),
      material('second', {
        basics: { name: 'Ada Lovelace' },
        education: [],
        work: [acmeChanged, globexChanged],
      }),
    ])
    const reversed = mergeCandidateMaterials([
      material('first', {
        basics: { name: 'Ada Lovelace' },
        education: [],
        work: [globex, acme],
      }),
      material('second', {
        basics: { name: 'Ada Lovelace' },
        education: [],
        work: [globexChanged, acmeChanged],
      }),
    ])

    const ids = (result: typeof forward) =>
      Object.fromEntries(
        result.conflicts.map((conflict) => [conflict.identity, conflict.id])
      )

    expect(ids(forward)).toEqual({
      acme: 'conflict:e:content.work.position',
      globex: 'conflict:e:content.work.position',
    })
    expect(ids(reversed)).toEqual(ids(forward))
    // The ids are identical, so the question ids must still tell the entries
    // apart through the identity in the signature.
    expect(
      new Set(forward.conflicts.map(materialConflictQuestionId)).size
    ).toBe(2)
  })

  it('keeps the list index when a conflict has no entry identity', () => {
    const second = material('second', {
      basics: { name: 'Ada Lovelace', phone: '+44 20 7946 0002' },
      education: [],
    })
    const first = material('first', {
      basics: { name: 'Ada Lovelace', phone: '+44 20 7946 0001' },
      education: [],
    })

    const result = mergeCandidateMaterials([first, second])

    expect(result.conflicts.map((conflict) => conflict.id)).toEqual([
      'conflict:content.basics.phone',
    ])
  })

  it('writes a confirmed conflict value back through the interaction contract', () => {
    const first = material('first', {
      basics: { name: 'Ada Lovelace' },
      education: [],
      work: [workEntry('Acme', 'Software Engineer')],
    })
    const second = material('second', {
      basics: { name: 'Ada Lovelace' },
      education: [],
      work: [workEntry('Acme', 'Senior Software Engineer')],
    })
    const result = mergeCandidateMaterials([first, second])
    const [question] = materialConflictQuestions(result.conflicts)
    expect(question).toBeDefined()
    if (!question) return

    const [interaction] = createInteractionRequests([question])
    expect(interaction).toBeDefined()
    if (!interaction) return

    const updated = applyInteractionAnswer(
      result.resume,
      interaction,
      'Senior Software Engineer'
    )

    expect(updated.content.work?.[0]?.position).toBe('Senior Software Engineer')
  })

  it('keeps entries with a repeated key unpaired and warns instead of guessing', () => {
    const first = material('first', {
      basics: { name: 'Ada Lovelace' },
      education: [],
      work: [
        workEntry('Acme', 'Software Engineer', '2020'),
        workEntry('Acme', 'Staff Engineer', '2022'),
      ],
    })
    const second = material('second', {
      basics: { name: 'Ada Lovelace' },
      education: [],
      work: [workEntry('Acme', 'Software Engineer', '2020')],
    })

    const result = mergeCandidateMaterials([first, second])

    expect(result.resume.content.work).toHaveLength(3)
    expect(result.conflicts).toEqual([])
    expect(result.warnings).toEqual([
      expect.stringContaining('Some work entries could not be matched'),
    ])
  })

  it('appends new entries from a later material in order', () => {
    const first = material('first', {
      basics: { name: 'Ada Lovelace' },
      education: [
        {
          institution: 'University of London',
          degree: 'Bachelor',
          area: 'Mathematics',
          startDate: '1836',
        },
      ],
    })
    const second = material('second', {
      basics: { name: 'Ada Lovelace' },
      education: [
        {
          institution: 'University of London',
          degree: 'Master',
          area: 'Mathematics',
          startDate: '1836',
        },
        {
          institution: 'Cambridge University',
          degree: 'Doctor',
          area: 'Computing',
          startDate: '1840',
        },
      ],
    })

    const result = mergeCandidateMaterials([first, second])

    expect(result.resume.content.education).toHaveLength(2)
    expect(result.conflicts).toEqual([
      expect.objectContaining({
        field: 'content.education.0.degree',
        defaultValue: 'Bachelor',
      }),
    ])
    expect(result.resume.content.education?.[1]?.institution).toBe(
      'Cambridge University'
    )
  })

  it('merges keyword arrays by union without conflicts', () => {
    const first = material('first', {
      basics: { name: 'Ada Lovelace' },
      education: [],
      work: [
        {
          ...workEntry('Acme', 'Engineer'),
          keywords: ['TypeScript', 'Node.js'],
        },
      ],
    })
    const second = material('second', {
      basics: { name: 'Ada Lovelace' },
      education: [],
      work: [
        {
          ...workEntry('Acme', 'Engineer'),
          keywords: ['typescript', 'PostgreSQL'],
        },
      ],
    })

    const result = mergeCandidateMaterials([first, second])

    expect(result.resume.content.work?.[0]?.keywords).toEqual([
      'TypeScript',
      'Node.js',
      'PostgreSQL',
    ])
    expect(result.conflicts).toEqual([])
  })

  it('does not replace an open end date with a date from another material', () => {
    const first = material('first', {
      basics: { name: 'Ada Lovelace' },
      education: [],
      work: [
        {
          ...workEntry('Acme', 'Software Engineer'),
          endDate: null,
        },
      ],
    })
    const second = material('second', {
      basics: { name: 'Ada Lovelace' },
      education: [],
      work: [
        {
          ...workEntry('Acme', 'Software Engineer'),
          endDate: '2024-06',
        },
      ],
    })

    const result = mergeCandidateMaterials([first, second])

    expect(result.resume.content.work?.[0]?.endDate ?? null).toBeNull()
    expect(result.conflicts).toEqual([])
    expect(result.warnings).toEqual([
      expect.stringContaining('content.work.0.endDate'),
    ])
  })

  it('is deterministic and does not mutate its inputs', () => {
    const first = material('first', {
      basics: { name: 'Ada Lovelace', phone: '+44 20 7946 0001' },
      education: [],
    })
    const second = material('second', {
      basics: { name: 'Ada Lovelace', phone: '+44 20 7946 0002' },
      education: [],
    })
    const before = structuredClone([first, second])

    const one = mergeCandidateMaterials([first, second])
    const two = mergeCandidateMaterials([first, second])

    expect(one).toEqual(two)
    expect([first, second]).toEqual(before)
    expect(ResumeSchema.safeParse(one.resume).success).toBe(true)
  })

  it('keeps five answerable options when more values disagree', () => {
    const materials = Array.from({ length: 6 }, (_, index) =>
      material(`source-${index + 1}`, {
        basics: {
          name: 'Ada Lovelace',
          email: `ada${index + 1}@example.com`,
        },
        education: [],
      })
    )

    const result = mergeCandidateMaterials(materials)
    const [question] = materialConflictQuestions(result.conflicts)
    expect(question?.control).toMatchObject({ type: 'single_choice' })
    if (question?.control?.type !== 'single_choice') return

    expect(question.control.options).toHaveLength(5)
    expect(question.control.allowCustom).toBe(true)
    expect(question.reason).toContain('6 different values were found')
    expect(question.control.options[0]?.recommended).toBe(true)
  })

  it('derives a stable question id that changes when a new value appears', () => {
    const first = material('first', {
      basics: { name: 'Ada Lovelace', phone: '+44 20 7946 0001' },
      education: [],
    })
    const second = material('second', {
      basics: { name: 'Ada Lovelace', phone: '+44 20 7946 0002' },
      education: [],
    })

    const one = mergeCandidateMaterials([first, second])
    const two = mergeCandidateMaterials([first, second])
    const [conflict] = one.conflicts
    expect(conflict).toBeDefined()
    if (!conflict) return
    const id = materialConflictQuestionId(conflict)

    expect(id).toMatch(/^conflict:content\.basics\.phone:[0-9a-f]{12}$/)
    const [sameConflict] = two.conflicts
    expect(sameConflict && materialConflictQuestionId(sameConflict)).toBe(id)
    expect(materialConflictQuestions(one.conflicts)[0]?.id).toBe(id)

    const third = material('third', {
      basics: { name: 'Ada Lovelace', phone: '+44 20 7946 0003' },
      education: [],
    })
    const more = mergeCandidateMaterials([first, second, third])
    const [changed] = more.conflicts
    expect(changed && materialConflictQuestionId(changed)).not.toBe(id)
  })

  it('does not reuse a question id for a different entry with the same values', () => {
    const first = material('first', {
      basics: { name: 'Ada Lovelace' },
      education: [],
      work: [workEntry('Acme', 'Engineer'), workEntry('Globex', 'Engineer')],
    })
    const second = material('second', {
      basics: { name: 'Ada Lovelace' },
      education: [],
      work: [
        workEntry('Acme', 'Senior Engineer'),
        workEntry('Globex', 'Senior Engineer'),
      ],
    })

    const result = mergeCandidateMaterials([first, second])
    const ids = result.conflicts.map(materialConflictQuestionId)

    expect(result.conflicts.map((conflict) => conflict.identity)).toEqual([
      'acme',
      'globex',
    ])
    expect(new Set(ids).size).toBe(2)
  })
})

describe('materialConflictQuestions', () => {
  // Under `ResumeSchema` every string field is shorter than the option cap, so
  // these conflicts are built by hand: they stand in for a direct caller that
  // merges an unvalidated `Resume` or forwards a conflict from elsewhere.
  function conflictOf(values: string[]): MaterialConflict {
    return {
      id: 'conflict:content.basics.summary',
      field: 'content.basics.summary',
      section: 'basics',
      values: values.map((value, index) => ({
        value,
        sourceId: `source-${index + 1}`,
        sourceLabel: `source-${index + 1}.pdf`,
      })),
      defaultValue: values[0] ?? '',
    }
  }

  it('skips a conflict whose values cannot be offered as options', () => {
    const long = 'a'.repeat(501)

    expect(materialConflictQuestions([conflictOf([long, `${long}b`])])).toEqual(
      []
    )
  })

  it('offers only the values that fit the option cap', () => {
    const long = 'a'.repeat(501)
    const [question] = materialConflictQuestions([
      conflictOf(['Pioneering programmer.', long, 'Analytical engines.']),
    ])
    expect(question?.control?.type).toBe('single_choice')
    if (question?.control?.type !== 'single_choice') return

    expect(question.control.options.map((option) => option.value)).toEqual([
      'Pioneering programmer.',
      'Analytical engines.',
    ])
    expect(question.control.options).toHaveLength(2)
  })
})
