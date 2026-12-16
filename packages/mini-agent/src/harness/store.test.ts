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

import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { RunRecord } from './store'
import { FileRunStore, HarnessStoreError, RUN_RECORD_VERSION } from './store'

let directory: string
let store: FileRunStore

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'mini-agent-runs-'))
  store = new FileRunStore(directory)
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

function record(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    runId: 'run-1',
    goal: '算一下',
    messages: [
      { role: 'system', content: 'test' },
      { role: 'user', content: '算一下' },
    ],
    steps: 0,
    toolCalls: 0,
    status: 'running',
    updatedAt: '2026-11-07T10:00:00.000Z',
    version: RUN_RECORD_VERSION,
    ...overrides,
  }
}

describe('FileRunStore', () => {
  it('round-trips a record and lists it', async () => {
    const saved = record({
      messages: [
        { role: 'user', content: '算一下' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'call_1', name: 'calculate', arguments: '{}' }],
        },
        {
          role: 'tool',
          toolCallId: 'call_1',
          name: 'calculate',
          content: '20',
        },
      ],
      steps: 2,
      toolCalls: 1,
    })

    await store.save(saved)

    expect(await store.load('run-1')).toEqual(saved)
    expect(await store.list()).toEqual([
      {
        runId: 'run-1',
        goal: '算一下',
        status: 'running',
        steps: 2,
        toolCalls: 1,
        updatedAt: '2026-11-07T10:00:00.000Z',
      },
    ])
  })

  it('keeps two runs independent and sorts the newest first', async () => {
    await store.save(
      record({ runId: 'older', updatedAt: '2026-11-07T10:00:00.000Z' })
    )
    await store.save(
      record({
        runId: 'newer',
        goal: '另一件事',
        status: 'completed',
        updatedAt: '2026-11-07T11:00:00.000Z',
      })
    )

    expect((await store.load('older')).goal).toBe('算一下')
    expect((await store.load('newer')).goal).toBe('另一件事')
    expect((await store.list()).map((summary) => summary.runId)).toEqual([
      'newer',
      'older',
    ])
  })

  it('reports a missing run instead of starting over', async () => {
    await expect(store.load('missing')).rejects.toMatchObject({
      code: 'run_not_found',
    })
  })

  it('rejects a truncated snapshot', async () => {
    await writeFile(join(directory, 'run-1.json'), '{"runId":', 'utf8')

    await expect(store.load('run-1')).rejects.toMatchObject({
      code: 'run_corrupt',
    })
  })

  it('rejects a snapshot that does not match the record schema', async () => {
    await writeFile(
      join(directory, 'run-1.json'),
      JSON.stringify({ runId: 'run-1', messages: 'nope' }),
      'utf8'
    )

    await expect(store.load('run-1')).rejects.toMatchObject({
      code: 'run_corrupt',
    })
  })

  it('rejects a snapshot from an incompatible version', async () => {
    await store.save(record({ version: RUN_RECORD_VERSION + 1 }))

    await expect(store.load('run-1')).rejects.toMatchObject({
      code: 'run_incompatible',
    })
  })

  it('refuses ids that could escape the storage directory', async () => {
    await expect(
      store.save(record({ runId: '../escape' }))
    ).rejects.toBeInstanceOf(HarnessStoreError)
    await expect(store.load('../escape')).rejects.toMatchObject({
      code: 'run_invalid_id',
    })
  })

  it('ignores stale temporary files and unrelated files', async () => {
    const saved = record()
    await store.save(saved)
    await writeFile(
      join(directory, 'run-1.json.999.dead.tmp'),
      'half-written',
      'utf8'
    )
    await writeFile(join(directory, 'notes.txt'), 'keep me', 'utf8')

    expect(await store.load('run-1')).toEqual(saved)
    expect(await store.list()).toHaveLength(1)
    expect(await readFile(join(directory, 'run-1.json'), 'utf8')).toContain(
      '"runId": "run-1"'
    )
  })

  it('rejects a record saved under the wrong file name', async () => {
    await store.save(record({ runId: 'other' }))
    await rename(join(directory, 'other.json'), join(directory, 'run-1.json'))

    await expect(store.load('run-1')).rejects.toMatchObject({
      code: 'run_corrupt',
    })
  })

  it('cleans up the temporary file when the final rename fails', async () => {
    // A directory at the target path makes rename fail after the write.
    await mkdir(join(directory, 'run-1.json'))

    await expect(store.save(record())).rejects.toBeInstanceOf(Error)
    const leftovers = (await readdir(directory)).filter((name) =>
      name.endsWith('.tmp')
    )
    expect(leftovers).toEqual([])
  })

  it('returns an empty list for a directory that does not exist yet', async () => {
    const empty = new FileRunStore(join(directory, 'not-created'))

    expect(await empty.list()).toEqual([])
  })

  it('propagates storage errors that are not "missing"', async () => {
    const filePath = join(directory, 'run-1.json')
    await writeFile(filePath, '{}', 'utf8')

    await expect(new FileRunStore(filePath).list()).rejects.not.toBeInstanceOf(
      HarnessStoreError
    )
  })

  it('propagates read errors that are not "missing"', async () => {
    await mkdir(join(directory, 'run-1.json'))

    await expect(store.load('run-1')).rejects.not.toBeInstanceOf(
      HarnessStoreError
    )
  })
})
