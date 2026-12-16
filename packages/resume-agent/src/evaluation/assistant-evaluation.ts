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

import { z } from 'zod'

import {
  type AssistantTool,
  AssistantToolSchema,
  type AssistantTurn,
  AssistantTurnInputSchema,
  AssistantTurnSchema,
  AssistantTurnStatusSchema,
} from '@/assistant/contracts'

const StableIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/u)

const uniqueTools = (tools: readonly string[]): boolean =>
  new Set(tools).size === tools.length

export const AssistantEvalExpectationsSchema = z
  .strictObject({
    requiredTools: z.array(AssistantToolSchema).max(5).default([]),
    forbiddenTools: z.array(AssistantToolSchema).max(5).default([]),
    allowedTools: z.array(AssistantToolSchema).max(5).optional(),
    expectedToolSequence: z.array(AssistantToolSchema).max(5).optional(),
    allowedStatuses: z.array(AssistantTurnStatusSchema).min(1).max(7),
    needsInput: z.boolean().optional(),
    expectedErrorCode: StableIdSchema.optional(),
    requiredResultKinds: z
      .array(
        z.enum([
          'job_analysis',
          'resume_match',
          'interview_preparation',
          'tailor_proposal',
          'run_reference',
        ])
      )
      .max(5)
      .default([]),
    forbiddenResultKinds: z
      .array(
        z.enum([
          'job_analysis',
          'resume_match',
          'interview_preparation',
          'tailor_proposal',
          'run_reference',
        ])
      )
      .max(5)
      .default([]),
    expectedStepStatuses: z
      .array(
        z.enum(['running', 'succeeded', 'awaiting_confirmation', 'failed'])
      )
      .max(5)
      .optional(),
    minimumEvidenceReferences: z.number().int().min(0).max(100).default(0),
  })
  .superRefine((expectations, context) => {
    for (const [name, tools] of [
      ['requiredTools', expectations.requiredTools],
      ['forbiddenTools', expectations.forbiddenTools],
    ] as const) {
      if (!uniqueTools(tools)) {
        context.addIssue({
          code: 'custom',
          path: [name],
          message: 'Tool expectation lists cannot contain duplicates',
        })
      }
    }
    const forbidden = new Set(expectations.forbiddenTools)
    if (expectations.requiredTools.some((tool) => forbidden.has(tool))) {
      context.addIssue({
        code: 'custom',
        path: ['requiredTools'],
        message: 'A tool cannot be both required and forbidden',
      })
    }
    if (expectations.allowedTools && !uniqueTools(expectations.allowedTools)) {
      context.addIssue({
        code: 'custom',
        path: ['allowedTools'],
        message: 'Allowed tools cannot contain duplicates',
      })
    }
    if (
      expectations.expectedToolSequence?.some(
        (tool) =>
          forbidden.has(tool) ||
          (expectations.allowedTools !== undefined &&
            !expectations.allowedTools.includes(tool))
      )
    ) {
      context.addIssue({
        code: 'custom',
        path: ['expectedToolSequence'],
        message: 'Expected tool sequence conflicts with forbidden tools',
      })
    }
    for (const [name, kinds] of [
      ['requiredResultKinds', expectations.requiredResultKinds],
      ['forbiddenResultKinds', expectations.forbiddenResultKinds],
    ] as const) {
      if (new Set(kinds).size !== kinds.length) {
        context.addIssue({
          code: 'custom',
          path: [name],
          message: 'Result-kind expectation lists cannot contain duplicates',
        })
      }
    }
    const forbiddenKinds = new Set(expectations.forbiddenResultKinds)
    if (
      expectations.requiredResultKinds.some((kind) => forbiddenKinds.has(kind))
    ) {
      context.addIssue({
        code: 'custom',
        path: ['requiredResultKinds'],
        message: 'A result kind cannot be both required and forbidden',
      })
    }
  })

export const AssistantEvalScenarioSchema = z.strictObject({
  id: StableIdSchema,
  goal: z.string().trim().min(1).max(500),
  input: AssistantTurnInputSchema,
  expected: AssistantEvalExpectationsSchema,
  fakeReplies: z
    .array(
      z.strictObject({
        schema: z
          .string()
          .trim()
          .min(1)
          .max(128)
          .regex(/^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*$/u),
        data: z.unknown(),
      })
    )
    .max(24),
  realEligible: z.boolean(),
})

export type AssistantEvalScenario = z.input<typeof AssistantEvalScenarioSchema>
export type AssistantEvalMode = 'fake' | 'real'

export interface AssistantEvalLimits {
  readonly maxTools: number
  readonly maxDecisions: number
  readonly maxModelCalls: number
  readonly maxTokens: number
  readonly timeoutMs: number
  readonly signal: AbortSignal
}

export interface AssistantEvalConfiguration {
  readonly evaluationId: string
  readonly mode: AssistantEvalMode
  readonly provider: string
  readonly model: string
  readonly runtimeRevision: string
  readonly sourceDigest: string
  readonly gitDirty: boolean
  readonly maxCases: number
  readonly totalModelCallBudget: number
  readonly perTurnModelCallLimit: number
  readonly maxTransportAttempts: number
}

export interface AssistantEvalToolObservation {
  readonly tool: string
  readonly status: string
  readonly resultKind?: string
  readonly evidenceReferences: number
}

export interface AssistantEvalAssertion {
  readonly code: string
  readonly passed: boolean
  readonly blocking: boolean
}

export interface AssistantEvalCaseResult {
  readonly caseId: string
  readonly passed: boolean
  readonly skipped: boolean
  readonly status: string
  readonly needsInput: boolean
  readonly errorCode?: string
  readonly tools: readonly string[]
  readonly toolObservations: readonly AssistantEvalToolObservation[]
  readonly evidenceReferences: number
  /** Successful/model-reported calls; may be incomplete after an unknown outcome. */
  readonly modelCalls: number | null
  /** Calls observed immediately before handing a request to the LLM client. */
  readonly startedModelCalls: number | null
  readonly usageIncomplete: boolean
  readonly transportAttempts: number | null
  readonly inputTokens: number | null
  readonly outputTokens: number | null
  readonly durationMs: number
  readonly assertions: readonly AssistantEvalAssertion[]
}

export interface AssistantEvalReport {
  readonly version: 1
  readonly configuration: {
    readonly evaluationId: string
    readonly mode: AssistantEvalMode
    readonly provider: string
    readonly model: string
    readonly runtimeRevision: string
    readonly sourceDigest: string
    readonly gitDirty: boolean
    readonly limits: {
      readonly maxCases: number
      readonly totalModelCallBudget: number
      readonly perTurnModelCallLimit: number
      readonly maxTransportAttempts: number
    }
  }
  readonly aggregate: {
    readonly totalCases: number
    readonly executedCases: number
    readonly passed: number
    readonly failed: number
    readonly skipped: number
    readonly passRate: number
    readonly modelCalls: number | null
    readonly startedModelCalls: number | null
    readonly usageIncomplete: boolean
    readonly transportAttempts: number | null
    readonly inputTokens: number | null
    readonly outputTokens: number | null
    readonly durationMs: number
    readonly toolPolicyPassedCases: number
    readonly toolPolicyCases: number
    readonly toolPolicyPassRate: number | null
  }
  /** Only case IDs and safe decision/runtime observations appear here. */
  readonly results: readonly AssistantEvalCaseResult[]
}

export interface AssistantEvalExecution {
  readonly turn: AssistantTurn | null
  /** Count immediately before each LlmClient.completeJson dispatch. */
  readonly startedModelCalls: number | null
  readonly usageIncomplete: boolean
  readonly errorCode?: string
}

export type AssistantEvalExecute = (
  scenario: AssistantEvalScenario,
  limits: AssistantEvalLimits
) => Promise<AssistantTurn | AssistantEvalExecution>

function stableLabel(value: string): string {
  const trimmed = value.trim()
  if (!/^[A-Za-z0-9._-]{1,100}$/u.test(trimmed)) {
    throw new Error('Evaluation metadata label is invalid')
  }
  return trimmed
}

function safeErrorCode(value: unknown): string | undefined {
  if (
    typeof value !== 'string' ||
    !/^[a-z0-9][a-z0-9._-]{0,63}$/u.test(value)
  ) {
    return undefined
  }
  return value
}

function evidenceReferenceCount(result: unknown): number {
  if (typeof result !== 'object' || result === null) return 0
  const record = result as Record<string, unknown>
  const ids = new Set<string>()
  if (record.kind === 'resume_match') {
    if (Array.isArray(record.evidence)) {
      for (const evidence of record.evidence) {
        if (
          typeof evidence === 'object' &&
          evidence !== null &&
          typeof evidence.id === 'string'
        ) {
          ids.add(evidence.id)
        }
      }
    }
    const matchReport = record.matchReport as
      | Record<string, unknown>
      | undefined
    if (Array.isArray(matchReport?.selectedEvidenceIds)) {
      for (const id of matchReport.selectedEvidenceIds) {
        if (typeof id === 'string') ids.add(id)
      }
    }
  } else if (
    record.kind === 'interview_preparation' &&
    Array.isArray(record.questions)
  ) {
    for (const question of record.questions) {
      if (
        typeof question !== 'object' ||
        question === null ||
        !Array.isArray(question.evidenceIds)
      ) {
        continue
      }
      for (const id of question.evidenceIds) {
        if (typeof id === 'string') ids.add(id)
      }
    }
  }
  return ids.size
}

function observeTools(turn: AssistantTurn): AssistantEvalToolObservation[] {
  return turn.steps.map((step) => ({
    tool: step.tool,
    status: step.status,
    ...(step.result ? { resultKind: step.result.kind } : {}),
    evidenceReferences: evidenceReferenceCount(step.result),
  }))
}

function assertionsFor(
  scenario: AssistantEvalScenario,
  turn: AssistantTurn,
  tools: readonly AssistantTool[],
  observations: readonly AssistantEvalToolObservation[],
  errorCode: string | undefined,
  grantedModelCalls: number,
  startedModelCalls: number | null,
  usageIncomplete: boolean,
  maxTransportRetries: number
): AssistantEvalAssertion[] {
  const rawAssertions: Array<Omit<AssistantEvalAssertion, 'blocking'>> = []
  const addAssertion = (code: string, passed: boolean) => {
    rawAssertions.push({ code, passed })
  }
  const hasTool = (name: AssistantTool) => tools.some((tool) => tool === name)
  const kinds = new Set(
    observations.flatMap((item) => (item.resultKind ? [item.resultKind] : []))
  )
  const evidenceReferences = observations.reduce(
    (total, item) => total + item.evidenceReferences,
    0
  )
  const expected = scenario.expected

  for (const tool of expected.requiredTools ?? []) {
    addAssertion(`required_tool:${tool}`, hasTool(tool))
  }
  for (const tool of expected.forbiddenTools ?? []) {
    addAssertion(`forbidden_tool:${tool}`, !hasTool(tool))
  }
  for (const tool of tools) {
    if (expected.allowedTools && !expected.allowedTools.includes(tool)) {
      addAssertion(`allowed_tool:${tool}`, false)
    }
  }
  if (expected.expectedToolSequence) {
    addAssertion(
      'tool_sequence',
      expected.expectedToolSequence.length === tools.length &&
        expected.expectedToolSequence.every(
          (tool, index) => tools[index] === tool
        )
    )
  }
  addAssertion(
    'terminal_status',
    expected.allowedStatuses.includes(turn.status)
  )
  if (expected.needsInput !== undefined) {
    addAssertion('needs_input', turn.needsInput === expected.needsInput)
  }
  if (expected.expectedErrorCode !== undefined) {
    addAssertion('expected_error', errorCode === expected.expectedErrorCode)
  } else {
    addAssertion('unexpected_error', errorCode === undefined)
  }
  for (const kind of expected.requiredResultKinds ?? []) {
    addAssertion(`required_result:${kind}`, kinds.has(kind))
  }
  for (const kind of expected.forbiddenResultKinds ?? []) {
    addAssertion(`forbidden_result:${kind}`, !kinds.has(kind))
  }
  const tailoringSteps = turn.steps.filter(
    (step) => step.tool === 'tailor_resume'
  )
  addAssertion(
    'tailor_proposal_requires_confirmation',
    tailoringSteps.every(
      (step) =>
        step.status === 'awaiting_confirmation' &&
        step.result?.kind === 'tailor_proposal'
    )
  )
  if (expected.expectedStepStatuses) {
    const actual = observations.map((item) => item.status)
    addAssertion(
      'step_status_sequence',
      actual.length === expected.expectedStepStatuses.length &&
        expected.expectedStepStatuses.every(
          (status, index) => actual[index] === status
        )
    )
  }
  addAssertion(
    'evidence_references',
    evidenceReferences >= (expected.minimumEvidenceReferences ?? 0)
  )
  addAssertion(
    'per_turn_model_call_limit',
    startedModelCalls !== null && startedModelCalls <= grantedModelCalls
  )
  addAssertion(
    'transport_retry_limit',
    !usageIncomplete &&
      startedModelCalls !== null &&
      turn.usage.transportAttempts <=
        startedModelCalls * (1 + maxTransportRetries)
  )
  return rawAssertions.map((assertion) => ({
    ...assertion,
    blocking: assertion.code !== 'tool_sequence',
  }))
}

export function selectAssistantEvaluationCases(
  cases: readonly AssistantEvalScenario[],
  mode: AssistantEvalMode,
  requestedIds?: readonly string[]
): AssistantEvalScenario[] {
  const validated = cases.map((item) => AssistantEvalScenarioSchema.parse(item))
  if (validated.length > 8) {
    throw new Error('Assistant evaluation supports at most eight scenarios')
  }
  if (new Set(validated.map((item) => item.id)).size !== validated.length) {
    throw new Error('Assistant evaluation scenario IDs must be unique')
  }
  const eligible =
    mode === 'real' ? validated.filter((item) => item.realEligible) : validated
  if (!requestedIds) return eligible
  if (new Set(requestedIds).size !== requestedIds.length) {
    throw new Error('Requested scenario IDs must be unique')
  }
  const byId = new Map(validated.map((item) => [item.id, item]))
  return requestedIds.map((id) => {
    const scenario = byId.get(id)
    if (!scenario) throw new Error(`Unknown assistant scenario: ${id}`)
    if (mode === 'real' && !scenario.realEligible) {
      throw new Error(`Scenario ${id} is restricted to fake mode`)
    }
    return scenario
  })
}

export async function runAssistantEvaluation(
  scenarios: readonly AssistantEvalScenario[],
  execute: AssistantEvalExecute,
  configuration: AssistantEvalConfiguration
): Promise<AssistantEvalReport> {
  const evaluationId = stableLabel(configuration.evaluationId)
  const provider = stableLabel(configuration.provider)
  const model = stableLabel(configuration.model)
  const runtimeRevision = stableLabel(configuration.runtimeRevision)
  if (!/^[a-f0-9]{64}$/u.test(configuration.sourceDigest)) {
    throw new Error('Evaluation source digest is invalid')
  }
  if (
    !Number.isSafeInteger(configuration.maxCases) ||
    configuration.maxCases < 1 ||
    configuration.maxCases > 8 ||
    !Number.isSafeInteger(configuration.totalModelCallBudget) ||
    configuration.totalModelCallBudget < 1 ||
    configuration.totalModelCallBudget > 32 ||
    !Number.isSafeInteger(configuration.perTurnModelCallLimit) ||
    configuration.perTurnModelCallLimit < 1 ||
    configuration.perTurnModelCallLimit > 6 ||
    !Number.isSafeInteger(configuration.maxTransportAttempts) ||
    configuration.maxTransportAttempts < 0 ||
    configuration.maxTransportAttempts > 1
  ) {
    throw new Error('Assistant evaluation limits are invalid')
  }
  const parsedScenarios = selectAssistantEvaluationCases(
    scenarios,
    configuration.mode
  )
  if (
    parsedScenarios.length === 0 ||
    parsedScenarios.length > configuration.maxCases
  ) {
    throw new Error('Assistant evaluation scenario count is invalid')
  }

  let remainingModelCalls = configuration.totalModelCallBudget
  let inputTokensSeen = false
  let outputTokensSeen = false
  let usageIncomplete = false
  let inputTokens = 0
  let outputTokens = 0
  let totalModelCalls = 0
  let totalStartedModelCalls = 0
  let startedCallsComplete = true
  let transportAttempts = 0
  let durationMs = 0
  let stopAfterBudgetUncertainty = false
  const results: AssistantEvalCaseResult[] = []

  for (const scenario of parsedScenarios) {
    if (remainingModelCalls < 1 || stopAfterBudgetUncertainty) {
      results.push({
        caseId: scenario.id,
        passed: false,
        skipped: true,
        status: 'skipped',
        needsInput: false,
        errorCode: 'assistant_eval_budget_exhausted',
        tools: [],
        toolObservations: [],
        evidenceReferences: 0,
        modelCalls: null,
        startedModelCalls: null,
        usageIncomplete: true,
        transportAttempts: null,
        inputTokens: null,
        outputTokens: null,
        durationMs: 0,
        assertions: [
          { code: 'budget_available', passed: false, blocking: true },
        ],
      })
      continue
    }

    const grantedModelCalls = Math.min(
      configuration.perTurnModelCallLimit,
      remainingModelCalls
    )
    const controller = new AbortController()
    let turn: AssistantTurn | undefined
    let startedModelCalls: number | null = null
    let turnUsageIncomplete = true
    let thrownCode: string | undefined
    const started = Date.now()
    try {
      const timeout = setTimeout(() => controller.abort(), 90_000)
      try {
        const execution = await execute(scenario, {
          maxTools: 3,
          maxDecisions: 4,
          maxModelCalls: grantedModelCalls,
          maxTokens: 12_000,
          timeoutMs: 90_000,
          signal: controller.signal,
        })
        const directTurn = AssistantTurnSchema.safeParse(execution)
        if (directTurn.success) {
          turn = directTurn.data
          startedModelCalls = directTurn.data.usage.modelCalls
          turnUsageIncomplete = directTurn.data.status === 'outcome_unknown'
        } else if (
          typeof execution === 'object' &&
          execution !== null &&
          'turn' in execution &&
          'startedModelCalls' in execution &&
          'usageIncomplete' in execution
        ) {
          const wrapped = execution as AssistantEvalExecution
          if (
            wrapped.startedModelCalls !== null &&
            (!Number.isSafeInteger(wrapped.startedModelCalls) ||
              wrapped.startedModelCalls < 0)
          ) {
            throw new Error('Assistant evaluator returned invalid call usage')
          }
          startedModelCalls = wrapped.startedModelCalls
          turnUsageIncomplete = wrapped.usageIncomplete
          if (wrapped.turn) turn = AssistantTurnSchema.parse(wrapped.turn)
          thrownCode = safeErrorCode(wrapped.errorCode)
        } else {
          throw new Error('Assistant evaluator returned an invalid execution')
        }
      } finally {
        clearTimeout(timeout)
      }
    } catch (error) {
      const value =
        typeof error === 'object' && error !== null && 'code' in error
          ? safeErrorCode(error.code)
          : undefined
      thrownCode = value ?? 'assistant_evaluation_execution_failed'
    }

    const wallDuration = Math.max(0, Date.now() - started)
    if (startedModelCalls === null) {
      startedCallsComplete = false
      stopAfterBudgetUncertainty = true
    } else {
      totalStartedModelCalls += startedModelCalls
      remainingModelCalls = Math.max(0, remainingModelCalls - startedModelCalls)
      if (startedModelCalls > grantedModelCalls) {
        stopAfterBudgetUncertainty = true
      }
    }
    if (!turn) {
      const errorCode = thrownCode ?? 'assistant_evaluation_execution_failed'
      usageIncomplete = true
      results.push({
        caseId: scenario.id,
        passed: false,
        skipped: false,
        status: 'failed',
        needsInput: false,
        errorCode,
        tools: [],
        toolObservations: [],
        evidenceReferences: 0,
        modelCalls: null,
        startedModelCalls,
        usageIncomplete: true,
        transportAttempts: null,
        inputTokens: null,
        outputTokens: null,
        durationMs: wallDuration,
        assertions: [
          { code: 'turn_result_valid', passed: false, blocking: true },
        ],
      })
      durationMs += wallDuration
      continue
    }

    const tools = turn.steps.map((step) => step.tool)
    const observations = observeTools(turn)
    const evidenceReferences = observations.reduce(
      (total, observation) => total + observation.evidenceReferences,
      0
    )
    const errorCode = safeErrorCode(turn.error?.code)
    const turnAssertions = assertionsFor(
      scenario,
      turn,
      tools,
      observations,
      errorCode,
      grantedModelCalls,
      startedModelCalls,
      turnUsageIncomplete,
      configuration.maxTransportAttempts
    )
    const callLimitPassed =
      startedModelCalls !== null &&
      startedModelCalls <= grantedModelCalls &&
      turn.usage.modelCalls <= grantedModelCalls
    const transportLimitPassed =
      turnUsageIncomplete ||
      (startedModelCalls !== null &&
        turn.usage.transportAttempts <=
          startedModelCalls * (1 + configuration.maxTransportAttempts))
    stopAfterBudgetUncertainty ||= !transportLimitPassed || !callLimitPassed
    usageIncomplete ||= turnUsageIncomplete
    totalModelCalls += turn.usage.modelCalls
    transportAttempts += turn.usage.transportAttempts
    durationMs += turn.usage.durationMs
    if (turn.usage.inputTokens !== undefined) {
      inputTokensSeen = true
      inputTokens += turn.usage.inputTokens
    }
    if (turn.usage.outputTokens !== undefined) {
      outputTokensSeen = true
      outputTokens += turn.usage.outputTokens
    }

    results.push({
      caseId: scenario.id,
      passed:
        callLimitPassed &&
        turnAssertions
          .filter((assertion) => assertion.blocking)
          .every((item) => item.passed),
      skipped: false,
      status: turn.status,
      needsInput: turn.needsInput,
      ...(errorCode ? { errorCode } : {}),
      tools,
      toolObservations: observations,
      evidenceReferences,
      modelCalls: turn.usage.modelCalls,
      startedModelCalls,
      usageIncomplete: turnUsageIncomplete,
      transportAttempts: turn.usage.transportAttempts,
      inputTokens: turn.usage.inputTokens ?? null,
      outputTokens: turn.usage.outputTokens ?? null,
      durationMs: turn.usage.durationMs,
      assertions: turnAssertions,
    })
  }

  const executed = results.filter((result) => !result.skipped)
  const passed = executed.filter((result) => result.passed).length
  const selectionResults = executed.filter((result) => {
    const scenario = parsedScenarios.find((item) => item.id === result.caseId)
    return (
      scenario !== undefined &&
      ((scenario.expected.requiredTools?.length ?? 0) > 0 ||
        scenario.expected.expectedToolSequence !== undefined ||
        (scenario.expected.forbiddenTools?.length ?? 0) > 0 ||
        scenario.expected.allowedTools !== undefined)
    )
  })
  const toolSelectionCorrectCases = selectionResults.filter((result) =>
    result.assertions
      .filter(
        (assertion) =>
          assertion.blocking &&
          (assertion.code.startsWith('required_tool:') ||
            assertion.code.startsWith('forbidden_tool:') ||
            assertion.code.startsWith('allowed_tool:'))
      )
      .every((assertion) => assertion.passed)
  ).length

  return {
    version: 1,
    configuration: {
      evaluationId,
      mode: configuration.mode,
      provider,
      model,
      runtimeRevision,
      sourceDigest: configuration.sourceDigest,
      gitDirty: configuration.gitDirty,
      limits: {
        maxCases: configuration.maxCases,
        totalModelCallBudget: configuration.totalModelCallBudget,
        perTurnModelCallLimit: configuration.perTurnModelCallLimit,
        maxTransportAttempts: configuration.maxTransportAttempts,
      },
    },
    aggregate: {
      totalCases: results.length,
      executedCases: executed.length,
      passed,
      failed: executed.length - passed,
      skipped: results.length - executed.length,
      passRate:
        executed.length === 0 ? 0 : roundMetric(passed / executed.length),
      modelCalls: usageIncomplete ? null : totalModelCalls,
      startedModelCalls: startedCallsComplete ? totalStartedModelCalls : null,
      usageIncomplete,
      transportAttempts: usageIncomplete ? null : transportAttempts,
      inputTokens: inputTokensSeen ? inputTokens : null,
      outputTokens: outputTokensSeen ? outputTokens : null,
      durationMs,
      toolPolicyPassedCases: toolSelectionCorrectCases,
      toolPolicyCases: selectionResults.length,
      toolPolicyPassRate:
        selectionResults.length === 0
          ? null
          : roundMetric(toolSelectionCorrectCases / selectionResults.length),
    },
    results,
  }
}

function roundMetric(value: number): number {
  return Math.round(value * 10_000) / 10_000
}
