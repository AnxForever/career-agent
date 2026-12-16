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
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  startChildProcessUntilReady,
  stopLocalApiProcess,
} from './local-app-process.mjs'

const readinessPattern = /READY (http:\/\/127\.0\.0\.1:\d+)/
const childEnvironment = { PATH: process.env.PATH }

test('closes an IPC child cleanly before reporting exit', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'yamlresume-ipc-test-'))
  const markerPath = join(directory, 'closed.txt')
  const code =
    "console.log('READY http://127.0.0.1:43128'); setInterval(() => {}, 1000); process.on('message', message => { if (message?.type === 'local-app:stop') { require('node:fs').writeFileSync(process.env.CLOSE_MARKER, 'closed'); process.exit(0) } })"
  let runtime
  try {
    runtime = await startChildProcessUntilReady({
      command: process.execPath,
      args: ['-e', code],
      cwd: directory,
      env: { ...childEnvironment, CLOSE_MARKER: markerPath },
      ipc: true,
      readinessPattern,
      startupTimeoutMs: 2000,
      processLabel: 'IPC probe',
    })
    assert.equal(runtime.child.connected, true)
    const stopped = await stopLocalApiProcess(runtime.child)
    assert.equal(stopped.code, 0)
    assert.equal(await readFile(markerPath, 'utf8'), 'closed')
  } finally {
    if (runtime) await stopLocalApiProcess(runtime.child).catch(() => undefined)
    await rm(directory, { recursive: true, force: true })
  }
})

test('waits for a readiness line split across output chunks', async () => {
  const code =
    "process.stdout.write('READY http://127.0.0.1:'); setTimeout(() => { process.stdout.write('43127\\n'); setInterval(() => {}, 1000) }, 10)"
  const runtime = await startChildProcessUntilReady({
    command: process.execPath,
    args: ['-e', code],
    cwd: tmpdir(),
    env: childEnvironment,
    readinessPattern,
    startupTimeoutMs: 2_000,
    processLabel: 'Probe process',
  })

  try {
    assert.equal(runtime.url, 'http://127.0.0.1:43127')
  } finally {
    await stopLocalApiProcess(runtime.child, 'SIGTERM', 'Probe process')
  }
})

test('fails immediately when the child exits and does not include its output', async () => {
  const startedAt = Date.now()
  const code =
    "console.error('PRIVATE_API_KEY=example-secret'); process.exit(7)"

  await assert.rejects(
    startChildProcessUntilReady({
      command: process.execPath,
      args: ['-e', code],
      cwd: tmpdir(),
      env: childEnvironment,
      readinessPattern,
      startupTimeoutMs: 10_000,
      processLabel: 'Probe process',
    }),
    (error) => {
      assert.match(error.message, /Probe process exited before readiness/)
      assert.doesNotMatch(error.message, /PRIVATE_API_KEY|example-secret/)
      return true
    }
  )

  assert.ok(Date.now() - startedAt < 2_000)
})

test('fails immediately when the process cannot be spawned', async () => {
  const startedAt = Date.now()

  await assert.rejects(
    startChildProcessUntilReady({
      command: join(tmpdir(), 'yamlresume-missing-command'),
      args: [],
      cwd: tmpdir(),
      env: childEnvironment,
      readinessPattern,
      startupTimeoutMs: 10_000,
      processLabel: 'Probe process',
    }),
    /Probe process could not start/
  )

  assert.ok(Date.now() - startedAt < 2_000)
})

test('honors a bounded startup timeout and stops only its own child', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'yamlresume-startup-test-'))
  const markerPath = join(directory, 'ticks.txt')
  const code =
    "const fs = require('node:fs'); let tick = 0; fs.writeFileSync(process.env.STARTUP_MARKER, '0'); setInterval(() => fs.writeFileSync(process.env.STARTUP_MARKER, String(++tick)), 10)"
  const unrelated = spawn(
    process.execPath,
    ['-e', 'setInterval(() => {}, 1000)'],
    {
      stdio: 'ignore',
    }
  )

  try {
    await once(unrelated, 'spawn')
    await assert.rejects(
      startChildProcessUntilReady({
        command: process.execPath,
        args: ['-e', code],
        cwd: directory,
        env: { ...childEnvironment, STARTUP_MARKER: markerPath },
        readinessPattern,
        startupTimeoutMs: 1_000,
        processLabel: 'Probe process',
      }),
      /Probe process did not become ready within 1000 ms/
    )

    const firstTicks = await readFile(markerPath, 'utf8')
    await new Promise((resolveWait) => setTimeout(resolveWait, 50))
    assert.equal(await readFile(markerPath, 'utf8'), firstTicks)
    assert.equal(unrelated.exitCode, null)
  } finally {
    unrelated.kill('SIGTERM')
    if (unrelated.exitCode === null) await once(unrelated, 'exit')
    await rm(directory, { recursive: true, force: true })
  }
})
