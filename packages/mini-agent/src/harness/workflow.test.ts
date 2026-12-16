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

import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { AgentError } from '../errors'
import { ApprovalGate, FileApprovalStore } from './approval'
import type {
  WorkflowDefinition,
  WorkflowEvent,
  WorkflowRecord,
  WorkflowStage,
  WorkflowStore,
} from './workflow'
import {
  FileWorkflowStore,
  resumeWorkflow,
  runWorkflow,
  WORKFLOW_RECORD_VERSION,
} from './workflow'

type State = { done: string[] }

const initialState: State = { done: [] }

let directory: string
let files: FileWorkflowStore
let gate: ApprovalGate

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'mini-agent-workflows-'))
  files = new FileWorkflowStore(directory)
  gate = new ApprovalGate(new FileApprovalStore(join(directory, 'approvals')))
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

function record(overrides: Partial<WorkflowRecord> = {}): WorkflowRecord {
  return {
    runId: 'flow-1',
    workflow: 'demo',
    status: 'running',
    completed: [],
    state: initialState,
    effects: {},
    updatedAt: '2026-11-07T10:00:00.000Z',
    version: WORKFLOW_RECORD_VERSION,
    ...overrides,
  }
}

/** Remembers every snapshot, so a test can inspect intermediate states. */
class CountingStore implements WorkflowStore {
  readonly saves: WorkflowRecord[] = []
  readonly inner: FileWorkflowStore

  constructor(inner: FileWorkflowStore) {
    this.inner = inner
  }

  async save(value: WorkflowRecord): Promise<void> {
    this.saves.push(structuredClone(value))
    await this.inner.save(value)
  }

  load(runId: string): Promise<WorkflowRecord> {
    return this.inner.load(runId)
  }

  list() {
    return this.inner.list()
  }
}

function stage(
  name: string,
  run: WorkflowStage<State>['run'] = ({ state }) => state
): WorkflowStage<State> {
  return { name, run }
}

describe('FileWorkflowStore', () => {
  it('round-trips a record and lists the newest first', async () => {
    const saved = record({
      completed: ['one'],
      stage: 'two',
      state: { done: ['one'] },
      effects: { 'one:send': 'task_1' },
    })
    await files.save(saved)
    await files.save(
      record({
        runId: 'flow-2',
        status: 'completed',
        completed: ['one', 'two'],
        updatedAt: '2026-11-07T11:00:00.000Z',
      })
    )

    expect(await files.load('flow-1')).toEqual(saved)
    expect(await files.list()).toEqual([
      {
        runId: 'flow-2',
        workflow: 'demo',
        status: 'completed',
        completed: 2,
        updatedAt: '2026-11-07T11:00:00.000Z',
      },
      {
        runId: 'flow-1',
        workflow: 'demo',
        status: 'running',
        completed: 1,
        updatedAt: '2026-11-07T10:00:00.000Z',
      },
    ])
  })

  it('reports a missing run', async () => {
    await expect(files.load('missing')).rejects.toMatchObject({
      code: 'run_not_found',
    })
  })

  it('refuses ids that could escape the storage directory', async () => {
    await expect(
      files.save(record({ runId: '../escape' }))
    ).rejects.toMatchObject({ code: 'run_invalid_id' })
    await expect(files.load('../escape')).rejects.toMatchObject({
      code: 'run_invalid_id',
    })
  })

  it('rejects a truncated snapshot', async () => {
    await writeFile(join(directory, 'flow-1.json'), '{"runId":', 'utf8')

    await expect(files.load('flow-1')).rejects.toMatchObject({
      code: 'run_corrupt',
    })
  })

  it('rejects a snapshot that does not match the record schema', async () => {
    await writeFile(
      join(directory, 'flow-1.json'),
      JSON.stringify({ runId: 'flow-1', state: { done: [1, 2] } }),
      'utf8'
    )

    await expect(files.load('flow-1')).rejects.toMatchObject({
      code: 'run_corrupt',
    })
  })

  it('rejects a record saved under the wrong file name', async () => {
    await files.save(record({ runId: 'other' }))
    await rename(join(directory, 'other.json'), join(directory, 'flow-1.json'))

    await expect(files.load('flow-1')).rejects.toMatchObject({
      code: 'run_corrupt',
    })
  })

  it('rejects a snapshot from an incompatible version', async () => {
    await files.save(record({ version: WORKFLOW_RECORD_VERSION + 1 }))

    await expect(files.load('flow-1')).rejects.toMatchObject({
      code: 'run_incompatible',
    })
  })

  it('returns an empty list before the directory exists', async () => {
    const empty = new FileWorkflowStore(join(directory, 'not-created'))

    expect(await empty.list()).toEqual([])
  })

  it('propagates list errors that are not "missing"', async () => {
    const filePath = join(directory, 'not-a-directory')
    await writeFile(filePath, 'x', 'utf8')

    await expect(new FileWorkflowStore(filePath).list()).rejects.toMatchObject({
      code: 'ENOTDIR',
    })
  })

  it('ignores temporary and unrelated files', async () => {
    await files.save(record())
    await writeFile(join(directory, 'flow-1.json.1.tmp'), 'partial', 'utf8')
    await writeFile(join(directory, 'notes.txt'), 'keep me', 'utf8')

    expect((await files.list()).map((summary) => summary.runId)).toEqual([
      'flow-1',
    ])
  })
})

describe('runWorkflow', () => {
  it('runs the stages in order and threads state through them', async () => {
    const store = new CountingStore(files)
    const events: WorkflowEvent[] = []
    const workflow: WorkflowDefinition<State> = {
      name: 'demo',
      stages: [
        stage('one', ({ state }) => ({ done: [...state.done, 'one'] })),
        stage('two', ({ state }) => ({ done: [...state.done, 'two'] })),
      ],
    }

    const finished = await runWorkflow(workflow, {
      store,
      runId: 'flow-1',
      initialState,
      onEvent: (event) => events.push(event),
    })

    expect(finished.status).toBe('completed')
    expect(finished.completed).toEqual(['one', 'two'])
    expect(finished.state).toEqual({ done: ['one', 'two'] })
    expect(events.map((event) => event.type)).toEqual([
      'stage_start',
      'stage_done',
      'stage_start',
      'stage_done',
      'completed',
    ])
    // The empty run is on disk before any stage starts.
    expect(store.saves[0]).toMatchObject({
      status: 'running',
      completed: [],
      state: { done: [] },
    })
    expect((await files.load('flow-1')).status).toBe('completed')
  })

  it('completes a workflow with no stages immediately', async () => {
    const finished = await runWorkflow(
      { name: 'empty', stages: [] },
      { store: files, runId: 'flow-1', initialState }
    )

    expect(finished.status).toBe('completed')
    expect(finished.completed).toEqual([])
  })

  it('rejects starting twice with the same id', async () => {
    const workflow: WorkflowDefinition<State> = {
      name: 'demo',
      stages: [stage('one')],
    }
    await runWorkflow(workflow, { store: files, runId: 'flow-1', initialState })

    await expect(
      runWorkflow(workflow, { store: files, runId: 'flow-1', initialState })
    ).rejects.toMatchObject({ code: 'run_exists' })
  })

  it('generates an id when the caller does not choose one', async () => {
    const finished = await runWorkflow(
      { name: 'demo', stages: [stage('one')] },
      { store: files, initialState }
    )

    expect(finished.runId).toMatch(/^[0-9a-f-]{36}$/)
    expect((await files.load(finished.runId)).status).toBe('completed')
  })

  it('refuses definitions with a missing or duplicate stage name', async () => {
    await expect(
      runWorkflow(
        { name: '  ', stages: [] },
        { store: files, runId: 'flow-1', initialState }
      )
    ).rejects.toThrow('A workflow needs a name.')

    await expect(
      runWorkflow(
        { name: 'demo', stages: [stage(' ')] },
        { store: files, runId: 'flow-2', initialState }
      )
    ).rejects.toThrow('A workflow stage needs a name.')

    await expect(
      runWorkflow(
        { name: 'demo', stages: [stage('one'), stage('one')] },
        { store: files, runId: 'flow-3', initialState }
      )
    ).rejects.toThrow('Duplicate workflow stage: one')

    // Nothing was written: the definition never reached the store.
    expect(await files.list()).toEqual([])
  })

  it('records a failed stage, keeps the last completed state and rethrows', async () => {
    const workflow: WorkflowDefinition<State> = {
      name: 'demo',
      stages: [
        stage('one', ({ state }) => ({ done: [...state.done, 'one'] })),
        stage('two', () => {
          throw new Error('network down')
        }),
      ],
    }

    await expect(
      runWorkflow(workflow, { store: files, runId: 'flow-1', initialState })
    ).rejects.toThrow('network down')

    expect(await files.load('flow-1')).toMatchObject({
      status: 'failed',
      stage: 'two',
      error: 'network down',
      completed: ['one'],
      state: { done: ['one'] },
    })
  })

  it('records a thrown non-Error value as its string form', async () => {
    const workflow: WorkflowDefinition<State> = {
      name: 'demo',
      stages: [
        stage('one', () => {
          throw 'plain failure'
        }),
      ],
    }

    await expect(
      runWorkflow(workflow, { store: files, runId: 'flow-1', initialState })
    ).rejects.toBe('plain failure')

    expect((await files.load('flow-1')).error).toBe('plain failure')
  })

  it('cancels between stages and keeps what already finished', async () => {
    const controller = new AbortController()
    const ran: string[] = []
    const workflow: WorkflowDefinition<State> = {
      name: 'demo',
      stages: [
        stage('one', ({ state }) => {
          ran.push('one')
          return { done: [...state.done, 'one'] }
        }),
        stage('two', ({ state }) => {
          ran.push('two')
          return state
        }),
      ],
    }

    await expect(
      runWorkflow(workflow, {
        store: files,
        runId: 'flow-1',
        initialState,
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type === 'stage_done') controller.abort()
        },
      })
    ).rejects.toMatchObject({ code: 'cancelled' })

    expect(ran).toEqual(['one'])
    expect(await files.load('flow-1')).toMatchObject({
      status: 'cancelled',
      completed: ['one'],
    })
  })

  it('treats a stage that reports cancellation as cancelled, not failed', async () => {
    const workflow: WorkflowDefinition<State> = {
      name: 'demo',
      stages: [
        stage('one', () => {
          throw new AgentError('cancelled', 'user quit')
        }),
      ],
    }

    await expect(
      runWorkflow(workflow, { store: files, runId: 'flow-1', initialState })
    ).rejects.toMatchObject({ code: 'cancelled' })

    expect(await files.load('flow-1')).toMatchObject({
      status: 'cancelled',
      stage: 'one',
    })
  })

  it('survives an event listener that throws', async () => {
    const finished = await runWorkflow(
      { name: 'demo', stages: [stage('one')] },
      {
        store: files,
        runId: 'flow-1',
        initialState,
        onEvent: () => {
          throw new Error('listener down')
        },
      }
    )

    expect(finished.status).toBe('completed')
  })
})

describe('resumeWorkflow', () => {
  it('retries the failed stage without repeating finished side effects', async () => {
    const sends: string[] = []
    let failOnce = true
    const workflow: WorkflowDefinition<State> = {
      name: 'outreach',
      stages: [
        {
          name: 'prepare',
          run: async ({ state, effect }) => {
            const taskId = await effect('send', () => {
              sends.push('prepare')
              return 'task_1'
            })
            return { done: [...state.done, `prepared:${taskId}`] }
          },
        },
        {
          name: 'send',
          run: async ({ state, effect }) => {
            await effect('post', () => {
              sends.push('send')
              return 'ok'
            })
            if (failOnce) {
              failOnce = false
              throw new Error('network down')
            }
            return { done: [...state.done, 'posted'] }
          },
        },
      ],
    }

    await expect(
      runWorkflow(workflow, { store: files, runId: 'flow-1', initialState })
    ).rejects.toThrow('network down')

    const interrupted = await files.load('flow-1')
    expect(interrupted.completed).toEqual(['prepare'])
    // Both side effects happened exactly once and were persisted before the
    // stage failed.
    expect(interrupted.effects).toEqual({
      'prepare:send': 'task_1',
      'send:post': 'ok',
    })
    expect(sends).toEqual(['prepare', 'send'])

    const finished = await resumeWorkflow('flow-1', workflow, { store: files })

    expect(finished.status).toBe('completed')
    expect(finished.completed).toEqual(['prepare', 'send'])
    expect(finished.state).toEqual({
      done: ['prepared:task_1', 'posted'],
    })
    // The retry replayed the recorded effects instead of calling them again.
    expect(sends).toEqual(['prepare', 'send'])
  })

  it('returns a completed workflow unchanged', async () => {
    const finished = await runWorkflow(
      { name: 'demo', stages: [stage('one')] },
      { store: files, runId: 'flow-1', initialState }
    )
    const workflow: WorkflowDefinition<State> = {
      name: 'demo',
      stages: [
        stage('one', () => {
          throw new Error('must not run')
        }),
      ],
    }

    expect(await resumeWorkflow('flow-1', workflow, { store: files })).toEqual(
      finished
    )
  })

  it('refuses a snapshot from another workflow', async () => {
    await files.save(record({ workflow: 'other', status: 'failed' }))

    await expect(
      resumeWorkflow(
        'flow-1',
        { name: 'demo', stages: [stage('one')] },
        {
          store: files,
        }
      )
    ).rejects.toMatchObject({ code: 'run_incompatible' })
  })

  it('refuses a definition whose stages no longer start the same way', async () => {
    await files.save(record({ completed: ['ghost'], status: 'failed' }))

    await expect(
      resumeWorkflow(
        'flow-1',
        { name: 'demo', stages: [stage('one')] },
        {
          store: files,
        }
      )
    ).rejects.toMatchObject({ code: 'run_incompatible' })

    // A reordered definition would thread state through the wrong stages.
    await files.save(record({ completed: ['two'], status: 'failed' }))
    await expect(
      resumeWorkflow(
        'flow-1',
        { name: 'demo', stages: [stage('one'), stage('two')] },
        { store: files }
      )
    ).rejects.toMatchObject({ code: 'run_incompatible' })
  })

  it('keeps the last good snapshot when the failure cannot be persisted', async () => {
    let diskFull = false
    const store: WorkflowStore = {
      save: async (value) => {
        if (diskFull) throw new Error('disk full')
        await files.save(value)
      },
      load: (runId) => files.load(runId),
      list: () => files.list(),
    }
    const workflow: WorkflowDefinition<State> = {
      name: 'demo',
      stages: [
        stage('one', () => {
          diskFull = true
          throw new Error('stage broke')
        }),
      ],
    }

    await expect(
      runWorkflow(workflow, { store, runId: 'flow-1', initialState })
    ).rejects.toThrow('stage broke')

    // The failure could not be written; the pre-stage snapshot is still there
    // and can be resumed.
    expect(await files.load('flow-1')).toMatchObject({
      status: 'running',
      stage: 'one',
    })
  })
})

describe('workflow approval gates', () => {
  function gatedWorkflow(outbox: string[]): WorkflowDefinition<State> {
    return {
      name: 'outreach',
      stages: [
        stage('draft', ({ state }) => ({ done: [...state.done, 'draft'] })),
        {
          name: 'send',
          run: async ({ state, gatedEffect }) => {
            const receipt = await gatedEffect(
              'send-email',
              'to alice@example.com',
              () => {
                outbox.push('sent')
                return 'msg_1'
              }
            )
            return { done: [...state.done, receipt] }
          },
        },
      ],
    }
  }

  async function pause(
    outbox: string[],
    events: WorkflowEvent[] = []
  ): Promise<WorkflowRecord> {
    return runWorkflow(gatedWorkflow(outbox), {
      store: files,
      runId: 'flow-1',
      initialState,
      gate,
      onEvent: (event) => events.push(event),
    })
  }

  it('pauses before a gated effect and waits for a decision', async () => {
    const outbox: string[] = []
    const events: WorkflowEvent[] = []

    const paused = await pause(outbox, events)

    expect(paused.status).toBe('awaiting_approval')
    expect(paused.completed).toEqual(['draft'])
    expect(paused.stage).toBe('send')
    expect(paused.state).toEqual({ done: ['draft'] })
    expect(paused.approval).toEqual({
      requestId: expect.any(String),
      action: 'send-email',
    })
    // Not even attempted.
    expect(outbox).toEqual([])

    const requests = await gate.list()
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({
      runId: 'flow-1',
      action: 'send-email',
      detail: 'to alice@example.com',
      status: 'pending',
    })
    expect(events.map((event) => event.type)).toEqual([
      'stage_start',
      'stage_done',
      'stage_start',
      'stage_paused',
    ])
  })

  it('stays paused on resume until a decision exists, without asking twice', async () => {
    const outbox: string[] = []
    await pause(outbox)

    const again = await resumeWorkflow('flow-1', gatedWorkflow(outbox), {
      store: files,
      gate,
    })

    expect(again.status).toBe('awaiting_approval')
    expect(await gate.list()).toHaveLength(1)
    expect(outbox).toEqual([])
  })

  it('runs the effect and finishes once approved', async () => {
    const outbox: string[] = []
    const paused = await pause(outbox)
    const requestId = paused.approval?.requestId
    if (requestId === undefined) throw new Error('expected a pending approval')
    await gate.decide(requestId, { status: 'approved' })

    const finished = await resumeWorkflow('flow-1', gatedWorkflow(outbox), {
      store: files,
      gate,
    })

    expect(finished.status).toBe('completed')
    expect(finished.completed).toEqual(['draft', 'send'])
    expect(outbox).toEqual(['sent'])
    expect(finished.effects).toEqual({ 'send:send-email': 'msg_1' })
    // The record names the approval that allowed the effect.
    expect(finished.approval).toEqual({
      requestId,
      action: 'send-email',
    })
    // The workflow asked once; the stage rerun reused the approval.
    expect((await gate.list())[0]?.status).toBe('approved')
  })

  it('records a rejection without a reason', async () => {
    const outbox: string[] = []
    const paused = await pause(outbox)
    const requestId = paused.approval?.requestId
    if (requestId === undefined) throw new Error('expected a pending approval')
    await gate.decide(requestId, { status: 'rejected' })
    const events: WorkflowEvent[] = []

    const rejected = await resumeWorkflow('flow-1', gatedWorkflow(outbox), {
      store: files,
      gate,
      onEvent: (event) => events.push(event),
    })

    expect(rejected.status).toBe('rejected')
    // No reason means no dangling colon in the message.
    expect(rejected.error).toBe('Approval rejected for "send-email"')
    expect(outbox).toEqual([])
    expect(events.at(-1)).toMatchObject({
      type: 'stage_rejected',
      reason: undefined,
    })
  })

  it('records a rejection with its reason and never runs the effect', async () => {
    const outbox: string[] = []
    const paused = await pause(outbox)
    const requestId = paused.approval?.requestId
    if (requestId === undefined) throw new Error('expected a pending approval')
    await gate.decide(requestId, {
      status: 'rejected',
      reason: 'wrong recipient',
    })
    const events: WorkflowEvent[] = []

    const rejected = await resumeWorkflow('flow-1', gatedWorkflow(outbox), {
      store: files,
      gate,
      onEvent: (event) => events.push(event),
    })

    expect(rejected.status).toBe('rejected')
    expect(rejected.error).toContain('wrong recipient')
    expect(rejected.approval).toEqual({
      requestId,
      action: 'send-email',
    })
    expect(outbox).toEqual([])
    expect(events.at(-1)).toMatchObject({
      type: 'stage_rejected',
      reason: 'wrong recipient',
    })

    // Rejection is stable: resuming again does not sneak the effect through.
    const again = await resumeWorkflow('flow-1', gatedWorkflow(outbox), {
      store: files,
      gate,
    })
    expect(again.status).toBe('rejected')
    expect(outbox).toEqual([])
  })

  it('fails closed when an effect requires approval but no gate exists', async () => {
    const outbox: string[] = []

    await expect(
      runWorkflow(gatedWorkflow(outbox), {
        store: files,
        runId: 'flow-1',
        initialState,
      })
    ).rejects.toThrow('no ApprovalGate was provided')

    expect((await files.load('flow-1')).status).toBe('failed')
    expect(outbox).toEqual([])
  })

  it('refuses to resume a paused workflow without its gate', async () => {
    const outbox: string[] = []
    await pause(outbox)

    await expect(
      resumeWorkflow('flow-1', gatedWorkflow(outbox), { store: files })
    ).rejects.toThrow('needs its ApprovalGate')
    expect(outbox).toEqual([])
  })

  it('keeps a rejected record intact when resumed without its gate', async () => {
    const outbox: string[] = []
    const paused = await pause(outbox)
    const requestId = paused.approval?.requestId
    if (requestId === undefined) throw new Error('expected a pending approval')
    await gate.decide(requestId, { status: 'rejected' })
    await resumeWorkflow('flow-1', gatedWorkflow(outbox), {
      store: files,
      gate,
    })

    await expect(
      resumeWorkflow('flow-1', gatedWorkflow(outbox), { store: files })
    ).rejects.toThrow('needs its ApprovalGate')
    // The record still says "rejected", it was not downgraded to a failure.
    expect((await files.load('flow-1')).status).toBe('rejected')
  })
})

describe('workflow approval gates: recorded effects', () => {
  it('reuses an approved effect from the ledger without asking again', async () => {
    const outbox: string[] = []
    let failOnce = true
    const workflow: WorkflowDefinition<State> = {
      name: 'outreach',
      stages: [
        {
          name: 'send',
          run: async ({ gatedEffect }) => {
            const receipt = await gatedEffect(
              'send-email',
              'to alice@example.com',
              () => {
                outbox.push('sent')
                return 'msg_1'
              }
            )
            if (failOnce) {
              failOnce = false
              throw new Error('crash after send')
            }
            return { done: [receipt] }
          },
        },
      ],
    }

    const paused = await runWorkflow(workflow, {
      store: files,
      runId: 'flow-1',
      initialState,
      gate,
    })
    const requestId = paused.approval?.requestId
    if (requestId === undefined) throw new Error('expected a pending approval')
    await gate.decide(requestId, { status: 'approved' })

    // The effect runs, is ledgered, and then the stage crashes.
    await expect(
      resumeWorkflow('flow-1', workflow, { store: files, gate })
    ).rejects.toThrow('crash after send')
    expect((await files.load('flow-1')).effects).toEqual({
      'send:send-email': 'msg_1',
    })

    // The retry takes the value from the ledger; the gate is not consulted.
    const finished = await resumeWorkflow('flow-1', workflow, {
      store: files,
      gate,
    })

    expect(finished.status).toBe('completed')
    expect(outbox).toEqual(['sent'])
    expect(await gate.list()).toHaveLength(1)
  })
})
