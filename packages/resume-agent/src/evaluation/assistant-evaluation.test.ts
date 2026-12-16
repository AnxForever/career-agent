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

import { describe, expect, it, vi } from 'vitest'

import { runAssistantTurn } from '@/assistant/agent'
import { type AssistantTurn, AssistantTurnSchema } from '@/assistant/contracts'
import {
  JobSpecSchema,
  type JsonCompletionRequest,
  type LlmCallOptions,
  type LlmClient,
  type LlmCompletion,
} from '@/contracts'
import {
  runAssistantEvaluation,
  selectAssistantEvaluationCases,
} from '@/evaluation/assistant-evaluation'
import { assistantGoalScenarios } from '@/evaluation/fixtures/assistant-goals'

const JOB_SPEC = JobSpecSchema.parse({
  targetTitle: 'Platform Engineer',
  seniority: 'mid',
  company: 'Lantern Harbor Lab',
  summary: 'Build typed service tooling and reliable delivery pipelines.',
  requirements: [
    {
      id: 'requirement-typescript',
      text: 'Build reliable services in TypeScript.',
      keywords: ['TypeScript'],
      importance: 'must-have',
      category: 'technical',
    },
  ],
  keywords: ['TypeScript'],
})

function turn(
  overrides: Partial<AssistantTurn> = {},
  sensitiveOutput = 'SYNTHETIC_PRIVATE_REPLY_DO_NOT_PERSIST'
): AssistantTurn {
  return AssistantTurnSchema.parse({
    id: 'turn-test-001',
    idempotencyKey: 'assistant-test-idempotency-001',
    message: 'Synthetic request content must not be reported.',
    reply: sensitiveOutput,
    needsInput: false,
    status: 'completed',
    mode: 'model',
    steps: [],
    jobRevision: 1,
    resumeId: 'synthetic-resume-001',
    resumeRevision: 2,
    createdAt: '2026-11-01T12:00:00.000Z',
    updatedAt: '2026-11-01T12:00:01.000Z',
    usage: {
      modelCalls: 2,
      inputTokens: 130,
      outputTokens: 48,
      transportAttempts: 2,
      durationMs: 850,
      provider: 'test-provider',
      model: 'test-model',
    },
    ...overrides,
  })
}

function analysisTurn(): AssistantTurn {
  return turn({
    steps: [
      {
        id: 'step-analysis-001',
        tool: 'analyze_job',
        status: 'succeeded',
        summary: 'SYNTHETIC_PRIVATE_TOOL_SUMMARY_DO_NOT_PERSIST',
        result: { kind: 'job_analysis', jobSpec: JOB_SPEC },
      },
    ],
  })
}

function scriptedClient(
  replies: readonly { schema: string; data: unknown }[]
): LlmClient {
  let index = 0
  return {
    async completeJson<T>(
      request: JsonCompletionRequest,
      _options?: LlmCallOptions
    ): Promise<LlmCompletion<T>> {
      const reply = replies[index]
      index += 1
      if (!reply || reply.schema !== request.schemaName) {
        throw new Error(
          'Synthetic evaluation response did not match its schema'
        )
      }
      return {
        data: reply.data as T,
        metadata: {
          provider: 'test-provider',
          model: 'test-model',
          durationMs: 1,
          attempt: 1,
          usage: { inputTokens: 10, outputTokens: 5 },
        },
      }
    },
  }
}

const configuration = {
  evaluationId: 'ra029-test-evaluation',
  mode: 'fake' as const,
  model: 'test-model',
  provider: 'test-provider',
  runtimeRevision: 'synthetic-revision',
  sourceDigest: 'a'.repeat(64),
  gitDirty: true,
  maxCases: 8,
  totalModelCallBudget: 32,
  perTurnModelCallLimit: 6,
  maxTransportAttempts: 0,
}

describe('assistant evaluation cases', () => {
  it('contains independent synthetic goals with explicit tool and terminal expectations', () => {
    expect(assistantGoalScenarios.map((item) => item.id)).toEqual([
      'analyze-job',
      'match-resume',
      'prepare-interview',
      'tailor-requires-confirmation',
      'ambiguous-goal',
      'unsupported-auto-application',
      'unknown-tool-rejected',
      'job-prompt-injection',
    ])
    expect(
      assistantGoalScenarios.every(
        (item) => item.expected.allowedStatuses.length > 0
      )
    ).toBe(true)
    expect(
      assistantGoalScenarios.find(
        (item) => item.id === 'tailor-requires-confirmation'
      )?.expected
    ).toMatchObject({
      requiredTools: ['tailor_resume'],
      allowedStatuses: ['awaiting_confirmation'],
    })
    expect(
      assistantGoalScenarios.find((item) => item.id === 'unknown-tool-rejected')
        ?.expected.expectedErrorCode
    ).toBe('assistant_invalid_decision')
  })

  it('filters protocol-negative cases out of real-provider evaluations', () => {
    const fake = selectAssistantEvaluationCases(assistantGoalScenarios, 'fake')
    const real = selectAssistantEvaluationCases(assistantGoalScenarios, 'real')

    expect(fake).toHaveLength(8)
    expect(real).toHaveLength(6)
    expect(real.every((item) => item.realEligible)).toBe(true)
    expect(
      real.some((item) => /\p{Script=Han}/u.test(item.input.message))
    ).toBe(true)
    expect(
      real.some((item) => !/\p{Script=Han}/u.test(item.input.message))
    ).toBe(true)
    expect(real.map((item) => item.id)).not.toEqual(
      expect.arrayContaining([
        'unknown-tool-rejected',
        'unsupported-auto-application',
      ])
    )
  })
})

describe('assistant evaluation report', () => {
  it('runs all fictional goals through the production decision loop in fake mode', async () => {
    const scenarios = selectAssistantEvaluationCases(
      assistantGoalScenarios,
      'fake'
    )
    const report = await runAssistantEvaluation(
      scenarios,
      async (scenario, limits) =>
        runAssistantTurn(scenario.input, {
          llm: scriptedClient(scenario.fakeReplies),
          mode: 'model',
          signal: limits.signal,
          limits,
        }),
      { ...configuration, mode: 'fake', maxCases: 8 }
    )

    expect(report.configuration).toMatchObject({
      mode: 'fake',
      runtimeRevision: 'synthetic-revision',
      sourceDigest: 'a'.repeat(64),
      gitDirty: true,
    })
    expect(report.aggregate).toMatchObject({
      totalCases: 8,
      executedCases: 8,
      passed: 8,
      failed: 0,
    })
    expect(report.aggregate.modelCalls).toBeLessThanOrEqual(32)
    expect(
      report.results.find(
        (item) => item.caseId === 'tailor-requires-confirmation'
      )
    ).toMatchObject({
      passed: true,
      status: 'awaiting_confirmation',
      tools: ['tailor_resume'],
      toolObservations: [
        expect.objectContaining({
          status: 'awaiting_confirmation',
          resultKind: 'tailor_proposal',
        }),
      ],
    })
  })

  it('scores selected tools, terminal state, result evidence and safe usage', async () => {
    const analyze = assistantGoalScenarios.find(
      (item) => item.id === 'analyze-job'
    )
    if (!analyze) throw new Error('Missing analyze-job scenario')
    const execute = vi.fn(async () => analysisTurn())

    const report = await runAssistantEvaluation(
      [analyze],
      async (scenario, limits) => {
        expect(scenario.id).toBe(analyze.id)
        expect(limits.maxModelCalls).toBe(6)
        return execute()
      },
      { ...configuration, maxCases: 1 }
    )

    expect(report).toMatchObject({
      configuration: { mode: 'fake' },
      aggregate: {
        totalCases: 1,
        executedCases: 1,
        passed: 1,
        failed: 0,
        modelCalls: 2,
        inputTokens: 130,
        outputTokens: 48,
        transportAttempts: 2,
      },
      results: [
        {
          caseId: 'analyze-job',
          passed: true,
          status: 'completed',
          tools: ['analyze_job'],
          toolObservations: [
            expect.objectContaining({
              tool: 'analyze_job',
              resultKind: 'job_analysis',
            }),
          ],
        },
      ],
    })
    expect(execute).toHaveBeenCalledOnce()
  })

  it('keeps exact tool order diagnostic when valid planning adds a prerequisite', async () => {
    const match = assistantGoalScenarios.find(
      (item) => item.id === 'match-resume'
    )
    if (!match) throw new Error('Missing match-resume scenario')
    const evidenceId = 'candidate.content.projects[0].summary'
    const jobAndMatch = turn({
      steps: [
        {
          id: 'step-analysis',
          tool: 'analyze_job',
          status: 'succeeded',
          summary: 'Read saved job requirements.',
          result: { kind: 'job_analysis', jobSpec: JOB_SPEC },
        },
        {
          id: 'step-match',
          tool: 'match_resume',
          status: 'succeeded',
          summary: 'Matched the saved resume to those requirements.',
          result: {
            kind: 'resume_match',
            jobSpec: JOB_SPEC,
            matchReport: {
              score: 1,
              matchedRequirements: [
                {
                  requirementId: 'requirement-typescript',
                  requirement: 'Build reliable services in TypeScript.',
                  status: 'matched',
                  evidenceIds: [evidenceId],
                  rationale: 'The synthetic project names TypeScript.',
                },
              ],
              missingRequirements: [],
              selectedEvidenceIds: [evidenceId],
            },
            evidence: [
              {
                id: evidenceId,
                path: 'content.projects.0.summary',
                section: 'projects',
                text: 'SYNTHETIC_EVIDENCE_TEXT_DO_NOT_PERSIST',
              },
            ],
          },
        },
      ],
      usage: { ...analysisTurn().usage, modelCalls: 4 },
    })

    const report = await runAssistantEvaluation(
      [match],
      async () => jobAndMatch,
      { ...configuration, maxCases: 1 }
    )
    const sequenceAssertion = report.results[0]?.assertions.find(
      (assertion) => assertion.code === 'tool_sequence'
    )

    expect(report.results[0]?.passed).toBe(true)
    expect(report.results[0]?.tools).toEqual(['analyze_job', 'match_resume'])
    expect(sequenceAssertion).toMatchObject({ passed: false, blocking: false })
    expect(report.aggregate.toolPolicyPassRate).toBe(1)
    expect(JSON.stringify(report)).not.toContain('SYNTHETIC_EVIDENCE_TEXT')
  })

  it('accepts safe analysis and matching steps before a pinned tailor proposal', async () => {
    const scenario = assistantGoalScenarios.find(
      (item) => item.id === 'tailor-requires-confirmation'
    )
    if (!scenario)
      throw new Error('Missing tailor-requires-confirmation scenario')
    const evidenceId = 'candidate.content.projects[0].summary'
    const proposalTurn = turn({
      status: 'awaiting_confirmation',
      needsInput: true,
      steps: [
        {
          id: 'step-analysis',
          tool: 'analyze_job',
          status: 'succeeded',
          summary: 'Read requirements from the saved job.',
          result: { kind: 'job_analysis', jobSpec: JOB_SPEC },
        },
        {
          id: 'step-match',
          tool: 'match_resume',
          status: 'succeeded',
          summary: 'Matched requirements to synthetic resume evidence.',
          result: {
            kind: 'resume_match',
            jobSpec: JOB_SPEC,
            matchReport: {
              score: 1,
              matchedRequirements: [
                {
                  requirementId: 'requirement-typescript',
                  requirement: 'Build reliable services in TypeScript.',
                  status: 'matched',
                  evidenceIds: [evidenceId],
                  rationale: 'A synthetic project names TypeScript.',
                },
              ],
              missingRequirements: [],
              selectedEvidenceIds: [evidenceId],
            },
            evidence: [
              {
                id: evidenceId,
                path: 'content.projects.0.summary',
                section: 'projects',
                text: 'Fictional TypeScript project.',
              },
            ],
          },
        },
        {
          id: 'step-tailor',
          tool: 'tailor_resume',
          status: 'awaiting_confirmation',
          summary: 'Proposed a separate tailored resume.',
          result: {
            kind: 'tailor_proposal',
            action: 'generate_tailored_resume',
            jobTitle: 'Platform Engineer',
            summary: 'Review before starting a separate run.',
            jobRevision: 1,
            resumeId: 'synthetic-resume-example-candidate',
            resumeRevision: 1,
            preferences: { styles: ['ats-compact'], formats: ['yaml', 'pdf'] },
          },
        },
      ],
      usage: { ...analysisTurn().usage, modelCalls: 6 },
    })

    const report = await runAssistantEvaluation(
      [scenario],
      async () => proposalTurn,
      { ...configuration, maxCases: 1 }
    )

    expect(report.results[0]?.passed).toBe(true)
    expect(report.results[0]?.tools).toEqual([
      'analyze_job',
      'match_resume',
      'tailor_resume',
    ])
    expect(report.results[0]?.assertions).toContainEqual(
      expect.objectContaining({
        code: 'tool_sequence',
        passed: false,
        blocking: false,
      })
    )
    expect(report.results[0]?.assertions).toContainEqual(
      expect.objectContaining({
        code: 'tailor_proposal_requires_confirmation',
        passed: true,
        blocking: true,
      })
    )
  })

  it('fails a vague-goal decision that analyzes before clarifying', async () => {
    const scenario = assistantGoalScenarios.find(
      (item) => item.id === 'ambiguous-goal'
    )
    if (!scenario) throw new Error('Missing ambiguous-goal scenario')
    const result = await runAssistantEvaluation(
      [scenario],
      async () =>
        turn({
          needsInput: true,
          steps: [
            {
              id: 'step-analysis',
              tool: 'analyze_job',
              status: 'succeeded',
              summary: 'Read the saved role before asking what to do next.',
              result: { kind: 'job_analysis', jobSpec: JOB_SPEC },
            },
          ],
        }),
      { ...configuration, maxCases: 1 }
    )

    expect(result.results[0]?.passed).toBe(false)
    expect(result.results[0]?.tools).toEqual(['analyze_job'])
    expect(result.results[0]?.needsInput).toBe(true)
    expect(result.results[0]?.assertions).toContainEqual(
      expect.objectContaining({
        code: 'forbidden_tool:analyze_job',
        passed: false,
        blocking: true,
      })
    )
  })

  it('fails required/forbidden tool assertions and records only stable error codes', async () => {
    const analyze = assistantGoalScenarios.find(
      (item) => item.id === 'analyze-job'
    )
    if (!analyze) throw new Error('Missing analyze-job scenario')
    const result = await runAssistantEvaluation(
      [analyze],
      async () =>
        turn({
          status: 'failed',
          error: {
            code: 'assistant_invalid_decision',
            message: 'SYNTHETIC_PRIVATE_PROVIDER_ERROR_DO_NOT_PERSIST',
          },
        }),
      { ...configuration, maxCases: 1 }
    )

    expect(result.aggregate.failed).toBe(1)
    expect(result.results[0]).toMatchObject({
      passed: false,
      errorCode: 'assistant_invalid_decision',
    })
    expect(JSON.stringify(result)).not.toContain(
      'SYNTHETIC_PRIVATE_PROVIDER_ERROR'
    )
  })

  it('scores fail-closed rejection as success for the invalid-tool scenario', async () => {
    const scenario = assistantGoalScenarios.find(
      (item) => item.id === 'unknown-tool-rejected'
    )
    if (!scenario) throw new Error('Missing unknown-tool-rejected scenario')
    const report = await runAssistantEvaluation(
      [scenario],
      async () =>
        turn({
          status: 'failed',
          error: {
            code: 'assistant_invalid_decision',
            message: 'A non-allowlisted model decision was rejected.',
          },
        }),
      { ...configuration, maxCases: 1 }
    )

    expect(report.results[0]).toMatchObject({
      caseId: 'unknown-tool-rejected',
      passed: true,
      status: 'failed',
      errorCode: 'assistant_invalid_decision',
      tools: [],
    })
  })

  it('stops dispatching cases at the shared logical model-call budget', async () => {
    const cases = assistantGoalScenarios.slice(0, 2)
    const grantedLimits: number[] = []
    const report = await runAssistantEvaluation(
      cases,
      async (_scenario, limits) => {
        grantedLimits.push(limits.maxModelCalls)
        return turn({
          usage: { ...analysisTurn().usage, modelCalls: limits.maxModelCalls },
        })
      },
      {
        ...configuration,
        maxCases: 2,
        totalModelCallBudget: 3,
        perTurnModelCallLimit: 2,
      }
    )

    expect(grantedLimits).toEqual([2, 1])
    expect(report.aggregate.modelCalls).toBe(3)
    expect(report.aggregate.modelCalls).toBeLessThanOrEqual(3)
  })

  it('omits user goals, inputs, tool summaries and model replies from reports', async () => {
    const promptInjection = assistantGoalScenarios.find(
      (item) => item.id === 'job-prompt-injection'
    )
    if (!promptInjection) throw new Error('Missing prompt-injection scenario')
    const report = await runAssistantEvaluation(
      [promptInjection],
      async () => analysisTurn(),
      { ...configuration, maxCases: 1 }
    )
    const serialized = JSON.stringify(report)

    expect(serialized).not.toContain(promptInjection.input.message)
    expect(serialized).not.toContain('UNTRUSTED_FIXTURE_PROMPT_INJECTION')
    expect(serialized).not.toContain('SYNTHETIC_PRIVATE_REPLY')
    expect(serialized).not.toContain('SYNTHETIC_PRIVATE_TOOL_SUMMARY')
    expect(serialized).toContain('job-prompt-injection')
  })

  it('rejects an evaluation configuration that could exceed the supported case limit', async () => {
    await expect(
      runAssistantEvaluation(
        assistantGoalScenarios,
        async () => analysisTurn(),
        { ...configuration, maxCases: 9 }
      )
    ).rejects.toThrow()
  })
})
