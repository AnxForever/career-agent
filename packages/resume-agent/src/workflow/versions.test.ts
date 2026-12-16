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

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { stringify } from 'yaml'
import { createOfflineLlmClient } from '@/llm/offline'
import { renderResumeVariant } from '@/rendering/artifacts'
import { ResumeTailoringAgent } from '@/workflow/agent'
import { InMemoryRunStore } from '@/workflow/run'
import { SqliteRunStore } from '@/workflow/sqlite-run-store'
import { ResumeVersionService } from '@/workflow/versions'

const candidate = {
  content: {
    basics: {
      name: 'Demo Candidate',
      email: 'demo@example.invalid',
      summary: 'Built TypeScript APIs.',
    },
    education: [],
  },
}
async function setup() {
  const result = await new ResumeTailoringAgent(createOfflineLlmClient()).run({
    jobDescription: 'TypeScript backend developer with reliable HTTP APIs.',
    candidate: { resume: candidate },
    preferences: { formats: ['yaml', 'html'] },
  })
  const store = new InMemoryRunStore()
  await store.create({
    revision: 0,
    snapshot: {
      id: 'demo-run',
      status: 'completed',
      createdAt: '2026-10-20T00:00:00Z',
      updatedAt: '2026-10-20T00:01:00Z',
      result,
    },
  })
  const render = vi.fn(async (resume, style) => {
    const artifacts = await renderResumeVariant(resume, style, {
      formats: ['yaml', 'html'],
    })
    return {
      style,
      label: 'ATS',
      template: 'jake',
      artifacts: artifacts.artifacts,
      failures: artifacts.failures,
    }
  })
  return {
    store,
    service: new ResumeVersionService(store, { render }),
    result,
    render,
  }
}
describe('reviewed resume versions', () => {
  it('normalizes a legacy generated HTML setting before a round trip without altering the stored original', async () => {
    const { service, store } = await setup()
    const record = await store.get('demo-run')
    if (!record?.snapshot.result) throw new Error('fixture missing')
    const html = record.snapshot.result.resume.layouts?.find(
      (layout) => layout.engine === 'html'
    )
    if (html) html.advanced = { ...html.advanced, showSkillLevels: false }
    await store.compareAndSet(record)
    const original = await service.get('demo-run', 'generated')
    const saved = await service.save('demo-run', {
      yaml: original.yaml,
      baseVersionId: 'generated',
      idempotencyKey: 'baseline-round-trip',
      confirmed: true,
    })
    expect(saved.kind).toBe('user')
    expect(saved.resume).toEqual(original.resume)
  })
  it('records layout changes and refuses silently discarded YAML fields', async () => {
    const { service } = await setup()
    const request = {
      baseVersionId: 'generated',
      idempotencyKey: 'layout',
      confirmed: true,
    }
    const version = await service.save('demo-run', {
      ...request,
      yaml: stringify({
        ...candidate,
        layouts: [
          {
            engine: 'latex',
            template: 'jake',
            sections: { order: ['education', 'basics'] },
          },
        ],
      }),
    })
    expect(
      version.diff.changes.some((change) => change.path === 'layouts')
    ).toBe(true)
    await expect(
      service.save('demo-run', {
        ...request,
        baseVersionId: version.id,
        idempotencyKey: 'unknown',
        yaml: stringify({
          ...candidate,
          unrecognizedPersonalNotes: 'private-marker',
        }),
      })
    ).rejects.toMatchObject({ code: 'invalid_resume' })
  })
  it('exposes an immutable generated baseline for legacy completed runs', async () => {
    const { service, store } = await setup()
    expect(await service.list('demo-run')).toMatchObject([
      { id: 'generated', kind: 'generated', title: '模型原稿' },
    ])
    expect((await store.get('demo-run'))?.revision).toBe(0)
  })
  it('saves a confirmed user revision without modifying the generated result', async () => {
    const { service, store, result } = await setup()
    const version = await service.save('demo-run', {
      yaml: stringify(candidate),
      baseVersionId: 'generated',
      idempotencyKey: 'save-1',
      confirmed: true,
    })
    expect(version.kind).toBe('user')
    expect(version.parentId).toBe('generated')
    expect((await service.list('demo-run')).length).toBe(2)
    expect((await store.get('demo-run'))?.snapshot.result).toEqual(result)
  })
  it('replays an identical request without rendering again and rejects same-key changed bytes', async () => {
    const { service, render } = await setup()
    const request = {
      yaml: stringify(candidate),
      baseVersionId: 'generated',
      idempotencyKey: 'retry',
      confirmed: true,
    }
    const first = await service.save('demo-run', request)
    expect(await service.save('demo-run', request)).toEqual(first)
    expect(render).toHaveBeenCalledTimes(1)
    await expect(
      service.save('demo-run', { ...request, yaml: `${request.yaml}\n` })
    ).rejects.toMatchObject({ code: 'idempotency_conflict' })
    expect(await service.get('demo-run', first.id)).not.toHaveProperty(
      'fingerprint'
    )
  })
  it('rejects schema-invalid or unconfirmed drafts without saving, rendering or leaking input', async () => {
    const { service, render } = await setup()
    const request = {
      yaml: 'content:\n  basics:\n    name: private-marker\n',
      baseVersionId: 'generated',
      idempotencyKey: 'invalid',
      confirmed: true,
    }
    await expect(service.save('demo-run', request)).rejects.toMatchObject({
      code: 'invalid_resume',
      status: 400,
    })
    await expect(
      service.save('demo-run', { ...request, confirmed: false })
    ).rejects.toMatchObject({ code: 'invalid_version' })
    expect(render).not.toHaveBeenCalled()
    expect(await service.list('demo-run')).toHaveLength(1)
  })
  it('rejects a stale parent and retains only one winner of competing saves', async () => {
    const { service } = await setup()
    const request = {
      yaml: stringify(candidate),
      baseVersionId: 'generated',
      confirmed: true,
    }
    const outcomes = await Promise.allSettled([
      service.save('demo-run', { ...request, idempotencyKey: 'one' }),
      service.save('demo-run', { ...request, idempotencyKey: 'two' }),
    ])
    expect(
      outcomes.filter((entry) => entry.status === 'fulfilled')
    ).toHaveLength(1)
    const failure = outcomes.find((entry) => entry.status === 'rejected')
    expect(failure?.status === 'rejected' && failure.reason.code).toBe(
      'version_conflict'
    )
    expect(await service.list('demo-run')).toHaveLength(2)
  })
  it('persists reviewed versions through a SQLite close and reopen', async () => {
    const { store: fixtureStore, render } = await setup()
    const dir = await mkdtemp(join(tmpdir(), 'resume-versions-'))
    const path = join(dir, 'versions.sqlite')
    const sqlite = await SqliteRunStore.open(path)
    try {
      const record = await fixtureStore.get('demo-run')
      if (!record) throw new Error('fixture missing')
      await sqlite.create(record)
      const saved = await new ResumeVersionService(sqlite, { render }).save(
        'demo-run',
        {
          yaml: stringify(candidate),
          baseVersionId: 'generated',
          idempotencyKey: 'durable',
          confirmed: true,
        }
      )
      sqlite.close()
      const reopened = await SqliteRunStore.open(path)
      try {
        expect(
          await new ResumeVersionService(reopened).get('demo-run', saved.id)
        ).toEqual(saved)
      } finally {
        reopened.close()
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
