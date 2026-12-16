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

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ApprovalGate, FileApprovalStore } from '../src/harness/approval'
import {
  FileTelemetryStore,
  replayTelemetry,
  TelemetryRecorder,
} from '../src/harness/telemetry'
import type { WorkflowDefinition } from '../src/harness/workflow'
import {
  FileWorkflowStore,
  resumeWorkflow,
  runWorkflow,
} from '../src/harness/workflow'

/**
 * H4 in one script: the same gated workflow as H3, but it also leaves a
 * timeline. The email body is in the approval detail; the log must not contain
 * a character of it, yet still explain what happened.
 */

type State = { receipt: string }

const directory = await mkdtemp(join(tmpdir(), 'mini-agent-telemetry-demo-'))
const telemetryDirectory = join(directory, 'telemetry')
const telemetry = new FileTelemetryStore(telemetryDirectory)
const recorder = new TelemetryRecorder({
  store: telemetry,
  runId: 'demo-trace',
})
const workflows = new FileWorkflowStore(join(directory, 'workflows'))
const gate = new ApprovalGate(
  new FileApprovalStore(join(directory, 'approvals'))
)
const outbox: string[] = []

const workflow: WorkflowDefinition<State> = {
  name: 'outreach',
  stages: [
    {
      name: 'send',
      run: async ({ gatedEffect }) => ({
        receipt: await gatedEffect(
          'send-email',
          'to alice@example.com: hello, are you hiring? (key sk-live-demo-not-a-real-key)',
          () => {
            outbox.push('email to alice')
            return 'msg_1'
          }
        ),
      }),
    },
  ],
}

function printEvent(index: number, type: string, fields: unknown): void {
  console.log(
    `  ${String(index).padStart(2, '0')} ${type.padEnd(17)} ${JSON.stringify(fields)}`
  )
}

try {
  const paused = await runWorkflow(workflow, {
    store: workflows,
    runId: 'demo-trace',
    initialState: { receipt: '' },
    gate,
    telemetry: recorder,
  })
  const requestId = paused.approval?.requestId
  if (requestId === undefined) throw new Error('expected a pending approval')
  await gate.decide(requestId, { status: 'approved' })
  await resumeWorkflow('demo-trace', workflow, {
    store: workflows,
    gate,
    telemetry: recorder,
  })
  await recorder.flush()

  const events = await telemetry.read('demo-trace')
  console.log('--- 时间线（文件顺序）---')
  for (const [index, event] of events.entries()) {
    printEvent(index + 1, event.type, event.fields)
  }

  console.log('\n--- 重放摘要（不重跑任务）---')
  const timeline = replayTelemetry(events)
  console.log(`  runId    ${timeline.runId}`)
  console.log(`  events   ${timeline.events}`)
  console.log(`  restarts ${timeline.restarts}`)
  console.log(`  stages   ${timeline.stages.join(' -> ') || '(none)'}`)
  console.log(`  pauses   ${timeline.pauses}`)
  console.log(`  status   ${timeline.status} (finished=${timeline.finished})`)

  const raw = await readFile(
    join(telemetryDirectory, 'demo-trace.ndjson'),
    'utf8'
  )
  console.log('\n--- 日志里有没有正文 ---')
  for (const needle of [
    'alice@example.com',
    'are you hiring',
    'sk-live',
    'email to alice',
  ]) {
    console.log(
      `  ${JSON.stringify(needle).padEnd(22)} ${raw.includes(needle) ? 'FOUND' : 'absent'}`
    )
  }
  console.log(`  日志大小   ${raw.length} bytes`)

  // Sampling only drops high-frequency step/tool events; boundaries stay.
  const sampled = new TelemetryRecorder({
    store: telemetry,
    runId: 'demo-sampled',
    sampleRate: 0.5,
    random: () => 0.9,
  })
  sampled.record('workflow_started', {
    workflow: 'outreach',
    stages: 1,
    resumed: false,
  })
  for (let step = 1; step <= 4; step += 1) {
    sampled.record('step_completed', {
      step,
      kind: 'tools',
      tools: ['send'],
    })
  }
  sampled.record('workflow_finished', { status: 'completed', stages: 4 })
  await sampled.flush()
  console.log('\n--- 采样 50%（random 固定为 0.9）---')
  console.log(`  accepted ${sampled.accepted}`)
  console.log(`  dropped  ${sampled.dropped}`)
  console.log(
    `  保留的事件 ${(await telemetry.read('demo-sampled')).map((e) => e.type).join(', ')}`
  )
  console.log(`  已发出的邮件 ${outbox.length} 封`)
} finally {
  await rm(directory, { recursive: true, force: true })
}
