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

import { createHash } from 'node:crypto'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

import { AgentError } from '../errors'
import type { AgentEvent } from '../loop'
import {
  assertRecordId,
  HarnessStoreError,
  isMissing,
  RUN_STATUSES,
} from './store'
import type { WorkflowEvent } from './workflow'

/**
 * H4: structured telemetry that is safe to keep on disk.
 *
 * The contract is closed and content-free on purpose: an event carries ids,
 * names, counts, statuses and digests — never prompts, messages, tool
 * arguments, observations, resume text or raw model output. The adapters at the
 * bottom of this file are the only bridge from loop/workflow events to
 * telemetry, and they project each field by hand.
 */

export const TELEMETRY_VERSION = 1
export const DEFAULT_SAMPLE_RATE = 1
/** Longer strings are cut: a name is a name, not a document. */
export const MAX_TELEMETRY_TEXT = 120

/**
 * Kept in lockstep with `WORKFLOW_STATUSES` in `workflow.ts`. Importing that
 * module here would create a runtime cycle (it imports this one for its
 * adapters); `workflow.ts` still refuses a status this schema does not know,
 * because its `record.status` must be assignable to `workflow_finished`.
 */
const workflowStatuses = [
  'running',
  'awaiting_approval',
  'completed',
  'failed',
  'rejected',
  'cancelled',
] as const

/** A length plus a one-way fingerprint: enough to correlate, not to read. */
export interface TextProbe {
  chars: number
  digest: string
}

const textProbeSchema = z.object({
  chars: z.number().int().nonnegative(),
  digest: z.string().min(1),
})

const stepKindSchema = z.enum(['final', 'tools'])
const runStatusSchema = z.enum(RUN_STATUSES)
const workflowStatusSchema = z.enum(workflowStatuses)

const runStartedSchema = z.object({
  goal: textProbeSchema,
  maxSteps: z.number().int().nonnegative(),
  maxToolCalls: z.number().int().nonnegative(),
  resumed: z.boolean(),
})

const stepCompletedSchema = z.object({
  step: z.number().int().positive(),
  kind: stepKindSchema,
  tools: z.array(z.string()),
})

const toolCompletedSchema = z.object({
  name: z.string(),
  ok: z.boolean(),
  preview: textProbeSchema,
})

const runFinishedSchema = z.object({
  status: runStatusSchema,
  steps: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(),
  messages: z.number().int().nonnegative(),
})

const workflowStartedSchema = z.object({
  workflow: z.string(),
  stages: z.number().int().nonnegative(),
  resumed: z.boolean(),
})

const stageStartedSchema = z.object({
  stage: z.string(),
  step: z.number().int().positive(),
})

const stageCompletedSchema = z.object({
  stage: z.string(),
  step: z.number().int().positive(),
  completed: z.number().int().nonnegative(),
})

const stagePausedSchema = z.object({
  stage: z.string(),
  step: z.number().int().positive(),
  requestId: z.string(),
  action: z.string(),
})

const stageRejectedSchema = stagePausedSchema.extend({
  reasonChars: z.number().int().nonnegative(),
})

const stageFailedSchema = z.object({
  stage: z.string(),
  step: z.number().int().positive(),
  error: textProbeSchema,
})

const workflowFinishedSchema = z.object({
  status: workflowStatusSchema,
  stages: z.number().int().nonnegative(),
})

/**
 * The event contract. Parsing with this schema also strips unknown keys, so a
 * field nobody declared here never reaches the file.
 */
export const telemetryEventSchema = z.discriminatedUnion('type', [
  z.object({
    version: z.literal(TELEMETRY_VERSION),
    runId: z.string().min(1),
    type: z.literal('run_started'),
    at: z.string().min(1),
    fields: runStartedSchema,
  }),
  z.object({
    version: z.literal(TELEMETRY_VERSION),
    runId: z.string().min(1),
    type: z.literal('step_completed'),
    at: z.string().min(1),
    fields: stepCompletedSchema,
  }),
  z.object({
    version: z.literal(TELEMETRY_VERSION),
    runId: z.string().min(1),
    type: z.literal('tool_completed'),
    at: z.string().min(1),
    fields: toolCompletedSchema,
  }),
  z.object({
    version: z.literal(TELEMETRY_VERSION),
    runId: z.string().min(1),
    type: z.literal('run_finished'),
    at: z.string().min(1),
    fields: runFinishedSchema,
  }),
  z.object({
    version: z.literal(TELEMETRY_VERSION),
    runId: z.string().min(1),
    type: z.literal('workflow_started'),
    at: z.string().min(1),
    fields: workflowStartedSchema,
  }),
  z.object({
    version: z.literal(TELEMETRY_VERSION),
    runId: z.string().min(1),
    type: z.literal('stage_started'),
    at: z.string().min(1),
    fields: stageStartedSchema,
  }),
  z.object({
    version: z.literal(TELEMETRY_VERSION),
    runId: z.string().min(1),
    type: z.literal('stage_completed'),
    at: z.string().min(1),
    fields: stageCompletedSchema,
  }),
  z.object({
    version: z.literal(TELEMETRY_VERSION),
    runId: z.string().min(1),
    type: z.literal('stage_paused'),
    at: z.string().min(1),
    fields: stagePausedSchema,
  }),
  z.object({
    version: z.literal(TELEMETRY_VERSION),
    runId: z.string().min(1),
    type: z.literal('stage_rejected'),
    at: z.string().min(1),
    fields: stageRejectedSchema,
  }),
  z.object({
    version: z.literal(TELEMETRY_VERSION),
    runId: z.string().min(1),
    type: z.literal('stage_failed'),
    at: z.string().min(1),
    fields: stageFailedSchema,
  }),
  z.object({
    version: z.literal(TELEMETRY_VERSION),
    runId: z.string().min(1),
    type: z.literal('workflow_finished'),
    at: z.string().min(1),
    fields: workflowFinishedSchema,
  }),
])

export type TelemetryEvent = z.infer<typeof telemetryEventSchema>
export type TelemetryEventType = TelemetryEvent['type']
export type TelemetryFields<T extends TelemetryEventType> = Extract<
  TelemetryEvent,
  { type: T }
>['fields']

/* -------------------------------------------------------------------------- */
/* Redaction                                                                   */
/* -------------------------------------------------------------------------- */

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi
const API_KEY_PATTERN = /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}/g
const SECRET_PAIR_PATTERN =
  /\b(api[_-]?key|token|secret|password)\s*[:=]\s*[^\s,;]+/gi

/**
 * Defense in depth for the few string fields the contract does allow (names,
 * stages, actions). It is not the main guarantee: the main guarantee is that
 * the contract has nowhere to put a prompt or an observation.
 */
export function redactText(text: string): string {
  const masked = text
    .replace(BEARER_PATTERN, 'Bearer [redacted]')
    .replace(API_KEY_PATTERN, '[redacted-key]')
    .replace(
      SECRET_PAIR_PATTERN,
      (_match, name: string) => `${name}=[redacted]`
    )
    .replace(EMAIL_PATTERN, '[redacted-email]')
  return masked.length > MAX_TELEMETRY_TEXT
    ? `${masked.slice(0, MAX_TELEMETRY_TEXT)}…`
    : masked
}

/** Apply `redactText` to every string, however deeply it is nested. */
export function redactFields(value: unknown): unknown {
  if (typeof value === 'string') return redactText(value)
  if (Array.isArray(value)) return value.map(redactFields)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, redactFields(child)])
    )
  }
  return value
}

/**
 * Replace any text with its length and a short digest. The same text always
 * yields the same digest, so events can be correlated without storing a word
 * of the text itself.
 */
export function probeText(text: string): TextProbe {
  return {
    chars: text.length,
    digest: `sha256:${createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16)}`,
  }
}

/* -------------------------------------------------------------------------- */
/* Storage                                                                     */
/* -------------------------------------------------------------------------- */

export interface TelemetryStore {
  /** Append one event; the format is a log, so callers never rewrite it. */
  append(runId: string, event: TelemetryEvent): Promise<void>
  /** Throws `HarnessStoreError` when the timeline is missing or unreadable. */
  read(runId: string): Promise<TelemetryEvent[]>
}

/**
 * One JSONL file per run. Unlike the H1–H3 snapshots this is a log: it is
 * appended line by line, and a crash can tear the last line. Reading therefore
 * drops a broken *final* line and keeps reporting a broken one in the middle.
 */
export class FileTelemetryStore implements TelemetryStore {
  readonly #directory: string

  constructor(directory: string) {
    this.#directory = directory
  }

  async append(runId: string, event: TelemetryEvent): Promise<void> {
    assertRecordId(runId)
    await mkdir(this.#directory, { recursive: true })
    await appendFile(
      join(this.#directory, `${runId}.ndjson`),
      `${JSON.stringify(event)}\n`,
      'utf8'
    )
  }

  async read(runId: string): Promise<TelemetryEvent[]> {
    assertRecordId(runId)
    let raw: string
    try {
      raw = await readFile(join(this.#directory, `${runId}.ndjson`), 'utf8')
    } catch (error) {
      if (isMissing(error)) {
        throw new HarnessStoreError(
          'run_not_found',
          `No saved telemetry: ${runId}`
        )
      }
      throw error
    }

    const lines = raw.split('\n').filter((line) => line.length > 0)
    const events: TelemetryEvent[] = []
    for (const [index, line] of lines.entries()) {
      const isLast = index === lines.length - 1
      const event = parseLine(line, runId, index + 1, isLast)
      if (event === null) continue
      if (event.runId !== runId) {
        throw new HarnessStoreError(
          'run_corrupt',
          `Saved telemetry line ${index + 1} belongs to another run: ${runId}`
        )
      }
      events.push(event)
    }
    return events
  }
}

/** `null` means "torn final append", which a log may simply lose. */
function parseLine(
  line: string,
  runId: string,
  lineNumber: number,
  isLast: boolean
): TelemetryEvent | null {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    if (isLast) return null
    throw new HarnessStoreError(
      'telemetry_corrupt',
      `Saved telemetry line ${lineNumber} is not valid JSON: ${runId}`
    )
  }

  const version =
    value !== null && typeof value === 'object'
      ? (value as { version?: unknown }).version
      : undefined
  if (typeof version !== 'number') {
    throw new HarnessStoreError(
      'telemetry_corrupt',
      `Saved telemetry line ${lineNumber} has no version: ${runId}`
    )
  }
  if (version !== TELEMETRY_VERSION) {
    throw new HarnessStoreError(
      'run_incompatible',
      `Saved telemetry version ${version} is not supported (expected ${TELEMETRY_VERSION}): ${runId}`
    )
  }

  const event = telemetryEventSchema.safeParse(value)
  if (!event.success) {
    throw new HarnessStoreError(
      'telemetry_corrupt',
      `Saved telemetry line ${lineNumber} does not match the event schema: ${runId}`
    )
  }
  return event.data
}

/* -------------------------------------------------------------------------- */
/* Recorder                                                                    */
/* -------------------------------------------------------------------------- */

export interface TelemetryRecorderOptions {
  store: TelemetryStore
  runId: string
  /** Only `step_completed` and `tool_completed` are ever sampled out. */
  sampleRate?: number
  now?: () => Date
  /** Injected so a test can make sampling deterministic. */
  random?: () => number
}

const SAMPLEABLE_EVENTS: ReadonlySet<TelemetryEventType> = new Set([
  'step_completed',
  'tool_completed',
])

/**
 * The write side of the contract. `record` never awaits and never throws for a
 * storage problem: a broken log must not end the task it is describing. Writes
 * are serialised so the file keeps the order the recorder saw.
 */
export class TelemetryRecorder {
  readonly #store: TelemetryStore
  readonly #runId: string
  readonly #sampleRate: number
  readonly #now: () => Date
  readonly #random: () => number
  #tail: Promise<void> = Promise.resolve()
  #failure: unknown = undefined
  #accepted = 0
  #dropped = 0

  constructor(options: TelemetryRecorderOptions) {
    assertRecordId(options.runId)
    const sampleRate = options.sampleRate ?? DEFAULT_SAMPLE_RATE
    if (!Number.isFinite(sampleRate) || sampleRate < 0 || sampleRate > 1) {
      throw new AgentError(
        'config',
        `sampleRate must be between 0 and 1, got ${sampleRate}.`
      )
    }
    this.#store = options.store
    this.#runId = options.runId
    this.#sampleRate = sampleRate
    this.#now = options.now ?? (() => new Date())
    this.#random = options.random ?? Math.random
  }

  /** Events that reached the store's queue. */
  get accepted(): number {
    return this.#accepted
  }

  /** Events sampling threw away. */
  get dropped(): number {
    return this.#dropped
  }

  record<T extends TelemetryEventType>(
    type: T,
    fields: TelemetryFields<T>
  ): void {
    if (!this.#keep(type)) {
      this.#dropped += 1
      return
    }

    const event = telemetryEventSchema.parse({
      version: TELEMETRY_VERSION,
      runId: this.#runId,
      type,
      at: this.#now().toISOString(),
      fields: redactFields(fields),
    })
    this.#accepted += 1
    this.#tail = this.#tail
      .then(() => this.#store.append(this.#runId, event))
      .catch((error: unknown) => {
        this.#failure ??= error
      })
  }

  /**
   * Wait for queued writes, then surface the first storage failure (if any).
   * The caller flushes: a run should not wait for its log.
   */
  async flush(): Promise<void> {
    await this.#tail
    const failure = this.#failure
    this.#failure = undefined
    if (failure !== undefined) throw failure
  }

  #keep(type: TelemetryEventType): boolean {
    if (!SAMPLEABLE_EVENTS.has(type)) return true
    if (this.#sampleRate >= 1) return true
    if (this.#sampleRate <= 0) return false
    return this.#random() < this.#sampleRate
  }
}

/* -------------------------------------------------------------------------- */
/* Replay                                                                      */
/* -------------------------------------------------------------------------- */

export interface ToolUsage {
  name: string
  calls: number
  failures: number
}

/** What happened, rebuilt from the log alone — no task is re-executed. */
export interface TelemetryTimeline {
  runId: string
  events: number
  startedAt: string
  updatedAt: string
  /** Starts that continued an earlier process. */
  restarts: number
  steps: number
  toolCalls: number
  tools: ToolUsage[]
  stages: string[]
  pauses: number
  rejections: number
  stageFailures: number
  status?: string
  finished: boolean
}

/**
 * Fold events in file order. Timestamps are deliberately not used for sorting:
 * a second process can share a millisecond, and a clock can move backwards, but
 * the append order is the causal order.
 */
export function replayTelemetry(
  events: readonly TelemetryEvent[],
  onEvent?: (event: TelemetryEvent) => void
): TelemetryTimeline {
  const first = events[0]
  if (first === undefined) {
    throw new Error('Cannot replay an empty telemetry timeline.')
  }

  const tools = new Map<string, ToolUsage>()
  const stages: string[] = []
  let restarts = 0
  let steps = 0
  let reportedToolCalls: number | undefined
  let pauses = 0
  let rejections = 0
  let stageFailures = 0
  let status: string | undefined
  let finished = false
  let updatedAt = first.at

  for (const event of events) {
    if (event.runId !== first.runId) {
      throw new Error(
        `Telemetry events belong to different runs: ${first.runId}, ${event.runId}`
      )
    }
    updatedAt = event.at
    onEvent?.(event)

    switch (event.type) {
      case 'run_started':
      case 'workflow_started':
        if (event.fields.resumed) restarts += 1
        break
      case 'step_completed':
        steps = Math.max(steps, event.fields.step)
        break
      case 'tool_completed': {
        const usage = tools.get(event.fields.name) ?? {
          name: event.fields.name,
          calls: 0,
          failures: 0,
        }
        usage.calls += 1
        if (!event.fields.ok) usage.failures += 1
        tools.set(event.fields.name, usage)
        break
      }
      case 'run_finished':
        steps = Math.max(steps, event.fields.steps)
        reportedToolCalls = event.fields.toolCalls
        status = event.fields.status
        finished = true
        break
      case 'stage_started':
        break
      case 'stage_completed':
        stages.push(event.fields.stage)
        break
      case 'stage_paused':
        pauses += 1
        break
      case 'stage_rejected':
        rejections += 1
        break
      case 'stage_failed':
        stageFailures += 1
        break
      case 'workflow_finished':
        status = event.fields.status
        finished = true
        break
    }
  }

  const toolCalls =
    reportedToolCalls ??
    [...tools.values()].reduce((total, usage) => total + usage.calls, 0)

  return {
    runId: first.runId,
    events: events.length,
    startedAt: first.at,
    updatedAt,
    restarts,
    steps,
    toolCalls,
    tools: [...tools.values()],
    stages,
    pauses,
    rejections,
    stageFailures,
    status,
    finished,
  }
}

/* -------------------------------------------------------------------------- */
/* Adapters: loop / workflow events -> telemetry                                */
/* -------------------------------------------------------------------------- */

/**
 * Project loop events onto the telemetry contract. `stop` is intentionally not
 * mapped: the run harness knows whether a run failed or was cancelled, and it
 * writes the single authoritative `run_finished` itself.
 */
export function attachAgentTelemetry(
  recorder: TelemetryRecorder
): (event: AgentEvent) => void {
  return (event) => {
    if (event.type === 'model_reply') {
      recorder.record('step_completed', {
        step: event.step,
        kind: event.kind,
        tools: event.toolCalls,
      })
      return
    }
    if (event.type === 'tool_result') {
      recorder.record('tool_completed', {
        name: event.name,
        ok: event.ok,
        preview: probeText(event.preview),
      })
    }
  }
}

/** Project workflow events; `completed` is written by the runner with a status. */
export function attachWorkflowTelemetry(
  recorder: TelemetryRecorder
): (event: WorkflowEvent) => void {
  return (event) => {
    switch (event.type) {
      case 'stage_start':
        recorder.record('stage_started', {
          stage: event.stage,
          step: event.step,
        })
        return
      case 'stage_done':
        recorder.record('stage_completed', {
          stage: event.stage,
          step: event.step,
          completed: event.completed,
        })
        return
      case 'stage_paused':
        recorder.record('stage_paused', {
          stage: event.stage,
          step: event.step,
          requestId: event.requestId,
          action: event.action,
        })
        return
      case 'stage_rejected':
        recorder.record('stage_rejected', {
          stage: event.stage,
          step: event.step,
          requestId: event.requestId,
          action: event.action,
          reasonChars: event.reason?.length ?? 0,
        })
        return
      case 'stage_failed':
        recorder.record('stage_failed', {
          stage: event.stage,
          step: event.step,
          error: probeText(event.error),
        })
        return
      case 'completed':
        return
    }
  }
}
