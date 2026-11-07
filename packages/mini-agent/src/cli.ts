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

import process from 'node:process'
import { createInterface } from 'node:readline/promises'
import type { LlmAdapter } from './contracts'
import { AgentError } from './errors'
import { createAdapterFromEnv } from './llm/openai-tools'
import { createScriptedAdapter, toolStep } from './llm/scripted'
import type { AgentEvent } from './loop'
import { DEFAULT_SYSTEM_PROMPT } from './prompt'
import { ChatSession } from './session'
import { ToolRegistry } from './tools'
import {
  calculateTool,
  clockTool,
  createReadTextFileTool,
} from './tools/builtin'

/**
 * Module 1: the entry point. It owns argument parsing, the toolbox,
 * the model choice, and printing; the loop owns none of those.
 */

function buildTools(): ToolRegistry {
  return new ToolRegistry()
    .register(clockTool)
    .register(calculateTool)
    .register(createReadTextFileTool({ root: process.cwd() }))
}

function demoAdapter(): LlmAdapter {
  return createScriptedAdapter([
    toolStep([{ name: 'clock', arguments: '{}' }]),
    (request) => {
      const observation = request.messages.at(-1)
      const value =
        observation?.role === 'tool' ? observation.content : 'no observation'
      return {
        kind: 'final',
        content: `演示：模型请求 clock 工具，工具结果回到对话后再作答 → ${value}`,
      }
    },
  ])
}

function formatEvent(event: AgentEvent): string {
  switch (event.type) {
    case 'model_reply':
      return event.kind === 'tools'
        ? `[step ${event.step}] model -> tool: ${event.toolCalls.join(', ')}`
        : `[step ${event.step}] model -> final answer`
    case 'tool_result':
      return `[step ${event.step}] tool ${event.name} ${
        event.ok ? 'ok' : 'failed'
      }: ${event.preview.replace(/\s+/g, ' ')}`
    case 'stop':
      return `[stop] ${event.reason} after ${event.steps} steps, ${event.toolCalls} tool calls`
  }
}

function report(error: unknown): void {
  if (error instanceof AgentError) {
    console.error(`error (${error.code}): ${error.message}`)
    return
  }
  console.error(`error: ${error instanceof Error ? error.message : error}`)
}

async function main(): Promise<number> {
  const args = process.argv.slice(2)
  const promptIndex = args.findIndex(
    (arg) => arg === '-p' || arg === '--prompt'
  )
  const prompt = promptIndex >= 0 ? args[promptIndex + 1] : undefined
  if (promptIndex >= 0 && !prompt) {
    console.error('--prompt needs a value')
    return 2
  }

  const tools = buildTools()
  const llm = args.includes('--demo') ? demoAdapter() : createAdapterFromEnv()
  const session = new ChatSession({ system: DEFAULT_SYSTEM_PROMPT })
  const ask = (goal: string) =>
    session.ask(goal, {
      llm,
      tools,
      onEvent: (event) => console.error(formatEvent(event)),
    })

  if (prompt) {
    console.log((await ask(prompt)).reply)
    return 0
  }

  const readline = createInterface({
    input: process.stdin,
    output: process.stdout,
  })
  try {
    for (;;) {
      const line = (await readline.question('you> ')).trim()
      if (line.length === 0 || line === '/exit') break
      if (line === '/reset') {
        session.reset()
        continue
      }
      try {
        console.log((await ask(line)).reply)
      } catch (error) {
        report(error)
      }
    }
  } finally {
    readline.close()
  }
  return 0
}

main().then(
  (code) => {
    process.exitCode = code
  },
  (error) => {
    report(error)
    process.exitCode = 1
  }
)
