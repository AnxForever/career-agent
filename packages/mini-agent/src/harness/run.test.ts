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

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createScriptedAdapter, final, toolStep } from '../llm/scripted'
import type { AgentEvent } from '../loop'
import { ToolRegistry } from '../tools'
import { resumeRun, runWithCheckpoint } from './run'
import type { RunRecord, RunStore } from './store'
import { FileRunStore, RUN_RECORD_VERSION } from './store'

let directory: string
let files: FileRunStore

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'mini-agent-harness-'))
  files = new FileRunStore(directory)
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

/** Remembers every snapshot, so a test can inspect intermediate states. */
class CountingStore implements RunStore {
  readonly saves: RunRecord[] = []
  readonly inner: FileRunStore

  constructor(inner: FileRunStore) {
    this.inner = inner
  }

  async save(record: RunRecord): Promise<void> {
    this.saves.push(structuredClone(record))
    await this.inner.save(record)
  }

  load(runId: string): Promise<RunRecord> {
    return this.inner.load(runId)
  }

  list() {
    return this.inner.list()
  }
}

function countingTools(counter: Record<string, number>): ToolRegistry {
  return new ToolRegistry().register({
    name: 'do',
    description: 'Counts executions.',
    parameters: z.object({ key: z.string() }),
    execute: ({ key }) => {
      counter[key] = (counter[key] ?? 0) + 1
      return `${key}:${counter[key]}`
    },
  })
}

describe('runWithCheckpoint', () => {
  it('persists the run after every state change and finishes completed', async () => {
    const store = new CountingStore(files)
    const counter: Record<string, number> = {}
    const llm = createScriptedAdapter([
      toolStep([{ name: 'do', arguments: '{"key":"a"}' }]),
      final('完成'),
    ])

    const record = await runWithCheckpoint('做一次', {
      store,
      runId: 'run-1',
      llm,
      tools: countingTools(counter),
      system: 'test',
    })

    expect(record.status).toBe('completed')
    expect(record.steps).toBe(2)
    expect(record.toolCalls).toBe(1)
    expect(record.messages.map((message) => message.role)).toEqual([
      'system',
      'user',
      'assistant',
      'tool',
      'assistant',
    ])
    // The goal is on disk before the first model call.
    expect(store.saves[0]?.messages.at(-1)).toEqual({
      role: 'user',
      content: '做一次',
    })
    // Initial goal, tool request, tool observation, final answer, terminal.
    expect(store.saves).toHaveLength(5)
    expect((await files.load('run-1')).status).toBe('completed')
  })

  it('returns a completed run unchanged when asked to resume it', async () => {
    const llm = createScriptedAdapter([final('完成')])
    const completed = await runWithCheckpoint('做一次', {
      store: files,
      runId: 'run-1',
      llm,
      tools: countingTools({}),
    })

    // An empty script would throw if this resume called the model.
    const resumed = await resumeRun('run-1', {
      store: files,
      llm: createScriptedAdapter([]),
      tools: countingTools({}),
    })

    expect(resumed).toEqual(completed)
  })

  it('rejects starting twice with the same id', async () => {
    await runWithCheckpoint('第一次', {
      store: files,
      runId: 'run-1',
      llm: createScriptedAdapter([final('好')]),
      tools: countingTools({}),
    })

    await expect(
      runWithCheckpoint('第二次', {
        store: files,
        runId: 'run-1',
        llm: createScriptedAdapter([final('好')]),
        tools: countingTools({}),
      })
    ).rejects.toMatchObject({ code: 'run_exists' })
  })

  it('generates an id when the caller does not choose one', async () => {
    const record = await runWithCheckpoint('做一次', {
      store: files,
      llm: createScriptedAdapter([final('好')]),
      tools: countingTools({}),
    })

    expect(record.runId).toMatch(/^[0-9a-f-]{36}$/)
    expect((await files.load(record.runId)).status).toBe('completed')
  })

  it('does not overwrite an unreadable snapshot with the same id', async () => {
    await writeFile(join(directory, 'run-1.json'), '{"runId":', 'utf8')

    await expect(
      runWithCheckpoint('做一次', {
        store: files,
        runId: 'run-1',
        llm: createScriptedAdapter([final('好')]),
        tools: countingTools({}),
      })
    ).rejects.toMatchObject({ code: 'run_corrupt' })
  })

  it('marks a failed run so it can be resumed', async () => {
    const llm = createScriptedAdapter([
      () => {
        throw new Error('provider down')
      },
    ])

    await expect(
      runWithCheckpoint('做一次', {
        store: files,
        runId: 'run-1',
        llm,
        tools: countingTools({}),
      })
    ).rejects.toMatchObject({ code: 'model_error' })

    expect((await files.load('run-1')).status).toBe('failed')
  })
})

describe('resumeRun', () => {
  it('finishes the interrupted tool batch without repeating a call', async () => {
    const counter: Record<string, number> = {}
    const store = new CountingStore(files)
    const controller = new AbortController()
    const llm = createScriptedAdapter([
      toolStep([
        { name: 'do', arguments: '{"key":"a"}' },
        { name: 'do', arguments: '{"key":"b"}' },
      ]),
    ])

    // Kill the process after the first observation reached the store and
    // before the second tool ran.
    const run = runWithCheckpoint('做两次', {
      store,
      runId: 'run-1',
      llm,
      tools: countingTools(counter),
      signal: controller.signal,
      onEvent: (event: AgentEvent) => {
        if (event.type === 'tool_result') controller.abort()
      },
    })
    await expect(run).rejects.toMatchObject({ code: 'cancelled' })

    const interrupted = await files.load('run-1')
    expect(interrupted.status).toBe('cancelled')
    expect(counter).toEqual({ a: 1 })
    expect(interrupted.messages.filter((m) => m.role === 'tool')).toHaveLength(
      1
    )

    const resumed = await resumeRun('run-1', {
      store,
      llm: createScriptedAdapter([final('两次都做完了')]),
      tools: countingTools(counter),
    })

    expect(resumed.status).toBe('completed')
    expect(counter).toEqual({ a: 1, b: 1 })
    const observations = resumed.messages.filter((m) => m.role === 'tool')
    expect(observations.map((m) => m.toolCallId)).toEqual(['call_1', 'call_2'])
  })

  it('counts already-spent steps against the budget after a restart', async () => {
    const llm = createScriptedAdapter([])
    const record: RunRecord = {
      runId: 'run-1',
      goal: '做一次',
      messages: [
        { role: 'system', content: 'test' },
        { role: 'user', content: '做一次' },
      ],
      steps: 2,
      toolCalls: 0,
      status: 'running',
      updatedAt: '2026-11-07T10:00:00.000Z',
      version: RUN_RECORD_VERSION,
    }
    await files.save(record)

    const resumed = await resumeRun('run-1', {
      store: files,
      llm,
      tools: countingTools({}),
      maxSteps: 2,
    })

    expect(resumed.status).toBe('step_budget')
    expect(resumed.steps).toBe(2)
    // The budget was not refreshed: no model call was made.
    expect(llm.requests).toHaveLength(0)
  })

  it('restarts from the goal when the snapshot has no messages yet', async () => {
    await files.save({
      runId: 'run-1',
      goal: '做一次',
      messages: [],
      steps: 0,
      toolCalls: 0,
      status: 'running',
      updatedAt: '2026-11-07T10:00:00.000Z',
      version: RUN_RECORD_VERSION,
    })

    const resumed = await resumeRun('run-1', {
      store: files,
      llm: createScriptedAdapter([final('好')]),
      tools: countingTools({}),
    })

    expect(resumed.status).toBe('completed')
    expect(resumed.messages[0]).toEqual({ role: 'user', content: '做一次' })
  })

  it('refuses a corrupt snapshot instead of silently starting over', async () => {
    const store = new CountingStore(files)
    await writeFile(join(directory, 'run-1.json'), '{"runId":', 'utf8')
    const llm = createScriptedAdapter([final('应当不会执行')])

    await expect(
      resumeRun('run-1', { store, llm, tools: countingTools({}) })
    ).rejects.toMatchObject({ code: 'run_corrupt' })

    expect(llm.requests).toHaveLength(0)
    expect(store.saves).toHaveLength(0)
  })
})
