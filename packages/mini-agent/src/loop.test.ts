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

import type { LlmAdapter, Message } from './contracts'
import { AgentError } from './errors'
import { createScriptedAdapter, final, toolStep } from './llm/scripted'
import type { AgentCheckpointState, AgentEvent } from './loop'
import { runAgent } from './loop'
import { ToolRegistry } from './tools'
import { calculateTool } from './tools/builtin'

function registryWithCalculate(): ToolRegistry {
  return new ToolRegistry().register(calculateTool)
}

describe('runAgent', () => {
  it('runs a tool, appends the observation, and returns the next answer', async () => {
    const tools = registryWithCalculate()
    const llm = createScriptedAdapter([
      toolStep([{ name: 'calculate', arguments: '{"expression":"(2+3)*4"}' }]),
      final('结果是 20。'),
    ])
    const events: AgentEvent[] = []

    const result = await runAgent('算一下 (2+3)*4', {
      llm,
      tools,
      system: 'test',
      onEvent: (event) => events.push(event),
    })

    expect(result.reason).toBe('completed')
    expect(result.reply).toBe('结果是 20。')
    expect(result.steps).toBe(2)
    expect(result.toolCalls).toBe(1)

    const toolMessage = result.messages.find((m) => m.role === 'tool')
    expect(toolMessage?.content).toBe('20')
    // The loop replays the tool observation to the model on the next call.
    expect(llm.requests[1]?.messages.at(-1)?.role).toBe('tool')
    expect(events.map((event) => event.type)).toEqual([
      'model_reply',
      'tool_result',
      'model_reply',
      'stop',
    ])
    expect(events[1]).toMatchObject({
      type: 'tool_result',
      name: 'calculate',
      ok: true,
    })
  })

  it('reports an unknown tool to the model instead of throwing', async () => {
    const tools = registryWithCalculate()
    const llm = createScriptedAdapter([
      toolStep([{ name: 'search_web', arguments: '{"q":"x"}' }]),
      (request) => {
        const last = request.messages.at(-1)
        return {
          kind: 'final',
          content: `观察：${last?.content ?? ''}`,
        }
      },
    ])

    const result = await runAgent('搜索一下', { llm, tools })

    expect(result.reason).toBe('completed')
    expect(result.reply).toContain('Unknown tool "search_web"')
  })

  it('turns a throwing tool into an observation and keeps the loop alive', async () => {
    const tools = registryWithCalculate().register({
      name: 'explode',
      description: 'Always fails.',
      parameters: z.object({}),
      execute: () => {
        throw new Error('boom')
      },
    })
    const llm = createScriptedAdapter([
      toolStep([{ name: 'explode', arguments: '{}' }]),
      (request) => {
        const last = request.messages.at(-1)
        return { kind: 'final', content: `继续：${last?.content ?? ''}` }
      },
    ])

    const result = await runAgent('试试失败工具', { llm, tools })

    expect(result.reason).toBe('completed')
    expect(result.reply).toContain('Tool "explode" failed: boom')
  })

  it('stops at the tool budget without running the remaining calls', async () => {
    const tools = registryWithCalculate()
    const llm = createScriptedAdapter([
      toolStep([
        { name: 'calculate', arguments: '{"expression":"1+1"}' },
        { name: 'calculate', arguments: '{"expression":"2+2"}' },
      ]),
    ])

    const result = await runAgent('多调用几次', {
      llm,
      tools,
      maxToolCalls: 1,
    })

    expect(result.reason).toBe('tool_budget')
    expect(result.toolCalls).toBe(1)
    expect(result.messages.filter((m) => m.role === 'tool')).toHaveLength(1)
  })

  it('stops at the step budget when the model never answers', async () => {
    const tools = registryWithCalculate()
    const llm = createScriptedAdapter([
      toolStep([{ name: 'calculate', arguments: '{"expression":"1+1"}' }]),
      toolStep([{ name: 'calculate', arguments: '{"expression":"2+2"}' }]),
      toolStep([{ name: 'calculate', arguments: '{"expression":"3+3"}' }]),
    ])

    const result = await runAgent('无限循环', { llm, tools, maxSteps: 2 })

    expect(result.reason).toBe('step_budget')
    expect(result.steps).toBe(2)
    expect(llm.requests).toHaveLength(2)
  })

  it('surfaces model failures as a safe AgentError', async () => {
    const llm: LlmAdapter = {
      name: 'broken',
      complete: async () => {
        throw new Error('sk-secret prompt text')
      },
    }
    const tools = registryWithCalculate()

    const promise = runAgent('hi', { llm, tools })
    await expect(promise).rejects.toBeInstanceOf(AgentError)
    await expect(promise).rejects.toMatchObject({
      code: 'model_error',
      scope: 'model',
    })
    await promise.catch((error: AgentError) => {
      expect(error.message).not.toContain('sk-secret')
    })
  })

  it('refuses to start when the signal is already aborted', async () => {
    const llm = createScriptedAdapter([final('never')])
    const tools = registryWithCalculate()
    const controller = new AbortController()
    controller.abort()

    await expect(
      runAgent('hi', { llm, tools, signal: controller.signal })
    ).rejects.toMatchObject({ code: 'cancelled' })
    expect(llm.requests).toHaveLength(0)
  })

  it('keeps the seeded history and prepends the system prompt once', async () => {
    const history: Message[] = [
      { role: 'system', content: 'from history' },
      { role: 'user', content: 'earlier' },
      { role: 'assistant', content: 'earlier answer' },
    ]
    const llm = createScriptedAdapter([final('ok')])

    const result = await runAgent('next', {
      llm,
      tools: registryWithCalculate(),
      system: 'from options',
      history,
    })

    expect(
      result.messages.filter((message) => message.role === 'system')
    ).toHaveLength(1)
    expect(result.messages[0]).toEqual({
      role: 'system',
      content: 'from history',
    })
    expect(result.messages.at(-1)).toEqual({ role: 'assistant', content: 'ok' })
  })
})

describe('runAgent resume', () => {
  it('runs only the tool calls that have no observation yet', async () => {
    const counter: Record<string, number> = {}
    const tools = new ToolRegistry().register({
      name: 'do',
      description: 'Counts executions.',
      parameters: z.object({ key: z.string() }),
      execute: ({ key }) => {
        counter[key] = (counter[key] ?? 0) + 1
        return `${key}:${counter[key]}`
      },
    })
    const llm = createScriptedAdapter([
      (request) => ({
        kind: 'final',
        content: request.messages
          .filter((message) => message.role === 'tool')
          .map((message) => message.content)
          .join(','),
      }),
    ])
    const resume = {
      messages: [
        { role: 'user', content: '做两次' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [
            { id: 'call_1', name: 'do', arguments: '{"key":"a"}' },
            { id: 'call_2', name: 'do', arguments: '{"key":"b"}' },
          ],
        },
        {
          role: 'tool',
          toolCallId: 'call_1',
          name: 'do',
          content: 'a:1',
        },
      ] satisfies Message[],
      steps: 1,
      toolCalls: 1,
    }

    const result = await runAgent('做两次', { llm, tools, resume })

    // `a` was already recorded before the restart; only `b` runs again.
    expect(counter).toEqual({ b: 1 })
    expect(result.reason).toBe('completed')
    expect(result.reply).toBe('a:1,b:1')
    expect(result.steps).toBe(2)
    expect(result.toolCalls).toBe(2)
  })

  it('does not spend a model call when the transcript already ends in an answer', async () => {
    const llm = createScriptedAdapter([])

    const result = await runAgent('ignored', {
      llm,
      tools: registryWithCalculate(),
      resume: {
        messages: [
          { role: 'user', content: '算一下' },
          { role: 'assistant', content: '20' },
        ],
        steps: 2,
        toolCalls: 0,
      },
    })

    expect(result.reason).toBe('completed')
    expect(result.reply).toBe('20')
    expect(llm.requests).toHaveLength(0)
  })

  it('treats the restored counters as already spent budget', async () => {
    const llm = createScriptedAdapter([])

    const result = await runAgent('算一下', {
      llm,
      tools: registryWithCalculate(),
      maxSteps: 2,
      resume: {
        messages: [{ role: 'user', content: '算一下' }],
        steps: 2,
        toolCalls: 0,
      },
    })

    expect(result.reason).toBe('step_budget')
    expect(llm.requests).toHaveLength(0)
  })

  it('stops before a pending call that would exceed the tool budget', async () => {
    const counter: Record<string, number> = {}
    const tools = new ToolRegistry().register({
      name: 'do',
      description: 'Counts executions.',
      parameters: z.object({ key: z.string() }),
      execute: ({ key }) => {
        counter[key] = (counter[key] ?? 0) + 1
        return key
      },
    })

    const result = await runAgent('做一次', {
      llm: createScriptedAdapter([]),
      tools,
      maxToolCalls: 1,
      resume: {
        messages: [
          { role: 'user', content: '做一次' },
          {
            role: 'assistant',
            content: '',
            toolCalls: [{ id: 'call_1', name: 'do', arguments: '{"key":"a"}' }],
          },
        ],
        steps: 1,
        toolCalls: 1,
      },
    })

    expect(result.reason).toBe('tool_budget')
    expect(counter).toEqual({})
  })

  it('refuses to settle a pending call after cancellation', async () => {
    const counter: Record<string, number> = {}
    const tools = new ToolRegistry().register({
      name: 'do',
      description: 'Counts executions.',
      parameters: z.object({ key: z.string() }),
      execute: ({ key }) => {
        counter[key] = (counter[key] ?? 0) + 1
        return key
      },
    })
    const controller = new AbortController()
    controller.abort()

    await expect(
      runAgent('做一次', {
        llm: createScriptedAdapter([]),
        tools,
        signal: controller.signal,
        resume: {
          messages: [
            { role: 'user', content: '做一次' },
            {
              role: 'assistant',
              content: '',
              toolCalls: [
                { id: 'call_1', name: 'do', arguments: '{"key":"a"}' },
              ],
            },
          ],
          steps: 1,
          toolCalls: 0,
        },
      })
    ).rejects.toMatchObject({ code: 'cancelled' })
    expect(counter).toEqual({})
  })

  it('hands the harness a copy of every state change', async () => {
    const states: AgentCheckpointState[] = []
    const llm = createScriptedAdapter([
      toolStep([{ name: 'calculate', arguments: '{"expression":"1+1"}' }]),
      final('2'),
    ])

    await runAgent('算一下', {
      llm,
      tools: registryWithCalculate(),
      onCheckpoint: (state) => states.push(state),
    })

    expect(states.map((state) => state.messages.length)).toEqual([1, 2, 3, 4])
    // The first snapshot is a copy; appending a tool result must not grow it.
    expect(states[0]?.messages).toHaveLength(1)
    expect(states.at(-1)).toMatchObject({ steps: 2, toolCalls: 1, reply: '2' })
  })
})
