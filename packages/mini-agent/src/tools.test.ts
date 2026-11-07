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

import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import type { ToolCall } from './contracts'
import { ToolRegistry } from './tools'
import { calculateTool } from './tools/builtin'

function call(name: string, args: string): ToolCall {
  return { id: 'call_1', name, arguments: args }
}

describe('ToolRegistry', () => {
  it('rejects duplicate names at registration time', () => {
    const tools = new ToolRegistry().register(calculateTool)
    expect(() => tools.register(calculateTool)).toThrow(
      'Tool is already registered: calculate'
    )
  })

  it('unregisters a tool so the model stops seeing it', async () => {
    const tools = new ToolRegistry().register(calculateTool)
    expect(tools.names).toEqual(['calculate'])
    expect(tools.unregister('calculate')).toBe(true)
    expect(tools.specs()).toEqual([])

    const result = await tools.invoke(call('calculate', '{"expression":"1"}'))
    expect(result.ok).toBe(false)
    expect(result.content).toContain('Available tools: (none)')
  })

  it('publishes a provider-ready JSON schema without $schema', () => {
    const [spec] = new ToolRegistry().register(calculateTool).specs()
    expect(spec?.parameters).toMatchObject({ type: 'object' })
    expect(spec?.parameters && '$schema' in spec.parameters).toBe(false)
    expect(spec?.description).toContain('arithmetic expression')
  })

  it('validates arguments before running the tool', async () => {
    const tools = new ToolRegistry().register(calculateTool)
    const result = await tools.invoke(call('calculate', '{"expression":42}'))
    expect(result.ok).toBe(false)
    expect(result.content).toContain('Invalid arguments for "calculate"')
    expect(result.content).toContain('expression')
  })

  it('reports invalid JSON without running the tool', async () => {
    const tools = new ToolRegistry().register(calculateTool)
    const result = await tools.invoke(call('calculate', 'not json'))
    expect(result.ok).toBe(false)
    expect(result.content).toBe('Arguments must be a valid JSON object.')
  })

  it('bounds a slow tool with a timeout observation', async () => {
    const tools = new ToolRegistry().register({
      name: 'slow',
      description: 'Never resolves.',
      parameters: z.object({}),
      execute: () => new Promise<string>(() => {}),
    })

    const result = await tools.invoke(call('slow', '{}'), { timeoutMs: 10 })
    expect(result.ok).toBe(false)
    expect(result.content).toBe('Tool "slow" failed: timed out after 10ms')
  })

  it('truncates oversized observations before they reach the transcript', async () => {
    const tools = new ToolRegistry().register({
      name: 'big',
      description: 'Returns a lot of text.',
      parameters: z.object({}),
      execute: () => 'x'.repeat(100),
    })

    const result = await tools.invoke(call('big', '{}'), { maxChars: 10 })
    expect(result.ok).toBe(true)
    expect(result.content).toBe('xxxxxxxxxx\n[truncated 90 chars]')
  })
})
