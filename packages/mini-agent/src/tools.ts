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

import type { ToolCall, ToolDefinition, ToolSpec } from './contracts'

/**
 * Module 4: the toolbox. One registry owns the catalog, validates arguments,
 * bounds each call, and turns every failure into an observation instead of an
 * exception. Removing a tool is one `unregister` call; the loop never names
 * tools, so nothing else changes.
 */

export const DEFAULT_MAX_OBSERVATION_CHARS = 4_000
export const DEFAULT_TOOL_TIMEOUT_MS = 10_000

export interface ToolObservation {
  toolCallId: string
  name: string
  ok: boolean
  /** Always safe to append to the transcript. */
  content: string
}

export interface InvokeOptions {
  timeoutMs?: number
  maxChars?: number
}

interface RegisteredTool {
  spec: ToolSpec
  parse: (raw: unknown) => z.ZodSafeParseResult<unknown>
  execute: (input: unknown) => Promise<string> | string
}

export class ToolRegistry {
  readonly #tools = new Map<string, RegisteredTool>()

  register<Schema extends z.ZodType>(definition: ToolDefinition<Schema>): this {
    if (this.#tools.has(definition.name)) {
      throw new Error(`Tool is already registered: ${definition.name}`)
    }
    this.#tools.set(definition.name, {
      spec: {
        name: definition.name,
        description: definition.description,
        parameters: toJsonSchema(definition.parameters),
      },
      parse: (raw) => definition.parameters.safeParse(raw),
      execute: (input) => definition.execute(input as z.output<Schema>),
    })
    return this
  }

  unregister(name: string): boolean {
    return this.#tools.delete(name)
  }

  has(name: string): boolean {
    return this.#tools.has(name)
  }

  get names(): string[] {
    return [...this.#tools.keys()]
  }

  /** The catalog handed to the model on every call. */
  specs(): ToolSpec[] {
    return [...this.#tools.values()].map((tool) => tool.spec)
  }

  async invoke(
    call: ToolCall,
    options: InvokeOptions = {}
  ): Promise<ToolObservation> {
    const maxChars = options.maxChars ?? DEFAULT_MAX_OBSERVATION_CHARS
    const timeoutMs = options.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS
    const tool = this.#tools.get(call.name)

    if (!tool) {
      return observation(
        call,
        false,
        `Unknown tool "${call.name}". Available tools: ${
          this.names.join(', ') || '(none)'
        }`,
        maxChars
      )
    }

    let raw: unknown
    try {
      raw = JSON.parse(call.arguments)
    } catch {
      return observation(
        call,
        false,
        'Arguments must be a valid JSON object.',
        maxChars
      )
    }

    const parsed = tool.parse(raw)
    if (!parsed.success) {
      return observation(
        call,
        false,
        `Invalid arguments for "${call.name}": ${describeIssues(parsed.error)}`,
        maxChars
      )
    }

    try {
      // A tool must not be able to stall the loop or take it down.
      const output = await withTimeout(
        Promise.resolve(tool.execute(parsed.data)),
        timeoutMs
      )
      return observation(call, true, output, maxChars)
    } catch (error) {
      return observation(
        call,
        false,
        `Tool "${call.name}" failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
        maxChars
      )
    }
  }
}

function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { io: 'input' }) as Record<
    string,
    unknown
  >
  const parameters = { ...json }
  // Providers reject an unknown top-level key in a function schema.
  delete parameters.$schema
  return parameters
}

function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => {
      const path = issue.path.join('.') || '(root)'
      return `${path}: ${issue.message}`
    })
    .join('; ')
}

function observation(
  call: ToolCall,
  ok: boolean,
  content: string,
  maxChars: number
): ToolObservation {
  return {
    toolCallId: call.id,
    name: call.name,
    ok,
    content: truncate(content, maxChars),
  }
}

function truncate(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value
  const dropped = value.length - maxChars
  return `${value.slice(0, maxChars)}\n[truncated ${dropped} chars]`
}

function withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return operation
  const { promise, resolve, reject } = Promise.withResolvers<T>()
  const timer = setTimeout(() => {
    reject(new Error(`timed out after ${timeoutMs}ms`))
  }, timeoutMs)
  timer.unref?.()
  operation.then(
    (value) => {
      clearTimeout(timer)
      resolve(value)
    },
    (error) => {
      clearTimeout(timer)
      reject(error)
    }
  )
  return promise
}
