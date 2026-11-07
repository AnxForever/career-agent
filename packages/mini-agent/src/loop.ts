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

import type { LlmAdapter, LlmReply, Message } from './contracts'
import { AgentError } from './errors'
import type { ToolRegistry } from './tools'

/**
 * Module 2: the main loop. Call the model; if it asked for tools, run them,
 * append the observations, call the model again. Stop on a final answer or on
 * a budget. It never names a tool and never builds a provider request.
 */

export const DEFAULT_MAX_STEPS = 6
export const DEFAULT_MAX_TOOL_CALLS = 8

export type AgentStopReason = 'completed' | 'step_budget' | 'tool_budget'

export type AgentEvent =
  | {
      type: 'model_reply'
      step: number
      kind: LlmReply['kind']
      toolCalls: string[]
    }
  | {
      type: 'tool_result'
      step: number
      name: string
      ok: boolean
      preview: string
    }
  | {
      type: 'stop'
      reason: AgentStopReason
      steps: number
      toolCalls: number
    }

export interface AgentOptions {
  llm: LlmAdapter
  tools: ToolRegistry
  /** Module 6: optional, but almost every useful agent has one. */
  system?: string
  /** Earlier turns, so the entry point and the transcript stay separate. */
  history?: readonly Message[]
  maxSteps?: number
  maxToolCalls?: number
  onEvent?: (event: AgentEvent) => void
  signal?: AbortSignal
}

export interface AgentResult {
  reason: AgentStopReason
  /** The last assistant text; empty when the model never answered. */
  reply: string
  steps: number
  toolCalls: number
  /** The complete transcript, including the new turn. */
  messages: Message[]
}

export async function runAgent(
  goal: string,
  options: AgentOptions
): Promise<AgentResult> {
  const messages = seedMessages(options)
  messages.push({ role: 'user', content: goal })

  const maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS
  const maxToolCalls = options.maxToolCalls ?? DEFAULT_MAX_TOOL_CALLS
  let steps = 0
  let toolCalls = 0
  let reply = ''

  const emit = (event: AgentEvent): void => {
    try {
      options.onEvent?.(event)
    } catch {
      // Observers are diagnostics: a broken listener must not kill the run.
    }
  }

  const finish = (reason: AgentStopReason): AgentResult => {
    emit({ type: 'stop', reason, steps, toolCalls })
    return { reason, reply, steps, toolCalls, messages }
  }

  while (steps < maxSteps) {
    if (options.signal?.aborted) {
      throw new AgentError('cancelled', 'Run cancelled.')
    }
    steps += 1

    let modelReply: LlmReply
    try {
      modelReply = await options.llm.complete({
        messages,
        tools: options.tools.specs(),
        signal: options.signal,
      })
    } catch (error) {
      throw toAgentError(error)
    }

    emit({
      type: 'model_reply',
      step: steps,
      kind: modelReply.kind,
      toolCalls:
        modelReply.kind === 'tools'
          ? modelReply.toolCalls.map((call) => call.name)
          : [],
    })
    reply = modelReply.content

    if (modelReply.kind === 'final') {
      if (reply.trim().length === 0) {
        throw new AgentError('model_error', 'Model returned an empty answer.', {
          scope: 'model',
        })
      }
      messages.push({ role: 'assistant', content: reply })
      return finish('completed')
    }

    if (modelReply.toolCalls.length === 0) {
      throw new AgentError(
        'model_error',
        'Model asked for tools without naming any.',
        { scope: 'model' }
      )
    }

    messages.push({
      role: 'assistant',
      content: modelReply.content,
      toolCalls: modelReply.toolCalls,
    })

    for (const call of modelReply.toolCalls) {
      if (toolCalls >= maxToolCalls) return finish('tool_budget')
      toolCalls += 1
      const result = await options.tools.invoke(call)
      messages.push({
        role: 'tool',
        toolCallId: result.toolCallId,
        name: result.name,
        content: result.content,
      })
      emit({
        type: 'tool_result',
        step: steps,
        name: result.name,
        ok: result.ok,
        preview: result.content.slice(0, 160),
      })
    }
  }

  return finish('step_budget')
}

function seedMessages(options: AgentOptions): Message[] {
  const history = (options.history ?? []).map(cloneMessage)
  const system = options.system?.trim()
  if (!system || history[0]?.role === 'system') return history
  return [{ role: 'system', content: system }, ...history]
}

function cloneMessage(message: Message): Message {
  if (message.role !== 'assistant') return { ...message }
  return {
    ...message,
    toolCalls: message.toolCalls?.map((call) => ({ ...call })),
  }
}

function toAgentError(error: unknown): AgentError {
  if (error instanceof AgentError) return error
  if (error instanceof Error && error.name === 'AbortError') {
    return new AgentError('cancelled', 'Run cancelled.', { cause: error })
  }
  // Provider text can contain the prompt; keep it in `cause` only.
  return new AgentError(
    'model_error',
    'Model call failed. Check the provider configuration and retry.',
    { scope: 'model', cause: error }
  )
}
