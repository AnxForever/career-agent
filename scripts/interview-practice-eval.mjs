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

import { createHash, randomUUID } from 'node:crypto'
import {
  accessSync,
  constants as fsConstants,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'

import {
  createOfflineAssistantLlm,
  runAssistantTurn,
} from '../packages/resume-agent/src/assistant/agent.ts'
import { interviewFeedbackEvalScenarios } from '../packages/resume-agent/src/evaluation/fixtures/interview-feedback.ts'
import {
  runInterviewPracticeEvaluation,
  selectInterviewPracticeEvaluationCases,
} from '../packages/resume-agent/src/evaluation/interview-feedback-evaluation.ts'
import { createOpenAICompatibleClientFromEnv } from '../packages/resume-agent/src/llm/openai-compatible.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REPORT_DIRECTORY = path.resolve(ROOT, '.data', 'ra030-interview-practice')
const GLOBAL_MODEL_CALL_LIMIT = 12
const PER_CASE_MODEL_CALL_LIMIT = 3
const OPENAI_CALL_TIMEOUT_MS = 30_000
const OPENAI_MAX_RETRIES = 0
const CASES = new Map(
  interviewFeedbackEvalScenarios.map((scenario) => [scenario.id, scenario])
)
const SOURCE_PATHS = [
  'packages/resume-agent/src/assistant/agent.ts',
  'packages/resume-agent/src/assistant/contracts.ts',
  'packages/resume-agent/src/assistant/interview-feedback.ts',
  'packages/resume-agent/src/evaluation/interview-feedback-evaluation.ts',
  'packages/resume-agent/src/evaluation/fixtures/interview-feedback.ts',
  'packages/resume-agent/src/llm/openai-compatible.ts',
  'scripts/interview-practice-eval.mjs',
]

function parseArguments(args) {
  const options = {
    mode: 'fake',
    envFile: undefined,
    output: undefined,
    cases: undefined,
    maxCases: undefined,
    totalModelCalls: GLOBAL_MODEL_CALL_LIMIT,
    perCaseModelCalls: PER_CASE_MODEL_CALL_LIMIT,
  }
  const valueOptions = new Set([
    '--mode',
    '--provider-env',
    '--out',
    '--cases',
    '--max-cases',
    '--total-model-calls',
    '--per-case-model-calls',
  ])
  for (let index = 0; index < args.length; index += 1) {
    const name = args[index]
    if (name === '--help') return { ...options, help: true }
    if (!valueOptions.has(name)) throw new Error('Invalid command-line option')
    const value = args[index + 1]
    if (!value || value.startsWith('--')) {
      throw new Error('A command-line option is missing its value')
    }
    index += 1
    switch (name) {
      case '--mode':
        options.mode = value
        break
      case '--provider-env':
        options.envFile = value
        break
      case '--out':
        options.output = value
        break
      case '--cases':
        options.cases = value
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
        break
      case '--max-cases':
        options.maxCases = Number(value)
        break
      case '--total-model-calls':
        options.totalModelCalls = Number(value)
        break
      case '--per-case-model-calls':
        options.perCaseModelCalls = Number(value)
        break
    }
  }
  if (options.mode !== 'fake' && options.mode !== 'real') {
    throw new Error('Mode must be fake or real')
  }
  if (options.mode === 'real' && !options.envFile) {
    throw new Error('Real mode requires an explicit --provider-env PATH')
  }
  if (options.mode === 'fake' && options.envFile) {
    throw new Error('Fake mode does not read provider configuration')
  }
  if (
    !Number.isSafeInteger(options.totalModelCalls) ||
    options.totalModelCalls < 1 ||
    options.totalModelCalls > GLOBAL_MODEL_CALL_LIMIT ||
    !Number.isSafeInteger(options.perCaseModelCalls) ||
    options.perCaseModelCalls < 1 ||
    options.perCaseModelCalls > PER_CASE_MODEL_CALL_LIMIT
  ) {
    throw new Error(
      'Model-call limits exceed the supported interview Eval budget'
    )
  }
  const defaultMaxCases = options.mode === 'real' ? 4 : 6
  options.maxCases ??= defaultMaxCases
  const maxForMode = options.mode === 'real' ? 4 : 6
  if (
    !Number.isSafeInteger(options.maxCases) ||
    options.maxCases < 1 ||
    options.maxCases > maxForMode
  ) {
    throw new Error(
      `The ${options.mode} case limit must be between one and ${maxForMode}`
    )
  }
  if (
    options.cases &&
    (new Set(options.cases).size !== options.cases.length ||
      options.cases.length > options.maxCases ||
      options.cases.some((id) => !CASES.has(id)))
  ) {
    throw new Error('Interview case selection is invalid or exceeds its limit')
  }
  return options
}

function safeLabel(value, fallback) {
  return typeof value === 'string' && /^[A-Za-z0-9._-]{1,100}$/u.test(value)
    ? value
    : fallback
}

function safeRevision() {
  try {
    const value = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 5_000,
    }).trim()
    return safeLabel(value, 'unknown-revision')
  } catch {
    return 'unknown-revision'
  }
}

function sourceSnapshot() {
  const digest = createHash('sha256')
  for (const file of SOURCE_PATHS) {
    digest.update(file, 'utf8')
    digest.update('\0')
    digest.update(readFileSync(path.resolve(ROOT, file)))
    digest.update('\0')
  }
  let dirty = true
  try {
    dirty =
      execFileSync('git', ['status', '--porcelain', '--', ...SOURCE_PATHS], {
        cwd: ROOT,
        encoding: 'utf8',
        timeout: 5_000,
      }).trim().length > 0
  } catch {}
  return { digest: digest.digest('hex'), dirty }
}

function preflightReportOutput(output, envFile) {
  let reportDirectory
  try {
    mkdirSync(REPORT_DIRECTORY, { recursive: true })
    reportDirectory = REPORT_DIRECTORY
    const info = lstatSync(reportDirectory)
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error('The Eval report directory is unsafe')
    }
  } catch {
    throw new Error('interview_eval_output_directory_unavailable')
  }
  const candidate = output
    ? path.resolve(ROOT, output)
    : path.join(reportDirectory, `report-${Date.now()}-${randomUUID()}.json`)
  const relative = path.relative(reportDirectory, candidate)
  if (
    !relative ||
    relative.startsWith(`..${path.sep}`) ||
    relative === '..' ||
    path.isAbsolute(relative)
  ) {
    throw new Error('interview_eval_output_path_restricted')
  }
  if (envFile && candidate === path.resolve(ROOT, envFile)) {
    throw new Error('interview_eval_env_file_overwrite')
  }
  const parent = path.dirname(candidate)
  if (parent !== reportDirectory) {
    throw new Error('interview_eval_output_path_restricted')
  }
  try {
    lstatSync(candidate)
    throw new Error('interview_eval_output_exists')
  } catch (error) {
    if (error?.message === 'interview_eval_output_exists') throw error
    if (error?.code !== 'ENOENT')
      throw new Error('interview_eval_output_unavailable')
  }
  try {
    accessSync(parent, fsConstants.W_OK | fsConstants.X_OK)
  } catch {
    throw new Error('interview_eval_output_unavailable')
  }
  return candidate
}

function loadRealClient(envFile) {
  let env
  try {
    env = parseEnv(readFileSync(path.resolve(ROOT, envFile), 'utf8'))
  } catch {
    throw new Error('interview_eval_provider_file_unavailable')
  }
  const modelEnv = {
    OPENAI_API_KEY: env.OPENAI_API_KEY,
    OPENAI_BASE_URL: env.OPENAI_BASE_URL,
    OPENAI_MODEL: env.OPENAI_MODEL,
    OPENAI_TIMEOUT_MS: String(OPENAI_CALL_TIMEOUT_MS),
    OPENAI_MAX_RETRIES: String(OPENAI_MAX_RETRIES),
  }
  if (!modelEnv.OPENAI_API_KEY?.trim() || !modelEnv.OPENAI_MODEL?.trim()) {
    throw new Error('interview_eval_provider_configuration_incomplete')
  }
  let endpoint
  try {
    endpoint = new URL(modelEnv.OPENAI_BASE_URL ?? 'https://api.openai.com/v1')
  } catch {
    throw new Error('interview_eval_provider_endpoint_invalid')
  }
  if (
    (endpoint.protocol !== 'https:' && endpoint.protocol !== 'http:') ||
    endpoint.username ||
    endpoint.password
  ) {
    throw new Error('interview_eval_provider_endpoint_invalid')
  }
  const client = createOpenAICompatibleClientFromEnv(modelEnv)
  if (!client)
    throw new Error('interview_eval_provider_configuration_incomplete')
  return {
    client,
    provider: safeLabel(endpoint.hostname.toLowerCase(), 'custom_provider'),
    model: safeLabel(modelEnv.OPENAI_MODEL, 'custom_model'),
  }
}

function invalidCitationFixtureClient() {
  const invalid = {
    summary: 'Synthetic invalid references should not be saved as feedback.',
    dimensions: ['relevance', 'structure', 'specificity', 'evidence'].map(
      (dimension) => ({
        dimension,
        status: 'clear',
        feedback: 'This test output uses an unsupported citation.',
        answerQuotes: [
          'This exact quote does not occur in the current answer.',
        ],
        evidenceIds: ['synthetic-evidence-id-outside-selected-question'],
      })
    ),
    improvements: [
      'Use only a quote from the current answer and visible sources.',
    ],
    followUps: [],
    claimsToVerify: [],
  }
  return {
    async completeJson(request) {
      if (request.schemaName !== 'CareerAssistantInterviewFeedback') {
        throw Object.assign(
          new Error('Synthetic citation fixture schema mismatch'),
          {
            code: 'interview_eval_fake_fixture_invalid',
          }
        )
      }
      return {
        data: invalid,
        metadata: {
          provider: 'fake_guardrail_fixture',
          model: 'invalid_citation_fixture',
          durationMs: 1,
          attempt: 1,
          usage: { inputTokens: 80, outputTokens: 24 },
        },
      }
    },
  }
}

function makeFakeClient(scenario) {
  if (scenario.expected.rejectionRequired) return invalidCitationFixtureClient()
  return createOfflineAssistantLlm()
}

function usesOfflineRules(options, scenario) {
  return options.mode === 'fake' && !scenario.expected.rejectionRequired
}

function outputErrorCode(error) {
  return safeLabel(error?.message, 'interview_eval_output_unavailable')
}

async function main() {
  let options
  try {
    options = parseArguments(process.argv.slice(2))
  } catch {
    process.stderr.write(
      'Usage: pnpm assistant:interview-eval --mode fake|real [--provider-env PATH] [--cases ID,ID] [--out .data/ra030-interview-practice/report.json]\n'
    )
    process.exitCode = 2
    return
  }
  if (options.help) {
    process.stdout.write(
      'Runs bounded synthetic interview-feedback checks. Fake mode is the default: offline rules plus one scripted invalid-citation rejection, not a model-quality sample. Real mode requires an explicit --provider-env PATH and uses at most four cases, twelve provider calls, three per case, and zero transport retries. Reports contain identifiers and aggregate evidence only.\n'
    )
    return
  }

  let outputPath
  try {
    outputPath = preflightReportOutput(options.output, options.envFile)
  } catch (error) {
    process.stderr.write(
      `Interview feedback Eval stopped (${outputErrorCode(error)}).\n`
    )
    process.exitCode = 2
    return
  }

  let provider = 'offline_and_protocol_fixture'
  let model = 'rule_demo_and_invalid_citation_fixture'
  let realClient
  if (options.mode === 'real') {
    try {
      const configured = loadRealClient(options.envFile)
      realClient = configured.client
      provider = configured.provider
      model = configured.model
    } catch (error) {
      process.stderr.write(
        `Interview feedback Eval stopped (${outputErrorCode(error)}).\n`
      )
      process.exitCode = 2
      return
    }
  }

  const selected = selectInterviewPracticeEvaluationCases(
    interviewFeedbackEvalScenarios,
    { mode: options.mode, maxCases: options.maxCases }
  )
  if (options.cases) {
    const selectedIds = new Set(selected.map((scenario) => scenario.id))
    if (options.cases.some((id) => !selectedIds.has(id))) {
      process.stderr.write(
        'Interview feedback Eval stopped (invalid_case_selection).\n'
      )
      process.exitCode = 2
      return
    }
  }
  const runnable = options.cases
    ? selected.filter((scenario) => options.cases.includes(scenario.id))
    : selected
  const source = sourceSnapshot()
  const startedCalls = { count: 0 }
  const report = await runInterviewPracticeEvaluation(
    runnable,
    async (scenario, limits) => {
      const before = startedCalls.count
      let perCaseCalls = 0
      const client =
        options.mode === 'fake'
          ? makeFakeClient(scenario)
          : {
              async completeJson(request, callOptions) {
                if (
                  startedCalls.count >= options.totalModelCalls ||
                  perCaseCalls >= limits.maxModelCalls
                ) {
                  throw Object.assign(
                    new Error('interview_eval_budget_exhausted'),
                    {
                      code: 'interview_eval_budget_exhausted',
                    }
                  )
                }
                startedCalls.count += 1
                perCaseCalls += 1
                return realClient.completeJson(request, callOptions)
              },
            }
      const turn = await runAssistantTurn(scenario.input, {
        llm: client,
        mode: usesOfflineRules(options, scenario) ? 'offline' : 'model',
        limits: {
          maxTools: 1,
          maxDecisions: 1,
          maxModelCalls: limits.maxModelCalls,
          maxTotalTokens: 12_000,
          timeoutMs: OPENAI_CALL_TIMEOUT_MS,
        },
      })
      const dispatched =
        options.mode === 'fake' ? turn.usage.modelCalls : perCaseCalls
      if (options.mode === 'fake') startedCalls.count += dispatched
      return {
        turn,
        startedModelCalls: startedCalls.count - before,
        usageIncomplete:
          turn.status === 'outcome_unknown' ||
          (options.mode === 'real' && turn.usage.modelCalls !== perCaseCalls),
      }
    },
    {
      evaluationId: `ra030-interview-${options.mode}`,
      mode: options.mode,
      provider,
      model,
      runtimeRevision: safeRevision(),
      maxCases: options.maxCases,
      totalModelCallBudget: options.totalModelCalls,
      perCaseModelCallLimit: options.perCaseModelCalls,
      maxTransportAttempts: 1,
    }
  )
  const reportWithSource = {
    ...report,
    configuration: {
      ...report.configuration,
      sourceDigest: source.digest,
      gitDirty: source.dirty,
    },
  }
  const serialized = `${JSON.stringify(reportWithSource, null, 2)}\n`
  try {
    writeFileSync(outputPath, serialized, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    })
  } catch {
    process.stderr.write(
      'Interview feedback Eval stopped (output_write_failed).\n'
    )
    process.exitCode = 2
    return
  }
  process.stdout.write(
    JSON.stringify({
      artifact: path.relative(ROOT, outputPath).replaceAll('\\', '/'),
      mode: options.mode,
      provider,
      model,
      totalCases: report.aggregate.totalCases,
      passed: report.aggregate.passed,
      failed: report.aggregate.failed,
      skipped: report.aggregate.skipped,
      modelCalls: report.aggregate.totalStartedModelCalls,
      externalEffectCasesObserved: report.aggregate.externalEffectCasesObserved,
    }) + '\n'
  )
  if (report.aggregate.failed > 0 || report.aggregate.skipped > 0) {
    process.exitCode = 1
  }
}

main().catch(() => {
  process.stderr.write('Interview feedback Eval stopped (evaluation_failed).\n')
  process.exitCode = 1
})
