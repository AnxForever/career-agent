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

import { readFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildLocalApi } from './local-app-build.mjs'
import { resolveLocalAppConfig } from './local-app-config.mjs'
import {
  startLocalApiProcess,
  startChildProcessUntilReady,
  stopLocalApiProcess,
} from './local-app-process.mjs'
import {
  LOCAL_API_STARTUP_TIMEOUT_ENV,
  resolveLocalApiStartupTimeoutMs,
} from './local-app-startup.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const environmentFile =
  process.env.RESUME_AGENT_LOCAL_ENV_FILE || path.join(root, '.env.local-app')

async function waitForHttp(url, child, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null)
      throw new Error('Web process stopped during startup.')
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(3000) })
      await response.body?.cancel()
      if (response.ok) return
    } catch {}
    await new Promise((resolveWait) => setTimeout(resolveWait, 200))
  }
  throw new Error('Web did not become ready within the startup budget.')
}

async function main() {
  let localEnvText = ''
  try {
    localEnvText = await readFile(environmentFile, 'utf8')
  } catch (error) {
    if (error.code !== 'ENOENT' || process.env.RESUME_AGENT_LOCAL_ENV_FILE)
      throw new Error(
        'The configured local environment file could not be read.'
      )
  }
  const config = resolveLocalAppConfig({ root, localEnvText })
  await mkdir(config.temporaryDirectory, { recursive: true, mode: 0o700 })
  await mkdir(config.environment.TECTONIC_CACHE_DIR, { recursive: true })
  const startupTimeoutMs = resolveLocalApiStartupTimeoutMs(
    config.environment[LOCAL_API_STARTUP_TIMEOUT_ENV]
  )
  console.log(
    'Building the local API with native Node ' +
      process.versions.node +
      ' (' +
      process.platform +
      ')...'
  )
  buildLocalApi(root, config.environment)
  let api
  let web
  let closing
  const close = () => {
    closing ??= (async () => {
      if (api) await stopLocalApiProcess(api.child).catch(() => undefined)
      if (web)
        await stopLocalApiProcess(web.child, 'SIGTERM', 'Local Web').catch(
          () => undefined
        )
    })()
    return closing
  }
  const shutdown = () => void close().then(() => process.exit(0))
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
  process.once('SIGHUP', shutdown)
  try {
    api = await startLocalApiProcess(config.databasePath, config.environment, {
      startupTimeoutMs,
    })
    const webEnvironment = {
      ...config.environment,
      AGENT_API_INTERNAL_URL: api.url,
      FORCE_COLOR: '0',
    }
    for (const name of Object.keys(webEnvironment)) {
      if (name.startsWith('OPENAI_') || name.startsWith('RESUME_AGENT_'))
        delete webEnvironment[name]
    }
    web = await startChildProcessUntilReady({
      command: process.execPath,
      args: [
        path.join(root, 'packages/agent-web/scripts/dev.mjs'),
        '--hostname',
        '127.0.0.1',
        '--port',
        String(config.webPort),
      ],
      cwd: path.join(root, 'packages/agent-web'),
      env: webEnvironment,
      ipc: true,
      readinessPattern: /Local:\s+(http:\/\/[^\s]+)/,
      startupTimeoutMs,
      processLabel: 'Local Web',
    })
    await waitForHttp(web.url, web.child, startupTimeoutMs)
    console.log('API   ' + api.url)
    console.log('Web   http://localhost:' + config.webPort)
    console.log('Data  ' + config.databasePath)
    console.log(
      'Mode  ' +
        (config.environment.RESUME_AGENT_LLM_PROVIDER === 'offline'
          ? 'offline'
          : 'configured model') +
        '; local single-user'
    )
    console.log('Ready. Press Ctrl+C to stop both services.')
    const children = [api.child, web.child]
    await new Promise((resolveExit, rejectExit) => {
      for (const child of children) {
        if (child.exitCode !== null || child.signalCode !== null) {
          rejectExit(new Error('A local service stopped.'))
          return
        }
        child.once('exit', () =>
          closing
            ? resolveExit()
            : rejectExit(new Error('A local service stopped.'))
        )
      }
    })
  } finally {
    await close()
  }
}
main().catch(() => {
  console.error(
    'Local app could not start. Check ports, pnpm build output and the private runtime configuration.'
  )
  process.exitCode = 1
})
