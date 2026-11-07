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

import type { LlmAdapter, LlmReply, LlmRequest } from '../contracts'

/**
 * A deterministic model for tests and demos: each call consumes one scripted
 * step. Tests then assert what the loop did, not what a live model guessed.
 */

export type ScriptedStep = (request: LlmRequest) => LlmReply | Promise<LlmReply>

export interface ScriptedAdapter extends LlmAdapter {
  /** Every request the loop sent, in order. */
  readonly requests: LlmRequest[]
  /** How many scripted steps are still unused. */
  readonly remaining: number
}

export function createScriptedAdapter(steps: ScriptedStep[]): ScriptedAdapter {
  const requests: LlmRequest[] = []
  let index = 0

  return {
    name: 'scripted',
    requests,
    get remaining(): number {
      return steps.length - index
    },
    async complete(request) {
      // The loop keeps appending to the live transcript, so record a copy:
      // a request must describe what the model saw, not what came later.
      requests.push({
        messages: request.messages.map((message) =>
          message.role === 'assistant'
            ? {
                ...message,
                toolCalls: message.toolCalls?.map((call) => ({ ...call })),
              }
            : { ...message }
        ),
        tools: request.tools.map((tool) => ({ ...tool })),
        signal: request.signal,
      })
      const step = steps[index]
      if (!step) {
        throw new Error(`Script exhausted after ${index} model calls.`)
      }
      index += 1
      return step(request)
    },
  }
}

export function final(content: string): ScriptedStep {
  return () => ({ kind: 'final', content })
}

export function toolStep(
  calls: Array<{ name: string; arguments: string }>,
  content = ''
): ScriptedStep {
  return () => ({
    kind: 'tools',
    content,
    toolCalls: calls.map((call, index) => ({
      id: `call_${index + 1}`,
      name: call.name,
      arguments: call.arguments,
    })),
  })
}
