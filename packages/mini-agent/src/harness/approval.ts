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

import { createHash } from 'node:crypto'
import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

import {
  assertRecordId,
  HarnessStoreError,
  isMissing,
  readJsonAtomically,
  recordExists,
  writeJsonAtomically,
} from './store'

/**
 * H3: an approval gate. A side effect that needs a human decision asks the gate
 * first. The gate persists the request, so the decision survives a restart and
 * can never be lost between "asked" and "executed".
 */

export const APPROVAL_RECORD_VERSION = 1

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected'] as const

export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number]

const approvalRecordSchema = z.object({
  requestId: z.string().min(1),
  runId: z.string().min(1),
  action: z.string().min(1),
  detail: z.string().optional(),
  status: z.enum(APPROVAL_STATUSES),
  createdAt: z.string().min(1),
  decidedAt: z.string().optional(),
  reason: z.string().optional(),
  version: z.number().int().positive(),
})

export type ApprovalRecord = z.infer<typeof approvalRecordSchema>

/** What a caller supplies; the decision fields are filled in by the gate. */
export interface ApprovalRequest {
  requestId: string
  runId: string
  /** A short label, e.g. "send-email". */
  action: string
  /**
   * A short, non-sensitive hint for the reviewer. Never put resume content,
   * credentials or raw model output here.
   */
  detail?: string
  createdAt: string
}

export interface ApprovalDecision {
  status: 'approved' | 'rejected'
  reason?: string
}

export interface ApprovalSummary {
  requestId: string
  runId: string
  action: string
  detail?: string
  status: ApprovalStatus
  createdAt: string
  decidedAt?: string
}

export interface ApprovalStore {
  save(record: ApprovalRecord): Promise<void>
  load(requestId: string): Promise<ApprovalRecord>
  list(): Promise<ApprovalSummary[]>
}

export class FileApprovalStore implements ApprovalStore {
  readonly #directory: string

  constructor(directory: string) {
    this.#directory = directory
  }

  async save(record: ApprovalRecord): Promise<void> {
    assertRecordId(record.requestId)
    await mkdir(this.#directory, { recursive: true })
    await writeJsonAtomically(
      join(this.#directory, `${record.requestId}.json`),
      record
    )
  }

  async load(requestId: string): Promise<ApprovalRecord> {
    assertRecordId(requestId)
    return this.#read(join(this.#directory, `${requestId}.json`), requestId)
  }

  async list(): Promise<ApprovalSummary[]> {
    let names: string[]
    try {
      names = await readdir(this.#directory)
    } catch (error) {
      if (isMissing(error)) return []
      throw error
    }

    const summaries = await Promise.all(
      names
        .filter((name) => name.endsWith('.json'))
        .map(async (name) => {
          const requestId = name.slice(0, -'.json'.length)
          return summarize(
            await this.#read(join(this.#directory, name), requestId)
          )
        })
    )
    return summaries.sort((left, right) =>
      right.createdAt.localeCompare(left.createdAt)
    )
  }

  async #read(file: string, requestId: string): Promise<ApprovalRecord> {
    const parsed = await readJsonAtomically(file, requestId, 'approval')

    const record = approvalRecordSchema.safeParse(parsed)
    if (!record.success) {
      throw new HarnessStoreError(
        'run_corrupt',
        `Saved approval does not match the record schema: ${requestId}`
      )
    }
    if (record.data.requestId !== requestId) {
      throw new HarnessStoreError(
        'run_corrupt',
        `Saved approval id does not match its file name: ${requestId}`
      )
    }
    if (record.data.version !== APPROVAL_RECORD_VERSION) {
      throw new HarnessStoreError(
        'run_incompatible',
        `Saved approval version ${record.data.version} is not supported (expected ${APPROVAL_RECORD_VERSION}): ${requestId}`
      )
    }
    return record.data
  }
}

function summarize(record: ApprovalRecord): ApprovalSummary {
  return {
    requestId: record.requestId,
    runId: record.runId,
    action: record.action,
    detail: record.detail,
    status: record.status,
    createdAt: record.createdAt,
    decidedAt: record.decidedAt,
  }
}

/**
 * The gate itself: ask, decide, read. `request` is idempotent, so a resumed
 * workflow cannot create a second request for the same effect and cannot erase
 * a decision that a human already made.
 */
export class ApprovalGate {
  readonly #store: ApprovalStore

  constructor(store: ApprovalStore) {
    this.#store = store
  }

  async request(input: ApprovalRequest): Promise<ApprovalRecord> {
    assertRecordId(input.requestId)
    if (await recordExists(this.#store, input.requestId)) {
      return this.#store.load(input.requestId)
    }

    const record: ApprovalRecord = {
      ...input,
      status: 'pending',
      version: APPROVAL_RECORD_VERSION,
    }
    await this.#store.save(record)
    return record
  }

  async read(requestId: string): Promise<ApprovalRecord | null> {
    assertRecordId(requestId)
    try {
      return await this.#store.load(requestId)
    } catch (error) {
      if (
        error instanceof HarnessStoreError &&
        error.code === 'run_not_found'
      ) {
        return null
      }
      throw error
    }
  }

  /**
   * Only a pending request can be decided. The same decision twice is a no-op;
   * flipping an existing decision is a conflict, not a silent overwrite.
   */
  async decide(
    requestId: string,
    decision: ApprovalDecision
  ): Promise<ApprovalRecord> {
    assertRecordId(requestId)
    const record = await this.#store.load(requestId)
    if (record.status === decision.status) return record
    if (record.status !== 'pending') {
      throw new HarnessStoreError(
        'approval_conflict',
        `Approval ${requestId} was already ${record.status}, not pending`
      )
    }

    const decided: ApprovalRecord = {
      ...record,
      status: decision.status,
      decidedAt: new Date().toISOString(),
    }
    if (decision.reason !== undefined) decided.reason = decision.reason
    await this.#store.save(decided)
    return decided
  }

  list(): Promise<ApprovalSummary[]> {
    return this.#store.list()
  }
}

/** Stable, filesystem-safe id for one effect of one run. */
export function approvalRequestId(
  runId: string,
  stage: string,
  effectKey: string
): string {
  const digest = createHash('sha256')
    .update(`${runId}\u0000${stage}\u0000${effectKey}`)
    .digest('hex')
  return `ap-${digest.slice(0, 32)}`
}

/**
 * Thrown by a gated effect while the decision is still pending. The workflow
 * runner turns it into an `awaiting_approval` record instead of a failure.
 */
export class ApprovalPendingError extends Error {
  readonly request: ApprovalRecord

  constructor(request: ApprovalRecord) {
    super(`Approval pending for "${request.action}": ${request.requestId}`)
    this.name = 'ApprovalPendingError'
    this.request = request
  }
}

/**
 * Thrown by a gated effect whose request was rejected. The runner records a
 * `rejected` workflow instead of a generic failure, so the outcome is readable.
 */
export class ApprovalRejectedError extends Error {
  readonly request: ApprovalRecord

  constructor(request: ApprovalRecord) {
    const reason = request.reason === undefined ? '' : `: ${request.reason}`
    super(`Approval rejected for "${request.action}"${reason}`)
    this.name = 'ApprovalRejectedError'
    this.request = request
  }
}
