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
import { readFile } from 'node:fs/promises'
import type { Server } from 'node:http'
import {
  createEmptyStudentResumeDraft,
  createOfflineLlmClient,
  ResumeTailoringAgent,
} from '@yamlresume/resume-agent'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuthService } from './auth'
import { createAgentApiServer } from './server'
import {
  AuthStudentResumeDocumentStore,
  InMemoryStudentResumeDocumentStore,
} from './student-resume-store'

const servers: Server[] = []
const authServices: AuthService[] = []
const PDF = await readFile(
  new URL(
    '../../agent-web/public/resume-templates/reactive/rr-bronzor.pdf',
    import.meta.url
  )
)
const SHA256 = createHash('sha256').update(PDF).digest('hex')
const ORIGIN = 'http://inspection-fixture.localhost:3130'
const measurement = () => ({
  coverage: 'complete' as const,
  actualPages: 1,
  pages: [
    {
      page: 1,
      textRows: 35,
      textChars: 500,
      textBandCoverage: 0.42,
      geometrySupported: true,
    },
  ],
  keys: {
    checked: 1,
    total: 1,
    missing: [],
    hits: [{ path: 'basics.name', page: 1 }],
  },
})

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    )
  }
  for (const service of authServices.splice(0)) service.close()
})

async function start(auth?: AuthService) {
  const inspect = vi.fn().mockResolvedValue(measurement())
  const server = createAgentApiServer({
    agent: new ResumeTailoringAgent(createOfflineLlmClient()),
    studentResumeStore: auth
      ? new AuthStudentResumeDocumentStore(auth)
      : new InMemoryStudentResumeDocumentStore(),
    ...(auth
      ? { auth: { service: auth, allowedOrigin: ORIGIN, secureCookies: false } }
      : {}),
    studentResumePdfCompiler: { compile: vi.fn().mockResolvedValue(PDF) },
    studentPdfInspector: { inspect },
    env: { RESUME_AGENT_PDF_MODE: 'native', CORS_ORIGIN: ORIGIN },
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No test port')
  return { url: `http://127.0.0.1:${address.port}/v1/resumes/current`, inspect }
}

async function save(
  url: string,
  revision: number,
  name = '林沐',
  cookie?: string
) {
  const draft = createEmptyStudentResumeDraft()
  draft.basics.name = name
  const response = await fetch(url, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Origin: ORIGIN,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify({ draft, expectedRevision: revision }),
  })
  expect(response.status).toBe(200)
}

async function render(
  url: string,
  revision = 1,
  signal?: AbortSignal,
  cookie?: string
) {
  return fetch(`${url}/pdf`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ORIGIN,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify({ expectedRevision: revision }),
    ...(signal ? { signal } : {}),
  })
}

function readReport(response: Response) {
  const encoded = response.headers.get('X-Resume-Inspection')
  expect(encoded).toBeTruthy()
  if (!encoded) throw new Error('Inspection is missing')
  expect(encoded.length).toBeLessThanOrEqual(4096)
  expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/u)
  const text = Buffer.from(encoded, 'base64url').toString('utf8')
  expect(text).not.toContain('林沐')
  expect(text).not.toContain('linmu@example.invalid')
  return JSON.parse(text) as {
    revision: number
    template: string
    pdfSha256: string
    coverage: string
    actualPages?: number
    checks: Array<{ id: string; status: string }>
  }
}

describe('saved PDF delivery inspection', () => {
  it('does not share reports across owners even with the same revision, template and PDF hash', async () => {
    const auth = await AuthService.open({
      databasePath: ':memory:',
      credentialEncryptionKeys: [
        { id: 'inspection-test', key: Buffer.alloc(32, 19) },
      ],
      activeCredentialEncryptionKeyId: 'inspection-test',
      passwordScrypt: {
        cost: 2 ** 10,
        blockSize: 8,
        parallelization: 1,
        maxmem: 16 * 1024 * 1024,
      },
    })
    authServices.push(auth)
    const first = await auth.register({
      email: 'inspection-first@example.invalid',
      password: 'synthetic delivery account one',
    })
    const second = await auth.register({
      email: 'inspection-second@example.invalid',
      password: 'synthetic delivery account two',
    })
    const { url, inspect } = await start(auth)
    const firstCookie = `yamlresume_session=${first.token}`
    const secondCookie = `yamlresume_session=${second.token}`
    await save(url, 0, '林沐', firstCookie)
    await save(url, 0, '另一同学', secondCookie)
    inspect.mockImplementation(async (_pdf, keys) => {
      if (keys.some((key: { value: string }) => key.value === '另一同学'))
        return {
          ...measurement(),
          keys: { checked: 1, total: 1, missing: ['basics.name'], hits: [] },
        }
      return measurement()
    })
    const firstReport = readReport(await render(url, 1, undefined, firstCookie))
    const secondReport = readReport(
      await render(url, 1, undefined, secondCookie)
    )
    expect(firstReport.revision).toBe(secondReport.revision)
    expect(firstReport.pdfSha256).toBe(secondReport.pdfSha256)
    expect(
      firstReport.checks.find((check) => check.id === 'key_text')?.status
    ).toBe('passed')
    expect(
      secondReport.checks.find((check) => check.id === 'key_text')?.status
    ).toBe('blocking')
    expect(inspect).toHaveBeenCalledTimes(2)
    expect((await render(url)).status).toBe(401)
  })

  it('cancels a disconnected inspection and releases the slot before accepting a retry', async () => {
    const { url, inspect } = await start()
    await save(url, 0)
    let observedSignal: AbortSignal | undefined
    inspect.mockImplementationOnce(
      (_pdf, _keys, options) =>
        new Promise((resolve) => {
          observedSignal = options.signal
          observedSignal?.addEventListener(
            'abort',
            () =>
              resolve({
                coverage: 'not_checked',
                code: 'inspection_cancelled',
                pages: [],
                keys: { checked: 0, total: 1, missing: [], hits: [] },
              }),
            { once: true }
          )
        })
    )
    const controller = new AbortController()
    const pending = render(url, 1, controller.signal).catch((error) => error)
    await vi.waitFor(() => expect(inspect).toHaveBeenCalledOnce())
    controller.abort()
    await pending
    await vi.waitFor(() => expect(observedSignal?.aborted).toBe(true))
    expect((await render(url)).status).toBe(200)
  })

  it('returns a private bounded report atomically bound to the actual file and saved revision', async () => {
    const { url, inspect } = await start()
    await save(url, 0)
    const response = await render(url)
    expect(response.status).toBe(200)
    const report = readReport(response)
    expect(report).toMatchObject({
      revision: 1,
      template: 'campus-clean',
      pdfSha256: SHA256,
      actualPages: 1,
    })
    expect(inspect.mock.calls[0]?.[0]).toEqual(PDF)
    expect(inspect.mock.calls[0]?.[1]).toContainEqual({
      path: 'basics.name',
      value: '林沐',
      kind: 'text',
    })
    expect(report.checks.find((check) => check.id === 'glyphs')?.status).toBe(
      'not_checked'
    )
    expect(
      report.checks.find((check) => check.id === 'provenance')?.status
    ).toBe('not_checked')
    expect(response.headers.get('Cache-Control')).toContain('no-store')
    expect(response.headers.get('Access-Control-Expose-Headers')).toContain(
      'X-Resume-Inspection'
    )
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PDF)
  })

  it('keeps a successful PDF available when inspection fails without exposing diagnostics', async () => {
    const { url, inspect } = await start()
    await save(url, 0)
    inspect.mockRejectedValueOnce(new Error('private inspection failure'))
    const response = await render(url)
    expect(response.status).toBe(200)
    expect(readReport(response).coverage).toBe('not_checked')
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PDF)
    expect((await render(url)).status).toBe(200)
  })

  it('keeps the PDF concurrency slot occupied until inspection finishes', async () => {
    const { url, inspect } = await start()
    await save(url, 0)
    let finish: ((value: ReturnType<typeof measurement>) => void) | undefined
    const pending = new Promise<ReturnType<typeof measurement>>((resolve) => {
      finish = resolve
    })
    inspect.mockReturnValue(pending)
    const first = render(url)
    const second = render(url)
    await vi.waitFor(() => expect(inspect).toHaveBeenCalledTimes(2))
    const busy = await render(url)
    expect(busy.status).toBe(429)
    finish?.(measurement())
    expect((await first).status).toBe(200)
    expect((await second).status).toBe(200)
    expect((await render(url)).status).toBe(200)
  })

  it('never compares an old file against a newer draft saved during inspection', async () => {
    const { url, inspect } = await start()
    await save(url, 0)
    let finish: ((value: ReturnType<typeof measurement>) => void) | undefined
    inspect.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const oldFile = render(url)
    await vi.waitFor(() => expect(inspect).toHaveBeenCalledOnce())
    await save(url, 1, '林沐（更新）')
    finish?.(measurement())
    const response = await oldFile
    expect(readReport(response).revision).toBe(1)
    expect(response.headers.get('X-Resume-Revision')).toBe('1')
    expect(inspect.mock.calls[0]?.[1]).toContainEqual({
      path: 'basics.name',
      value: '林沐',
      kind: 'text',
    })
  })
})
