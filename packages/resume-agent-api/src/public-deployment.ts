/**
 * MIT License
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

import { posix } from 'node:path'

import { readSmtpConfig } from './email'

export function isPublicPdfCompilerProcessConfigured(
  deploymentEnvironment: NodeJS.ProcessEnv,
  processEnvironment: NodeJS.ProcessEnv = process.env
): boolean {
  return (
    deploymentEnvironment.RESUME_AGENT_DEPLOYMENT?.trim() !== 'public' ||
    processEnvironment.RESUME_AGENT_PDF_MODE?.trim() === 'isolated'
  )
}

/** An opt-in invitation beta profile; local native startup stays independent. */
export function assertPublicDeploymentConfiguration(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform
): void {
  const text = (key: string) => env[key]?.trim() ?? ''
  const profile = text('RESUME_AGENT_DEPLOYMENT')
  if (!profile || profile === 'local') return
  const fail = () => {
    throw new Error('Public service configuration is invalid.')
  }
  if (profile !== 'public') fail()

  try {
    const originText = text('RESUME_AGENT_ALLOWED_ORIGIN')
    const origin = new URL(originText)
    const provider = new URL(text('OPENAI_BASE_URL'))
    const host = text('RESUME_AGENT_HOST') || '127.0.0.1'
    const runPath = text('RESUME_AGENT_RUN_DB_PATH')
    const authPath = text('RESUME_AGENT_AUTH_DB_PATH')
    const runFile = posix.normalize(runPath)
    const authFile = posix.normalize(authPath)
    const dataRoot = '/var/lib/career-agent/'
    const invitations = text('RESUME_AGENT_INVITE_CODES')
      .split(',')
      .map((code) => code.trim())
    const keyId = text('RESUME_AGENT_CREDENTIAL_ACTIVE_KEY_ID')
    const keys: unknown = JSON.parse(text('RESUME_AGENT_CREDENTIAL_KEYS'))
    const key =
      typeof keys === 'object' && keys !== null && !Array.isArray(keys)
        ? (keys as Record<string, unknown>)[keyId]
        : undefined
    const smtp = readSmtpConfig(env)
    if (
      platform !== 'linux' ||
      text('NODE_ENV') !== 'production' ||
      (text('RESUME_AGENT_AUTH_MODE') || 'enabled') !== 'enabled' ||
      origin.protocol !== 'https:' ||
      origin.origin !== originText ||
      origin.hostname === 'localhost' ||
      origin.hostname.endsWith('.localhost') ||
      ['127.0.0.1', '[::1]', '0.0.0.0'].includes(origin.hostname) ||
      !['127.0.0.1', '::1'].includes(host) ||
      (text('RESUME_AGENT_SECURE_COOKIES') || 'true') !== 'true' ||
      (text('RESUME_AGENT_RUN_STORE') || 'sqlite') !== 'sqlite' ||
      !posix.isAbsolute(runPath) ||
      !posix.isAbsolute(authPath) ||
      !runFile.startsWith(dataRoot) ||
      !authFile.startsWith(dataRoot) ||
      /-(?:wal|shm|journal)$/.test(runFile) ||
      /-(?:wal|shm|journal)$/.test(authFile) ||
      runFile === authFile ||
      invitations.some((code) => code.length < 24 || code.length > 256) ||
      !keyId ||
      typeof key !== 'string' ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(key) ||
      Buffer.from(key, 'base64').byteLength !== 32 ||
      !smtp ||
      ![465, 587].includes(smtp.port) ||
      text('RESUME_AGENT_PDF_MODE') !== 'isolated' ||
      (text('RESUME_AGENT_LLM_PROVIDER') || 'openai-compatible') !==
        'openai-compatible' ||
      provider.protocol !== 'https:' ||
      Boolean(
        provider.username ||
          provider.password ||
          provider.search ||
          provider.hash
      ) ||
      !text('OPENAI_API_KEY') ||
      !text('OPENAI_MODEL')
    ) {
      fail()
    }
  } catch {
    // Do not include parser messages, environment values, paths, or credentials.
    fail()
  }
}
