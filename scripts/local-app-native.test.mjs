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
import test from 'node:test'
import { resolveLocalAppConfig } from './local-app-config.mjs'

test('native Windows defaults keep data and compiler cache on the workspace drive', () => {
  const config = resolveLocalAppConfig({
    root: 'D:\\yamlresume',
    platform: 'win32',
    baseEnv: { Path: 'C:\\node' },
  })
  assert.equal(
    config.databasePath,
    'D:\\yamlresume\\.data\\resume-agent\\local-app.sqlite'
  )
  assert.equal(
    config.environment.TECTONIC_CACHE_DIR,
    'D:\\yamlresume\\.data\\tectonic-cache'
  )
  assert.equal(
    config.environment.TMP,
    'D:\\yamlresume\\.data\\resume-agent\\tmp'
  )
  assert.equal(config.environment.RESUME_AGENT_AUTH_MODE, 'disabled')
  assert.equal(config.environment.RESUME_AGENT_LLM_PROVIDER, 'offline')
  assert.equal(config.environment.RESUME_AGENT_PDF_NATIVE_COMPILER, 'tectonic')
  assert.equal(config.environment.TMPDIR, config.temporaryDirectory)
  assert.equal(config.environment.XDG_CACHE_HOME, 'D:\\yamlresume\\.data\\cache')
  assert.ok(
    config.environment.PATH.startsWith(
      'D:\\yamlresume\\.data\\tools\\tectonic;'
    )
  )
  assert.equal(config.environment.Path, undefined)
})

test('local builds inherit task write paths without runtime model credentials', async () => {
  const { localApiBuildEnvironment } = await import('./local-app-build.mjs')
  const input = {
    TEMP: 'D:\\yamlresume\\.data\\tmp',
    TMP: 'D:\\yamlresume\\.data\\tmp',
    XDG_CACHE_HOME: 'D:\\yamlresume\\.data\\cache',
    PATH: 'D:\\node',
    OPENAI_API_KEY: 'synthetic-build-secret',
    OPENAI_BASE_URL: 'https://example.invalid',
    RESUME_AGENT_LLM_PROVIDER: 'openai-compatible',
  }
  const originalKey = input.OPENAI_API_KEY
  const built = localApiBuildEnvironment(input)
  assert.equal(built.TEMP, input.TEMP)
  assert.equal(built.TMP, input.TMP)
  assert.equal(built.XDG_CACHE_HOME, input.XDG_CACHE_HOME)
  assert.equal(built.OPENAI_API_KEY, undefined)
  assert.equal(built.OPENAI_BASE_URL, undefined)
  assert.equal(built.RESUME_AGENT_LLM_PROVIDER, undefined)
  assert.equal(input.OPENAI_API_KEY, originalKey)
})

test('explicit local configuration wins over ambient credentials without mutating them', () => {
  const baseEnv = { OPENAI_API_KEY: 'ambient-example', PORT: '9999' }
  const config = resolveLocalAppConfig({
    root: 'D:\\yamlresume',
    platform: 'win32',
    baseEnv,
    localEnvText:
      'RESUME_AGENT_LLM_PROVIDER=openai-compatible\nOPENAI_API_KEY=file-example\nOPENAI_MODEL=example-model\nPORT=8879\nRESUME_AGENT_WEB_PORT=3131',
  })
  assert.equal(config.environment.OPENAI_API_KEY, 'file-example')
  assert.equal(
    config.environment.RESUME_AGENT_LLM_PROVIDER,
    'openai-compatible'
  )
  assert.equal(config.apiPort, 8879)
  assert.equal(config.webPort, 3131)
  assert.equal(baseEnv.OPENAI_API_KEY, 'ambient-example')
})

test('offline mode cannot be activated by an ambient model credential', () => {
  const config = resolveLocalAppConfig({
    root: 'D:\\yamlresume',
    platform: 'win32',
    baseEnv: {
      OPENAI_API_KEY: 'ambient-example',
      OPENAI_BASE_URL: 'https://example.invalid',
    },
  })
  assert.equal(config.environment.OPENAI_API_KEY, undefined)
  assert.equal(config.environment.OPENAI_BASE_URL, undefined)
})

test('maps an existing mounted-drive database path and rejects unmappable WSL paths', () => {
  const options = { root: 'D:\\yamlresume', platform: 'win32', baseEnv: {} }
  const config = resolveLocalAppConfig({
    ...options,
    localEnvText:
      'RESUME_AGENT_RUN_DB_PATH=/mnt/d/yamlresume/.data/resume-agent/local-app.sqlite',
  })
  assert.equal(
    config.databasePath,
    'D:\\yamlresume\\.data\\resume-agent\\local-app.sqlite'
  )
  assert.throws(
    () =>
      resolveLocalAppConfig({
        ...options,
        localEnvText: 'RESUME_AGENT_RUN_DB_PATH=/home/example/private.sqlite',
      }),
    /Windows.*path/
  )
})

test('rejects invalid ports with a data-safe error', () => {
  assert.throws(
    () =>
      resolveLocalAppConfig({
        root: 'D:\\yamlresume',
        platform: 'win32',
        baseEnv: {},
        localEnvText: 'PORT=example-private-value',
      }),
    (error) => {
      assert.match(error.message, /port/)
      assert.doesNotMatch(error.message, /example-private-value/)
      return true
    }
  )
})

test('runs the pinned pnpm JavaScript entry directly without a Windows command shell', async () => {
  const { pnpmInvocation } = await import('./local-app-command.mjs')
  const command = pnpmInvocation(['--filter', '@yamlresume/core', 'build'], {
    nodePath: 'C:\\node\\node.exe',
    pnpmEntry: 'D:\\tools with spaces\\pnpm.cjs',
    platform: 'win32',
  })
  assert.deepEqual(command, {
    command: 'C:\\node\\node.exe',
    args: [
      'D:\\tools with spaces\\pnpm.cjs',
      '--filter',
      '@yamlresume/core',
      'build',
    ],
  })
})
