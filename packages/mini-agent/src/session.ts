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

import type { Message } from './contracts'
import type { AgentOptions, AgentResult } from './loop'
import { runAgent } from './loop'

/**
 * Module 5: the conversation log. The model holds no state, so a session is a
 * transcript that is replayed on every call. Trimming drops whole turns:
 * cutting inside a turn would separate an assistant tool call from its tool
 * observations, and providers reject that transcript.
 */

export interface ChatSessionOptions {
  system?: string
  /** Soft cap over the transcript text; whole turns are dropped, never split. */
  maxHistoryChars?: number
}

export const DEFAULT_MAX_HISTORY_CHARS = 24_000

export class ChatSession {
  readonly #messages: Message[] = []
  readonly #system: string | undefined
  readonly #maxHistoryChars: number

  constructor(options: ChatSessionOptions = {}) {
    this.#system = options.system
    this.#maxHistoryChars = options.maxHistoryChars ?? DEFAULT_MAX_HISTORY_CHARS
  }

  get messages(): readonly Message[] {
    return this.#messages
  }

  reset(): void {
    this.#messages.length = 0
  }

  async ask(
    goal: string,
    options: Omit<AgentOptions, 'history' | 'system'>
  ): Promise<AgentResult> {
    const result = await runAgent(goal, {
      ...options,
      system: this.#system,
      history: this.#messages,
    })
    const kept = trimHistory(result.messages, this.#maxHistoryChars)
    this.#messages.length = 0
    this.#messages.push(...kept)
    return result
  }
}

/**
 * Keep the system message and the newest turns while the transcript is over
 * budget. At least one user turn always survives, so the session can continue.
 */
export function trimHistory(
  messages: readonly Message[],
  maxChars: number
): Message[] {
  const kept = messages.map((message) => ({ ...message }))
  if (!Number.isFinite(maxChars) || maxChars <= 0) return kept

  let total = totalChars(kept)
  while (total > maxChars) {
    const firstUser = kept.findIndex((message) => message.role === 'user')
    if (firstUser === -1) break
    const nextUser = kept.findIndex(
      (message, index) => index > firstUser && message.role === 'user'
    )
    if (nextUser === -1) break
    const removed = kept.splice(firstUser, nextUser - firstUser)
    total -= totalChars(removed)
  }
  return kept
}

function totalChars(messages: readonly Message[]): number {
  return messages.reduce((sum, message) => {
    const toolCalls =
      message.role === 'assistant'
        ? (message.toolCalls ?? []).reduce(
            (callSum, call) => callSum + call.arguments.length,
            0
          )
        : 0
    return sum + message.content.length + toolCalls
  }, 0)
}
