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

export type AgentErrorCode =
  | 'config'
  | 'cancelled'
  | 'model_error'
  | 'step_budget'
  | 'tool_budget'

export type AgentErrorScope = 'config' | 'model' | 'runtime'

/**
 * The one error type that crosses the loop boundary. Its message is safe to
 * show a user: prompts, credentials, and raw completions never go into it.
 */
export class AgentError extends Error {
  readonly code: AgentErrorCode
  readonly scope: AgentErrorScope

  constructor(
    code: AgentErrorCode,
    message: string,
    options: { scope?: AgentErrorScope; cause?: unknown } = {}
  ) {
    super(message)
    this.name = 'AgentError'
    this.code = code
    this.scope = options.scope ?? 'runtime'
    if (options.cause !== undefined) this.cause = options.cause
  }
}
