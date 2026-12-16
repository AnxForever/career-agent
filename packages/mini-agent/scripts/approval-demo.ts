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
import { ApprovalGate, FileApprovalStore } from '../src/harness/approval'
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
 * H3 in one script: a gated email waits for a human. One run is rejected (the
 * email never leaves), one is approved (it leaves exactly once).
 */

type State = { drafted: boolean; receipt: string }

const directory = await mkdtemp(join(tmpdir(), 'mini-agent-approval-demo-'))
const workflows = new FileWorkflowStore(join(directory, 'workflows'))
const gate = new ApprovalGate(
  new FileApprovalStore(join(directory, 'approvals'))
)
const outbox: string[] = []

const workflow: WorkflowDefinition<State> = {
  name: 'outreach',
  stages: [
    {
      name: 'draft',
      run: () => ({ drafted: true, receipt: '' }),
    },
    {
      name: 'send',
      run: async ({ state, gatedEffect }) => {
        const receipt = await gatedEffect(
          'send-email',
          'to alice@example.com: hello, are you hiring?',
          () => {
            outbox.push('email to alice')
            return 'msg_1'
          }
        )
        return { ...state, receipt }
      },
    },
  ],
}

function print(title: string, record: WorkflowRecord): void {
  console.log(`\n${title}`)
  console.log(`  status    ${record.status}`)
  console.log(`  completed ${record.completed.join(' -> ') || '(none)'}`)
  console.log(`  stage     ${record.stage ?? '(none)'}`)
  console.log(`  approval  ${record.approval?.requestId ?? '(none)'}`)
  console.log(`  effects   ${JSON.stringify(record.effects)}`)
  if (record.error) console.log(`  error     ${record.error}`)
}

async function start(runId: string): Promise<WorkflowRecord> {
  return runWorkflow(workflow, {
    store: workflows,
    runId,
    initialState: { drafted: false, receipt: '' },
    gate,
    onEvent: (event) => console.log(`  event     ${event.type}`),
  })
}

try {
  // Path 1: the reviewer says no.
  console.log('--- 拒绝路径 ---')
  const paused = await start('demo-rejected')
  print('等待审批', paused)
  console.log('  已发出的邮件', outbox)

  const requestId = paused.approval?.requestId
  if (requestId === undefined) throw new Error('expected a pending approval')
  await gate.decide(requestId, {
    status: 'rejected',
    reason: 'right person, wrong time',
  })

  const rejected = await resumeWorkflow('demo-rejected', workflow, {
    store: workflows,
    gate,
    onEvent: (event) => console.log(`  event     ${event.type}`),
  })
  print('拒绝之后', rejected)
  console.log('  已发出的邮件', outbox)

  // Path 2: the reviewer says yes.
  console.log('\n--- 批准路径 ---')
  const waiting = await start('demo-approved')
  print('等待审批', waiting)
  const approvedId = waiting.approval?.requestId
  if (approvedId === undefined) throw new Error('expected a pending approval')
  await gate.decide(approvedId, { status: 'approved' })

  const approved = await resumeWorkflow('demo-approved', workflow, {
    store: workflows,
    gate,
    onEvent: (event) => console.log(`  event     ${event.type}`),
  })
  print('批准之后', approved)
  console.log('  已发出的邮件', outbox)

  console.log('\n审批记录：')
  for (const summary of await gate.list()) {
    console.log(
      `  ${summary.runId} ${summary.action} -> ${summary.status}` +
        (summary.decidedAt ? ` @ ${summary.decidedAt}` : '')
    )
  }
} finally {
  await rm(directory, { recursive: true, force: true })
}
