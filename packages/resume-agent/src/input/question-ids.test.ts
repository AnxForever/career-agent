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
 * FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
 * DEALINGS IN THE SOFTWARE.
 */

import { describe, expect, it } from 'vitest'

import type { FollowUpQuestion } from '@/contracts'
import {
  canonicalQuestionField,
  isEntryScopedAnswerId,
  isEntryScopedQuestionId,
  isReusableAnswerId,
  isStableQuestionId,
  modelQuestionId,
} from '@/input/question-ids'

function question(overrides: Partial<FollowUpQuestion> = {}): FollowUpQuestion {
  return {
    field: 'content.basics.name',
    question: 'What is your full legal name?',
    reason: 'The source did not contain a reliable name.',
    severity: 'blocking',
    ...overrides,
  }
}

describe('modelQuestionId', () => {
  it('derives a stable id from the question itself', () => {
    const id = modelQuestionId(question())

    expect(id).toMatch(/^question:[0-9a-f]{12}$/)
    expect(modelQuestionId(question())).toBe(id)
  })

  it('normalizes whitespace in the prompt', () => {
    expect(
      modelQuestionId(question({ question: 'What is your  full\nlegal name?' }))
    ).toBe(modelQuestionId(question()))
  })

  it('changes when the prompt is reworded', () => {
    expect(
      modelQuestionId(question({ question: 'Which name should be used?' }))
    ).not.toBe(modelQuestionId(question()))
  })

  it('changes when the field changes', () => {
    expect(
      modelQuestionId(question({ field: 'content.basics.headline' }))
    ).not.toBe(modelQuestionId(question()))
  })

  it('changes when the control type or its options change', () => {
    const base = question()
    const options = [
      { value: 'Ada Lovelace', label: 'Ada Lovelace' },
      { value: 'Ada Byron', label: 'Ada Byron' },
    ]
    const singleChoice = question({
      control: {
        type: 'single_choice',
        options,
        allowCustom: true,
      },
    })
    const otherOptions = question({
      control: {
        type: 'single_choice',
        options: [
          { value: 'Ada Lovelace', label: 'Ada Lovelace' },
          { value: 'Augusta Ada', label: 'Augusta Ada' },
        ],
        allowCustom: true,
      },
    })
    const reordered = question({
      control: {
        type: 'single_choice',
        options: [...options].reverse(),
        allowCustom: true,
      },
    })

    expect(modelQuestionId(base)).not.toBe(modelQuestionId(singleChoice))
    expect(modelQuestionId(singleChoice)).not.toBe(
      modelQuestionId(otherOptions)
    )
    // Option order is presentation, not identity.
    expect(modelQuestionId(reordered)).toBe(modelQuestionId(singleChoice))
  })
})

describe('canonicalQuestionField', () => {
  const resume = {
    content: {
      basics: { name: 'Ada Lovelace' },
      work: [
        { name: 'Acme', position: 'Engineer' },
        { name: 'Analytical Engines', position: 'Author' },
      ],
      education: [{ institution: 'Cambridge' }],
    },
  }

  it('leaves a non-indexed path alone', () => {
    expect(canonicalQuestionField(resume, 'content.basics.name')).toBe(
      'content.basics.name'
    )
    expect(canonicalQuestionField(resume, 'content.location.city')).toBe(
      'content.location.city'
    )
  })

  it('names the entry by its identity instead of its index', () => {
    expect(canonicalQuestionField(resume, 'content.work.1.startDate')).toBe(
      'content.work[analytical engines].startDate'
    )
    expect(canonicalQuestionField(resume, 'content.education.0.degree')).toBe(
      'content.education[cambridge].degree'
    )
  })

  it('refuses a path that does not address an existing entry', () => {
    expect(canonicalQuestionField(resume, 'content.work.9.position')).toBe(
      undefined
    )
    expect(canonicalQuestionField(resume, 'content.unknown.0.value')).toBe(
      undefined
    )
  })

  it('refuses an entry without an identity value', () => {
    expect(
      canonicalQuestionField(
        { content: { work: [{ position: 'Engineer' }] } },
        'content.work.0.position'
      )
    ).toBe(undefined)
  })

  it('falls back to the full key set when the first key repeats', () => {
    // A promotion at the same company: the name alone names two entries, but
    // name plus position still names exactly one.
    expect(
      canonicalQuestionField(
        {
          content: {
            work: [
              { name: 'Acme', position: 'Engineer' },
              { name: 'Acme', position: 'Manager' },
            ],
          },
        },
        'content.work.1.startDate'
      )
    ).toBe('content.work[acme · manager].startDate')
  })

  it('scopes a question about the identity key by another key', () => {
    // Answering the company name would otherwise rewrite the scope and lose
    // the id, so the position is used instead.
    expect(
      canonicalQuestionField(
        {
          content: {
            work: [
              { name: 'Acme', position: 'Engineer' },
              { name: 'Analytical Engines', position: 'Author' },
            ],
          },
        },
        'content.work.0.name'
      )
    ).toBe('content.work[engineer].name')
  })

  it('refuses when every candidate scope is ambiguous', () => {
    expect(
      canonicalQuestionField(
        {
          content: {
            work: [
              { name: 'Acme', position: 'Engineer' },
              { name: 'Acme', position: 'Engineer' },
            ],
          },
        },
        'content.work.0.startDate'
      )
    ).toBe(undefined)
  })

  it('fingerprints the other facts when the only identity key is answered', () => {
    // education has a single identity key, so answering `institution` leaves no
    // identity scope. The remaining facts still name the entry, and they do not
    // include the answered field, so the id survives the answer.
    const first = {
      institution: 'Cambridge',
      degree: 'BA',
      area: 'Mathematics',
      startDate: '1831-01-01',
    }
    const second = {
      institution: 'Oxford',
      degree: 'MA',
      area: 'Mathematics',
      startDate: '1835-01-01',
    }
    const forward = canonicalQuestionField(
      { content: { education: [first, second] } },
      'content.education.0.institution'
    )
    expect(forward).toBe(
      'content.education[#area=mathematics|degree=ba|startDate=1831-01-01].institution'
    )
    // Same entry at another index keeps the same scope.
    expect(
      canonicalQuestionField(
        { content: { education: [second, first] } },
        'content.education.1.institution'
      )
    ).toBe(forward)
  })

  it('scopes an entry whose first identity key is missing by the remaining key', () => {
    expect(
      canonicalQuestionField(
        {
          content: {
            work: [
              { position: 'Engineer', startDate: '1842-01-01' },
              { position: 'Author', startDate: '1833-01-01' },
            ],
          },
        },
        'content.work.0.startDate'
      )
    ).toBe('content.work[engineer].startDate')
  })

  it('refuses when the fingerprinted facts are shared by two entries', () => {
    expect(
      canonicalQuestionField(
        {
          content: {
            education: [
              { institution: 'Cambridge', degree: 'BA' },
              { institution: 'Cambridge', degree: 'BA' },
            ],
          },
        },
        'content.education.0.institution'
      )
    ).toBe(undefined)
  })

  it('refuses an answered identity key when the entry has no other fact', () => {
    expect(
      canonicalQuestionField(
        {
          content: { education: [{ institution: 'Cambridge' }] },
        },
        'content.education.0.institution'
      )
    ).toBe(undefined)
  })
})

describe('entry-scoped model question ids', () => {
  const question = (field: string): FollowUpQuestion => ({
    field,
    question: 'When did this role start?',
    reason: 'The dates disagree.',
    severity: 'blocking',
  })

  it('does not depend on the entry index', () => {
    const atZero = modelQuestionId(
      question('content.work.0.startDate'),
      'content.work[acme].startDate'
    )
    const atTwo = modelQuestionId(
      question('content.work.2.startDate'),
      'content.work[acme].startDate'
    )

    expect(atZero).toBe(atTwo)
    expect(atZero).toMatch(/^question:e:[0-9a-f]{12}$/)
    expect(isEntryScopedQuestionId(atZero)).toBe(true)
    expect(isStableQuestionId(atZero)).toBe(true)
  })

  it('differs for two entries', () => {
    expect(
      modelQuestionId(
        question('content.work.0.startDate'),
        'content.work[acme].startDate'
      )
    ).not.toBe(
      modelQuestionId(
        question('content.work.1.startDate'),
        'content.work[engines].startDate'
      )
    )
  })

  it('is reusable on an indexed field', () => {
    expect(
      isReusableAnswerId('question:e:0123456789ab', 'content.work.0.startDate')
    ).toBe(true)
  })

  it('is not confused with a plain model question id', () => {
    expect(isEntryScopedQuestionId('question:0123456789ab')).toBe(false)
    expect(isEntryScopedQuestionId('candidate-normalization:1')).toBe(false)
  })
})

describe('isStableQuestionId', () => {
  it('recognizes conflict and model question ids', () => {
    expect(
      isStableQuestionId('conflict:content.basics.phone:0123456789ab')
    ).toBe(true)
    expect(isStableQuestionId('question:0123456789ab')).toBe(true)
    expect(isStableQuestionId('candidate-normalization:1')).toBe(false)
  })
})

describe('isEntryScopedAnswerId', () => {
  it('accepts both entry-scoped id kinds', () => {
    expect(isEntryScopedAnswerId('question:e:0123456789ab')).toBe(true)
    expect(
      isEntryScopedAnswerId('conflict:e:content.work.position:0123456789ab')
    ).toBe(true)
  })

  it('rejects ids that still carry a list index', () => {
    expect(
      isEntryScopedAnswerId('conflict:content.work.0.position:0123456789ab')
    ).toBe(false)
    expect(isEntryScopedAnswerId('question:0123456789ab')).toBe(false)
    expect(isEntryScopedAnswerId('candidate-normalization:1')).toBe(false)
  })
})

describe('isReusableAnswerId', () => {
  it('reuses every conflict id', () => {
    expect(
      isReusableAnswerId(
        'conflict:content.work.0.position:0123456789ab',
        'content.work.0.position'
      )
    ).toBe(true)
  })

  it('reuses a model question only for a non-indexed field', () => {
    expect(
      isReusableAnswerId('question:0123456789ab', 'content.basics.name')
    ).toBe(true)
    expect(
      isReusableAnswerId('question:0123456789ab', 'content.location.city')
    ).toBe(true)
    expect(
      isReusableAnswerId('question:0123456789ab', 'content.work.0.position')
    ).toBe(false)
    expect(
      isReusableAnswerId('question:0123456789ab', 'content.work.10.summary')
    ).toBe(false)
  })
  it('never reuses a positional id', () => {
    expect(
      isReusableAnswerId('candidate-normalization:1', 'content.basics.name')
    ).toBe(false)
  })
})
