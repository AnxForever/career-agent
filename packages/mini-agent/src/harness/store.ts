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

import { randomUUID } from 'node:crypto'
import {
  mkdir,
  readdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

/**
 * H1: the persisted shape of one run. The store is deliberately dumb: it
 * records what the loop reported and never interprets the conversation.
 *
 * The record only contains protocol messages. Provider responses, prompts and
 * credentials stay out of it, so a snapshot is safe to inspect on disk.
 */

export const RUN_RECORD_VERSION = 1

export const RUN_STATUSES = [
  'running',
  'completed',
  'step_budget',
  'tool_budget',
  'failed',
  'cancelled',
] as const

export type RunStatus = (typeof RUN_STATUSES)[number]

const toolCallSchema = z.object({
  id: z.string(),
  name: z.string(),
  arguments: z.string(),
})

const messageSchema = z.discriminatedUnion('role', [
  z.object({ role: z.literal('system'), content: z.string() }),
  z.object({ role: z.literal('user'), content: z.string() }),
  z.object({
    role: z.literal('assistant'),
    content: z.string(),
    toolCalls: z.array(toolCallSchema).optional(),
  }),
  z.object({
    role: z.literal('tool'),
    toolCallId: z.string(),
    name: z.string(),
    content: z.string(),
  }),
])

const runRecordSchema = z.object({
  runId: z.string().min(1),
  goal: z.string(),
  messages: z.array(messageSchema),
  steps: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(),
  status: z.enum(RUN_STATUSES),
  updatedAt: z.string().min(1),
  version: z.number().int().positive(),
})

export type RunRecord = z.infer<typeof runRecordSchema>

/** What `list` returns: enough to pick a run without loading its transcript. */
export interface RunSummary {
  runId: string
  goal: string
  status: RunStatus
  steps: number
  toolCalls: number
  updatedAt: string
}

export interface RunStore {
  save(record: RunRecord): Promise<void>
  /** Throws `HarnessStoreError` when the record is missing or unreadable. */
  load(runId: string): Promise<RunRecord>
  list(): Promise<RunSummary[]>
}

export type HarnessStoreErrorCode =
  | 'run_not_found'
  | 'run_corrupt'
  | 'run_incompatible'
  | 'run_invalid_id'
  | 'run_exists'
  | 'approval_conflict'
  | 'telemetry_corrupt'

/** Shared by the run, workflow, approval and telemetry stores. */
export class HarnessStoreError extends Error {
  readonly code: HarnessStoreErrorCode

  constructor(code: HarnessStoreErrorCode, message: string) {
    super(message)
    this.name = 'HarnessStoreError'
    this.code = code
  }
}

/** Ids become file names, so they must not be able to leave the directory. */
const RECORD_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

export class FileRunStore implements RunStore {
  readonly #directory: string

  constructor(directory: string) {
    this.#directory = directory
  }

  async save(record: RunRecord): Promise<void> {
    assertRecordId(record.runId)
    await mkdir(this.#directory, { recursive: true })
    await writeJsonAtomically(
      join(this.#directory, `${record.runId}.json`),
      record
    )
  }

  async load(runId: string): Promise<RunRecord> {
    assertRecordId(runId)
    return this.#read(join(this.#directory, `${runId}.json`), runId)
  }

  async list(): Promise<RunSummary[]> {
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
          const file = join(this.#directory, name)
          const runId = name.slice(0, -'.json'.length)
          return summarize(await this.#read(file, runId))
        })
    )
    // Newest first: the run a user wants is almost always the last one.
    return summaries.sort((left, right) =>
      right.updatedAt.localeCompare(left.updatedAt)
    )
  }

  async #read(file: string, runId: string): Promise<RunRecord> {
    const parsed = await readJsonAtomically(file, runId, 'run')

    const record = runRecordSchema.safeParse(parsed)
    if (!record.success) {
      throw new HarnessStoreError(
        'run_corrupt',
        `Saved run does not match the record schema: ${runId}`
      )
    }
    if (record.data.runId !== runId) {
      throw new HarnessStoreError(
        'run_corrupt',
        `Saved run id does not match its file name: ${runId}`
      )
    }
    if (record.data.version !== RUN_RECORD_VERSION) {
      throw new HarnessStoreError(
        'run_incompatible',
        `Saved run version ${record.data.version} is not supported (expected ${RUN_RECORD_VERSION}): ${runId}`
      )
    }
    return record.data
  }
}

function summarize(record: RunRecord): RunSummary {
  return {
    runId: record.runId,
    goal: record.goal,
    status: record.status,
    steps: record.steps,
    toolCalls: record.toolCalls,
    updatedAt: record.updatedAt,
  }
}

/* -------------------------------------------------------------------------- */
/* Shared file mechanics                                                       */
/* -------------------------------------------------------------------------- */

export function assertRecordId(recordId: string): void {
  if (!RECORD_ID_PATTERN.test(recordId)) {
    throw new HarnessStoreError(
      'run_invalid_id',
      'A record id must be 1-64 characters of letters, digits, "-" or "_".'
    )
  }
}

/**
 * Write beside the target and rename: a crash leaves either the old snapshot
 * or the new one, never a half-written JSON file.
 */
export async function writeJsonAtomically(
  file: string,
  value: unknown
): Promise<void> {
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify(value, null, 2), 'utf8')
  try {
    await rename(temporary, file)
  } catch (error) {
    await removeQuietly(temporary)
    throw error
  }
}

/** Best effort: the rename error is the one worth reporting. */
async function removeQuietly(file: string): Promise<void> {
  try {
    await unlink(file)
  } catch {
    // The target may already be gone; nothing to clean up.
  }
}

/**
 * Read a JSON file and map the two expected failures to store errors. A
 * truncated file is a crash artifact, not a record we may silently drop.
 */
export async function readJsonAtomically(
  file: string,
  recordId: string,
  label: string
): Promise<unknown> {
  let raw: string
  try {
    raw = await readFile(file, 'utf8')
  } catch (error) {
    if (isMissing(error)) {
      throw new HarnessStoreError(
        'run_not_found',
        `No saved ${label}: ${recordId}`
      )
    }
    throw error
  }

  try {
    return JSON.parse(raw)
  } catch {
    throw new HarnessStoreError(
      'run_corrupt',
      `Saved ${label} is not valid JSON: ${recordId}`
    )
  }
}

export function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  )
}

/** A store that can answer "does this record already exist?". */
export interface ReadableRecordStore {
  load(recordId: string): Promise<unknown>
}

export async function recordExists(
  store: ReadableRecordStore,
  recordId: string
): Promise<boolean> {
  try {
    await store.load(recordId)
    return true
  } catch (error) {
    if (error instanceof HarnessStoreError && error.code === 'run_not_found') {
      return false
    }
    throw error
  }
}
