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

import path from 'node:path'
import { parseEnv } from 'node:util'

export function resolveLocalAppConfig({
  root,
  platform = process.platform,
  baseEnv = process.env,
  localEnvText = '',
}) {
  const paths = platform === 'win32' ? path.win32 : path.posix
  const environment = { ...baseEnv, ...parseEnv(localEnvText) }
  const pathKey = Object.keys(environment).find(
    (key) => key.toLowerCase() === 'path'
  )
  const inheritedPath = pathKey ? environment[pathKey] : ''
  if (pathKey) delete environment[pathKey]
  let configuredDatabase = environment.RESUME_AGENT_RUN_DB_PATH
  if (platform === 'win32' && configuredDatabase) {
    const mounted = configuredDatabase.match(/^\/mnt\/([a-z])\/(.*)$/i)
    if (mounted)
      configuredDatabase =
        mounted[1].toUpperCase() + ':\\' + mounted[2].replaceAll('/', '\\')
    else if (
      configuredDatabase.startsWith('/') ||
      /^\\\\wsl[.$]/i.test(configuredDatabase)
    )
      throw new Error(
        'Configure a native Windows database path before starting.'
      )
  }
  const databasePath = configuredDatabase
    ? paths.resolve(root, configuredDatabase)
    : paths.join(root, '.data', 'resume-agent', 'local-app.sqlite')
  const temporaryDirectory = paths.join(root, '.data', 'resume-agent', 'tmp')
  const port = (value, fallback, minimum) => {
    const parsed =
      value === undefined || value === '' ? fallback : Number(value)
    if (!Number.isInteger(parsed) || parsed < minimum || parsed > 65535)
      throw new Error('Invalid local app port configuration.')
    return parsed
  }
  const apiPort = port(environment.PORT, 8787, 0)
  const webPort = port(environment.RESUME_AGENT_WEB_PORT, 3100, 1)
  const provider = environment.RESUME_AGENT_LLM_PROVIDER || 'offline'
  if (provider === 'offline') {
    delete environment.OPENAI_API_KEY
    delete environment.OPENAI_BASE_URL
    delete environment.OPENAI_MODEL
  }
  environment.PATH = [
    paths.join(root, '.data', 'tools', 'tectonic'),
    inheritedPath,
  ]
    .filter(Boolean)
    .join(platform === 'win32' ? ';' : ':')
  Object.assign(environment, {
    RESUME_AGENT_AUTH_MODE: 'disabled',
    RESUME_AGENT_HOST: '127.0.0.1',
    RESUME_AGENT_RUN_STORE: 'sqlite',
    RESUME_AGENT_RUN_DB_PATH: databasePath,
    RESUME_AGENT_LLM_PROVIDER: provider,
    RESUME_AGENT_PDF_NATIVE_COMPILER:
      environment.RESUME_AGENT_PDF_NATIVE_COMPILER ||
      (platform === 'win32' ? 'tectonic' : 'auto'),
    TECTONIC_CACHE_DIR:
      environment.TECTONIC_CACHE_DIR ||
      paths.join(root, '.data', 'tectonic-cache'),
    TEMP: temporaryDirectory,
    TMP: temporaryDirectory,
    TMPDIR: temporaryDirectory,
    XDG_CACHE_HOME:
      environment.XDG_CACHE_HOME || paths.join(root, '.data', 'cache'),
    npm_config_cache:
      environment.npm_config_cache || paths.join(root, '.data', 'cache', 'npm'),
    PORT: String(apiPort),
    NEXT_PUBLIC_AGENT_API_BASE_URL: '/',
    NEXT_TELEMETRY_DISABLED: '1',
  })
  return { environment, databasePath, temporaryDirectory, apiPort, webPort }
}
