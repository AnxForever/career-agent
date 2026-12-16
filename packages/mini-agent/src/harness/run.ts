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

import { AgentError } from '../errors'
import type { AgentOptions } from '../loop'
import { DEFAULT_MAX_STEPS, DEFAULT_MAX_TOOL_CALLS, runAgent } from '../loop'
import type { RunRecord, RunStore } from './store'
import { HarnessStoreError, RUN_RECORD_VERSION, recordExists } from './store'
import type { TelemetryRecorder } from './telemetry'
import { attachAgentTelemetry, probeText } from './telemetry'

/**
 * H1: the run harness. The loop reports its state after every transcript
 * change; this module persists that state and can restart a process that died
 * in the middle. Storage is injected, so a test can simulate a crash by
 * failing `save`.
 */

export interface StartRunOptions
  extends Omit<AgentOptions, 'history' | 'resume' | 'onCheckpoint'> {
  store: RunStore
  /** Reuse a caller-chosen id; an existing run is never overwritten. */
  runId?: string
  /** H4: write a content-free timeline beside the snapshot. */
  telemetry?: TelemetryRecorder
}

export interface ResumeRunOptions
  extends Omit<AgentOptions, 'history' | 'resume' | 'onCheckpoint'> {
  store: RunStore
  /** H4: write a content-free timeline beside the snapshot. */
  telemetry?: TelemetryRecorder
}

/** Start a new run and keep a durable snapshot after every state change. */
export async function runWithCheckpoint(
  goal: string,
  options: StartRunOptions
): Promise<RunRecord> {
  const runId = options.runId ?? randomUUID()
  if (
    options.runId !== undefined &&
    (await recordExists(options.store, runId))
  ) {
    throw new HarnessStoreError(
      'run_exists',
      `A run with this id already exists: ${runId}`
    )
  }

  const record: RunRecord = {
    runId,
    goal,
    messages: [],
    steps: 0,
    toolCalls: 0,
    status: 'running',
    updatedAt: new Date().toISOString(),
    version: RUN_RECORD_VERSION,
  }
  return execute(record, options)
}

/**
 * Continue a saved run. Completed runs are returned unchanged, so retrying a
 * request cannot answer twice.
 */
export async function resumeRun(
  runId: string,
  options: ResumeRunOptions
): Promise<RunRecord> {
  const record = await options.store.load(runId)
  if (record.status === 'completed') return record

  // A snapshot with no messages means the crash landed before the first
  // checkpoint; start that run over from its goal.
  const resume =
    record.messages.length > 0
      ? {
          messages: record.messages,
          steps: record.steps,
          toolCalls: record.toolCalls,
        }
      : undefined

  return execute(record, options, resume, true)
}

async function execute(
  record: RunRecord,
  options: ResumeRunOptions,
  resume?: AgentOptions['resume'],
  resumed = false
): Promise<RunRecord> {
  const persist = async (patch: Partial<RunRecord>): Promise<void> => {
    Object.assign(record, patch)
    record.updatedAt = new Date().toISOString()
    await options.store.save(record)
  }

  // H4: the timeline is written by the harness, not the loop. The loop emits
  // one `stop` event per attempt; only the harness knows whether the attempt
  // ended in a failure or a cancellation, so it owns `run_finished`.
  const telemetry = options.telemetry
  const agentTelemetry =
    telemetry === undefined ? undefined : attachAgentTelemetry(telemetry)
  telemetry?.record('run_started', {
    goal: probeText(record.goal),
    maxSteps: options.maxSteps ?? DEFAULT_MAX_STEPS,
    maxToolCalls: options.maxToolCalls ?? DEFAULT_MAX_TOOL_CALLS,
    resumed,
  })

  const finish = (result: {
    status: RunRecord['status']
    steps: number
    toolCalls: number
    messages: number
  }): void => {
    // Queued, not awaited: a broken log must not fail the task it describes.
    // The caller flushes before it exits.
    telemetry?.record('run_finished', result)
  }

  try {
    const result = await runAgent(record.goal, {
      llm: options.llm,
      tools: options.tools,
      system: options.system,
      maxSteps: options.maxSteps,
      maxToolCalls: options.maxToolCalls,
      onEvent: (event) => {
        agentTelemetry?.(event)
        // The caller's listener stays a caller's listener: its exceptions are
        // already swallowed by the loop.
        options.onEvent?.(event)
      },
      signal: options.signal,
      resume,
      onCheckpoint: (state) =>
        persist({
          messages: state.messages,
          steps: state.steps,
          toolCalls: state.toolCalls,
          status: 'running',
        }),
    })

    await persist({
      messages: result.messages,
      steps: result.steps,
      toolCalls: result.toolCalls,
      status: result.reason,
    })
    finish({
      status: result.reason,
      steps: result.steps,
      toolCalls: result.toolCalls,
      messages: result.messages.length,
    })
    return record
  } catch (error) {
    const status =
      error instanceof AgentError && error.code === 'cancelled'
        ? 'cancelled'
        : 'failed'
    try {
      await persist({ status })
    } catch {
      // The original failure is the useful one. The last successful snapshot
      // stays as it was and can still be resumed.
    }
    finish({
      status,
      steps: record.steps,
      toolCalls: record.toolCalls,
      messages: record.messages.length,
    })
    throw error
  }
}
