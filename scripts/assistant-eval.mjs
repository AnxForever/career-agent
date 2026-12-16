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

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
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

import { runAssistantTurn } from '../packages/resume-agent/src/assistant/agent.ts'
import {
  runAssistantEvaluation,
  selectAssistantEvaluationCases,
} from '../packages/resume-agent/src/evaluation/assistant-evaluation.ts'
import { assistantGoalScenarios } from '../packages/resume-agent/src/evaluation/fixtures/assistant-goals.ts'
import { createOpenAICompatibleClientFromEnv } from '../packages/resume-agent/src/llm/openai-compatible.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const GLOBAL_MODEL_CALL_LIMIT = 32
const PER_TURN_MODEL_CALL_LIMIT = 6
const OPENAI_CALL_TIMEOUT_MS = 30_000
const SOURCE_DIGEST_PATHS = [
  'packages/resume-agent/src/assistant/agent.ts',
  'packages/resume-agent/src/assistant/contracts.ts',
  'packages/resume-agent/src/evaluation/assistant-evaluation.ts',
  'packages/resume-agent/src/evaluation/fixtures/assistant-goals.ts',
  'packages/resume-agent/src/llm/openai-compatible.ts',
  'packages/resume-agent/src/llm/structured-output.ts',
  'packages/resume-agent/src/matching/match.ts',
  'packages/resume-agent/src/prompts.ts',
  'packages/resume-agent/src/validation/evidence.ts',
  'scripts/assistant-eval.mjs',
]

function parseArguments(args) {
  const options = {
    mode: 'fake',
    envFile: undefined,
    output: undefined,
    cases: undefined,
    maxCases: undefined,
    totalModelCalls: GLOBAL_MODEL_CALL_LIMIT,
    perTurnModelCalls: PER_TURN_MODEL_CALL_LIMIT,
    transportRetries: 0,
  }
  const valueOptions = new Set([
    '--mode',
    '--env-file',
    '--out',
    '--cases',
    '--max-cases',
    '--total-model-calls',
    '--per-turn-model-calls',
    '--transport-retries',
  ])

  for (let index = 0; index < args.length; index += 1) {
    const name = args[index]
    if (name === '--help') {
      return { ...options, help: true }
    }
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
      case '--env-file':
        options.envFile = value
        break
      case '--out':
        options.output = value
        break
      case '--cases':
        options.cases = value
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean)
        break
      case '--max-cases':
        options.maxCases = Number(value)
        break
      case '--total-model-calls':
        options.totalModelCalls = Number(value)
        break
      case '--per-turn-model-calls':
        options.perTurnModelCalls = Number(value)
        break
      case '--transport-retries':
        options.transportRetries = Number(value)
        break
    }
  }

  if (options.mode !== 'fake' && options.mode !== 'real') {
    throw new Error('Mode must be fake or real')
  }
  if (options.mode === 'real' && !options.envFile) {
    throw new Error('Real mode requires an explicit --env-file')
  }
  if (options.mode === 'fake' && options.envFile) {
    throw new Error('Fake mode does not load provider credentials')
  }
  if (
    !Number.isSafeInteger(options.totalModelCalls) ||
    options.totalModelCalls < 1 ||
    options.totalModelCalls > GLOBAL_MODEL_CALL_LIMIT ||
    !Number.isSafeInteger(options.perTurnModelCalls) ||
    options.perTurnModelCalls < 1 ||
    options.perTurnModelCalls > PER_TURN_MODEL_CALL_LIMIT ||
    !Number.isSafeInteger(options.transportRetries) ||
    options.transportRetries < 0 ||
    options.transportRetries > 1
  ) {
    throw new Error(
      'Model and transport budgets are outside the supported limits'
    )
  }
  const defaultMaxCases = options.mode === 'real' ? 6 : 8
  options.maxCases ??= defaultMaxCases
  if (
    !Number.isSafeInteger(options.maxCases) ||
    options.maxCases < 1 ||
    options.maxCases > 8
  ) {
    throw new Error('The case limit must be between one and eight')
  }
  if (options.cases && options.cases.length > options.maxCases) {
    throw new Error('The selected cases exceed the configured case limit')
  }
  return options
}

function safeLabel(value, fallback) {
  return /^[A-Za-z0-9._-]{1,100}$/.test(value ?? '') ? value : fallback
}

function loadRealClient(envFile, transportRetries) {
  const envPath = path.resolve(ROOT, envFile)
  let parsed
  try {
    parsed = parseEnv(readFileSync(envPath, 'utf8'))
  } catch {
    throw new Error(
      'The explicitly selected provider environment file cannot be read'
    )
  }

  // Copy only the Provider adapter inputs. Never inherit shell credentials or
  // print the file path, credential values, URL, or raw configuration.
  const providerEnvironment = {
    OPENAI_API_KEY: parsed.OPENAI_API_KEY,
    OPENAI_BASE_URL: parsed.OPENAI_BASE_URL,
    OPENAI_MODEL: parsed.OPENAI_MODEL,
    OPENAI_TIMEOUT_MS: String(OPENAI_CALL_TIMEOUT_MS),
    OPENAI_MAX_RETRIES: String(transportRetries),
  }
  if (!providerEnvironment.OPENAI_API_KEY?.trim()) {
    throw new Error('The explicitly selected environment has no Provider key')
  }
  if (!providerEnvironment.OPENAI_MODEL?.trim()) {
    throw new Error('The explicitly selected environment has no Provider model')
  }
  let endpoint
  try {
    endpoint = new URL(
      providerEnvironment.OPENAI_BASE_URL ?? 'https://api.openai.com/v1'
    )
  } catch {
    throw new Error('The explicitly selected Provider endpoint is invalid')
  }
  if (
    (endpoint.protocol !== 'https:' && endpoint.protocol !== 'http:') ||
    endpoint.username ||
    endpoint.password
  ) {
    throw new Error('The explicitly selected Provider endpoint is invalid')
  }
  const client = createOpenAICompatibleClientFromEnv(providerEnvironment)
  if (!client) throw new Error('The configured Provider client is unavailable')
  return {
    client,
    providerLabel: safeLabel(
      endpoint.hostname.toLowerCase(),
      'custom-provider'
    ),
    modelLabel: safeLabel(providerEnvironment.OPENAI_MODEL, 'custom-model'),
  }
}

function fakeClient(replies) {
  let index = 0
  return {
    async completeJson(request) {
      const response = replies[index]
      index += 1
      if (!response || response.schema !== request.schemaName) {
        const error = new Error(
          'The deterministic evaluation fixture is incomplete'
        )
        error.code = 'assistant_fake_fixture_invalid'
        throw error
      }
      return {
        data: response.data,
        metadata: {
          provider: 'fake',
          model: 'scripted-fixture',
          durationMs: 1,
          attempt: 1,
          usage: { inputTokens: 80, outputTokens: 24 },
        },
      }
    },
  }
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
  const hash = createHash('sha256')
  for (const relativePath of SOURCE_DIGEST_PATHS) {
    hash.update(relativePath, 'utf8')
    hash.update('\0')
    hash.update(readFileSync(path.resolve(ROOT, relativePath)))
    hash.update('\0')
  }
  let dirty = true
  try {
    dirty =
      execFileSync(
        'git',
        ['status', '--porcelain', '--', ...SOURCE_DIGEST_PATHS],
        {
          cwd: ROOT,
          encoding: 'utf8',
          timeout: 5_000,
        }
      ).trim().length > 0
  } catch {
    dirty = true
  }
  return { digest: hash.digest('hex'), dirty }
}

function outputError(code) {
  const error = new Error(code)
  error.code = code
  return error
}

function preflightReportOutput(output, envFile) {
  if (!output) return undefined
  const outputPath = path.resolve(ROOT, output)
  if (envFile && outputPath === path.resolve(ROOT, envFile)) {
    throw outputError('assistant_eval_env_file_overwrite')
  }
  const parentPath = path.dirname(outputPath)
  try {
    mkdirSync(parentPath, { recursive: true })
  } catch {
    throw outputError('assistant_eval_output_directory_unavailable')
  }
  try {
    lstatSync(outputPath)
    throw outputError('assistant_eval_output_exists')
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  try {
    accessSync(parentPath, fsConstants.W_OK | fsConstants.X_OK)
  } catch {
    throw outputError('assistant_eval_output_directory_unavailable')
  }
  return outputPath
}

async function main() {
  let options
  try {
    options = parseArguments(process.argv.slice(2))
  } catch {
    process.stderr.write(
      'Usage: pnpm exec tsx scripts/assistant-eval.mjs --mode fake|real [--env-file PATH] [--cases ID,ID] [--out PATH]\n'
    )
    process.exitCode = 2
    return
  }
  if (options.help) {
    process.stdout.write(
      'Run the isolated synthetic Assistant evaluation. Fake mode is the default; real mode requires an explicit --env-file.\n'
    )
    return
  }

  let outputPath
  try {
    outputPath = preflightReportOutput(options.output, options.envFile)
  } catch (error) {
    const code = safeLabel(error?.code, 'assistant_eval_output_unavailable')
    process.stderr.write(`Assistant evaluation stopped (${code}).\n`)
    process.exitCode = 2
    return
  }

  let llm
  let providerLabel = 'fake'
  let modelLabel = 'scripted-fixture'
  if (options.mode === 'real') {
    const provider = loadRealClient(options.envFile, options.transportRetries)
    llm = provider.client
    providerLabel = provider.providerLabel
    modelLabel = provider.modelLabel
  }

  const selected = selectAssistantEvaluationCases(
    assistantGoalScenarios,
    options.mode,
    options.cases
  ).slice(0, options.maxCases)
  const counters = { startedCalls: 0 }
  const source = sourceSnapshot()
  const report = await runAssistantEvaluation(
    selected,
    async (scenario, limits) => {
      const client =
        options.mode === 'fake' ? fakeClient(scenario.fakeReplies) : llm
      if (!client) throw new Error('The evaluation model client is unavailable')
      let turnStartedCalls = 0
      const guardedClient = {
        async completeJson(request, callOptions) {
          if (
            counters.startedCalls >= options.totalModelCalls ||
            turnStartedCalls >= limits.maxModelCalls
          ) {
            const error = new Error('Evaluation model-call budget exhausted')
            error.code = 'assistant_eval_budget_exhausted'
            throw error
          }
          counters.startedCalls += 1
          turnStartedCalls += 1
          return client.completeJson(request, callOptions)
        },
      }
      try {
        const turn = await runAssistantTurn(scenario.input, {
          llm: guardedClient,
          mode: 'model',
          signal: limits.signal,
          limits: {
            maxTools: limits.maxTools,
            maxDecisions: limits.maxDecisions,
            maxModelCalls: limits.maxModelCalls,
            maxTokens: limits.maxTokens,
            timeoutMs: limits.timeoutMs,
          },
        })
        return {
          turn,
          startedModelCalls: turnStartedCalls,
          usageIncomplete:
            turn.status === 'outcome_unknown' ||
            turn.usage.modelCalls !== turnStartedCalls,
        }
      } catch {
        return {
          turn: null,
          startedModelCalls: turnStartedCalls,
          usageIncomplete: true,
          errorCode: 'assistant_eval_execution_failed',
        }
      }
    },
    {
      evaluationId: `ra029-assistant-${options.mode}`,
      mode: options.mode,
      provider: providerLabel,
      model: modelLabel,
      runtimeRevision: safeRevision(),
      sourceDigest: source.digest,
      gitDirty: source.dirty,
      maxCases: options.maxCases,
      totalModelCallBudget: options.totalModelCalls,
      perTurnModelCallLimit: options.perTurnModelCalls,
      maxTransportAttempts: options.transportRetries,
    }
  )

  const serialized = `${JSON.stringify(report, null, 2)}\n`
  if (outputPath) {
    writeFileSync(outputPath, serialized, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    })
  }
  process.stdout.write(serialized)
  if (report.aggregate.failed > 0 || report.aggregate.skipped > 0) {
    process.exitCode = 1
  }
}

main().catch((error) => {
  const code = safeLabel(error?.code, 'assistant_eval_failed')
  process.stderr.write(`Assistant evaluation stopped (${code}).\n`)
  process.exitCode = 1
})
