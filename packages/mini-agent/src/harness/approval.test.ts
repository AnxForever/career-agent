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

import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { ApprovalRecord, ApprovalRequest } from './approval'
import {
  APPROVAL_RECORD_VERSION,
  ApprovalGate,
  approvalRequestId,
  FileApprovalStore,
} from './approval'

let directory: string
let store: FileApprovalStore
let gate: ApprovalGate

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'mini-agent-approvals-'))
  store = new FileApprovalStore(directory)
  gate = new ApprovalGate(store)
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

function request(overrides: Partial<ApprovalRequest> = {}): ApprovalRequest {
  return {
    requestId: 'ap-1',
    runId: 'flow-1',
    action: 'send-email',
    detail: 'to alice@example.com',
    createdAt: '2026-11-11T10:00:00.000Z',
    ...overrides,
  }
}

function record(overrides: Partial<ApprovalRecord> = {}): ApprovalRecord {
  return {
    requestId: 'ap-1',
    runId: 'flow-1',
    action: 'send-email',
    detail: 'to alice@example.com',
    status: 'pending',
    createdAt: '2026-11-11T10:00:00.000Z',
    version: APPROVAL_RECORD_VERSION,
    ...overrides,
  }
}

describe('FileApprovalStore', () => {
  it('round-trips a record and lists the newest first', async () => {
    const saved = record({
      status: 'approved',
      decidedAt: '2026-11-11T10:05:00.000Z',
    })
    await store.save(saved)
    await store.save(
      record({
        requestId: 'ap-2',
        action: 'delete-resume',
        createdAt: '2026-11-11T11:00:00.000Z',
      })
    )

    expect(await store.load('ap-1')).toEqual(saved)
    expect(await store.list()).toEqual([
      {
        requestId: 'ap-2',
        runId: 'flow-1',
        action: 'delete-resume',
        detail: 'to alice@example.com',
        status: 'pending',
        createdAt: '2026-11-11T11:00:00.000Z',
      },
      {
        requestId: 'ap-1',
        runId: 'flow-1',
        action: 'send-email',
        detail: 'to alice@example.com',
        status: 'approved',
        createdAt: '2026-11-11T10:00:00.000Z',
        decidedAt: '2026-11-11T10:05:00.000Z',
      },
    ])
  })

  it('reports a missing approval', async () => {
    await expect(store.load('missing')).rejects.toMatchObject({
      code: 'run_not_found',
    })
  })

  it('refuses ids that could escape the storage directory', async () => {
    await expect(
      store.save(record({ requestId: '../escape' }))
    ).rejects.toMatchObject({ code: 'run_invalid_id' })
    await expect(store.load('../escape')).rejects.toMatchObject({
      code: 'run_invalid_id',
    })
  })

  it('rejects a truncated snapshot', async () => {
    await writeFile(join(directory, 'ap-1.json'), '{"requestId":', 'utf8')

    await expect(store.load('ap-1')).rejects.toMatchObject({
      code: 'run_corrupt',
    })
  })

  it('rejects a snapshot that does not match the record schema', async () => {
    await writeFile(
      join(directory, 'ap-1.json'),
      JSON.stringify({ requestId: 'ap-1', status: 'maybe' }),
      'utf8'
    )

    await expect(store.load('ap-1')).rejects.toMatchObject({
      code: 'run_corrupt',
    })
  })

  it('rejects a record saved under the wrong file name', async () => {
    await store.save(record({ requestId: 'other' }))
    await rename(join(directory, 'other.json'), join(directory, 'ap-1.json'))

    await expect(store.load('ap-1')).rejects.toMatchObject({
      code: 'run_corrupt',
    })
  })

  it('rejects a snapshot from an incompatible version', async () => {
    await store.save(record({ version: APPROVAL_RECORD_VERSION + 1 }))

    await expect(store.load('ap-1')).rejects.toMatchObject({
      code: 'run_incompatible',
    })
  })

  it('returns an empty list before the directory exists', async () => {
    const empty = new FileApprovalStore(join(directory, 'not-created'))

    expect(await empty.list()).toEqual([])
  })

  it('propagates list errors that are not "missing"', async () => {
    const filePath = join(directory, 'not-a-directory')
    await writeFile(filePath, 'x', 'utf8')

    await expect(new FileApprovalStore(filePath).list()).rejects.toMatchObject({
      code: 'ENOTDIR',
    })
  })
})

describe('ApprovalGate', () => {
  it('creates a pending request and persists it', async () => {
    const created = await gate.request(request())

    expect(created).toMatchObject({
      requestId: 'ap-1',
      action: 'send-email',
      status: 'pending',
      version: APPROVAL_RECORD_VERSION,
    })
    expect(await store.load('ap-1')).toEqual(created)
  })

  it('never resets an existing decision when asked again', async () => {
    await gate.request(request())
    await gate.decide('ap-1', { status: 'approved' })

    const again = await gate.request(request())

    expect(again.status).toBe('approved')
    expect(again.decidedAt).toBeDefined()
  })

  it('records an approval with a decision time', async () => {
    await gate.request(request())

    const decided = await gate.decide('ap-1', { status: 'approved' })

    expect(decided.status).toBe('approved')
    expect(decided.decidedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  it('records a rejection with its reason', async () => {
    await gate.request(request())

    const decided = await gate.decide('ap-1', {
      status: 'rejected',
      reason: 'wrong recipient',
    })

    expect(decided).toMatchObject({
      status: 'rejected',
      reason: 'wrong recipient',
    })
  })

  it('treats the same decision twice as a no-op', async () => {
    await gate.request(request())
    const first = await gate.decide('ap-1', { status: 'rejected' })
    const second = await gate.decide('ap-1', { status: 'rejected' })

    expect(second).toEqual(first)
  })

  it('refuses to flip an existing decision', async () => {
    await gate.request(request())
    await gate.decide('ap-1', { status: 'rejected' })

    await expect(
      gate.decide('ap-1', { status: 'approved' })
    ).rejects.toMatchObject({ code: 'approval_conflict' })
  })

  it('reports deciding a request that does not exist', async () => {
    await expect(
      gate.decide('missing', { status: 'approved' })
    ).rejects.toMatchObject({ code: 'run_not_found' })
  })

  it('reads a request or reports it as absent', async () => {
    expect(await gate.read('ap-1')).toBeNull()

    await gate.request(request())
    expect((await gate.read('ap-1'))?.status).toBe('pending')
  })

  it('propagates read errors that are not "missing"', async () => {
    await writeFile(join(directory, 'ap-1.json'), '{"requestId":', 'utf8')

    await expect(gate.read('ap-1')).rejects.toMatchObject({
      code: 'run_corrupt',
    })
  })

  it('rejects an invalid request id', async () => {
    await expect(
      gate.request(request({ requestId: '../escape' }))
    ).rejects.toMatchObject({ code: 'run_invalid_id' })
  })
})

describe('approvalRequestId', () => {
  it('is stable, filesystem safe and stage specific', () => {
    const id = approvalRequestId('flow-1', 'send', 'send-email')

    expect(id).toMatch(/^ap-[0-9a-f]{32}$/)
    expect(approvalRequestId('flow-1', 'send', 'send-email')).toBe(id)
    expect(approvalRequestId('flow-1', 'follow-up', 'send-email')).not.toBe(id)
    expect(approvalRequestId('flow-2', 'send', 'send-email')).not.toBe(id)
  })
})
