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

import { z } from 'zod'

import type {
  LlmAdapter,
  LlmReply,
  LlmRequest,
  Message,
  ToolCall,
  ToolSpec,
} from '../contracts'
import { AgentError } from '../errors'

/**
 * Module 3, one implementation: OpenAI-compatible chat completions with native
 * function calling. The loop only sees `LlmAdapter`, so this file can be
 * replaced by an Anthropic or local adapter without touching loop.ts.
 */

const DEFAULT_BASE_URL = 'https://api.openai.com/v1'
const DEFAULT_TIMEOUT_MS = 60_000
const DEFAULT_MAX_RETRIES = 2
const RETRY_BASE_DELAY_MS = 300

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface OpenAICompatibleConfig {
  apiKey: string
  model: string
  baseUrl?: string
  timeoutMs?: number
  maxRetries?: number
  temperature?: number
  /** Test seam; defaults to the runtime `fetch`. */
  fetchImpl?: FetchLike
}

class ProviderHttpError extends Error {
  readonly status: number

  constructor(status: number, detail: string) {
    super(`Provider returned HTTP ${status}: ${detail}`)
    this.name = 'ProviderHttpError'
    this.status = status
  }
}

export class OpenAIToolsAdapter implements LlmAdapter {
  readonly name = 'openai-compatible'
  readonly #config: Required<
    Pick<OpenAICompatibleConfig, 'apiKey' | 'model' | 'baseUrl'>
  > &
    Omit<OpenAICompatibleConfig, 'apiKey' | 'model' | 'baseUrl'>

  constructor(config: OpenAICompatibleConfig) {
    if (!config.apiKey.trim()) {
      throw new AgentError('config', 'An API key is required.', {
        scope: 'config',
      })
    }
    if (!config.model.trim()) {
      throw new AgentError('config', 'A model name is required.', {
        scope: 'config',
      })
    }
    this.#config = {
      ...config,
      baseUrl: (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, ''),
    }
  }

  async complete(request: LlmRequest): Promise<LlmReply> {
    const body = JSON.stringify({
      model: this.#config.model,
      messages: request.messages.map(toWireMessage),
      tools: request.tools.map(toWireTool),
      tool_choice: 'auto',
      ...(this.#config.temperature === undefined
        ? {}
        : { temperature: this.#config.temperature }),
    })

    const payload = await this.#request(body, request.signal)
    return toReply(payload)
  }

  async #request(body: string, signal?: AbortSignal): Promise<unknown> {
    const maxRetries = this.#config.maxRetries ?? DEFAULT_MAX_RETRIES
    let lastError: unknown

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        return await this.#attempt(body, signal)
      } catch (error) {
        lastError = error
        if (signal?.aborted) {
          throw new AgentError('cancelled', 'Model call cancelled.')
        }
        if (!isRetryable(error) || attempt === maxRetries) break
        await delay(RETRY_BASE_DELAY_MS * 2 ** attempt, signal)
      }
    }

    throw new AgentError(
      'model_error',
      'Model call failed after retries. Check the endpoint and retry.',
      { scope: 'model', cause: lastError }
    )
  }

  async #attempt(body: string, signal?: AbortSignal): Promise<unknown> {
    const controller = new AbortController()
    const timeoutMs = this.#config.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const timer = setTimeout(() => {
      controller.abort(new Error(`timed out after ${timeoutMs}ms`))
    }, timeoutMs)
    timer.unref?.()
    const forwardAbort = () => controller.abort(signal?.reason)
    signal?.addEventListener('abort', forwardAbort, { once: true })

    try {
      const response = await (this.#config.fetchImpl ?? fetch)(
        `${this.#config.baseUrl}/chat/completions`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${this.#config.apiKey}`,
          },
          body,
          signal: controller.signal,
        }
      )
      if (!response.ok) {
        const detail = (await response.text().catch(() => '')).slice(0, 300)
        throw new ProviderHttpError(response.status, detail)
      }
      return await response.json()
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', forwardAbort)
    }
  }
}

export function createAdapterFromEnv(
  env: NodeJS.ProcessEnv = process.env
): OpenAIToolsAdapter {
  const apiKey = env.OPENAI_API_KEY?.trim()
  const model = env.OPENAI_MODEL?.trim()
  if (!apiKey) {
    throw new AgentError(
      'config',
      'OPENAI_API_KEY is not set. Export it or pass a provider explicitly.',
      { scope: 'config' }
    )
  }
  if (!model) {
    throw new AgentError(
      'config',
      'OPENAI_MODEL is not set. Export it or pass a provider explicitly.',
      { scope: 'config' }
    )
  }
  return new OpenAIToolsAdapter({
    apiKey,
    model,
    baseUrl: env.OPENAI_BASE_URL?.trim() || undefined,
  })
}

function toWireMessage(message: Message): Record<string, unknown> {
  switch (message.role) {
    case 'system':
      return { role: 'system', content: message.content }
    case 'user':
      return { role: 'user', content: message.content }
    case 'tool':
      return {
        role: 'tool',
        tool_call_id: message.toolCallId,
        content: message.content,
      }
    case 'assistant': {
      const toolCalls = message.toolCalls ?? []
      return {
        role: 'assistant',
        // Providers require null content when the turn only carries calls.
        content: message.content || null,
        ...(toolCalls.length === 0
          ? {}
          : {
              tool_calls: toolCalls.map((call) => ({
                id: call.id,
                type: 'function',
                function: { name: call.name, arguments: call.arguments },
              })),
            }),
      }
    }
  }
}

function toWireTool(tool: ToolSpec): Record<string, unknown> {
  return {
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }
}

const ProviderResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullish(),
          tool_calls: z
            .array(
              z.object({
                id: z.string().optional(),
                function: z.object({
                  name: z.string().min(1),
                  arguments: z.string().optional(),
                }),
              })
            )
            .optional(),
        }),
      })
    )
    .min(1),
})

function toReply(payload: unknown): LlmReply {
  const parsed = ProviderResponseSchema.safeParse(payload)
  if (!parsed.success) {
    throw new AgentError('model_error', 'Provider response is malformed.', {
      scope: 'model',
    })
  }
  const message = parsed.data.choices[0]?.message
  if (!message) {
    throw new AgentError('model_error', 'Provider response has no message.', {
      scope: 'model',
    })
  }

  const content = message.content ?? ''
  const toolCalls = (message.tool_calls ?? []).map(
    (call, index): ToolCall => ({
      id: call.id || `call_${index + 1}`,
      name: call.function.name,
      arguments: call.function.arguments || '{}',
    })
  )

  if (toolCalls.length > 0) return { kind: 'tools', content, toolCalls }
  if (content.trim().length === 0) {
    throw new AgentError('model_error', 'Provider returned an empty message.', {
      scope: 'model',
    })
  }
  return { kind: 'final', content }
}

function isRetryable(error: unknown): boolean {
  if (error instanceof ProviderHttpError) {
    return error.status === 429 || error.status >= 500
  }
  return error instanceof TypeError
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve()
  const { promise, resolve } = Promise.withResolvers<void>()
  const timer = setTimeout(resolve, ms)
  timer.unref?.()
  return promise
}
