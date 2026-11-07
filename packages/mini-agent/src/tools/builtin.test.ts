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

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { ToolRegistry } from '../tools'
import { calculateTool, clockTool, createReadTextFileTool } from './builtin'

describe('calculate', () => {
  const run = (expression: string) => calculateTool.execute({ expression })

  it('respects precedence and parentheses', async () => {
    expect(await run('2+3*4')).toBe('14')
    expect(await run('(2+3)*4')).toBe('20')
    expect(await run('-(2+3)/5')).toBe('-1')
  })

  it('rejects division by zero and unsupported input', async () => {
    expect(() => run('1/0')).toThrow('division by zero')
    expect(() => run('1+abc')).toThrow('unsupported character')
    expect(() => run('(1+2')).toThrow('missing closing parenthesis')
  })
})

describe('clock', () => {
  it('formats a known time zone', () => {
    const value = clockTool.execute({ timeZone: 'UTC' })
    expect(value).toContain('(2')
    expect(value).toMatch(/UTC/)
  })
})

describe('read_text_file', () => {
  const root = mkdtempSync(join(tmpdir(), 'mini-agent-'))
  writeFileSync(join(root, 'note.txt'), 'hello', 'utf8')

  const tools = new ToolRegistry().register(
    createReadTextFileTool({ root, maxBytes: 5 })
  )

  it('reads a file inside the workspace', async () => {
    const result = await tools.invoke({
      id: '1',
      name: 'read_text_file',
      arguments: '{"path":"note.txt"}',
    })
    expect(result.ok).toBe(true)
    expect(result.content).toBe('hello')
  })

  it('rejects traversal and absolute paths', async () => {
    const traversal = await tools.invoke({
      id: '2',
      name: 'read_text_file',
      arguments: '{"path":"../escape.txt"}',
    })
    expect(traversal.ok).toBe(false)
    expect(traversal.content).toContain('outside the workspace')

    const absolute = await tools.invoke({
      id: '3',
      name: 'read_text_file',
      arguments: JSON.stringify({ path: join(root, 'note.txt') }),
    })
    expect(absolute.ok).toBe(false)
  })
})
