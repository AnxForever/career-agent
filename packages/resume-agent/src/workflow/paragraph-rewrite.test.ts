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
import type {
  Evidence,
  JsonCompletionRequest,
  LlmClient,
  LlmCompletion,
  Resume,
  TailorResumeResult,
} from '@/contracts'
import type { ParagraphRewriteError } from '@/rewrite/paragraph'
import { ResumeTailoringAgent } from '@/workflow/agent'
import type { RunBudgetError } from '@/workflow/budget'

const originalText = 'Built a reliable parser.'
const targetPath = '/content/projects/0/summary'
const evidence: Evidence[] = [
  {
    id: 'candidate.content.projects[0].summary',
    path: 'candidate.content.projects[0].summary',
    section: 'projects',
    text: 'Built a TypeScript parser processing 12,000 records.',
  },
]
const documentYaml = `content:
  basics:
    name: Ada Lovelace
    summary: Built analytical systems.
  education: []
  projects:
    - name: Compiler
      startDate: '2023'
      summary: ${originalText}
`
const runResult: TailorResumeResult = {
  status: 'completed',
  jobSpec: {
    targetTitle: 'Backend Engineer',
    seniority: 'mid',
    summary: 'Build reliable backend services.',
    requirements: [
      {
        id: 'typescript',
        text: 'TypeScript experience',
        keywords: ['TypeScript'],
        importance: 'must-have',
        category: 'technical',
      },
    ],
    keywords: ['TypeScript'],
  },
  matchReport: {
    score: 1,
    matchedRequirements: [],
    missingRequirements: [],
    selectedEvidenceIds: evidence.map((item) => item.id),
  },
  sourceEvidence: evidence,
  diff: {
    changes: [],
    counts: { added: 0, removed: 0, changed: 0, reordered: 0 },
  },
  quality: {
    requirementCoverage: 1,
    mustHaveCoverage: 1,
    keywordCoverage: 1,
    matchedKeywords: ['TypeScript'],
    missingKeywords: [],
    missingMustHave: [],
    warnings: [],
  },
  resume: {
    content: {
      basics: { name: 'Ada Lovelace', summary: 'Built analytical systems.' },
      education: [],
      projects: [
        { name: 'Compiler', startDate: '2023', summary: originalText },
      ],
    },
  } as Resume,
  rendered: { artifacts: [], failures: [] },
  variants: [],
  questions: [],
  warnings: [],
  trace: [],
}

const validSuggestion = {
  targetPath,
  originalText,
  suggestedText: 'Built a TypeScript parser that processes 12,000 records.',
  explanation: 'Added detail supported by the selected source evidence.',
  evidenceIds: [evidence[0]?.id ?? ''],
  warnings: [],
}

function fakeClient(
  responses: unknown[],
  received: JsonCompletionRequest[] = []
): LlmClient {
  return {
    async completeJson<T>(
      request: JsonCompletionRequest
    ): Promise<LlmCompletion<T>> {
      received.push(request)
      return {
        data: responses.shift() as T,
        metadata: {
          provider: 'fake',
          model: 'fake-model',
          durationMs: 1,
          attempt: 1,
        },
      }
    },
  }
}

describe('ResumeTailoringAgent.suggestRewrite', () => {
  it('returns an evidence-linked suggestion without changing the Run result', async () => {
    const before = structuredClone(runResult)
    const requests: JsonCompletionRequest[] = []
    const agent = new ResumeTailoringAgent(
      fakeClient([validSuggestion], requests)
    )

    const suggestion = await agent.suggestRewrite(
      {
        documentYaml,
        targetPath,
        originalText,
        instruction: 'Emphasize the scale and keep it concise.',
      },
      runResult
    )

    expect(suggestion.suggestedText).toBe(validSuggestion.suggestedText)
    expect(suggestion.evidenceIds).toEqual([evidence[0]?.id])
    expect(suggestion.warnings.join(' ')).toContain('do not certify')
    expect(requests).toHaveLength(1)
    expect(requests[0]?.schemaName).toBe('ParagraphRewriteSuggestion')
    expect(requests[0]?.user).toContain('Emphasize the scale')
    expect(requests[0]?.user).toContain(
      'TypeScript parser processing 12,000 records'
    )
    expect(requests[0]?.user).not.toContain('"documentYaml"')
    expect(runResult).toEqual(before)
  })

  it('repairs one malformed structured response before returning a suggestion', async () => {
    const requests: JsonCompletionRequest[] = []
    const malformed = { ...validSuggestion }
    delete (malformed as Partial<typeof malformed>).explanation
    const agent = new ResumeTailoringAgent(
      fakeClient([malformed, validSuggestion], requests)
    )

    await expect(
      agent.suggestRewrite(
        {
          documentYaml,
          targetPath,
          originalText,
          instruction: 'Make it concise.',
        },
        runResult
      )
    ).resolves.toEqual(
      expect.objectContaining({ suggestedText: validSuggestion.suggestedText })
    )
    expect(requests).toHaveLength(2)
    expect(requests[1]?.user).toContain('PREVIOUS RESPONSE')
  })

  it('repairs a response that targets a different paragraph', async () => {
    const requests: JsonCompletionRequest[] = []
    const wrongTarget = {
      ...validSuggestion,
      targetPath: '/content/basics/summary',
    }
    const agent = new ResumeTailoringAgent(
      fakeClient([wrongTarget, validSuggestion], requests)
    )

    await expect(
      agent.suggestRewrite(
        {
          documentYaml,
          targetPath,
          originalText,
          instruction: 'Make it concise.',
        },
        runResult
      )
    ).resolves.toEqual(
      expect.objectContaining({ suggestedText: validSuggestion.suggestedText })
    )
    expect(requests).toHaveLength(2)
  })

  it('counts the repair call against the supplied model-call budget', async () => {
    const requests: JsonCompletionRequest[] = []
    const malformed = { ...validSuggestion }
    delete (malformed as Partial<typeof malformed>).explanation
    const agent = new ResumeTailoringAgent(
      fakeClient([malformed, validSuggestion], requests)
    )

    await expect(
      agent.suggestRewrite(
        {
          documentYaml,
          targetPath,
          originalText,
          instruction: 'Make it concise.',
        },
        runResult,
        { budget: { maxModelCalls: 1 } }
      )
    ).rejects.toThrowError(
      expect.objectContaining({
        name: 'RunBudgetError',
        code: 'model_call_limit_exceeded',
      } satisfies Partial<RunBudgetError>)
    )
    expect(requests).toHaveLength(1)
  })

  it('rejects unsupported numbers and technologies before returning them', async () => {
    const invented = {
      ...validSuggestion,
      suggestedText: 'Reduced latency by 40% using Redis.',
    }
    const agent = new ResumeTailoringAgent(fakeClient([invented]))

    await expect(
      agent.suggestRewrite(
        {
          documentYaml,
          targetPath,
          originalText,
          instruction: 'Make it stronger.',
        },
        runResult
      )
    ).rejects.toMatchObject({ code: 'unsupported_rewrite_fact' })
  })

  it('rejects a stale paragraph before calling the model', async () => {
    const requests: JsonCompletionRequest[] = []
    const agent = new ResumeTailoringAgent(
      fakeClient([validSuggestion], requests)
    )

    await expect(
      agent.suggestRewrite(
        {
          documentYaml,
          targetPath,
          originalText: 'An older revision.',
          instruction: 'Improve it.',
        },
        runResult
      )
    ).rejects.toThrowError(
      expect.objectContaining({
        code: 'stale_rewrite_target',
        name: 'ParagraphRewriteError',
      } satisfies Partial<ParagraphRewriteError>)
    )
    expect(requests).toHaveLength(0)
  })
})
