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

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { AgentError } from '../errors'
import { createScriptedAdapter, final, toolStep } from '../llm/scripted'
import { ToolRegistry } from '../tools'
import { ApprovalGate, FileApprovalStore } from './approval'
import { resumeRun, runWithCheckpoint } from './run'
import { FileRunStore, HarnessStoreError, RUN_RECORD_VERSION } from './store'
import type {
  TelemetryEvent,
  TelemetryFields,
  TelemetryStore,
} from './telemetry'
import {
  attachAgentTelemetry,
  attachWorkflowTelemetry,
  FileTelemetryStore,
  MAX_TELEMETRY_TEXT,
  probeText,
  redactFields,
  redactText,
  replayTelemetry,
  TELEMETRY_VERSION,
  TelemetryRecorder,
} from './telemetry'
import type { WorkflowDefinition } from './workflow'
import { FileWorkflowStore, resumeWorkflow, runWorkflow } from './workflow'

let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'mini-agent-telemetry-'))
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

class MemoryTelemetryStore implements TelemetryStore {
  readonly lines = new Map<string, string[]>()
  failNext = 0

  async append(runId: string, event: TelemetryEvent): Promise<void> {
    if (this.failNext > 0) {
      this.failNext -= 1
      throw new Error('disk full')
    }
    const list = this.lines.get(runId) ?? []
    list.push(JSON.stringify(event))
    this.lines.set(runId, list)
  }

  async read(runId: string): Promise<TelemetryEvent[]> {
    return (this.lines.get(runId) ?? []).map(
      (line) => JSON.parse(line) as TelemetryEvent
    )
  }

  count(runId: string, needle: string): number {
    return (this.lines.get(runId) ?? []).filter((line) => line.includes(needle))
      .length
  }
}

function runStarted(
  resumed = false
): Extract<TelemetryEvent, { type: 'run_started' }> {
  return {
    version: TELEMETRY_VERSION,
    runId: 'r1',
    type: 'run_started',
    at: '2026-11-11T10:00:00.000Z',
    fields: {
      goal: probeText('把简历发给 alice@example.com'),
      maxSteps: 6,
      maxToolCalls: 8,
      resumed,
    },
  }
}

async function failingRead(promise: Promise<unknown>): Promise<Error> {
  const error = await promise.then(
    () => undefined,
    (rejection: unknown) => rejection
  )
  if (!(error instanceof Error)) throw new Error('expected a rejection')
  return error
}

describe('redactText', () => {
  it('masks emails, bearer tokens, keys and secret pairs', () => {
    const text =
      'mail alice@example.com with Bearer eyJabc123 and sk-abcdefgh12345; token: xyz'

    expect(redactText(text)).toBe(
      'mail [redacted-email] with Bearer [redacted] and [redacted-key]; token=[redacted]'
    )
  })

  it('truncates long text and marks the cut', () => {
    const redacted = redactText('x'.repeat(200))

    expect(redacted).toHaveLength(MAX_TELEMETRY_TEXT + 1)
    expect(redacted.endsWith('…')).toBe(true)
  })

  it('leaves short clean text alone', () => {
    expect(redactText('stage started')).toBe('stage started')
  })
})

describe('redactFields', () => {
  it('recurses into arrays and objects without touching numbers', () => {
    expect(
      redactFields({
        name: 'send to alice@example.com',
        tools: ['sk-abcdefgh12345'],
        chars: 3,
      })
    ).toEqual({
      name: 'send to [redacted-email]',
      tools: ['[redacted-key]'],
      chars: 3,
    })
  })
})

describe('FileTelemetryStore', () => {
  it('appends and reads events in write order', async () => {
    const store = new FileTelemetryStore(join(directory, 'telemetry'))
    const first = runStarted()
    const second: TelemetryEvent = {
      ...first,
      type: 'run_finished',
      // Earlier than the first event on purpose: file order must win.
      at: '2026-11-11T09:00:00.000Z',
      fields: { status: 'completed', steps: 1, toolCalls: 0, messages: 2 },
    }

    await store.append('r1', first)
    await store.append('r1', second)

    expect(await store.read('r1')).toEqual([first, second])
  })

  it('reports a missing timeline', async () => {
    const store = new FileTelemetryStore(join(directory, 'telemetry'))

    await expect(store.read('r1')).rejects.toMatchObject({
      code: 'run_not_found',
    })
  })

  it('rejects ids that could escape the directory', async () => {
    const store = new FileTelemetryStore(join(directory, 'telemetry'))

    await expect(store.append('../evil', runStarted())).rejects.toMatchObject({
      code: 'run_invalid_id',
    })
  })

  it('drops a truncated last line', async () => {
    const store = new FileTelemetryStore(join(directory, 'telemetry'))
    await store.append('r1', runStarted())
    const file = join(directory, 'telemetry', 'r1.ndjson')
    await writeFile(
      file,
      `${await readFile(file, 'utf8')}{"version":1,`,
      'utf8'
    )

    expect(await store.read('r1')).toHaveLength(1)
  })

  it('rejects a corrupt line in the middle without echoing it', async () => {
    const file = join(directory, 'telemetry', 'r1.ndjson')
    await mkdir(join(directory, 'telemetry'), { recursive: true })
    await writeFile(
      file,
      `${JSON.stringify(runStarted())}\n{oops\n${JSON.stringify(runStarted())}\n`,
      'utf8'
    )
    const store = new FileTelemetryStore(join(directory, 'telemetry'))

    const error = await failingRead(store.read('r1'))

    expect(error).toBeInstanceOf(HarnessStoreError)
    expect((error as HarnessStoreError).code).toBe('telemetry_corrupt')
    expect(error.message).toContain('line 2')
    expect(error.message).not.toContain('oops')
  })

  it('rejects a line that is not an object', async () => {
    await mkdir(join(directory, 'telemetry'), { recursive: true })
    await writeFile(join(directory, 'telemetry', 'r1.ndjson'), '42\n', 'utf8')
    const store = new FileTelemetryStore(join(directory, 'telemetry'))

    await expect(store.read('r1')).rejects.toMatchObject({
      code: 'telemetry_corrupt',
    })
  })

  it('rejects a null line', async () => {
    await mkdir(join(directory, 'telemetry'), { recursive: true })
    await writeFile(join(directory, 'telemetry', 'r1.ndjson'), 'null\n', 'utf8')
    const store = new FileTelemetryStore(join(directory, 'telemetry'))

    await expect(store.read('r1')).rejects.toMatchObject({
      code: 'telemetry_corrupt',
    })
  })

  it('rejects a line without a version', async () => {
    await mkdir(join(directory, 'telemetry'), { recursive: true })
    await writeFile(
      join(directory, 'telemetry', 'r1.ndjson'),
      `${JSON.stringify({})}\n`,
      'utf8'
    )
    const store = new FileTelemetryStore(join(directory, 'telemetry'))

    await expect(store.read('r1')).rejects.toMatchObject({
      code: 'telemetry_corrupt',
    })
  })

  it('rejects a line that does not match the contract', async () => {
    await mkdir(join(directory, 'telemetry'), { recursive: true })
    await writeFile(
      join(directory, 'telemetry', 'r1.ndjson'),
      `${JSON.stringify({
        version: TELEMETRY_VERSION,
        runId: 'r1',
        type: 'run_started',
        at: '2026-11-11T10:00:00.000Z',
        fields: {},
      })}\n`,
      'utf8'
    )
    const store = new FileTelemetryStore(join(directory, 'telemetry'))

    await expect(store.read('r1')).rejects.toMatchObject({
      code: 'telemetry_corrupt',
    })
  })

  it('rejects an unknown version', async () => {
    await mkdir(join(directory, 'telemetry'), { recursive: true })
    await writeFile(
      join(directory, 'telemetry', 'r1.ndjson'),
      `${JSON.stringify({ ...runStarted(), version: 2 })}\n`,
      'utf8'
    )
    const store = new FileTelemetryStore(join(directory, 'telemetry'))

    await expect(store.read('r1')).rejects.toMatchObject({
      code: 'run_incompatible',
    })
  })

  it('rejects events whose runId differs from the file name', async () => {
    await mkdir(join(directory, 'telemetry'), { recursive: true })
    await writeFile(
      join(directory, 'telemetry', 'r2.ndjson'),
      `${JSON.stringify(runStarted())}\n`,
      'utf8'
    )
    const store = new FileTelemetryStore(join(directory, 'telemetry'))

    await expect(store.read('r2')).rejects.toMatchObject({
      code: 'run_corrupt',
    })
  })

  it('propagates read errors that are not "missing"', async () => {
    // A directory where the log file should be: readable path, unreadable file.
    await mkdir(join(directory, 'telemetry', 'r1.ndjson'), { recursive: true })
    const store = new FileTelemetryStore(join(directory, 'telemetry'))

    const error = await failingRead(store.read('r1'))

    expect(error).not.toBeInstanceOf(HarnessStoreError)
  })

  it('reads an empty file as no events', async () => {
    await mkdir(join(directory, 'telemetry'), { recursive: true })
    await writeFile(join(directory, 'telemetry', 'r1.ndjson'), '', 'utf8')
    const store = new FileTelemetryStore(join(directory, 'telemetry'))

    expect(await store.read('r1')).toEqual([])
  })
})

describe('TelemetryRecorder', () => {
  it('writes one JSON line per event with its envelope', async () => {
    const store = new MemoryTelemetryStore()
    const recorder = new TelemetryRecorder({
      store,
      runId: 'r1',
      now: () => new Date('2026-11-11T10:00:00.000Z'),
    })

    recorder.record('run_started', {
      goal: probeText('go'),
      maxSteps: 6,
      maxToolCalls: 8,
      resumed: false,
    })
    await recorder.flush()

    expect(store.lines.get('r1')).toHaveLength(1)
    expect(await store.read('r1')).toEqual([
      {
        ...runStarted(),
        fields: {
          goal: probeText('go'),
          maxSteps: 6,
          maxToolCalls: 8,
          resumed: false,
        },
      },
    ])
  })

  it('strips fields that are not part of the contract', async () => {
    const store = new MemoryTelemetryStore()
    const recorder = new TelemetryRecorder({ store, runId: 'r1' })

    recorder.record('tool_completed', {
      name: 'send',
      ok: true,
      preview: probeText('sent'),
      content: 'raw observation',
    } as unknown as TelemetryFields<'tool_completed'>)
    await recorder.flush()

    const [event] = await store.read('r1')
    expect(event?.fields).toEqual({
      name: 'send',
      ok: true,
      preview: probeText('sent'),
    })
  })

  it('redacts name-like fields before writing', async () => {
    const store = new MemoryTelemetryStore()
    const recorder = new TelemetryRecorder({ store, runId: 'r1' })

    recorder.record('tool_completed', {
      name: 'send to alice@example.com',
      ok: true,
      preview: probeText('sent'),
    })
    await recorder.flush()

    const [event] = await store.read('r1')
    expect(event?.fields).toMatchObject({ name: 'send to [redacted-email]' })
  })

  it('keeps boundary events and samples out step and tool events', async () => {
    const store = new MemoryTelemetryStore()
    const recorder = new TelemetryRecorder({
      store,
      runId: 'r1',
      sampleRate: 0,
    })

    recorder.record('run_started', runStarted().fields)
    recorder.record('step_completed', { step: 1, kind: 'final', tools: [] })
    recorder.record('tool_completed', {
      name: 'send',
      ok: true,
      preview: probeText('sent'),
    })
    recorder.record('run_finished', {
      status: 'completed',
      steps: 1,
      toolCalls: 0,
      messages: 2,
    })
    await recorder.flush()

    const types = (await store.read('r1')).map((event) => event.type)
    expect(types).toEqual(['run_started', 'run_finished'])
    expect(recorder.accepted).toBe(2)
    expect(recorder.dropped).toBe(2)
  })

  it('samples with the injected random source', async () => {
    const store = new MemoryTelemetryStore()
    const recorder = new TelemetryRecorder({
      store,
      runId: 'r1',
      sampleRate: 0.5,
      random: () => 0.9,
    })

    recorder.record('step_completed', { step: 1, kind: 'final', tools: [] })

    expect(recorder.dropped).toBe(1)
    expect(store.lines.get('r1')).toBeUndefined()
  })

  it('does not throw when the store fails, and reports it from flush', async () => {
    const store = new MemoryTelemetryStore()
    const recorder = new TelemetryRecorder({ store, runId: 'r1' })
    store.failNext = 1

    expect(() =>
      recorder.record('run_started', runStarted().fields)
    ).not.toThrow()
    await expect(recorder.flush()).rejects.toThrow('disk full')
    await expect(recorder.flush()).resolves.toBeUndefined()
  })

  it('rejects a sample rate outside [0, 1]', () => {
    const store = new MemoryTelemetryStore()

    expect(
      () => new TelemetryRecorder({ store, runId: 'r1', sampleRate: 1.5 })
    ).toThrow(AgentError)
    expect(
      () => new TelemetryRecorder({ store, runId: 'r1', sampleRate: 1.5 })
    ).toThrow(/sampleRate/)
  })

  it('rejects an invalid run id', () => {
    const store = new MemoryTelemetryStore()

    expect(() => new TelemetryRecorder({ store, runId: '../evil' })).toThrow(
      HarnessStoreError
    )
  })
})

describe('attachAgentTelemetry', () => {
  it('projects model replies and tool results without their text', () => {
    const store = new MemoryTelemetryStore()
    const recorder = new TelemetryRecorder({ store, runId: 'r1' })
    const listener = attachAgentTelemetry(recorder)

    listener({
      type: 'model_reply',
      step: 1,
      kind: 'tools',
      toolCalls: ['send'],
    })
    listener({
      type: 'tool_result',
      step: 1,
      name: 'send',
      ok: true,
      preview: 'sent to alice@example.com',
    })
    listener({ type: 'stop', reason: 'completed', steps: 1, toolCalls: 1 })

    return recorder.flush().then(async () => {
      const [step, tool] = await store.read('r1')
      expect(step?.fields).toEqual({
        step: 1,
        kind: 'tools',
        tools: ['send'],
      })
      expect(tool?.fields).toEqual({
        name: 'send',
        ok: true,
        preview: probeText('sent to alice@example.com'),
      })
      expect(store.count('r1', 'example.com')).toBe(0)
    })
  })
})

describe('attachWorkflowTelemetry', () => {
  it('projects stage events and keeps only sizes for reasons and errors', () => {
    const store = new MemoryTelemetryStore()
    const recorder = new TelemetryRecorder({ store, runId: 'r1' })
    const listener = attachWorkflowTelemetry(recorder)

    listener({ type: 'stage_start', stage: 'send', step: 2 })
    listener({ type: 'stage_done', stage: 'send', step: 2, completed: 2 })
    listener({
      type: 'stage_paused',
      stage: 'send',
      step: 2,
      requestId: 'ap-1',
      action: 'send-email',
    })
    listener({
      type: 'stage_rejected',
      stage: 'send',
      step: 2,
      requestId: 'ap-1',
      action: 'send-email',
      reason: 'wrong time',
    })
    listener({
      type: 'stage_rejected',
      stage: 'send',
      step: 2,
      requestId: 'ap-1',
      action: 'send-email',
    })
    listener({
      type: 'stage_failed',
      stage: 'send',
      step: 2,
      error: 'network down for alice@example.com',
    })
    listener({ type: 'completed', stages: 2 })

    return recorder.flush().then(async () => {
      const events = await store.read('r1')
      expect(events.map((event) => event.type)).toEqual([
        'stage_started',
        'stage_completed',
        'stage_paused',
        'stage_rejected',
        'stage_rejected',
        'stage_failed',
      ])
      expect(events[3]?.fields).toEqual({
        stage: 'send',
        step: 2,
        requestId: 'ap-1',
        action: 'send-email',
        reasonChars: 10,
      })
      expect(events[4]?.fields).toMatchObject({ reasonChars: 0 })
      expect(events[5]?.fields).toEqual({
        stage: 'send',
        step: 2,
        error: probeText('network down for alice@example.com'),
      })
      expect(store.count('r1', 'example.com')).toBe(0)
    })
  })
})

describe('replayTelemetry', () => {
  it('refuses an empty timeline', () => {
    expect(() => replayTelemetry([])).toThrow(/empty/)
  })

  it('refuses events from more than one run', () => {
    const other: TelemetryEvent = {
      ...runStarted(),
      runId: 'r2',
    }

    expect(() => replayTelemetry([runStarted(), other])).toThrow(
      /different runs/
    )
  })

  it('rebuilds a run timeline without sorting by timestamp', async () => {
    const store = new MemoryTelemetryStore()
    let clock = Date.parse('2026-11-11T10:00:00.000Z')
    const recorder = new TelemetryRecorder({
      store,
      runId: 'r1',
      now: () => {
        clock -= 1000
        return new Date(clock)
      },
    })

    recorder.record('run_started', runStarted().fields)
    recorder.record('step_completed', {
      step: 1,
      kind: 'tools',
      tools: ['send'],
    })
    recorder.record('tool_completed', {
      name: 'send',
      ok: false,
      preview: probeText('boom'),
    })
    recorder.record('tool_completed', {
      name: 'send',
      ok: true,
      preview: probeText('sent'),
    })
    recorder.record('step_completed', { step: 2, kind: 'final', tools: [] })
    recorder.record('run_finished', {
      status: 'step_budget',
      steps: 2,
      toolCalls: 2,
      messages: 5,
    })
    await recorder.flush()

    const seen: string[] = []
    const timeline = replayTelemetry(await store.read('r1'), (event) =>
      seen.push(event.type)
    )

    expect(seen).toEqual([
      'run_started',
      'step_completed',
      'tool_completed',
      'tool_completed',
      'step_completed',
      'run_finished',
    ])
    expect(timeline).toEqual({
      runId: 'r1',
      events: 6,
      startedAt: '2026-11-11T09:59:59.000Z',
      updatedAt: '2026-11-11T09:59:54.000Z',
      restarts: 0,
      steps: 2,
      toolCalls: 2,
      tools: [{ name: 'send', calls: 2, failures: 1 }],
      stages: [],
      pauses: 0,
      rejections: 0,
      stageFailures: 0,
      status: 'step_budget',
      finished: true,
    })
  })

  it('counts restarts and workflow stage outcomes', async () => {
    const store = new MemoryTelemetryStore()
    const recorder = new TelemetryRecorder({ store, runId: 'w1' })

    recorder.record('workflow_started', {
      workflow: 'outreach',
      stages: 2,
      resumed: false,
    })
    recorder.record('stage_started', { stage: 'draft', step: 1 })
    recorder.record('stage_paused', {
      stage: 'send',
      step: 2,
      requestId: 'ap-1',
      action: 'send-email',
    })
    recorder.record('workflow_started', {
      workflow: 'outreach',
      stages: 2,
      resumed: true,
    })
    recorder.record('stage_started', { stage: 'send', step: 2 })
    recorder.record('stage_rejected', {
      stage: 'send',
      step: 2,
      requestId: 'ap-1',
      action: 'send-email',
      reasonChars: 0,
    })
    recorder.record('stage_started', { stage: 'notify', step: 3 })
    recorder.record('tool_completed', {
      name: 'send',
      ok: true,
      preview: probeText('sent'),
    })
    recorder.record('stage_failed', {
      stage: 'notify',
      step: 3,
      error: probeText('boom'),
    })
    recorder.record('workflow_finished', { status: 'failed', stages: 1 })
    await recorder.flush()

    const timeline = replayTelemetry(await store.read('w1'))

    expect(timeline).toMatchObject({
      runId: 'w1',
      restarts: 1,
      pauses: 1,
      rejections: 1,
      stageFailures: 1,
      stages: [],
      status: 'failed',
      finished: true,
      toolCalls: 1,
    })
  })
})

describe('harness integration', () => {
  function tools(): ToolRegistry {
    return new ToolRegistry().register({
      name: 'send',
      description:
        'A side effect whose observation must stay out of telemetry.',
      parameters: z.object({}),
      execute: () => 'sent to alice@example.com with sk-live-1234567890',
    })
  }

  it('records a replayable run timeline without the prompt or observation', async () => {
    const runs = new FileRunStore(join(directory, 'runs'))
    const store = new FileTelemetryStore(join(directory, 'telemetry'))
    const recorder = new TelemetryRecorder({ store, runId: 'r1' })

    await runWithCheckpoint('邮件发给 alice@example.com', {
      store: runs,
      runId: 'r1',
      telemetry: recorder,
      llm: createScriptedAdapter([
        toolStep([{ name: 'send', arguments: '{}' }]),
        final('done'),
      ]),
      tools: tools(),
    })
    await recorder.flush()

    const events = await store.read('r1')
    const timeline = replayTelemetry(events)
    expect(timeline.status).toBe('completed')
    expect(timeline.steps).toBe(2)
    expect(timeline.toolCalls).toBe(1)
    expect(timeline.tools).toEqual([{ name: 'send', calls: 1, failures: 0 }])

    const raw = await readFile(
      join(directory, 'telemetry', 'r1.ndjson'),
      'utf8'
    )
    expect(raw).not.toContain('alice@example.com')
    expect(raw).not.toContain('sk-live')
    expect(raw).not.toContain('邮件发给')
  })

  it('marks a resumed run in the timeline', async () => {
    const runs = new FileRunStore(join(directory, 'runs'))
    const store = new FileTelemetryStore(join(directory, 'telemetry'))
    await runs.save({
      runId: 'r2',
      goal: 'q',
      messages: [{ role: 'user', content: 'q' }],
      steps: 1,
      toolCalls: 0,
      status: 'failed',
      updatedAt: '2026-11-11T10:00:00.000Z',
      version: RUN_RECORD_VERSION,
    })
    const recorder = new TelemetryRecorder({ store, runId: 'r2' })

    await resumeRun('r2', {
      store: runs,
      telemetry: recorder,
      llm: createScriptedAdapter([final('ok')]),
      tools: tools(),
    })
    await recorder.flush()

    const events = await store.read('r2')
    expect(events[0]).toMatchObject({
      type: 'run_started',
      fields: { resumed: true },
    })
    expect(replayTelemetry(events)).toMatchObject({
      restarts: 1,
      status: 'completed',
      finished: true,
    })
  })

  it('records a failed run', async () => {
    const runs = new FileRunStore(join(directory, 'runs'))
    const store = new FileTelemetryStore(join(directory, 'telemetry'))
    const recorder = new TelemetryRecorder({ store, runId: 'r3' })

    await expect(
      runWithCheckpoint('go', {
        store: runs,
        runId: 'r3',
        telemetry: recorder,
        tools: tools(),
        llm: {
          name: 'boom',
          async complete() {
            throw new Error('provider down')
          },
        },
      })
    ).rejects.toThrow(AgentError)
    await recorder.flush()

    expect(replayTelemetry(await store.read('r3'))).toMatchObject({
      status: 'failed',
      finished: true,
    })
  })

  it('covers pause, approval and completion without the email body', async () => {
    const store = new FileTelemetryStore(join(directory, 'telemetry'))
    const recorder = new TelemetryRecorder({ store, runId: 'w2' })
    const workflows = new FileWorkflowStore(join(directory, 'workflows'))
    const gate = new ApprovalGate(
      new FileApprovalStore(join(directory, 'approvals'))
    )
    const outbox: string[] = []

    type State = { receipt: string }
    const workflow: WorkflowDefinition<State> = {
      name: 'outreach',
      stages: [
        {
          name: 'send',
          run: async ({ gatedEffect }) => ({
            receipt: await gatedEffect(
              'send-email',
              'to alice@example.com: hello, are you hiring?',
              () => {
                outbox.push('email')
                return 'msg_1'
              }
            ),
          }),
        },
      ],
    }

    const paused = await runWorkflow(workflow, {
      store: workflows,
      runId: 'w2',
      initialState: { receipt: '' },
      gate,
      telemetry: recorder,
    })
    const requestId = paused.approval?.requestId
    if (requestId === undefined) throw new Error('expected a pending approval')
    await gate.decide(requestId, { status: 'approved' })

    await resumeWorkflow('w2', workflow, {
      store: workflows,
      gate,
      telemetry: recorder,
    })
    await recorder.flush()

    const events = await store.read('w2')
    const timeline = replayTelemetry(events)
    expect(timeline).toMatchObject({
      restarts: 1,
      stages: ['send'],
      pauses: 1,
      status: 'completed',
      finished: true,
    })
    expect(outbox).toEqual(['email'])

    const raw = await readFile(
      join(directory, 'telemetry', 'w2.ndjson'),
      'utf8'
    )
    expect(raw).not.toContain('alice@example.com')
    expect(raw).not.toContain('are you hiring')
  })
})
