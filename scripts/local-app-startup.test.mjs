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

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  DEFAULT_LOCAL_API_STARTUP_TIMEOUT_MS,
  LOCAL_API_STARTUP_TIMEOUT_ENV,
  MAX_LOCAL_API_STARTUP_TIMEOUT_MS,
  resolveLocalApiStartupTimeoutMs,
} from './local-app-startup.mjs'

const startupScriptPath = fileURLToPath(
  new URL('./local-app-startup.mjs', import.meta.url)
)

test('defaults to a bounded cold-start budget', () => {
  assert.equal(resolveLocalApiStartupTimeoutMs(undefined), 120_000)
  assert.equal(
    DEFAULT_LOCAL_API_STARTUP_TIMEOUT_MS,
    resolveLocalApiStartupTimeoutMs('')
  )
})

test('accepts a configured integer timeout in milliseconds', () => {
  assert.equal(resolveLocalApiStartupTimeoutMs('21916'), 21_916)
  assert.equal(
    resolveLocalApiStartupTimeoutMs(String(MAX_LOCAL_API_STARTUP_TIMEOUT_MS)),
    MAX_LOCAL_API_STARTUP_TIMEOUT_MS
  )
})

test('rejects invalid and out-of-range values without echoing them', () => {
  for (const value of [
    '0',
    '-1',
    '1.5',
    '300001',
    'OPENAI_API_KEY=must-not-appear',
  ]) {
    assert.throws(
      () => resolveLocalApiStartupTimeoutMs(value),
      (error) => {
        assert.match(error.message, new RegExp(LOCAL_API_STARTUP_TIMEOUT_ENV))
        assert.doesNotMatch(error.message, /OPENAI_API_KEY/)
        assert.doesNotMatch(error.message, /must-not-appear/)
        return true
      }
    )
  }
})

test('prints the validated timeout for the shell launcher', () => {
  const result = spawnSync(
    process.execPath,
    [startupScriptPath, '--print-timeout-ms'],
    {
      encoding: 'utf8',
      env: { ...process.env, [LOCAL_API_STARTUP_TIMEOUT_ENV]: '21916' },
    }
  )

  assert.equal(result.status, 0)
  assert.equal(result.stdout, '21916\n')
  assert.equal(result.stderr, '')
})

test('does not print invalid timeout input from the shell launcher', () => {
  const invalidValue = 'PRIVATE_VALUE=do-not-print'
  const result = spawnSync(
    process.execPath,
    [startupScriptPath, '--print-timeout-ms'],
    {
      encoding: 'utf8',
      env: { ...process.env, [LOCAL_API_STARTUP_TIMEOUT_ENV]: invalidValue },
    }
  )

  assert.equal(result.status, 1)
  assert.equal(result.stdout, '')
  assert.match(result.stderr, new RegExp(LOCAL_API_STARTUP_TIMEOUT_ENV))
  assert.doesNotMatch(result.stderr, /do-not-print/)
})
