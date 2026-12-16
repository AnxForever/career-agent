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

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

import { API_ROUTES } from './server'

type OpenApiSchema = {
  $ref?: string
  type?: string
  additionalProperties?: boolean
  readOnly?: boolean
  format?: string
  pattern?: string
  description?: string
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
  minItems?: number
  maxItems?: number
  const?: string
  enum?: string[]
  required?: string[]
  properties?: Record<string, OpenApiSchema>
  items?: OpenApiSchema
  allOf?: OpenApiSchema[]
  anyOf?: OpenApiSchema[]
  oneOf?: OpenApiSchema[]
}

type OpenApiResponse = {
  $ref?: string
  description?: string
  headers?: Record<string, unknown>
  content?: Record<string, { schema?: OpenApiSchema }>
}

type OpenApiOperation = {
  operationId?: string
  summary?: string
  description?: string
  security?: Array<Record<string, unknown>>
  requestBody?: {
    content?: Record<string, { schema?: OpenApiSchema }>
  }
  responses?: Record<string, OpenApiResponse>
}

type JobOpenApiDocument = {
  paths?: Record<string, Record<string, OpenApiOperation>>
  components?: {
    responses?: Record<string, OpenApiResponse>
    schemas?: Record<string, OpenApiSchema>
  }
}

describe('OpenAPI contract', () => {
  it('keeps student template IDs aligned across saved drafts, recommendations and capabilities', async () => {
    const path = join(process.cwd(), '../../docs/api/resume-agent.openapi.yaml')
    const document = parse(await readFile(path, 'utf8')) as JobOpenApiDocument
    const schemas = document.components?.schemas
    const enums = [
      schemas?.StudentResumeDraft?.properties?.template?.enum,
      schemas?.StudentResumeAgentResult?.properties?.styleRecommendation
        ?.properties?.template?.enum,
      schemas?.Capabilities?.properties?.output?.properties
        ?.studentResumeTemplates?.items?.properties?.id?.enum,
    ]
    for (const templateIds of enums) {
      expect(templateIds).toEqual(
        expect.arrayContaining(['rr-bronzor', 'rr-leafish', 'rr-pikachu'])
      )
      expect(new Set(templateIds).size).toBe(10)
    }
    expect(enums[0]).toEqual(enums[1])
    expect(enums[1]).toEqual(enums[2])
  })

  it('documents every registered HTTP route', async () => {
    const path = join(process.cwd(), '../../docs/api/resume-agent.openapi.yaml')
    const document = parse(await readFile(path, 'utf8')) as {
      openapi?: string
      paths?: Record<string, Record<string, unknown>>
    }

    expect(document.openapi).toBe('3.1.0')
    for (const route of API_ROUTES) {
      expect(document.paths?.[route.path]?.[route.method]).toBeDefined()
    }
  })

  it('documents the frontend-critical result fields', async () => {
    const path = join(process.cwd(), '../../docs/api/resume-agent.openapi.yaml')
    const document = parse(await readFile(path, 'utf8')) as {
      components?: { schemas?: Record<string, unknown> }
    }
    const schemas = document.components?.schemas ?? {}

    expect(schemas.TailorResumeResult).toBeDefined()
    expect(schemas.OutputArtifact).toBeDefined()
    expect(schemas.RenderedVariant).toBeDefined()
    expect(schemas.TailorResumeMultipartRequest).toBeDefined()
    expect(schemas.ResumeAgentRun).toBeDefined()
    expect(schemas.InteractionRequest).toBeDefined()
    expect(schemas.InteractionAnswer).toBeDefined()
  })

  it('documents the student resume draft, interview and PDF contracts', async () => {
    const path = join(process.cwd(), '../../docs/api/resume-agent.openapi.yaml')
    const document = parse(await readFile(path, 'utf8')) as {
      paths?: Record<
        string,
        Record<
          string,
          {
            operationId?: string
            requestBody?: {
              content?: {
                'application/json'?: { schema?: { $ref?: string } }
              }
            }
            responses?: Record<string, unknown>
          }
        >
      >
      components?: {
        schemas?: Record<string, { properties?: Record<string, unknown> }>
      }
    }
    const current = document.paths?.['/v1/resumes/current']
    const pdf = document.paths?.['/v1/resumes/current/pdf']?.post
    const interview = document.paths?.['/v1/resumes/interview']?.post

    expect(current?.get?.operationId).toBe('getCurrentStudentResume')
    expect(current?.put?.operationId).toBe('saveCurrentStudentResume')
    expect(current?.delete?.operationId).toBe('deleteCurrentStudentResume')
    expect(current?.put?.responses?.['409']).toBeDefined()
    expect(pdf?.operationId).toBe('renderCurrentStudentResumePdf')
    expect(pdf?.responses?.['200']).toBeDefined()
    expect(
      interview?.requestBody?.content?.['application/json']?.schema
    ).toEqual({
      $ref: '#/components/schemas/StudentResumeInterviewRequest',
    })
    expect(
      document.components?.schemas?.StudentResumeDocument?.properties?.draft
    ).toEqual({ $ref: '#/components/schemas/StudentResumeDraft' })
  })

  it('documents explicit atomic candidate confirmation without changing the save envelope', async () => {
    const path = join(process.cwd(), '../../docs/api/resume-agent.openapi.yaml')
    const document = parse(await readFile(path, 'utf8')) as JobOpenApiDocument
    const schemas = document.components?.schemas
    const save = document.paths?.['/v1/resumes/current']?.put
    const followUp = schemas?.StudentResumeConfirmationFollowUp

    expect(schemas?.SaveStudentResumeRequest?.required).toEqual([
      'draft',
      'expectedRevision',
    ])
    expect(schemas?.SaveStudentResumeRequest?.properties?.followUp).toEqual({
      $ref: '#/components/schemas/StudentResumeConfirmationFollowUp',
    })
    expect(followUp?.additionalProperties).toBe(false)
    expect(followUp?.required).toEqual([
      'kind',
      'sourceRequestId',
      'expectedTaskId',
      'expectedTaskRevision',
      'expectedDocumentId',
      'confirmationId',
    ])
    expect(followUp?.properties?.kind?.enum).toEqual([
      'compose',
      'accept_professional',
      'save_facts',
    ])
    expect(followUp?.properties?.expectedTaskRevision?.minimum).toBe(1)
    expect(followUp?.properties?.expectedDocumentId?.oneOf).toEqual([
      { type: 'string', minLength: 1, maxLength: 128 },
      { type: 'null' },
    ])
    expect(followUp?.properties?.confirmationId?.pattern).toBe(
      '^[A-Za-z0-9:_-]{8,64}$'
    )
    expect(followUp?.properties?.candidateOperation).toBeUndefined()
    expect(save?.description).toContain('one transaction')
    expect(save?.description).toContain(
      'exactly applying all persisted candidates'
    )
    expect(
      save?.responses?.['200']?.content?.['application/json']?.schema
        ?.allOf?.[1]?.properties?.data?.$ref
    ).toBe('#/components/schemas/StudentResumeDocument')
    expect(save?.responses?.['413']?.description).toContain(
      'student_confirmation_limit'
    )
    expect(save?.responses?.['503']?.description).toContain(
      'student_confirmation_unsupported'
    )
    expect(
      schemas?.ErrorEnvelope?.properties?.error?.properties?.code?.enum
    ).toEqual(
      expect.arrayContaining([
        'student_confirmation_conflict',
        'student_confirmation_source_invalid',
        'student_confirmation_target_invalid',
        'student_confirmation_limit',
        'student_confirmation_unsupported',
        'student_confirmation_unavailable',
      ])
    )
  })

  it('documents resumable continuation identity and conservative recovery on documents and tasks', async () => {
    const path = join(process.cwd(), '../../docs/api/resume-agent.openapi.yaml')
    const document = parse(await readFile(path, 'utf8')) as JobOpenApiDocument
    const schemas = document.components?.schemas
    const continuation = schemas?.StudentResumeContinuation
    const nullableContinuation = [
      { $ref: '#/components/schemas/StudentResumeContinuation' },
      { type: 'null' },
    ]

    expect(schemas?.StudentResumeDocument?.required).not.toContain('metadata')
    expect(schemas?.StudentResumeDocument?.properties?.metadata?.$ref).toBe(
      '#/components/schemas/StudentResumeDocumentMetadata'
    )
    expect(
      schemas?.StudentResumeDocumentMetadata?.properties?.stage?.enum
    ).toEqual(['draft', 'facts_confirmed', 'professional'])
    for (const schema of [
      schemas?.StudentResumeDocument,
      schemas?.StudentResumeTaskView,
    ]) {
      expect(schema?.properties?.continuation?.oneOf).toEqual(
        nullableContinuation
      )
      expect(schema?.required).not.toContain('continuation')
    }
    expect(schemas?.StudentResumeTaskView?.required).toEqual(
      expect.arrayContaining(['taskId', 'revision'])
    )
    expect(continuation?.additionalProperties).toBe(false)
    expect(continuation?.required).toEqual([
      'id',
      'requestId',
      'confirmationId',
      'sourceRequestId',
      'documentId',
      'draftRevision',
      'draftFingerprint',
      'status',
    ])
    expect(continuation?.properties?.status?.enum).toEqual([
      'ready',
      'running',
      'needs_review',
      'needs_input',
      'completed',
      'interrupted',
      'unknown',
      'stale',
      'blocked',
    ])
    expect(continuation?.properties?.requestId?.pattern).toBe(
      '^[A-Za-z0-9:_-]{8,64}$'
    )
    expect(continuation?.properties?.draftFingerprint?.pattern).toBe(
      '^[a-f0-9]{64}$'
    )
    expect(document.paths?.['/v1/resumes/task']?.get?.description).toMatch(
      /never\s+dispatches model work/u
    )
  })

  it('documents continuation requests and server-owned candidate provenance separately', async () => {
    const path = join(process.cwd(), '../../docs/api/resume-agent.openapi.yaml')
    const document = parse(await readFile(path, 'utf8')) as JobOpenApiDocument
    const schemas = document.components?.schemas
    const request = schemas?.StudentResumeInterviewRequest
    const response = schemas?.StudentResumeInterviewResponse
    const operation = response?.properties?.candidateOperation

    expect(request?.properties?.continuationId).toMatchObject({
      type: 'string',
      minLength: 1,
      maxLength: 128,
    })
    expect(request?.required).not.toContain('continuationId')
    expect(request?.properties?.candidateOperation).toBeUndefined()
    expect(operation).toMatchObject({
      type: 'string',
      readOnly: true,
      enum: ['collect_facts', 'compose_resume'],
    })
    expect(response?.required).not.toContain('candidateOperation')
    expect(operation?.description).toContain('does not verify factual truth')
    expect(operation?.description).toContain('absent for legacy responses')
    const description =
      document.paths?.['/v1/resumes/interview']?.post?.description
    expect(description).toContain('same requestId')
    expect(description).toContain(
      '请根据我已确认的经历整理一份专业简历，保留事实，不新增成果。'
    )
    expect(description).toContain('unknown outcome')
    expect(description).toContain('explicit new user action')
    expect(
      schemas?.ErrorEnvelope?.properties?.error?.properties?.code?.enum
    ).toEqual(
      expect.arrayContaining([
        'student_task_conflict',
        'student_task_busy',
        'student_task_idempotency_conflict',
        'student_task_retry_required',
      ])
    )
  })

  it('keeps project description clear distinct from nonempty legacy field suggestions', async () => {
    const path = join(process.cwd(), '../../docs/api/resume-agent.openapi.yaml')
    const document = parse(await readFile(path, 'utf8')) as JobOpenApiDocument
    const schemas = document.components?.schemas
    const field = schemas?.StudentResumeInterviewFieldSuggestion
    expect(field?.oneOf).toHaveLength(2)
    const set = field?.oneOf?.[0]
    const clear = field?.oneOf?.[1]
    expect(set?.additionalProperties).toBe(false)
    expect(set?.required).toEqual(['field', 'value', 'source'])
    expect(set?.properties?.operation).toBeUndefined()
    expect(set?.properties?.value).toMatchObject({
      type: 'string',
      minLength: 1,
      maxLength: 4000,
      pattern: '\\S',
    })
    expect(clear?.additionalProperties).toBe(false)
    expect(clear?.required).toEqual(['operation', 'field', 'value', 'source'])
    expect(clear?.properties?.operation).toEqual({
      type: 'string',
      const: 'clear',
    })
    expect(clear?.properties?.field).toEqual({
      type: 'string',
      const: 'description',
    })
    expect(clear?.properties?.value).toEqual({ type: 'string', const: '' })
    const sourceRef = {
      $ref: '#/components/schemas/StudentResumeInterviewFieldSource',
    }
    expect(set?.properties?.source).toEqual(sourceRef)
    expect(clear?.properties?.source).toEqual(sourceRef)
    expect(schemas?.StudentResumeInterviewFieldSource).toMatchObject({
      additionalProperties: false,
      required: ['messageId', 'quote'],
      properties: {
        messageId: { type: 'string', minLength: 1, maxLength: 128 },
        quote: {
          type: 'string',
          minLength: 1,
          maxLength: 1000,
          pattern: '\\S',
        },
      },
    })
    const candidate = schemas?.StudentResumeInterviewCandidate
    expect(candidate?.properties?.fields?.items).toEqual({
      $ref: '#/components/schemas/StudentResumeInterviewFieldSuggestion',
    })
    expect(candidate?.description).toContain('collection=projects')
    expect(candidate?.description).toContain('isNewEntry=false')
    expect(candidate?.description).toContain('same candidate')
    expect(candidate?.description).toContain('nonempty summary set')
    expect(candidate?.description).toContain('unchanged')
    expect(candidate?.description).toContain('description key')
    const response = schemas?.StudentResumeInterviewResponse
    expect(response?.description).toContain('mode=model')
    expect(response?.description).toContain('candidateOperation=compose_resume')
    expect(response?.description).toContain('legacy')
    const confirmation = schemas?.StudentResumeConfirmationFollowUp
    expect(confirmation?.description).toContain('accept_professional')
    expect(confirmation?.description).toContain('save_facts')
    expect(confirmation?.description).toContain('server-persisted response')
    expect(confirmation?.description).toContain('client')
  })

  it('documents owner-scoped job CRUD with stable IDs and revision checks', async () => {
    const path = join(process.cwd(), '../../docs/api/resume-agent.openapi.yaml')
    const document = parse(await readFile(path, 'utf8')) as JobOpenApiDocument
    const jobs = document.paths?.['/v1/jobs']
    const job = document.paths?.['/v1/jobs/{id}']
    const list = jobs?.get
    const create = jobs?.post
    const get = job?.get
    const update = job?.put
    const remove = job?.delete
    const schemas = document.components?.schemas
    const fields = schemas?.JobFields
    const record = schemas?.JobRecord
    const runSummary = schemas?.JobRunSummary

    for (const operation of [list, create, get, update, remove]) {
      expect(operation?.security).toEqual([{ sessionCookie: [] }])
    }
    expect(list?.operationId).toBe('listJobs')
    expect(
      list?.responses?.['200']?.content?.['application/json']?.schema
        ?.allOf?.[1]?.properties?.data?.$ref
    ).toBe('#/components/schemas/JobListResponse')
    expect(create?.operationId).toBe('createJob')
    expect(create?.requestBody?.content?.['application/json']?.schema).toEqual({
      $ref: '#/components/schemas/CreateJobRequest',
    })
    expect(create?.description).toContain('identical JobFields')
    expect(create?.responses?.['201']).toBeDefined()
    expect(create?.responses?.['409']).toBeDefined()
    expect(
      create?.responses?.['201']?.content?.['application/json']?.schema
        ?.allOf?.[1]?.properties?.data?.properties?.job?.$ref
    ).toBe('#/components/schemas/JobRecord')
    expect(update?.operationId).toBe('updateJob')
    expect(update?.summary).toContain('owned by the current user')
    expect(update?.requestBody?.content?.['application/json']?.schema).toEqual({
      $ref: '#/components/schemas/UpdateJobRequest',
    })
    expect(
      update?.responses?.['200']?.content?.['application/json']?.schema
        ?.allOf?.[1]?.properties?.data?.properties?.job?.$ref
    ).toBe('#/components/schemas/JobRecord')
    expect(update?.responses?.['409']).toBeDefined()
    expect(remove?.operationId).toBe('deleteJob')
    expect(remove?.summary).toContain('owned by the current user')
    expect(remove?.requestBody?.content?.['application/json']?.schema).toEqual({
      $ref: '#/components/schemas/DeleteJobRequest',
    })
    expect(remove?.responses?.['409']).toBeDefined()
    expect(schemas?.CreateJobRequest?.required).toEqual(['id', 'job'])
    expect(schemas?.CreateJobRequest?.properties?.id?.format).toBe('uuid')
    expect(
      get?.responses?.['200']?.content?.['application/json']?.schema?.allOf?.[1]
        ?.properties?.data?.properties?.job?.$ref
    ).toBe('#/components/schemas/JobRecord')
    expect(schemas?.UpdateJobRequest?.required).toEqual([
      'expectedRevision',
      'job',
    ])
    expect(
      schemas?.UpdateJobRequest?.properties?.expectedRevision?.minimum
    ).toBe(1)
    expect(schemas?.DeleteJobRequest?.required).toEqual(['expectedRevision'])
    expect(fields?.required).toEqual(['title', 'jobDescription'])
    expect(fields?.properties?.title).toMatchObject({
      type: 'string',
      minLength: 1,
      maxLength: 200,
    })
    expect(fields?.properties?.company?.maxLength).toBe(200)
    expect(fields?.properties?.location?.maxLength).toBe(200)
    expect(fields?.properties?.sourceUrl?.maxLength).toBe(2048)
    expect(fields?.properties?.sourceUrl?.anyOf).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ const: '' }),
        expect.objectContaining({
          format: 'uri',
          pattern: '^https?://[^/@?#]+(?:[/?#][^\\s]*)?$',
        }),
      ])
    )
    expect(record?.properties?.sourceUrl?.anyOf).toEqual(
      fields?.properties?.sourceUrl?.anyOf
    )
    expect(fields?.properties?.jobDescription?.maxLength).toBe(30_000)
    expect(fields?.properties?.jobDescription?.minLength).toBeUndefined()
    expect(fields?.properties?.notes?.maxLength).toBe(5_000)
    expect(schemas?.JobStatus?.enum).toEqual([
      'saved',
      'preparing',
      'applied',
      'interview',
      'offer',
      'rejected',
      'withdrawn',
    ])
    for (const dateField of ['appliedOn', 'nextActionOn']) {
      expect(fields?.properties?.[dateField]?.oneOf).toEqual([
        {
          type: 'string',
          format: 'date',
          pattern: '^\\d{4}-\\d{2}-\\d{2}$',
        },
        { type: 'null' },
      ])
      expect(record?.properties?.[dateField]?.oneOf).toEqual(
        fields?.properties?.[dateField]?.oneOf
      )
    }
    expect(schemas?.JobListResponse?.required).toEqual(['jobs'])
    expect(schemas?.JobListResponse?.properties?.jobs).toMatchObject({
      type: 'array',
      maxItems: 200,
      items: { $ref: '#/components/schemas/JobRecord' },
    })
    expect(record?.required).toEqual([
      'id',
      'revision',
      'createdAt',
      'updatedAt',
      'title',
      'company',
      'location',
      'sourceUrl',
      'jobDescription',
      'status',
      'notes',
      'appliedOn',
      'nextActionOn',
      'runs',
    ])
    expect(record?.properties?.runs).toMatchObject({
      type: 'array',
      maxItems: 200,
      items: { $ref: '#/components/schemas/JobRunSummary' },
    })
    expect(runSummary?.required).toEqual([
      'runId',
      'resumeId',
      'state',
      'runStatus',
      'createdAt',
      'resumeRevision',
      'jobRevision',
    ])
    expect(runSummary?.properties).toMatchObject({
      runId: { type: 'string', maxLength: 128 },
      resumeId: { type: 'string', maxLength: 128 },
      state: { type: 'string', enum: ['pending', 'started', 'missing'] },
      runStatus: {
        oneOf: [
          { $ref: '#/components/schemas/AgentRunStatus' },
          { type: 'null' },
        ],
      },
      createdAt: { type: 'string', format: 'date-time' },
      resumeRevision: { type: 'integer', minimum: 1 },
      jobRevision: { type: 'integer', minimum: 1 },
    })
    expect(runSummary?.properties?.state?.enum).toEqual([
      'pending',
      'started',
      'missing',
    ])
    expect(runSummary?.properties?.runStatus?.oneOf).toEqual([
      { $ref: '#/components/schemas/AgentRunStatus' },
      { type: 'null' },
    ])
    expect(
      schemas?.ErrorEnvelope?.properties?.error?.properties?.code?.enum
    ).toEqual(expect.arrayContaining(['job_limit_reached']))
    expect(create?.responses?.['409']?.description).toContain(
      'job_limit_reached'
    )
    expect(remove?.responses?.['409']?.description).toContain(
      'job_run_start_pending'
    )
  })

  it('documents job Run snapshots, quota, and explicit owner-scoped retry', async () => {
    const path = join(process.cwd(), '../../docs/api/resume-agent.openapi.yaml')
    const document = parse(await readFile(path, 'utf8')) as JobOpenApiDocument
    const start = document.paths?.['/v1/jobs/{id}/runs']?.post
    const retry = document.paths?.['/v1/jobs/{id}/runs/{runId}/retry']?.post
    const schemas = document.components?.schemas
    const errorCodes =
      schemas?.ErrorEnvelope?.properties?.error?.properties?.code?.enum
    const startData =
      start?.responses?.['202']?.content?.['application/json']?.schema
        ?.allOf?.[1]?.properties?.data
    const retryData =
      retry?.responses?.['202']?.content?.['application/json']?.schema
        ?.allOf?.[1]?.properties?.data

    expect(start?.security).toEqual([{ sessionCookie: [] }])
    expect(retry?.security).toEqual([{ sessionCookie: [] }])
    expect(start?.operationId).toBe('createJobResumeRun')
    expect(start?.requestBody?.content?.['application/json']?.schema).toEqual({
      $ref: '#/components/schemas/JobRunStartRequest',
    })
    expect(start?.description).toContain('configured global')
    expect(start?.description).toContain('model-work quota')
    expect(start?.description).toContain('before creating the durable')
    expect(start?.description).toContain('different input')
    expect(startData?.$ref).toBe('#/components/schemas/JobRunStartResponse')
    expect(start?.responses?.['409']).toBeDefined()
    expect(start?.responses?.['409']?.description).toContain(
      'job_run_idempotency_conflict'
    )
    expect(start?.responses?.['422']).toBeDefined()
    expect(start?.responses?.['422']?.description).toContain(
      'student resume is absent or incomplete'
    )
    expect(start?.responses?.['429']?.$ref).toBe(
      '#/components/responses/WorkRateLimited'
    )
    expect(
      document.components?.responses?.WorkRateLimited?.headers?.['Retry-After']
    ).toBeDefined()
    expect(
      document.components?.responses?.WorkRateLimited?.description
    ).toContain('global model-work quota')
    expect(retry?.operationId).toBe('retryJobResumeRun')
    expect(retry?.requestBody).toBeUndefined()
    expect(retry?.description).toContain('empty request body')
    expect(retry?.description).toContain('never consumes')
    expect(retry?.description).toContain('quota again')
    expect(retry?.responses?.['410']).toBeDefined()
    expect(retry?.responses?.['410']?.description).toContain(
      'will not be recreated'
    )
    expect(retry?.responses?.['429']).toBeUndefined()
    expect(retryData?.$ref).toBe(startData?.$ref)
    expect(schemas?.JobRunStartRequest?.required).toEqual([
      'idempotencyKey',
      'expectedJobRevision',
      'expectedResumeId',
      'expectedResumeRevision',
    ])
    expect(
      schemas?.JobRunStartRequest?.properties?.idempotencyKey
    ).toMatchObject({ minLength: 8, maxLength: 128 })
    expect(
      schemas?.JobRunStartRequest?.properties?.expectedResumeId
    ).toMatchObject({ type: 'string', minLength: 1, maxLength: 128 })
    expect(schemas?.JobRunStartRequest?.properties?.preferences?.$ref).toBe(
      '#/components/schemas/TailorPreferences'
    )
    expect(schemas?.JobRunStartResponse?.required).toEqual([
      'jobId',
      'runId',
      'resumeId',
      'state',
      'runStatus',
      'createdAt',
      'resumeRevision',
      'jobRevision',
    ])
    expect(schemas?.JobRunStartResponse?.properties).toMatchObject({
      jobId: { type: 'string', format: 'uuid' },
      runId: { type: 'string', maxLength: 128 },
      resumeId: { type: 'string', maxLength: 128 },
      state: { type: 'string', enum: ['pending', 'started'] },
      runStatus: {
        oneOf: [
          { $ref: '#/components/schemas/AgentRunStatus' },
          { type: 'null' },
        ],
      },
      createdAt: { type: 'string', format: 'date-time' },
      resumeRevision: { type: 'integer', minimum: 1 },
      jobRevision: { type: 'integer', minimum: 1 },
    })
    expect(schemas?.JobRunStartResponse?.properties?.state?.enum).toEqual([
      'pending',
      'started',
    ])
    expect(schemas?.JobRunSummary?.properties?.state?.enum).toEqual([
      'pending',
      'started',
      'missing',
    ])
    expect(
      schemas?.JobRunSummary?.properties?.runStatus?.oneOf?.[0]?.$ref
    ).toBe('#/components/schemas/AgentRunStatus')
    expect(errorCodes).toEqual(
      expect.arrayContaining([
        'job_run_limit_reached',
        'job_run_idempotency_conflict',
        'job_run_missing',
        'student_resume_not_ready',
      ])
    )
    expect(start?.responses?.['409']?.description).toContain(
      '200 Run operations'
    )
  })

  it('documents the bounded owner-scoped job assistant session contract', async () => {
    const path = join(process.cwd(), '../../docs/api/resume-agent.openapi.yaml')
    const document = parse(await readFile(path, 'utf8')) as JobOpenApiDocument
    const sessionPath = document.paths?.['/v1/jobs/{id}/assistant']
    const get = sessionPath?.get
    const remove = sessionPath?.delete
    const message = document.paths?.['/v1/jobs/{id}/assistant/messages']?.post
    const retry =
      document.paths?.['/v1/jobs/{id}/assistant/turns/{turnId}/retry']?.post
    const cancel =
      document.paths?.['/v1/jobs/{id}/assistant/turns/{turnId}/cancel']?.post
    const confirm =
      document.paths?.['/v1/jobs/{id}/assistant/turns/{turnId}/confirm']?.post
    const schemas = document.components?.schemas
    const errorCodes =
      schemas?.ErrorEnvelope?.properties?.error?.properties?.code?.enum
    const responseData = (
      operation: OpenApiOperation | undefined,
      status: string
    ) =>
      operation?.responses?.[status]?.content?.['application/json']?.schema
        ?.allOf?.[1]?.properties?.data

    for (const operation of [get, remove, message, retry, cancel, confirm]) {
      expect(operation?.security).toEqual([{ sessionCookie: [] }])
    }
    expect(get?.operationId).toBe('getJobAssistantSession')
    expect(get?.description).toContain('read-only')
    expect(get?.description).toContain('never starts')
    expect(responseData(get, '200')?.$ref).toBe(
      '#/components/schemas/JobAssistantSessionResponse'
    )
    expect(get?.responses?.['404']?.description).toContain('job_not_found')

    expect(message?.operationId).toBe('sendJobAssistantMessage')
    expect(message?.requestBody?.content?.['application/json']?.schema).toEqual(
      {
        $ref: '#/components/schemas/JobAssistantMessageRequest',
      }
    )
    expect(responseData(message, '202')?.$ref).toBe(
      '#/components/schemas/JobAssistantMutationResponse'
    )
    expect(message?.description).toContain('does not reserve')
    expect(message?.description).toContain('3 tool calls')
    expect(message?.description).toContain('4 decisions')
    expect(message?.description).toContain('6 model calls')
    expect(message?.description).toContain('12,000 tokens')
    expect(message?.description).toContain('90 seconds')
    expect(message?.description).toMatch(/run_reference is\s+server-controlled/)
    expect(message?.description).toContain('expectedSessionId null')
    expect(message?.description).toContain(
      'answerSubmission identifies a question'
    )
    expect(message?.description).toMatch(
      /successful\s+prepare_interview result/
    )
    expect(message?.description).toMatch(
      /source step must have succeeded.*A source turn may have failed later/s
    )
    expect(message?.description).toContain('before quota reservation')
    expect(message?.description).toMatch(/does not update\s+the saved resume/)
    expect(message?.responses?.['409']?.description).toContain(
      'assistant_session_conflict'
    )
    expect(message?.responses?.['409']?.description).toContain(
      'assistant_session_deleted'
    )
    expect(message?.responses?.['409']?.description).toContain(
      'assistant_session_too_large'
    )
    expect(message?.responses?.['409']?.description).toContain(
      'assistant_context_stale'
    )
    expect(message?.responses?.['422']?.description).toContain(
      'assistant_interview_source_invalid'
    )
    expect(message?.responses?.['422']?.description).toContain(
      'before work quota reservation'
    )
    expect(message?.responses?.['429']?.$ref).toBe(
      '#/components/responses/WorkRateLimited'
    )
    expect(message?.responses?.['503']?.description).toContain(
      'llm_not_configured'
    )
    expect(message?.responses?.['503']?.description).toContain(
      'assistant_turn_pending'
    )
    expect(retry?.operationId).toBe('retryJobAssistantTurn')
    expect(retry?.requestBody?.content?.['application/json']?.schema).toEqual({
      $ref: '#/components/schemas/JobAssistantRevisionRequest',
    })
    expect(responseData(retry, '202')?.$ref).toBe(
      '#/components/schemas/JobAssistantMutationResponse'
    )
    expect(retry?.description).toContain('outcome_unknown')
    expect(retry?.description).toContain(
      'may consume additional provider quota'
    )
    expect(retry?.description).toContain('expectedSessionId')
    expect(retry?.description).toContain(
      'stale turn ID from acting on a recreated session'
    )
    expect(retry?.responses?.['404']?.description).toContain(
      'assistant_turn_not_found'
    )
    expect(retry?.responses?.['429']?.$ref).toBe(
      '#/components/responses/WorkRateLimited'
    )
    expect(retry?.responses?.['503']?.description).toContain(
      'assistant_turn_pending'
    )
    expect(retry?.responses?.['409']?.description).toContain(
      'assistant_session_conflict'
    )

    expect(cancel?.operationId).toBe('cancelJobAssistantTurn')
    expect(cancel?.description).toMatch(
      /session\s+ID and revision before acting/
    )
    expect(cancel?.description).toContain(
      'stale turn ID from acting on a recreated session'
    )
    expect(cancel?.requestBody?.content?.['application/json']?.schema).toEqual({
      $ref: '#/components/schemas/JobAssistantRevisionRequest',
    })
    expect(responseData(cancel, '200')?.$ref).toBe(
      '#/components/schemas/JobAssistantMutationResponse'
    )
    expect(cancel?.responses?.['503']?.description).toContain(
      'assistant_turn_pending'
    )
    expect(cancel?.responses?.['409']?.description).toContain(
      'assistant_session_conflict'
    )
    expect(confirm?.operationId).toBe('confirmJobAssistantTurn')
    expect(confirm?.requestBody?.content?.['application/json']?.schema).toEqual(
      {
        $ref: '#/components/schemas/JobAssistantConfirmRequest',
      }
    )
    expect(responseData(confirm, '202')?.$ref).toBe(
      '#/components/schemas/JobAssistantMutationResponse'
    )
    expect(confirm?.description).toMatch(/existing job Run\s+workflow/)
    expect(confirm?.description).toContain('does not write a resume')
    expect(confirm?.description).toContain('expectedSessionId')
    expect(confirm?.description).toContain(
      'stale turn ID cannot act on a recreated session'
    )
    expect(confirm?.responses?.['409']?.description).toContain(
      'assistant_session_conflict'
    )
    expect(confirm?.responses?.['409']?.description).toContain(
      'assistant_context_stale'
    )
    expect(confirm?.responses?.['429']?.$ref).toBe(
      '#/components/responses/WorkRateLimited'
    )

    expect(remove?.operationId).toBe('deleteJobAssistantSession')
    expect(remove?.requestBody?.content?.['application/json']?.schema).toEqual({
      $ref: '#/components/schemas/DeleteJobAssistantSessionRequest',
    })
    expect(remove?.responses?.['204']).toBeDefined()
    expect(remove?.responses?.['204']?.content).toBeUndefined()
    expect(remove?.description).toContain('explicit confirmation')
    expect(remove?.description).toContain('current session ID')
    expect(remove?.responses?.['409']?.description).toContain(
      'assistant_session_conflict'
    )
    expect(remove?.description).toMatch(
      /no\s+turn running or awaiting confirmation/
    )
    expect(remove?.description).toMatch(
      /leaves the job,\s+resume,\s+and all existing\s+Runs intact/
    )
    expect(document.paths?.['/v1/jobs/{id}']?.delete?.description).toContain(
      'assistant session'
    )
    expect(
      document.paths?.['/v1/jobs/{id}']?.delete?.responses?.['409']?.description
    ).toContain('assistant_turn_active')

    expect(schemas?.JobAssistantMessageRequest?.required).toEqual([
      'idempotencyKey',
      'message',
      'expectedRevision',
      'expectedSessionId',
    ])
    expect(schemas?.JobAssistantMessageRequest?.properties).toMatchObject({
      idempotencyKey: { type: 'string', minLength: 8, maxLength: 128 },
      message: { type: 'string', minLength: 1, maxLength: 4000 },
      expectedRevision: { type: 'integer', minimum: 0 },
    })
    expect(
      schemas?.JobAssistantMessageRequest?.properties?.answerSubmission
    ).toEqual({ $ref: '#/components/schemas/JobAssistantAnswerSubmission' })
    expect(schemas?.JobAssistantAnswerSubmission).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['sourceTurnId', 'questionId'],
      properties: {
        sourceTurnId: { type: 'string', minLength: 1, maxLength: 128 },
        questionId: { type: 'string', minLength: 1, maxLength: 128 },
      },
    })
    expect(
      schemas?.JobAssistantMessageRequest?.properties?.expectedSessionId?.oneOf
    ).toEqual([
      { type: 'string', minLength: 1, maxLength: 128 },
      { type: 'null' },
    ])
    expect(schemas?.JobAssistantRevisionRequest?.required).toEqual([
      'expectedRevision',
      'expectedSessionId',
    ])
    expect(
      schemas?.JobAssistantRevisionRequest?.properties?.expectedSessionId
    ).toMatchObject({ type: 'string', minLength: 1, maxLength: 128 })
    expect(schemas?.JobAssistantConfirmRequest?.required).toEqual([
      'expectedRevision',
      'expectedSessionId',
      'decision',
    ])
    expect(
      schemas?.JobAssistantConfirmRequest?.properties?.expectedSessionId
    ).toMatchObject({ type: 'string', minLength: 1, maxLength: 128 })
    expect(
      schemas?.JobAssistantConfirmRequest?.properties?.decision?.enum
    ).toEqual(['approve', 'reject'])
    expect(schemas?.DeleteJobAssistantSessionRequest?.required).toEqual([
      'expectedRevision',
      'expectedSessionId',
      'confirmed',
    ])
    expect(
      schemas?.DeleteJobAssistantSessionRequest?.properties?.expectedSessionId
    ).toMatchObject({ type: 'string', minLength: 1, maxLength: 128 })
    expect(
      schemas?.DeleteJobAssistantSessionRequest?.properties?.confirmed?.const
    ).toBe(true)

    const sessionResponse = schemas?.JobAssistantSessionResponse
    const mutationResponse = schemas?.JobAssistantMutationResponse
    expect(sessionResponse?.required).toEqual(['session', 'mode'])
    expect(sessionResponse?.properties?.session?.oneOf).toEqual([
      { $ref: '#/components/schemas/AssistantSession' },
      { type: 'null' },
    ])
    expect(sessionResponse?.properties?.mode?.enum).toEqual([
      'model',
      'offline',
    ])
    expect(mutationResponse?.required).toEqual(['session', 'mode'])
    expect(mutationResponse?.properties?.session?.$ref).toBe(
      '#/components/schemas/AssistantSession'
    )
    expect(schemas?.AssistantSession?.required).toEqual([
      'id',
      'jobId',
      'status',
      'revision',
      'createdAt',
      'updatedAt',
      'turns',
    ])
    expect(schemas?.AssistantSession?.properties?.status?.enum).toEqual([
      'active',
      'stopped',
    ])
    expect(schemas?.AssistantSession?.properties?.revision?.minimum).toBe(0)
    expect(schemas?.AssistantSession?.properties?.turns).toMatchObject({
      type: 'array',
      maxItems: 50,
      items: { $ref: '#/components/schemas/AssistantTurn' },
    })
    expect(schemas?.AssistantTurn?.required).toEqual([
      'id',
      'idempotencyKey',
      'message',
      'reply',
      'needsInput',
      'status',
      'mode',
      'steps',
      'jobRevision',
      'createdAt',
      'updatedAt',
      'usage',
    ])
    expect(schemas?.AssistantTurn?.properties?.status?.enum).toEqual([
      'running',
      'awaiting_confirmation',
      'completed',
      'failed',
      'cancelled',
      'interrupted',
      'outcome_unknown',
    ])
    expect(schemas?.AssistantTurn?.properties?.steps).toMatchObject({
      type: 'array',
      maxItems: 4,
      items: { $ref: '#/components/schemas/AssistantStep' },
    })
    expect(schemas?.AssistantTurn?.properties?.resumeId).toBeDefined()
    expect(schemas?.AssistantTurn?.required).not.toContain('resumeId')
    expect(schemas?.AssistantTurn?.properties?.practice?.$ref).toBe(
      '#/components/schemas/AssistantTurnPractice'
    )
    expect(schemas?.AssistantTurn?.required).not.toContain('practice')
    expect(schemas?.AssistantTurnPractice?.required).toEqual([
      'sourceTurnId',
      'questionId',
      'sourceJobRevision',
      'sourceResumeId',
      'sourceResumeRevision',
    ])
    expect(schemas?.AssistantTurnPractice).toMatchObject({
      type: 'object',
      additionalProperties: false,
      properties: {
        sourceTurnId: { type: 'string', minLength: 1, maxLength: 128 },
        questionId: { type: 'string', minLength: 1, maxLength: 128 },
        sourceJobRevision: { type: 'integer', minimum: 1 },
        sourceResumeId: { type: 'string', minLength: 1, maxLength: 128 },
        sourceResumeRevision: { type: 'integer', minimum: 1 },
        previousAttemptTurnId: { type: 'string', minLength: 1, maxLength: 128 },
      },
    })
    expect(schemas?.AssistantStep?.properties?.tool?.$ref).toBe(
      '#/components/schemas/AssistantTool'
    )
    expect(schemas?.AssistantStep?.properties?.result?.$ref).toBe(
      '#/components/schemas/AssistantToolResult'
    )
    expect(schemas?.AssistantTool?.enum).toEqual([
      'analyze_job',
      'match_resume',
      'prepare_interview',
      'tailor_resume',
      'review_interview_answer',
      'run_reference',
    ])
    expect(schemas?.AssistantModelSelectableTool?.enum).toEqual([
      'analyze_job',
      'match_resume',
      'prepare_interview',
      'tailor_resume',
    ])
    expect(
      schemas?.AssistantToolResult?.oneOf?.map((schema) => schema.$ref)
    ).toEqual([
      '#/components/schemas/AssistantJobAnalysisResult',
      '#/components/schemas/AssistantResumeMatchResult',
      '#/components/schemas/AssistantInterviewPreparationResult',
      '#/components/schemas/AssistantInterviewFeedbackResult',
      '#/components/schemas/AssistantTailorProposalResult',
      '#/components/schemas/AssistantRunReferenceResult',
    ])
    expect(schemas?.AssistantJobAnalysisResult?.required).toEqual([
      'kind',
      'jobSpec',
    ])
    expect(schemas?.AssistantResumeMatchResult?.required).toEqual([
      'kind',
      'jobSpec',
      'matchReport',
      'evidence',
    ])
    expect(
      schemas?.AssistantInterviewPreparationResult?.properties?.questions
    ).toMatchObject({
      type: 'array',
      minItems: 1,
      maxItems: 6,
    })
    expect(schemas?.AssistantInterviewFeedbackResult?.required).toEqual([
      'kind',
      'sourceTurnId',
      'questionId',
      'sourceJobRevision',
      'sourceResumeId',
      'sourceResumeRevision',
      'sourceRequirement',
      'evidence',
      'summary',
      'dimensions',
      'improvements',
      'followUps',
      'claimsToVerify',
    ])
    expect(schemas?.AssistantInterviewFeedbackResult).toMatchObject({
      type: 'object',
      additionalProperties: false,
      properties: {
        kind: { type: 'string', const: 'interview_feedback' },
        sourceTurnId: { type: 'string', minLength: 1, maxLength: 128 },
        questionId: { type: 'string', minLength: 1, maxLength: 128 },
        dimensions: { type: 'array', minItems: 4, maxItems: 4 },
        improvements: { type: 'array', maxItems: 3 },
        followUps: { type: 'array', maxItems: 2 },
        claimsToVerify: { type: 'array', maxItems: 12 },
        previousAttemptTurnId: {
          type: 'string',
          minLength: 1,
          maxLength: 128,
        },
      },
    })
    expect(schemas?.AssistantInterviewFeedbackResult?.description).toContain(
      'does not certify truth'
    )
    expect(
      schemas?.AssistantInterviewFeedbackResult?.properties?.sourceRequirement
        ?.$ref
    ).toBe('#/components/schemas/AssistantInterviewSourceRequirement')
    expect(
      schemas?.AssistantInterviewFeedbackResult?.properties?.evidence
    ).toMatchObject({ type: 'array', maxItems: 20 })
    expect(
      schemas?.AssistantInterviewFeedbackResult?.properties?.dimensions?.items
        ?.$ref
    ).toBe('#/components/schemas/AssistantInterviewFeedbackDimension')
    expect(schemas?.AssistantInterviewFeedbackDimension).toMatchObject({
      additionalProperties: false,
      required: [
        'dimension',
        'status',
        'feedback',
        'answerQuotes',
        'evidenceIds',
      ],
      properties: {
        dimension: {
          enum: ['relevance', 'structure', 'specificity', 'evidence'],
        },
        status: { enum: ['clear', 'partial', 'missing'] },
        answerQuotes: { type: 'array', maxItems: 3 },
        evidenceIds: { type: 'array', maxItems: 10 },
      },
    })
    expect(
      schemas?.AssistantInterviewFeedbackResult?.properties?.score
    ).toBeUndefined()
    expect(schemas?.AssistantTailorProposalResult?.required).toContain(
      'preferences'
    )
    expect(
      schemas?.AssistantTailorProposalResult?.properties?.preferences?.$ref
    ).toBe('#/components/schemas/TailorPreferences')
    expect(schemas?.AssistantRunReferenceResult?.required).toEqual([
      'kind',
      'runId',
      'runStatus',
      'createdAt',
      'jobRevision',
      'resumeId',
      'resumeRevision',
    ])
    expect(schemas?.AssistantTurnUsage?.required).toEqual([
      'modelCalls',
      'durationMs',
      'transportAttempts',
    ])
    expect(errorCodes).toEqual(
      expect.arrayContaining([
        'assistant_revision_conflict',
        'assistant_session_conflict',
        'assistant_session_deleted',
        'assistant_turn_idempotency_conflict',
        'assistant_turn_active',
        'assistant_turn_not_found',
        'assistant_context_stale',
        'assistant_turn_limit',
        'assistant_session_too_large',
        'assistant_cancelled',
        'assistant_turn_pending',
        'llm_not_configured',
      ])
    )
    expect(
      document.components?.responses?.WorkRateLimited?.headers?.['Retry-After']
    ).toBeDefined()
  })

  it('documents optional selected source evidence snapshots', async () => {
    const path = join(process.cwd(), '../../docs/api/resume-agent.openapi.yaml')
    const document = parse(await readFile(path, 'utf8')) as {
      components?: {
        schemas?: Record<string, unknown> & {
          TailorResumeResult?: {
            required?: string[]
            properties?: {
              sourceEvidence?: {
                type?: string
                items?: { $ref?: string }
              }
            }
          }
          Evidence?: {
            required?: string[]
            properties?: Record<string, { type?: string }>
          }
        }
      }
    }
    const schemas = document.components?.schemas
    const result = schemas?.TailorResumeResult

    expect(schemas?.Evidence).toMatchObject({
      required: ['id', 'path', 'section', 'text'],
      properties: {
        id: { type: 'string' },
        path: { type: 'string' },
        section: { type: 'string' },
        text: { type: 'string' },
      },
    })
    expect(result?.required).not.toContain('sourceEvidence')
    expect(result?.properties?.sourceEvidence).toMatchObject({
      type: 'array',
      items: { $ref: '#/components/schemas/Evidence' },
    })
  })

  it('documents structured-output validation failures', async () => {
    const path = join(process.cwd(), '../../docs/api/resume-agent.openapi.yaml')
    const document = parse(await readFile(path, 'utf8')) as {
      components?: {
        schemas?: {
          ErrorEnvelope?: {
            properties?: {
              error?: {
                properties?: { code?: { enum?: string[] } }
              }
            }
          }
        }
      }
    }

    expect(
      document.components?.schemas?.ErrorEnvelope?.properties?.error?.properties
        ?.code?.enum
    ).toContain('structured_output_validation_failed')
  })

  it('documents focused interactions and bounded choice controls', async () => {
    const path = join(process.cwd(), '../../docs/api/resume-agent.openapi.yaml')
    const document = parse(await readFile(path, 'utf8')) as {
      components?: {
        schemas?: {
          AgentRunStatus?: { enum?: string[] }
          ResumeAgentRun?: {
            properties?: { interactions?: { maxItems?: number } }
          }
          InteractionControl?: {
            oneOf?: Array<{
              properties?: {
                type?: { const?: string }
                options?: { maxItems?: number }
                maxSelections?: { maximum?: number }
              }
            }>
          }
        }
      }
    }
    const schemas = document.components?.schemas
    const multiChoice = schemas?.InteractionControl?.oneOf?.find(
      (control) => control.properties?.type?.const === 'multi_choice'
    )
    const singleChoice = schemas?.InteractionControl?.oneOf?.find(
      (control) => control.properties?.type?.const === 'single_choice'
    )

    expect(schemas?.AgentRunStatus?.enum).toContain('needs_input')
    expect(schemas?.ResumeAgentRun?.properties?.interactions?.maxItems).toBe(1)
    expect(singleChoice?.properties?.options?.maxItems).toBe(5)
    expect(multiChoice?.properties?.options?.maxItems).toBe(5)
    expect(multiChoice?.properties?.maxSelections?.maximum).toBe(5)
  })

  it('documents cookie authentication without exposing password or API key fields', async () => {
    const path = join(process.cwd(), '../../docs/api/resume-agent.openapi.yaml')
    const document = parse(await readFile(path, 'utf8')) as {
      paths?: Record<
        string,
        Record<string, { security?: Array<Record<string, unknown>> }>
      >
      components?: {
        securitySchemes?: Record<string, unknown>
        schemas?: {
          AuthCredentials?: {
            properties?: { password?: { writeOnly?: boolean } }
          }
          ProviderCredentialWrite?: {
            properties?: { apiKey?: { writeOnly?: boolean } }
          }
        }
      }
    }

    expect(document.components?.securitySchemes?.sessionCookie).toBeDefined()
    expect(document.paths?.['/v1/runs']?.post?.security).toEqual([
      { sessionCookie: [] },
    ])
    expect(
      document.components?.schemas?.AuthCredentials?.properties?.password
        ?.writeOnly
    ).toBe(true)
    expect(
      document.components?.schemas?.ProviderCredentialWrite?.properties?.apiKey
        ?.writeOnly
    ).toBe(true)
  })

  it('documents account work-limit responses and discovery metadata', async () => {
    const path = join(process.cwd(), '../../docs/api/resume-agent.openapi.yaml')
    const document = parse(await readFile(path, 'utf8')) as {
      paths?: Record<string, { post?: { responses?: Record<string, unknown> } }>
      components?: {
        responses?: {
          WorkRateLimited?: { headers?: Record<string, unknown> }
        }
        schemas?: {
          ErrorEnvelope?: {
            properties?: {
              error?: {
                properties?: { code?: { enum?: string[] } }
              }
            }
          }
          Capabilities?: {
            required?: string[]
            properties?: {
              jobAssistant?: {
                required?: string[]
                additionalProperties?: boolean
                properties?: {
                  supportsInterviewPractice?: {
                    type?: string
                    const?: boolean
                  }
                  maxAnswerLength?: {
                    type?: string
                    const?: number
                  }
                }
              }
              runtime?: {
                properties?: { workRateLimit?: unknown }
              }
            }
          }
        }
      }
    }

    for (const route of ['/v1/chat', '/v1/tailor-resume', '/v1/runs']) {
      expect(document.paths?.[route]?.post?.responses?.['429']).toBeDefined()
    }
    expect(
      document.components?.responses?.WorkRateLimited?.headers?.['Retry-After']
    ).toBeDefined()
    expect(
      document.components?.schemas?.ErrorEnvelope?.properties?.error?.properties
        ?.code?.enum
    ).toContain('work_rate_limited')
    expect(
      document.components?.schemas?.Capabilities?.properties?.runtime
        ?.properties?.workRateLimit
    ).toBeDefined()
    expect(
      document.components?.schemas?.Capabilities?.properties?.jobAssistant
    ).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['supportsInterviewPractice', 'maxAnswerLength'],
      properties: {
        supportsInterviewPractice: { type: 'boolean', const: true },
        maxAnswerLength: { type: 'integer', const: 4000 },
      },
    })
    expect(document.components?.schemas?.Capabilities?.required).toContain(
      'jobAssistant'
    )
  })

  it('documents the owner-scoped paragraph rewrite suggestion contract', async () => {
    const path = join(process.cwd(), '../../docs/api/resume-agent.openapi.yaml')
    const document = parse(await readFile(path, 'utf8')) as {
      paths?: Record<
        string,
        Record<
          string,
          {
            security?: Array<Record<string, unknown>>
            requestBody?: {
              content?: {
                'application/json'?: {
                  schema?: { $ref?: string }
                }
              }
            }
            responses?: Record<
              string,
              {
                content?: {
                  'application/json'?: {
                    schema?: {
                      allOf?: Array<{
                        properties?: {
                          data?: { $ref?: string }
                        }
                      }>
                    }
                  }
                }
              }
            >
          }
        >
      >
      components?: {
        schemas?: Record<
          string,
          {
            required?: string[]
            properties?: Record<
              string,
              {
                type?: string
                maxLength?: number
                maxItems?: number
                pattern?: string
              }
            >
          }
        > & {
          ErrorEnvelope?: {
            properties?: {
              error?: {
                properties?: { code?: { enum?: string[] } }
              }
            }
          }
        }
      }
    }
    const operation = document.paths?.['/v1/runs/{id}/rewrite-suggestion']?.post
    const request = document.components?.schemas?.ParagraphRewriteRequest
    const suggestion = document.components?.schemas?.ParagraphRewriteSuggestion

    expect(operation?.security).toEqual([{ sessionCookie: [] }])
    expect(
      operation?.requestBody?.content?.['application/json']?.schema
    ).toEqual({ $ref: '#/components/schemas/ParagraphRewriteRequest' })
    expect(
      operation?.responses?.['200']?.content?.['application/json']?.schema
        ?.allOf?.[1]?.properties?.data?.$ref
    ).toBe('#/components/schemas/ParagraphRewriteSuggestion')
    expect(request?.required).toEqual([
      'documentYaml',
      'targetPath',
      'originalText',
      'instruction',
    ])
    expect(request?.properties?.documentYaml?.maxLength).toBe(200_000)
    expect(request?.properties?.targetPath?.pattern).toBe(
      '^/content/(basics/summary|work/(0|[1-9][0-9]*)/summary|projects/(0|[1-9][0-9]*)/(summary|description))$'
    )
    expect(suggestion?.required).toEqual([
      'targetPath',
      'originalText',
      'suggestedText',
      'explanation',
      'evidenceIds',
      'warnings',
    ])
    expect(suggestion?.properties?.warnings?.maxItems).toBe(8)
    expect(operation?.responses?.['504']).toBeDefined()
    const errorCodes =
      document.components?.schemas?.ErrorEnvelope?.properties?.error?.properties
        ?.code?.enum
    expect(errorCodes).toEqual(
      expect.arrayContaining([
        'invalid_rewrite_request',
        'stale_rewrite_target',
        'unsupported_rewrite_fact',
        'rewrite_unavailable_offline',
        'rewrite_timed_out',
      ])
    )
  })
})
