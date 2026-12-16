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

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  WorkflowDefinition,
  WorkflowRecord,
} from '../src/harness/workflow'
import {
  FileWorkflowStore,
  resumeWorkflow,
  runWorkflow,
} from '../src/harness/workflow'

/**
 * H2 in one script: a three-stage workflow fails in its second stage after an
 * email already went out. Resuming it replays the recorded effect, so the email
 * is sent once, not twice.
 */

type State = {
  drafted: string
  sent: string
  followedUp: string
}

const directory = await mkdtemp(join(tmpdir(), 'mini-agent-workflow-demo-'))
const store = new FileWorkflowStore(directory)
const outbox: string[] = []
let networkDownOnce = true

const workflow: WorkflowDefinition<State> = {
  name: 'outreach',
  stages: [
    {
      name: 'draft',
      run: ({ state }) => ({ ...state, drafted: 'hello, are you hiring?' }),
    },
    {
      name: 'send',
      run: async ({ state, effect }) => {
        const receipt = await effect('send-email', () => {
          outbox.push(state.drafted)
          return 'msg_1'
        })
        // Simulate the network dropping after the message left the outbox.
        if (networkDownOnce) {
          networkDownOnce = false
          throw new Error('network down after partial send')
        }
        return { ...state, sent: receipt }
      },
    },
    {
      name: 'follow-up',
      run: async ({ state, effect }) => {
        const receipt = await effect('schedule', () => `reminder:${state.sent}`)
        return { ...state, followedUp: receipt }
      },
    },
  ],
}

function print(title: string, record: WorkflowRecord): void {
  console.log(`\n${title}`)
  console.log(`  status    ${record.status}`)
  console.log(`  completed ${record.completed.join(' -> ') || '(none)'}`)
  console.log(`  stage     ${record.stage ?? '(none)'}`)
  console.log(`  effects   ${JSON.stringify(record.effects)}`)
}

const initialState: State = { drafted: '', sent: '', followedUp: '' }

try {
  try {
    await runWorkflow(workflow, {
      store,
      runId: 'demo',
      initialState,
      onEvent: (event) => console.log(`  event     ${event.type}`),
    })
  } catch {
    // Expected: the simulated network failure ends the first process.
  }

  print('第一次运行（send 阶段失败后从磁盘读回）', await store.load('demo'))
  console.log('  已发出的邮件', outbox)

  const resumed = await resumeWorkflow('demo', workflow, {
    store,
    onEvent: (event) => console.log(`  event     ${event.type}`),
  })

  print('恢复之后（重试 send 并继续 follow-up）', resumed)
  console.log('  已发出的邮件', outbox)
  console.log(`  最终状态 ${JSON.stringify(resumed.state)}`)
} finally {
  await rm(directory, { recursive: true, force: true })
}
