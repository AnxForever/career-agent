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
  ParagraphRewriteError,
  parseParagraphRewriteTarget,
  validateParagraphRewriteRequest,
  validateParagraphRewriteSuggestion,
} from '@/rewrite/paragraph'

const documentYaml = `content:
  basics:
    name: Ada Lovelace
    summary: Built analytical systems.
  education: []
  work:
    - name: Analytical Engines
      position: Engineer
      startDate: '2024'
      summary: Built data services with TypeScript.
  projects:
    - name: Compiler
      startDate: '2023'
      summary: Implemented a parser.
`

describe('paragraph rewrite request contract', () => {
  it('accepts only an existing supported summary or description path', () => {
    expect(
      parseParagraphRewriteTarget(documentYaml, '/content/work/0/summary')
    ).toEqual({
      targetPath: '/content/work/0/summary',
      originalText: 'Built data services with TypeScript.',
    })

    expect(() =>
      parseParagraphRewriteTarget(documentYaml, '/content/work/0/name')
    ).toThrowError(ParagraphRewriteError)
    expect(() =>
      parseParagraphRewriteTarget(documentYaml, '/content/__proto__/polluted')
    ).toThrowError(ParagraphRewriteError)
    expect(() =>
      parseParagraphRewriteTarget(documentYaml, '/content/work/00/summary')
    ).toThrowError(ParagraphRewriteError)
  })

  it('rejects malformed YAML and a stale original paragraph without echoing it', () => {
    expect(() =>
      parseParagraphRewriteTarget('content: [', '/content/basics/summary')
    ).toThrowError(ParagraphRewriteError)
    expect(() =>
      validateParagraphRewriteRequest({
        documentYaml,
        targetPath: '/content/basics/summary',
        originalText: 'older text',
        instruction: 'Make it clearer',
      })
    ).toThrowError(expect.objectContaining({ code: 'stale_rewrite_target' }))
  })

  it('rejects ungrounded numeric and known technology claims', () => {
    const evidence = [
      {
        id: 'candidate.content.work[0].summary',
        path: 'candidate.content.work[0].summary',
        section: 'work',
        text: 'Built data services with TypeScript.',
      },
    ]

    expect(() =>
      validateParagraphRewriteSuggestion(
        {
          targetPath: '/content/work/0/summary',
          originalText: 'Built data services with TypeScript.',
          suggestedText: 'Reduced latency by 40% using Redis.',
          explanation: 'Added impact and a concrete technology.',
          evidenceIds: [evidence[0]?.id ?? ''],
          warnings: [],
        },
        '/content/work/0/summary',
        'Built data services with TypeScript.',
        evidence
      )
    ).toThrowError(
      expect.objectContaining({ code: 'unsupported_rewrite_fact' })
    )
  })

  it('rejects a new English name-like phrase that is absent from all cited text', () => {
    const evidence = [
      {
        id: 'candidate.content.projects[0].summary',
        path: 'candidate.content.projects[0].summary',
        section: 'projects',
        text: 'Built a parser.',
      },
    ]

    expect(() =>
      validateParagraphRewriteSuggestion(
        {
          targetPath: '/content/projects/0/summary',
          originalText: 'Built a parser.',
          suggestedText: 'Built a parser for Acme Corp.',
          explanation: 'Named the project customer.',
          evidenceIds: [evidence[0]?.id ?? ''],
          warnings: [],
        },
        '/content/projects/0/summary',
        'Built a parser.',
        evidence
      )
    ).toThrowError(
      expect.objectContaining({ code: 'unsupported_rewrite_fact' })
    )
  })

  it('rejects common scale and production claims missing from source evidence', () => {
    const evidence = [
      {
        id: 'candidate.content.work[0].summary',
        path: 'candidate.content.work[0].summary',
        section: 'work',
        text: 'Built services using Node.js.',
      },
    ]

    expect(() =>
      validateParagraphRewriteSuggestion(
        {
          targetPath: '/content/work/0/summary',
          originalText: 'Built services using Node.js.',
          suggestedText:
            'Led dozens of high-traffic production services with Node.js.',
          explanation: 'Added stronger scale and deployment claims.',
          evidenceIds: [evidence[0]?.id ?? ''],
          warnings: [],
        },
        '/content/work/0/summary',
        'Built services using Node.js.',
        evidence
      )
    ).toThrowError(
      expect.objectContaining({ code: 'unsupported_rewrite_fact' })
    )
  })

  it('accepts a rewrite whose numeric and technology facts appear in cited evidence', () => {
    const evidence = [
      {
        id: 'candidate.content.projects[0].summary',
        path: 'candidate.content.projects[0].summary',
        section: 'projects',
        text: 'Built a TypeScript parser processing 12,000 records.',
      },
    ]
    expect(
      validateParagraphRewriteSuggestion(
        {
          targetPath: '/content/projects/0/summary',
          originalText: 'Built a parser.',
          suggestedText:
            'Built a TypeScript parser that processes 12,000 records.',
          explanation: 'Clarified the implementation and supported scale.',
          evidenceIds: [evidence[0]?.id ?? ''],
          warnings: [],
        },
        '/content/projects/0/summary',
        'Built a parser.',
        evidence
      )
    ).toEqual(
      expect.objectContaining({
        suggestedText:
          'Built a TypeScript parser that processes 12,000 records.',
      })
    )
  })
})
