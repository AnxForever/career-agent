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

import type { Message } from '../contracts'
import { AgentError } from '../errors'
import { OpenAIToolsAdapter } from './openai-tools'

interface Captured {
  body: Record<string, unknown>
  authorization: string
}

function adapterWith(
  responses: Response[],
  captured: Captured[] = []
): OpenAIToolsAdapter {
  let index = 0
  return new OpenAIToolsAdapter({
    apiKey: 'test-key',
    model: 'test-model',
    maxRetries: 1,
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      captured.push({
        body,
        authorization: String(
          (init?.headers as Record<string, string> | undefined)?.authorization
        ),
      })
      const response = responses[index]
      index += 1
      if (!response) throw new Error('no scripted response')
      return response
    },
  })
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('OpenAIToolsAdapter', () => {
  it('sends tool schemas and parses a tool call', async () => {
    const captured: Captured[] = []
    const adapter = adapterWith(
      [
        jsonResponse({
          choices: [
            {
              message: {
                content: '',
                tool_calls: [
                  {
                    id: 'call_9',
                    function: {
                      name: 'calculate',
                      arguments: '{"expression":"2+2"}',
                    },
                  },
                ],
              },
            },
          ],
        }),
      ],
      captured
    )

    const reply = await adapter.complete({
      messages: [{ role: 'user', content: 'hi' }],
      tools: [
        {
          name: 'calculate',
          description: 'calc',
          parameters: { type: 'object', properties: {} },
        },
      ],
    })

    expect(captured[0]?.authorization).toBe('Bearer test-key')
    expect(captured[0]?.body.tool_choice).toBe('auto')
    expect(captured[0]?.body.model).toBe('test-model')
    expect(
      (captured[0]?.body.tools as Array<Record<string, unknown>>)[0]
    ).toMatchObject({ type: 'function' })
    expect(reply).toEqual({
      kind: 'tools',
      content: '',
      toolCalls: [
        { id: 'call_9', name: 'calculate', arguments: '{"expression":"2+2"}' },
      ],
    })
  })

  it('maps a full transcript, including tool turns, to the wire format', async () => {
    const captured: Captured[] = []
    const adapter = adapterWith(
      [jsonResponse({ choices: [{ message: { content: 'done' } }] })],
      captured
    )
    const messages: Message[] = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'q' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'c1', name: 'calculate', arguments: '{}' }],
      },
      { role: 'tool', toolCallId: 'c1', name: 'calculate', content: '4' },
    ]

    const reply = await adapter.complete({ messages, tools: [] })

    expect(reply).toEqual({ kind: 'final', content: 'done' })
    const wire = captured[0]?.body.messages as Array<Record<string, unknown>>
    expect(wire[0]).toEqual({ role: 'system', content: 'sys' })
    expect(wire[2]).toMatchObject({
      role: 'assistant',
      content: null,
      tool_calls: [
        { id: 'c1', type: 'function', function: { name: 'calculate' } },
      ],
    })
    expect(wire[3]).toEqual({
      role: 'tool',
      tool_call_id: 'c1',
      content: '4',
    })
  })

  it('retries a 500 response once and then succeeds', async () => {
    const captured: Captured[] = []
    const adapter = adapterWith(
      [
        jsonResponse({ error: 'boom' }, 500),
        jsonResponse({ choices: [{ message: { content: 'recovered' } }] }),
      ],
      captured
    )

    const reply = await adapter.complete({
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    })

    expect(reply).toEqual({ kind: 'final', content: 'recovered' })
    expect(captured).toHaveLength(2)
  })

  it('does not retry a 400 response', async () => {
    const adapter = adapterWith([jsonResponse({ error: 'bad' }, 400)])

    await expect(
      adapter.complete({
        messages: [{ role: 'user', content: 'hi' }],
        tools: [],
      })
    ).rejects.toMatchObject({ code: 'model_error' })
  })

  it('rejects malformed provider payloads', async () => {
    const adapter = adapterWith([jsonResponse({ choices: [] })])

    await expect(
      adapter.complete({
        messages: [{ role: 'user', content: 'hi' }],
        tools: [],
      })
    ).rejects.toMatchObject({ code: 'model_error' })
  })

  it('refuses to construct without an API key', () => {
    expect(() => new OpenAIToolsAdapter({ apiKey: '  ', model: 'm' })).toThrow(
      AgentError
    )
  })
})
