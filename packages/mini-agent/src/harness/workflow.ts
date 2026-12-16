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

import { randomUUID } from 'node:crypto'
import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

import { AgentError } from '../errors'
import type { ApprovalGate, ApprovalRecord } from './approval'
import {
  ApprovalPendingError,
  ApprovalRejectedError,
  approvalRequestId,
} from './approval'
import {
  assertRecordId,
  HarnessStoreError,
  isMissing,
  readJsonAtomically,
  recordExists,
  writeJsonAtomically,
} from './store'
import type { TelemetryRecorder } from './telemetry'
import { attachWorkflowTelemetry } from './telemetry'

/**
 * H2: a workflow is a named, ordered list of stages. The runner persists the
 * completed stages and a ledger of finished side effects, so a failed stage can
 * be retried without repeating the work that already happened.
 *
 * H3 adds approval gates: a stage effect can require a human decision, in which
 * case the run pauses as `awaiting_approval` and resumes once the gate has a
 * decision. An approved effect is ledgered exactly like an unguarded one.
 */

export const WORKFLOW_RECORD_VERSION = 1

export const WORKFLOW_STATUSES = [
  'running',
  'awaiting_approval',
  'completed',
  'failed',
  'rejected',
  'cancelled',
] as const

export type WorkflowStatus = (typeof WORKFLOW_STATUSES)[number]

/** Workflow state must survive a JSON round-trip; that is the whole point. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue }

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ])
)

const workflowRecordSchema = z.object({
  runId: z.string().min(1),
  workflow: z.string().min(1),
  status: z.enum(WORKFLOW_STATUSES),
  completed: z.array(z.string()),
  stage: z.string().optional(),
  approval: z
    .object({ requestId: z.string().min(1), action: z.string().min(1) })
    .optional(),
  state: jsonValueSchema,
  effects: z.record(z.string(), jsonValueSchema),
  error: z.string().optional(),
  updatedAt: z.string().min(1),
  version: z.number().int().positive(),
})

export type WorkflowRecord = z.infer<typeof workflowRecordSchema>

/** What `list` returns: enough to pick a run without loading its state. */
export interface WorkflowSummary {
  runId: string
  workflow: string
  status: WorkflowStatus
  completed: number
  updatedAt: string
}

export interface WorkflowStore {
  save(record: WorkflowRecord): Promise<void>
  load(runId: string): Promise<WorkflowRecord>
  list(): Promise<WorkflowSummary[]>
}

export class FileWorkflowStore implements WorkflowStore {
  readonly #directory: string

  constructor(directory: string) {
    this.#directory = directory
  }

  async save(record: WorkflowRecord): Promise<void> {
    assertRecordId(record.runId)
    await mkdir(this.#directory, { recursive: true })
    await writeJsonAtomically(
      join(this.#directory, `${record.runId}.json`),
      record
    )
  }

  async load(runId: string): Promise<WorkflowRecord> {
    assertRecordId(runId)
    return this.#read(join(this.#directory, `${runId}.json`), runId)
  }

  async list(): Promise<WorkflowSummary[]> {
    let names: string[]
    try {
      names = await readdir(this.#directory)
    } catch (error) {
      if (isMissing(error)) return []
      throw error
    }

    const summaries = await Promise.all(
      names
        .filter((name) => name.endsWith('.json'))
        .map(async (name) => {
          const runId = name.slice(0, -'.json'.length)
          return summarize(await this.#read(join(this.#directory, name), runId))
        })
    )
    return summaries.sort((left, right) =>
      right.updatedAt.localeCompare(left.updatedAt)
    )
  }

  async #read(file: string, runId: string): Promise<WorkflowRecord> {
    const parsed = await readJsonAtomically(file, runId, 'workflow run')

    const record = workflowRecordSchema.safeParse(parsed)
    if (!record.success) {
      throw new HarnessStoreError(
        'run_corrupt',
        `Saved workflow run does not match the record schema: ${runId}`
      )
    }
    if (record.data.runId !== runId) {
      throw new HarnessStoreError(
        'run_corrupt',
        `Saved workflow run id does not match its file name: ${runId}`
      )
    }
    if (record.data.version !== WORKFLOW_RECORD_VERSION) {
      throw new HarnessStoreError(
        'run_incompatible',
        `Saved workflow version ${record.data.version} is not supported (expected ${WORKFLOW_RECORD_VERSION}): ${runId}`
      )
    }
    return record.data
  }
}

function summarize(record: WorkflowRecord): WorkflowSummary {
  return {
    runId: record.runId,
    workflow: record.workflow,
    status: record.status,
    completed: record.completed.length,
    updatedAt: record.updatedAt,
  }
}

/* -------------------------------------------------------------------------- */
/* Definition and runner                                                       */
/* -------------------------------------------------------------------------- */

export interface WorkflowStageContext<S extends JsonValue> {
  readonly state: S
  /**
   * Run a side effect at most once per workflow run. On retry the recorded
   * result is returned instead of calling `run` again.
   */
  effect: <T extends JsonValue>(
    key: string,
    run: () => T | Promise<T>
  ) => Promise<T>
  /**
   * A side effect that needs a human decision first. While the request is
   * pending the run pauses; once approved the effect runs and is ledgered like
   * `effect`. Requires `gate` on the options.
   */
  gatedEffect: <T extends JsonValue>(
    key: string,
    detail: string,
    run: () => T | Promise<T>
  ) => Promise<T>
}

export interface WorkflowStage<S extends JsonValue> {
  name: string
  run: (context: WorkflowStageContext<S>) => S | Promise<S>
}

export interface WorkflowDefinition<S extends JsonValue> {
  name: string
  stages: readonly WorkflowStage<S>[]
}

export type WorkflowEvent =
  | { type: 'stage_start'; stage: string; step: number }
  | { type: 'stage_done'; stage: string; step: number; completed: number }
  | {
      type: 'stage_paused'
      stage: string
      step: number
      requestId: string
      action: string
    }
  | {
      type: 'stage_rejected'
      stage: string
      step: number
      requestId: string
      action: string
      reason?: string
    }
  | { type: 'stage_failed'; stage: string; step: number; error: string }
  | { type: 'completed'; stages: number }

export interface StartWorkflowOptions<S extends JsonValue> {
  store: WorkflowStore
  /** The first stage receives this value; later stages receive their outputs. */
  initialState: S
  /** Reuse a caller-chosen id; an existing run is never overwritten. */
  runId?: string
  /** Required only by stages that call `gatedEffect`. */
  gate?: ApprovalGate
  signal?: AbortSignal
  onEvent?: (event: WorkflowEvent) => void
  /** H4: write a content-free timeline beside the workflow record. */
  telemetry?: TelemetryRecorder
}

export interface ResumeWorkflowOptions {
  store: WorkflowStore
  /** Required only by stages that call `gatedEffect`. */
  gate?: ApprovalGate
  signal?: AbortSignal
  onEvent?: (event: WorkflowEvent) => void
  /** H4: write a content-free timeline beside the workflow record. */
  telemetry?: TelemetryRecorder
}

export async function runWorkflow<S extends JsonValue>(
  definition: WorkflowDefinition<S>,
  options: StartWorkflowOptions<S>
): Promise<WorkflowRecord> {
  validateDefinition(definition)
  const runId = options.runId ?? randomUUID()
  if (
    options.runId !== undefined &&
    (await recordExists(options.store, runId))
  ) {
    throw new HarnessStoreError(
      'run_exists',
      `A workflow run with this id already exists: ${runId}`
    )
  }

  const record: WorkflowRecord = {
    runId,
    workflow: definition.name,
    status: 'running',
    completed: [],
    state: options.initialState,
    effects: {},
    updatedAt: new Date().toISOString(),
    version: WORKFLOW_RECORD_VERSION,
  }
  // Save before the first stage: a crash at the very start must not lose the
  // workflow name or its initial state.
  await options.store.save(record)
  options.telemetry?.record('workflow_started', {
    workflow: definition.name,
    stages: definition.stages.length,
    resumed: false,
  })
  return execute(definition, record, options)
}

/**
 * Continue a saved workflow. Completed workflows are returned unchanged, so
 * retrying a request cannot run a stage twice.
 */
export async function resumeWorkflow<S extends JsonValue>(
  runId: string,
  definition: WorkflowDefinition<S>,
  options: ResumeWorkflowOptions
): Promise<WorkflowRecord> {
  validateDefinition(definition)
  const record = await options.store.load(runId)
  if (record.status === 'completed') return record

  if (record.workflow !== definition.name) {
    throw new HarnessStoreError(
      'run_incompatible',
      `Saved workflow is "${record.workflow}", not "${definition.name}": ${runId}`
    )
  }

  // Stages are linear, so the saved progress must be exactly a prefix of the
  // definition. A resumed run then threads state along the same order.
  const expected = definition.stages
    .slice(0, record.completed.length)
    .map((stage) => stage.name)
  const matches =
    expected.length === record.completed.length &&
    expected.every((name, index) => name === record.completed[index])
  if (!matches) {
    throw new HarnessStoreError(
      'run_incompatible',
      `Saved workflow stages do not match the definition: ${runId}`
    )
  }
  // A paused or rejected run cannot make progress without its gate. Refusing
  // here keeps the record intact instead of downgrading it to `failed`.
  if (
    options.gate === undefined &&
    (record.status === 'awaiting_approval' || record.status === 'rejected')
  ) {
    throw new Error(
      `Saved workflow needs its ApprovalGate to resume (${record.status}): ${runId}`
    )
  }

  options.telemetry?.record('workflow_started', {
    workflow: definition.name,
    stages: definition.stages.length,
    resumed: true,
  })
  return execute(definition, record, options)
}

async function execute<S extends JsonValue>(
  definition: WorkflowDefinition<S>,
  record: WorkflowRecord,
  options: ResumeWorkflowOptions
): Promise<WorkflowRecord> {
  const persist = async (): Promise<void> => {
    record.updatedAt = new Date().toISOString()
    await options.store.save(record)
  }

  const telemetry = options.telemetry
  const workflowTelemetry =
    telemetry === undefined ? undefined : attachWorkflowTelemetry(telemetry)
  const emit = (event: WorkflowEvent): void => {
    try {
      workflowTelemetry?.(event)
      options.onEvent?.(event)
    } catch {
      // Observers are diagnostics: a broken listener must not kill the run.
    }
  }
  const finish = (): void => {
    telemetry?.record('workflow_finished', {
      status: record.status,
      stages: record.completed.length,
    })
  }

  const completed = new Set(record.completed)

  for (const [index, stage] of definition.stages.entries()) {
    if (completed.has(stage.name)) continue
    if (options.signal?.aborted) {
      record.status = 'cancelled'
      record.stage = undefined
      record.error = undefined
      await persist()
      finish()
      throw new AgentError('cancelled', 'Workflow cancelled.')
    }

    record.status = 'running'
    record.stage = stage.name
    record.error = undefined
    record.approval = undefined
    await persist()
    emit({ type: 'stage_start', stage: stage.name, step: index + 1 })

    try {
      const state = await stage.run({
        state: record.state as S,
        effect: createEffect<S>(record, stage.name, persist),
        gatedEffect: createGatedEffect<S>(
          record,
          stage.name,
          persist,
          options.gate
        ),
      })
      record.state = state
      record.completed.push(stage.name)
      record.stage = undefined
      completed.add(stage.name)
      await persist()
      emit({
        type: 'stage_done',
        stage: stage.name,
        step: index + 1,
        completed: record.completed.length,
      })
    } catch (error) {
      if (error instanceof ApprovalPendingError) {
        const request = error.request
        record.status = 'awaiting_approval'
        record.stage = stage.name
        record.approval = {
          requestId: request.requestId,
          action: request.action,
        }
        record.error = undefined
        await persist()
        emit({
          type: 'stage_paused',
          stage: stage.name,
          step: index + 1,
          requestId: request.requestId,
          action: request.action,
        })
        finish()
        return record
      }

      if (error instanceof ApprovalRejectedError) {
        const request = error.request
        record.status = 'rejected'
        record.stage = stage.name
        record.approval = {
          requestId: request.requestId,
          action: request.action,
        }
        record.error = safeMessage(error)
        await persist()
        emit({
          type: 'stage_rejected',
          stage: stage.name,
          step: index + 1,
          requestId: request.requestId,
          action: request.action,
          reason: request.reason,
        })
        finish()
        return record
      }

      const cancelled =
        error instanceof AgentError && error.code === 'cancelled'
      record.status = cancelled ? 'cancelled' : 'failed'
      record.stage = stage.name
      record.error = safeMessage(error)
      try {
        await persist()
      } catch {
        // The original failure is the useful one; the last good snapshot stays
        // as it was and can still be resumed.
      }
      emit({
        type: 'stage_failed',
        stage: stage.name,
        step: index + 1,
        error: record.error,
      })
      finish()
      throw error
    }
  }

  record.status = 'completed'
  record.stage = undefined
  record.error = undefined
  await persist()
  emit({ type: 'completed', stages: record.completed.length })
  finish()
  return record
}

/**
 * The effect ledger. Keys are namespaced by stage so two stages can reuse a
 * name. The result is persisted before the stage continues; if the process
 * dies between the effect and that write, a retry repeats the effect — this
 * harness is at-least-once, not exactly-once.
 */
function createEffect<S extends JsonValue>(
  record: WorkflowRecord,
  stage: string,
  persist: () => Promise<void>
): WorkflowStageContext<S>['effect'] {
  return <T extends JsonValue>(
    key: string,
    run: () => T | Promise<T>
  ): Promise<T> => runEffect(record, stage, persist, key, run)
}

/**
 * Ask the gate, then run the effect. The gate's `request` is idempotent, so a
 * resumed stage re-asks the same question and gets the same answer back.
 * Without a gate the workflow fails closed: asking for approval but running
 * unchecked is never the safe default.
 */
function createGatedEffect<S extends JsonValue>(
  record: WorkflowRecord,
  stage: string,
  persist: () => Promise<void>,
  gate: ApprovalGate | undefined
): WorkflowStageContext<S>['gatedEffect'] {
  return async <T extends JsonValue>(
    key: string,
    detail: string,
    run: () => T | Promise<T>
  ): Promise<T> => {
    if (gate === undefined) {
      throw new Error(
        `Effect "${stage}:${key}" requires approval, but no ApprovalGate was provided.`
      )
    }
    if (Object.hasOwn(record.effects, `${stage}:${key}`)) {
      return runEffect(record, stage, persist, key, run)
    }

    const request: ApprovalRecord = await gate.request({
      requestId: approvalRequestId(record.runId, stage, key),
      runId: record.runId,
      action: key,
      detail,
      createdAt: new Date().toISOString(),
    })
    if (request.status === 'rejected') {
      throw new ApprovalRejectedError(request)
    }
    if (request.status === 'pending') {
      throw new ApprovalPendingError(request)
    }

    // Persist the authorization itself: a finished run then shows which
    // approval let this effect happen, not just that it happened.
    record.approval = {
      requestId: request.requestId,
      action: request.action,
    }
    await persist()
    return runEffect(record, stage, persist, key, run)
  }
}

async function runEffect<T extends JsonValue>(
  record: WorkflowRecord,
  stage: string,
  persist: () => Promise<void>,
  key: string,
  run: () => T | Promise<T>
): Promise<T> {
  const fullKey = `${stage}:${key}`
  if (Object.hasOwn(record.effects, fullKey)) {
    return record.effects[fullKey] as T
  }

  const value = await run()
  record.effects[fullKey] = value
  await persist()
  return value
}

function validateDefinition<S extends JsonValue>(
  definition: WorkflowDefinition<S>
): void {
  if (definition.name.trim().length === 0) {
    throw new Error('A workflow needs a name.')
  }
  const names = new Set<string>()
  for (const stage of definition.stages) {
    if (stage.name.trim().length === 0) {
      throw new Error('A workflow stage needs a name.')
    }
    if (names.has(stage.name)) {
      throw new Error(`Duplicate workflow stage: ${stage.name}`)
    }
    names.add(stage.name)
  }
}

function safeMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
