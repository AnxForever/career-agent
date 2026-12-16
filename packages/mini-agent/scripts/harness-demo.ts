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
import { z } from 'zod'
import { resumeRun, runWithCheckpoint } from '../src/harness/run'
import type { RunRecord } from '../src/harness/store'
import { FileRunStore } from '../src/harness/store'
import { createScriptedAdapter, final, toolStep } from '../src/llm/scripted'
import { ToolRegistry } from '../src/tools'

/**
 * H1 in one script: a run with a side effect is interrupted after its first
 * tool call, then resumed from disk. The counter proves the first call was not
 * executed twice.
 */

const directory = await mkdtemp(join(tmpdir(), 'mini-agent-harness-demo-'))
const store = new FileRunStore(directory)
const executed: Record<string, number> = {}

const tools = new ToolRegistry().register({
  name: 'send',
  description: 'A side effect that must not run twice.',
  parameters: z.object({ id: z.string() }),
  execute: ({ id }) => {
    executed[id] = (executed[id] ?? 0) + 1
    return `sent ${id} (${executed[id]}x)`
  },
})

function print(title: string, record: RunRecord): void {
  console.log(`\n${title}`)
  console.log(`  status    ${record.status}`)
  console.log(`  steps     ${record.steps}`)
  console.log(`  toolCalls ${record.toolCalls}`)
  console.log(`  messages  ${record.messages.map((m) => m.role).join(' -> ')}`)
}

const controller = new AbortController()

try {
  try {
    await runWithCheckpoint('发送两封邮件', {
      store,
      runId: 'demo',
      llm: createScriptedAdapter([
        toolStep([
          { name: 'send', arguments: '{"id":"a"}' },
          { name: 'send', arguments: '{"id":"b"}' },
        ]),
      ]),
      tools,
      signal: controller.signal,
      // Simulate the process dying right after the first side effect.
      onEvent: (event) => {
        if (event.type === 'tool_result') controller.abort()
      },
    })
  } catch {
    // Expected: the simulated crash ends the first process.
  }

  print('第一次运行（中断后从磁盘读回）', await store.load('demo'))
  console.log('  已执行的副作用', executed)

  const resumed = await resumeRun('demo', {
    store,
    llm: createScriptedAdapter([final('两封邮件都已发送。')]),
    tools,
  })

  print('恢复之后（只补做缺失的工具调用）', resumed)
  console.log('  已执行的副作用', executed)
  console.log(
    `\n最终回答：${
      resumed.messages.filter((m) => m.role === 'assistant').at(-1)?.content
    }`
  )
} finally {
  await rm(directory, { recursive: true, force: true })
}
