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

import type { Message } from './contracts'
import { createScriptedAdapter, final } from './llm/scripted'
import { ChatSession, trimHistory } from './session'
import { ToolRegistry } from './tools'
import { calculateTool } from './tools/builtin'

function registry(): ToolRegistry {
  return new ToolRegistry().register(calculateTool)
}

describe('ChatSession', () => {
  it('replays the earlier turn into the next model call', async () => {
    const llm = createScriptedAdapter([
      final('第一次回答'),
      final('第二次回答'),
    ])
    const session = new ChatSession({ system: 'system prompt' })

    await session.ask('第一问', { llm, tools: registry() })
    const second = await session.ask('第二问', { llm, tools: registry() })

    expect(llm.requests[1]?.messages.map((m) => m.role)).toEqual([
      'system',
      'user',
      'assistant',
      'user',
    ])
    expect(second.reply).toBe('第二次回答')
    expect(session.messages.at(-1)).toEqual({
      role: 'assistant',
      content: '第二次回答',
    })
  })

  it('clears the transcript on reset', async () => {
    const llm = createScriptedAdapter([final('a')])
    const session = new ChatSession({ system: 's' })
    await session.ask('q', { llm, tools: registry() })
    session.reset()
    expect(session.messages).toEqual([])
  })
})

describe('trimHistory', () => {
  const turn = (index: number): Message[] => [
    { role: 'user', content: `q${index}-${'x'.repeat(20)}` },
    {
      role: 'assistant',
      content: '',
      toolCalls: [
        { id: `c${index}`, name: 'calculate', arguments: '{"expression":"1"}' },
      ],
    },
    { role: 'tool', toolCallId: `c${index}`, name: 'calculate', content: '1' },
    { role: 'assistant', content: `a${index}-${'y'.repeat(20)}` },
  ]

  it('drops the oldest whole turn and never splits a tool call from its result', () => {
    const messages: Message[] = [
      { role: 'system', content: 'sys' },
      ...turn(1),
      ...turn(2),
    ]

    const kept = trimHistory(messages, 100)

    expect(kept[0]).toEqual({ role: 'system', content: 'sys' })
    expect(kept.map((m) => m.role)).toEqual([
      'system',
      'user',
      'assistant',
      'tool',
      'assistant',
    ])
    const firstUser = kept[1]
    expect(firstUser?.role).toBe('user')
    expect(firstUser?.role === 'user' ? firstUser.content : '').toContain('q2-')
    const toolIndex = kept.findIndex((m) => m.role === 'tool')
    expect(kept[toolIndex - 1]?.role).toBe('assistant')
  })

  it('keeps the only remaining turn even when it is over budget', () => {
    const messages: Message[] = [{ role: 'system', content: 'sys' }, ...turn(1)]
    const kept = trimHistory(messages, 10)
    expect(kept).toHaveLength(messages.length)
  })
})
