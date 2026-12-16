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

import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { chmod, mkdir } from 'node:fs/promises'
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http'
import { dirname, resolve } from 'node:path'
import {
  type AgentValidationStage,
  ArtifactInputError,
  buildPdfInspectionSummary,
  CandidateValidationError,
  ChatRequestSchema,
  createEmptyStudentResumeDraft,
  createHashEmbeddingClient,
  createOfflineAssistantLlm,
  createOfflineLlmClient,
  createOpenAICompatibleClientFromEnv,
  createTransformersEmbeddingClient,
  DraftValidationError,
  encodeInspectionHeader,
  getExpectedPdfKeys,
  InMemoryRunStore,
  type InputFile,
  InteractionAnswerSchema,
  interviewStudentResume,
  type LlmClient,
  LlmConfigurationError,
  LlmRequestError,
  ParagraphRewriteError,
  type ParagraphRewriteRequest,
  ParagraphRewriteRequestSchema,
  type PdfInspectionSummary,
  PdfInspector,
  ResumeAgentRunService,
  type ResumeAgentRunServiceOptions,
  ResumeTailoringAgent,
  type ResumeTailoringAgentOptions,
  ResumeVersionError,
  RunAnswerError,
  type RunStore,
  runStudentResumeAgent,
  SqliteRunStore,
  STYLE_PRESETS,
  StructuredOutputValidationError,
  StudentResumeAgentTraceSchema,
  StudentResumeInterviewError,
  TailorResumeRequestSchema,
  validateParagraphRewriteRequest,
} from '@yamlresume/resume-agent'
import {
  ASSISTANT_MESSAGE_MAX_LENGTH,
  AssistantRuntimeError,
  JobAssistantRuntime,
} from './assistant-runtime'
import {
  type AuthCredentials,
  AuthError,
  AuthService,
  type AuthSession,
  type AuthUser,
  type StoredJobRecord,
  type WorkRateLimitPolicy,
} from './auth'
import { AuthStudentResumeConfirmationStore } from './auth-student-resume-confirmation-store'
import { createSmtpEmailPort, readSmtpConfig } from './email'
import {
  JobRunCoordinator,
  type JobRunStartOutcome,
} from './job-run-coordinator'
import {
  AuthServiceJobStore,
  InMemoryJobStore,
  type JobStore,
  SqliteLocalJobStore,
} from './job-store'
import {
  JOB_LIST_LIMIT,
  JobCreateRequestSchema,
  JobDeleteRequestSchema,
  type JobFields,
  JobFieldsSchema,
  type JobRecord,
  JobRecordSchema,
  JobRunStartRequestSchema,
  JobRunSummarySchema,
  JobUpdateRequestSchema,
} from './jobs'
import {
  MultipartRequestError,
  parseAnswerMultipartRequest,
  parseMultipartRequest,
} from './multipart'
import { readOAuthProviders } from './oauth'
import {
  PROFILE_MATERIAL_LIMIT,
  ProfilePayloadSchema,
  parseStoredProfile,
  serializeProfile,
} from './profile'
import {
  assertPublicDeploymentConfiguration,
  isPublicPdfCompilerProcessConfigured,
} from './public-deployment'
import {
  parseStudentMaterialRequest,
  prepareStudentMaterials,
  STUDENT_MATERIAL_MAX_BODY_BYTES,
  STUDENT_MATERIAL_MAX_FILE_BYTES,
  STUDENT_MATERIAL_MAX_FILES,
  STUDENT_MATERIAL_MAX_TOTAL_BYTES,
  StudentMaterialRequestError,
} from './student-materials'
import {
  planStudentResumeConfirmation,
  StudentResumeConfirmationError,
} from './student-resume-confirmation'
import {
  createInMemoryStudentResumeConfirmationStores,
  SqliteStudentResumeConfirmationStore,
  StudentResumeConfirmationStorageError,
  type StudentResumeConfirmationStore,
} from './student-resume-confirmation-store'
import {
  renderStudentResumePdf,
  type StudentReactivePdfCompiler,
  StudentResumeInterviewHttpRequestSchema,
  type StudentResumePdfCompiler,
  StudentResumePdfRequestSchema,
  StudentResumeSaveRequestSchema,
} from './student-resume-http'
import {
  AuthStudentResumeDocumentStore,
  InMemoryStudentResumeDocumentStore,
  SqliteStudentResumeDocumentStore,
  type StudentResumeDocument,
  type StudentResumeDocumentStore,
} from './student-resume-store'
import {
  beginStudentResumeTask,
  fingerprintStudentResumeRequest,
  finishStudentResumeTask,
  interruptStudentResumeTask,
  StudentResumeTaskRequestError,
  type StudentResumeTaskReservation,
  studentResumeTaskView,
  taskMaterialMetadata,
} from './student-resume-task'
import {
  AuthStudentResumeTaskStore,
  InMemoryStudentResumeTaskStore,
  SqliteStudentResumeTaskStore,
  type StudentResumeTaskDocument,
  type StudentResumeTaskStore,
  StudentResumeTaskStoreError,
} from './student-resume-task-store'

const DEFAULT_PORT = 8787
const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_RECOVERY_LIMIT = 100
const DEFAULT_DATABASE_PATH = '.data/resume-agent/runs.sqlite'
const DEFAULT_AUTH_DATABASE_PATH = '.data/resume-agent/auth.sqlite'
const DEFAULT_STUDENT_RESUME_DATABASE_PATH =
  '.data/resume-agent/student-resumes.sqlite'
const DEFAULT_ALLOWED_ORIGIN = 'http://localhost:5173'
const DEFAULT_WORK_RATE_LIMIT = 10
const DEFAULT_WORK_RATE_WINDOW_MS = 15 * 60 * 1_000
const DEFAULT_TASK_LEASE_MS = 60_000
const DEFAULT_TASK_POLL_MS = 1_000
const DEFAULT_TASK_RETRY_ELAPSED_MS = 15 * 60 * 1_000
const JSON_BODY_BYTES = 1_000_000
const STUDENT_RESUME_BODY_BYTES = 512 * 1024
const MAX_CONCURRENT_STUDENT_RESUME_PDFS = 2
let activeStudentResumePdfs = 0
const assistantServerCloseHooks = new WeakMap<Server, () => Promise<void>>()
const API_VERSION = 'v1'

export async function closeAgentApiBackground(server: Server): Promise<void> {
  await assistantServerCloseHooks.get(server)?.()
}

export const API_ROUTES = [
  { method: 'get', path: '/healthz' },
  { method: 'get', path: '/v1/capabilities' },
  { method: 'post', path: '/v1/auth/register' },
  { method: 'post', path: '/v1/auth/login' },
  { method: 'get', path: '/v1/auth/me' },
  { method: 'post', path: '/v1/auth/logout' },
  { method: 'post', path: '/v1/auth/password-reset' },
  { method: 'post', path: '/v1/auth/password-reset/confirm' },
  { method: 'get', path: '/v1/auth/oauth/{provider}/start' },
  { method: 'get', path: '/v1/auth/oauth/{provider}/callback' },
  { method: 'post', path: '/v1/chat' },
  { method: 'get', path: '/v1/provider-credentials' },
  { method: 'put', path: '/v1/provider-credentials/{providerId}' },
  { method: 'delete', path: '/v1/provider-credentials/{providerId}' },
  { method: 'get', path: '/v1/profile' },
  { method: 'put', path: '/v1/profile' },
  { method: 'delete', path: '/v1/profile' },
  { method: 'get', path: '/v1/jobs' },
  { method: 'post', path: '/v1/jobs' },
  { method: 'get', path: '/v1/jobs/{id}' },
  { method: 'put', path: '/v1/jobs/{id}' },
  { method: 'delete', path: '/v1/jobs/{id}' },
  { method: 'post', path: '/v1/jobs/{id}/runs' },
  { method: 'post', path: '/v1/jobs/{id}/runs/{runId}/retry' },
  { method: 'get', path: '/v1/jobs/{id}/assistant' },
  { method: 'delete', path: '/v1/jobs/{id}/assistant' },
  { method: 'post', path: '/v1/jobs/{id}/assistant/messages' },
  { method: 'post', path: '/v1/jobs/{id}/assistant/turns/{turnId}/retry' },
  { method: 'post', path: '/v1/jobs/{id}/assistant/turns/{turnId}/cancel' },
  { method: 'post', path: '/v1/jobs/{id}/assistant/turns/{turnId}/confirm' },
  { method: 'get', path: '/v1/resumes/current' },
  { method: 'put', path: '/v1/resumes/current' },
  { method: 'delete', path: '/v1/resumes/current' },
  { method: 'post', path: '/v1/resumes/current/pdf' },
  { method: 'post', path: '/v1/resumes/interview' },
  { method: 'post', path: '/v1/resumes/materials' },
  { method: 'get', path: '/v1/resumes/task' },
  { method: 'post', path: '/v1/tailor-resume' },
  { method: 'post', path: '/v1/runs' },
  { method: 'get', path: '/v1/runs/{id}' },
  { method: 'delete', path: '/v1/runs/{id}' },
  { method: 'post', path: '/v1/runs/{id}/rewrite-suggestion' },
  { method: 'post', path: '/v1/runs/{id}/answers' },
  { method: 'get', path: '/v1/runs/{id}/versions' },
  { method: 'post', path: '/v1/runs/{id}/versions' },
  { method: 'get', path: '/v1/runs/{id}/versions/{versionId}' },
] as const

interface ApiMeta {
  apiVersion: typeof API_VERSION
  requestId: string
}

interface ApiErrorDetail {
  path?: string
  message: string
}

interface ApiErrorBody {
  error: {
    code: string
    message: string
    stage?: AgentValidationStage
    details?: ApiErrorDetail[]
  }
  meta: ApiMeta
}

interface ApiSuccessBody<T> {
  data: T
  meta: ApiMeta
}

function json<T>(
  response: ServerResponse,
  status: number,
  body: ApiSuccessBody<T> | ApiErrorBody,
  requestId: string
): void {
  const serialized = JSON.stringify(body)
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Content-Length', Buffer.byteLength(serialized))
  response.setHeader('X-Request-Id', requestId)
  response.end(serialized)
}

function success<T>(
  response: ServerResponse,
  status: number,
  data: T,
  requestId: string
): void {
  json(
    response,
    status,
    {
      data,
      meta: { apiVersion: API_VERSION, requestId },
    },
    requestId
  )
}

function noContent(response: ServerResponse, requestId: string): void {
  response.statusCode = 204
  response.setHeader('X-Request-Id', requestId)
  response.end()
}

function error(
  response: ServerResponse,
  status: number,
  code: string,
  message: string,
  requestId: string,
  details?: ApiErrorDetail[],
  stage?: AgentValidationStage
): void {
  json(
    response,
    status,
    {
      error: {
        code,
        message,
        ...(stage ? { stage } : {}),
        ...(details?.length ? { details } : {}),
      },
      meta: { apiVersion: API_VERSION, requestId },
    },
    requestId
  )
}

function writeJobRunOutcome(
  response: ServerResponse,
  outcome: JobRunStartOutcome,
  requestId: string
): void {
  if (outcome.kind === 'accepted') {
    success(response, 202, outcome.data, requestId)
    return
  }
  if (outcome.retryAfter !== undefined) {
    response.setHeader('Retry-After', String(outcome.retryAfter))
  }
  error(
    response,
    outcome.status,
    outcome.code,
    outcome.message,
    requestId,
    outcome.details
  )
}

function authErrorResponse(
  response: ServerResponse,
  authError: unknown,
  requestId: string
): void {
  if (!(authError instanceof AuthError)) {
    error(
      response,
      500,
      'authentication_failed',
      'Authentication operation failed',
      requestId
    )
    return
  }
  switch (authError.code) {
    case 'invalid_registration':
    case 'invalid_provider_credential':
    case 'invalid_profile':
      error(response, 400, authError.code, authError.message, requestId)
      return
    case 'invalid_student_resume':
      error(response, 400, authError.code, authError.message, requestId)
      return
    case 'student_resume_unavailable':
      error(response, 503, authError.code, authError.message, requestId)
      return
    case 'user_exists':
      error(response, 409, authError.code, authError.message, requestId)
      return
    case 'invalid_credentials':
    case 'invalid_invite_code':
      error(response, 403, authError.code, authError.message, requestId)
      return
    case 'invalid_reset_token':
      error(response, 400, authError.code, authError.message, requestId)
      return
    case 'reset_rate_limited':
      error(response, 429, authError.code, authError.message, requestId)
      return
    case 'oauth_unavailable':
    case 'invalid_oauth_state':
    case 'oauth_email_unverified':
    case 'oauth_email_unavailable':
    case 'oauth_failed':
      error(response, 400, authError.code, authError.message, requestId)
      return
    case 'not_authenticated':
      error(response, 401, authError.code, authError.message, requestId)
      return
    case 'login_rate_limited':
      response.setHeader('Retry-After', '900')
      error(response, 429, authError.code, authError.message, requestId)
      return
    case 'credential_not_found':
    case 'run_not_found':
      error(response, 404, authError.code, authError.message, requestId)
      return
    default:
      error(
        response,
        500,
        'authentication_failed',
        'Authentication operation failed',
        requestId
      )
  }
}

export interface AgentApiAuthOptions {
  service: AuthService
  allowedOrigin: string
  secureCookies: boolean
}

interface AuthenticatedRequest {
  user: AuthUser
  token: string
}

function sessionCookieName(auth: AgentApiAuthOptions): string {
  return auth.secureCookies ? '__Host-yamlresume_session' : 'yamlresume_session'
}

function acquireStudentResumePdfSlot(): (() => void) | undefined {
  if (activeStudentResumePdfs >= MAX_CONCURRENT_STUDENT_RESUME_PDFS) {
    return undefined
  }
  activeStudentResumePdfs += 1
  let released = false
  return () => {
    if (released) return
    released = true
    activeStudentResumePdfs = Math.max(0, activeStudentResumePdfs - 1)
  }
}

function readSessionToken(
  request: IncomingMessage,
  auth: AgentApiAuthOptions
): string | undefined {
  const name = sessionCookieName(auth)
  const values = (request.headers.cookie ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`))
    .map((part) => part.slice(name.length + 1))
  if (values.length !== 1 || !/^[A-Za-z0-9_-]{43}$/u.test(values[0] ?? '')) {
    return undefined
  }
  return values[0]
}

function setSessionCookie(
  response: ServerResponse,
  auth: AgentApiAuthOptions,
  session: AuthSession
): void {
  // `Expires` only for a remembered session. Without it the browser treats
  // the cookie as session-scoped and drops it on close, which is exactly what
  // an unticked "remember me" should mean.
  const expiry = session.persistent
    ? `; Expires=${new Date(session.expiresAt).toUTCString()}`
    : ''
  response.setHeader(
    'Set-Cookie',
    `${sessionCookieName(auth)}=${session.token}; Path=/; HttpOnly; SameSite=Lax${expiry}${auth.secureCookies ? '; Secure' : ''}`
  )
}

function clearSessionCookie(
  response: ServerResponse,
  auth: AgentApiAuthOptions
): void {
  response.setHeader(
    'Set-Cookie',
    `${sessionCookieName(auth)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${auth.secureCookies ? '; Secure' : ''}`
  )
}

function allowCors(
  request: IncomingMessage,
  response: ServerResponse,
  auth: AgentApiAuthOptions | undefined,
  noAuthAllowedOrigin?: string
): boolean {
  const origin = request.headers.origin
  let allowed = true

  if (auth) {
    // Keep the authenticated runtime's existing exact-origin policy.
    if (origin === auth.allowedOrigin) {
      response.setHeader('Access-Control-Allow-Origin', origin)
      response.setHeader('Access-Control-Allow-Credentials', 'true')
      response.setHeader('Vary', 'Origin')
    }
    allowed = !origin || origin === auth.allowedOrigin
  } else if (origin) {
    allowed =
      noAuthAllowedOrigin !== undefined
        ? origin === noAuthAllowedOrigin
        : isLocalBrowserOrigin(origin)
    if (allowed) {
      response.setHeader('Access-Control-Allow-Origin', origin)
      response.setHeader('Access-Control-Allow-Credentials', 'true')
      response.setHeader('Vary', 'Origin')
    }
  }

  response.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Request-Id'
  )
  response.setHeader(
    'Access-Control-Allow-Methods',
    'GET, POST, PUT, DELETE, OPTIONS'
  )
  response.setHeader(
    'Access-Control-Expose-Headers',
    'X-Request-Id, Retry-After, X-Resume-Revision, X-Resume-Template, X-Resume-Sha256, X-Resume-Filename, X-Resume-Inspection'
  )
  return allowed
}

function parseHttpOrigin(value: string): URL | undefined {
  try {
    const url = new URL(value)
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    ) {
      return undefined
    }
    return url
  } catch {
    return undefined
  }
}

function isLocalBrowserOrigin(origin: string): boolean {
  const url = parseHttpOrigin(origin)
  if (!url || url.origin !== origin) return false
  return url.hostname === 'localhost' || url.hostname === '127.0.0.1'
}

function configuredNoAuthCorsOrigin(
  value: string | undefined
): string | undefined {
  const configured = value?.trim()
  if (!configured) return undefined
  const url = parseHttpOrigin(configured)
  if (!url) throw new AgentApiRuntimeError('invalid_configuration')
  // A wildcard cannot be combined with credentials and would expose local
  // single-user data to every website. Configure one exact trusted origin.
  return url.origin
}

async function readJson(
  request: IncomingMessage,
  maxBytes = JSON_BODY_BYTES
): Promise<unknown> {
  let size = 0
  const chunks: Buffer[] = []

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > maxBytes) {
      throw new Error(`JSON request body exceeds ${maxBytes} bytes`)
    }
    chunks.push(buffer)
  }

  const body = Buffer.concat(chunks).toString('utf8')
  if (!body.trim()) {
    throw new Error('Request body is required')
  }

  try {
    return JSON.parse(body) as unknown
  } catch {
    throw new Error('Request body must be valid JSON')
  }
}

function getErrorMessage(value: unknown): string {
  return value instanceof Error ? value.message : 'Unexpected server error'
}

function paragraphRewriteErrorResponse(
  response: ServerResponse,
  rewriteError: ParagraphRewriteError,
  requestId: string
): void {
  const details: Record<
    ParagraphRewriteError['code'],
    { status: number; message: string }
  > = {
    invalid_rewrite_request: {
      status: 400,
      message: 'Check the paragraph rewrite request and try again.',
    },
    invalid_rewrite_document: {
      status: 400,
      message: 'The current resume draft is invalid. Reload it and try again.',
    },
    unsupported_rewrite_target: {
      status: 409,
      message: 'This resume paragraph cannot be rewritten here.',
    },
    stale_rewrite_target: {
      status: 409,
      message: 'The selected paragraph changed. Select it again and retry.',
    },
    invalid_rewrite_output: {
      status: 422,
      message: 'The model did not return a valid paragraph suggestion.',
    },
    unsupported_rewrite_fact: {
      status: 422,
      message:
        'The suggestion contains a claim the source material cannot support.',
    },
  }
  const detail = details[rewriteError.code]
  error(response, detail.status, rewriteError.code, detail.message, requestId)
}

function getRequestId(request: IncomingMessage): string {
  const requested = request.headers['x-request-id']
  return typeof requested === 'string' && requested.trim().length > 0
    ? requested.slice(0, 128)
    : randomUUID()
}

async function authenticateRequest(
  request: IncomingMessage,
  auth: AgentApiAuthOptions
): Promise<AuthenticatedRequest | undefined> {
  const token = readSessionToken(request, auth)
  if (!token) return undefined
  try {
    return { token, user: await auth.service.authenticate(token) }
  } catch (authError) {
    if (
      authError instanceof AuthError &&
      authError.code === 'not_authenticated'
    ) {
      return undefined
    }
    throw authError
  }
}

async function requireAuthenticatedRequest(
  request: IncomingMessage,
  response: ServerResponse,
  auth: AgentApiAuthOptions,
  requestId: string
): Promise<AuthenticatedRequest | undefined> {
  try {
    const identity = await authenticateRequest(request, auth)
    if (!identity) throw new AuthError('not_authenticated')
    return identity
  } catch (authError) {
    authErrorResponse(response, authError, requestId)
    return undefined
  }
}

async function admitModelWork(
  response: ServerResponse,
  auth: AgentApiAuthOptions,
  user: AuthUser,
  policy: WorkRateLimitPolicy,
  requestId: string
): Promise<boolean> {
  try {
    const decision = await auth.service.consumeWorkQuota(user.id, policy)
    if (decision.allowed) return true
    response.setHeader('Retry-After', String(decision.retryAfterSeconds))
    error(
      response,
      429,
      'work_rate_limited',
      'Too many model-backed requests; try again later.',
      requestId
    )
    return false
  } catch (authError) {
    authErrorResponse(response, authError, requestId)
    return false
  }
}

/**
 * Invitation codes that gate registration.
 *
 * Empty means registration is open — that is the development and
 * single-operator default. When codes are configured, a would-be account must
 * present one, which is what lets the browser-level gate be removed without
 * leaving sign-up open to the whole internet.
 */
function readInviteCodes(env: NodeJS.ProcessEnv): string[] {
  return (env.RESUME_AGENT_INVITE_CODES ?? '')
    .split(',')
    .map((code) => code.trim())
    .filter((code) => code.length > 0)
}

/** Compares without leaking length or prefix through timing. */
function matchesInviteCode(
  supplied: string,
  codes: readonly string[]
): boolean {
  const suppliedBytes = Buffer.from(supplied, 'utf8')
  let matched = false
  for (const code of codes) {
    const codeBytes = Buffer.from(code, 'utf8')
    // timingSafeEqual throws on a length mismatch, so lengths are compared
    // first and the result folded in rather than short-circuiting.
    const sameLength = suppliedBytes.length === codeBytes.length
    const candidate = sameLength
      ? suppliedBytes
      : Buffer.alloc(codeBytes.length)
    if (timingSafeEqual(candidate, codeBytes) && sameLength) {
      matched = true
    }
  }
  return matched
}

function authCredentials(
  payload: unknown
): (AuthCredentials & { inviteCode?: string }) | undefined {
  if (
    typeof payload !== 'object' ||
    payload === null ||
    Array.isArray(payload)
  ) {
    return undefined
  }
  const record = payload as Record<string, unknown>
  if (
    Object.keys(record).some(
      (key) =>
        key !== 'email' &&
        key !== 'password' &&
        key !== 'remember' &&
        key !== 'inviteCode'
    )
  ) {
    return undefined
  }
  const { email, password, remember, inviteCode } = record
  // `remember` is optional; anything that is not a boolean is rejected rather
  // than coerced, so a typo cannot silently produce a persistent session.
  if (remember !== undefined && typeof remember !== 'boolean') {
    return undefined
  }
  if (inviteCode !== undefined && typeof inviteCode !== 'string') {
    return undefined
  }
  return typeof email === 'string' && typeof password === 'string'
    ? {
        email,
        password,
        remember: remember === true,
        ...(typeof inviteCode === 'string' ? { inviteCode } : {}),
      }
    : undefined
}

function providerApiKey(payload: unknown): string | undefined {
  if (
    typeof payload !== 'object' ||
    payload === null ||
    Array.isArray(payload)
  ) {
    return undefined
  }
  const record = payload as Record<string, unknown>
  if (Object.keys(record).some((key) => key !== 'apiKey')) return undefined
  const { apiKey } = record
  return typeof apiKey === 'string' ? apiKey : undefined
}

async function readPayload(request: IncomingMessage): Promise<unknown> {
  const contentType = request.headers['content-type']?.split(';')[0].trim()
  if (contentType === 'application/json' || !contentType) {
    return readJson(request)
  }
  if (contentType === 'multipart/form-data') {
    return parseMultipartRequest(request)
  }
  throw new Error(
    'Unsupported Content-Type. Use application/json or multipart/form-data'
  )
}

function validationDetails(
  issues: Array<{ path: PropertyKey[]; message: string }>
): ApiErrorDetail[] {
  return issues.map((issue) => ({
    ...(issue.path.length ? { path: issue.path.join('.') } : {}),
    message: issue.message,
  }))
}

interface AgentApiRuntimeCapabilities {
  providerConfigured: boolean
  providerMode?: 'offline' | 'model' | 'unconfigured'
  runStore: 'memory' | 'sqlite'
  authentication: 'enabled' | 'disabled'
  oauthProviders?: Array<{ id: string; label: string }>
  /** Whether a new account needs an invitation code. */
  registration?: 'open' | 'invite'
  /**
   * Present only when this server has accounts, because a profile is stored
   * per account. Its absence is the client's signal that the profile routes
   * are unavailable, and its `materials` cap is the limit the editor enforces
   * — the frontend hard-codes neither.
   */
  profile?: { materials: number }
  /** Present only when semantic evidence retrieval is switched on. */
  semanticMatching?: string
  /** Shared account quota for requests that start new model-backed work. */
  workRateLimit?: { limit: number; windowSeconds: number }
}

function capabilities(runtime: AgentApiRuntimeCapabilities) {
  return {
    apiVersion: API_VERSION,
    endpoints: {
      health: 'GET /healthz',
      capabilities: 'GET /v1/capabilities',
      register: 'POST /v1/auth/register',
      login: 'POST /v1/auth/login',
      currentUser: 'GET /v1/auth/me',
      logout: 'POST /v1/auth/logout',
      requestPasswordReset: 'POST /v1/auth/password-reset',
      confirmPasswordReset: 'POST /v1/auth/password-reset/confirm',
      oauthStart: 'GET /v1/auth/oauth/:provider/start',
      oauthCallback: 'GET /v1/auth/oauth/:provider/callback',
      chat: 'POST /v1/chat',
      providerCredentials: 'GET/PUT/DELETE /v1/provider-credentials',
      jobs: {
        list: 'GET /v1/jobs',
        create: 'POST /v1/jobs',
        get: 'GET /v1/jobs/:id',
        update: 'PUT /v1/jobs/:id',
        delete: 'DELETE /v1/jobs/:id',
        startRun: 'POST /v1/jobs/:id/runs',
        retryRun: 'POST /v1/jobs/:id/runs/:runId/retry',
        getAssistant: 'GET /v1/jobs/:id/assistant',
        deleteAssistant: 'DELETE /v1/jobs/:id/assistant',
        sendAssistantMessage: 'POST /v1/jobs/:id/assistant/messages',
        retryAssistantTurn: 'POST /v1/jobs/:id/assistant/turns/:turnId/retry',
        cancelAssistantTurn: 'POST /v1/jobs/:id/assistant/turns/:turnId/cancel',
        confirmAssistantTurn:
          'POST /v1/jobs/:id/assistant/turns/:turnId/confirm',
      },
      // Advertised so a client can tell an older deployment (which has no
      // profile routes) from one whose profile is merely empty.
      profile: 'GET/PUT/DELETE /v1/profile',
      currentStudentResume: 'GET/PUT/DELETE /v1/resumes/current',
      renderStudentResumePdf: 'POST /v1/resumes/current/pdf',
      interviewStudentResume: 'POST /v1/resumes/interview',
      importStudentResumeMaterials: 'POST /v1/resumes/materials',
      getStudentResumeTask: 'GET /v1/resumes/task',
      tailorResume: 'POST /v1/tailor-resume',
      createRun: 'POST /v1/runs',
      getRun: 'GET /v1/runs/:id',
      deleteRun: 'DELETE /v1/runs/:id',
      suggestRewrite: 'POST /v1/runs/:id/rewrite-suggestion',
      answerRun: 'POST /v1/runs/:id/answers',
      listVersions: 'GET /v1/runs/:id/versions',
      saveVersion: 'POST /v1/runs/:id/versions',
      getVersion: 'GET /v1/runs/:id/versions/:versionId',
    },
    input: {
      requestContentTypes: ['application/json', 'multipart/form-data'],
      fileTypes: [
        'text/plain',
        'text/markdown',
        'text/html',
        'application/json',
        'application/yaml',
        'application/pdf',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.oasis.opendocument.text',
        'application/rtf',
        'image/png',
        'image/jpeg',
        'image/webp',
        'image/gif',
      ],
      limits: {
        jsonBodyBytes: JSON_BODY_BYTES,
        fileBytes: 12 * 1024 * 1024,
        totalMultipartBytes: 30 * 1024 * 1024,
        candidateFiles: 12,
        jobFiles: 8,
      },
    },
    output: {
      formats: [
        'yaml',
        'json',
        'markdown',
        'html',
        'latex',
        'pdf',
        'docx',
        'txt',
        'rtf',
        'odt',
      ],
      styles: Object.values(STYLE_PRESETS).map((style) => ({
        id: style.id,
        label: style.label,
        description: style.description,
        template: style.template,
      })),
      studentResumeTemplates: [
        { id: 'campus-clean', label: '校招清爽' },
        { id: 'modern-professional', label: '现代专业' },
        { id: 'academic-classic', label: '科研学术' },
        { id: 'executive-serif', label: '衬线商务' },
        { id: 'creative-sidebar', label: '创意侧栏' },
        { id: 'technical-compact', label: '技术紧凑' },
        { id: 'editorial-modern', label: '编辑现代' },
        { id: 'rr-bronzor', label: 'Reactive Resume · Bronzor' },
        { id: 'rr-leafish', label: 'Reactive Resume · Leafish' },
        { id: 'rr-pikachu', label: 'Reactive Resume · Pikachu' },
      ],
    },
    studentMaterials: {
      maxFiles: STUDENT_MATERIAL_MAX_FILES,
      maxFileBytes: STUDENT_MATERIAL_MAX_FILE_BYTES,
      maxTotalFileBytes: STUDENT_MATERIAL_MAX_TOTAL_BYTES,
      maxBodyBytes: STUDENT_MATERIAL_MAX_BODY_BYTES,
    },
    jobAssistant: {
      supportsInterviewPractice: true,
      maxAnswerLength: ASSISTANT_MESSAGE_MAX_LENGTH,
    },
    // Only advertised when the routes actually exist: accumulating a profile
    // needs an account to scope it to, and a server with auth off has none.
    ...(runtime.authentication === 'enabled'
      ? { profile: { materials: PROFILE_MATERIAL_LIMIT } }
      : {}),
    runtime,
  }
}

export interface AgentApiOptions {
  agent?: ResumeTailoringAgent
  runService?: ResumeAgentRunService
  auth?: AgentApiAuthOptions
  jobStore?: JobStore
  studentResumeStore?: StudentResumeDocumentStore
  studentResumeTaskStore?: StudentResumeTaskStore
  studentResumeConfirmationStore?: StudentResumeConfirmationStore
  studentResumePdfCompiler?: StudentResumePdfCompiler
  studentReactivePdfCompiler?: StudentReactivePdfCompiler
  studentPdfInspector?: Pick<PdfInspector, 'inspect'>
  /** `null` keeps interviews in guided mode without a model request. */
  studentResumeLlm?: LlmClient | null
  /** `null` leaves the Career Assistant unavailable in model mode. */
  assistantLlm?: LlmClient | null
  /** Clock injection for lease boundary tests. */
  now?: () => Date
  env?: NodeJS.ProcessEnv
  runtime?: Partial<AgentApiRuntimeCapabilities>
  workRateLimit?: WorkRateLimitPolicy
}

function storedJobFields(job: StoredJobRecord): JobFields {
  let payload: unknown
  try {
    payload = JSON.parse(job.payload)
  } catch {
    throw new AuthError('job_unavailable')
  }
  const parsed = JobFieldsSchema.safeParse(payload)
  if (!parsed.success) throw new AuthError('job_unavailable')
  return parsed.data
}

function jobRecord(job: StoredJobRecord, runs: JobRecord['runs']): JobRecord {
  return JobRecordSchema.parse({
    id: job.id,
    revision: job.revision,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...storedJobFields(job),
    runs,
  })
}

function validateAuthHttpOptions(auth: AgentApiAuthOptions): void {
  try {
    const origin = new URL(auth.allowedOrigin)
    if (
      origin.origin !== auth.allowedOrigin ||
      (origin.protocol !== 'http:' && origin.protocol !== 'https:') ||
      auth.secureCookies !== (origin.protocol === 'https:')
    ) {
      throw new Error('Invalid authentication origin')
    }
  } catch {
    throw new Error('Authentication requires an exact allowed origin')
  }
}

export interface AgentApiStartOptions extends AgentApiOptions {
  port?: number
  host?: string
  recoveryLimit?: number
  logger?: (message: string) => void
}

export type AgentApiRuntimeErrorCode =
  | 'invalid_configuration'
  | 'store_open_failed'
  | 'auth_open_failed'
  | 'student_resume_store_open_failed'
  | 'student_task_store_open_failed'
  | 'student_confirmation_store_open_failed'
  | 'job_store_open_failed'
  | 'listen_failed'

export class AgentApiRuntimeError extends Error {
  constructor(readonly code: AgentApiRuntimeErrorCode) {
    super(
      code === 'invalid_configuration'
        ? 'Agent API runtime configuration is invalid.'
        : code === 'store_open_failed'
          ? 'Agent API run store could not be opened.'
          : code === 'auth_open_failed'
            ? 'Agent API authentication store could not be opened.'
            : code === 'student_resume_store_open_failed'
              ? 'Agent API student resume store could not be opened.'
              : code === 'student_task_store_open_failed'
                ? 'Agent API student task store could not be opened.'
                : code === 'student_confirmation_store_open_failed'
                  ? 'Agent API student confirmation store could not be opened.'
                  : code === 'job_store_open_failed'
                    ? 'Agent API job store could not be opened.'
                    : 'Agent API could not start listening.'
    )
    this.name = 'AgentApiRuntimeError'
  }
}

export interface StartedAgentApiServer {
  server: Server
  url: string
  recoveredTasks: number
  runStore: 'memory' | 'sqlite'
  authentication: 'enabled' | 'disabled'
  close(): Promise<void>
}

export function createAgentApiServer(options: AgentApiOptions = {}): Server {
  if (options.auth) validateAuthHttpOptions(options.auth)
  const env = options.env ?? process.env
  const pdfInspector = options.studentPdfInspector ?? new PdfInspector({ env })
  const noAuthAllowedOrigin = options.auth
    ? undefined
    : configuredNoAuthCorsOrigin(env.CORS_ORIGIN)
  const defaultAgent = options.agent ? undefined : createDefaultAgent(env)
  const agent = options.agent ?? defaultAgent?.agent
  if (!agent) throw new Error('Agent API initialization failed')
  const defaultStudentStores =
    !options.auth &&
    !options.studentResumeStore &&
    !options.studentResumeTaskStore
      ? createInMemoryStudentResumeConfirmationStores()
      : undefined
  const studentResumeStore =
    options.studentResumeStore ??
    (options.auth
      ? new AuthStudentResumeDocumentStore(options.auth.service)
      : (defaultStudentStores?.documentStore ??
        new InMemoryStudentResumeDocumentStore()))
  const studentResumeTaskStore =
    options.studentResumeTaskStore ??
    (options.auth
      ? new AuthStudentResumeTaskStore(options.auth.service)
      : (defaultStudentStores?.taskStore ??
        new InMemoryStudentResumeTaskStore()))
  // An unknown injected store cannot be made atomic by two sequential writes.
  const studentResumeConfirmationStore =
    options.studentResumeConfirmationStore ??
    (!options.studentResumeStore && !options.studentResumeTaskStore
      ? options.auth
        ? new AuthStudentResumeConfirmationStore(options.auth.service)
        : defaultStudentStores?.confirmationStore
      : undefined)
  const studentResumeLlm =
    options.studentResumeLlm !== undefined
      ? options.studentResumeLlm
      : (defaultAgent?.studentResumeLlm ?? null)
  const runService = options.runService ?? new ResumeAgentRunService(agent)
  const jobStore =
    options.jobStore ??
    (options.auth
      ? new AuthServiceJobStore(options.auth.service)
      : new InMemoryJobStore())
  // Registration policy is deployment configuration, not an account rule, so
  // it is read here where both the capabilities payload and the register
  // handler can see it.
  const inviteCodes = readInviteCodes(env)
  const workRateLimit = options.auth
    ? readWorkRateLimitPolicy(options.workRateLimit, env)
    : undefined
  const providerMode =
    options.runtime?.providerMode ?? defaultAgent?.providerMode
  const assistantMode = providerMode === 'offline' ? 'offline' : 'model'
  const assistantLlm =
    options.assistantLlm !== undefined
      ? options.assistantLlm
      : assistantMode === 'offline'
        ? createOfflineAssistantLlm()
        : (defaultAgent?.studentResumeLlm ?? null)
  const jobRunCoordinator = new JobRunCoordinator({
    jobStore,
    studentResumeStore,
    runService,
    workRateLimit,
    authenticated: options.auth !== undefined,
  })

  const runtime: AgentApiRuntimeCapabilities = {
    providerConfigured:
      options.runtime?.providerConfigured ??
      (options.agent ? true : (defaultAgent?.providerConfigured ?? false)),
    providerMode,
    runStore: options.runtime?.runStore ?? 'memory',
    authentication:
      options.runtime?.authentication ??
      (options.auth ? 'enabled' : 'disabled'),
    oauthProviders:
      options.runtime?.oauthProviders ??
      options.auth?.service.listOAuthProviders() ??
      [],
    registration:
      options.runtime?.registration ??
      (inviteCodes.length > 0 ? 'invite' : 'open'),
    ...(workRateLimit
      ? {
          workRateLimit: {
            limit: workRateLimit.limit,
            windowSeconds: workRateLimit.windowMs / 1_000,
          },
        }
      : {}),
    ...((options.runtime?.semanticMatching ?? defaultAgent?.semanticMatching)
      ? {
          semanticMatching:
            options.runtime?.semanticMatching ?? defaultAgent?.semanticMatching,
        }
      : {}),
  }
  const assistantRuntime = new JobAssistantRuntime({
    store: jobStore,
    studentResumeStore,
    jobRunCoordinator,
    llm: assistantLlm,
    mode: assistantMode,
    authenticated: options.auth !== undefined,
    workRateLimit,
    now: options.now,
  })

  async function listJobRunSummaries(
    ownerId: string,
    jobId: string
  ): Promise<JobRecord['runs']> {
    const operations = await jobStore.listJobRuns(
      ownerId,
      jobId,
      JOB_LIST_LIMIT
    )
    return Promise.all(
      operations.map(async (operation) => {
        const run = await runService.get(operation.runId)
        const state =
          operation.state === 'missing'
            ? 'missing'
            : operation.state === 'started' && !run
              ? 'missing'
              : operation.state
        return JobRunSummarySchema.parse({
          runId: operation.runId,
          resumeId: operation.studentResumeId,
          state,
          runStatus: state === 'missing' ? null : (run?.status ?? null),
          createdAt: operation.createdAt,
          resumeRevision: operation.studentResumeRevision,
          jobRevision: operation.jobRevision,
        })
      })
    )
  }

  const server = createServer(async (request, response) => {
    const requestId = getRequestId(request)
    const corsAllowed = allowCors(
      request,
      response,
      options.auth,
      noAuthAllowedOrigin
    )
    // Resume/profile/version responses contain private user data. Apply this
    // before every branch, including failures, streams and preflight replies.
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Pragma', 'no-cache')

    if (
      !corsAllowed &&
      ((!options.auth && Boolean(request.headers.origin)) ||
        request.method === 'OPTIONS' ||
        request.method === 'POST' ||
        request.method === 'PUT' ||
        request.method === 'DELETE')
    ) {
      error(
        response,
        403,
        'origin_not_allowed',
        'Request origin is not allowed',
        requestId
      )
      return
    }

    if (request.method === 'OPTIONS') {
      response.statusCode = 204
      response.setHeader('X-Request-Id', requestId)
      response.end()
      return
    }

    const url = new URL(request.url ?? '/', 'http://localhost')

    if (request.method === 'GET' && url.pathname === '/healthz') {
      success(response, 200, { ok: true }, requestId)
      return
    }

    if (request.method === 'GET' && url.pathname === '/v1/capabilities') {
      success(response, 200, capabilities(runtime), requestId)
      return
    }

    const isAuthRoute = url.pathname.startsWith('/v1/auth/')
    const isProviderCredentialRoute =
      url.pathname === '/v1/provider-credentials' ||
      url.pathname.startsWith('/v1/provider-credentials/')
    if (isAuthRoute || isProviderCredentialRoute) {
      response.setHeader('Cache-Control', 'no-store')
    }
    if (!options.auth && (isAuthRoute || isProviderCredentialRoute)) {
      error(
        response,
        503,
        'authentication_disabled',
        'Authentication is disabled',
        requestId
      )
      return
    }

    if (
      options.auth &&
      request.method === 'POST' &&
      (url.pathname === '/v1/auth/register' ||
        url.pathname === '/v1/auth/login')
    ) {
      try {
        const isRegistration = url.pathname === '/v1/auth/register'
        let input: ReturnType<typeof authCredentials>
        try {
          input = authCredentials(await readJson(request))
        } catch {
          throw new AuthError(
            isRegistration ? 'invalid_registration' : 'invalid_credentials'
          )
        }
        if (!input) {
          throw new AuthError(
            isRegistration ? 'invalid_registration' : 'invalid_credentials'
          )
        }
        if (isRegistration && inviteCodes.length > 0) {
          const supplied = input.inviteCode ?? ''
          if (!matchesInviteCode(supplied, inviteCodes)) {
            // Same answer for "no code" and "wrong code": the caller learns
            // nothing about which codes exist.
            throw new AuthError('invalid_invite_code')
          }
        }
        const session = isRegistration
          ? await options.auth.service.register(input)
          : await options.auth.service.login(input)
        setSessionCookie(response, options.auth, session)
        success(
          response,
          isRegistration ? 201 : 200,
          { user: session.user, expiresAt: session.expiresAt },
          requestId
        )
      } catch (authError) {
        authErrorResponse(response, authError, requestId)
      }
      return
    }

    if (
      options.auth &&
      request.method === 'POST' &&
      url.pathname === '/v1/auth/logout'
    ) {
      try {
        await options.auth.service.logout(
          readSessionToken(request, options.auth)
        )
        clearSessionCookie(response, options.auth)
        noContent(response, requestId)
      } catch (authError) {
        authErrorResponse(response, authError, requestId)
      }
      return
    }

    if (
      options.auth &&
      request.method === 'POST' &&
      url.pathname === '/v1/auth/password-reset'
    ) {
      try {
        const payload = (await readJson(request)) as { email?: unknown }
        if (typeof payload?.email === 'string') {
          await options.auth.service.requestPasswordReset({
            email: payload.email,
          })
        }
        // Always 204, whatever happened: a different status for "no such
        // account" would turn this endpoint into an account oracle.
        noContent(response, requestId)
      } catch (resetError) {
        authErrorResponse(response, resetError, requestId)
      }
      return
    }

    if (
      options.auth &&
      request.method === 'POST' &&
      url.pathname === '/v1/auth/password-reset/confirm'
    ) {
      try {
        const payload = (await readJson(request)) as {
          token?: unknown
          password?: unknown
        }
        if (
          typeof payload?.token !== 'string' ||
          typeof payload?.password !== 'string'
        ) {
          error(
            response,
            400,
            'invalid_reset_token',
            'A reset token and a new password are required',
            requestId
          )
          return
        }
        await options.auth.service.resetPassword({
          token: payload.token,
          password: payload.password,
        })
        clearSessionCookie(response, options.auth)
        noContent(response, requestId)
      } catch (resetError) {
        authErrorResponse(response, resetError, requestId)
      }
      return
    }

    const oauthStart = url.pathname.match(
      /^\/v1\/auth\/oauth\/([a-z0-9_-]+)\/start$/u
    )
    if (options.auth && request.method === 'GET' && oauthStart) {
      try {
        // Derived from the request so the callback URL matches the host the
        // browser used; a fixed default would break every deployment that is
        // not on the assumed port.
        const forwardedProto = request.headers['x-forwarded-proto']
        const host = request.headers.host ?? 'localhost'
        const protocol =
          typeof forwardedProto === 'string' ? forwardedProto : 'http'
        const target = options.auth.service.beginOAuth(oauthStart[1] ?? '', {
          redirectBase: `${protocol}://${host}`,
        })
        response.statusCode = 302
        response.setHeader('Location', target)
        response.setHeader('Cache-Control', 'no-store')
        response.end()
      } catch (oauthError) {
        authErrorResponse(response, oauthError, requestId)
      }
      return
    }

    const oauthCallback = url.pathname.match(
      /^\/v1\/auth\/oauth\/([a-z0-9_-]+)\/callback$/u
    )
    if (options.auth && request.method === 'GET' && oauthCallback) {
      const code = url.searchParams.get('code')
      const state = url.searchParams.get('state')
      // Failure lands back in the app with a flag rather than a JSON body, so
      // a browser never ends up staring at an API error document.
      const failureRedirect = (reason: string) => {
        response.statusCode = 302
        response.setHeader(
          'Location',
          `${options.auth?.allowedOrigin}/#auth_error=${reason}`
        )
        response.setHeader('Cache-Control', 'no-store')
        response.end()
      }
      if (!code || !state) {
        failureRedirect('oauth_failed')
        return
      }
      try {
        const forwardedProto = request.headers['x-forwarded-proto']
        const host = request.headers.host ?? 'localhost'
        const protocol =
          typeof forwardedProto === 'string' ? forwardedProto : 'http'
        const session = await options.auth.service.completeOAuth(
          oauthCallback[1] ?? '',
          { code, state, redirectBase: `${protocol}://${host}` }
        )
        setSessionCookie(response, options.auth, session)
        response.statusCode = 302
        response.setHeader('Location', options.auth.allowedOrigin)
        response.setHeader('Cache-Control', 'no-store')
        response.end()
      } catch (oauthError) {
        failureRedirect(
          oauthError instanceof AuthError ? oauthError.code : 'oauth_failed'
        )
      }
      return
    }

    if (
      options.auth &&
      request.method === 'GET' &&
      url.pathname === '/v1/auth/me'
    ) {
      try {
        const identity = await authenticateRequest(request, options.auth)
        if (!identity) throw new AuthError('not_authenticated')
        success(response, 200, identity.user, requestId)
      } catch (authError) {
        authErrorResponse(response, authError, requestId)
      }
      return
    }

    if (
      options.auth &&
      request.method === 'GET' &&
      url.pathname === '/v1/provider-credentials'
    ) {
      try {
        const identity = await authenticateRequest(request, options.auth)
        if (!identity) throw new AuthError('not_authenticated')
        success(
          response,
          200,
          await options.auth.service.listProviderCredentials(identity.user.id),
          requestId
        )
      } catch (authError) {
        authErrorResponse(response, authError, requestId)
      }
      return
    }

    const providerCredentialMatch = url.pathname.match(
      /^\/v1\/provider-credentials\/([^/]+)$/
    )
    if (
      options.auth &&
      providerCredentialMatch &&
      (request.method === 'PUT' || request.method === 'DELETE')
    ) {
      try {
        const identity = await authenticateRequest(request, options.auth)
        if (!identity) throw new AuthError('not_authenticated')
        const providerId = providerCredentialMatch[1]
        if (request.method === 'DELETE') {
          await options.auth.service.deleteProviderCredential(
            identity.user.id,
            providerId
          )
          noContent(response, requestId)
          return
        }
        let apiKey: string | undefined
        try {
          apiKey = providerApiKey(await readJson(request))
        } catch {
          throw new AuthError('invalid_provider_credential')
        }
        if (apiKey === undefined) {
          throw new AuthError('invalid_provider_credential')
        }
        const credential = await options.auth.service.putProviderCredential(
          identity.user.id,
          { providerId, apiKey }
        )
        success(response, 200, credential, requestId)
      } catch (authError) {
        authErrorResponse(response, authError, requestId)
      }
      return
    }

    const assistantMessageMatch = url.pathname.match(
      /^\/v1\/jobs\/([^/]+)\/assistant\/messages$/
    )
    const assistantTurnActionMatch = url.pathname.match(
      /^\/v1\/jobs\/([^/]+)\/assistant\/turns\/([^/]+)\/(retry|cancel|confirm)$/
    )
    const assistantSessionMatch = url.pathname.match(
      /^\/v1\/jobs\/([^/]+)\/assistant$/
    )
    if (
      assistantMessageMatch ||
      assistantTurnActionMatch ||
      assistantSessionMatch
    ) {
      let ownerId = 'local'
      if (options.auth) {
        const identity = await requireAuthenticatedRequest(
          request,
          response,
          options.auth,
          requestId
        )
        if (!identity) return
        ownerId = identity.user.id
      }
      const jobId =
        assistantMessageMatch?.[1] ??
        assistantTurnActionMatch?.[1] ??
        assistantSessionMatch?.[1] ??
        ''
      try {
        if (assistantSessionMatch && request.method === 'GET') {
          success(
            response,
            200,
            await assistantRuntime.get(ownerId, jobId),
            requestId
          )
          return
        }
        if (assistantSessionMatch && request.method === 'DELETE') {
          let payload: unknown
          try {
            payload = await readJson(request, 8 * 1024)
          } catch {
            error(
              response,
              400,
              'invalid_assistant_session_delete',
              '删除岗位助手会话的请求无效。',
              requestId
            )
            return
          }
          await assistantRuntime.deleteSession(ownerId, jobId, payload)
          noContent(response, requestId)
          return
        }
        if (assistantMessageMatch && request.method === 'POST') {
          let payload: unknown
          try {
            payload = await readJson(request, 16 * 1024)
          } catch {
            error(
              response,
              400,
              'invalid_assistant_message',
              '岗位助手消息无效或过大。',
              requestId
            )
            return
          }
          success(
            response,
            202,
            await assistantRuntime.sendMessage(ownerId, jobId, payload),
            requestId
          )
          return
        }
        if (assistantTurnActionMatch && request.method === 'POST') {
          let payload: unknown
          try {
            payload = await readJson(request, 16 * 1024)
          } catch {
            error(
              response,
              400,
              'invalid_assistant_turn_request',
              '岗位助手任务请求无效。',
              requestId
            )
            return
          }
          const turnId = assistantTurnActionMatch[2] ?? ''
          const action = assistantTurnActionMatch[3]
          if (action === 'retry') {
            success(
              response,
              202,
              await assistantRuntime.retryTurn(ownerId, jobId, turnId, payload),
              requestId
            )
            return
          }
          if (action === 'cancel') {
            success(
              response,
              200,
              await assistantRuntime.cancelTurn(
                ownerId,
                jobId,
                turnId,
                payload
              ),
              requestId
            )
            return
          }
          success(
            response,
            202,
            await assistantRuntime.confirmTurn(ownerId, jobId, turnId, payload),
            requestId
          )
          return
        }
      } catch (assistantError) {
        if (assistantError instanceof AssistantRuntimeError) {
          if (assistantError.retryAfter !== undefined) {
            response.setHeader('Retry-After', String(assistantError.retryAfter))
          }
          error(
            response,
            assistantError.status,
            assistantError.code,
            assistantError.message,
            requestId,
            assistantError.details
          )
        } else if (assistantError instanceof AuthError) {
          authErrorResponse(response, assistantError, requestId)
        } else {
          error(
            response,
            500,
            'assistant_operation_failed',
            '岗位助手暂时无法处理该操作。',
            requestId
          )
        }
        return
      }
      error(response, 404, 'not_found', 'Route not found', requestId)
      return
    }

    const jobRunRetryMatch = url.pathname.match(
      /^\/v1\/jobs\/([^/]+)\/runs\/([^/]+)\/retry$/
    )
    const jobRunStartMatch = url.pathname.match(/^\/v1\/jobs\/([^/]+)\/runs$/)
    const jobPathMatch = url.pathname.match(/^\/v1\/jobs\/([^/]+)$/)
    const isJobsCollection = url.pathname === '/v1/jobs'
    if (
      isJobsCollection ||
      jobPathMatch ||
      jobRunStartMatch ||
      jobRunRetryMatch
    ) {
      let ownerId = 'local'
      if (options.auth) {
        const identity = await requireAuthenticatedRequest(
          request,
          response,
          options.auth,
          requestId
        )
        if (!identity) return
        ownerId = identity.user.id
      }

      try {
        if (isJobsCollection && request.method === 'GET') {
          const jobs = await jobStore.listJobs(ownerId, JOB_LIST_LIMIT)
          const records = await Promise.all(
            jobs.map(async (job) =>
              jobRecord(job, await listJobRunSummaries(ownerId, job.id))
            )
          )
          success(response, 200, { jobs: records }, requestId)
          return
        }

        if (isJobsCollection && request.method === 'POST') {
          let payload: unknown
          try {
            payload = await readJson(request)
          } catch {
            error(
              response,
              400,
              'invalid_job',
              '岗位信息无效或内容过大。',
              requestId
            )
            return
          }
          const parsed = JobCreateRequestSchema.safeParse(payload)
          if (!parsed.success) {
            error(
              response,
              400,
              'invalid_job',
              '岗位信息无效，请检查必填字段和长度限制。',
              requestId,
              validationDetails(parsed.error.issues)
            )
            return
          }
          const result = await jobStore.putJob(
            ownerId,
            parsed.data.id,
            JSON.stringify(parsed.data.job),
            0
          )
          if (result.kind === 'conflict') {
            error(
              response,
              409,
              'job_id_conflict',
              '这个岗位编号已用于保存不同内容，请重新创建。',
              requestId,
              [{ path: 'id', message: String(result.revision) }]
            )
            return
          }
          if (result.kind === 'job_limit_reached') {
            error(
              response,
              409,
              'job_limit_reached',
              '岗位列表已达到 200 条上限，请先删除不再需要的岗位。',
              requestId
            )
            return
          }
          if (result.kind === 'not_found') {
            error(response, 404, 'job_not_found', '岗位不存在。', requestId)
            return
          }
          success(response, 201, { job: jobRecord(result.job, []) }, requestId)
          return
        }

        if (jobPathMatch && request.method === 'GET') {
          const stored = await jobStore.readJob(ownerId, jobPathMatch[1] ?? '')
          if (!stored) {
            error(response, 404, 'job_not_found', '岗位不存在。', requestId)
            return
          }
          success(
            response,
            200,
            {
              job: jobRecord(
                stored,
                await listJobRunSummaries(ownerId, stored.id)
              ),
            },
            requestId
          )
          return
        }

        if (jobPathMatch && request.method === 'PUT') {
          let payload: unknown
          try {
            payload = await readJson(request)
          } catch {
            error(
              response,
              400,
              'invalid_job',
              '岗位更新内容无效或过大。',
              requestId
            )
            return
          }
          const parsed = JobUpdateRequestSchema.safeParse(payload)
          if (!parsed.success) {
            error(
              response,
              400,
              'invalid_job',
              '岗位更新内容无效，请检查字段和版本号。',
              requestId,
              validationDetails(parsed.error.issues)
            )
            return
          }
          const result = await jobStore.putJob(
            ownerId,
            jobPathMatch[1] ?? '',
            JSON.stringify(parsed.data.job),
            parsed.data.expectedRevision
          )
          if (result.kind === 'conflict') {
            error(
              response,
              409,
              'job_revision_conflict',
              '岗位已在其他页面更新，请先重新读取。',
              requestId,
              [{ path: 'revision', message: String(result.revision) }]
            )
            return
          }
          if (result.kind === 'job_limit_reached') {
            error(
              response,
              409,
              'job_limit_reached',
              '岗位列表已达到 200 条上限，请先删除不再需要的岗位。',
              requestId
            )
            return
          }
          if (result.kind === 'not_found') {
            error(response, 404, 'job_not_found', '岗位不存在。', requestId)
            return
          }
          success(
            response,
            200,
            {
              job: jobRecord(
                result.job,
                await listJobRunSummaries(ownerId, result.job.id)
              ),
            },
            requestId
          )
          return
        }

        if (jobPathMatch && request.method === 'DELETE') {
          let payload: unknown
          try {
            payload = await readJson(request, 8 * 1024)
          } catch {
            error(response, 400, 'invalid_job', '岗位删除请求无效。', requestId)
            return
          }
          const parsed = JobDeleteRequestSchema.safeParse(payload)
          if (!parsed.success) {
            error(
              response,
              400,
              'invalid_job',
              '岗位删除请求无效，请重新读取后确认版本。',
              requestId,
              validationDetails(parsed.error.issues)
            )
            return
          }
          const result = await jobStore.deleteJob(
            ownerId,
            jobPathMatch[1] ?? '',
            parsed.data.expectedRevision
          )
          if (result.kind === 'conflict' && result.reason === 'revision') {
            error(
              response,
              409,
              'job_revision_conflict',
              '岗位已在其他页面更新，请先重新读取。',
              requestId,
              [{ path: 'revision', message: String(result.revision) }]
            )
            return
          }
          if (result.kind === 'conflict') {
            const pending = (
              await jobStore.listJobRuns(
                ownerId,
                jobPathMatch[1] ?? '',
                JOB_LIST_LIMIT
              )
            ).find((operation) => operation.state === 'pending')
            error(
              response,
              409,
              'job_run_start_pending',
              '该岗位有待恢复的定制任务，请先在岗位页重试任务后再删除。',
              requestId,
              pending ? [{ path: 'runId', message: pending.runId }] : undefined
            )
            return
          }
          if (result.kind === 'not_found') {
            error(response, 404, 'job_not_found', '岗位不存在。', requestId)
            return
          }
          noContent(response, requestId)
          return
        }

        if (jobRunRetryMatch && request.method === 'POST') {
          const jobId = jobRunRetryMatch[1] ?? ''
          const runId = jobRunRetryMatch[2] ?? ''
          const outcome = await jobRunCoordinator.retry(ownerId, jobId, runId)
          writeJobRunOutcome(response, outcome, requestId)
          return
        }

        if (jobRunStartMatch && request.method === 'POST') {
          let payload: unknown
          try {
            payload = await readJson(request, 16 * 1024)
          } catch {
            error(
              response,
              400,
              'invalid_job_run_request',
              '定制请求无效。',
              requestId
            )
            return
          }
          const parsed = JobRunStartRequestSchema.safeParse(payload)
          if (!parsed.success) {
            error(
              response,
              400,
              'invalid_job_run_request',
              '定制请求无效，请检查简历版本、岗位版本和输出设置。',
              requestId,
              validationDetails(parsed.error.issues)
            )
            return
          }
          const jobId = jobRunStartMatch[1] ?? ''
          const outcome = await jobRunCoordinator.start(
            ownerId,
            jobId,
            parsed.data
          )
          writeJobRunOutcome(response, outcome, requestId)
          return
        }
      } catch (jobError) {
        if (jobError instanceof AuthError) {
          authErrorResponse(response, jobError, requestId)
        } else {
          error(
            response,
            500,
            'job_operation_failed',
            '岗位操作暂时失败，请重试。',
            requestId
          )
        }
        return
      }
      error(response, 404, 'not_found', 'Route not found', requestId)
      return
    }

    if (
      options.auth &&
      url.pathname === '/v1/profile' &&
      request.method === 'GET'
    ) {
      try {
        const identity = await authenticateRequest(request, options.auth)
        if (!identity) throw new AuthError('not_authenticated')
        const stored = await options.auth.service.readProfile(identity.user.id)
        if (!stored) {
          // "No profile yet" is a state, not a failure — but it is still a
          // missing resource, and the client distinguishes it from an empty
          // document so it can tell "never saved" from "saved as blank".
          error(
            response,
            404,
            'profile_not_found',
            'No profile has been saved for this account',
            requestId
          )
          return
        }
        success(
          response,
          200,
          parseStoredProfile(stored.payload, stored),
          requestId
        )
      } catch (authError) {
        authErrorResponse(response, authError, requestId)
      }
      return
    }

    if (
      options.auth &&
      url.pathname === '/v1/profile' &&
      request.method === 'PUT'
    ) {
      try {
        const identity = await authenticateRequest(request, options.auth)
        if (!identity) throw new AuthError('not_authenticated')
        let payload: unknown
        try {
          payload = await readJson(request)
        } catch (requestError) {
          error(
            response,
            400,
            'invalid_profile',
            getErrorMessage(requestError),
            requestId
          )
          return
        }
        const parsed = ProfilePayloadSchema.safeParse(payload)
        if (!parsed.success) {
          error(
            response,
            400,
            'invalid_profile',
            'Profile data is invalid',
            requestId,
            validationDetails(parsed.error.issues)
          )
          return
        }
        const summary = await options.auth.service.putProfile(
          identity.user.id,
          serializeProfile(parsed.data)
        )
        success(response, 200, summary, requestId)
      } catch (authError) {
        authErrorResponse(response, authError, requestId)
      }
      return
    }

    if (
      options.auth &&
      url.pathname === '/v1/profile' &&
      request.method === 'DELETE'
    ) {
      try {
        const identity = await authenticateRequest(request, options.auth)
        if (!identity) throw new AuthError('not_authenticated')
        // Deletion is idempotent: whether or not a profile was there, the
        // caller's next `GET` returns 404, which is the only thing they can
        // observe. Reporting "was it there" would leak nothing useful.
        await options.auth.service.deleteProfile(identity.user.id)
        noContent(response, requestId)
      } catch (authError) {
        authErrorResponse(response, authError, requestId)
      }
      return
    }

    const currentStudentResume = url.pathname === '/v1/resumes/current'
    const currentStudentResumePdf = url.pathname === '/v1/resumes/current/pdf'
    const currentStudentTask = url.pathname === '/v1/resumes/task'
    if (
      currentStudentResume ||
      currentStudentResumePdf ||
      currentStudentTask ||
      ((url.pathname === '/v1/resumes/interview' ||
        url.pathname === '/v1/resumes/materials') &&
        request.method === 'POST')
    ) {
      const identity = options.auth
        ? await requireAuthenticatedRequest(
            request,
            response,
            options.auth,
            requestId
          )
        : undefined
      if (options.auth && !identity) return
      const ownerId = identity?.user.id ?? 'local'

      if (currentStudentTask && request.method === 'GET') {
        try {
          const [task, document] = await Promise.all([
            studentResumeTaskStore.get(ownerId),
            studentResumeStore.get(ownerId),
          ])
          success(
            response,
            200,
            studentResumeTaskView(
              task,
              document,
              options.now?.() ?? new Date()
            ),
            requestId
          )
        } catch (taskError) {
          if (taskError instanceof AuthError)
            authErrorResponse(response, taskError, requestId)
          else
            error(
              response,
              503,
              'student_task_unavailable',
              '简历任务暂时无法恢复，请重试；现有简历仍保留。',
              requestId
            )
        }
        return
      }

      // Capture the generation before waiting for a body/upload. A clear
      // performed while those bytes arrive must invalidate the old request.
      let studentTaskSnapshot: StudentResumeTaskDocument | null = null
      if (
        request.method === 'POST' &&
        (url.pathname === '/v1/resumes/interview' ||
          url.pathname === '/v1/resumes/materials')
      ) {
        try {
          studentTaskSnapshot = await studentResumeTaskStore.get(ownerId)
        } catch {
          error(
            response,
            503,
            'student_task_unavailable',
            '简历任务状态暂时无法读取，请稍后重试。',
            requestId
          )
          return
        }
      }

      if (currentStudentResume && request.method === 'GET') {
        try {
          const [document, task] = await Promise.all([
            studentResumeStore.get(ownerId),
            studentResumeTaskStore.get(ownerId),
          ])
          success(
            response,
            200,
            document
              ? {
                  ...document,
                  continuation:
                    studentResumeTaskView(
                      task,
                      document,
                      options.now?.() ?? new Date()
                    )?.continuation ?? null,
                }
              : null,
            requestId
          )
        } catch (resumeError) {
          if (resumeError instanceof AuthError) {
            authErrorResponse(response, resumeError, requestId)
          } else {
            error(
              response,
              500,
              'student_resume_load_failed',
              '学生简历暂时无法读取，请重试。',
              requestId
            )
          }
        }
        return
      }

      if (currentStudentResume && request.method === 'DELETE') {
        try {
          await studentResumeTaskStore.clear(ownerId)
          await studentResumeStore.delete(ownerId)
          noContent(response, requestId)
        } catch (resumeError) {
          if (resumeError instanceof AuthError) {
            authErrorResponse(response, resumeError, requestId)
          } else {
            error(
              response,
              500,
              'student_resume_delete_failed',
              '学生简历暂时无法删除，请重试。',
              requestId
            )
          }
        }
        return
      }

      if (currentStudentResume && request.method === 'PUT') {
        let payload: unknown
        try {
          payload = await readJson(request, STUDENT_RESUME_BODY_BYTES)
        } catch {
          error(
            response,
            400,
            'invalid_student_resume',
            '简历内容过大或格式无效，请检查后重试。',
            requestId
          )
          return
        }
        const parsed = StudentResumeSaveRequestSchema.safeParse(payload)
        if (!parsed.success) {
          error(
            response,
            400,
            'invalid_student_resume',
            '简历草稿格式无效，请检查填写内容。',
            requestId,
            validationDetails(parsed.error.issues)
          )
          return
        }
        try {
          const followUp = parsed.data.followUp
          if (followUp) {
            if (!studentResumeConfirmationStore) {
              error(
                response,
                503,
                'student_confirmation_unsupported',
                '当前存储暂不支持确认后续接，已有材料仍保留。',
                requestId
              )
              return
            }
            const result = await studentResumeConfirmationStore.transact(
              ownerId,
              (snapshot) =>
                planStudentResumeConfirmation(
                  snapshot,
                  {
                    draft: parsed.data.draft,
                    expectedRevision: parsed.data.expectedRevision,
                    followUp,
                  },
                  {
                    modelAvailable:
                      studentResumeLlm !== null &&
                      runtime.providerMode === 'model',
                    now: options.now?.() ?? new Date(),
                  }
                )
            )
            success(
              response,
              200,
              {
                ...result.document,
                continuation:
                  studentResumeTaskView(
                    result.task,
                    result.document,
                    options.now?.() ?? new Date()
                  )?.continuation ?? null,
              },
              requestId
            )
            return
          }
          const result = await studentResumeStore.put(
            ownerId,
            parsed.data.draft,
            parsed.data.expectedRevision
          )
          if (result.kind === 'conflict') {
            error(
              response,
              409,
              'student_resume_revision_conflict',
              '简历已在其他页面更新，请先同步最新内容。',
              requestId,
              [{ path: 'revision', message: String(result.revision) }]
            )
            return
          }
          success(response, 200, result.document, requestId)
        } catch (resumeError) {
          if (resumeError instanceof StudentResumeConfirmationError) {
            error(
              response,
              resumeError.code === 'student_confirmation_limit'
                ? 413
                : resumeError.code === 'student_confirmation_unsupported'
                  ? 503
                  : 409,
              resumeError.code,
              '本次确认与已保存的材料不一致或已更新，请同步后再确认；现有简历仍保留。',
              requestId
            )
          } else if (
            resumeError instanceof StudentResumeConfirmationStorageError
          ) {
            error(
              response,
              503,
              resumeError.code,
              '确认内容暂时未能保存，请重试；没有开始生成专业初稿。',
              requestId
            )
          } else if (resumeError instanceof AuthError) {
            authErrorResponse(response, resumeError, requestId)
          } else {
            error(
              response,
              500,
              'student_resume_save_failed',
              '简历未能保存，请重试。',
              requestId
            )
          }
        }
        return
      }

      if (currentStudentResumePdf && request.method === 'POST') {
        let payload: unknown
        try {
          payload = await readJson(request, 8 * 1024)
        } catch {
          error(
            response,
            400,
            'invalid_student_resume_pdf_request',
            'PDF 请求格式无效。',
            requestId
          )
          return
        }
        const parsed = StudentResumePdfRequestSchema.safeParse(payload)
        if (!parsed.success) {
          error(
            response,
            400,
            'invalid_student_resume_pdf_request',
            'PDF 请求格式无效。',
            requestId,
            validationDetails(parsed.error.issues)
          )
          return
        }
        let document: StudentResumeDocument | null
        try {
          document = await studentResumeStore.get(ownerId)
        } catch (resumeError) {
          if (resumeError instanceof AuthError) {
            authErrorResponse(response, resumeError, requestId)
          } else {
            error(
              response,
              500,
              'student_resume_load_failed',
              '学生简历暂时无法读取，请重试。',
              requestId
            )
          }
          return
        }
        if (!document) {
          error(
            response,
            404,
            'student_resume_not_found',
            '请先保存一份简历草稿，再生成 PDF。',
            requestId
          )
          return
        }
        if (document.revision !== parsed.data.expectedRevision) {
          error(
            response,
            409,
            'student_resume_revision_conflict',
            '当前简历已更新，请先保存并重新预览。',
            requestId,
            [{ path: 'revision', message: String(document.revision) }]
          )
          return
        }
        const releasePdfSlot = acquireStudentResumePdfSlot()
        if (!releasePdfSlot) {
          response.setHeader('Retry-After', '2')
          error(
            response,
            429,
            'student_resume_pdf_busy',
            'PDF 正在生成中，请稍后重试。',
            requestId
          )
          return
        }
        if (
          env.RESUME_AGENT_DEPLOYMENT?.trim() === 'public' &&
          options.auth &&
          identity &&
          workRateLimit &&
          !(await admitModelWork(
            response,
            options.auth,
            identity.user,
            workRateLimit,
            requestId
          ))
        ) {
          releasePdfSlot()
          return
        }
        let rendered: Awaited<ReturnType<typeof renderStudentResumePdf>>
        let inspection: PdfInspectionSummary | undefined
        let sha256 = ''
        const inspectionController = new AbortController()
        const abortInspection = () => {
          if (!response.writableEnded) inspectionController.abort()
        }
        request.once('aborted', abortInspection)
        response.once('close', abortInspection)
        if (request.aborted || response.destroyed) abortInspection()
        try {
          rendered = await renderStudentResumePdf(
            document.draft,
            options.studentResumePdfCompiler,
            { env, reactiveCompiler: options.studentReactivePdfCompiler }
          )
          if (inspectionController.signal.aborted) return
          if (rendered.kind === 'ready') {
            sha256 = createHash('sha256').update(rendered.pdf).digest('hex')
            const binding = {
              revision: document.revision,
              template: document.draft.template,
              pdfSha256: sha256,
            }
            try {
              const measurement = await pdfInspector.inspect(
                rendered.pdf,
                getExpectedPdfKeys(document.draft),
                { signal: inspectionController.signal }
              )
              inspection = buildPdfInspectionSummary(measurement, binding)
            } catch {
              // Inspection cannot replace or discard a successfully rendered
              // file. A safe, bound unknown result is never a green check.
              inspection = buildPdfInspectionSummary(null, binding)
            }
          }
        } finally {
          request.off('aborted', abortInspection)
          response.off('close', abortInspection)
          releasePdfSlot()
        }
        if (inspectionController.signal.aborted || response.destroyed) return
        if (rendered.kind === 'incomplete') {
          error(
            response,
            422,
            'student_resume_not_ready',
            '请先补齐简历中的必要信息。',
            requestId,
            rendered.errors.map((issue) => ({
              path: issue.path,
              message: issue.message,
            }))
          )
          return
        }
        if (rendered.kind === 'failed') {
          error(
            response,
            503,
            'student_resume_pdf_unavailable',
            '当前环境暂时无法生成 PDF，请稍后重试。',
            requestId
          )
          return
        }
        const nameStem =
          document.draft.basics.name
            .trim()
            .normalize('NFKC')
            .replace(/[^\p{L}\p{N}._-]+/gu, '-')
            .replace(/^[._-]+|[._-]+$/gu, '')
            .slice(0, 80) || 'student-resume'
        const filename = `${nameStem}.pdf`
        const fallbackFilename = 'student-resume.pdf'
        response.statusCode = 200
        response.setHeader('Content-Type', 'application/pdf')
        response.setHeader('Content-Length', rendered.pdf.byteLength)
        response.setHeader(
          'Content-Disposition',
          `inline; filename="${fallbackFilename}"; filename*=UTF-8''${encodeURIComponent(filename)}`
        )
        response.setHeader('X-Request-Id', requestId)
        response.setHeader('X-Resume-Revision', String(document.revision))
        response.setHeader('X-Resume-Template', document.draft.template)
        response.setHeader('X-Resume-Sha256', sha256)
        response.setHeader('X-Resume-Filename', encodeURIComponent(filename))
        const inspectionHeader = encodeInspectionHeader(inspection)
        if (inspectionHeader)
          response.setHeader('X-Resume-Inspection', inspectionHeader)
        response.end(rendered.pdf)
        return
      }

      if (
        url.pathname === '/v1/resumes/materials' &&
        request.method === 'POST'
      ) {
        const materialController = new AbortController()
        let taskReservation: StudentResumeTaskReservation | undefined
        let taskFinished = false
        const abortOnDisconnect = () => {
          if (!response.writableEnded) materialController.abort()
        }
        request.once('aborted', abortOnDisconnect)
        response.once('close', abortOnDisconnect)
        if (request.aborted) abortOnDisconnect()
        try {
          const upload = await parseStudentMaterialRequest(request)
          materialController.signal.throwIfAborted()
          const document = await studentResumeStore.get(ownerId)
          const revision = document?.revision ?? 0
          if (revision !== upload.metadata.draftRevision) {
            error(
              response,
              409,
              'student_resume_revision_conflict',
              '当前简历已更新，请先同步后重新处理材料。',
              requestId,
              [{ path: 'revision', message: String(revision) }]
            )
            return
          }
          const useModel =
            studentResumeLlm !== null && runtime.providerMode === 'model'
          const prepared = await prepareStudentMaterials(upload.files, {
            signal: materialController.signal,
          })
          materialController.signal.throwIfAborted()
          const materialMessage =
            upload.metadata.message.trim() ||
            '请根据上传的材料整理简历，并建议还需要补充哪些信息。'
          const begun = await beginStudentResumeTask(
            studentResumeTaskStore,
            ownerId,
            studentTaskSnapshot,
            document,
            {
              requestId: upload.metadata.requestId,
              message: materialMessage,
              fingerprint: fingerprintStudentResumeRequest(
                { ...upload.metadata, intent: 'agent', files: upload.files },
                document
              ),
              materialSources: prepared.sources,
              initialHistory: upload.metadata.recentHistory,
            },
            options.now?.() ?? new Date()
          )
          if (begun.kind === 'replay') {
            success(response, 200, begun.response, requestId)
            return
          }
          if (begun.kind === 'blocked') {
            error(
              response,
              409,
              'student_compose_blocked',
              '这次专业整理暂不可用，已有材料仍保留。',
              requestId
            )
            return
          }
          taskReservation = begun.reservation
          const hasUsableContext =
            taskReservation.materialSources.length > 0 ||
            upload.metadata.message.trim().length > 0
          if (
            hasUsableContext &&
            useModel &&
            options.auth &&
            identity &&
            workRateLimit &&
            !(await admitModelWork(
              response,
              options.auth,
              identity.user,
              workRateLimit,
              requestId
            ))
          ) {
            return
          }
          const result = await runStudentResumeAgent(
            hasUsableContext && useModel ? studentResumeLlm : null,
            {
              ...upload.metadata,
              intent: 'agent',
              currentDraft: document?.draft ?? createEmptyStudentResumeDraft(),
              message: materialMessage,
              recentHistory: taskReservation.recentHistory,
            },
            {
              signal: materialController.signal,
              ...(taskReservation.materialSources.length
                ? { materialSources: taskReservation.materialSources }
                : {}),
            }
          )
          const metadata = new Map(
            taskMaterialMetadata(taskReservation).map((material) => [
              material.id,
              material,
            ])
          )
          for (const material of prepared.materials)
            metadata.set(material.id, material)
          const taskResult = {
            ...result,
            ...(!hasUsableContext
              ? {
                  reply:
                    '这些材料暂时没有可读取内容。请查看逐文件说明，改用文字版或页面截图；也可以直接描述你做过的事情。',
                }
              : !useModel
                ? {
                    reply:
                      '材料已收到，但当前未启用AI整理。请先配置模型，或参考文件说明继续补充真实经历；本次没有改动草稿。',
                  }
                : {}),
            materials: [...metadata.values()],
          }
          await finishStudentResumeTask(
            studentResumeTaskStore,
            ownerId,
            taskReservation,
            taskResult,
            await studentResumeStore.get(ownerId),
            options.now?.() ?? new Date()
          )
          taskFinished = true
          if (!materialController.signal.aborted && !response.destroyed)
            success(response, 200, taskResult, requestId)
        } catch (materialError) {
          if (materialController.signal.aborted || response.destroyed) return
          if (materialError instanceof StudentResumeTaskRequestError) {
            error(
              response,
              409,
              materialError.code,
              materialError.message,
              requestId
            )
          } else if (materialError instanceof StudentResumeTaskStoreError) {
            error(
              response,
              materialError.code === 'student_task_limit_exceeded' ? 413 : 503,
              materialError.code,
              materialError.message,
              requestId
            )
          } else if (materialError instanceof AuthError) {
            authErrorResponse(response, materialError, requestId)
          } else if (materialError instanceof StudentMaterialRequestError) {
            error(
              response,
              materialError.status,
              materialError.code,
              materialError.message,
              requestId
            )
          } else if (materialError instanceof LlmConfigurationError) {
            error(
              response,
              503,
              'llm_not_configured',
              'AI材料整理暂不可用，请检查模型配置后重试。',
              requestId
            )
          } else if (materialError instanceof LlmRequestError) {
            error(
              response,
              502,
              'student_resume_materials_failed',
              '模型暂时无法处理材料，请确认模型支持所选文件后重试。原稿没有变化。',
              requestId
            )
          } else if (materialError instanceof StudentResumeInterviewError) {
            error(
              response,
              materialError.code === 'student_interview_context_too_large'
                ? 413
                : 502,
              materialError.code,
              materialError.code === 'student_interview_context_too_large'
                ? '本轮材料上下文过长，请减少文件或按经历分批上传。'
                : '材料暂时未能整理成可核对的建议。原稿没有变化，请重试或补充文字说明。',
              requestId
            )
          } else {
            error(
              response,
              500,
              'student_resume_materials_failed',
              '材料暂时无法处理。原稿没有变化，请稍后重试。',
              requestId
            )
          }
        } finally {
          if (!taskFinished)
            await interruptStudentResumeTask(
              studentResumeTaskStore,
              ownerId,
              taskReservation
            ).catch(() => undefined)
          request.off('aborted', abortOnDisconnect)
          response.off('close', abortOnDisconnect)
        }
        return
      }

      if (
        url.pathname === '/v1/resumes/interview' &&
        request.method === 'POST'
      ) {
        let payload: unknown
        try {
          payload = await readJson(request, STUDENT_RESUME_BODY_BYTES)
        } catch {
          error(
            response,
            400,
            'invalid_student_interview_request',
            '补充经历请求无效或内容过大。',
            requestId
          )
          return
        }
        const parsed =
          StudentResumeInterviewHttpRequestSchema.safeParse(payload)
        if (!parsed.success) {
          error(
            response,
            400,
            'invalid_student_interview_request',
            '补充经历请求无效。',
            requestId,
            validationDetails(parsed.error.issues)
          )
          return
        }
        const { continuationId, ...interviewInput } = parsed.data
        let document: StudentResumeDocument | null
        try {
          document = await studentResumeStore.get(ownerId)
        } catch (resumeError) {
          if (resumeError instanceof AuthError) {
            authErrorResponse(response, resumeError, requestId)
          } else {
            error(
              response,
              500,
              'student_resume_load_failed',
              '学生简历暂时无法读取，请重试。',
              requestId
            )
          }
          return
        }
        const latestRevision = document?.revision ?? 0
        if (latestRevision !== parsed.data.draftRevision) {
          error(
            response,
            409,
            'student_resume_revision_conflict',
            '当前简历已更新，请先同步再继续补充。',
            requestId,
            [{ path: 'revision', message: String(latestRevision) }]
          )
          return
        }
        const useModel =
          studentResumeLlm !== null && runtime.providerMode === 'model'
        const interviewController = new AbortController()
        let taskReservation: StudentResumeTaskReservation | undefined
        let taskFinished = false
        const abortOnDisconnect = () => {
          if (!response.writableEnded) interviewController.abort()
        }
        request.once('aborted', abortOnDisconnect)
        response.once('close', abortOnDisconnect)
        if (request.aborted) abortOnDisconnect()
        try {
          const useTask =
            Boolean(continuationId) ||
            interviewInput.intent === 'agent' ||
            interviewInput.intent === 'compose'
          if (useTask) {
            const begun = await beginStudentResumeTask(
              studentResumeTaskStore,
              ownerId,
              studentTaskSnapshot,
              document,
              {
                requestId: interviewInput.requestId,
                message: interviewInput.message,
                intent: interviewInput.intent,
                continuationId,
                modelAvailable: useModel,
                fingerprint: fingerprintStudentResumeRequest(
                  interviewInput,
                  document
                ),
                initialHistory: interviewInput.recentHistory,
              },
              options.now?.() ?? new Date()
            )
            if (begun.kind === 'replay') {
              success(response, 200, begun.response, requestId)
              return
            }
            if (begun.kind === 'blocked') {
              error(
                response,
                409,
                'student_compose_blocked',
                '已确认的事实已保存，专业整理暂不可用。请稍后查询或明确重新生成。',
                requestId
              )
              return
            }
            taskReservation = begun.reservation
          }
          if (
            useModel &&
            options.auth &&
            identity &&
            workRateLimit &&
            !(await admitModelWork(
              response,
              options.auth,
              identity.user,
              workRateLimit,
              requestId
            ))
          )
            return
          const runner = useTask
            ? runStudentResumeAgent
            : interviewStudentResume
          const result = await runner(
            useModel ? studentResumeLlm : null,
            taskReservation
              ? {
                  ...interviewInput,
                  currentDraft:
                    document?.draft ?? createEmptyStudentResumeDraft(),
                  recentHistory: taskReservation.recentHistory,
                }
              : interviewInput,
            {
              signal: interviewController.signal,
              ...(taskReservation?.materialSources.length
                ? { materialSources: taskReservation.materialSources }
                : {}),
            }
          )
          const taskResult = taskReservation
            ? { ...result, materials: taskMaterialMetadata(taskReservation) }
            : result
          const trace =
            result && typeof result === 'object' && 'agent' in result
              ? StudentResumeAgentTraceSchema.safeParse(result.agent)
              : undefined
          if (trace?.success && trace.data.status === 'failed') {
            // A failed turn returns a stable code to the browser but the cause
            // used to disappear with the request, leaving operators no way to
            // distinguish a provider outage from a tool defect. Log the code
            // and the underlying error class only: never the message, prompt,
            // candidate material or model output.
            console.error(
              `student interview failed request=${requestId} code=${trace.data.error?.code ?? 'unknown'} cause=${trace.data.error?.cause ?? 'unknown'}`
            )
          }
          if (taskReservation) {
            await finishStudentResumeTask(
              studentResumeTaskStore,
              ownerId,
              taskReservation,
              taskResult,
              await studentResumeStore.get(ownerId),
              options.now?.() ?? new Date()
            )
            taskFinished = true
          }
          if (!interviewController.signal.aborted && !response.destroyed) {
            success(response, 200, taskResult, requestId)
          }
        } catch (interviewError) {
          if (interviewController.signal.aborted || response.destroyed) return
          if (interviewError instanceof StudentResumeTaskRequestError) {
            error(
              response,
              409,
              interviewError.code,
              interviewError.message,
              requestId
            )
          } else if (interviewError instanceof StudentResumeTaskStoreError) {
            error(
              response,
              interviewError.code === 'student_task_limit_exceeded' ? 413 : 503,
              interviewError.code,
              interviewError.message,
              requestId
            )
          } else if (interviewError instanceof LlmConfigurationError) {
            error(
              response,
              503,
              'llm_not_configured',
              'AI 补充经历暂不可用，你仍可继续手动填写。',
              requestId
            )
          } else if (interviewError instanceof LlmRequestError) {
            error(
              response,
              502,
              'student_resume_interview_failed',
              'AI 暂时无法处理这条经历，请重试或直接编辑。',
              requestId
            )
          } else if (interviewError instanceof StudentResumeInterviewError) {
            if (interviewError.code === 'invalid_student_interview_output') {
              error(
                response,
                502,
                interviewError.code,
                'AI 暂时无法整理这条经历。简历草稿没有变化，你可以重试或直接编辑。',
                requestId
              )
            } else if (
              interviewError.code === 'student_interview_context_too_large'
            ) {
              error(
                response,
                413,
                interviewError.code,
                '补充经历上下文过长，请减少引用内容后重试。',
                requestId
              )
            } else {
              error(
                response,
                400,
                interviewError.code,
                '补充经历请求无效，请检查后重试。',
                requestId
              )
            }
          } else {
            error(
              response,
              500,
              'student_resume_interview_failed',
              'AI 暂时无法处理这条经历，请重试或直接编辑。',
              requestId
            )
          }
        } finally {
          if (!taskFinished)
            await interruptStudentResumeTask(
              studentResumeTaskStore,
              ownerId,
              taskReservation
            ).catch(() => undefined)
          request.off('aborted', abortOnDisconnect)
          response.off('close', abortOnDisconnect)
        }
        return
      }

      error(
        response,
        405,
        'method_not_allowed',
        '请求方法不受支持。',
        requestId
      )
      return
    }

    const versionsMatch = url.pathname.match(
      /^\/v1\/runs\/([^/]+)\/versions(?:\/([^/]+))?$/
    )
    if (
      versionsMatch &&
      (request.method === 'GET' ||
        (request.method === 'POST' && !versionsMatch[2]))
    ) {
      const identity = options.auth
        ? await requireAuthenticatedRequest(
            request,
            response,
            options.auth,
            requestId
          )
        : undefined
      if (options.auth && !identity) return
      try {
        if (
          options.auth &&
          identity &&
          !(await options.auth.service.isRunOwner(
            identity.user.id,
            versionsMatch[1]
          ))
        ) {
          error(response, 404, 'run_not_found', 'Run not found', requestId)
          return
        }
        if (request.method === 'GET') {
          const data = versionsMatch[2]
            ? await runService.getVersion(versionsMatch[1], versionsMatch[2])
            : await runService.listVersions(versionsMatch[1])
          success(response, 200, data, requestId)
        } else {
          if (
            options.auth &&
            identity &&
            workRateLimit &&
            !(await admitModelWork(
              response,
              options.auth,
              identity.user,
              workRateLimit,
              requestId
            ))
          )
            return
          let payload: unknown
          try {
            payload = await readPayload(request)
          } catch {
            error(
              response,
              400,
              'invalid_version',
              'Invalid version payload.',
              requestId
            )
            return
          }
          const version = await runService.saveVersion(
            versionsMatch[1],
            payload
          )
          success(response, 201, version, requestId)
        }
      } catch (versionError) {
        if (versionError instanceof ResumeVersionError) {
          error(
            response,
            versionError.status,
            versionError.code,
            versionError.message,
            requestId
          )
        } else if (versionError instanceof AuthError) {
          authErrorResponse(response, versionError, requestId)
        } else {
          error(
            response,
            500,
            'version_failed',
            '无法读取或保存简历版本，请重试。',
            requestId
          )
        }
      }
      return
    }

    const answerMatch = url.pathname.match(/^\/v1\/runs\/([^/]+)\/answers$/)
    if (request.method === 'POST' && answerMatch) {
      if (options.auth) {
        const identity = await requireAuthenticatedRequest(
          request,
          response,
          options.auth,
          requestId
        )
        if (!identity) return
        try {
          if (
            !(await options.auth.service.isRunOwner(
              identity.user.id,
              answerMatch[1]
            ))
          ) {
            error(response, 404, 'run_not_found', 'Run not found', requestId)
            return
          }
        } catch (authError) {
          authErrorResponse(response, authError, requestId)
          return
        }
      }
      let answerPayload: unknown
      let answerFiles: InputFile[] = []
      try {
        if (
          request.headers['content-type']?.startsWith('multipart/form-data')
        ) {
          // A `file`-control answer references uploaded binaries; they ride
          // along in the same multipart request, keyed by the fileIds the
          // answer declares.
          const parsedMultipart = await parseAnswerMultipartRequest(request)
          answerPayload = parsedMultipart.answer
          answerFiles = parsedMultipart.candidateFiles
        } else {
          answerPayload = await readPayload(request)
        }
      } catch (requestError) {
        error(
          response,
          400,
          'invalid_answer',
          getErrorMessage(requestError),
          requestId
        )
        return
      }
      const parsedAnswer = InteractionAnswerSchema.safeParse(answerPayload)
      if (!parsedAnswer.success) {
        error(
          response,
          400,
          'invalid_answer',
          'Invalid interaction answer',
          requestId,
          validationDetails(parsedAnswer.error.issues)
        )
        return
      }
      try {
        const run = await runService.answer(answerMatch[1], parsedAnswer.data, {
          candidateFiles: answerFiles,
        })
        success(response, 202, run, requestId)
      } catch (answerError) {
        if (answerError instanceof RunAnswerError) {
          const status =
            answerError.code === 'run_not_found'
              ? 404
              : answerError.code === 'invalid_answer'
                ? 400
                : 409
          error(
            response,
            status,
            answerError.code,
            answerError.message,
            requestId
          )
          return
        }
        error(
          response,
          500,
          'answer_failed',
          'The interaction answer could not be processed.',
          requestId
        )
      }
      return
    }

    const runDeleteMatch = url.pathname.match(/^\/v1\/runs\/([^/]+)$/)
    if (request.method === 'DELETE' && runDeleteMatch) {
      const runId = runDeleteMatch[1]
      let identity: AuthenticatedRequest | undefined
      if (options.auth) {
        identity = await requireAuthenticatedRequest(
          request,
          response,
          options.auth,
          requestId
        )
        if (!identity) return
        try {
          if (
            !(await options.auth.service.isRunOwner(identity.user.id, runId))
          ) {
            error(response, 404, 'run_not_found', 'Run not found', requestId)
            return
          }
        } catch (authError) {
          authErrorResponse(response, authError, requestId)
          return
        }
      }

      try {
        const deletion = await runService.deleteRun(runId)
        if (deletion === 'not_deletable') {
          error(
            response,
            409,
            'run_not_deletable',
            'Only completed or failed runs with no pending work can be deleted.',
            requestId
          )
          return
        }
        if (identity && options.auth) {
          // The owner database and RunStore are independent SQLite files. The
          // RunStore commit happens first; a retry can finish owner cleanup.
          await options.auth.service.releaseRunOwnership(
            identity.user.id,
            runId
          )
        }
        if (deletion === 'not_found') {
          error(response, 404, 'run_not_found', 'Run not found', requestId)
          return
        }
        noContent(response, requestId)
      } catch (deleteError) {
        if (deleteError instanceof AuthError) {
          authErrorResponse(response, deleteError, requestId)
          return
        }
        error(
          response,
          500,
          'run_deletion_failed',
          'The run could not be deleted.',
          requestId
        )
      }
      return
    }

    const rewriteMatch = url.pathname.match(
      /^\/v1\/runs\/([^/]+)\/rewrite-suggestion$/
    )
    if (request.method === 'POST' && rewriteMatch) {
      const runId = rewriteMatch[1] ?? ''
      let identity: AuthenticatedRequest | undefined
      if (options.auth) {
        identity = await requireAuthenticatedRequest(
          request,
          response,
          options.auth,
          requestId
        )
        if (!identity) return
        try {
          if (
            !(await options.auth.service.isRunOwner(identity.user.id, runId))
          ) {
            error(response, 404, 'run_not_found', 'Run not found', requestId)
            return
          }
        } catch (authError) {
          authErrorResponse(response, authError, requestId)
          return
        }
      }

      let run: Awaited<ReturnType<ResumeAgentRunService['get']>>
      try {
        run = await runService.get(runId)
      } catch {
        error(
          response,
          500,
          'rewrite_failed',
          'The paragraph rewrite suggestion could not be generated.',
          requestId
        )
        return
      }
      if (!run) {
        error(response, 404, 'run_not_found', 'Run not found', requestId)
        return
      }
      if (run.status !== 'completed' || !run.result) {
        error(
          response,
          409,
          'run_not_completed',
          'Only a completed Run can provide a paragraph rewrite suggestion.',
          requestId
        )
        return
      }

      let payload: unknown
      try {
        payload = await readJson(request)
      } catch {
        error(
          response,
          400,
          'invalid_rewrite_request',
          'Check the paragraph rewrite request and try again.',
          requestId
        )
        return
      }
      const parsed = ParagraphRewriteRequestSchema.safeParse(payload)
      if (!parsed.success) {
        error(
          response,
          400,
          'invalid_rewrite_request',
          'Check the paragraph rewrite request and try again.',
          requestId,
          validationDetails(parsed.error.issues)
        )
        return
      }

      let rewriteRequest: ParagraphRewriteRequest
      try {
        rewriteRequest = validateParagraphRewriteRequest(parsed.data)
      } catch (rewriteError) {
        if (rewriteError instanceof ParagraphRewriteError) {
          paragraphRewriteErrorResponse(response, rewriteError, requestId)
          return
        }
        error(
          response,
          500,
          'rewrite_failed',
          'The paragraph rewrite suggestion could not be generated.',
          requestId
        )
        return
      }

      if (runtime.providerMode === 'offline') {
        error(
          response,
          503,
          'rewrite_unavailable_offline',
          'Paragraph rewrite suggestions require a configured model provider.',
          requestId
        )
        return
      }
      if (
        options.auth &&
        identity &&
        workRateLimit &&
        !(await admitModelWork(
          response,
          options.auth,
          identity.user,
          workRateLimit,
          requestId
        ))
      ) {
        return
      }

      const rewriteController = new AbortController()
      const abortOnDisconnect = () => {
        if (!response.writableEnded) rewriteController.abort()
      }
      request.once('aborted', abortOnDisconnect)
      response.once('close', abortOnDisconnect)
      if (request.aborted) abortOnDisconnect()
      try {
        const suggestion = await agent.suggestRewrite(
          rewriteRequest,
          run.result,
          { signal: rewriteController.signal }
        )
        if (!rewriteController.signal.aborted && !response.destroyed) {
          success(response, 200, suggestion, requestId)
        }
      } catch (rewriteError) {
        if (rewriteController.signal.aborted || response.destroyed) return
        if (rewriteError instanceof ParagraphRewriteError) {
          paragraphRewriteErrorResponse(response, rewriteError, requestId)
          return
        }
        if (rewriteError instanceof LlmConfigurationError) {
          error(
            response,
            503,
            'llm_not_configured',
            'A model provider is not configured.',
            requestId
          )
          return
        }
        if (rewriteError instanceof LlmRequestError) {
          if (rewriteError.reason === 'timeout') {
            error(
              response,
              504,
              'rewrite_timed_out',
              'The paragraph rewrite suggestion timed out. Try again.',
              requestId
            )
            return
          }
          error(
            response,
            502,
            'llm_request_failed',
            'The model did not return a usable paragraph suggestion.',
            requestId
          )
          return
        }
        if (rewriteError instanceof StructuredOutputValidationError) {
          error(
            response,
            502,
            rewriteError.code,
            'The model did not return a usable paragraph suggestion.',
            requestId
          )
          return
        }
        error(
          response,
          500,
          'rewrite_failed',
          'The paragraph rewrite suggestion could not be generated.',
          requestId
        )
      } finally {
        request.off('aborted', abortOnDisconnect)
        response.off('close', abortOnDisconnect)
      }
      return
    }

    const runMatch = url.pathname.match(/^\/v1\/runs\/([^/]+)$/)
    if (request.method === 'GET' && runMatch) {
      if (options.auth) {
        const identity = await requireAuthenticatedRequest(
          request,
          response,
          options.auth,
          requestId
        )
        if (!identity) return
        try {
          if (
            !(await options.auth.service.isRunOwner(
              identity.user.id,
              runMatch[1]
            ))
          ) {
            error(response, 404, 'run_not_found', 'Run not found', requestId)
            return
          }
        } catch (authError) {
          authErrorResponse(response, authError, requestId)
          return
        }
      }
      const run = await runService.get(runMatch[1])
      if (!run) {
        error(response, 404, 'run_not_found', 'Run not found', requestId)
        return
      }
      success(response, 200, run, requestId)
      return
    }

    const isSynchronousRun =
      request.method === 'POST' && url.pathname === '/v1/tailor-resume'
    const isAsynchronousRun =
      request.method === 'POST' && url.pathname === '/v1/runs'
    if (!isSynchronousRun && !isAsynchronousRun) {
      if (request.method === 'POST' && url.pathname === '/v1/chat') {
        const identity = options.auth
          ? await requireAuthenticatedRequest(
              request,
              response,
              options.auth,
              requestId
            )
          : undefined
        if (options.auth && !identity) return
        let payload: unknown
        try {
          payload = await readPayload(request)
        } catch (requestError) {
          error(
            response,
            400,
            'invalid_request',
            getErrorMessage(requestError),
            requestId
          )
          return
        }
        const parsed = ChatRequestSchema.safeParse(payload)
        if (!parsed.success) {
          const issue = parsed.error.issues[0]
          error(
            response,
            400,
            'invalid_request',
            issue?.message ?? 'Invalid chat request',
            requestId
          )
          return
        }
        if (
          options.auth &&
          identity &&
          workRateLimit &&
          !(await admitModelWork(
            response,
            options.auth,
            identity.user,
            workRateLimit,
            requestId
          ))
        ) {
          return
        }
        try {
          success(response, 200, await agent.chat(parsed.data), requestId)
        } catch (chatError) {
          const message = getErrorMessage(chatError)
          if (chatError instanceof LlmConfigurationError) {
            error(response, 503, 'llm_not_configured', message, requestId)
            return
          }
          if (chatError instanceof LlmRequestError) {
            error(response, 502, 'llm_request_failed', message, requestId)
            return
          }
          error(response, 500, 'agent_failed', message, requestId)
        }
        return
      }
      error(response, 404, 'not_found', 'Route not found', requestId)
      return
    }

    const identity = options.auth
      ? await requireAuthenticatedRequest(
          request,
          response,
          options.auth,
          requestId
        )
      : undefined
    if (options.auth && !identity) return

    let payload: unknown
    try {
      payload = await readPayload(request)
    } catch (requestError) {
      const message = getErrorMessage(requestError)
      error(
        response,
        requestError instanceof MultipartRequestError ||
          !message.startsWith('Unsupported Content-Type')
          ? 400
          : 415,
        'invalid_request',
        message,
        requestId
      )
      return
    }

    const parsed = TailorResumeRequestSchema.safeParse(payload)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      error(
        response,
        400,
        'invalid_request',
        `Invalid tailor-resume request: ${issue?.message ?? 'unknown validation error'}`,
        requestId,
        validationDetails(parsed.error.issues)
      )
      return
    }

    if (
      options.auth &&
      identity &&
      workRateLimit &&
      !(await admitModelWork(
        response,
        options.auth,
        identity.user,
        workRateLimit,
        requestId
      ))
    ) {
      return
    }

    try {
      if (isAsynchronousRun) {
        const run = await runService.start(parsed.data)
        if (options.auth && identity) {
          await options.auth.service.claimRun(identity.user.id, run.id)
        }
        success(response, 202, run, requestId)
        return
      }
      const result = await agent.run(parsed.data)
      success(response, 200, result, requestId)
    } catch (runError) {
      const message = getErrorMessage(runError)
      if (runError instanceof AuthError) {
        authErrorResponse(response, runError, requestId)
        return
      }
      if (runError instanceof ArtifactInputError) {
        const status =
          runError.code === 'document_limit_exceeded'
            ? 413
            : runError.code === 'unsupported_file_type'
              ? 415
              : 422
        error(response, status, runError.code, runError.message, requestId)
        return
      }
      if (
        runError instanceof CandidateValidationError ||
        runError instanceof DraftValidationError
      ) {
        error(
          response,
          422,
          'agent_validation_failed',
          message,
          requestId,
          undefined,
          runError.stage
        )
        return
      }
      if (runError instanceof LlmConfigurationError) {
        error(response, 503, 'llm_not_configured', message, requestId)
        return
      }
      if (runError instanceof LlmRequestError) {
        error(response, 502, 'llm_request_failed', message, requestId)
        return
      }
      if (runError instanceof StructuredOutputValidationError) {
        error(response, 502, runError.code, message, requestId)
        return
      }
      error(response, 500, 'agent_failed', message, requestId)
    }
  })
  assistantServerCloseHooks.set(server, () => assistantRuntime.close())
  server.once('close', () => {
    void assistantRuntime.close()
  })
  return server
}

/**
 * Pick the model provider from the environment.
 *
 * `RESUME_AGENT_LLM_PROVIDER=offline` selects the heuristic client that calls
 * no model at all, for the local demo and browser smoke runs; it counts as a
 * configured provider because every workflow stage can complete. Otherwise an
 * OpenAI-compatible client is built from `OPENAI_*`, and when that is absent
 * the API still starts but every model call fails with a stable
 * configuration error, so health and capabilities stay reachable.
 */
/**
 * Semantic evidence retrieval (RA-018) is opt-in per process:
 * `RESUME_AGENT_SEMANTIC_MATCHING=transformers` runs multilingual-e5-small
 * in-process (first call downloads about 130 MB), `hash` uses the
 * deterministic n-gram embedding (tests and demos only; it cannot see
 * paraphrase), anything else or unset leaves matching keyword-only, which is
 * also what the evaluation judge always uses.
 */
function semanticMatchingFromEnv(env: NodeJS.ProcessEnv): {
  options: ResumeTailoringAgentOptions
  label?: string
} {
  const requested = env.RESUME_AGENT_SEMANTIC_MATCHING?.trim() || 'off'
  if (requested === 'off') return { options: {} }
  if (requested === 'transformers') {
    return {
      options: {
        retrieval: { embeddings: createTransformersEmbeddingClient() },
      },
      label: 'transformers',
    }
  }
  if (requested === 'hash') {
    return {
      options: { retrieval: { embeddings: createHashEmbeddingClient() } },
      label: 'hash',
    }
  }
  throw new AgentApiRuntimeError('invalid_configuration')
}

/**
 * Pick the model provider from the environment.
 *
 * `RESUME_AGENT_LLM_PROVIDER=offline` selects the heuristic client that calls
 * no model at all, for the local demo and browser smoke runs; it counts as a
 * configured provider because every workflow stage can complete. Otherwise an
 * OpenAI-compatible client is built from `OPENAI_*`, and when that is absent
 * the API still starts but every model call fails with a stable
 * configuration error, so health and capabilities stay reachable.
 */
function createDefaultAgent(env: NodeJS.ProcessEnv = process.env): {
  agent: ResumeTailoringAgent
  studentResumeLlm: LlmClient | null
  providerConfigured: boolean
  provider: 'offline' | 'openai-compatible' | 'none'
  providerMode: 'offline' | 'model' | 'unconfigured'
  semanticMatching?: string
} {
  const requested = env.RESUME_AGENT_LLM_PROVIDER?.trim() || 'openai-compatible'
  const semantic = semanticMatchingFromEnv(env)
  if (requested === 'offline') {
    return {
      agent: new ResumeTailoringAgent(
        createOfflineLlmClient(),
        semantic.options
      ),
      studentResumeLlm: null,
      providerConfigured: true,
      provider: 'offline',
      providerMode: 'offline',
      semanticMatching: semantic.label,
    }
  }
  if (requested !== 'openai-compatible') {
    throw new AgentApiRuntimeError('invalid_configuration')
  }
  const client = createOpenAICompatibleClientFromEnv(env)
  if (client) {
    return {
      agent: new ResumeTailoringAgent(client, semantic.options),
      studentResumeLlm: client,
      providerConfigured: true,
      provider: 'openai-compatible',
      providerMode: 'model',
      semanticMatching: semantic.label,
    }
  }
  const unavailableClient: LlmClient = {
    async completeJson() {
      throw new LlmConfigurationError('LLM provider is not configured.')
    },
  }
  return {
    agent: new ResumeTailoringAgent(unavailableClient, semantic.options),
    studentResumeLlm: null,
    providerConfigured: false,
    provider: 'none',
    providerMode: 'unconfigured',
    semanticMatching: semantic.label,
  }
}

function configuredInteger(
  value: number | string | undefined,
  fallback: number,
  minimum: number,
  maximum: number
): number {
  const resolved = value === undefined ? fallback : Number(value)
  if (
    !Number.isSafeInteger(resolved) ||
    resolved < minimum ||
    resolved > maximum
  ) {
    throw new AgentApiRuntimeError('invalid_configuration')
  }
  return resolved
}

export function readWorkRateLimitPolicy(
  policy: WorkRateLimitPolicy | undefined,
  env: NodeJS.ProcessEnv
): WorkRateLimitPolicy {
  const global =
    policy?.global ??
    (env.RESUME_AGENT_DEPLOYMENT?.trim() === 'public'
      ? {
          limit: configuredInteger(
            env.RESUME_AGENT_GLOBAL_WORK_RATE_LIMIT,
            100,
            1,
            1_000_000
          ),
          windowMs: configuredInteger(
            env.RESUME_AGENT_GLOBAL_WORK_RATE_WINDOW_MS,
            24 * 60 * 60 * 1_000,
            1_000,
            31 * 24 * 60 * 60 * 1_000
          ),
        }
      : undefined)
  return {
    limit: configuredInteger(
      policy?.limit ?? env.RESUME_AGENT_WORK_RATE_LIMIT,
      DEFAULT_WORK_RATE_LIMIT,
      1,
      1_000
    ),
    windowMs: configuredInteger(
      policy?.windowMs ?? env.RESUME_AGENT_WORK_RATE_WINDOW_MS,
      DEFAULT_WORK_RATE_WINDOW_MS,
      1_000,
      24 * 60 * 60 * 1_000
    ),
    ...(global ? { global } : {}),
  }
}

async function createRuntimeStore(
  env: NodeJS.ProcessEnv
): Promise<{ kind: 'memory' | 'sqlite'; store: RunStore; close?: () => void }> {
  const kind = env.RESUME_AGENT_RUN_STORE?.trim() || 'sqlite'
  if (kind === 'memory') {
    return { kind, store: new InMemoryRunStore() }
  }
  if (kind !== 'sqlite') {
    throw new AgentApiRuntimeError('invalid_configuration')
  }

  const configuredPath =
    env.RESUME_AGENT_RUN_DB_PATH?.trim() || DEFAULT_DATABASE_PATH
  if (!configuredPath) {
    throw new AgentApiRuntimeError('invalid_configuration')
  }
  const databasePath = resolve(configuredPath)
  let store: SqliteRunStore | undefined
  try {
    await mkdir(dirname(databasePath), { recursive: true, mode: 0o700 })
    store = await SqliteRunStore.open(databasePath)
    for (const path of [
      databasePath,
      `${databasePath}-wal`,
      `${databasePath}-shm`,
    ]) {
      try {
        await chmod(path, 0o600)
      } catch (error) {
        if ((error as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') {
          throw error
        }
      }
    }
    return { kind, store, close: () => store.close() }
  } catch {
    try {
      store?.close()
    } catch {
      // Preserve the stable runtime error.
    }
    throw new AgentApiRuntimeError('store_open_failed')
  }
}

async function createRuntimeStudentResumeStore(
  env: NodeJS.ProcessEnv,
  auth: AgentApiAuthOptions | undefined
): Promise<{
  store: StudentResumeDocumentStore
  close?: () => void
}> {
  if (auth) {
    return { store: new AuthStudentResumeDocumentStore(auth.service) }
  }
  const configuredPath = env.RESUME_AGENT_STUDENT_RESUME_DB_PATH?.trim()
  const runDatabasePath = resolve(
    env.RESUME_AGENT_RUN_DB_PATH?.trim() || DEFAULT_DATABASE_PATH
  )
  const runStore = env.RESUME_AGENT_RUN_STORE?.trim() || 'sqlite'
  const fallbackDatabasePath =
    runStore === 'memory'
      ? DEFAULT_STUDENT_RESUME_DATABASE_PATH
      : runDatabasePath
  const databasePath = resolve(configuredPath || fallbackDatabasePath)
  try {
    const store = await SqliteStudentResumeDocumentStore.open(databasePath)
    return { store, close: () => store.close() }
  } catch {
    throw new AgentApiRuntimeError('student_resume_store_open_failed')
  }
}

async function createRuntimeStudentResumeTaskStore(
  env: NodeJS.ProcessEnv,
  auth: AgentApiAuthOptions | undefined
): Promise<{ store: StudentResumeTaskStore; close?: () => void }> {
  if (auth) return { store: new AuthStudentResumeTaskStore(auth.service) }
  const configuredPath = env.RESUME_AGENT_STUDENT_RESUME_DB_PATH?.trim()
  const runDatabasePath = resolve(
    env.RESUME_AGENT_RUN_DB_PATH?.trim() || DEFAULT_DATABASE_PATH
  )
  const runStore = env.RESUME_AGENT_RUN_STORE?.trim() || 'sqlite'
  const databasePath = resolve(
    configuredPath ||
      (runStore === 'memory'
        ? DEFAULT_STUDENT_RESUME_DATABASE_PATH
        : runDatabasePath)
  )
  try {
    const store = await SqliteStudentResumeTaskStore.open(databasePath)
    return { store, close: () => store.close() }
  } catch {
    throw new AgentApiRuntimeError('student_task_store_open_failed')
  }
}

async function createRuntimeStudentResumeConfirmationStore(
  env: NodeJS.ProcessEnv,
  auth: AgentApiAuthOptions | undefined
): Promise<StudentResumeConfirmationStore> {
  if (auth) return new AuthStudentResumeConfirmationStore(auth.service)
  const configuredPath = env.RESUME_AGENT_STUDENT_RESUME_DB_PATH?.trim()
  const runStore = env.RESUME_AGENT_RUN_STORE?.trim() || 'sqlite'
  const databasePath = resolve(
    configuredPath ||
      (runStore === 'memory'
        ? DEFAULT_STUDENT_RESUME_DATABASE_PATH
        : env.RESUME_AGENT_RUN_DB_PATH?.trim() || DEFAULT_DATABASE_PATH)
  )
  try {
    return await SqliteStudentResumeConfirmationStore.open(databasePath)
  } catch {
    throw new AgentApiRuntimeError('student_confirmation_store_open_failed')
  }
}

async function createRuntimeJobStore(
  env: NodeJS.ProcessEnv,
  auth: AgentApiAuthOptions | undefined
): Promise<{ store: JobStore; close?: () => void }> {
  if (auth) {
    return { store: new AuthServiceJobStore(auth.service) }
  }
  const configuredPath = env.RESUME_AGENT_STUDENT_RESUME_DB_PATH?.trim()
  const runDatabasePath = resolve(
    env.RESUME_AGENT_RUN_DB_PATH?.trim() || DEFAULT_DATABASE_PATH
  )
  const runStore = env.RESUME_AGENT_RUN_STORE?.trim() || 'sqlite'
  const fallbackDatabasePath =
    runStore === 'memory'
      ? DEFAULT_STUDENT_RESUME_DATABASE_PATH
      : runDatabasePath
  const databasePath = resolve(configuredPath || fallbackDatabasePath)
  try {
    const store = await SqliteLocalJobStore.open(databasePath)
    return { store, close: () => store.close() }
  } catch {
    throw new AgentApiRuntimeError('job_store_open_failed')
  }
}

function parseCredentialEncryptionKeys(
  value: string | undefined
): Array<{ id: string; key: Buffer }> {
  if (!value?.trim()) throw new AgentApiRuntimeError('invalid_configuration')
  try {
    const parsed = JSON.parse(value) as unknown
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      throw new Error('Credential keyring must be an object')
    }
    const entries = Object.entries(parsed)
    if (entries.length === 0) throw new Error('Credential keyring is empty')
    return entries.map(([id, encoded]) => {
      if (!id.trim() || typeof encoded !== 'string') {
        throw new Error('Credential key entry is invalid')
      }
      const normalized = encoded.trim()
      const key = Buffer.from(normalized, 'base64')
      if (key.byteLength !== 32 || key.toString('base64') !== normalized) {
        throw new Error('Credential key must be 32-byte base64')
      }
      return { id, key }
    })
  } catch (error) {
    if (error instanceof AgentApiRuntimeError) throw error
    throw new AgentApiRuntimeError('invalid_configuration')
  }
}

function configuredBoolean(
  value: string | undefined,
  fallback: boolean
): boolean {
  if (value === undefined) return fallback
  if (value === 'true') return true
  if (value === 'false') return false
  throw new AgentApiRuntimeError('invalid_configuration')
}

function readRunWorkerOptions(
  env: NodeJS.ProcessEnv
): Pick<
  ResumeAgentRunServiceOptions,
  'taskLeaseMs' | 'taskPollMs' | 'maxTaskRetryElapsedMs'
> {
  return {
    taskLeaseMs: configuredInteger(
      env.RESUME_AGENT_TASK_LEASE_MS,
      DEFAULT_TASK_LEASE_MS,
      100,
      24 * 60 * 60 * 1_000
    ),
    taskPollMs: configuredInteger(
      env.RESUME_AGENT_TASK_POLL_MS,
      DEFAULT_TASK_POLL_MS,
      10,
      60_000
    ),
    maxTaskRetryElapsedMs: configuredInteger(
      env.RESUME_AGENT_TASK_RETRY_ELAPSED_MS,
      DEFAULT_TASK_RETRY_ELAPSED_MS,
      1_000,
      24 * 60 * 60 * 1_000
    ),
  }
}

async function createRuntimeAuth(
  env: NodeJS.ProcessEnv
): Promise<AgentApiAuthOptions | undefined> {
  const mode = env.RESUME_AGENT_AUTH_MODE?.trim() || 'enabled'
  if (mode === 'disabled') return undefined
  if (mode !== 'enabled') {
    throw new AgentApiRuntimeError('invalid_configuration')
  }
  const credentialEncryptionKeys = parseCredentialEncryptionKeys(
    env.RESUME_AGENT_CREDENTIAL_KEYS
  )
  const activeCredentialEncryptionKeyId =
    env.RESUME_AGENT_CREDENTIAL_ACTIVE_KEY_ID?.trim()
  if (!activeCredentialEncryptionKeyId) {
    throw new AgentApiRuntimeError('invalid_configuration')
  }
  const allowedOrigin =
    env.RESUME_AGENT_ALLOWED_ORIGIN?.trim() || DEFAULT_ALLOWED_ORIGIN
  let origin: URL
  try {
    origin = new URL(allowedOrigin)
  } catch {
    throw new AgentApiRuntimeError('invalid_configuration')
  }
  if (
    origin.origin !== allowedOrigin ||
    (origin.protocol !== 'http:' && origin.protocol !== 'https:')
  ) {
    throw new AgentApiRuntimeError('invalid_configuration')
  }
  const secureCookies = configuredBoolean(
    env.RESUME_AGENT_SECURE_COOKIES,
    origin.protocol === 'https:'
  )
  if (secureCookies !== (origin.protocol === 'https:')) {
    throw new AgentApiRuntimeError('invalid_configuration')
  }
  // Providers are opt-in by configuration; the frontend only renders the
  // buttons for whatever comes back in `/v1/capabilities`.
  const oauthProviders = readOAuthProviders(env)
  // Absent SMTP settings are fine: the service then keeps its logging port.
  // A *broken* setting throws, so a typo cannot silently stop reset mail.
  const smtp = readSmtpConfig(env)
  const oauthRedirectBase =
    env.RESUME_AGENT_OAUTH_REDIRECT_BASE?.trim() ||
    `http://localhost:${env.PORT?.trim() || DEFAULT_PORT}`
  const databasePath = resolve(
    env.RESUME_AGENT_AUTH_DB_PATH?.trim() || DEFAULT_AUTH_DATABASE_PATH
  )
  try {
    await mkdir(dirname(databasePath), { recursive: true, mode: 0o700 })
    const service = await AuthService.open({
      databasePath,
      credentialEncryptionKeys,
      activeCredentialEncryptionKeyId,
      oauthProviders,
      oauthRedirectBase,
      resetUrlBase: allowedOrigin,
      ...(smtp ? { emailPort: createSmtpEmailPort(smtp) } : {}),
    })
    return { service, allowedOrigin, secureCookies }
  } catch (error) {
    if (error instanceof AuthError && error.code === 'invalid_configuration') {
      throw new AgentApiRuntimeError('invalid_configuration')
    }
    throw new AgentApiRuntimeError('auth_open_failed')
  }
}

function listen(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolveListen, rejectListen) => {
    const onError = () => {
      server.off('listening', onListening)
      rejectListen(new AgentApiRuntimeError('listen_failed'))
    }
    const onListening = () => {
      server.off('error', onError)
      resolveListen()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, host)
  })
}

function closeServer(server: Server): Promise<void> {
  if (!server.listening) return Promise.resolve()
  return new Promise((resolveClose, rejectClose) => {
    server.close((closeError) =>
      closeError ? rejectClose(closeError) : resolveClose()
    )
  })
}

export async function startAgentApiServer(
  options: AgentApiStartOptions = {},
  legacyPort?: number
): Promise<StartedAgentApiServer> {
  const env = options.env ?? process.env
  assertPublicDeploymentConfiguration(env)
  if (!isPublicPdfCompilerProcessConfigured(env)) {
    throw new AgentApiRuntimeError('invalid_configuration')
  }
  const port = configuredInteger(
    options.port ?? legacyPort ?? env.PORT,
    DEFAULT_PORT,
    0,
    65_535
  )
  const recoveryLimit = configuredInteger(
    options.recoveryLimit ?? env.RESUME_AGENT_RECOVERY_LIMIT,
    DEFAULT_RECOVERY_LIMIT,
    1,
    1_000
  )
  const host = options.host ?? env.RESUME_AGENT_HOST ?? DEFAULT_HOST
  if (!host.trim()) {
    throw new AgentApiRuntimeError('invalid_configuration')
  }

  const defaultAgent = options.agent ? undefined : createDefaultAgent(env)
  const agent = options.agent ?? defaultAgent?.agent
  if (!agent) throw new AgentApiRuntimeError('invalid_configuration')
  const providerConfigured = options.agent
    ? true
    : (defaultAgent?.providerConfigured ?? false)
  const providerMode =
    options.runtime?.providerMode ?? defaultAgent?.providerMode

  let ownedStore:
    | { kind: 'memory' | 'sqlite'; store: RunStore; close?: () => void }
    | undefined
  let runService = options.runService
  let runStore: 'memory' | 'sqlite'
  if (runService) {
    runStore = options.runtime?.runStore ?? 'memory'
  } else {
    const workerOptions = readRunWorkerOptions(env)
    ownedStore = await createRuntimeStore(env)
    runStore = ownedStore.kind
    runService = new ResumeAgentRunService(agent, {
      store: ownedStore.store,
      ...workerOptions,
    })
  }

  let auth = options.auth
  let ownedAuth: AuthService | undefined
  let ownedStudentResumeStore: StudentResumeDocumentStore | undefined
  let ownedStudentResumeTaskStore: StudentResumeTaskStore | undefined
  let ownedStudentResumeConfirmationStore:
    | StudentResumeConfirmationStore
    | undefined
  let ownedJobStore: JobStore | undefined
  let studentResumeStore = options.studentResumeStore
  let studentResumeTaskStore = options.studentResumeTaskStore
  let studentResumeConfirmationStore = options.studentResumeConfirmationStore
  let jobStore = options.jobStore
  let server: Server | undefined
  try {
    if (!auth) {
      auth = await createRuntimeAuth(env)
      ownedAuth = auth?.service
    }
    if (!studentResumeStore) {
      const created = await createRuntimeStudentResumeStore(env, auth)
      studentResumeStore = created.store
      if (created.close) ownedStudentResumeStore = created.store
    }
    if (!studentResumeTaskStore) {
      // Injected document stores are used by isolated callers/tests. Do not
      // unexpectedly open the user's default database beside such a store.
      if (options.studentResumeStore && !auth) {
        studentResumeTaskStore = new InMemoryStudentResumeTaskStore()
      } else {
        const created = await createRuntimeStudentResumeTaskStore(env, auth)
        studentResumeTaskStore = created.store
        if (created.close) ownedStudentResumeTaskStore = created.store
      }
    }
    if (
      !studentResumeConfirmationStore &&
      !options.studentResumeStore &&
      !options.studentResumeTaskStore
    ) {
      studentResumeConfirmationStore =
        await createRuntimeStudentResumeConfirmationStore(env, auth)
      ownedStudentResumeConfirmationStore = studentResumeConfirmationStore
    }
    if (!jobStore) {
      const created = await createRuntimeJobStore(env, auth)
      jobStore = created.store
      if (created.close) ownedJobStore = created.store
    }
    const recoveredTasks = await runService.recoverPendingTasks(recoveryLimit)
    server = createAgentApiServer({
      agent,
      runService,
      auth,
      jobStore,
      studentResumeStore,
      studentResumeTaskStore,
      studentResumeConfirmationStore,
      now: options.now,
      ...(options.assistantLlm !== undefined
        ? { assistantLlm: options.assistantLlm }
        : defaultAgent?.providerMode === 'model'
          ? { assistantLlm: defaultAgent.studentResumeLlm }
          : {}),
      studentResumeLlm:
        options.studentResumeLlm !== undefined
          ? options.studentResumeLlm
          : (defaultAgent?.studentResumeLlm ?? null),
      studentResumePdfCompiler: options.studentResumePdfCompiler,
      studentReactivePdfCompiler: options.studentReactivePdfCompiler,
      studentPdfInspector: options.studentPdfInspector,
      env,
      workRateLimit: options.workRateLimit,
      runtime: {
        providerConfigured,
        providerMode,
        runStore,
        ...(defaultAgent?.semanticMatching
          ? { semanticMatching: defaultAgent.semanticMatching }
          : {}),
      },
    })
    await listen(server, port, host)
    // Keep polling after startup recovery so released tasks and tasks created
    // by later requests are retried without requiring another process restart.
    runService.startWorker()
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new AgentApiRuntimeError('listen_failed')
    }
    const url = `http://${host}:${address.port}`
    options.logger?.(
      `YAMLResume agent API listening on ${url} (${runStore} RunStore, auth ${auth ? 'enabled' : 'disabled'}, provider ${defaultAgent?.provider ?? 'injected'}${defaultAgent?.semanticMatching ? `, semantic matching ${defaultAgent.semanticMatching}` : ''})`
    )

    let closing: Promise<void> | undefined
    return {
      server,
      url,
      recoveredTasks,
      runStore,
      authentication: auth ? 'enabled' : 'disabled',
      close() {
        closing ??= (async () => {
          try {
            await closeServer(server as Server)
          } finally {
            try {
              await closeAgentApiBackground(server as Server)
            } finally {
              try {
                await runService.close()
              } finally {
                try {
                  ownedStore?.close?.()
                } finally {
                  try {
                    ownedJobStore?.close?.()
                  } finally {
                    try {
                      ownedStudentResumeStore?.close?.()
                    } finally {
                      try {
                        ownedStudentResumeTaskStore?.close?.()
                      } finally {
                        try {
                          ownedStudentResumeConfirmationStore?.close?.()
                        } finally {
                          ownedAuth?.close()
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        })()
        return closing
      },
    }
  } catch (error) {
    if (server) await closeServer(server).catch(() => undefined)
    if (server) await closeAgentApiBackground(server).catch(() => undefined)
    await runService.close().catch(() => undefined)
    try {
      ownedStore?.close?.()
    } catch {
      // Preserve the safe startup error.
    }
    try {
      ownedJobStore?.close?.()
    } catch {
      // Preserve the safe startup error.
    }
    try {
      ownedStudentResumeStore?.close?.()
    } catch {
      // Preserve the safe startup error.
    }
    try {
      ownedStudentResumeTaskStore?.close?.()
    } catch {
      // Preserve the safe startup error.
    }
    try {
      ownedStudentResumeConfirmationStore?.close?.()
    } catch {
      // Preserve the safe startup error.
    }
    try {
      ownedAuth?.close()
    } catch {
      // Preserve the safe startup error.
    }
    if (error instanceof AgentApiRuntimeError) throw error
    throw new AgentApiRuntimeError('listen_failed')
  }
}

export { assertPublicDeploymentConfiguration } from './public-deployment'

const executablePath = process.argv[1]?.replaceAll('\\', '/')
if (
  executablePath?.endsWith('/server.ts') ||
  executablePath?.endsWith('/server.js')
) {
  void startAgentApiServer({ logger: console.log })
    .then((runtime) => {
      let shuttingDown = false
      const shutdown = (): void => {
        if (shuttingDown) return
        shuttingDown = true
        void runtime.close().then(
          () => {
            // Runtime close asks active durable Run Provider requests to abort
            // before releasing their heartbeats. Explicit exit remains the
            // executable's final convergence guard for injected LlmClient
            // implementations that ignore AbortSignal.
            process.exit(0)
          },
          () => {
            console.error('Agent API failed to shut down cleanly.')
            process.exit(1)
          }
        )
      }
      process.once('SIGINT', shutdown)
      process.once('SIGTERM', shutdown)
    })
    .catch((error: unknown) => {
      const message =
        error instanceof AgentApiRuntimeError
          ? error.message
          : 'Agent API failed to start.'
      console.error(message)
      process.exitCode = 1
    })
}
