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
import type { Server } from 'node:http'
import {
  createEmptyStudentResumeDraft,
  createOfflineLlmClient,
  ResumeTailoringAgent,
} from '@yamlresume/resume-agent'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAgentApiServer } from './server'
import { InMemoryStudentResumeDocumentStore } from './student-resume-store'

const servers: Server[] = []
const PDF = Buffer.from('%PDF-1.7\nsynthetic-http-contract\n%%EOF\n')

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    )
  }
})

async function start() {
  const compile = vi.fn().mockResolvedValue(PDF)
  const latex = vi.fn().mockRejectedValue(new Error('Wrong rendering engine'))
  const server = createAgentApiServer({
    agent: new ResumeTailoringAgent(createOfflineLlmClient()),
    studentResumeStore: new InMemoryStudentResumeDocumentStore(),
    studentResumePdfCompiler: { compile: latex },
    studentReactivePdfCompiler: { compile },
    env: { RESUME_AGENT_PDF_MODE: 'native' },
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No test port')
  return {
    url: `http://127.0.0.1:${address.port}/v1/resumes/current`,
    compile,
    latex,
  }
}

async function postPdf(url: string, revision: number) {
  return fetch(`${url}/pdf`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedRevision: revision }),
  })
}

describe('Reactive Resume saved-document HTTP contract', () => {
  it('binds each selected renderer and original PDF bytes to the saved revision', async () => {
    const { url, compile, latex } = await start()
    let revision = 0
    for (const template of [
      'rr-bronzor',
      'rr-leafish',
      'rr-pikachu',
    ] as const) {
      const draft = createEmptyStudentResumeDraft()
      draft.basics.name = '林同学'
      draft.template = template
      const saved = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draft, expectedRevision: revision }),
      })
      expect(saved.status).toBe(200)
      revision += 1
      if (revision > 1) {
        const calls = compile.mock.calls.length
        expect((await postPdf(url, revision - 1)).status).toBe(409)
        expect(compile).toHaveBeenCalledTimes(calls)
      }
      const rendered = await postPdf(url, revision)
      expect(rendered.status).toBe(200)
      expect(rendered.headers.get('X-Resume-Template')).toBe(template)
      expect(rendered.headers.get('X-Resume-Revision')).toBe(String(revision))
      expect(rendered.headers.get('X-Resume-Sha256')).toBe(
        createHash('sha256').update(PDF).digest('hex')
      )
      expect(Buffer.from(await rendered.arrayBuffer())).toEqual(PDF)
      expect(compile.mock.calls.at(-1)?.[0]).toMatchObject({
        template: template.slice(3),
        data: { basics: { name: '林同学' } },
      })
    }
    expect(latex).not.toHaveBeenCalled()
  })

  it('releases the compilation slot after failure so the saved draft can retry', async () => {
    const { url, compile } = await start()
    const draft = createEmptyStudentResumeDraft()
    draft.basics.name = '林同学'
    draft.template = 'rr-bronzor'
    const saved = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft, expectedRevision: 0 }),
    })
    expect(saved.status).toBe(200)
    compile.mockRejectedValueOnce(new Error('private diagnostic'))
    const failed = await postPdf(url, 1)
    expect(failed.status).toBe(503)
    expect(await failed.text()).not.toContain('private diagnostic')
    const retry = await postPdf(url, 1)
    expect(retry.status).toBe(200)
    expect(Buffer.from(await retry.arrayBuffer())).toEqual(PDF)
  })
})
