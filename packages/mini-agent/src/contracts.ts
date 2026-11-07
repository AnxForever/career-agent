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

import type { z } from 'zod'

/**
 * Module 1 and 5 of the minimal agent: the shapes that cross module
 * boundaries. Nothing here knows about a provider, a loop, or a tool.
 */

/** One tool invocation requested by the model, before validation. */
export interface ToolCall {
  /** Provider-assigned id; the observation is echoed back under it. */
  id: string
  name: string
  /** Raw JSON text from the model. Parsed and validated before execution. */
  arguments: string
}

/**
 * The conversation log. A model is stateless, so every model call receives
 * the whole list and the loop keeps appending to it.
 */
export type Message =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string }

/** Everything the model is allowed to know about a tool. */
export interface ToolSpec {
  name: string
  description: string
  parameters: Record<string, unknown>
}

/** A tool: JSON Schema for the model, Zod for the runtime. */
export interface ToolDefinition<Schema extends z.ZodType = z.ZodType> {
  name: string
  description: string
  parameters: Schema
  execute: (input: z.output<Schema>) => Promise<string> | string
}

/** Model reply: a final answer, or a request to run tools and continue. */
export type LlmReply =
  | { kind: 'final'; content: string }
  | { kind: 'tools'; content: string; toolCalls: ToolCall[] }

export interface LlmRequest {
  messages: readonly Message[]
  tools: readonly ToolSpec[]
  signal?: AbortSignal
}

/**
 * Module 3: the only surface the loop knows about a provider. Swapping
 * OpenAI-compatible, Anthropic, or a scripted test model never edits loop.ts.
 */
export interface LlmAdapter {
  readonly name: string
  complete(request: LlmRequest): Promise<LlmReply>
}
