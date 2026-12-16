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

import { startAgentApiServer } from '../packages/resume-agent-api/dist/server.js'

let runtime
let closing = false
const close = async () => {
  if (closing) return
  closing = true
  try {
    await runtime?.close()
    process.exit(0)
  } catch {
    console.error('Local API could not close cleanly.')
    process.exit(1)
  }
}
process.on('message', (message) => {
  if (message?.type === 'local-app:stop') void close()
})
process.once('disconnect', () => void close())
process.once('SIGINT', () => void close())
process.once('SIGTERM', () => void close())
try {
  runtime = await startAgentApiServer({ logger: console.log })
  if (closing) {
    await runtime.close()
    process.exit(0)
  }
} catch {
  console.error('Local API could not start. Check its runtime configuration.')
  process.exitCode = 1
  if (process.connected) process.disconnect()
}
