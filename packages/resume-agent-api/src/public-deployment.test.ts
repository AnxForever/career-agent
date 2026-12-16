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

import { describe, expect, it } from 'vitest'

import { createLoggingEmailPort } from './auth'
import {
  assertPublicDeploymentConfiguration,
  isPublicPdfCompilerProcessConfigured,
} from './public-deployment'

function configuration(): NodeJS.ProcessEnv {
  return {
    RESUME_AGENT_DEPLOYMENT: 'public',
    NODE_ENV: 'production',
    RESUME_AGENT_ALLOWED_ORIGIN: 'https://resume.example.org',
    RESUME_AGENT_HOST: '127.0.0.1',
    RESUME_AGENT_AUTH_MODE: 'enabled',
    RESUME_AGENT_SECURE_COOKIES: 'true',
    RESUME_AGENT_RUN_STORE: 'sqlite',
    RESUME_AGENT_RUN_DB_PATH: '/var/lib/career-agent/runs.sqlite',
    RESUME_AGENT_AUTH_DB_PATH: '/var/lib/career-agent/auth.sqlite',
    RESUME_AGENT_INVITE_CODES: 'synthetic-invitation-code-for-testing',
    RESUME_AGENT_CREDENTIAL_KEYS: JSON.stringify({
      primary: Buffer.alloc(32, 7).toString('base64'),
    }),
    RESUME_AGENT_CREDENTIAL_ACTIVE_KEY_ID: 'primary',
    RESUME_AGENT_SMTP_HOST: 'smtp.example.org',
    RESUME_AGENT_SMTP_USER: 'no-reply@example.org',
    RESUME_AGENT_SMTP_PASS: 'synthetic-smtp-password',
    RESUME_AGENT_PDF_MODE: 'isolated',
    OPENAI_API_KEY: 'synthetic-provider-key',
    OPENAI_BASE_URL: 'https://provider.example.org/v1',
    OPENAI_MODEL: 'configured-model',
  }
}

describe('public deployment admission before opening stores or recovering work', () => {
  it('keeps the existing local entry points and accepts a complete Linux profile', () => {
    expect(() => assertPublicDeploymentConfiguration({})).not.toThrow()
    expect(() =>
      assertPublicDeploymentConfiguration(configuration(), 'linux')
    ).not.toThrow()
  })

  it.each([
    ['RESUME_AGENT_DEPLOYMENT', 'pubilc'],
    ['NODE_ENV', 'development'],
    ['RESUME_AGENT_AUTH_MODE', 'disabled'],
    ['RESUME_AGENT_ALLOWED_ORIGIN', 'http://resume.example.org'],
    ['RESUME_AGENT_ALLOWED_ORIGIN', 'https://resume.example.org/private'],
    ['RESUME_AGENT_ALLOWED_ORIGIN', 'https://localhost'],
    ['RESUME_AGENT_HOST', '0.0.0.0'],
    ['RESUME_AGENT_SECURE_COOKIES', 'false'],
    ['RESUME_AGENT_RUN_STORE', 'memory'],
    ['RESUME_AGENT_RUN_DB_PATH', '.data/runs.sqlite'],
    ['RESUME_AGENT_AUTH_DB_PATH', '/var/lib/career-agent/runs.sqlite'],
    ['RESUME_AGENT_RUN_DB_PATH', '/srv/career-agent/runs.sqlite'],
    ['RESUME_AGENT_AUTH_DB_PATH', '/var/lib/career-agent/auth.sqlite-wal'],
    [
      'RESUME_AGENT_RUN_DB_PATH',
      '/var/lib/career-agent/../private/runs.sqlite',
    ],
    ['RESUME_AGENT_INVITE_CODES', ''],
    ['RESUME_AGENT_INVITE_CODES', 'short'],
    ['RESUME_AGENT_SMTP_PASS', ''],
    ['RESUME_AGENT_SMTP_PORT', 'invalid'],
    ['RESUME_AGENT_PDF_MODE', 'native'],
    ['RESUME_AGENT_PDF_MODE', 'disabled'],
    ['RESUME_AGENT_CREDENTIAL_ACTIVE_KEY_ID', 'missing'],
    ['RESUME_AGENT_CREDENTIAL_KEYS', '{}'],
    ['RESUME_AGENT_LLM_PROVIDER', 'offline'],
    ['OPENAI_BASE_URL', 'http://provider.example.org/v1'],
    ['OPENAI_API_KEY', ''],
  ])('rejects unsafe %s without exposing the supplied value', (key, value) => {
    const env = { ...configuration(), [key]: value }
    expect(() => assertPublicDeploymentConfiguration(env, 'linux')).toThrow(
      /^Public service configuration is invalid\.$/
    )
  })

  it('requires Linux for the isolated public PDF contract', () => {
    expect(() =>
      assertPublicDeploymentConfiguration(configuration(), 'win32')
    ).toThrow('Public service configuration is invalid.')
  })

  it('requires the compiler process environment to match public admission', () => {
    expect(isPublicPdfCompilerProcessConfigured(configuration(), {})).toBe(
      false
    )
    expect(
      isPublicPdfCompilerProcessConfigured(configuration(), {
        RESUME_AGENT_PDF_MODE: 'isolated',
      })
    ).toBe(true)
    expect(isPublicPdfCompilerProcessConfigured({}, {})).toBe(true)
  })

  it('never writes password reset bearer links or recipient data to logs', async () => {
    const messages: string[] = []
    await createLoggingEmailPort((line) =>
      messages.push(line)
    ).sendPasswordReset({
      to: 'private-recipient@example.invalid',
      resetUrl: 'https://resume.example.org/reset?token=private-bearer-token',
      expiresAt: '2026-10-27T00:00:00.000Z',
    })
    expect(messages).toHaveLength(1)
    expect(messages[0]).not.toMatch(/private-recipient|bearer|token|2026/)
    expect(messages[0]).toContain('delivery is not configured')
  })
})
