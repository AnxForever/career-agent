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

import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const LOCAL_API_STARTUP_TIMEOUT_ENV =
  'RESUME_AGENT_LOCAL_API_STARTUP_TIMEOUT_MS'
export const DEFAULT_LOCAL_API_STARTUP_TIMEOUT_MS = 120_000
export const MAX_LOCAL_API_STARTUP_TIMEOUT_MS = 300_000

export function resolveLocalApiStartupTimeoutMs(
  value = process.env[LOCAL_API_STARTUP_TIMEOUT_ENV]
) {
  if (value === undefined || value === '') {
    return DEFAULT_LOCAL_API_STARTUP_TIMEOUT_MS
  }

  if (!/^\d+$/.test(value)) {
    throw new Error(
      `${LOCAL_API_STARTUP_TIMEOUT_ENV} must be an integer from 1 to ${MAX_LOCAL_API_STARTUP_TIMEOUT_MS}.`
    )
  }

  const timeoutMs = Number(value)
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > MAX_LOCAL_API_STARTUP_TIMEOUT_MS
  ) {
    throw new Error(
      `${LOCAL_API_STARTUP_TIMEOUT_ENV} must be an integer from 1 to ${MAX_LOCAL_API_STARTUP_TIMEOUT_MS}.`
    )
  }

  return timeoutMs
}

function main() {
  const [argument, ...extraArguments] = process.argv.slice(2)
  if (argument !== '--print-timeout-ms' || extraArguments.length > 0) {
    throw new Error(
      'Usage: node scripts/local-app-startup.mjs --print-timeout-ms'
    )
  }
  process.stdout.write(`${resolveLocalApiStartupTimeoutMs()}\n`)
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    main()
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : 'Local startup configuration is invalid.'}\n`
    )
    process.exitCode = 1
  }
}
