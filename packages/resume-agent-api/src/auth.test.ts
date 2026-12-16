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

import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { AuthService, type CredentialEncryptionKey } from './auth'

const services: AuthService[] = []
const temporaryDirectories: string[] = []

async function openAuthService(
  options: {
    databasePath?: string
    credentialEncryptionKeys?: readonly CredentialEncryptionKey[]
    activeCredentialEncryptionKeyId?: string
    now?: () => Date
    sessionTtlMs?: number
    transientSessionTtlMs?: number
    emailPort?: AuthEmailPort
    resetUrlBase?: string
    passwordResetTtlMs?: number
  } = {}
): Promise<AuthService> {
  const service = await AuthService.open({
    databasePath: options.databasePath ?? ':memory:',
    credentialEncryptionKeys: options.credentialEncryptionKeys ?? [
      { id: 'test-v1', key: Buffer.alloc(32, 0x5a) },
    ],
    activeCredentialEncryptionKeyId:
      options.activeCredentialEncryptionKeyId ?? 'test-v1',
    passwordScrypt: {
      cost: 2 ** 10,
      blockSize: 8,
      parallelization: 1,
      maxmem: 16 * 1024 * 1024,
    },
    now: options.now,
    sessionTtlMs: options.sessionTtlMs,
    transientSessionTtlMs: options.transientSessionTtlMs,
    ...(options.emailPort ? { emailPort: options.emailPort } : {}),
    ...(options.resetUrlBase ? { resetUrlBase: options.resetUrlBase } : {}),
    ...(options.passwordResetTtlMs === undefined
      ? {}
      : { passwordResetTtlMs: options.passwordResetTtlMs }),
  })
  services.push(service)
  return service
}

async function temporaryDatabasePath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'yamlresume-auth-'))
  temporaryDirectories.push(directory)
  return join(directory, 'auth.sqlite')
}

function assistantSessionPayload(options: {
  sessionId: string
  jobId: string
  turnId: string
  idempotencyKey: string
  message: string
  turnStatus: string
  revision: number
}): string {
  const now = '2026-11-01T12:00:00.000Z'
  return JSON.stringify({
    id: options.sessionId,
    jobId: options.jobId,
    status: 'active',
    revision: options.revision,
    createdAt: now,
    updatedAt: now,
    turns: [
      {
        id: options.turnId,
        idempotencyKey: options.idempotencyKey,
        message: options.message,
        reply: '',
        status: options.turnStatus,
        needsInput: false,
        mode: 'offline',
        steps: [],
        jobRevision: 1,
        createdAt: now,
        updatedAt: now,
        usage: { modelCalls: 0, durationMs: 0, transportAttempts: 0 },
      },
    ],
  })
}

afterEach(async () => {
  for (const service of services.splice(0)) service.close()
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

describe('AuthService', () => {
  it('registers, logs in, and authenticates opaque sessions', async () => {
    const service = await openAuthService()
    const registration = await service.register({
      email: '  USER@example.com ',
      password: 'correct horse battery staple',
    })

    expect(registration.user).toMatchObject({
      email: 'user@example.com',
    })
    expect(registration.user).not.toHaveProperty('passwordHash')
    expect(registration.token).toMatch(/^[A-Za-z0-9_-]{43}$/u)
    await expect(service.authenticate(registration.token)).resolves.toEqual(
      registration.user
    )

    const login = await service.login({
      email: 'user@example.com',
      password: 'correct horse battery staple',
    })

    expect(login.user).toEqual(registration.user)
    expect(login.token).not.toBe(registration.token)
    await expect(service.authenticate(login.token)).resolves.toEqual(
      registration.user
    )
  })

  it('rejects duplicate canonical emails and invalid registration data', async () => {
    const service = await openAuthService()
    await service.register({
      email: 'user@example.com',
      password: 'correct horse battery staple',
    })

    await expect(
      service.register({
        email: ' USER@example.com ',
        password: 'another correct horse battery staple',
      })
    ).rejects.toMatchObject({ code: 'user_exists' })
    await expect(
      service.register({
        email: 'not-an-email',
        password: 'correct horse battery staple',
      })
    ).rejects.toMatchObject({ code: 'invalid_registration' })
  })

  it('persistently throttles repeated failures without revealing user existence', async () => {
    let now = new Date('2026-09-16T12:00:00.000Z')
    const databasePath = await temporaryDatabasePath()
    let service = await openAuthService({ databasePath, now: () => now })

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(
        service.login({
          email: 'missing@example.com',
          password: 'definitely the wrong password',
        })
      ).rejects.toMatchObject({ code: 'invalid_credentials' })
    }
    service.close()
    service = await openAuthService({ databasePath, now: () => now })
    await expect(
      service.login({
        email: 'missing@example.com',
        password: 'definitely the wrong password',
      })
    ).rejects.toMatchObject({ code: 'login_rate_limited' })

    now = new Date('2026-09-16T12:16:00.000Z')
    await expect(
      service.login({
        email: 'missing@example.com',
        password: 'definitely the wrong password',
      })
    ).rejects.toMatchObject({ code: 'invalid_credentials' })
  })

  it('admits model work only up to the account window limit', async () => {
    const now = new Date('2026-09-24T12:00:00.000Z')
    const service = await openAuthService({ now: () => now })
    const session = await service.register({
      email: 'limited@example.com',
      password: 'correct horse battery staple',
    })
    const policy = { limit: 2, windowMs: 60_000 }

    await expect(
      service.consumeWorkQuota(session.user.id, policy)
    ).resolves.toMatchObject({
      allowed: true,
      remaining: 1,
      retryAfterSeconds: 0,
    })
    await expect(
      service.consumeWorkQuota(session.user.id, policy)
    ).resolves.toMatchObject({
      allowed: true,
      remaining: 0,
      retryAfterSeconds: 0,
    })
    await expect(
      service.consumeWorkQuota(session.user.id, policy)
    ).resolves.toMatchObject({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 60,
    })
  })

  it('returns null when an owner-scoped Job assistant session does not exist', async () => {
    const service = await openAuthService()
    const { user } = await service.register({
      email: 'assistant-session-get@example.com',
      password: 'correct horse battery staple',
    })
    const assistantSessions = service as unknown as {
      getAssistantSession(
        ownerId: string,
        jobId: string
      ): Promise<unknown | null>
    }

    await expect(
      assistantSessions.getAssistantSession(user.id, 'synthetic-job-id')
    ).resolves.toBeNull()
  })

  it('reserves the first assistant turn for a missing session at revision zero', async () => {
    const service = await openAuthService()
    const { user } = await service.register({
      email: 'assistant-session-reserve@example.com',
      password: 'correct horse battery staple',
    })
    const jobId = 'assistant-session-job-001'
    const sessionId = 'assistant-session-001'
    const turnId = 'assistant-turn-001'
    const idempotencyKey = 'assistant-turn-key-001'
    await service.putJob(user.id, jobId, '{"title":"Synthetic Role"}', 0)
    const sessionPayload = assistantSessionPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message: 'Synthetic question about this role',
      turnStatus: 'running',
      revision: 1,
    })
    const assistantSessions = service as unknown as {
      reserveAssistantTurn(
        ownerId: string,
        input: Record<string, unknown>,
        policy: { limit: number; windowMs: number }
      ): Promise<{ kind: string }>
      getAssistantSession(
        ownerId: string,
        targetJobId: string,
        targetSessionId: string
      ): Promise<{
        revision: number
        status: string
        turnCount: number
        payload: string
      } | null>
    }

    const result = await assistantSessions.reserveAssistantTurn(
      user.id,
      {
        jobId,
        jobRevision: 1,
        sessionId,
        expectedSessionId: null,
        expectedSessionRevision: 0,
        studentResumeId: null,
        studentResumeRevision: 0,
        idempotencyKey,
        requestFingerprint: 'b'.repeat(64),
        userMessage: {
          id: 'user-message-001',
          role: 'user',
          content: 'Synthetic question about this role',
        },
        turnId,
        sessionPayload,
        turnCount: 1,
      },
      { limit: 10, windowMs: 60_000 }
    )

    expect(result).toMatchObject({ kind: 'reserved' })
    await expect(
      assistantSessions.getAssistantSession(user.id, jobId, sessionId)
    ).resolves.toMatchObject({
      revision: 1,
      status: 'active',
      turnCount: 1,
      payload: sessionPayload,
    })
  })

  it('deduplicates assistant messages, enforces session CAS, and keeps turns owner-scoped', async () => {
    const service = await openAuthService()
    const first = await service.register({
      email: 'assistant-cas-one@example.com',
      password: 'correct horse battery staple',
    })
    const second = await service.register({
      email: 'assistant-cas-two@example.com',
      password: 'another correct horse battery staple',
    })
    const jobId = 'assistant-cas-job-001'
    const sessionId = 'assistant-cas-session-001'
    const turnId = 'assistant-cas-turn-001'
    const idempotencyKey = 'assistant-cas-key-001'
    const requestFingerprint = 'a'.repeat(64)
    await service.putJob(first.user.id, jobId, '{"title":"Synthetic role"}', 0)
    const policy = { limit: 1, windowMs: 60_000 }
    const firstPayload = assistantSessionPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message: 'Synthetic question',
      turnStatus: 'running',
      revision: 1,
    })
    const input = {
      jobId,
      jobRevision: 1,
      sessionId,
      expectedSessionId: null,
      expectedSessionRevision: 0,
      studentResumeId: null,
      studentResumeRevision: 0,
      idempotencyKey,
      requestFingerprint,
      turnId,
      userMessage: {
        id: 'assistant-cas-user-001',
        role: 'user' as const,
        content: 'Synthetic question',
      },
      sessionPayload: firstPayload,
      turnCount: 1,
    }
    const reserved = await service.reserveAssistantTurn(
      first.user.id,
      input,
      policy
    )
    expect(reserved).toMatchObject({
      kind: 'reserved',
      turn: { attempt: 1, state: 'running' },
    })
    if (reserved.kind !== 'reserved')
      throw new Error('Assistant turn was not reserved')

    const replay = await service.reserveAssistantTurn(
      first.user.id,
      {
        ...input,
        sessionId: 'a-different-retry-session',
        expectedSessionId: null,
        expectedSessionRevision: 98,
        studentResumeId: 'a-different-resume-id',
        studentResumeRevision: 17,
        turnId: 'a-different-retry-turn',
        sessionPayload: '{"retry":"synthetic"}',
      },
      policy
    )
    expect(replay).toMatchObject({ kind: 'existing', session: { revision: 1 } })
    await expect(
      service.reserveAssistantTurn(
        first.user.id,
        { ...input, requestFingerprint: 'b'.repeat(64) },
        policy
      )
    ).resolves.toEqual({ kind: 'idempotency_conflict' })
    const otherMessage = await service.reserveAssistantTurn(
      first.user.id,
      {
        ...input,
        expectedSessionId: sessionId,
        expectedSessionRevision: 1,
        idempotencyKey: 'assistant-cas-key-002',
        requestFingerprint: 'c'.repeat(64),
        turnId: 'assistant-cas-turn-002',
        turnCount: 2,
        userMessage: {
          id: 'assistant-cas-user-002',
          role: 'user',
          content: 'Another question',
        },
        sessionPayload: '{"turns":[1,2]}',
      },
      policy
    )
    expect(otherMessage).toMatchObject({ kind: 'turn_active', turnId })
    await expect(
      service.getAssistantSession(second.user.id, jobId)
    ).resolves.toBeNull()

    const failedPayload = assistantSessionPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message: 'Synthetic question',
      turnStatus: 'failed',
      revision: 2,
    })
    await expect(
      service.writeAssistantProgress(
        first.user.id,
        jobId,
        sessionId,
        turnId,
        1,
        1,
        reserved.fenceToken,
        failedPayload,
        1,
        'failed'
      )
    ).resolves.toMatchObject({
      kind: 'saved',
      session: { revision: 2 },
      turn: { state: 'failed' },
    })
    await expect(
      service.writeAssistantProgress(
        first.user.id,
        jobId,
        sessionId,
        turnId,
        2,
        1,
        reserved.fenceToken,
        failedPayload,
        1,
        'completed'
      )
    ).resolves.toEqual({ kind: 'fence_conflict' })
  })

  it('charges each explicit assistant retry but not an idempotent message replay', async () => {
    const service = await openAuthService()
    const { user } = await service.register({
      email: 'assistant-retry@example.com',
      password: 'correct horse battery staple',
    })
    const jobId = 'assistant-retry-job-001'
    const sessionId = 'assistant-retry-session-001'
    const turnId = 'assistant-retry-turn-001'
    const idempotencyKey = 'assistant-retry-key-001'
    const requestFingerprint = 'd'.repeat(64)
    await service.putJob(user.id, jobId, '{"title":"Synthetic role"}', 0)
    const policy = { limit: 2, windowMs: 60_000 }
    const reserved = await service.reserveAssistantTurn(
      user.id,
      {
        jobId,
        jobRevision: 1,
        sessionId,
        expectedSessionId: null,
        expectedSessionRevision: 0,
        studentResumeId: null,
        studentResumeRevision: 0,
        idempotencyKey,
        requestFingerprint,
        turnId,
        userMessage: {
          id: 'assistant-retry-user-001',
          role: 'user',
          content: 'Synthetic question',
        },
        sessionPayload: assistantSessionPayload({
          sessionId,
          jobId,
          turnId,
          idempotencyKey,
          message: 'Synthetic question',
          turnStatus: 'running',
          revision: 1,
        }),
        turnCount: 1,
      },
      policy
    )
    if (reserved.kind !== 'reserved')
      throw new Error('Assistant turn was not reserved')

    const failedPayload = assistantSessionPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message: 'Synthetic question',
      turnStatus: 'failed',
      revision: 2,
    })
    await service.writeAssistantProgress(
      user.id,
      jobId,
      sessionId,
      turnId,
      1,
      1,
      reserved.fenceToken,
      failedPayload,
      1,
      'failed'
    )
    const retryPayload = assistantSessionPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message: 'Synthetic question',
      turnStatus: 'running',
      revision: 3,
    })
    const retry = await service.claimAssistantTurnRetry(
      user.id,
      jobId,
      sessionId,
      turnId,
      2,
      retryPayload,
      1,
      policy
    )
    expect(retry).toMatchObject({
      kind: 'claimed',
      turn: { attempt: 2, state: 'running' },
    })
    if (retry.kind !== 'claimed')
      throw new Error('Assistant retry was not claimed')
    await expect(
      service.reserveAssistantTurn(
        user.id,
        {
          jobId,
          jobRevision: 1,
          sessionId: 'ignored-session-id',
          expectedSessionId: null,
          expectedSessionRevision: 100,
          studentResumeId: 'ignored-resume-id',
          studentResumeRevision: 99,
          idempotencyKey,
          requestFingerprint,
          turnId: 'ignored-turn-id',
          userMessage: {
            id: 'assistant-retry-user-001',
            role: 'user',
            content: 'Synthetic question',
          },
          sessionPayload: '{"replay":true}',
          turnCount: 1,
        },
        policy
      )
    ).resolves.toMatchObject({ kind: 'existing', turn: { attempt: 2 } })

    const failedAgainPayload = assistantSessionPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message: 'Synthetic question',
      turnStatus: 'outcome_unknown',
      revision: 4,
    })
    await service.writeAssistantProgress(
      user.id,
      jobId,
      sessionId,
      turnId,
      3,
      2,
      retry.fenceToken,
      failedAgainPayload,
      1,
      'outcome_unknown'
    )
    await expect(
      service.claimAssistantTurnRetry(
        user.id,
        jobId,
        sessionId,
        turnId,
        4,
        failedAgainPayload,
        1,
        policy
      )
    ).resolves.toMatchObject({ kind: 'rate_limited' })
  })

  it('persists a stable confirmation key and reclaims only an expired confirmation lease', async () => {
    let now = new Date('2026-11-01T12:00:00.000Z')
    const service = await openAuthService({ now: () => now })
    const { user } = await service.register({
      email: 'assistant-confirmation@example.com',
      password: 'correct horse battery staple',
    })
    const jobId = 'assistant-confirm-job-001'
    const sessionId = 'assistant-confirm-session-001'
    const turnId = 'assistant-confirm-turn-001'
    const idempotencyKey = 'assistant-confirm-key-001'
    await service.putJob(user.id, jobId, '{"title":"Synthetic role"}', 0)
    const reservation = await service.reserveAssistantTurn(
      user.id,
      {
        jobId,
        jobRevision: 1,
        sessionId,
        expectedSessionId: null,
        expectedSessionRevision: 0,
        studentResumeId: null,
        studentResumeRevision: 0,
        idempotencyKey,
        requestFingerprint: '7'.repeat(64),
        turnId,
        userMessage: {
          id: 'assistant-confirm-user-001',
          role: 'user',
          content: 'Synthetic question',
        },
        sessionPayload: assistantSessionPayload({
          sessionId,
          jobId,
          turnId,
          idempotencyKey,
          message: 'Synthetic question',
          turnStatus: 'running',
          revision: 1,
        }),
        turnCount: 1,
      },
      { limit: 5, windowMs: 60_000 }
    )
    if (reservation.kind !== 'reserved') {
      throw new Error('Assistant turn was not reserved')
    }
    const proposalPayload = assistantSessionPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message: 'Synthetic question',
      turnStatus: 'awaiting_confirmation',
      revision: 2,
    })
    await service.writeAssistantProgress(
      user.id,
      jobId,
      sessionId,
      turnId,
      1,
      1,
      reservation.fenceToken,
      proposalPayload,
      1,
      'awaiting_confirmation'
    )
    const confirmingPayload = assistantSessionPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message: 'Synthetic question',
      turnStatus: 'running',
      revision: 3,
    })
    const firstClaim = await service.claimAssistantConfirmation(
      user.id,
      jobId,
      sessionId,
      turnId,
      2,
      confirmingPayload,
      1
    )
    expect(firstClaim).toMatchObject({
      kind: 'claimed',
      turn: { state: 'confirming', confirmationKey: expect.any(String) },
    })
    if (firstClaim.kind !== 'claimed') {
      throw new Error('Assistant confirmation was not claimed')
    }
    expect(firstClaim.confirmationKey).toBe(
      `assistant-confirm-${createHash('sha256')
        .update(`${sessionId}\0${turnId}`, 'utf8')
        .digest('hex')}`
    )
    await expect(
      service.claimAssistantConfirmation(
        user.id,
        jobId,
        sessionId,
        turnId,
        3,
        confirmingPayload,
        1
      )
    ).resolves.toEqual({ kind: 'turn_active' })

    now = new Date(Date.parse(firstClaim.turn.leaseExpiresAt ?? '') + 1)
    const reclaimedPayload = assistantSessionPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message: 'Synthetic question',
      turnStatus: 'running',
      revision: 4,
    })
    const reclaimed = await service.claimAssistantConfirmation(
      user.id,
      jobId,
      sessionId,
      turnId,
      3,
      reclaimedPayload,
      1
    )
    expect(reclaimed).toMatchObject({
      kind: 'claimed',
      confirmationKey: firstClaim.confirmationKey,
      turn: { attempt: 1, state: 'confirming' },
    })
    if (reclaimed.kind !== 'claimed') {
      throw new Error('Expired assistant confirmation was not reclaimed')
    }
    await expect(
      service.getAssistantTurn(user.id, jobId, sessionId, turnId)
    ).resolves.toMatchObject({
      state: 'confirming',
      confirmationKey: firstClaim.confirmationKey,
    })
  })

  it('keeps a confirming assistant turn active when cancellation races approval', async () => {
    const service = await openAuthService()
    const { user } = await service.register({
      email: 'assistant-confirm-cancel@example.com',
      password: 'correct horse battery staple',
    })
    const jobId = 'assistant-confirm-cancel-job'
    const sessionId = 'assistant-confirm-cancel-session'
    const turnId = 'assistant-confirm-cancel-turn'
    const idempotencyKey = 'assistant-confirm-cancel-key'
    await service.putJob(user.id, jobId, '{"title":"Synthetic role"}', 0)
    const reserved = await service.reserveAssistantTurn(
      user.id,
      {
        jobId,
        jobRevision: 1,
        sessionId,
        expectedSessionId: null,
        expectedSessionRevision: 0,
        studentResumeId: null,
        studentResumeRevision: 0,
        idempotencyKey,
        requestFingerprint: '9'.repeat(64),
        turnId,
        userMessage: {
          id: 'assistant-confirm-cancel-message',
          role: 'user',
          content: 'Synthetic question',
        },
        sessionPayload: assistantSessionPayload({
          sessionId,
          jobId,
          turnId,
          idempotencyKey,
          message: 'Synthetic question',
          turnStatus: 'running',
          revision: 1,
        }),
        turnCount: 1,
      },
      { limit: 5, windowMs: 60_000 }
    )
    if (reserved.kind !== 'reserved') {
      throw new Error('Assistant turn was not reserved')
    }
    const proposalPayload = assistantSessionPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message: 'Synthetic question',
      turnStatus: 'awaiting_confirmation',
      revision: 2,
    })
    await service.writeAssistantProgress(
      user.id,
      jobId,
      sessionId,
      turnId,
      1,
      1,
      reserved.fenceToken,
      proposalPayload,
      1,
      'awaiting_confirmation'
    )
    const confirmingPayload = assistantSessionPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message: 'Synthetic question',
      turnStatus: 'running',
      revision: 3,
    })
    const claim = await service.claimAssistantConfirmation(
      user.id,
      jobId,
      sessionId,
      turnId,
      2,
      confirmingPayload,
      1
    )
    if (claim.kind !== 'claimed') {
      throw new Error('Assistant confirmation was not claimed')
    }

    await expect(
      service.cancelAssistantTurn(
        user.id,
        jobId,
        sessionId,
        turnId,
        claim.session.revision,
        assistantSessionPayload({
          sessionId,
          jobId,
          turnId,
          idempotencyKey,
          message: 'Synthetic question',
          turnStatus: 'cancelled',
          revision: claim.session.revision + 1,
        }),
        1
      )
    ).resolves.toEqual({ kind: 'confirmation_in_progress' })
    await expect(
      service.getAssistantSession(user.id, jobId)
    ).resolves.toMatchObject({
      id: sessionId,
      revision: claim.session.revision,
    })
    await expect(
      service.getAssistantTurn(user.id, jobId, sessionId, turnId)
    ).resolves.toMatchObject({
      state: 'confirming',
      confirmationKey: claim.confirmationKey,
    })
  })

  it('cancels assistant turns, fences late workers, and requires confirmed session deletion', async () => {
    const service = await openAuthService()
    const { user } = await service.register({
      email: 'assistant-cancel@example.com',
      password: 'correct horse battery staple',
    })
    const jobId = 'assistant-cancel-job-001'
    const sessionId = 'assistant-cancel-session-001'
    const turnId = 'assistant-cancel-turn-001'
    const idempotencyKey = 'assistant-cancel-key-001'
    await service.putJob(user.id, jobId, '{"title":"Synthetic role"}', 0)
    const reserved = await service.reserveAssistantTurn(
      user.id,
      {
        jobId,
        jobRevision: 1,
        sessionId,
        expectedSessionId: null,
        expectedSessionRevision: 0,
        studentResumeId: null,
        studentResumeRevision: 0,
        idempotencyKey,
        requestFingerprint: 'e'.repeat(64),
        turnId,
        userMessage: {
          id: 'assistant-cancel-user-001',
          role: 'user',
          content: 'Synthetic question',
        },
        sessionPayload: assistantSessionPayload({
          sessionId,
          jobId,
          turnId,
          idempotencyKey,
          message: 'Synthetic question',
          turnStatus: 'running',
          revision: 1,
        }),
        turnCount: 1,
      },
      { limit: 5, windowMs: 60_000 }
    )
    if (reserved.kind !== 'reserved')
      throw new Error('Assistant turn was not reserved')

    await expect(service.deleteJob(user.id, jobId, 1)).resolves.toMatchObject({
      kind: 'conflict',
      reason: 'assistant_turn_active',
    })
    const cancelledPayload = assistantSessionPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message: 'Synthetic question',
      turnStatus: 'cancelled',
      revision: 2,
    })
    await expect(
      service.cancelAssistantTurn(
        user.id,
        jobId,
        sessionId,
        turnId,
        1,
        cancelledPayload,
        1
      )
    ).resolves.toMatchObject({ kind: 'saved', turn: { state: 'cancelled' } })
    await expect(
      service.writeAssistantProgress(
        user.id,
        jobId,
        sessionId,
        turnId,
        2,
        1,
        reserved.fenceToken,
        assistantSessionPayload({
          sessionId,
          jobId,
          turnId,
          idempotencyKey,
          message: 'Synthetic question',
          turnStatus: 'completed',
          revision: 3,
        }),
        1,
        'completed'
      )
    ).resolves.toEqual({ kind: 'fence_conflict' })
    await expect(
      service.deleteAssistantSession(user.id, jobId, sessionId, 2, false)
    ).resolves.toEqual({ kind: 'confirmation_required' })
    await expect(
      service.deleteAssistantSession(user.id, jobId, sessionId, 2, true)
    ).resolves.toEqual({ kind: 'deleted' })
    await expect(
      service.getAssistantSession(user.id, jobId)
    ).resolves.toBeNull()
    await expect(service.readJob(user.id, jobId)).resolves.not.toBeNull()
  })

  it('caps assistant session turns and payload size without partial writes', async () => {
    const service = await openAuthService()
    const { user } = await service.register({
      email: 'assistant-limit@example.com',
      password: 'correct horse battery staple',
    })
    const jobId = 'assistant-limit-job-001'
    const sessionId = 'assistant-limit-session-001'
    await service.putJob(user.id, jobId, '{"title":"Synthetic role"}', 0)
    const baseInput = {
      jobId,
      jobRevision: 1,
      sessionId,
      expectedSessionId: null,
      expectedSessionRevision: 0,
      studentResumeId: null,
      studentResumeRevision: 0,
      idempotencyKey: 'assistant-limit-key-001',
      requestFingerprint: 'f'.repeat(64),
      turnId: 'assistant-limit-turn-001',
      userMessage: {
        id: 'assistant-limit-user-001',
        role: 'user' as const,
        content: 'Synthetic question',
      },
      turnCount: 1,
    }
    const result = await service.reserveAssistantTurn(
      user.id,
      {
        ...baseInput,
        sessionPayload: 'x'.repeat(1_048_577),
      },
      { limit: 5, windowMs: 60_000 }
    )
    expect(result).toEqual({ kind: 'payload_limit' })
    await expect(
      service.getAssistantSession(user.id, jobId)
    ).resolves.toBeNull()
    await expect(
      service.reserveAssistantTurn(
        user.id,
        {
          ...baseInput,
          turnCount: 51,
          sessionPayload: '{"tooManyTurns":true}',
        },
        { limit: 5, windowMs: 60_000 }
      )
    ).resolves.toEqual({ kind: 'turn_limit_reached' })
    await expect(
      service.getAssistantSession(user.id, jobId)
    ).resolves.toBeNull()
  })

  it('does not recreate a deleted session when its first-message idempotency key is replayed', async () => {
    const service = await openAuthService()
    const { user } = await service.register({
      email: 'assistant-tombstone@example.com',
      password: 'correct horse battery staple',
    })
    const jobId = 'assistant-tombstone-job'
    const sessionId = 'assistant-tombstone-session'
    const turnId = 'assistant-tombstone-turn'
    const idempotencyKey = 'assistant-tombstone-key'
    const requestFingerprint = '1'.repeat(64)
    await service.putJob(user.id, jobId, '{"title":"Synthetic role"}', 0)
    const policy = { limit: 10, windowMs: 60_000 }
    const firstPayload = assistantSessionPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message: 'Synthetic first message',
      turnStatus: 'running',
      revision: 1,
    })
    const first = await service.reserveAssistantTurn(
      user.id,
      {
        jobId,
        jobRevision: 1,
        sessionId,
        expectedSessionId: null,
        expectedSessionRevision: 0,
        studentResumeId: null,
        studentResumeRevision: 0,
        idempotencyKey,
        requestFingerprint,
        turnId,
        userMessage: {
          id: 'assistant-tombstone-user',
          role: 'user',
          content: 'Synthetic first message',
        },
        sessionPayload: firstPayload,
        turnCount: 1,
      },
      policy
    )
    if (first.kind !== 'reserved')
      throw new Error('Assistant turn was not reserved')
    const completedPayload = assistantSessionPayload({
      sessionId,
      jobId,
      turnId,
      idempotencyKey,
      message: 'Synthetic first message',
      turnStatus: 'completed',
      revision: 2,
    })
    await service.writeAssistantProgress(
      user.id,
      jobId,
      sessionId,
      turnId,
      1,
      1,
      first.fenceToken,
      completedPayload,
      1,
      'completed'
    )
    await service.deleteAssistantSession(user.id, jobId, sessionId, 2, true)

    const replay = await service.reserveAssistantTurn(
      user.id,
      {
        jobId,
        jobRevision: 1,
        sessionId: 'a-new-session-id',
        expectedSessionId: null,
        expectedSessionRevision: 0,
        studentResumeId: null,
        studentResumeRevision: 0,
        idempotencyKey,
        requestFingerprint,
        turnId: 'a-new-turn-id',
        userMessage: {
          id: 'assistant-tombstone-user',
          role: 'user',
          content: 'Synthetic first message',
        },
        sessionPayload: '{"mustNotRecreate":true}',
        turnCount: 1,
      },
      policy
    )
    expect(replay).toEqual({ kind: 'idempotency_tombstoned' })
    await expect(
      service.getAssistantSession(user.id, jobId)
    ).resolves.toBeNull()
  })

  it('rejects a stale expected session ID after delete and recreation at the same revision', async () => {
    const service = await openAuthService()
    const { user } = await service.register({
      email: 'assistant-session-aba@example.com',
      password: 'correct horse battery staple',
    })
    const jobId = 'assistant-session-aba-job'
    const firstSessionId = 'assistant-session-aba-first'
    const firstTurnId = 'assistant-session-aba-turn-1'
    await service.putJob(user.id, jobId, '{"title":"Synthetic role"}', 0)
    const firstKey = 'assistant-session-aba-key-1'
    const first = await service.reserveAssistantTurn(
      user.id,
      {
        jobId,
        jobRevision: 1,
        sessionId: firstSessionId,
        expectedSessionId: null,
        expectedSessionRevision: 0,
        studentResumeId: null,
        studentResumeRevision: 0,
        idempotencyKey: firstKey,
        requestFingerprint: '2'.repeat(64),
        turnId: firstTurnId,
        userMessage: {
          id: 'aba-user-1',
          role: 'user',
          content: 'First message',
        },
        sessionPayload: assistantSessionPayload({
          sessionId: firstSessionId,
          jobId,
          turnId: firstTurnId,
          idempotencyKey: firstKey,
          message: 'First message',
          turnStatus: 'running',
          revision: 1,
        }),
        turnCount: 1,
      },
      { limit: 10, windowMs: 60_000 }
    )
    if (first.kind !== 'reserved')
      throw new Error('First session was not created')
    await service.writeAssistantProgress(
      user.id,
      jobId,
      firstSessionId,
      firstTurnId,
      1,
      1,
      first.fenceToken,
      assistantSessionPayload({
        sessionId: firstSessionId,
        jobId,
        turnId: firstTurnId,
        idempotencyKey: firstKey,
        message: 'First message',
        turnStatus: 'completed',
        revision: 2,
      }),
      1,
      'completed'
    )
    await service.deleteAssistantSession(
      user.id,
      jobId,
      firstSessionId,
      2,
      true
    )

    const secondSessionId = 'assistant-session-aba-second'
    const secondTurnId = 'assistant-session-aba-turn-2'
    const secondKey = 'assistant-session-aba-key-2'
    const second = await service.reserveAssistantTurn(
      user.id,
      {
        jobId,
        jobRevision: 1,
        sessionId: secondSessionId,
        expectedSessionId: null,
        expectedSessionRevision: 0,
        studentResumeId: null,
        studentResumeRevision: 0,
        idempotencyKey: secondKey,
        requestFingerprint: '3'.repeat(64),
        turnId: secondTurnId,
        userMessage: {
          id: 'aba-user-2',
          role: 'user',
          content: 'Second message',
        },
        sessionPayload: assistantSessionPayload({
          sessionId: secondSessionId,
          jobId,
          turnId: secondTurnId,
          idempotencyKey: secondKey,
          message: 'Second message',
          turnStatus: 'running',
          revision: 1,
        }),
        turnCount: 1,
      },
      { limit: 10, windowMs: 60_000 }
    )
    if (second.kind !== 'reserved')
      throw new Error('Second session was not created')
    await service.writeAssistantProgress(
      user.id,
      jobId,
      secondSessionId,
      secondTurnId,
      1,
      1,
      second.fenceToken,
      assistantSessionPayload({
        sessionId: secondSessionId,
        jobId,
        turnId: secondTurnId,
        idempotencyKey: secondKey,
        message: 'Second message',
        turnStatus: 'completed',
        revision: 2,
      }),
      1,
      'completed'
    )

    await expect(
      service.reserveAssistantTurn(
        user.id,
        {
          jobId,
          jobRevision: 1,
          sessionId: secondSessionId,
          expectedSessionId: firstSessionId,
          expectedSessionRevision: 2,
          studentResumeId: null,
          studentResumeRevision: 0,
          idempotencyKey: 'assistant-session-aba-key-3',
          requestFingerprint: '4'.repeat(64),
          turnId: 'assistant-session-aba-turn-3',
          userMessage: {
            id: 'aba-user-3',
            role: 'user',
            content: 'Stale session message',
          },
          sessionPayload: '{"turns":["stale"]}',
          turnCount: 2,
        },
        { limit: 10, windowMs: 60_000 }
      )
    ).resolves.toMatchObject({ kind: 'session_id_conflict' })
  })

  it('persists model-work usage across restart and resets expired windows', async () => {
    let now = new Date('2026-09-24T12:00:00.000Z')
    const databasePath = await temporaryDatabasePath()
    let service = await openAuthService({ databasePath, now: () => now })
    const session = await service.register({
      email: 'persistent-limit@example.com',
      password: 'correct horse battery staple',
    })
    const policy = { limit: 1, windowMs: 60_000 }

    await expect(
      service.consumeWorkQuota(session.user.id, policy)
    ).resolves.toMatchObject({ allowed: true, remaining: 0 })
    service.close()
    service = await openAuthService({ databasePath, now: () => now })
    await expect(
      service.consumeWorkQuota(session.user.id, policy)
    ).resolves.toMatchObject({ allowed: false, retryAfterSeconds: 60 })

    now = new Date('2026-09-24T12:01:00.000Z')
    await expect(
      service.consumeWorkQuota(session.user.id, policy)
    ).resolves.toMatchObject({ allowed: true, remaining: 0 })
  })

  it('shares the last model-work slot across SQLite connections', async () => {
    const now = new Date('2026-09-24T12:00:00.000Z')
    const databasePath = await temporaryDatabasePath()
    const first = await openAuthService({ databasePath, now: () => now })
    const session = await first.register({
      email: 'connections@example.com',
      password: 'correct horse battery staple',
    })
    const second = await openAuthService({ databasePath, now: () => now })
    const policy = { limit: 1, windowMs: 60_000 }

    const decisions = await Promise.all([
      first.consumeWorkQuota(session.user.id, policy),
      second.consumeWorkQuota(session.user.id, policy),
    ])

    expect(decisions.filter(({ allowed }) => allowed)).toHaveLength(1)
    expect(decisions.filter(({ allowed }) => !allowed)).toHaveLength(1)
  })

  it('uses the same public error for unknown users and wrong passwords', async () => {
    const service = await openAuthService()
    await service.register({
      email: 'user@example.com',
      password: 'correct horse battery staple',
    })

    await expect(
      service.login({
        email: 'user@example.com',
        password: 'definitely the wrong password',
      })
    ).rejects.toMatchObject({
      code: 'invalid_credentials',
      message: 'Email or password is invalid',
    })
    await expect(
      service.login({
        email: 'missing@example.com',
        password: 'definitely the wrong password',
      })
    ).rejects.toMatchObject({
      code: 'invalid_credentials',
      message: 'Email or password is invalid',
    })
  })

  it('persists sessions across restart and revokes them on logout', async () => {
    const databasePath = await temporaryDatabasePath()
    const first = await openAuthService({ databasePath })
    const registration = await first.register({
      email: 'user@example.com',
      password: 'correct horse battery staple',
    })
    first.close()

    const reopened = await openAuthService({ databasePath })
    await expect(reopened.authenticate(registration.token)).resolves.toEqual(
      registration.user
    )

    await expect(reopened.logout(registration.token)).resolves.toBeUndefined()
    await expect(
      reopened.authenticate(registration.token)
    ).rejects.toMatchObject({ code: 'not_authenticated' })
  })

  it('never persists a raw password or session token', async () => {
    const databasePath = await temporaryDatabasePath()
    const service = await openAuthService({ databasePath })
    const password = 'correct horse battery staple'
    const registration = await service.register({
      email: 'user@example.com',
      password,
    })
    service.close()

    const stored = await readFile(databasePath)
    expect(stored.includes(Buffer.from(password))).toBe(false)
    expect(stored.includes(Buffer.from(registration.token))).toBe(false)
  })

  it('rejects a transient session at its absolute expiry', async () => {
    let now = new Date('2026-09-16T12:00:00.000Z')
    const service = await openAuthService({
      now: () => now,
      transientSessionTtlMs: 60_000,
    })
    const registration = await service.register({
      email: 'user@example.com',
      password: 'correct horse battery staple',
    })
    expect(registration.persistent).toBe(false)

    now = new Date('2026-09-16T12:00:59.999Z')
    await expect(service.authenticate(registration.token)).resolves.toEqual(
      registration.user
    )

    now = new Date('2026-09-16T12:01:00.000Z')
    await expect(
      service.authenticate(registration.token)
    ).rejects.toMatchObject({ code: 'not_authenticated' })
  })

  it('keeps a remembered session past the transient window', async () => {
    let now = new Date('2026-09-16T12:00:00.000Z')
    const service = await openAuthService({
      now: () => now,
      sessionTtlMs: 7 * 24 * 60 * 60 * 1_000,
      transientSessionTtlMs: 60_000,
    })
    const remembered = await service.register({
      email: 'user@example.com',
      password: 'correct horse battery staple',
      remember: true,
    })
    expect(remembered.persistent).toBe(true)

    // Well past the transient window, still valid because it was remembered.
    now = new Date('2026-09-16T12:30:00.000Z')
    await expect(service.authenticate(remembered.token)).resolves.toEqual(
      remembered.user
    )
  })

  it('applies the remember choice to login too', async () => {
    const now = new Date('2026-09-16T12:00:00.000Z')
    const service = await openAuthService({
      now: () => now,
      sessionTtlMs: 7 * 24 * 60 * 60 * 1_000,
      transientSessionTtlMs: 60_000,
    })
    await service.register({
      email: 'user@example.com',
      password: 'correct horse battery staple',
    })

    const plain = await service.login({
      email: 'user@example.com',
      password: 'correct horse battery staple',
    })
    const remembered = await service.login({
      email: 'user@example.com',
      password: 'correct horse battery staple',
      remember: true,
    })

    expect(plain.persistent).toBe(false)
    expect(remembered.persistent).toBe(true)
    expect(Date.parse(remembered.expiresAt)).toBeGreaterThan(
      Date.parse(plain.expiresAt)
    )
  })

  it('stores provider credentials without exposing secrets in listings', async () => {
    let now = new Date('2026-09-16T12:00:00.000Z')
    const service = await openAuthService({ now: () => now })
    const { user } = await service.register({
      email: 'user@example.com',
      password: 'correct horse battery staple',
    })

    const created = await service.putProviderCredential(user.id, {
      providerId: 'openai',
      apiKey: 'sk-test-super-secret',
    })
    expect(created).toEqual({
      providerId: 'openai',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    })
    expect(await service.listProviderCredentials(user.id)).toEqual([created])
    expect(JSON.stringify(created)).not.toContain('sk-test-super-secret')
    await expect(
      service.readProviderCredential(user.id, 'openai')
    ).resolves.toBe('sk-test-super-secret')

    now = new Date('2026-09-16T12:01:00.000Z')
    const replaced = await service.putProviderCredential(user.id, {
      providerId: 'openai',
      apiKey: 'sk-replaced-secret',
    })
    expect(replaced).toEqual({
      providerId: 'openai',
      createdAt: created.createdAt,
      updatedAt: now.toISOString(),
    })
    await expect(
      service.readProviderCredential(user.id, 'openai')
    ).resolves.toBe('sk-replaced-secret')

    await expect(
      service.deleteProviderCredential(user.id, 'openai')
    ).resolves.toBe(true)
    await expect(
      service.readProviderCredential(user.id, 'openai')
    ).rejects.toMatchObject({ code: 'credential_not_found' })
  })

  it('keeps provider credentials isolated by user', async () => {
    const service = await openAuthService()
    const first = await service.register({
      email: 'first@example.com',
      password: 'correct horse battery staple',
    })
    const second = await service.register({
      email: 'second@example.com',
      password: 'another correct horse battery staple',
    })

    await service.putProviderCredential(first.user.id, {
      providerId: 'openai',
      apiKey: 'first-user-secret',
    })
    await service.putProviderCredential(second.user.id, {
      providerId: 'openai',
      apiKey: 'second-user-secret',
    })

    await expect(
      service.readProviderCredential(first.user.id, 'openai')
    ).resolves.toBe('first-user-secret')
    await expect(
      service.readProviderCredential(second.user.id, 'openai')
    ).resolves.toBe('second-user-secret')
    expect(await service.listProviderCredentials(first.user.id)).toHaveLength(1)
  })

  it('keeps provider secrets encrypted at rest and rejects tampering', async () => {
    const databasePath = await temporaryDatabasePath()
    const service = await openAuthService({ databasePath })
    const { user } = await service.register({
      email: 'user@example.com',
      password: 'correct horse battery staple',
    })
    const secret = 'sk-plaintext-must-not-appear'
    await service.putProviderCredential(user.id, {
      providerId: 'openai',
      apiKey: secret,
    })
    service.close()

    expect((await readFile(databasePath)).includes(Buffer.from(secret))).toBe(
      false
    )
    const { DatabaseSync } = await import('node:sqlite')
    const database = new DatabaseSync(databasePath)
    const row = database
      .prepare(
        `SELECT ciphertext FROM resume_agent_provider_credentials
         WHERE user_id = ? AND provider_id = ?`
      )
      .get(user.id, 'openai') as { ciphertext: Uint8Array }
    const tampered = Buffer.from(row.ciphertext)
    tampered[0] ^= 0xff
    database
      .prepare(
        `UPDATE resume_agent_provider_credentials SET ciphertext = ?
         WHERE user_id = ? AND provider_id = ?`
      )
      .run(tampered, user.id, 'openai')
    database.close()

    const reopened = await openAuthService({ databasePath })
    await expect(
      reopened.readProviderCredential(user.id, 'openai')
    ).rejects.toMatchObject({ code: 'credential_unavailable' })
  })

  it('decrypts old credentials during key rotation and writes with the active key', async () => {
    const databasePath = await temporaryDatabasePath()
    const keyV1 = { id: 'test-v1', key: Buffer.alloc(32, 0x11) }
    const keyV2 = { id: 'test-v2', key: Buffer.alloc(32, 0x22) }
    const first = await openAuthService({
      databasePath,
      credentialEncryptionKeys: [keyV1],
      activeCredentialEncryptionKeyId: keyV1.id,
    })
    const { user } = await first.register({
      email: 'user@example.com',
      password: 'correct horse battery staple',
    })
    await first.putProviderCredential(user.id, {
      providerId: 'openai',
      apiKey: 'old-key-secret',
    })
    first.close()

    const rotating = await openAuthService({
      databasePath,
      credentialEncryptionKeys: [keyV1, keyV2],
      activeCredentialEncryptionKeyId: keyV2.id,
    })
    await expect(
      rotating.readProviderCredential(user.id, 'openai')
    ).resolves.toBe('old-key-secret')
    await rotating.putProviderCredential(user.id, {
      providerId: 'openai',
      apiKey: 'new-key-secret',
    })
    rotating.close()

    const rotated = await openAuthService({
      databasePath,
      credentialEncryptionKeys: [keyV2],
      activeCredentialEncryptionKeyId: keyV2.id,
    })
    await expect(
      rotated.readProviderCredential(user.id, 'openai')
    ).resolves.toBe('new-key-secret')
  })

  it('fails safely when an encrypted credential references a missing key', async () => {
    const databasePath = await temporaryDatabasePath()
    const keyV1 = { id: 'test-v1', key: Buffer.alloc(32, 0x11) }
    const keyV2 = { id: 'test-v2', key: Buffer.alloc(32, 0x22) }
    const first = await openAuthService({
      databasePath,
      credentialEncryptionKeys: [keyV1],
      activeCredentialEncryptionKeyId: keyV1.id,
    })
    const { user } = await first.register({
      email: 'user@example.com',
      password: 'correct horse battery staple',
    })
    await first.putProviderCredential(user.id, {
      providerId: 'openai',
      apiKey: 'old-key-secret',
    })
    first.close()

    const missingOldKey = await openAuthService({
      databasePath,
      credentialEncryptionKeys: [keyV2],
      activeCredentialEncryptionKeyId: keyV2.id,
    })
    await expect(
      missingOldKey.readProviderCredential(user.id, 'openai')
    ).rejects.toMatchObject({ code: 'credential_unavailable' })
  })

  it('round-trips a profile and keeps the first save as createdAt', async () => {
    let now = new Date('2026-09-16T12:00:00.000Z')
    const service = await openAuthService({ now: () => now })
    const { user } = await service.register({
      email: 'user@example.com',
      password: 'correct horse battery staple',
    })

    await expect(service.readProfile(user.id)).resolves.toBeNull()
    const created = await service.putProfile(user.id, '{"resumeYaml":"a"}')

    expect(created).toEqual({
      createdAt: '2026-09-16T12:00:00.000Z',
      updatedAt: '2026-09-16T12:00:00.000Z',
    })

    now = new Date('2026-09-17T09:30:00.000Z')
    const updated = await service.putProfile(user.id, '{"resumeYaml":"b"}')

    // The second save moves updatedAt but must not rewrite createdAt: the page
    // shows "档案建立于" and it has to keep meaning the first save.
    expect(updated).toEqual({
      createdAt: '2026-09-16T12:00:00.000Z',
      updatedAt: '2026-09-17T09:30:00.000Z',
    })
    await expect(service.readProfile(user.id)).resolves.toEqual({
      ...updated,
      payload: '{"resumeYaml":"b"}',
    })
  })

  it('isolates profiles per user and deletes only the caller’s', async () => {
    const service = await openAuthService()
    const first = await service.register({
      email: 'first@example.com',
      password: 'correct horse battery staple',
    })
    const second = await service.register({
      email: 'second@example.com',
      password: 'another correct horse battery staple',
    })

    await service.putProfile(first.user.id, '{"resumeYaml":"first"}')
    await service.putProfile(second.user.id, '{"resumeYaml":"second"}')

    await expect(service.readProfile(first.user.id)).resolves.toMatchObject({
      payload: '{"resumeYaml":"first"}',
    })
    await expect(service.deleteProfile(first.user.id)).resolves.toBe(true)
    await expect(service.readProfile(first.user.id)).resolves.toBeNull()
    await expect(service.deleteProfile(first.user.id)).resolves.toBe(false)
    await expect(service.readProfile(second.user.id)).resolves.toMatchObject({
      payload: '{"resumeYaml":"second"}',
    })
  })

  it('keeps the profile encrypted at rest and rejects tampering', async () => {
    const databasePath = await temporaryDatabasePath()
    const service = await openAuthService({ databasePath })
    const { user } = await service.register({
      email: 'user@example.com',
      password: 'correct horse battery staple',
    })
    const secret = 'Ada-Lovelace-must-not-appear-in-plaintext'
    await service.putProfile(user.id, `{"resumeYaml":"${secret}"}`)
    service.close()

    expect((await readFile(databasePath)).includes(Buffer.from(secret))).toBe(
      false
    )
    const { DatabaseSync } = await import('node:sqlite')
    const database = new DatabaseSync(databasePath)
    const row = database
      .prepare('SELECT ciphertext FROM resume_agent_profiles WHERE user_id = ?')
      .get(user.id) as { ciphertext: Uint8Array }
    const tampered = Buffer.from(row.ciphertext)
    tampered[0] ^= 0xff
    database
      .prepare(
        'UPDATE resume_agent_profiles SET ciphertext = ? WHERE user_id = ?'
      )
      .run(tampered, user.id)
    database.close()

    const reopened = await openAuthService({ databasePath })
    await expect(reopened.readProfile(user.id)).rejects.toMatchObject({
      code: 'profile_unavailable',
    })
  })

  it('decrypts old profiles during key rotation and writes with the active key', async () => {
    const databasePath = await temporaryDatabasePath()
    const keyV1 = { id: 'test-v1', key: Buffer.alloc(32, 0x11) }
    const keyV2 = { id: 'test-v2', key: Buffer.alloc(32, 0x22) }
    const first = await openAuthService({
      databasePath,
      credentialEncryptionKeys: [keyV1],
      activeCredentialEncryptionKeyId: keyV1.id,
    })
    const { user } = await first.register({
      email: 'user@example.com',
      password: 'correct horse battery staple',
    })
    await first.putProfile(user.id, '{"resumeYaml":"old-key"}')
    first.close()

    const rotating = await openAuthService({
      databasePath,
      credentialEncryptionKeys: [keyV1, keyV2],
      activeCredentialEncryptionKeyId: keyV2.id,
    })
    await expect(rotating.readProfile(user.id)).resolves.toMatchObject({
      payload: '{"resumeYaml":"old-key"}',
    })
    await rotating.putProfile(user.id, '{"resumeYaml":"new-key"}')
    rotating.close()

    // Only the new key is present now: the save must have re-sealed the row.
    const rotated = await openAuthService({
      databasePath,
      credentialEncryptionKeys: [keyV2],
      activeCredentialEncryptionKeyId: keyV2.id,
    })
    await expect(rotated.readProfile(user.id)).resolves.toMatchObject({
      payload: '{"resumeYaml":"new-key"}',
    })
  })

  it('fails safely when a profile references a missing key', async () => {
    const databasePath = await temporaryDatabasePath()
    const keyV1 = { id: 'test-v1', key: Buffer.alloc(32, 0x11) }
    const keyV2 = { id: 'test-v2', key: Buffer.alloc(32, 0x22) }
    const first = await openAuthService({
      databasePath,
      credentialEncryptionKeys: [keyV1],
      activeCredentialEncryptionKeyId: keyV1.id,
    })
    const { user } = await first.register({
      email: 'user@example.com',
      password: 'correct horse battery staple',
    })
    await first.putProfile(user.id, '{"resumeYaml":"old-key"}')
    first.close()

    const missingOldKey = await openAuthService({
      databasePath,
      credentialEncryptionKeys: [keyV2],
      activeCredentialEncryptionKeyId: keyV2.id,
    })
    await expect(missingOldKey.readProfile(user.id)).rejects.toMatchObject({
      code: 'profile_unavailable',
    })
  })

  it('rejects a profile payload that is empty, oversized, or NUL-bearing', async () => {
    const service = await openAuthService()
    const { user } = await service.register({
      email: 'user@example.com',
      password: 'correct horse battery staple',
    })

    for (const payload of ['', 'has\0a-nul', 'x'.repeat(1_048_577)]) {
      await expect(service.putProfile(user.id, payload)).rejects.toMatchObject({
        code: 'invalid_profile',
      })
    }
    // A rejected write must not leave a partial row behind.
    await expect(service.readProfile(user.id)).resolves.toBeNull()

    await expect(
      service.putProfile(user.id, 'x'.repeat(1_048_576))
    ).resolves.toMatchObject({ createdAt: expect.any(String) })
  })

  it('creates an encrypted student resume and requires the current revision to update it', async () => {
    let now = new Date('2026-10-28T10:00:00.000Z')
    const service = await openAuthService({ now: () => now })
    const { user } = await service.register({
      email: 'student@example.com',
      password: 'correct horse battery staple',
    })
    const firstDraft = '{"schemaVersion":1,"basics":{"name":"Student"}}'

    await expect(service.readStudentResumeDraft(user.id)).resolves.toBeNull()
    const created = await service.putStudentResumeDraft(user.id, firstDraft, 0)
    expect(created).toMatchObject({
      kind: 'saved',
      document: {
        revision: 1,
        createdAt: '2026-10-28T10:00:00.000Z',
        updatedAt: '2026-10-28T10:00:00.000Z',
        payload: firstDraft,
      },
    })

    now = new Date('2026-10-28T10:15:00.000Z')
    const secondDraft = '{"schemaVersion":1,"basics":{"name":"Changed"}}'
    const updated = await service.putStudentResumeDraft(user.id, secondDraft, 1)
    expect(updated).toMatchObject({
      kind: 'saved',
      document: {
        id: created.kind === 'saved' ? created.document.id : '',
        revision: 2,
        createdAt: '2026-10-28T10:00:00.000Z',
        updatedAt: '2026-10-28T10:15:00.000Z',
        payload: secondDraft,
      },
    })

    await expect(
      service.putStudentResumeDraft(user.id, firstDraft, 1)
    ).resolves.toEqual({
      kind: 'conflict',
      revision: 2,
    })
    await expect(
      service.readStudentResumeDraft(user.id)
    ).resolves.toMatchObject({
      id: created.kind === 'saved' ? created.document.id : '',
      payload: secondDraft,
      revision: 2,
    })
    await expect(service.deleteStudentResumeDraft(user.id)).resolves.toBe(true)
    await expect(service.deleteStudentResumeDraft(user.id)).resolves.toBe(false)
    await expect(service.readStudentResumeDraft(user.id)).resolves.toBeNull()
  })

  it('isolates encrypted student resumes by owner and rejects ciphertext tampering', async () => {
    const databasePath = await temporaryDatabasePath()
    const service = await openAuthService({ databasePath })
    const first = await service.register({
      email: 'first-student@example.com',
      password: 'correct horse battery staple',
    })
    const second = await service.register({
      email: 'second-student@example.com',
      password: 'another correct horse battery staple',
    })
    const privateDraft =
      '{"schemaVersion":1,"basics":{"name":"student private draft"}}'
    await service.putStudentResumeDraft(first.user.id, privateDraft, 0)
    await service.putStudentResumeDraft(
      second.user.id,
      '{"schemaVersion":1,"basics":{"name":"different student"}}',
      0
    )
    service.close()

    expect(
      (await readFile(databasePath)).includes(Buffer.from(privateDraft))
    ).toBe(false)
    const { DatabaseSync } = await import('node:sqlite')
    const database = new DatabaseSync(databasePath)
    const row = database
      .prepare(
        'SELECT ciphertext FROM resume_agent_student_resumes WHERE user_id = ?'
      )
      .get(first.user.id) as { ciphertext: Uint8Array }
    const tampered = Buffer.from(row.ciphertext)
    tampered[0] ^= 0xff
    database
      .prepare(
        'UPDATE resume_agent_student_resumes SET ciphertext = ? WHERE user_id = ?'
      )
      .run(tampered, first.user.id)
    database.close()

    const reopened = await openAuthService({ databasePath })
    await expect(
      reopened.readStudentResumeDraft(first.user.id)
    ).rejects.toMatchObject({ code: 'student_resume_unavailable' })
    await expect(
      reopened.readStudentResumeDraft(second.user.id)
    ).resolves.toMatchObject({
      payload: expect.stringContaining('different student'),
    })
  })

  it('stores owner-scoped encrypted Jobs with revision CAS and idempotent create', async () => {
    const databasePath = await temporaryDatabasePath()
    const service = await openAuthService({ databasePath })
    const first = await service.register({
      email: 'first-job-user@example.com',
      password: 'correct horse battery staple',
    })
    const second = await service.register({
      email: 'second-job-user@example.com',
      password: 'another correct horse battery staple',
    })
    const jobId = 'b132a422-fde8-487c-90da-022f14f9615c'
    const firstPayload = JSON.stringify({
      title: 'Backend Engineer',
      company: 'Example Systems',
      jobDescription: 'Synthetic job description',
    })
    const created = await service.putJob(first.user.id, jobId, firstPayload, 0)
    expect(created).toMatchObject({
      kind: 'saved',
      job: { id: jobId, revision: 1, payload: firstPayload },
    })
    await expect(
      service.putJob(first.user.id, jobId, firstPayload, 0)
    ).resolves.toMatchObject({ kind: 'saved', job: { revision: 1 } })

    const changedPayload = JSON.stringify({
      title: 'Senior Backend Engineer',
      company: 'Example Systems',
      jobDescription: 'Synthetic job description',
    })
    await expect(
      service.putJob(first.user.id, jobId, changedPayload, 0)
    ).resolves.toEqual({ kind: 'conflict', revision: 1 })
    const updated = await service.putJob(
      first.user.id,
      jobId,
      changedPayload,
      1
    )
    expect(updated).toMatchObject({
      kind: 'saved',
      job: { revision: 2, payload: changedPayload },
    })
    await expect(service.readJob(second.user.id, jobId)).resolves.toBeNull()
    await expect(service.listJobs(second.user.id)).resolves.toEqual([])

    service.close()
    const databaseBytes = await readFile(databasePath)
    expect(databaseBytes.includes(Buffer.from(firstPayload))).toBe(false)
    expect(databaseBytes.includes(Buffer.from(changedPayload))).toBe(false)
    const reopened = await openAuthService({ databasePath })
    await expect(reopened.readJob(first.user.id, jobId)).resolves.toMatchObject(
      {
        revision: 2,
        payload: changedPayload,
      }
    )
  })

  it('rejects a recreated student resume with the old ID even when its revision repeats', async () => {
    const service = await openAuthService()
    const { user } = await service.register({
      email: 'resume-aba-user@example.com',
      password: 'correct horse battery staple',
    })
    const jobId = '705afbd5-f9e2-4e54-b79d-4761526af0cc'
    await service.putJob(user.id, jobId, '{"title":"Synthetic Role"}', 0)
    const firstResume = await service.putStudentResumeDraft(
      user.id,
      '{"draft":"first"}',
      0
    )
    if (firstResume.kind !== 'saved') throw new Error('Resume was not saved')
    await service.deleteStudentResumeDraft(user.id)
    const secondResume = await service.putStudentResumeDraft(
      user.id,
      '{"draft":"second"}',
      0
    )
    if (secondResume.kind !== 'saved') throw new Error('Resume was not saved')
    expect(secondResume.document.revision).toBe(firstResume.document.revision)
    expect(secondResume.document.id).not.toBe(firstResume.document.id)

    const quota = { limit: 1, windowMs: 60_000 }
    const baseInput = {
      jobId,
      jobRevision: 1,
      studentResumeRevision: 1,
      idempotencyKey: 'resume-aba-start-key',
      requestFingerprint: 'f'.repeat(64),
      runId: 'resume-aba-run-id-0001',
      requestPayload: '{"candidate":"snapshot"}',
    }
    await expect(
      service.reserveJobRun(
        user.id,
        { ...baseInput, studentResumeId: firstResume.document.id },
        quota
      )
    ).resolves.toEqual({
      kind: 'student_resume_revision_conflict',
      resumeId: secondResume.document.id,
      revision: 1,
    })

    await expect(
      service.reserveJobRun(
        user.id,
        { ...baseInput, studentResumeId: secondResume.document.id },
        quota
      )
    ).resolves.toMatchObject({ kind: 'reserved' })
  })

  it('atomically reserves one encrypted Job Run per idempotency key and keeps quota out of retries', async () => {
    const service = await openAuthService()
    const { user } = await service.register({
      email: 'job-run-user@example.com',
      password: 'correct horse battery staple',
    })
    const jobId = '38fb41e4-d01f-49c9-a031-642fb5106c6c'
    const runId = 'cad7c70a-1b53-4125-b41f-3a2fd45ca4ca'
    const jobPayload = JSON.stringify({
      title: 'Backend Engineer',
      company: 'Synthetic Corp',
    })
    const requestPayload = JSON.stringify({
      jobDescription: 'Synthetic job description',
      candidate: { yaml: 'content:\n  basics:\n    name: Example Candidate' },
      preferences: { language: 'zh-CN' },
    })
    await service.putJob(user.id, jobId, jobPayload, 0)
    const resumeWrite = await service.putStudentResumeDraft(
      user.id,
      '{"schemaVersion":1,"basics":{"name":"Example Candidate"}}',
      0
    )
    if (resumeWrite.kind !== 'saved') throw new Error('Resume was not saved')
    const input = {
      jobId,
      jobRevision: 1,
      studentResumeId: resumeWrite.document.id,
      studentResumeRevision: 1,
      idempotencyKey: 'same-start-key-01',
      requestFingerprint: 'a'.repeat(64),
      runId,
      requestPayload,
    }
    const quota = { limit: 1, windowMs: 60_000 }
    const reserved = await service.reserveJobRun(user.id, input, quota)
    expect(reserved).toMatchObject({
      kind: 'reserved',
      operation: {
        runId,
        state: 'pending',
        requestPayload,
      },
    })

    const replay = await service.reserveJobRun(
      user.id,
      { ...input, runId: 'different-run-id-ignored', requestPayload: '{}' },
      quota
    )
    expect(replay).toMatchObject({
      kind: 'existing',
      operation: { runId, requestPayload },
    })
    await expect(
      service.reserveJobRun(
        user.id,
        { ...input, requestFingerprint: 'b'.repeat(64) },
        quota
      )
    ).resolves.toEqual({ kind: 'idempotency_conflict' })

    const anotherReservation = await service.reserveJobRun(
      user.id,
      {
        ...input,
        runId: 'another-run-id-1234',
        idempotencyKey: 'different-start-key-02',
        requestFingerprint: 'c'.repeat(64),
      },
      quota
    )
    expect(anotherReservation).toMatchObject({ kind: 'rate_limited' })
    expect(
      await service.getJobRunByRunId('another-user', jobId, runId)
    ).toBeNull()
    await expect(service.isRunOwner(user.id, runId)).resolves.toBe(true)

    expect(await service.deleteJob(user.id, jobId, 1)).toMatchObject({
      kind: 'conflict',
      revision: 1,
      reason: 'pending_run',
    })
    await expect(
      service.getJobRunByRunId(user.id, jobId, runId)
    ).resolves.toMatchObject({ state: 'pending', requestPayload })
  })

  it('enforces per-owner Job and per-Job Run caps before writing quota-backed work', async () => {
    const service = await openAuthService()
    const { user } = await service.register({
      email: 'job-limits@example.com',
      password: 'correct horse battery staple',
    })
    const firstJobId = 'job-limit-000'
    const firstJobPayload = JSON.stringify({ title: 'Synthetic Role 0' })
    for (let index = 0; index < 200; index += 1) {
      const jobId = `job-limit-${String(index).padStart(3, '0')}`
      const result = await service.putJob(
        user.id,
        jobId,
        index === 0
          ? firstJobPayload
          : JSON.stringify({ title: `Synthetic Role ${index}` }),
        0
      )
      expect(result.kind).toBe('saved')
    }
    await expect(
      service.putJob(
        user.id,
        'job-limit-overflow',
        '{"title":"Overflow Role"}',
        0
      )
    ).resolves.toEqual({ kind: 'job_limit_reached' })

    const resumeWrite = await service.putStudentResumeDraft(
      user.id,
      '{"draft":"synthetic"}',
      0
    )
    if (resumeWrite.kind !== 'saved') throw new Error('Resume was not saved')
    const quota = { limit: 200, windowMs: 60_000 }
    for (let index = 0; index < 200; index += 1) {
      const sequence = String(index).padStart(3, '0')
      const result = await service.reserveJobRun(
        user.id,
        {
          jobId: firstJobId,
          jobRevision: 1,
          studentResumeId: resumeWrite.document.id,
          studentResumeRevision: resumeWrite.document.revision,
          idempotencyKey: `job-run-limit-key-${sequence}`,
          requestFingerprint: '9'.repeat(64),
          runId: `job-run-limit-run-${sequence}`,
          requestPayload: JSON.stringify({ sequence }),
        },
        quota
      )
      expect(result.kind).toBe('reserved')
    }
    await expect(
      service.reserveJobRun(
        user.id,
        {
          jobId: firstJobId,
          jobRevision: 1,
          studentResumeId: resumeWrite.document.id,
          studentResumeRevision: resumeWrite.document.revision,
          idempotencyKey: 'job-run-limit-overflow-key',
          requestFingerprint: '8'.repeat(64),
          runId: 'job-run-limit-overflow-run',
          requestPayload: '{"sequence":"overflow"}',
        },
        quota
      )
    ).resolves.toEqual({ kind: 'job_run_limit_reached' })
  })

  it('bounds Job and Run list reads at 200 rows even when storage contains more', async () => {
    const databasePath = await temporaryDatabasePath()
    const initial = await openAuthService({ databasePath })
    const { user } = await initial.register({
      email: 'job-list-limit@example.com',
      password: 'correct horse battery staple',
    })
    initial.close()

    const { DatabaseSync } = await import('node:sqlite')
    const database = new DatabaseSync(databasePath)
    database.exec('PRAGMA foreign_keys = ON;')
    const keyId = 'test-v1'
    const key = Buffer.alloc(32, 0x5a)
    const insertJob = database.prepare(
      `INSERT INTO resume_agent_jobs (
         user_id, job_id, revision, key_id, nonce, ciphertext, auth_tag,
         created_at, updated_at
       ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)`
    )
    const insertOwner = database.prepare(
      `INSERT INTO resume_agent_run_owners (run_id, user_id, created_at)
       VALUES (?, ?, ?)`
    )
    const insertJobRun = database.prepare(
      `INSERT INTO resume_agent_job_run_operations (
         user_id, job_id, idempotency_key, run_id, request_fingerprint,
         job_revision, student_resume_id, student_resume_revision, state,
         key_id, nonce, ciphertext, auth_tag, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 1, 'synthetic-resume-id', 1, 'started',
                 NULL, NULL, NULL, NULL, ?, ?)`
    )
    const targetJobId = 'job-list-limit-000'
    database.exec('BEGIN IMMEDIATE')
    for (let index = 0; index < 201; index += 1) {
      const sequence = String(index).padStart(3, '0')
      const jobId = `job-list-limit-${sequence}`
      const payload = JSON.stringify({ title: `Synthetic Role ${sequence}` })
      const nonce = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, nonce, {
        authTagLength: 16,
      })
      cipher.setAAD(
        Buffer.from(
          JSON.stringify({
            schema: 'yamlresume-job-v1',
            userId: user.id,
            jobId,
            keyId,
          }),
          'utf8'
        )
      )
      const ciphertext = Buffer.concat([
        cipher.update(payload, 'utf8'),
        cipher.final(),
      ])
      const authTag = cipher.getAuthTag()
      insertJob.run(
        user.id,
        jobId,
        keyId,
        nonce,
        ciphertext,
        authTag,
        index + 1,
        index + 1
      )
      if (jobId === targetJobId) {
        for (let runIndex = 0; runIndex < 201; runIndex += 1) {
          const runSequence = String(runIndex).padStart(3, '0')
          const runId = `job-list-limit-run-${runSequence}`
          insertOwner.run(runId, user.id, runIndex + 1)
          insertJobRun.run(
            user.id,
            targetJobId,
            `job-list-limit-key-${runSequence}`,
            runId,
            String(runIndex + 1).padStart(64, '0'),
            runIndex + 1,
            runIndex + 1
          )
        }
      }
    }
    database.exec('COMMIT')
    database.close()

    const service = await openAuthService({ databasePath })
    const jobs = await service.listJobs(user.id)
    const runs = await service.listJobRuns(user.id, targetJobId)
    expect(jobs).toHaveLength(200)
    expect(jobs[0]?.id).toBe('job-list-limit-200')
    expect(runs).toHaveLength(200)
    expect(runs[0]?.runId).toBe('job-list-limit-run-200')
    await expect(service.listJobs(user.id, 201)).rejects.toMatchObject({
      code: 'invalid_job',
    })
    await expect(
      service.listJobRuns(user.id, targetJobId, 201)
    ).rejects.toMatchObject({
      code: 'invalid_job_run',
    })
  })

  it('scrubs a Job Run request after start and preserves its tombstone when the Run disappears', async () => {
    const databasePath = await temporaryDatabasePath()
    let service = await openAuthService({ databasePath })
    const { user } = await service.register({
      email: 'job-run-recovery@example.com',
      password: 'correct horse battery staple',
    })
    const jobId = '4f9b8ef8-9537-4679-99c3-c85de48aa681'
    const runId = 'a1c6290d-7ad8-4ec8-b16c-3ad023c7d946'
    const requestFingerprint = 'd'.repeat(64)
    const quota = { limit: 10, windowMs: 60_000 }
    await service.putJob(user.id, jobId, '{"title":"Synthetic Role"}', 0)
    const resumeWrite = await service.putStudentResumeDraft(
      user.id,
      '{"draft":true}',
      0
    )
    if (resumeWrite.kind !== 'saved') throw new Error('Resume was not saved')
    const requestPayload = '{"candidate":"synthetic"}'
    await service.reserveJobRun(
      user.id,
      {
        jobId,
        jobRevision: 1,
        studentResumeId: resumeWrite.document.id,
        studentResumeRevision: 1,
        idempotencyKey: 'recover-start-key-1',
        requestFingerprint,
        runId,
        requestPayload,
      },
      quota
    )

    service.close()
    const databaseBytes = await readFile(databasePath)
    expect(databaseBytes.includes(Buffer.from(requestPayload))).toBe(false)
    service = await openAuthService({
      databasePath,
      credentialEncryptionKeys: [
        { id: 'test-v1', key: Buffer.alloc(32, 0x5a) },
        { id: 'test-v2', key: Buffer.alloc(32, 0x7a) },
      ],
      activeCredentialEncryptionKeyId: 'test-v2',
    })
    await expect(
      service.getJobRunByRunId(user.id, jobId, runId)
    ).resolves.toMatchObject({ state: 'pending', requestPayload })

    await expect(
      service.markJobRunStarted(
        user.id,
        jobId,
        'recover-start-key-1',
        runId,
        requestFingerprint
      )
    ).resolves.toBe(true)
    await expect(
      service.getJobRunByRunId(user.id, jobId, runId)
    ).resolves.toMatchObject({ state: 'started' })
    expect(
      await service.getJobRunByRunId(user.id, jobId, runId)
    ).not.toHaveProperty('requestPayload')

    await expect(
      service.markJobRunMissing(
        user.id,
        jobId,
        'recover-start-key-1',
        runId,
        requestFingerprint
      )
    ).resolves.toBe(true)
    await expect(
      service.reserveJobRun(
        user.id,
        {
          jobId,
          jobRevision: 1,
          studentResumeId: resumeWrite.document.id,
          studentResumeRevision: 1,
          idempotencyKey: 'recover-start-key-1',
          requestFingerprint,
          runId,
          requestPayload: '{"candidate":"retry must not replace this"}',
        },
        quota
      )
    ).resolves.toMatchObject({
      kind: 'existing',
      operation: { state: 'missing' },
    })
    await expect(service.deleteJob(user.id, jobId, 1)).resolves.toMatchObject({
      kind: 'deleted',
    })
    await expect(service.isRunOwner(user.id, runId)).resolves.toBe(true)
  })

  it('persists run ownership and rejects cross-user claims', async () => {
    const databasePath = await temporaryDatabasePath()
    const firstService = await openAuthService({ databasePath })
    const first = await firstService.register({
      email: 'first@example.com',
      password: 'correct horse battery staple',
    })
    const second = await firstService.register({
      email: 'second@example.com',
      password: 'another correct horse battery staple',
    })
    const runId = '83fc6b25-b515-4c6f-a0df-033a4e5f4f70'

    await expect(
      firstService.claimRun(first.user.id, runId)
    ).resolves.toBeUndefined()
    await expect(firstService.isRunOwner(first.user.id, runId)).resolves.toBe(
      true
    )
    await expect(firstService.isRunOwner(second.user.id, runId)).resolves.toBe(
      false
    )
    await expect(
      firstService.claimRun(second.user.id, runId)
    ).rejects.toMatchObject({ code: 'run_not_found' })
    firstService.close()

    const reopened = await openAuthService({ databasePath })
    await expect(reopened.isRunOwner(first.user.id, runId)).resolves.toBe(true)
    await reopened.releaseRunOwnership(first.user.id, runId)
    await expect(reopened.isRunOwner(first.user.id, runId)).resolves.toBe(false)
  })
})

describe('password reset', () => {
  const PASSWORD = 'correct horse battery staple'
  const NEW_PASSWORD = 'a completely different secret'

  /** Captures the reset links the service would have emailed. */
  function captureEmails(): {
    port: AuthEmailPort
    sent: Array<{ to: string; resetUrl: string }>
  } {
    const sent: Array<{ to: string; resetUrl: string }> = []
    return {
      sent,
      port: {
        async sendPasswordReset(message) {
          sent.push({ to: message.to, resetUrl: message.resetUrl })
        },
      },
    }
  }

  function tokenFrom(resetUrl: string): string {
    const marker = '#reset='
    const index = resetUrl.indexOf(marker)
    if (index < 0) throw new Error(`no token in ${resetUrl}`)
    return resetUrl.slice(index + marker.length)
  }

  it('does not reveal whether an address has an account', async () => {
    const { port, sent } = captureEmails()
    const service = await openAuthService({ emailPort: port })
    await service.register({ email: 'known@example.com', password: PASSWORD })

    await service.requestPasswordReset({ email: 'known@example.com' })
    await service.requestPasswordReset({ email: 'nobody@example.com' })

    // One link sent, no error either way — indistinguishable to a caller.
    expect(sent).toHaveLength(1)
    expect(sent[0]?.to).toBe('known@example.com')
  })

  it('replaces the password and revokes existing sessions', async () => {
    const { port, sent } = captureEmails()
    const service = await openAuthService({ emailPort: port })
    const registration = await service.register({
      email: 'user@example.com',
      password: PASSWORD,
    })
    await expect(service.authenticate(registration.token)).resolves.toBeTruthy()

    await service.requestPasswordReset({ email: 'user@example.com' })
    const token = tokenFrom(sent[0]?.resetUrl)
    await service.resetPassword({ token, password: NEW_PASSWORD })

    // The session that existed before the reset must be gone.
    await expect(
      service.authenticate(registration.token)
    ).rejects.toMatchObject({ code: 'not_authenticated' })

    await expect(
      service.login({ email: 'user@example.com', password: PASSWORD })
    ).rejects.toMatchObject({ code: 'invalid_credentials' })
    await expect(
      service.login({ email: 'user@example.com', password: NEW_PASSWORD })
    ).resolves.toBeTruthy()
  })

  it('accepts a reset token only once', async () => {
    const { port, sent } = captureEmails()
    const service = await openAuthService({ emailPort: port })
    await service.register({ email: 'user@example.com', password: PASSWORD })
    await service.requestPasswordReset({ email: 'user@example.com' })
    const token = tokenFrom(sent[0]?.resetUrl)

    await service.resetPassword({ token, password: NEW_PASSWORD })
    await expect(
      service.resetPassword({ token, password: 'yet another secret value' })
    ).rejects.toMatchObject({ code: 'invalid_reset_token' })
  })

  it('rejects a token at its expiry', async () => {
    let now = new Date('2026-09-16T12:00:00.000Z')
    const { port, sent } = captureEmails()
    const service = await openAuthService({
      emailPort: port,
      passwordResetTtlMs: 60_000,
      now: () => now,
    })
    await service.register({ email: 'user@example.com', password: PASSWORD })
    await service.requestPasswordReset({ email: 'user@example.com' })
    const token = tokenFrom(sent[0]?.resetUrl)

    now = new Date('2026-09-16T12:01:00.000Z')
    await expect(
      service.resetPassword({ token, password: NEW_PASSWORD })
    ).rejects.toMatchObject({ code: 'invalid_reset_token' })
  })

  it('refuses an unknown token shape', async () => {
    const service = await openAuthService()
    await expect(
      service.resetPassword({ token: 'nope', password: NEW_PASSWORD })
    ).rejects.toMatchObject({ code: 'invalid_reset_token' })
  })

  it('enforces the password rules on reset too', async () => {
    const { port, sent } = captureEmails()
    const service = await openAuthService({ emailPort: port })
    await service.register({ email: 'user@example.com', password: PASSWORD })
    await service.requestPasswordReset({ email: 'user@example.com' })
    const token = tokenFrom(sent[0]?.resetUrl)

    await expect(
      service.resetPassword({ token, password: 'short' })
    ).rejects.toMatchObject({ code: 'invalid_registration' })
  })

  it('invalidates an earlier link when a new one is requested', async () => {
    const { port, sent } = captureEmails()
    const service = await openAuthService({ emailPort: port })
    await service.register({ email: 'user@example.com', password: PASSWORD })

    await service.requestPasswordReset({ email: 'user@example.com' })
    const first = tokenFrom(sent[0]?.resetUrl)
    await service.requestPasswordReset({ email: 'user@example.com' })
    const second = tokenFrom(sent[1]?.resetUrl)

    await expect(
      service.resetPassword({ token: first, password: NEW_PASSWORD })
    ).rejects.toMatchObject({ code: 'invalid_reset_token' })
    await expect(
      service.resetPassword({ token: second, password: NEW_PASSWORD })
    ).resolves.toBeUndefined()
  })

  it('clears a login lockout so the new password works immediately', async () => {
    const { port, sent } = captureEmails()
    const service = await openAuthService({ emailPort: port })
    await service.register({ email: 'user@example.com', password: PASSWORD })

    // Trip the failure limit.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(
        service.login({
          email: 'user@example.com',
          password: 'wrong password!',
        })
      ).rejects.toMatchObject({ code: 'invalid_credentials' })
    }

    await service.requestPasswordReset({ email: 'user@example.com' })
    await service.resetPassword({
      token: tokenFrom(sent[0]?.resetUrl),
      password: NEW_PASSWORD,
    })

    await expect(
      service.login({ email: 'user@example.com', password: NEW_PASSWORD })
    ).resolves.toBeTruthy()
  })
})
