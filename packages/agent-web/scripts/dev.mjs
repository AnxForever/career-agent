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

import { execFile, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const extra = process.argv.slice(2)
const mounted =
  process.platform === 'linux' && process.cwd().startsWith('/mnt/')
const explicit = extra.some((arg) =>
  ['--turbo', '--turbopack', '--webpack'].includes(arg)
)
const hasPort = extra.some(
  (arg) => arg === '--port' || arg === '-p' || arg.startsWith('--port=')
)
const args = [
  fileURLToPath(import.meta.resolve('next/dist/bin/next')),
  'dev',
  ...(!explicit && mounted ? ['--webpack'] : []),
  ...(hasPort ? [] : ['--port', '3100']),
  ...extra,
]
const child = spawn(process.execPath, args, {
  stdio: 'inherit',
  windowsHide: true,
  env: {
    ...process.env,
    ...(mounted ? { WATCHPACK_POLLING: '1000' } : {}),
  },
})
let stopping = false
function stop() {
  if (stopping || child.exitCode !== null || child.signalCode !== null) return
  stopping = true
  if (process.platform === 'win32' && child.pid) {
    execFile(
      'taskkill.exe',
      ['/PID', String(child.pid), '/T', '/F'],
      { windowsHide: true },
      () => {
        if (child.exitCode === null && child.signalCode === null) child.kill()
      }
    )
  } else child.kill('SIGTERM')
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop)
process.on('message', (message) => {
  if (message?.type === 'local-app:stop') stop()
})
process.once('disconnect', stop)
child.on('error', () => {
  console.error('Unable to start the web development server.')
  process.exitCode = 1
  if (process.connected) process.disconnect()
})
child.on('exit', (code) => {
  process.exitCode = stopping ? 0 : (code ?? 1)
  if (process.connected) process.disconnect()
})
