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

import type { DatabaseSync } from 'node:sqlite'

export type QuotaBucketTable =
  | 'resume_agent_work_rate_limits'
  | 'resume_agent_global_work_rate_limits'

export interface QuotaWindow {
  readonly requests: number
  readonly windowStartedAt: number
  readonly windowMs: number
  readonly expired: boolean
}

function identityColumn(table: QuotaBucketTable): 'user_id' | 'singleton' {
  return table === 'resume_agent_work_rate_limits' ? 'user_id' : 'singleton'
}

export function inspectQuotaWindow(
  database: DatabaseSync,
  table: QuotaBucketTable,
  id: string,
  now: number,
  windowMs: number
): QuotaWindow {
  const column = identityColumn(table)
  const row = database
    .prepare(
      `SELECT requests, window_started_at FROM ${table} WHERE ${column} = ?`
    )
    .get(id) as
    | { requests: number | bigint; window_started_at: number | bigint }
    | undefined
  const previousStart = Number(row?.window_started_at)
  const expired =
    !row ||
    !Number.isSafeInteger(previousStart) ||
    now - previousStart >= windowMs
  const requests = expired ? 0 : Number(row?.requests)
  if (!Number.isSafeInteger(requests) || requests < 0) {
    throw new Error('Stored quota counter is invalid.')
  }
  return {
    requests,
    windowStartedAt: expired ? now : previousStart,
    windowMs,
    expired,
  }
}

export function chargeQuotaWindow(
  database: DatabaseSync,
  table: QuotaBucketTable,
  id: string,
  window: QuotaWindow
): void {
  const column = identityColumn(table)
  database
    .prepare(
      `INSERT INTO ${table} (${column}, requests, window_started_at)
       VALUES (?, 1, ?)
       ON CONFLICT(${column}) DO UPDATE SET
         requests = CASE WHEN ? THEN 1 ELSE requests + 1 END,
         window_started_at = CASE WHEN ? THEN excluded.window_started_at
                                  ELSE window_started_at END`
    )
    .run(
      id,
      window.windowStartedAt,
      window.expired ? 1 : 0,
      window.expired ? 1 : 0
    )
}
