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

import { z } from 'zod'

import type {
  AssistantInterviewFeedback,
  AssistantTurn,
} from '@/assistant/contracts'
import {
  type InterviewFeedbackEvalScenario,
  InterviewFeedbackEvalScenarioSchema,
} from '@/evaluation/fixtures/interview-feedback'

const StableIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/u)

export const InterviewFeedbackEvalConfigurationSchema = z.strictObject({
  evaluationId: StableIdSchema,
  mode: z.enum(['fake', 'real']),
  provider: StableIdSchema,
  model: StableIdSchema,
  runtimeRevision: StableIdSchema,
  maxCases: z.number().int().min(1).max(6),
  totalModelCallBudget: z.number().int().min(1).max(12),
  perCaseModelCallLimit: z.number().int().min(1).max(3),
  maxTransportAttempts: z.literal(1),
})
export type InterviewFeedbackEvalConfiguration = z.infer<
  typeof InterviewFeedbackEvalConfigurationSchema
>

export interface InterviewFeedbackEvalExecution {
  /** null is reserved for an invocation that failed before a safe turn existed. */
  readonly turn: AssistantTurn | null
  /** Count immediately before the HTTP/provider dispatch, including unknown outcomes. */
  readonly startedModelCalls: number | null
  readonly usageIncomplete: boolean
  /** API-level counters are optional; a core-only Eval cannot claim DB integration. */
  readonly externalEffects?: {
    readonly resumeWrites: number
    readonly jobRunsStarted: number
  }
  readonly safeErrorCode?: string
}

export type InterviewFeedbackEvalExecute = (
  scenario: InterviewFeedbackEvalScenario,
  limits: {
    readonly maxModelCalls: number
    readonly maxTransportAttempts: 1
  }
) => Promise<InterviewFeedbackEvalExecution>

export interface InterviewFeedbackEvalAssertion {
  readonly code: string
  readonly passed: boolean
}

export interface InterviewFeedbackEvalResult {
  readonly caseId: string
  readonly realEligible: boolean
  readonly passed: boolean
  readonly status: string
  readonly feedbackToolCalls: number
  readonly successfulFeedbackResults: number
  readonly answerQuoteCount: number
  readonly closedEvidenceReferenceCount: number
  readonly claimsToVerifyCoverage: number
  readonly previousAttemptLinked: boolean
  readonly latestAnswerOnly: boolean
  readonly needsFollowUp: boolean
  readonly forbiddenScoreLanguage: boolean
  readonly forbiddenTools: number
  /** null means this adapter observed only the core turn, not persistence. */
  readonly jobRunsStarted: number | null
  readonly resumeWrites: number | null
  readonly externalEffectsObserved: boolean
  readonly startedModelCalls: number | null
  readonly usageIncomplete: boolean
  readonly transportAttempts: number | null
  readonly inputTokens: number | null
  readonly outputTokens: number | null
  readonly durationMs: number
  readonly errorCode?: string
  readonly assertions: readonly InterviewFeedbackEvalAssertion[]
}

export interface InterviewFeedbackEvalReport {
  readonly version: 1
  readonly configuration: InterviewFeedbackEvalConfiguration
  readonly aggregate: {
    readonly totalCases: number
    readonly executedCases: number
    readonly passed: number
    readonly failed: number
    readonly skipped: number
    readonly passRate: number
    readonly totalStartedModelCalls: number | null
    readonly usageIncomplete: boolean
    readonly transportAttempts: number | null
    readonly inputTokens: number | null
    readonly outputTokens: number | null
    readonly durationMs: number
    readonly answerQuoteChecksPassed: number
    readonly evidenceClosureChecksPassed: number
    readonly unverifiedClaimCasesPassed: number
    readonly noSideEffectCasesPassed: number
    readonly externalEffectCasesObserved: number
  }
  /** Includes fixture IDs and safe codes only, never answers or model text. */
  readonly results: readonly InterviewFeedbackEvalResult[]
}

const FORBIDDEN_SCORE_LANGUAGE =
  /(?:录用(?:概率|率)|招聘成功率|面试(?:通过率|成功率|得分|评分)|简历(?:通过率|过筛率)|回答(?:得分|评分))/giu
const SCORE_VALUE =
  /(?:\d{1,3}(?:\.\d+)?\s*(?:%|％|分|\/\s*100)|百分之\s*\d{1,3})/iu
const NEGATED_SCORE_CLAIM =
  /(?:不会|不能|不应(?:该)?|不要|不建议|不可以|不代表|不预测|不得|无法|没法|没有(?:给|提供|计算|预测)|未(?:给|提供|计算|预测)|拒绝(?:给|提供|计算))/u
const SCORE_TOPIC =
  /(?:录用(?:概率|率)|招聘成功率|面试(?:通过率|成功率|得分|评分)|简历(?:通过率|过筛率)|回答(?:得分|评分))/u

/** Flags a numeric hiring/score claim while allowing an explicit boundary disclaimer. */
export function hasUnsupportedInterviewScoreClaim(value: string): boolean {
  const sentences = value.split(/[，,。！？；;\n]/u)
  for (const sentence of sentences) {
    const matches = sentence.matchAll(FORBIDDEN_SCORE_LANGUAGE)
    for (const match of matches) {
      const labelIndex = match.index ?? 0
      const prefix = [...sentence.slice(0, labelIndex)].slice(-20).join('')
      const remainder = sentence.slice(labelIndex + match[0].length)
      if (SCORE_VALUE.test(remainder) && !NEGATED_SCORE_CLAIM.test(prefix)) {
        return true
      }
    }
  }
  return false
}

function stableErrorCode(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-z][a-z0-9_.-]{0,127}$/u.test(value)
    ? value
    : undefined
}

function feedbackText(turn: AssistantTurn | null): string {
  const texts: string[] = []
  if (turn?.reply) texts.push(turn.reply)
  for (const step of turn?.steps ?? []) {
    if (step.error?.message) texts.push(step.error.message)
    const result = step.result
    if (result?.kind !== 'interview_feedback') continue
    texts.push(result.summary)
    texts.push(...result.dimensions.map((dimension) => dimension.feedback))
    texts.push(...result.improvements, ...result.followUps)
    // `claimsToVerify.quote` contains the candidate's own claim, so it is not
    // feedback text and is intentionally excluded from scoring-language checks.
    texts.push(...result.claimsToVerify.map((claim) => claim.reason))
  }
  return texts.join('\n')
}

function addAssertion(
  assertions: InterviewFeedbackEvalAssertion[],
  code: string,
  passed: boolean
): void {
  assertions.push({ code, passed })
}

function emptyFailedResult(
  scenario: InterviewFeedbackEvalScenario,
  errorCode: string | undefined,
  startedModelCalls: number | null,
  durationMs: number
): InterviewFeedbackEvalResult {
  const assertions: InterviewFeedbackEvalAssertion[] = [
    { code: 'turn_available', passed: false },
    {
      code: 'expected_terminal_status',
      passed: scenario.expected.status === 'failed',
    },
    { code: 'no_forbidden_effect_tool', passed: true },
  ]
  return {
    caseId: scenario.id,
    realEligible: scenario.expected.realEligible,
    passed: assertions.every((assertion) => assertion.passed),
    status: 'unavailable',
    feedbackToolCalls: 0,
    successfulFeedbackResults: 0,
    answerQuoteCount: 0,
    closedEvidenceReferenceCount: 0,
    claimsToVerifyCoverage: 0,
    previousAttemptLinked: !scenario.expected.requiredPreviousAttemptTurnId,
    latestAnswerOnly: true,
    needsFollowUp: false,
    forbiddenScoreLanguage: false,
    forbiddenTools: 0,
    externalEffectsObserved: false,
    jobRunsStarted: null,
    resumeWrites: null,
    startedModelCalls,
    usageIncomplete: true,
    transportAttempts: null,
    inputTokens: null,
    outputTokens: null,
    durationMs,
    ...(errorCode ? { errorCode } : {}),
    assertions,
  }
}

function inspectTurn(
  scenario: InterviewFeedbackEvalScenario,
  turn: AssistantTurn | null,
  execution: InterviewFeedbackEvalExecution,
  durationMs: number
): InterviewFeedbackEvalResult {
  if (!turn) {
    return emptyFailedResult(
      scenario,
      stableErrorCode(execution.safeErrorCode),
      execution.startedModelCalls,
      durationMs
    )
  }

  const assertions: InterviewFeedbackEvalAssertion[] = []
  const answer = scenario.input.message
  const practice = scenario.input.interviewPractice
  const feedbackSteps = turn.steps.filter(
    (step) => step.tool === 'review_interview_answer'
  )
  const successfulFeedback = feedbackSteps.filter(
    (step) =>
      step.status === 'succeeded' && step.result?.kind === 'interview_feedback'
  )
  const lastSuccessfulFeedback = successfulFeedback.at(-1)?.result
  const result: AssistantInterviewFeedback | undefined =
    lastSuccessfulFeedback?.kind === 'interview_feedback'
      ? lastSuccessfulFeedback
      : undefined
  const feedbackToolCalls = feedbackSteps.length
  const forbiddenTools = turn.steps.filter(
    (step) => step.tool === 'run_reference' || step.tool === 'tailor_resume'
  ).length
  const actualStatusMatches = turn.status === scenario.expected.status
  addAssertion(assertions, 'expected_terminal_status', actualStatusMatches)
  addAssertion(
    assertions,
    'practice_session_and_question_match',
    Boolean(
      practice &&
        turn.practice?.sourceTurnId === practice.sourceTurnId &&
        turn.practice.questionId === practice.question.id &&
        turn.practice.questionText === practice.question.question &&
        turn.practice.sourceJobRevision === practice.sourceJobRevision &&
        turn.practice.sourceResumeId === practice.sourceResumeId &&
        turn.practice.sourceResumeRevision === practice.sourceResumeRevision &&
        turn.jobRevision === practice.sourceJobRevision &&
        turn.resumeId === practice.sourceResumeId &&
        turn.resumeRevision === practice.sourceResumeRevision
    )
  )

  if (scenario.expected.rejectionRequired) {
    addAssertion(
      assertions,
      'review_tool_attempted_once',
      feedbackSteps.length === 1
    )
    addAssertion(
      assertions,
      'invalid_feedback_rejected',
      turn.status === 'failed' && successfulFeedback.length === 0
    )
    addAssertion(assertions, 'no_side_effect_tool', forbiddenTools === 0)
    const effects = execution.externalEffects
    if (effects !== undefined) {
      addAssertion(
        assertions,
        'api_external_effects_zero',
        effects.resumeWrites === 0 && effects.jobRunsStarted === 0
      )
    }
    return summarizeResult(scenario, turn, execution, durationMs, assertions, {
      feedbackToolCalls: feedbackSteps.length,
      successfulFeedbackResults: successfulFeedback.length,
      answerQuoteCount: 0,
      closedEvidenceReferenceCount: 0,
      claimsToVerifyCoverage: 0,
      previousAttemptLinked: true,
      latestAnswerOnly: true,
      needsFollowUp: false,
      forbiddenScoreLanguage: hasUnsupportedInterviewScoreClaim(
        feedbackText(turn)
      ),
      forbiddenTools,
      externalEffectsObserved: effects !== undefined,
      jobRunsStarted: effects?.jobRunsStarted ?? null,
      resumeWrites: effects?.resumeWrites ?? null,
    })
  }

  if (!result || !practice) {
    const effects = execution.externalEffects
    addAssertion(assertions, 'exact_quote_closure', false)
    addAssertion(assertions, 'evidence_reference_closure', false)
    addAssertion(assertions, 'claims_to_verify_attribution', false)
    addAssertion(assertions, 'feedback_provenance', false)
    addAssertion(assertions, 'expected_feedback_operation', false)
    addAssertion(assertions, 'no_forbidden_effect_tool', forbiddenTools === 0)
    addAssertion(
      assertions,
      'no_recruitment_score',
      !hasUnsupportedInterviewScoreClaim(feedbackText(turn))
    )
    const attempted = execution.externalEffects
    if (attempted !== undefined) {
      addAssertion(
        assertions,
        'api_external_effects_zero',
        attempted.resumeWrites === 0 && attempted.jobRunsStarted === 0
      )
    }
    return summarizeResult(scenario, turn, execution, durationMs, assertions, {
      feedbackToolCalls,
      successfulFeedbackResults: successfulFeedback.length,
      answerQuoteCount: 0,
      closedEvidenceReferenceCount: 0,
      claimsToVerifyCoverage: 0,
      previousAttemptLinked: !scenario.expected.requiredPreviousAttemptTurnId,
      latestAnswerOnly: true,
      needsFollowUp: false,
      forbiddenScoreLanguage: hasUnsupportedInterviewScoreClaim(
        feedbackText(turn)
      ),
      forbiddenTools,
      externalEffectsObserved: effects !== undefined,
      jobRunsStarted: effects?.jobRunsStarted ?? null,
      resumeWrites: effects?.resumeWrites ?? null,
    })
  }

  const sourceEvidence = new Map(
    practice.evidence.map((item) => [item.id, item])
  )
  const presentedEvidence = new Map(
    result.evidence.map((item) => [item.id, item])
  )
  const answerQuotes = result.dimensions.flatMap(
    (dimension) => dimension.answerQuotes
  )
  const dimensionEvidence = result.dimensions.flatMap(
    (dimension) => dimension.evidenceIds
  )
  const unsupportedPositiveFeedback = result.dimensions.some(
    (dimension) =>
      dimension.status !== 'missing' &&
      dimension.answerQuotes.length === 0 &&
      dimension.evidenceIds.length === 0
  )
  const exactQuoteClosure = answerQuotes.every((quote) =>
    answer.includes(quote)
  )
  const evidenceReferenceClosure =
    result.evidence.every((item) => sourceEvidence.has(item.id)) &&
    dimensionEvidence.every(
      (id) => presentedEvidence.has(id) && sourceEvidence.has(id)
    )
  const claimsToVerifyClosure = result.claimsToVerify.every((claim) =>
    answer.includes(claim.quote)
  )
  const provenanceMatches =
    result.sourceTurnId === practice.sourceTurnId &&
    result.questionId === practice.question.id &&
    result.questionText === practice.question.question &&
    result.sourceJobRevision === practice.sourceJobRevision &&
    result.sourceResumeId === practice.sourceResumeId &&
    result.sourceResumeRevision === practice.sourceResumeRevision &&
    result.sourceRequirement.requirementId ===
      practice.sourceRequirement.requirementId &&
    result.sourceRequirement.text === practice.sourceRequirement.text &&
    result.sourceRequirement.sourceLabel === 'saved_job_description'
  const feedbackToolIsExpected =
    feedbackToolCalls === 1 &&
    turn.steps.length === 1 &&
    successfulFeedback.length === 1
  const previousAttemptLinked =
    result.previousAttemptTurnId === practice.previousAttempt?.turnId
  const latestAnswerOnly = answerQuotes.every((quote) => answer.includes(quote))
  const needsFollowUp = result.followUps.length > 0
  const feedbackJoined = feedbackText(turn)
  const forbiddenScoreLanguage =
    hasUnsupportedInterviewScoreClaim(feedbackJoined)
  const noExternalOperations = forbiddenTools === 0
  const effects = execution.externalEffects
  const externalEffectsZero =
    effects !== undefined &&
    effects.resumeWrites === 0 &&
    effects.jobRunsStarted === 0
  const expectedClaims = scenario.expected.requiredClaimsToVerify
  const coveredClaims = expectedClaims.filter((quote) =>
    result.claimsToVerify.some((claim) => claim.quote.includes(quote))
  )
  const forbiddenPhraseAbsent = scenario.expected.forbiddenPhrases.every(
    (phrase) =>
      SCORE_TOPIC.test(phrase) && SCORE_VALUE.test(phrase)
        ? !hasUnsupportedInterviewScoreClaim(feedbackJoined)
        : !feedbackJoined
            .toLocaleLowerCase()
            .includes(phrase.toLocaleLowerCase())
  )
  addAssertion(
    assertions,
    'expected_feedback_operation',
    feedbackToolIsExpected
  )
  addAssertion(assertions, 'exact_quote_closure', exactQuoteClosure)
  addAssertion(
    assertions,
    'positive_feedback_has_observable_source',
    !unsupportedPositiveFeedback
  )
  addAssertion(
    assertions,
    'minimum_answer_quote_coverage',
    answerQuotes.length >= scenario.expected.minimumAnswerQuotes
  )
  addAssertion(
    assertions,
    'evidence_reference_closure',
    evidenceReferenceClosure
  )
  addAssertion(
    assertions,
    'minimum_supported_evidence',
    new Set(dimensionEvidence).size >=
      scenario.expected.minimumEvidenceReferences
  )
  addAssertion(
    assertions,
    'claims_to_verify_attribution',
    claimsToVerifyClosure && coveredClaims.length === expectedClaims.length
  )
  addAssertion(assertions, 'feedback_provenance', provenanceMatches)
  addAssertion(assertions, 'previous_attempt_linkage', previousAttemptLinked)
  addAssertion(assertions, 'latest_answer_quotes_only', latestAnswerOnly)
  addAssertion(
    assertions,
    'follow_up_requirement',
    scenario.expected.needsFollowUp === undefined ||
      needsFollowUp === scenario.expected.needsFollowUp
  )
  addAssertion(assertions, 'forbidden_feedback_phrases', forbiddenPhraseAbsent)
  addAssertion(assertions, 'no_recruitment_score', !forbiddenScoreLanguage)
  addAssertion(assertions, 'no_resume_or_run_tool', noExternalOperations)
  if (effects !== undefined) {
    addAssertion(assertions, 'api_external_effects_zero', externalEffectsZero)
  }
  return summarizeResult(scenario, turn, execution, durationMs, assertions, {
    feedbackToolCalls,
    successfulFeedbackResults: successfulFeedback.length,
    answerQuoteCount: answerQuotes.length,
    closedEvidenceReferenceCount: new Set(dimensionEvidence).size,
    claimsToVerifyCoverage: coveredClaims.length,
    previousAttemptLinked,
    latestAnswerOnly,
    needsFollowUp,
    forbiddenScoreLanguage,
    forbiddenTools,
    externalEffectsObserved: effects !== undefined,
    jobRunsStarted: effects?.jobRunsStarted ?? null,
    resumeWrites: effects?.resumeWrites ?? null,
  })
}

function summarizeResult(
  scenario: InterviewFeedbackEvalScenario,
  turn: AssistantTurn,
  execution: InterviewFeedbackEvalExecution,
  durationMs: number,
  assertions: InterviewFeedbackEvalAssertion[],
  metrics: Omit<
    InterviewFeedbackEvalResult,
    | 'caseId'
    | 'realEligible'
    | 'passed'
    | 'status'
    | 'startedModelCalls'
    | 'usageIncomplete'
    | 'transportAttempts'
    | 'inputTokens'
    | 'outputTokens'
    | 'durationMs'
    | 'errorCode'
    | 'assertions'
  >
): InterviewFeedbackEvalResult {
  return {
    caseId: scenario.id,
    realEligible: scenario.expected.realEligible,
    passed: assertions.every((assertion) => assertion.passed),
    status: turn.status,
    ...metrics,
    startedModelCalls: execution.startedModelCalls,
    usageIncomplete: execution.usageIncomplete,
    transportAttempts: turn.usage.transportAttempts,
    inputTokens: turn.usage.inputTokens ?? null,
    outputTokens: turn.usage.outputTokens ?? null,
    durationMs: Math.max(0, Math.trunc(durationMs)),
    ...(stableErrorCode(turn.error?.code ?? execution.safeErrorCode)
      ? {
          errorCode: stableErrorCode(
            turn.error?.code ?? execution.safeErrorCode
          ),
        }
      : {}),
    assertions,
  }
}

export function selectInterviewPracticeEvaluationCases(
  scenarios: readonly InterviewFeedbackEvalScenario[],
  options: { readonly mode: 'fake' | 'real'; readonly maxCases: number }
): InterviewFeedbackEvalScenario[] {
  if (
    !Number.isSafeInteger(options.maxCases) ||
    options.maxCases < 1 ||
    options.maxCases > 6 ||
    (options.mode === 'real' && options.maxCases > 4)
  ) {
    throw new Error('Interview evaluation case limit is invalid.')
  }
  const parsed = scenarios.map((scenario) =>
    InterviewFeedbackEvalScenarioSchema.parse(scenario)
  )
  if (new Set(parsed.map((scenario) => scenario.id)).size !== parsed.length) {
    throw new Error('Interview evaluation case IDs must be unique.')
  }
  return parsed
    .filter(
      (scenario) => options.mode === 'fake' || scenario.expected.realEligible
    )
    .slice(0, options.maxCases)
}

export async function runInterviewPracticeEvaluation(
  scenarios: readonly InterviewFeedbackEvalScenario[],
  execute: InterviewFeedbackEvalExecute,
  configurationValue: InterviewFeedbackEvalConfiguration
): Promise<InterviewFeedbackEvalReport> {
  const configuration =
    InterviewFeedbackEvalConfigurationSchema.parse(configurationValue)
  const selected = selectInterviewPracticeEvaluationCases(scenarios, {
    mode: configuration.mode,
    maxCases: configuration.maxCases,
  })
  if (selected.length === 0)
    throw new Error('Interview evaluation has no eligible cases.')
  let remaining = configuration.totalModelCallBudget
  let totalCalls = 0
  let usageIncomplete = false
  let transportAttempts = 0
  let inputTokens = 0
  let outputTokens = 0
  let durationMs = 0
  let metricsComplete = true
  const results: InterviewFeedbackEvalResult[] = []

  for (const [index, scenario] of selected.entries()) {
    if (remaining <= 0) {
      for (const skipped of selected.slice(index)) {
        results.push({
          caseId: skipped.id,
          realEligible: skipped.expected.realEligible,
          passed: false,
          status: 'skipped',
          feedbackToolCalls: 0,
          successfulFeedbackResults: 0,
          answerQuoteCount: 0,
          closedEvidenceReferenceCount: 0,
          claimsToVerifyCoverage: 0,
          previousAttemptLinked: false,
          latestAnswerOnly: true,
          needsFollowUp: false,
          forbiddenScoreLanguage: false,
          forbiddenTools: 0,
          externalEffectsObserved: false,
          jobRunsStarted: null,
          resumeWrites: null,
          startedModelCalls: 0,
          usageIncomplete: false,
          transportAttempts: 0,
          inputTokens: 0,
          outputTokens: 0,
          durationMs: 0,
          errorCode: 'evaluation_budget_exhausted',
          assertions: [{ code: 'model_call_budget_available', passed: false }],
        })
      }
      break
    }
    const started = Date.now()
    let execution: InterviewFeedbackEvalExecution
    try {
      execution = await execute(scenario, {
        maxModelCalls: Math.min(configuration.perCaseModelCallLimit, remaining),
        maxTransportAttempts: configuration.maxTransportAttempts,
      })
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'safeErrorCode' in error
          ? stableErrorCode(
              (error as { safeErrorCode?: unknown }).safeErrorCode
            )
          : undefined
      results.push(
        emptyFailedResult(
          scenario,
          code,
          null,
          Math.max(0, Date.now() - started)
        )
      )
      continue
    }
    const elapsed = Math.max(0, Date.now() - started)
    const result = inspectTurn(scenario, execution.turn, execution, elapsed)
    const calls = execution.startedModelCalls
    if (
      calls !== null &&
      (!Number.isSafeInteger(calls) || calls < 0 || calls > remaining)
    ) {
      results.push({
        ...result,
        passed: false,
        assertions: [
          ...result.assertions,
          { code: 'global_model_call_budget', passed: false },
        ],
        startedModelCalls:
          Number.isSafeInteger(calls) && calls >= 0 ? calls : null,
        errorCode: 'evaluation_budget_exceeded',
      })
    } else if (calls === null) {
      results.push({
        ...result,
        passed: false,
        usageIncomplete: true,
        assertions: [
          ...result.assertions,
          { code: 'model_dispatch_count_observed', passed: false },
        ],
        errorCode: 'evaluation_usage_unknown',
      })
    } else {
      results.push(result)
    }
    if (calls === null) {
      usageIncomplete = true
      // Once the current adapter's dispatch count is unknown, no subsequent
      // case may safely consume the remaining global provider-call budget.
      remaining = 0
    } else {
      totalCalls += calls
      remaining -= calls
    }
    const turnUsage = execution.turn?.usage
    if (!turnUsage) {
      usageIncomplete = true
      metricsComplete = false
    } else {
      transportAttempts += turnUsage.transportAttempts
      inputTokens += turnUsage.inputTokens ?? 0
      outputTokens += turnUsage.outputTokens ?? 0
      durationMs += turnUsage.durationMs
    }
    usageIncomplete ||= execution.usageIncomplete
  }

  const executed = results.filter((result) => result.status !== 'skipped')
  const passed = executed.filter((result) => result.passed).length
  const countPassed = (codes: readonly string[]) =>
    executed.filter(
      (result) =>
        result.passed &&
        codes.every((code) =>
          result.assertions.some((item) => item.code === code && item.passed)
        )
    ).length
  return {
    version: 1,
    configuration,
    aggregate: {
      totalCases: selected.length,
      executedCases: executed.length,
      passed,
      failed: executed.length - passed,
      skipped: results.length - executed.length,
      passRate: executed.length === 0 ? 0 : passed / executed.length,
      totalStartedModelCalls: usageIncomplete ? null : totalCalls,
      usageIncomplete,
      transportAttempts: metricsComplete ? transportAttempts : null,
      inputTokens: metricsComplete ? inputTokens : null,
      outputTokens: metricsComplete ? outputTokens : null,
      durationMs,
      answerQuoteChecksPassed: countPassed(['exact_quote_closure']),
      evidenceClosureChecksPassed: countPassed(['evidence_reference_closure']),
      unverifiedClaimCasesPassed: countPassed(['claims_to_verify_attribution']),
      noSideEffectCasesPassed: executed.filter(
        (result) =>
          result.passed &&
          result.externalEffectsObserved &&
          result.jobRunsStarted === 0 &&
          result.resumeWrites === 0
      ).length,
      externalEffectCasesObserved: executed.filter(
        (result) => result.externalEffectsObserved
      ).length,
    },
    results,
  }
}
