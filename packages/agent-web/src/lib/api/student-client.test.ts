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

import { Buffer } from 'node:buffer'
import { createHash, webcrypto } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import canonicalInspection from '../../../../../docs/examples/pdf-inspection-v1.json'
import { AgentApiClient } from './client'
import type {
  StudentResumeContinuation,
  StudentResumeDocument,
  StudentResumeDraft,
  StudentResumeInterviewRequest,
  StudentResumeSaveRequest,
} from './types'

const confirmedDraft: StudentResumeDraft = {
  schemaVersion: 1,
  template: 'campus-clean',
  basics: {
    name: '合成同学',
    email: '',
    phone: '',
    headline: '',
    url: '',
    location: '',
    summary: '',
  },
  education: [],
  internships: [],
  projects: [],
  campusActivities: [],
  awards: [],
  skills: [],
}

const continuation: StudentResumeContinuation = {
  id: 'continuation-server-001',
  requestId: 'compose-server-001',
  confirmationId: 'confirmation-facts-001',
  sourceRequestId: 'collect-facts-001',
  documentId: 'document-synthetic-001',
  draftRevision: 4,
  draftFingerprint: 'a'.repeat(64),
  status: 'ready',
}

function setup(response: () => Promise<Response>) {
  const fetchImpl = vi.fn((_url: string, _init?: RequestInit) => response())
  return {
    fetchImpl,
    client: new AgentApiClient({
      baseUrl: '/api',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    }),
  }
}

function pdfResponse(revision = '3', body = '%PDF-1.7\nexample'): Response {
  return new Response(body, {
    headers: {
      'Content-Type': 'application/pdf',
      'X-Resume-Revision': revision,
      'X-Resume-Template': 'campus-clean',
      'X-Resume-Sha256': createHash('sha256').update(body).digest('hex'),
      'X-Resume-Filename': encodeURIComponent('同学-简历.pdf'),
    },
  })
}

function inspectionFor(response: Response): Record<string, unknown> {
  return {
    ...canonicalInspection,
    revision: Number(response.headers.get('X-Resume-Revision')),
    template: response.headers.get('X-Resume-Template'),
    pdfSha256: response.headers.get('X-Resume-Sha256'),
  }
}

function withInspection(
  response: Response,
  value: unknown = inspectionFor(response)
): Response {
  response.headers.set(
    'X-Resume-Inspection',
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
  )
  return response
}

beforeEach(() => vi.stubGlobal('crypto', webcrypto))
afterEach(() => vi.unstubAllGlobals())

describe('student resume transport', () => {
  it.each(['compose', 'accept_professional', 'save_facts'] as const)(
    'sends a stable %s confirmation and retains the direct document receipt',
    async (kind) => {
      const payload: StudentResumeSaveRequest = {
        draft: confirmedDraft,
        expectedRevision: 3,
        followUp: {
          kind,
          sourceRequestId: continuation.sourceRequestId,
          expectedTaskId: 'task-synthetic-001',
          expectedTaskRevision: 8,
          expectedDocumentId: continuation.documentId,
          confirmationId: continuation.confirmationId,
        },
      }
      const document: StudentResumeDocument = {
        id: continuation.documentId,
        revision: continuation.draftRevision,
        createdAt: '2026-11-14T12:00:00.000Z',
        updatedAt: '2026-11-14T12:05:00.000Z',
        draft: confirmedDraft,
        metadata: {
          stage:
            kind === 'accept_professional' ? 'professional' : 'facts_confirmed',
        },
        continuation: kind === 'compose' ? continuation : null,
      }
      const { client, fetchImpl } = setup(async () =>
        Response.json({ data: document })
      )
      const result = await client.saveCurrentStudentResume(payload)
      expect(result).toMatchObject({ kind: 'ok', data: document })
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      expect(fetchImpl).toHaveBeenCalledWith(
        '/api/v1/resumes/current',
        expect.objectContaining({
          method: 'PUT',
          credentials: 'include',
          body: JSON.stringify(payload),
        })
      )
    }
  )

  it.each([409, 503])(
    'retains a failed confirmation (%s) without dispatching a follow-up request',
    async (status) => {
      const { client, fetchImpl } = setup(async () =>
        Response.json(
          { error: { code: 'student_task_conflict', message: '请同步后继续' } },
          { status }
        )
      )
      expect(
        await client.saveCurrentStudentResume({
          draft: confirmedDraft,
          expectedRevision: 3,
          followUp: {
            kind: 'compose',
            sourceRequestId: continuation.sourceRequestId,
            expectedTaskId: 'task-synthetic-001',
            expectedTaskRevision: 8,
            expectedDocumentId: continuation.documentId,
            confirmationId: continuation.confirmationId,
          },
        })
      ).toMatchObject({
        kind: 'error',
        error: { code: 'student_task_conflict', status },
      })
      expect(fetchImpl).toHaveBeenCalledTimes(1)
    }
  )

  it.each([
    'ready',
    'running',
    'needs_review',
    'needs_input',
    'completed',
    'interrupted',
    'unknown',
    'stale',
    'blocked',
  ] satisfies StudentResumeContinuation['status'][])(
    'restores the %s continuation with only a read request',
    async (status) => {
      const persisted = { ...continuation, status }
      const { client, fetchImpl } = setup(async () =>
        Response.json({
          data: {
            taskId: 'task-synthetic-001',
            revision: 9,
            draftRevision: 4,
            draftFingerprint: continuation.draftFingerprint,
            goal: '整理简历',
            history: [],
            response: null,
            status: status === 'running' ? 'running' : 'idle',
            continuation: persisted,
            materials: [],
            stale: false,
            createdAt: '2026-11-14T12:00:00.000Z',
            updatedAt: '2026-11-14T12:05:00.000Z',
          },
        })
      )
      expect(await client.getStudentResumeTask()).toMatchObject({
        kind: 'ok',
        data: { continuation: persisted },
      })
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ method: 'GET' })
      expect(fetchImpl.mock.calls[0]?.[1]?.body).toBeUndefined()
    }
  )

  it('claims the persisted continuation using the server request ID and retains candidate provenance', async () => {
    const payload: StudentResumeInterviewRequest = {
      requestId: continuation.requestId,
      continuationId: continuation.id,
      intent: 'compose',
      draftRevision: continuation.draftRevision,
      currentDraft: confirmedDraft,
      message: '请根据我已确认的经历整理一份专业简历，保留事实，不新增成果。',
      recentHistory: [],
    }
    const { client, fetchImpl } = setup(async () =>
      Response.json({
        data: {
          mode: 'model',
          requestId: continuation.requestId,
          draftRevision: continuation.draftRevision,
          candidateOperation: 'compose_resume',
          candidates: [],
          reply: '请核对文案',
          nextQuestion: null,
          status: 'complete',
          warnings: [],
        },
      })
    )
    expect(await client.interviewStudentResume(payload)).toMatchObject({
      kind: 'ok',
      data: {
        requestId: continuation.requestId,
        candidateOperation: 'compose_resume',
      },
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/v1/resumes/interview',
      expect.objectContaining({ method: 'POST', body: JSON.stringify(payload) })
    )
  })

  it('aborts an in-flight confirmation save without treating cancellation as a saved receipt', async () => {
    let requestSignal: AbortSignal | null | undefined
    let rejectRequest: ((reason: Error) => void) | undefined
    const fetchImpl = vi.fn((_url: string, init?: RequestInit) => {
      requestSignal = init?.signal
      return new Promise<Response>((_resolve, reject) => {
        rejectRequest = reject
      })
    })
    const client = new AgentApiClient({
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    const controller = new AbortController()
    const pending = client.saveCurrentStudentResume(
      {
        expectedRevision: 0,
        draft: confirmedDraft,
      },
      { signal: controller.signal }
    )
    controller.abort()
    const wasAborted = requestSignal?.aborted
    rejectRequest?.(new DOMException('Aborted', 'AbortError'))
    expect(await pending).toMatchObject({
      kind: 'error',
      error: { code: 'cancelled' },
    })
    expect(wasAborted).toBe(true)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('aborts an interview fetch when the user stops the conversation request', async () => {
    let requestSignal: AbortSignal | null | undefined
    let rejectRequest: ((reason: Error) => void) | undefined
    const fetchImpl = vi.fn((_url: string, init?: RequestInit) => {
      requestSignal = init?.signal
      return new Promise<Response>((_resolve, reject) => {
        rejectRequest = reject
      })
    })
    const client = new AgentApiClient({
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    const controller = new AbortController()
    const request: StudentResumeInterviewRequest = {
      requestId: 'interview-cancel-test',
      draftRevision: 0,
      currentDraft: {
        schemaVersion: 1,
        template: 'campus-clean',
        basics: {
          name: '',
          email: '',
          phone: '',
          headline: '',
          url: '',
          location: '',
          summary: '',
        },
        education: [],
        internships: [],
        projects: [],
        campusActivities: [],
        awards: [],
        skills: [],
      },
      message: '先帮我梳理经历',
      recentHistory: [],
    }
    const pending = client.interviewStudentResume(request, {
      signal: controller.signal,
    })
    controller.abort()
    const wasAborted = requestSignal?.aborted
    rejectRequest?.(new DOMException('Aborted', 'AbortError'))
    const result = await pending
    expect(wasAborted).toBe(true)
    expect(result).toMatchObject({
      kind: 'error',
      error: { code: 'cancelled' },
    })
  })
  it('returns a safe failure if a JSON response disconnects after its headers', async () => {
    const response = new Response('')
    vi.spyOn(response, 'text').mockRejectedValue(
      new Error('private reply fragment')
    )
    const { client } = setup(async () => response)
    const result = await client.getCurrentStudentResume()
    expect(result).toMatchObject({
      kind: 'error',
      error: { code: 'network_error' },
    })
    expect(JSON.stringify(result)).not.toContain('private reply fragment')
  })
  it('deletes only the current resume and accepts an empty confirmation response', async () => {
    const { client, fetchImpl } = setup(
      async () => new Response(null, { status: 204 })
    )
    expect(await client.deleteCurrentStudentResume()).toMatchObject({
      kind: 'ok',
      data: null,
    })
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/v1/resumes/current',
      expect.objectContaining({ method: 'DELETE' })
    )
  })
  it('represents an empty account as an empty document without creating a Run', async () => {
    const { client, fetchImpl } = setup(async () =>
      Response.json({ data: null })
    )
    expect(await client.getCurrentStudentResume()).toMatchObject({
      kind: 'ok',
      data: null,
    })
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/v1/resumes/current',
      expect.objectContaining({ method: 'GET', credentials: 'include' })
    )
  })

  it('preserves conflict status and field guidance instead of reporting a saved draft', async () => {
    const { client } = setup(async () =>
      Response.json(
        {
          error: { code: 'student_resume_conflict', message: '请重新加载' },
        },
        { status: 409 }
      )
    )
    expect(
      await client.renderCurrentStudentResumePdf({ expectedRevision: 3 })
    ).toMatchObject({
      kind: 'error',
      error: { code: 'student_resume_conflict', status: 409 },
    })
  })

  it('keeps the same PDF bytes and version metadata for preview and download', async () => {
    const { client, fetchImpl } = setup(async () => pdfResponse())
    const result = await client.renderCurrentStudentResumePdf({
      expectedRevision: 3,
    })
    expect(result).toMatchObject({
      kind: 'ok',
      data: {
        revision: 3,
        template: 'campus-clean',
        filename: '同学-简历.pdf',
        integrity: 'verified',
      },
    })
    if (result.kind !== 'ok') throw new Error('Expected PDF')
    expect(result.data.blob.size).toBe('%PDF-1.7\nexample'.length)
    expect(result.data.blob.type).toBe('application/pdf')
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/v1/resumes/current/pdf',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ expectedRevision: 3 }),
      })
    )
  })

  it('accepts the inspection only with verified actual bytes and matching metadata', async () => {
    const response = withInspection(pdfResponse())
    const expected = inspectionFor(response)
    const { client } = setup(async () => response)
    expect(
      await client.renderCurrentStudentResumePdf({ expectedRevision: 3 })
    ).toMatchObject({
      kind: 'ok',
      data: { integrity: 'verified', inspection: expected },
    })
  })

  it('rejects a body whose signature is valid but actual hash differs', async () => {
    const response = pdfResponse('3', '%PDF-1.7\naltered payload')
    response.headers.set(
      'X-Resume-Sha256',
      createHash('sha256').update('%PDF-1.7\noriginal payload').digest('hex')
    )
    const { client } = setup(async () => response)
    expect(
      await client.renderCurrentStudentResumePdf({ expectedRevision: 3 })
    ).toMatchObject({
      kind: 'error',
      error: { code: 'invalid_response' },
    })
  })

  it.each([
    'missing',
    'bad_encoding',
    'too_large',
    'wrong_revision',
    'wrong_template',
    'wrong_hash',
    'future_version',
    'unknown_code',
  ] as const)(
    'keeps a valid PDF downloadable but drops a %s inspection',
    async (kind) => {
      const response = pdfResponse()
      const report = inspectionFor(response)
      if (kind === 'wrong_revision') report.revision = 4
      if (kind === 'wrong_template') report.template = 'creative-sidebar'
      if (kind === 'wrong_hash') report.pdfSha256 = 'b'.repeat(64)
      if (kind === 'future_version') report.inspectionVersion = 'pdf-text-v2'
      if (kind === 'unknown_code')
        report.checks = [
          { id: 'page_count', status: 'passed', code: 'new_check' },
        ]
      if (kind !== 'missing') withInspection(response, report)
      if (kind === 'bad_encoding')
        response.headers.set('X-Resume-Inspection', 'not*base64')
      if (kind === 'too_large')
        response.headers.set('X-Resume-Inspection', 'x'.repeat(4097))
      const { client } = setup(async () => response)
      const result = await client.renderCurrentStudentResumePdf({
        expectedRevision: 3,
      })
      expect(result.kind).toBe('ok')
      if (result.kind !== 'ok') throw new Error('Expected valid PDF')
      expect(result.data.integrity).toBe('verified')
      expect(result.data.inspection).toBeUndefined()
      expect(result.data.blob.type).toBe('application/pdf')
    }
  )

  it.each(['missing', 'failure'] as const)(
    'does not claim byte verification or inspection with %s WebCrypto',
    async (mode) => {
      vi.stubGlobal(
        'crypto',
        mode === 'missing'
          ? undefined
          : {
              subtle: {
                digest: vi
                  .fn()
                  .mockRejectedValue(new Error('private browser detail')),
              },
            }
      )
      const { client } = setup(async () => withInspection(pdfResponse()))
      const result = await client.renderCurrentStudentResumePdf({
        expectedRevision: 3,
      })
      expect(result.kind).toBe('ok')
      if (result.kind !== 'ok') throw new Error('Expected valid unverified PDF')
      expect(result.data.integrity).toBe('not_verified')
      expect(result.data.inspection).toBeUndefined()
      expect(result.data.blob.type).toBe('application/pdf')
      expect(JSON.stringify(result)).not.toContain('private browser detail')
    }
  )

  it('rejects oversized PDF bodies and preserves safe disconnection classification', async () => {
    const oversized = pdfResponse()
    oversized.headers.set('Content-Length', String(12 * 1024 * 1024 + 1))
    const { client: tooLarge } = setup(async () => oversized)
    expect(
      await tooLarge.renderCurrentStudentResumePdf({ expectedRevision: 3 })
    ).toMatchObject({ kind: 'error', error: { code: 'invalid_response' } })
    const broken = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new Error('private network fragment'))
        },
      }),
      { headers: pdfResponse().headers }
    )
    const { client: interrupted } = setup(async () => broken)
    const result = await interrupted.renderCurrentStudentResumePdf({
      expectedRevision: 3,
    })
    expect(result).toMatchObject({
      kind: 'error',
      error: { code: 'network_error' },
    })
    expect(JSON.stringify(result)).not.toContain('private network fragment')
  })

  it.each([
    'executive-serif',
    'creative-sidebar',
    'technical-compact',
    'editorial-modern',
  ])('accepts the version-bound PDF for the %s layout', async (template) => {
    const { client } = setup(async () => {
      const response = pdfResponse()
      response.headers.set('X-Resume-Template', template)
      return response
    })
    expect(
      await client.renderCurrentStudentResumePdf({ expectedRevision: 3 })
    ).toMatchObject({
      kind: 'ok',
      data: { template, revision: 3 },
    })
  })

  it('uploads materials and metadata without serializing draft facts or setting a multipart boundary', async () => {
    const { client, fetchImpl } = setup(async () =>
      Response.json({
        data: {
          requestId: 'upload-user-materials',
          draftRevision: 0,
          materials: [],
        },
      })
    )
    const file = new File(['# 合成经历'], '经历.md', { type: 'text/markdown' })
    await client.importStudentResumeMaterials(
      {
        requestId: 'upload-user-materials',
        draftRevision: 0,
        message: '',
        recentHistory: [],
      },
      [file]
    )
    const init = fetchImpl.mock.calls[0]?.[1] as RequestInit
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/v1/resumes/materials',
      expect.objectContaining({ method: 'POST', credentials: 'include' })
    )
    expect(init.body).toBeInstanceOf(FormData)
    const form = init.body as FormData
    expect(form.get('requestId')).toBe('upload-user-materials')
    expect(form.get('draftRevision')).toBe('0')
    expect(form.get('currentDraft')).toBeNull()
    expect(form.getAll('files')).toHaveLength(1)
    expect(
      (init.headers as Record<string, string>)['Content-Type']
    ).toBeUndefined()
  })

  it('recovers the owner resume task using a read-only request', async () => {
    const { client, fetchImpl } = setup(async () =>
      Response.json({ data: null })
    )
    expect(await client.getStudentResumeTask()).toMatchObject({
      kind: 'ok',
      data: null,
    })
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/v1/resumes/task',
      expect.objectContaining({ method: 'GET', credentials: 'include' })
    )
    expect(fetchImpl.mock.calls[0]?.[1]?.body).toBeUndefined()
  })

  it('rejects a PDF for a different revision', async () => {
    const { client } = setup(async () => pdfResponse('2'))
    expect(
      await client.renderCurrentStudentResumePdf({ expectedRevision: 3 })
    ).toMatchObject({
      kind: 'error',
      error: { code: 'invalid_response' },
    })
  })

  it('rejects mislabeled HTML instead of downloading it as PDF', async () => {
    const { client } = setup(async () => pdfResponse('3', '<html>error</html>'))
    expect(
      await client.renderCurrentStudentResumePdf({ expectedRevision: 3 })
    ).toMatchObject({
      kind: 'error',
      error: { code: 'invalid_response' },
    })
  })
})
