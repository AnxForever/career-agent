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

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  createEmptyStudentResumeDraft,
  createOfflineLlmClient,
  DefaultPdfCompiler,
  type LlmClient,
  ResumeTailoringAgent,
} from '@yamlresume/resume-agent'
import { afterEach, describe, expect, it } from 'vitest'

import { AuthService } from './auth'
import { backupLocalRunDatabase } from './local-data'
import { createAgentApiServer, startAgentApiServer } from './server'
import type { StudentResumePdfCompiler } from './student-resume-http'
import {
  InMemoryStudentResumeDocumentStore,
  SqliteStudentResumeDocumentStore,
} from './student-resume-store'

const servers: Server[] = []
const authServices: AuthService[] = []
const directories: string[] = []
const SYNTHETIC_PDF = Buffer.from('%PDF-1.7\nsynthetic-preview\n%%EOF\n')

function commandAvailable(command: string, versionArgument: string): boolean {
  try {
    execFileSync(command, [versionArgument], {
      stdio: 'ignore',
      timeout: 10_000,
    })
    return true
  } catch {
    return false
  }
}

// Windows acceptance uses the project-provided compiler rather than probing
// an unrelated global MiKTeX installation and its machine-specific caches.
const NATIVE_TEST_COMPILER =
  process.platform === 'win32' ? 'tectonic' : 'xelatex'
const CAN_VERIFY_NATIVE_PDF =
  commandAvailable(NATIVE_TEST_COMPILER, '--version') &&
  commandAvailable('pdftotext', '-v') &&
  commandAvailable('pdfinfo', '-v')

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'student-resume-http-'))
  directories.push(directory)
  return directory
}

async function startServer(
  options: {
    auth?: {
      service: AuthService
      allowedOrigin: string
      secureCookies: boolean
    }
    pdfCompiler?: StudentResumePdfCompiler
    interviewLlm?: LlmClient | null
  } = {}
): Promise<string> {
  const server = createAgentApiServer({
    agent: new ResumeTailoringAgent(createOfflineLlmClient()),
    ...(options.auth ? { auth: options.auth } : {}),
    ...(!options.auth
      ? { studentResumeStore: new InMemoryStudentResumeDocumentStore() }
      : {}),
    studentResumeLlm: options.interviewLlm ?? null,
    ...(options.interviewLlm
      ? { runtime: { providerMode: 'model' as const } }
      : {}),
    studentResumePdfCompiler: options.pdfCompiler ?? {
      async compile(latex) {
        expect(latex).toContain('Student')
        return SYNTHETIC_PDF
      },
    },
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Server failed')
  return `http://127.0.0.1:${address.port}`
}

async function openAuthService(directory: string): Promise<AuthService> {
  const service = await AuthService.open({
    databasePath: join(directory, 'auth.sqlite'),
    credentialEncryptionKeys: [{ id: 'test', key: Buffer.alloc(32, 23) }],
    activeCredentialEncryptionKeyId: 'test',
    passwordScrypt: {
      cost: 2 ** 10,
      blockSize: 8,
      parallelization: 1,
      maxmem: 16 * 1024 * 1024,
    },
  })
  authServices.push(service)
  return service
}

afterEach(async () => {
  while (servers.length) {
    const server = servers.pop()
    if (server?.listening) {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
    }
  }
  while (authServices.length) authServices.pop()?.close()
  while (directories.length) {
    const directory = directories.pop()
    if (directory) await rm(directory, { recursive: true, force: true })
  }
})

describe('student resume HTTP lifecycle', () => {
  it('saves a blank local draft, persists revisions, and rejects stale writes', async () => {
    const baseUrl = await startServer()
    const path = `${baseUrl}/v1/resumes/current`
    const initial = await fetch(path)
    await expect(initial.json()).resolves.toMatchObject({ data: null })

    const blankDraft = createEmptyStudentResumeDraft()
    const created = await fetch(path, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft: blankDraft, expectedRevision: 0 }),
    })
    const document = (await created.json()) as {
      data?: { id?: string; revision?: number }
    }
    expect(created.status).toBe(200)
    expect(document.data).toMatchObject({
      revision: 1,
      draft: blankDraft,
    })

    const updatedDraft = {
      ...blankDraft,
      basics: { ...blankDraft.basics, name: 'Student' },
    }
    const updated = await fetch(path, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft: updatedDraft, expectedRevision: 1 }),
    })
    expect(updated.status).toBe(200)
    await expect(updated.json()).resolves.toMatchObject({
      data: {
        id: document.data?.id,
        revision: 2,
        createdAt: document.data?.createdAt,
        draft: updatedDraft,
      },
    })

    const stale = await fetch(path, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft: blankDraft, expectedRevision: 1 }),
    })
    expect(stale.status).toBe(409)
    await expect(stale.json()).resolves.toMatchObject({
      error: { code: 'student_resume_revision_conflict' },
    })
  })

  it('renders only the saved revision and returns preview/download metadata on the same PDF', async () => {
    const baseUrl = await startServer()
    const path = `${baseUrl}/v1/resumes/current`
    const blankDraft = createEmptyStudentResumeDraft()
    const create = await fetch(path, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft: blankDraft, expectedRevision: 0 }),
    })
    expect(create.status).toBe(200)
    const firstPdf = await fetch(`${path}/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision: 1 }),
    })
    expect(firstPdf.status).toBe(422)
    await expect(firstPdf.json()).resolves.toMatchObject({
      error: { code: 'student_resume_not_ready' },
    })

    const readyDraft = {
      ...blankDraft,
      basics: { ...blankDraft.basics, name: 'Student' },
    }
    const save = await fetch(path, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft: readyDraft, expectedRevision: 1 }),
    })
    expect(save.status).toBe(200)

    const stalePdf = await fetch(`${path}/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision: 1 }),
    })
    expect(stalePdf.status).toBe(409)

    const preview = await fetch(`${path}/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision: 2 }),
    })
    const pdf = Buffer.from(await preview.arrayBuffer())
    expect(preview.status).toBe(200)
    expect(preview.headers.get('Content-Type')).toBe('application/pdf')
    expect(preview.headers.get('X-Resume-Revision')).toBe('2')
    expect(preview.headers.get('X-Resume-Template')).toBe('campus-clean')
    expect(preview.headers.get('X-Resume-Sha256')).toBe(
      createHash('sha256').update(pdf).digest('hex')
    )
    expect(
      decodeURIComponent(preview.headers.get('X-Resume-Filename') ?? '')
    ).toBe('Student.pdf')
    expect(pdf).toEqual(SYNTHETIC_PDF)
  })

  it.skipIf(!CAN_VERIFY_NATIVE_PDF)(
    'renders and text-extracts a real A4 PDF from Chinese student content',
    async () => {
      const baseUrl = await startServer({
        pdfCompiler: new DefaultPdfCompiler({
          nativeCompiler: NATIVE_TEST_COMPILER,
        }),
      })
      const draft = createEmptyStudentResumeDraft()
      draft.basics.name = '应届测试候选人'
      draft.basics.headline = '软件开发实习生'
      draft.basics.email = 'student@example.invalid'
      draft.education = [
        {
          id: 'education-test',
          institution: '应届示例大学',
          url: '',
          degree: 'Bachelor',
          area: '计算机科学与技术',
          startDate: '2022-09-01',
          endDate: '2026-06-30',
          score: '',
          courses: '数据结构，操作系统',
          summary: '',
        },
      ]
      draft.projects = [
        {
          id: 'project-test',
          name: '课程项目',
          description: '校内课程实践',
          url: '',
          startDate: '2025-09-01',
          endDate: '2025-12-01',
          keywords: 'TypeScript, React',
          summary: '负责实现主要页面交互，并为关键功能补充基础测试。',
        },
      ]
      const path = `${baseUrl}/v1/resumes/current`
      const saved = await fetch(path, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draft, expectedRevision: 0 }),
      })
      expect(saved.status).toBe(200)
      const response = await fetch(`${path}/pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedRevision: 1 }),
      })
      const pdf = Buffer.from(await response.arrayBuffer())
      expect(response.status, pdf.toString('utf8')).toBe(200)
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
      expect(response.headers.get('X-Resume-Revision')).toBe('1')

      const artifactDirectory = join(process.cwd(), '.data')
      await mkdir(artifactDirectory, { recursive: true })
      const pdfPath = join(
        artifactDirectory,
        'student-resume-real-20261028.pdf'
      )
      await writeFile(pdfPath, pdf)
      const information = execFileSync('pdfinfo', [pdfPath], {
        encoding: 'utf8',
      })
      expect(information).toMatch(/Pages:\s+1/u)
      expect(information).toMatch(/A4/u)
    },
    120_000
  )

  it('limits parallel PDF compiler work and frees a slot after completion', async () => {
    let started = 0
    const resolvers: Array<(pdf: Buffer) => void> = []
    const compiler: StudentResumePdfCompiler = {
      async compile() {
        started += 1
        return await new Promise<Buffer>((resolve) => resolvers.push(resolve))
      },
    }
    const baseUrl = await startServer({ pdfCompiler: compiler })
    const path = `${baseUrl}/v1/resumes/current`
    const draft = {
      ...createEmptyStudentResumeDraft(),
      basics: {
        ...createEmptyStudentResumeDraft().basics,
        name: 'Student',
      },
    }
    await fetch(path, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft, expectedRevision: 0 }),
    })

    const render = () =>
      fetch(`${path}/pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedRevision: 1 }),
      })
    const first = render()
    const second = render()
    for (let attempt = 0; started < 2 && attempt < 100; attempt += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 5))
    }
    expect(started).toBe(2)
    const third = await render()
    expect(third.status).toBe(429)
    expect(third.headers.get('Retry-After')).toBe('2')
    for (const resolvePdf of resolvers) resolvePdf(SYNTHETIC_PDF)
    expect((await first).status).toBe(200)
    expect((await second).status).toBe(200)

    const next = render()
    for (let attempt = 0; started < 3 && attempt < 100; attempt += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 5))
    }
    expect(started).toBe(3)
    resolvers[2]?.(SYNTHETIC_PDF)
    expect((await next).status).toBe(200)
  })

  it('returns a guided question without a model and never saves AI candidates', async () => {
    const baseUrl = await startServer()
    const empty = createEmptyStudentResumeDraft()
    const response = await fetch(`${baseUrl}/v1/resumes/interview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: 'request-0001',
        draftRevision: 0,
        currentDraft: empty,
        message: '请帮我做一份简历',
        recentHistory: [],
      }),
    })
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      data: {
        mode: 'guided',
        requestId: 'request-0001',
        nextQuestion: { canSkip: true },
      },
    })
    await expect(
      (await fetch(`${baseUrl}/v1/resumes/current`)).json()
    ).resolves.toMatchObject({
      data: null,
    })
  })

  it('reports malformed interview model output as a retryable server error and keeps the draft', async () => {
    let modelCalls = 0
    const llm: LlmClient = {
      async completeJson<T>() {
        modelCalls += 1
        return {
          data: { reply: 'model response missing required fields' } as T,
          metadata: {
            provider: 'synthetic',
            model: 'test-model',
            durationMs: 1,
            attempt: 1,
          },
        }
      },
    }
    const baseUrl = await startServer({ interviewLlm: llm })
    const path = `${baseUrl}/v1/resumes/current`
    const draft = {
      ...createEmptyStudentResumeDraft(),
      basics: {
        ...createEmptyStudentResumeDraft().basics,
        name: 'Synthetic candidate',
      },
    }
    const save = await fetch(path, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft, expectedRevision: 0 }),
    })
    expect(save.status).toBe(200)

    const interview = await fetch(`${baseUrl}/v1/resumes/interview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: 'request-invalid-output',
        draftRevision: 1,
        currentDraft: draft,
        message: '我有一段课程项目经历',
        recentHistory: [],
      }),
    })
    expect(interview.status).toBe(502)
    const failure = (await interview.json()) as {
      error: { code: string; message: string }
    }
    expect(failure.error).toMatchObject({
      code: 'invalid_student_interview_output',
    })
    expect(failure.error.message).toContain('简历草稿没有变化')
    expect(failure.error.message).not.toContain('请求无效')
    expect(modelCalls).toBe(1)
    await expect((await fetch(path)).json()).resolves.toMatchObject({
      data: { revision: 1, draft },
    })
  })

  it('aborts the interview model request when the browser disconnects', async () => {
    let started = false
    let abortObserved = false
    let resolveAborted: (() => void) | undefined
    const aborted = new Promise<void>((resolve) => {
      resolveAborted = resolve
    })
    const llm: LlmClient = {
      async completeJson<T>(_request, options) {
        started = true
        return await new Promise((resolve) => {
          options?.signal?.addEventListener(
            'abort',
            () => {
              abortObserved = true
              resolveAborted?.()
              resolve({
                data: {
                  reply: '已取消',
                  proposals: [],
                  nextQuestion: null,
                  status: 'complete',
                } as T,
                metadata: {
                  provider: 'test',
                  model: 'test',
                  durationMs: 1,
                  attempt: 1,
                },
              })
            },
            { once: true }
          )
        })
      },
    }
    const baseUrl = await startServer({ interviewLlm: llm })
    const controller = new AbortController()
    const request = fetch(`${baseUrl}/v1/resumes/interview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        requestId: 'request-abort-1',
        draftRevision: 0,
        currentDraft: createEmptyStudentResumeDraft(),
        message: '我做过课程项目',
        recentHistory: [],
      }),
    }).catch(() => undefined)
    for (let attempt = 0; !started && attempt < 100; attempt += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 5))
    }
    expect(started).toBe(true)
    controller.abort()
    await request
    await Promise.race([
      aborted,
      new Promise<void>((_, reject) =>
        setTimeout(
          () => reject(new Error('interview abort was not observed')),
          1_000
        )
      ),
    ])
    expect(abortObserved).toBe(true)
  })

  it('isolates authenticated resumes and deletion by account, without touching the career profile', async () => {
    const directory = await temporaryDirectory()
    const service = await openAuthService(directory)
    const first = await service.register({
      email: 'student-one@example.invalid',
      password: 'synthetic secure password one',
    })
    const second = await service.register({
      email: 'student-two@example.invalid',
      password: 'synthetic secure password two',
    })
    const baseUrl = await startServer({
      auth: {
        service,
        allowedOrigin: 'http://localhost:3100',
        secureCookies: false,
      },
    })
    const path = `${baseUrl}/v1/resumes/current`
    const missing = await fetch(path)
    expect(missing.status).toBe(401)
    await service.putProfile(first.user.id, '{"resumeYaml":"preserved"}')

    const firstDraft = {
      ...createEmptyStudentResumeDraft(),
      basics: {
        ...createEmptyStudentResumeDraft().basics,
        name: 'First student',
      },
    }
    const save = await fetch(path, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `yamlresume_session=${first.token}`,
      },
      body: JSON.stringify({ draft: firstDraft, expectedRevision: 0 }),
    })
    expect(save.status).toBe(200)
    const secondDraft = {
      ...createEmptyStudentResumeDraft(),
      basics: {
        ...createEmptyStudentResumeDraft().basics,
        name: 'Second student',
      },
    }
    const secondSave = await fetch(path, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `yamlresume_session=${second.token}`,
      },
      body: JSON.stringify({ draft: secondDraft, expectedRevision: 0 }),
    })
    expect(secondSave.status).toBe(200)
    await expect(
      (
        await fetch(path, {
          headers: { Cookie: `yamlresume_session=${second.token}` },
        })
      ).json()
    ).resolves.toMatchObject({
      data: { revision: 1, draft: secondDraft },
    })
    const deletion = await fetch(path, {
      method: 'DELETE',
      headers: { Cookie: `yamlresume_session=${first.token}` },
    })
    expect(deletion.status).toBe(204)
    await expect(service.readProfile(first.user.id)).resolves.toMatchObject({
      payload: '{"resumeYaml":"preserved"}',
    })
    await expect(
      service.readStudentResumeDraft(first.user.id)
    ).resolves.toBeNull()
    await expect(
      service.readStudentResumeDraft(second.user.id)
    ).resolves.toMatchObject({
      payload: expect.stringContaining('Second student'),
    })
  })

  it('deletes the local document idempotently', async () => {
    const baseUrl = await startServer()
    const path = `${baseUrl}/v1/resumes/current`
    const draft = createEmptyStudentResumeDraft()
    await fetch(path, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft, expectedRevision: 0 }),
    })
    expect((await fetch(path, { method: 'DELETE' })).status).toBe(204)
    expect((await fetch(path, { method: 'DELETE' })).status).toBe(204)
    await expect((await fetch(path)).json()).resolves.toMatchObject({
      data: null,
    })
  })

  it('keeps an unauthenticated local draft after an API restart in a shared local-app database', async () => {
    const directory = await temporaryDirectory()
    const env = {
      RESUME_AGENT_AUTH_MODE: 'disabled',
      RESUME_AGENT_RUN_STORE: 'sqlite',
      RESUME_AGENT_RUN_DB_PATH: join(directory, 'local-app.sqlite'),
    }
    const first = await startAgentApiServer({
      agent: new ResumeTailoringAgent(createOfflineLlmClient()),
      env,
      port: 0,
      logger: () => undefined,
    })
    const draft = {
      ...createEmptyStudentResumeDraft(),
      basics: {
        ...createEmptyStudentResumeDraft().basics,
        name: 'Local student',
      },
    }
    const firstSave = await fetch(`${first.url}/v1/resumes/current`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft, expectedRevision: 0 }),
    })
    expect(firstSave.status).toBe(200)
    await first.close()

    const backupPath = join(directory, 'local-app.backup.sqlite')
    await backupLocalRunDatabase({
      sourcePath: env.RESUME_AGENT_RUN_DB_PATH,
      destinationPath: backupPath,
    })
    const backup = await SqliteStudentResumeDocumentStore.open(backupPath)
    await expect(backup.get('local')).resolves.toMatchObject({
      revision: 1,
      draft,
    })
    backup.close()

    const second = await startAgentApiServer({
      agent: new ResumeTailoringAgent(createOfflineLlmClient()),
      env,
      port: 0,
      logger: () => undefined,
    })
    try {
      await expect(
        (await fetch(`${second.url}/v1/resumes/current`)).json()
      ).resolves.toMatchObject({
        data: { revision: 1, draft },
      })
    } finally {
      await second.close()
    }
  })
})
