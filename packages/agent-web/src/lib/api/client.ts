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

import type {
  InteractionAnswer,
  JobAssistantConfirmationRequest,
  JobAssistantMessageRequest,
  JobAssistantResponse,
  JobAssistantTurnRequest,
  JobFields,
  JobRecord,
  ParagraphRewriteRequest,
  ParagraphRewriteSuggestion,
  ProfilePayload,
  ProfileResponse,
  ProfileSummary,
  ResumeAgentRun,
  ResumeVersion,
  ResumeVersionSummary,
  StartJobRunRequest,
  StartJobRunResponse,
  StudentResumeDocument,
  StudentResumeInterviewRequest,
  StudentResumeInterviewResponse,
  StudentResumeMaterialRequest,
  StudentResumePdf,
  StudentResumeSaveRequest,
  StudentResumeTaskView,
  StudentResumeTemplate,
} from '@/lib/api/types'
import { isStudentResumeTemplate } from '@/lib/student-templates'
import {
  parseStudentPdfInspection,
  readStudentPdfBytes,
  verifyStudentPdfBytes,
} from './pdf-inspection'

/**
 * Where the API lives when nothing else says otherwise.
 *
 * An empty string means "the origin this page was served from": in a
 * deployment the API is normally published on the same origin behind a
 * reverse proxy, and relative URLs then work with no configuration at all —
 * and with none of the CORS or cookie problems that a second origin brings.
 */
export const SAME_ORIGIN_BASE_URL = ''

/** The address the API listens on when run locally for development. */
export const LOCAL_DEV_AGENT_API_BASE_URL = 'http://localhost:8787'

/**
 * Resolved once at build time. `NEXT_PUBLIC_*` variables are inlined into the
 * client bundle by Next, so this cannot be read at runtime.
 */
export function configuredBaseUrl(): string {
  const fromEnv = process.env.NEXT_PUBLIC_AGENT_API_BASE_URL?.trim()
  if (fromEnv) {
    return fromEnv.replace(/\/+$/, '')
  }
  // Development talks to the local API on its own port; a production build
  // talks to whatever serves it.
  return process.env.NODE_ENV === 'development'
    ? LOCAL_DEV_AGENT_API_BASE_URL
    : SAME_ORIGIN_BASE_URL
}

/**
 * Per-request ceiling. Chosen well above the slowest legitimate call (a full
 * tailoring run is async, so no single request should take minutes) while
 * still terminating a hung connection in reasonable time.
 */
export const DEFAULT_TIMEOUT_MS = 30_000

/** A paragraph rewrite can make one structured-output repair call. */
export const PARAGRAPH_REWRITE_TIMEOUT_MS = 70_000

/**
 * Uploads carry candidate files (up to 30 MiB total) and are read and parsed
 * server-side before the run is queued, so they get a longer ceiling than a
 * plain metadata request.
 */
export const UPLOAD_TIMEOUT_MS = 120_000

export interface ApiErrorDetail {
  path?: string
  message: string
}

export interface ApiFailure {
  code: string
  message: string
  stage?: 'candidate_input' | 'candidate_normalization' | 'draft_validation'
  details?: ApiErrorDetail[]
  requestId?: string
  status?: number
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface ChatResponse {
  reply: string
  readyToGenerate: boolean
}

export interface AuthUser {
  id: string
  email: string
  createdAt: string
}
export interface AuthSession {
  user: AuthUser
  expiresAt: string
  /** `true` when the server issued a persistent (survives restart) cookie. */
  persistent?: boolean
}

/**
 * Discriminated on a string `kind`, not a boolean `ok`.
 *
 * This package inherits `strict: false` from the repository tsconfig, which
 * turns off `strictNullChecks` — and without it TypeScript widens `true` /
 * `false` literals, so a boolean discriminant stops narrowing. A string tag
 * narrows either way.
 */
export type ApiResult<T> =
  | { kind: 'ok'; data: T; requestId?: string }
  | { kind: 'error'; error: ApiFailure }

/**
 * `not_found` is deliberately separate from `error`: the in-memory `RunStore`
 * loses runs on restart, and that must surface as "记录丢失", never as a
 * transport problem the user should retry.
 */
export type GetRunResult =
  | { kind: 'found'; run: ResumeAgentRun }
  | { kind: 'not_found' }
  | { kind: 'error'; error: ApiFailure }

/**
 * Three-way, for the same reason `GetRunResult` is: having no profile yet is
 * the normal state of a new account, not a transport failure, and collapsing
 * the two would leave the page unable to tell "you have not set this up" from
 * "the server is unreachable".
 */
export type GetProfileResult =
  | { kind: 'found'; profile: ProfileResponse }
  | { kind: 'not_found' }
  | { kind: 'error'; error: ApiFailure }

/**
 * Shape of a `multipart/form-data` run creation. The candidate YAML is sent as
 * a JSON field (the API contract), while binary files travel as separate
 * multipart parts.
 */
export interface MultipartRunPayload {
  jobDescription: string
  candidateYaml: string
  preferences: unknown
  jobFiles: Array<{ file: File }>
  candidateFiles: Array<{ file: File }>
}

/** A binary attached to one `file` interaction answer. */
export interface AnswerUploadFile {
  fileId: string
  file: File
}

export interface AgentCapabilities {
  apiVersion: string
  endpoints: Record<string, string>
  input: {
    requestContentTypes: string[]
    fileTypes: string[]
    limits: {
      jsonBodyBytes: number
      fileBytes: number
      totalMultipartBytes: number
      candidateFiles: number
      jobFiles: number
    }
  }
  output: {
    formats: string[]
    styles: Array<{
      id: string
      label: string
      description: string
      template: string
    }>
  }
  /**
   * What this server process actually has switched on. `authentication`
   * decides whether the app shows a login gate at all: when it is `disabled`
   * every `/v1/auth/*` route answers 503, so a login screen would be a dead
   * end that no credentials could ever get past.
   */
  runtime?: {
    providerConfigured: boolean
    providerMode?: 'offline' | 'model' | 'unconfigured'
    runStore: 'memory' | 'sqlite'
    authentication: 'enabled' | 'disabled'
    /** Social sign-in providers this server has credentials for. */
    oauthProviders?: Array<{ id: string; label: string }>
    /** `invite` means the register form must ask for an invitation code. */
    registration?: 'open' | 'invite'
  }
  /**
   * Present only when this server has accounts, because a profile is stored
   * per account. Its absence is how the profile page knows the routes are
   * unavailable, and `materials` is the cap the editor enforces — neither is
   * hard-coded on this side.
   */
  profile?: { materials: number }
}

export interface AgentApiClientOptions {
  baseUrl?: string
  fetchImpl?: typeof fetch
  /** Injected so tests do not depend on `crypto.randomUUID`. */
  requestIdFactory?: () => string
}

function defaultRequestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `req_${Math.random().toString(36).slice(2)}`
}

/**
 * Thin transport over `@yamlresume/resume-agent-api`.
 *
 * It unwraps the `{ data, meta }` / `{ error, meta }` envelope and never
 * throws for an HTTP or network failure — callers get a discriminated
 * `ApiResult` so every failure has to be handled explicitly. Model API keys
 * stay server-side; nothing here reads or forwards them.
 */
export class AgentApiClient {
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly requestIdFactory: () => string

  constructor(options: AgentApiClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? configuredBaseUrl()).replace(/\/+$/, '')
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis)
    this.requestIdFactory = options.requestIdFactory ?? defaultRequestId
  }

  async health(): Promise<ApiResult<{ ok: boolean }>> {
    return this.send<{ ok: boolean }>('GET', '/healthz')
  }

  async login(
    email: string,
    password: string,
    remember = false
  ): Promise<ApiResult<AuthSession>> {
    return this.send<AuthSession>('POST', '/v1/auth/login', {
      email,
      password,
      remember,
    })
  }
  async register(
    email: string,
    password: string,
    remember = false,
    inviteCode?: string
  ): Promise<ApiResult<AuthSession>> {
    return this.send<AuthSession>('POST', '/v1/auth/register', {
      email,
      password,
      remember,
      ...(inviteCode ? { inviteCode } : {}),
    })
  }
  /**
   * Resolve the current identity.
   *
   * Returns the bare `AuthUser`, not an `AuthSession`: the session cookie is
   * HttpOnly, so the browser can never read the token or its expiry — the
   * server responds with just the user it resolved from the cookie
   * (`server.ts` passes `identity.user`). `login`/`register` do return a full
   * `AuthSession`, which is where `expiresAt` comes from.
   */
  async me(): Promise<ApiResult<AuthUser>> {
    return this.send<AuthUser>('GET', '/v1/auth/me')
  }
  async logout(): Promise<ApiResult<null>> {
    return this.send<null>('POST', '/v1/auth/logout')
  }

  /**
   * Ask for a reset link. Resolves the same way whether or not the address has
   * an account — the server answers 204 either way on purpose, so the UI must
   * never imply "we found you" or "we did not".
   */
  async requestPasswordReset(email: string): Promise<ApiResult<null>> {
    return this.send<null>('POST', '/v1/auth/password-reset', { email })
  }

  /** Finish a reset. On success every existing session for the account is gone. */
  async confirmPasswordReset(
    token: string,
    password: string
  ): Promise<ApiResult<null>> {
    return this.send<null>('POST', '/v1/auth/password-reset/confirm', {
      token,
      password,
    })
  }

  /**
   * Where the browser must go to start a provider sign-in. This is a full-page
   * navigation, not a fetch: the provider needs to show its own consent screen
   * and the session cookie is set on the callback.
   */
  oauthStartUrl(providerId: string): string {
    return `${this.baseUrl}/v1/auth/oauth/${encodeURIComponent(providerId)}/start`
  }

  async capabilities(): Promise<ApiResult<AgentCapabilities>> {
    return this.send<AgentCapabilities>('GET', '/v1/capabilities')
  }

  async chat(
    message: string,
    history: ChatMessage[] = [],
    context?: string
  ): Promise<ApiResult<ChatResponse>> {
    return this.send<ChatResponse>('POST', '/v1/chat', {
      message,
      history,
      ...(context ? { context } : {}),
    })
  }

  async createRun(body: unknown): Promise<ApiResult<ResumeAgentRun>> {
    return this.send<ResumeAgentRun>('POST', '/v1/runs', body)
  }

  /**
   * Browser upload path: `multipart/form-data`, per the API's integration
   * rules. Field names mirror the multipart contract —
   * `jobDescription` / `candidate` (JSON) / `preferences` (JSON) / `jobFiles` /
   * `candidateFiles`.
   */
  async createRunMultipart(
    payload: MultipartRunPayload
  ): Promise<ApiResult<ResumeAgentRun>> {
    const form = new FormData()
    if (payload.jobDescription.trim().length > 0) {
      form.append('jobDescription', payload.jobDescription)
    }
    if (payload.candidateYaml.trim().length > 0) {
      form.append('candidate', JSON.stringify({ yaml: payload.candidateYaml }))
    }
    form.append('preferences', JSON.stringify(payload.preferences))
    for (const file of payload.jobFiles) {
      form.append('jobFiles', file.file, file.file.name)
    }
    for (const file of payload.candidateFiles) {
      form.append('candidateFiles', file.file, file.file.name)
    }
    return this.sendMultipart('/v1/runs', form)
  }

  /**
   * Answer the current structured interaction. The caller owns the
   * `idempotencyKey`: the same key with the same payload may be retried
   * safely, while a different payload under the same key fails with a 409.
   */
  async answerRun(
    runId: string,
    answer: InteractionAnswer,
    files: AnswerUploadFile[] = []
  ): Promise<ApiResult<ResumeAgentRun>> {
    const path = `/v1/runs/${encodeURIComponent(runId)}/answers`
    if (files.length > 0) {
      const form = new FormData()
      form.append('answer', JSON.stringify(answer))
      for (const { fileId, file } of files) {
        form.append(`file:${fileId}`, file, file.name)
      }
      return this.sendMultipart(path, form)
    }
    return this.send<ResumeAgentRun>('POST', path, answer)
  }

  private async sendMultipart<T>(
    path: string,
    form: FormData
  ): Promise<ApiResult<T>> {
    const requestId = this.requestIdFactory()
    const envelope = await this.perform<T>(
      `${this.baseUrl}${path}`,
      {
        method: 'POST',
        headers: { 'X-Request-Id': requestId },
        body: form,
      },
      UPLOAD_TIMEOUT_MS
    )
    return envelope
  }

  /**
   * A missing run is a normal outcome, not an error: the development
   * `RunStore` is in-memory, so a restarted backend legitimately returns 404.
   * The result is a three-way union so callers cannot accidentally treat a
   * lost run as a transport failure.
   */
  async getRun(runId: string): Promise<GetRunResult> {
    const result = await this.send<ResumeAgentRun>(
      'GET',
      `/v1/runs/${encodeURIComponent(runId)}`
    )
    if (result.kind === 'ok') {
      return { kind: 'found', run: result.data }
    }
    if (result.error.status === 404) {
      return { kind: 'not_found' }
    }
    return { kind: 'error', error: result.error }
  }

  /** Delete a terminal run and its versions/artifacts; 204 has no response body. */
  async deleteRun(runId: string): Promise<ApiResult<null>> {
    return this.send<null>('DELETE', `/v1/runs/${encodeURIComponent(runId)}`)
  }

  async suggestRewrite(
    runId: string,
    input: ParagraphRewriteRequest
  ): Promise<ApiResult<ParagraphRewriteSuggestion>> {
    return this.send(
      'POST',
      `/v1/runs/${encodeURIComponent(runId)}/rewrite-suggestion`,
      input,
      PARAGRAPH_REWRITE_TIMEOUT_MS
    )
  }

  async listVersions(
    runId: string
  ): Promise<ApiResult<ResumeVersionSummary[]>> {
    return this.send('GET', `/v1/runs/${encodeURIComponent(runId)}/versions`)
  }

  async getVersion(
    runId: string,
    versionId: string
  ): Promise<ApiResult<ResumeVersion>> {
    return this.send(
      'GET',
      `/v1/runs/${encodeURIComponent(runId)}/versions/${encodeURIComponent(versionId)}`
    )
  }

  async saveVersion(
    runId: string,
    payload: {
      yaml: string
      baseVersionId: string
      idempotencyKey: string
      confirmed: true
      title?: string
      style?: string
    }
  ): Promise<ApiResult<ResumeVersion>> {
    return this.send(
      'POST',
      `/v1/runs/${encodeURIComponent(runId)}/versions`,
      payload,
      UPLOAD_TIMEOUT_MS
    )
  }

  /**
   * Read the signed-in user's career profile.
   *
   * A server built before these routes existed answers 404 to all three verbs.
   * The caller tells that apart from "this account has no profile yet" by
   * checking `capabilities.endpoints.profile` first.
   */
  async getProfile(): Promise<GetProfileResult> {
    const result = await this.send<ProfileResponse>('GET', '/v1/profile')
    if (result.kind === 'ok') {
      return { kind: 'found', profile: result.data }
    }
    if (result.error.status === 404) {
      return { kind: 'not_found' }
    }
    return { kind: 'error', error: result.error }
  }

  async putProfile(
    payload: ProfilePayload
  ): Promise<ApiResult<ProfileSummary>> {
    return this.send<ProfileSummary>('PUT', '/v1/profile', payload)
  }

  /** The route answers 204 with no body, so the payload is `null`. */
  async deleteProfile(): Promise<ApiResult<null>> {
    return this.send<null>('DELETE', '/v1/profile')
  }

  async getCurrentStudentResume(): Promise<
    ApiResult<StudentResumeDocument | null>
  > {
    return this.send('GET', '/v1/resumes/current')
  }

  async getStudentResumeTask(
    options: { signal?: AbortSignal } = {}
  ): Promise<ApiResult<StudentResumeTaskView | null>> {
    return this.perform<StudentResumeTaskView | null>(
      `${this.baseUrl}/v1/resumes/task`,
      { method: 'GET', ...(options.signal ? { signal: options.signal } : {}) }
    )
  }

  async getJobs(): Promise<ApiResult<{ jobs: JobRecord[] }>> {
    return this.send('GET', '/v1/jobs')
  }

  async createJob(payload: {
    id: string
    job: JobFields
  }): Promise<ApiResult<{ job: JobRecord }>> {
    return this.send('POST', '/v1/jobs', payload)
  }

  async getJob(jobId: string): Promise<ApiResult<{ job: JobRecord }>> {
    return this.send('GET', `/v1/jobs/${encodeURIComponent(jobId)}`)
  }

  async updateJob(
    jobId: string,
    payload: { expectedRevision: number; job: JobFields }
  ): Promise<ApiResult<{ job: JobRecord }>> {
    return this.send('PUT', `/v1/jobs/${encodeURIComponent(jobId)}`, payload)
  }

  async deleteJob(
    jobId: string,
    expectedRevision: number
  ): Promise<ApiResult<null>> {
    return this.send('DELETE', `/v1/jobs/${encodeURIComponent(jobId)}`, {
      expectedRevision,
    })
  }

  async startJobRun(
    jobId: string,
    payload: StartJobRunRequest
  ): Promise<ApiResult<StartJobRunResponse>> {
    return this.send(
      'POST',
      `/v1/jobs/${encodeURIComponent(jobId)}/runs`,
      payload
    )
  }

  async retryJobRun(
    jobId: string,
    runId: string
  ): Promise<ApiResult<StartJobRunResponse>> {
    return this.send(
      'POST',
      `/v1/jobs/${encodeURIComponent(jobId)}/runs/${encodeURIComponent(runId)}/retry`
    )
  }

  async getJobAssistant(
    jobId: string
  ): Promise<ApiResult<JobAssistantResponse>> {
    return this.send('GET', `/v1/jobs/${encodeURIComponent(jobId)}/assistant`)
  }

  async sendJobAssistantMessage(
    jobId: string,
    payload: JobAssistantMessageRequest
  ): Promise<ApiResult<JobAssistantResponse>> {
    return this.send(
      'POST',
      `/v1/jobs/${encodeURIComponent(jobId)}/assistant/messages`,
      payload
    )
  }

  async retryJobAssistantTurn(
    jobId: string,
    turnId: string,
    payload: JobAssistantTurnRequest
  ): Promise<ApiResult<JobAssistantResponse>> {
    return this.send(
      'POST',
      `/v1/jobs/${encodeURIComponent(jobId)}/assistant/turns/${encodeURIComponent(turnId)}/retry`,
      payload
    )
  }

  async cancelJobAssistantTurn(
    jobId: string,
    turnId: string,
    payload: JobAssistantTurnRequest
  ): Promise<ApiResult<JobAssistantResponse>> {
    return this.send(
      'POST',
      `/v1/jobs/${encodeURIComponent(jobId)}/assistant/turns/${encodeURIComponent(turnId)}/cancel`,
      payload
    )
  }

  async confirmJobAssistantTurn(
    jobId: string,
    turnId: string,
    payload: JobAssistantConfirmationRequest
  ): Promise<ApiResult<JobAssistantResponse>> {
    return this.send(
      'POST',
      `/v1/jobs/${encodeURIComponent(jobId)}/assistant/turns/${encodeURIComponent(turnId)}/confirm`,
      payload
    )
  }

  async deleteJobAssistant(
    jobId: string,
    payload: {
      expectedSessionId: string
      expectedRevision: number
      confirmed: true
    }
  ): Promise<ApiResult<null>> {
    return this.send(
      'DELETE',
      `/v1/jobs/${encodeURIComponent(jobId)}/assistant`,
      payload
    )
  }

  async saveCurrentStudentResume(
    payload: StudentResumeSaveRequest,
    options: { signal?: AbortSignal } = {}
  ): Promise<ApiResult<StudentResumeDocument>> {
    return this.send(
      'PUT',
      '/v1/resumes/current',
      payload,
      DEFAULT_TIMEOUT_MS,
      options.signal
    )
  }

  async deleteCurrentStudentResume(): Promise<ApiResult<null>> {
    return this.send('DELETE', '/v1/resumes/current')
  }

  async interviewStudentResume(
    payload: StudentResumeInterviewRequest,
    options: { signal?: AbortSignal } = {}
  ): Promise<ApiResult<StudentResumeInterviewResponse>> {
    return this.send(
      'POST',
      '/v1/resumes/interview',
      payload,
      70_000,
      options.signal
    )
  }

  async renderCurrentStudentResumePdf(payload: {
    expectedRevision: number
  }): Promise<ApiResult<StudentResumePdf>> {
    let bodyReadInterrupted = false
    const result = await this.perform<StudentResumePdf>(
      `${this.baseUrl}/v1/resumes/current/pdf`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      90_000,
      async (response) => {
        const revision = Number(response.headers.get('X-Resume-Revision'))
        const template = response.headers.get('X-Resume-Template')
        const sha256 = response.headers.get('X-Resume-Sha256') ?? ''
        if (
          !response.headers.get('Content-Type')?.includes('application/pdf') ||
          revision !== payload.expectedRevision ||
          !Number.isSafeInteger(revision) ||
          revision < 1 ||
          !isStudentResumeTemplate(template) ||
          !/^[a-f0-9]{64}$/u.test(sha256)
        )
          throw new Error('Invalid PDF metadata')
        const read = await readStudentPdfBytes(response)
        if (read.kind !== 'ok') {
          bodyReadInterrupted = read.kind === 'network_error'
          throw new Error('Incomplete or oversized PDF response')
        }
        const bytes = read.bytes
        if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') {
          throw new Error('Invalid PDF signature')
        }
        const integrity = await verifyStudentPdfBytes(bytes, sha256)
        if (integrity === 'mismatch') throw new Error('PDF byte hash mismatch')
        const inspection =
          integrity === 'verified'
            ? parseStudentPdfInspection(
                response.headers.get('X-Resume-Inspection'),
                {
                  revision,
                  template: template as StudentResumeTemplate,
                  sha256,
                }
              )
            : undefined
        const encodedName = response.headers.get('X-Resume-Filename')
        const filename = encodedName
          ? decodeURIComponent(encodedName)
          : '简历.pdf'
        return {
          blob: new Blob([bytes], { type: 'application/pdf' }),
          revision,
          template: template as StudentResumeTemplate,
          sha256,
          filename: filename.replace(/[\\/\r\n]/gu, '-'),
          integrity,
          ...(inspection ? { inspection } : {}),
        }
      }
    )
    if (
      bodyReadInterrupted &&
      result.kind === 'error' &&
      result.error.code === 'invalid_response'
    ) {
      return {
        ...result,
        error: {
          ...result.error,
          code: 'network_error',
          message: '连接中断，未能收到完整 PDF。请保留当前修改并重试。',
        },
      }
    }
    return result
  }

  /** Uploads stay pending until a user explicitly sends them from the composer. */
  async importStudentResumeMaterials(
    payload: StudentResumeMaterialRequest,
    files: File[],
    options: { signal?: AbortSignal } = {}
  ): Promise<ApiResult<StudentResumeInterviewResponse>> {
    const form = new FormData()
    form.append('requestId', payload.requestId)
    form.append('draftRevision', String(payload.draftRevision))
    form.append('message', payload.message)
    form.append('recentHistory', JSON.stringify(payload.recentHistory))
    for (const file of files) form.append('files', file, file.name)
    return this.perform<StudentResumeInterviewResponse>(
      `${this.baseUrl}/v1/resumes/materials`,
      {
        method: 'POST',
        body: form,
        ...(options.signal ? { signal: options.signal } : {}),
      },
      UPLOAD_TIMEOUT_MS
    )
  }

  private async send<T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
    timeoutMs: number = DEFAULT_TIMEOUT_MS,
    signal?: AbortSignal
  ): Promise<ApiResult<T>> {
    return this.perform<T>(
      `${this.baseUrl}${path}`,
      {
        method,
        ...(signal ? { signal } : {}),
        headers: {
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      timeoutMs
    )
  }

  /**
   * Shared request/response handling: attaches the request id, unwraps the
   * `{ data, meta }` / `{ error, meta }` envelope, and never throws for an
   * HTTP or network failure.
   *
   * Every request is bounded by a timeout. Without one, a backend that accepts
   * the connection but never answers would leave the UI in `loading` forever —
   * a spinner with no retry and no explanation, which is exactly the kind of
   * dead end this frontend must not have.
   */
  private async perform<T>(
    url: string,
    init: RequestInit,
    timeoutMs: number = DEFAULT_TIMEOUT_MS,
    decodeSuccess?: (response: Response) => Promise<T>
  ): Promise<ApiResult<T>> {
    const requestId = this.requestIdFactory()
    const controller = new AbortController()
    const cancelFromCaller = () => controller.abort()
    if (init.signal?.aborted) controller.abort()
    else
      init.signal?.addEventListener('abort', cancelFromCaller, { once: true })
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const cancelled = () => Boolean(init.signal?.aborted)
    const timedOut = () => controller.signal.aborted && !cancelled()
    const cleanup = () => {
      clearTimeout(timer)
      init.signal?.removeEventListener('abort', cancelFromCaller)
    }

    let response: Response
    try {
      response = await this.fetchImpl(url, {
        ...init,
        signal: controller.signal,
        // The API can run with session-cookie auth; `include` is required for
        // the cookie to travel on cross-origin dev requests (integration rule
        // #7). It is harmless while auth is disabled server-side.
        credentials: 'include',
        headers: {
          ...(init.headers ?? {}),
          'X-Request-Id': requestId,
        },
      })
    } catch (error) {
      cleanup()
      if (cancelled()) {
        return {
          kind: 'error',
          error: { code: 'cancelled', message: '已停止本轮请求。', requestId },
        }
      }
      if (timedOut()) {
        return {
          kind: 'error',
          error: {
            code: 'timeout',
            message: `请求超过 ${Math.round(timeoutMs / 1000)} 秒没有响应`,
            requestId,
          },
        }
      }
      return {
        kind: 'error',
        error: {
          code: 'network_error',
          message: error instanceof Error ? error.message : '无法连接到后端',
          requestId,
        },
      }
    }

    if (response.ok && decodeSuccess) {
      try {
        return {
          kind: 'ok',
          data: await decodeSuccess(response),
          requestId: response.headers.get('X-Request-Id') ?? requestId,
        }
      } catch {
        return {
          kind: 'error',
          error: {
            code: cancelled()
              ? 'cancelled'
              : timedOut()
                ? 'timeout'
                : 'invalid_response',
            message: cancelled()
              ? '已停止本轮请求。'
              : timedOut()
                ? 'PDF 下载超时，请重试。'
                : '未收到当前简历的完整 PDF，请重新生成预览。',
            status: response.status,
            requestId,
          },
        }
      } finally {
        cleanup()
      }
    }
    const headerRequestId = response.headers?.get?.('X-Request-Id') ?? undefined
    const fallbackRequestId = headerRequestId ?? requestId

    // Read the body as text rather than `json()`. Several routes answer 204
    // with a deliberately empty body (`POST /v1/auth/logout`, `DELETE
    // /v1/profile`), and `response.json()` rejects on those — which turned
    // every successful logout into an `invalid_response` error that no caller
    // could tell apart from a real transport failure.
    let body: string
    try {
      body = await response.text()
    } catch {
      return {
        kind: 'error',
        error: {
          code: cancelled()
            ? 'cancelled'
            : timedOut()
              ? 'timeout'
              : 'network_error',
          message: cancelled()
            ? '已停止本轮请求。'
            : '连接中断或超时，未能确认请求结果。请保留当前修改并重试。',
          requestId: fallbackRequestId,
        },
      }
    } finally {
      cleanup()
    }
    if (body.trim().length === 0) {
      if (!response.ok) {
        return {
          kind: 'error',
          error: {
            code: 'unknown_error',
            message: `请求失败（${response.status}）`,
            status: response.status,
            requestId: fallbackRequestId,
          },
        }
      }
      // A no-content response has no payload; the caller names `T` and knows
      // its route returns nothing, so `null` is the honest value here.
      return {
        kind: 'ok',
        data: null as unknown as T,
        requestId: fallbackRequestId,
      }
    }

    let payload: unknown
    try {
      payload = JSON.parse(body) as unknown
    } catch {
      return {
        kind: 'error',
        error: {
          code: 'invalid_response',
          message: '后端返回的不是合法 JSON',
          status: response.status,
          requestId: fallbackRequestId,
        },
      }
    }

    const envelope = (payload ?? {}) as {
      data?: T
      error?: {
        code?: string
        message?: string
        stage?: ApiFailure['stage']
        details?: ApiErrorDetail[]
      }
      meta?: { requestId?: string }
    }
    const resolvedRequestId =
      envelope.meta?.requestId ?? headerRequestId ?? requestId

    if (!response.ok || envelope.error) {
      return {
        kind: 'error',
        error: {
          code: envelope.error?.code ?? 'unknown_error',
          message: envelope.error?.message ?? `请求失败（${response.status}）`,
          ...(envelope.error?.stage ? { stage: envelope.error.stage } : {}),
          ...(envelope.error?.details
            ? { details: envelope.error.details }
            : {}),
          requestId: resolvedRequestId,
          status: response.status,
        },
      }
    }

    return {
      kind: 'ok',
      data: envelope.data as T,
      requestId: resolvedRequestId,
    }
  }
}
