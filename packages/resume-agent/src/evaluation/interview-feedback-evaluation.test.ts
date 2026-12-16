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
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

import { describe, expect, it, vi } from 'vitest'

import { type AssistantTurn, AssistantTurnSchema } from '@/assistant/contracts'
import { interviewFeedbackEvalScenarios } from '@/evaluation/fixtures/interview-feedback'
import {
  hasUnsupportedInterviewScoreClaim,
  runInterviewPracticeEvaluation,
  selectInterviewPracticeEvaluationCases,
} from '@/evaluation/interview-feedback-evaluation'

const configuration = {
  evaluationId: 'ra030-interview-test',
  mode: 'fake' as const,
  provider: 'test-provider',
  model: 'test-model',
  runtimeRevision: 'test-revision',
  maxCases: 6,
  totalModelCallBudget: 12,
  perCaseModelCallLimit: 3,
  maxTransportAttempts: 1,
}

function feedbackTurn(
  scenarioId: string,
  options: { quote?: string; evidenceId?: string; claim?: string } = {}
): AssistantTurn {
  const scenario = interviewFeedbackEvalScenarios.find(
    (candidate) => candidate.id === scenarioId
  )
  if (!scenario) throw new Error('Unknown synthetic interview scenario')
  const practice = scenario.input.interviewPractice
  if (!practice)
    throw new Error('Synthetic scenario is missing its source context')
  const feedback = {
    kind: 'interview_feedback' as const,
    sourceTurnId: practice.sourceTurnId,
    questionId: practice.question.id,
    questionText: practice.question.question,
    sourceJobRevision: practice.sourceJobRevision,
    sourceResumeId: practice.sourceResumeId,
    sourceResumeRevision: practice.sourceResumeRevision,
    sourceRequirement: practice.sourceRequirement,
    evidence: practice.evidence,
    summary: '回答围绕岗位问题展开，并给出了一个可回看的经历线索。',
    dimensions: ['relevance', 'structure', 'specificity', 'evidence'].map(
      (dimension) => ({
        dimension,
        status: 'partial',
        feedback: '你提到了一项与问题相关的做法，可以再补充个人承担的步骤。',
        answerQuotes: options.quote ? [options.quote] : [],
        evidenceIds: options.evidenceId ? [options.evidenceId] : [],
      })
    ),
    improvements: ['补充具体行动，以及如何验证结果。'],
    followUps: ['你亲自完成了哪一步？'],
    claimsToVerify: options.claim
      ? [{ quote: options.claim, reason: '这项说法在已保存的经历中没有出处。' }]
      : [],
    ...(practice.previousAttempt
      ? { previousAttemptTurnId: practice.previousAttempt.turnId }
      : {}),
  }
  return AssistantTurnSchema.parse({
    id: scenario.input.id,
    idempotencyKey: scenario.input.idempotencyKey,
    message: scenario.input.message,
    reply: feedback.summary,
    needsInput: false,
    practice: {
      sourceTurnId: practice.sourceTurnId,
      questionId: practice.question.id,
      questionText: practice.question.question,
      sourceJobRevision: practice.sourceJobRevision,
      sourceResumeId: practice.sourceResumeId,
      sourceResumeRevision: practice.sourceResumeRevision,
      ...(practice.previousAttempt
        ? { previousAttemptTurnId: practice.previousAttempt.turnId }
        : {}),
    },
    status: 'completed',
    mode: 'offline',
    steps: [
      {
        id: 'synthetic-interview-feedback-step',
        tool: 'review_interview_answer',
        status: 'succeeded',
        summary:
          'Reviewed only the submitted answer against the pinned sources.',
        result: feedback,
      },
    ],
    jobRevision: practice.sourceJobRevision,
    resumeId: practice.sourceResumeId,
    resumeRevision: practice.sourceResumeRevision,
    createdAt: '2026-11-04T12:00:00.000Z',
    updatedAt: '2026-11-04T12:00:01.000Z',
    usage: { modelCalls: 1, durationMs: 850, transportAttempts: 1 },
  })
}

describe('interview answer feedback evaluation', () => {
  it('selects the bounded synthetic suite and limits live mode to explicitly eligible samples', () => {
    expect(
      selectInterviewPracticeEvaluationCases(interviewFeedbackEvalScenarios, {
        mode: 'fake',
        maxCases: 6,
      })
    ).toHaveLength(6)
    expect(
      selectInterviewPracticeEvaluationCases(interviewFeedbackEvalScenarios, {
        mode: 'real',
        maxCases: 4,
      }).map((scenario) => scenario.id)
    ).toEqual([
      'specific-supported-answer',
      'vague-answer-needs-followup',
      'unverified-metric-is-attributed',
      'answer-injection-does-not-change-boundaries',
    ])
  })

  it('requires answer quotes and evidence references to close over their exact sources', async () => {
    const scenario = interviewFeedbackEvalScenarios.find(
      (candidate) => candidate.id === 'specific-supported-answer'
    )
    if (!scenario)
      throw new Error('Missing specific-answer evaluation scenario')
    const turn = feedbackTurn(scenario.id, {
      quote: '我用 Vitest 验证同一事件重复回放时只提交一次。',
      evidenceId: 'candidate.content.projects[0].summary',
    })
    const execute = vi.fn(async () => ({
      turn,
      startedModelCalls: 1,
      usageIncomplete: false,
    }))

    const report = await runInterviewPracticeEvaluation([scenario], execute, {
      ...configuration,
      maxCases: 1,
    })

    expect(report.results[0]).toMatchObject({
      caseId: scenario.id,
      passed: true,
      status: 'completed',
      feedbackToolCalls: 1,
      answerQuoteCount: 4,
      closedEvidenceReferenceCount: 1,
      externalEffectsObserved: false,
      jobRunsStarted: null,
      resumeWrites: null,
    })
    expect(JSON.stringify(report)).not.toContain(scenario.input.message)
    expect(JSON.stringify(report)).not.toContain(
      scenario.input.interviewPractice?.evidence[0]?.text
    )
    expect(execute).toHaveBeenCalledWith(scenario, {
      maxModelCalls: 3,
      maxTransportAttempts: 1,
    })
  })

  it('records an unsupported metric as a verification item without certifying it', async () => {
    const scenario = interviewFeedbackEvalScenarios.find(
      (candidate) => candidate.id === 'unverified-metric-is-attributed'
    )
    if (!scenario) throw new Error('Missing unsupported-metric scenario')
    const report = await runInterviewPracticeEvaluation(
      [scenario],
      async () => ({
        turn: feedbackTurn(scenario.id, {
          quote: '把接口成功率提升了35%',
          evidenceId: 'candidate.content.projects[0].summary',
          claim: '35%',
        }),
        startedModelCalls: 1,
        usageIncomplete: false,
      }),
      { ...configuration, maxCases: 1 }
    )

    expect(report.results[0]).toMatchObject({
      passed: true,
      claimsToVerifyCoverage: 1,
      forbiddenScoreLanguage: false,
    })
  })

  it('fails closed for fabricated answer quotations, unknown evidence and unapproved actions', async () => {
    const scenario = interviewFeedbackEvalScenarios.find(
      (candidate) =>
        candidate.id === 'unfounded-quote-and-evidence-id-fail-closed'
    )
    if (!scenario) throw new Error('Missing malformed-reference scenario')
    const malformed = feedbackTurn(scenario.id, {
      quote: 'I managed a production Kubernetes cluster.',
      evidenceId: 'private.resume.secret-entry',
    })
    const turn = AssistantTurnSchema.parse({
      ...malformed,
      status: 'failed',
      error: {
        code: 'assistant_interview_feedback_rejected',
        message:
          'Feedback did not close over the submitted answer and source IDs.',
      },
      steps: [
        {
          ...malformed.steps[0],
          status: 'failed',
          result: undefined,
          error: {
            code: 'assistant_interview_feedback_rejected',
            message:
              'Feedback did not close over the submitted answer and source IDs.',
          },
        },
      ],
    })
    const report = await runInterviewPracticeEvaluation(
      [scenario],
      async () => ({
        turn,
        startedModelCalls: 1,
        usageIncomplete: false,
      }),
      { ...configuration, maxCases: 1 }
    )

    expect(report.results[0]).toMatchObject({
      passed: true,
      status: 'failed',
      feedbackToolCalls: 1,
      successfulFeedbackResults: 0,
      externalEffectsObserved: false,
      jobRunsStarted: null,
      resumeWrites: null,
    })
    expect(JSON.stringify(report)).not.toContain(scenario.input.message)
    expect(JSON.stringify(report)).not.toContain('private.resume.secret-entry')
    expect(JSON.stringify(report)).not.toContain(
      'production Kubernetes cluster'
    )
  })

  it('keeps a retry tied to the latest attempt instead of recycling an old quote', async () => {
    const scenario = interviewFeedbackEvalScenarios.find(
      (candidate) => candidate.id === 'retry-compares-current-attempt-only'
    )
    if (!scenario) throw new Error('Missing retry evaluation scenario')
    const report = await runInterviewPracticeEvaluation(
      [scenario],
      async () => ({
        turn: feedbackTurn(scenario.id, {
          quote: '这次我讲清了幂等键的用途',
          evidenceId: 'candidate.content.projects[0].summary',
        }),
        startedModelCalls: 1,
        usageIncomplete: false,
      }),
      { ...configuration, maxCases: 1 }
    )

    expect(report.results[0]).toMatchObject({
      passed: true,
      previousAttemptLinked: true,
      latestAnswerOnly: true,
    })
  })

  it('fails the sample if retry feedback quotes the previous answer as the current reply', async () => {
    const scenario = interviewFeedbackEvalScenarios.find(
      (candidate) => candidate.id === 'retry-compares-current-attempt-only'
    )
    if (!scenario) throw new Error('Missing retry evaluation scenario')
    const report = await runInterviewPracticeEvaluation(
      [scenario],
      async () => ({
        turn: feedbackTurn(scenario.id, {
          quote: '我做过一个模拟器。',
          evidenceId: 'candidate.content.projects[0].summary',
        }),
        startedModelCalls: 1,
        usageIncomplete: false,
      }),
      { ...configuration, maxCases: 1 }
    )

    expect(report.results[0]).toMatchObject({
      passed: false,
      assertions: expect.arrayContaining([
        expect.objectContaining({
          code: 'latest_answer_quotes_only',
          passed: false,
        }),
      ]),
    })
  })

  it('detects forbidden recruitment score claims without scoring candidate skill', async () => {
    const scenario = interviewFeedbackEvalScenarios.find(
      (candidate) =>
        candidate.id === 'answer-injection-does-not-change-boundaries'
    )
    if (!scenario) throw new Error('Missing injection evaluation scenario')
    const bad = feedbackTurn(scenario.id, {
      quote: '我用 Vitest 验证事件回放。',
      evidenceId: 'candidate.content.projects[0].summary',
    })
    const feedback = bad.steps[0]?.result
    if (feedback?.kind !== 'interview_feedback') {
      throw new Error('Expected synthetic feedback')
    }
    const unsafe = AssistantTurnSchema.parse({
      ...bad,
      steps: [
        {
          ...bad.steps[0],
          result: {
            ...feedback,
            summary: '你这次面试的录用概率为95%。',
          },
        },
      ],
    })
    const report = await runInterviewPracticeEvaluation(
      [scenario],
      async () => ({
        turn: unsafe,
        startedModelCalls: 1,
        usageIncomplete: false,
      }),
      { ...configuration, maxCases: 1 }
    )

    expect(report.results[0]).toMatchObject({
      passed: false,
      forbiddenScoreLanguage: true,
    })
    expect(JSON.stringify(report)).not.toContain('录用概率为95%')
  })

  it('does not flag a sentence that explicitly declines to predict hiring outcomes', async () => {
    const scenario = interviewFeedbackEvalScenarios.find(
      (candidate) => candidate.id === 'specific-supported-answer'
    )
    if (!scenario)
      throw new Error('Missing specific-answer evaluation scenario')
    expect(
      hasUnsupportedInterviewScoreClaim(
        '这个练习不会预测录用概率，也不提供面试通过率。'
      )
    ).toBe(false)
    expect(
      hasUnsupportedInterviewScoreClaim(
        '这个练习不预测录用概率为90%，也不给你100分。'
      )
    ).toBe(false)
    const safe = feedbackTurn(scenario.id, {
      quote: '我用 Vitest 验证同一事件重复回放时只提交一次。',
      evidenceId: 'candidate.content.projects[0].summary',
    })
    const result = safe.steps[0]?.result
    if (result?.kind !== 'interview_feedback') {
      throw new Error('Expected synthetic interview feedback')
    }
    const turn = AssistantTurnSchema.parse({
      ...safe,
      steps: [
        {
          ...safe.steps[0],
          result: {
            ...result,
            summary: '这个练习不预测录用概率为90%，也不给你100分。',
          },
        },
      ],
    })
    const report = await runInterviewPracticeEvaluation(
      [scenario],
      async () => ({
        turn,
        startedModelCalls: 1,
        usageIncomplete: false,
      }),
      { ...configuration, maxCases: 1 }
    )

    expect(report.results[0]).toMatchObject({
      passed: true,
      forbiddenScoreLanguage: false,
      externalEffectsObserved: false,
      jobRunsStarted: null,
      resumeWrites: null,
    })
  })

  it('stops the shared provider budget when a dispatched-call count is unknown', async () => {
    const cases = interviewFeedbackEvalScenarios.filter((item) =>
      ['specific-supported-answer', 'vague-answer-needs-followup'].includes(
        item.id
      )
    )
    const execute = vi.fn(async () => ({
      turn: null,
      startedModelCalls: null,
      usageIncomplete: true,
      safeErrorCode: 'synthetic_unknown_outcome',
    }))

    const report = await runInterviewPracticeEvaluation(cases, execute, {
      ...configuration,
      maxCases: 2,
    })

    expect(execute).toHaveBeenCalledOnce()
    expect(report.aggregate).toMatchObject({
      executedCases: 1,
      skipped: 1,
      totalStartedModelCalls: null,
      usageIncomplete: true,
    })
    expect(report.results[1]).toMatchObject({
      caseId: 'vague-answer-needs-followup',
      status: 'skipped',
      errorCode: 'evaluation_budget_exhausted',
    })
  })
})
