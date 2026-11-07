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

import { realpathSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { isAbsolute, resolve, sep } from 'node:path'
import { z } from 'zod'

import type { ToolDefinition } from '../contracts'

/**
 * Three demo tools, each teaching a different boundary:
 * - clock: a side-effect-free call with an optional argument and a default;
 * - calculate: deterministic computation the model should never guess;
 * - read_text_file: a scoped capability (root jail, size cap) rather than a
 *   raw shell.
 */

const clockParameters = z.object({
  timeZone: z
    .string()
    .default('Asia/Shanghai')
    .describe('IANA time zone name such as Europe/Berlin'),
})

export const clockTool: ToolDefinition<typeof clockParameters> = {
  name: 'clock',
  description:
    'Current date and time in an IANA time zone, for example Asia/Shanghai.',
  parameters: clockParameters,
  execute: (input) => {
    const now = new Date()
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone: input.timeZone,
      dateStyle: 'full',
      timeStyle: 'long',
    }).format(now)
    return `${formatted} (${now.toISOString()})`
  },
}

const calculateParameters = z.object({
  expression: z
    .string()
    .min(1)
    .max(200)
    .describe('Arithmetic expression such as (12+8)*3'),
})

export const calculateTool: ToolDefinition<typeof calculateParameters> = {
  name: 'calculate',
  description:
    'Evaluate an arithmetic expression with + - * / % and parentheses. ' +
    'Numbers only: no variables, functions, or units.',
  parameters: calculateParameters,
  execute: (input) => String(evaluate(input.expression)),
}

const readFileParameters = z.object({
  path: z
    .string()
    .min(1)
    .describe('Path relative to the workspace root, e.g. README.md'),
})

export function createReadTextFileTool(options: {
  root: string
  maxBytes?: number
}): ToolDefinition<typeof readFileParameters> {
  const root = realpathSync(options.root)
  const maxBytes = options.maxBytes ?? 16_384

  return {
    name: 'read_text_file',
    description:
      'Read a UTF-8 text file inside the workspace. Rejects absolute paths ' +
      'and paths that escape the workspace, including through symlinks.',
    parameters: readFileParameters,
    execute: async (input) => {
      const target = resolve(root, input.path)
      if (isAbsolute(input.path) || !isInside(root, target)) {
        throw new Error('path is outside the workspace')
      }
      // Resolve symlinks before the final check, not after.
      const realTarget = realpathSync(target)
      if (!isInside(root, realTarget)) {
        throw new Error('path resolves outside the workspace')
      }
      const content = await readFile(realTarget)
      if (content.byteLength > maxBytes) {
        throw new Error(`file is larger than ${maxBytes} bytes`)
      }
      return content.toString('utf8')
    },
  }
}

function isInside(root: string, target: string): boolean {
  return target === root || target.startsWith(`${root}${sep}`)
}

function evaluate(expression: string): number {
  const tokens = tokenize(expression)
  let position = 0

  const parseExpression = (): number => {
    let value = parseTerm()
    while (tokens[position] === '+' || tokens[position] === '-') {
      const operator = tokens[position]
      position += 1
      const right = parseTerm()
      value = operator === '+' ? value + right : value - right
    }
    return value
  }

  const parseTerm = (): number => {
    let value = parseFactor()
    while (
      tokens[position] === '*' ||
      tokens[position] === '/' ||
      tokens[position] === '%'
    ) {
      const operator = tokens[position]
      position += 1
      const right = parseFactor()
      if ((operator === '/' || operator === '%') && right === 0) {
        throw new Error('division by zero')
      }
      if (operator === '*') value *= right
      else if (operator === '/') value /= right
      else value %= right
    }
    return value
  }

  const parseFactor = (): number => {
    const token = tokens[position]
    if (token === '-') {
      position += 1
      return -parseFactor()
    }
    if (token === '+') {
      position += 1
      return parseFactor()
    }
    if (token === '(') {
      position += 1
      const value = parseExpression()
      if (tokens[position] !== ')')
        throw new Error('missing closing parenthesis')
      position += 1
      return value
    }
    if (token === undefined) throw new Error('unexpected end of expression')
    const value = Number(token)
    if (!Number.isFinite(value)) {
      throw new Error(`unexpected token "${token}"`)
    }
    position += 1
    return value
  }

  const value = parseExpression()
  if (position !== tokens.length) {
    throw new Error(`unexpected token "${tokens[position]}"`)
  }
  if (!Number.isFinite(value)) throw new Error('result is not finite')
  return value
}

function tokenize(expression: string): string[] {
  const tokens: string[] = []
  let index = 0

  while (index < expression.length) {
    const char = expression.charAt(index)
    if (/\s/.test(char)) {
      index += 1
      continue
    }
    const number = /^\d+(?:\.\d+)?/.exec(expression.slice(index))
    if (number) {
      tokens.push(number[0])
      index += number[0].length
      continue
    }
    if ('()+-*/%'.includes(char)) {
      tokens.push(char)
      index += 1
      continue
    }
    throw new Error(`unsupported character "${char}"`)
  }

  if (tokens.length === 0) throw new Error('expression is empty')
  return tokens
}
