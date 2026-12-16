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
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { AuthService } from './auth'
import { readWorkRateLimitPolicy } from './server'

const services: AuthService[] = []
const directories: string[] = []

async function openService(databasePath = ':memory:', now = () => currentTime) {
  const service = await AuthService.open({
    databasePath,
    credentialEncryptionKeys: [{ id: 'test', key: Buffer.alloc(32, 3) }],
    activeCredentialEncryptionKeyId: 'test',
    passwordScrypt: {
      cost: 2 ** 10,
      blockSize: 8,
      parallelization: 1,
      maxmem: 16 * 1024 * 1024,
    },
    now,
  })
  services.push(service)
  return service
}

let currentTime = new Date('2026-10-26T12:00:00.000Z')

async function temporaryDatabasePath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'career-public-quota-'))
  directories.push(directory)
  return join(directory, 'auth.sqlite')
}

afterEach(async () => {
  while (services.length) services.pop()?.close()
  while (directories.length) {
    const directory = directories.pop()
    if (directory) await rm(directory, { recursive: true, force: true })
  }
  currentTime = new Date('2026-10-26T12:00:00.000Z')
})

describe('shared public model-work quota', () => {
  it('does not consume a second user quota when the shared budget is exhausted', async () => {
    const service = await openService()
    const alice = await service.register({
      email: 'quota-alice@example.invalid',
      password: 'synthetic password for quota testing',
    })
    const bob = await service.register({
      email: 'quota-bob@example.invalid',
      password: 'synthetic password for quota testing',
    })
    const policy = {
      limit: 3,
      windowMs: 60_000,
      global: { limit: 2, windowMs: 60_000 },
    }

    await expect(
      service.consumeWorkQuota(alice.user.id, policy)
    ).resolves.toMatchObject({
      allowed: true,
      remaining: 2,
    })
    await expect(
      service.consumeWorkQuota(alice.user.id, policy)
    ).resolves.toMatchObject({
      allowed: true,
      remaining: 1,
    })
    await expect(
      service.consumeWorkQuota(alice.user.id, policy)
    ).resolves.toMatchObject({
      allowed: false,
      remaining: 1,
      retryAfterSeconds: 60,
    })
    await expect(
      service.consumeWorkQuota(bob.user.id, policy)
    ).resolves.toMatchObject({
      allowed: false,
      remaining: 3,
      retryAfterSeconds: 60,
    })

    currentTime = new Date('2026-10-26T12:01:00.000Z')
    await expect(
      service.consumeWorkQuota(bob.user.id, policy)
    ).resolves.toMatchObject({
      allowed: true,
      remaining: 2,
      retryAfterSeconds: 0,
    })
  })

  it('shares a single global slot across accounts and SQLite connections', async () => {
    const databasePath = await temporaryDatabasePath()
    const first = await openService(databasePath)
    const alice = await first.register({
      email: 'race-alice@example.invalid',
      password: 'synthetic password for quota testing',
    })
    const bob = await first.register({
      email: 'race-bob@example.invalid',
      password: 'synthetic password for quota testing',
    })
    const second = await openService(databasePath)
    const policy = {
      limit: 3,
      windowMs: 60_000,
      global: { limit: 1, windowMs: 60_000 },
    }

    const decisions = await Promise.all([
      first.consumeWorkQuota(alice.user.id, policy),
      second.consumeWorkQuota(bob.user.id, policy),
    ])
    expect(decisions.filter(({ allowed }) => allowed)).toHaveLength(1)
    expect(decisions.filter(({ allowed }) => !allowed)).toHaveLength(1)

    first.close()
    services.splice(services.indexOf(first), 1)
    const recovered = await openService(databasePath)
    await expect(
      recovered.consumeWorkQuota(alice.user.id, policy)
    ).resolves.toMatchObject({ allowed: false, retryAfterSeconds: 60 })
  })

  it('keeps existing per-account behavior when the global policy is absent', async () => {
    const service = await openService()
    const alice = await service.register({
      email: 'local-quota@example.invalid',
      password: 'synthetic password for quota testing',
    })
    await expect(
      service.consumeWorkQuota(alice.user.id, { limit: 1, windowMs: 60_000 })
    ).resolves.toMatchObject({ allowed: true, remaining: 0 })
  })

  it('does not charge the shared budget when an account limit rejects work', async () => {
    const service = await openService()
    const alice = await service.register({
      email: 'limited-account-alice@example.invalid',
      password: 'synthetic password for quota testing',
    })
    const bob = await service.register({
      email: 'limited-account-bob@example.invalid',
      password: 'synthetic password for quota testing',
    })
    const policy = {
      limit: 1,
      windowMs: 60_000,
      global: { limit: 2, windowMs: 60_000 },
    }
    await service.consumeWorkQuota(alice.user.id, policy)
    await expect(
      service.consumeWorkQuota(alice.user.id, policy)
    ).resolves.toMatchObject({
      allowed: false,
      retryAfterSeconds: 60,
    })
    await expect(
      service.consumeWorkQuota(bob.user.id, policy)
    ).resolves.toMatchObject({
      allowed: true,
      remaining: 0,
    })
  })

  it('defaults shared admission on only in the public profile and validates overrides', () => {
    expect(readWorkRateLimitPolicy(undefined, {})).toMatchObject({
      limit: 10,
      windowMs: 900_000,
    })
    expect(readWorkRateLimitPolicy(undefined, {})).not.toHaveProperty('global')
    expect(
      readWorkRateLimitPolicy(undefined, { RESUME_AGENT_DEPLOYMENT: 'public' })
    ).toMatchObject({
      limit: 10,
      global: { limit: 100, windowMs: 86_400_000 },
    })
    expect(
      readWorkRateLimitPolicy(undefined, {
        RESUME_AGENT_DEPLOYMENT: 'public',
        RESUME_AGENT_GLOBAL_WORK_RATE_LIMIT: '12',
        RESUME_AGENT_GLOBAL_WORK_RATE_WINDOW_MS: '3600000',
      })
    ).toHaveProperty('global', { limit: 12, windowMs: 3_600_000 })
    expect(() =>
      readWorkRateLimitPolicy(undefined, {
        RESUME_AGENT_DEPLOYMENT: 'public',
        RESUME_AGENT_GLOBAL_WORK_RATE_LIMIT: '0',
      })
    ).toThrow('Agent API runtime configuration is invalid.')
  })
})
