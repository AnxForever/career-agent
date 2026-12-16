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
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import type { Resume } from '@yamlresume/core'
import { describe, expect, it } from 'vitest'

import type { FollowUpQuestion } from '@/contracts'
import type { CandidateMaterial } from '@/input/conflicts'
import {
  materialConflictQuestions,
  mergeCandidateMaterials,
} from '@/input/conflicts'
import { modelQuestionId } from '@/input/question-ids'
import { parseCandidateResume } from '@/validation/resume'
import { applyMaterialDecisions } from '@/workflow/material-decisions'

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

function conflicting(): {
  resume: Resume
  questions: ReturnType<typeof materialConflictQuestions>
  questionId: string
} {
  const first = material('first', {
    basics: { name: 'Ada Lovelace', phone: '+44 20 7946 0001' },
    education: [],
  })
  const second = material('second', {
    basics: { name: 'Ada Lovelace', phone: '+44 20 7946 0002' },
    education: [],
  })
  const merged = mergeCandidateMaterials([first, second])
  const questions = materialConflictQuestions(merged.conflicts)
  const questionId = questions[0]?.id
  if (!questionId) throw new Error('Expected a conflict question')
  return { resume: merged.resume, questions, questionId }
}

describe('applyMaterialDecisions', () => {
  it('writes a confirmed value back and removes the answered question', () => {
    const { resume, questions, questionId } = conflicting()

    const applied = applyMaterialDecisions({ resume, questions }, [
      {
        id: questionId,
        field: 'content.basics.phone',
        value: '+44 20 7946 0002',
      },
    ])

    expect(applied.resume.content.basics.phone).toBe('+44 20 7946 0002')
    expect(applied.questions).toEqual([])
    expect(applied.decisions).toHaveLength(1)
    expect(applied.warnings).toEqual([])
  })

  it('keeps the question when the decision no longer matches the materials', () => {
    const { resume, questions } = conflicting()

    const applied = applyMaterialDecisions({ resume, questions }, [
      {
        id: 'conflict:content.basics.phone:000000000000',
        field: 'content.basics.phone',
        value: '+44 20 7946 0002',
      },
    ])

    expect(applied.resume.content.basics.phone).toBe('+44 20 7946 0001')
    expect(applied.questions).toEqual(questions)
    expect(applied.decisions).toEqual([])
  })

  it('keeps the question and warns when a decision value is now invalid', () => {
    const { resume, questions, questionId } = conflicting()

    const applied = applyMaterialDecisions({ resume, questions }, [
      {
        id: questionId,
        field: 'content.basics.phone',
        value: 'x'.repeat(501),
      },
    ])

    expect(applied.resume.content.basics.phone).toBe('+44 20 7946 0001')
    expect(applied.questions).toHaveLength(1)
    expect(applied.decisions).toEqual([])
    expect(applied.warnings).toEqual([
      expect.stringContaining('no longer valid'),
    ])
  })

  it('removes only the answered question when the batch is reordered', () => {
    const { resume, questions, questionId } = conflicting()
    const withOptional = [
      {
        field: 'content.basics.summary',
        question: 'Would you like to add a summary?',
        reason: 'A summary is optional.',
        severity: 'optional' as const,
      },
      ...questions,
    ]

    const applied = applyMaterialDecisions(
      { resume, questions: withOptional },
      [
        {
          id: questionId,
          field: 'content.basics.phone',
          value: '+44 20 7946 0002',
        },
      ]
    )

    expect(applied.questions).toEqual([withOptional[0]])
  })

  it('does nothing when there is no stored decision', () => {
    const { resume, questions } = conflicting()

    const applied = applyMaterialDecisions({ resume, questions }, [])

    expect(applied.resume).toBe(resume)
    expect(applied.questions).toBe(questions)
    expect(applied.decisions).toEqual([])
  })

  it('re-applies a decision for a model question that is asked again', () => {
    const resume = parseCandidateResume({
      resume: {
        content: {
          basics: { name: 'Ada Lovelace' },
          education: [],
        },
        layouts: [{ engine: 'latex', template: 'jake' }],
      },
    })
    const modelQuestion: FollowUpQuestion = {
      id: modelQuestionId({
        field: 'content.basics.name',
        question: 'What is your full legal name?',
        reason: 'The source name must be confirmed.',
        severity: 'blocking',
      }),
      field: 'content.basics.name',
      question: 'What is your full legal name?',
      reason: 'The source name must be confirmed.',
      severity: 'blocking',
    }

    const applied = applyMaterialDecisions(
      { resume, questions: [modelQuestion] },
      [
        {
          id: modelQuestion.id as string,
          field: 'content.basics.name',
          value: 'Grace Hopper',
        },
      ]
    )

    expect(applied.resume.content.basics.name).toBe('Grace Hopper')
    expect(applied.questions).toEqual([])
    expect(applied.decisions).toHaveLength(1)
  })

  it('does not reuse a decision when the model rewords its question', () => {
    const resume = parseCandidateResume({
      resume: {
        content: {
          basics: { name: 'Ada Lovelace' },
          education: [],
        },
        layouts: [{ engine: 'latex', template: 'jake' }],
      },
    })
    const original: FollowUpQuestion = {
      id: modelQuestionId({
        field: 'content.basics.name',
        question: 'What is your full legal name?',
        reason: 'The source name must be confirmed.',
        severity: 'blocking',
      }),
      field: 'content.basics.name',
      question: 'What is your full legal name?',
      reason: 'The source name must be confirmed.',
      severity: 'blocking',
    }
    const reworded: FollowUpQuestion = {
      ...original,
      id: modelQuestionId({ ...original, question: 'Which name is correct?' }),
      question: 'Which name is correct?',
    }

    const applied = applyMaterialDecisions({ resume, questions: [reworded] }, [
      {
        id: original.id as string,
        field: 'content.basics.name',
        value: 'Grace Hopper',
      },
    ])

    expect(applied.resume.content.basics.name).toBe('Ada Lovelace')
    expect(applied.questions).toEqual([reworded])
    expect(applied.decisions).toEqual([])
  })

  it('re-applies an entry-scoped decision after the entry changes index', () => {
    const resume = parseCandidateResume({
      resume: {
        content: {
          basics: { name: 'Ada Lovelace' },
          work: [
            {
              name: 'Analytical Engines',
              position: 'Author',
              startDate: '1833-01-01',
              summary: 'Wrote the notes.',
            },
            {
              name: 'Acme',
              position: 'Engineer',
              startDate: '1842-01-01',
              summary: 'Built the engine.',
            },
          ],
          education: [],
        },
        layouts: [{ engine: 'latex', template: 'jake' }],
      },
    })
    const movedQuestion: FollowUpQuestion = {
      id: 'question:e:0123456789ab',
      field: 'content.work.1.startDate',
      question: 'When did this role start?',
      reason: 'The materials disagree on the start date.',
      severity: 'blocking',
    }

    const applied = applyMaterialDecisions(
      { resume, questions: [movedQuestion] },
      [
        {
          id: 'question:e:0123456789ab',
          field: 'content.work.0.startDate',
          value: '1843-07-01',
        },
      ]
    )

    expect(applied.resume.content.work?.[1]?.startDate).toBe('1843-07-01')
    expect(applied.resume.content.work?.[0]?.startDate).toBe('1833-01-01')
    expect(applied.questions).toEqual([])
    // The stored decision follows the entry, so the ledger does not keep a
    // stale index for the next re-ingestion.
    expect(applied.decisions).toEqual([
      {
        id: 'question:e:0123456789ab',
        field: 'content.work.1.startDate',
        value: '1843-07-01',
      },
    ])
  })

  it('re-applies a conflict decision after the entry changes index', () => {
    const resume = parseCandidateResume({
      resume: {
        content: {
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
        },
        layouts: [{ engine: 'latex', template: 'jake' }],
      },
    })
    const movedQuestion: FollowUpQuestion = {
      id: 'conflict:e:content.work.position:0123456789ab',
      field: 'content.work.0.position',
      question: 'Which job title should be used for Acme?',
      reason: 'The materials disagree on the title.',
      severity: 'blocking',
      control: {
        type: 'single_choice',
        options: [
          { value: 'Engineer', label: 'Engineer' },
          { value: 'Senior Engineer', label: 'Senior Engineer' },
        ],
        allowCustom: false,
      },
    }

    const applied = applyMaterialDecisions(
      { resume, questions: [movedQuestion] },
      [
        {
          id: 'conflict:e:content.work.position:0123456789ab',
          field: 'content.work.1.position',
          value: 'Senior Engineer',
        },
      ]
    )

    expect(applied.resume.content.work?.[0]?.position).toBe('Senior Engineer')
    expect(applied.resume.content.work?.[1]?.position).toBe('Author')
    expect(applied.questions).toEqual([])
    expect(applied.decisions).toEqual([
      {
        id: 'conflict:e:content.work.position:0123456789ab',
        field: 'content.work.0.position',
        value: 'Senior Engineer',
      },
    ])
  })

  it('does not apply an entry-scoped id to a different field', () => {
    const resume = parseCandidateResume({
      resume: {
        content: {
          basics: { name: 'Ada Lovelace' },
          work: [
            {
              name: 'Acme',
              position: 'Engineer',
              startDate: '1842-01-01',
              summary: 'Built the engine.',
            },
          ],
          education: [],
        },
        layouts: [{ engine: 'latex', template: 'jake' }],
      },
    })
    const question: FollowUpQuestion = {
      id: 'question:e:0123456789ab',
      field: 'content.work.0.position',
      question: 'What was your title?',
      reason: 'The title is unclear.',
      severity: 'blocking',
    }

    const applied = applyMaterialDecisions({ resume, questions: [question] }, [
      {
        id: 'question:e:0123456789ab',
        field: 'content.work.0.startDate',
        value: '1842-01-01',
      },
    ])

    expect(applied.resume.content.work?.[0]?.position).toBe('Engineer')
    expect(applied.resume.content.work?.[0]?.startDate).toBe('1842-01-01')
    expect(applied.questions).toEqual([question])
    expect(applied.decisions).toEqual([])
  })
})
