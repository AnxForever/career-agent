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
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

import {
  buildAuthorizeUrl,
  exchangeCodeForToken,
  fetchIdentity,
  OAuthError,
  type OAuthHttpDeps,
  type OAuthIdentity,
  type OAuthProviderDescriptor,
  pkceChallenge,
  randomUrlSafe,
} from './oauth'
import { chargeQuotaWindow, inspectQuotaWindow } from './public-work-quota'

/**
 * Schema version, checked for *strict equality* after `migrate` runs — a
 * database written by a newer build is refused rather than silently used.
 *
 * New tables therefore go into the same idempotent `CREATE TABLE IF NOT
 * EXISTS` block below and leave this number alone: re-running the block adds
 * them to an existing file. Bump this only for a change that rewrites or
 * reinterprets existing rows, and bring real migration code with it.
 */
const AUTH_SCHEMA_VERSION = 1
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1_000
/** Used when the user did not tick "remember me"; the cookie dies with the browser. */
const DEFAULT_TRANSIENT_SESSION_TTL_MS = 12 * 60 * 60 * 1_000
const LOGIN_FAILURE_LIMIT = 5
const LOGIN_BLOCK_MS = 15 * 60 * 1_000
const PASSWORD_DIGEST_BYTES = 64
/** How long a reset link stays usable. Short: it is a credential. */
const DEFAULT_PASSWORD_RESET_TTL_MS = 30 * 60 * 1_000
/** Requests accepted per address inside the window below. */
const PASSWORD_RESET_REQUEST_LIMIT = 5
const PASSWORD_RESET_WINDOW_MS = 60 * 60 * 1_000
/** How long a started sign-in may take to come back from the provider. */
const OAUTH_STATE_TTL_MS = 10 * 60 * 1_000
/**
 * Accounts created through a provider have no password. The stored value is a
 * marker that can never match a real password record, so `login` rejects it:
 * the account can only be entered through the provider, or by completing a
 * reset (which is how such a user sets a password for the first time).
 */
const OAUTH_ONLY_PASSWORD = 'oauth-only'
const PROVIDER_CREDENTIAL_SCHEMA = 'yamlresume-provider-credential-v1'
const PROFILE_SCHEMA = 'yamlresume-profile-v1'
const STUDENT_RESUME_SCHEMA = 'yamlresume-student-resume-v1'
const STUDENT_RESUME_TASK_SCHEMA = 'yamlresume-student-resume-task-v1'
const JOB_SCHEMA = 'yamlresume-job-v1'
const JOB_RUN_REQUEST_SCHEMA = 'yamlresume-job-run-request-v1'
const ASSISTANT_SESSION_SCHEMA = 'yamlresume-job-assistant-session-v1'
/**
 * Ceiling on the plaintext profile payload. The resume, the tailor preferences
 * and the text materials all live in one document, so the cap is generous —
 * but it is a cap: the encrypted row is a single SQLite value, not a document
 * store, and an unbounded write here would be a memory and disk problem later.
 */
const MAX_PROFILE_BYTES = 1_048_576
const MAX_STUDENT_RESUME_BYTES = 1_048_576
const MAX_STUDENT_RESUME_TASK_BYTES = 1_048_576
const MAX_JOB_BYTES = 1_048_576
const MAX_JOB_RUN_REQUEST_BYTES = 4_194_304
const MAX_JOBS_PER_OWNER = 200
const MAX_RUNS_PER_JOB = 200
const MAX_JOB_PAGE_SIZE = 200
const MAX_ASSISTANT_SESSION_BYTES = 1_048_576
const MAX_ASSISTANT_SESSION_TURNS = 50
const DEFAULT_ASSISTANT_TURN_LEASE_MS = 5 * 60 * 1_000

export type AuthErrorCode =
  | 'invalid_configuration'
  | 'invalid_registration'
  | 'user_exists'
  | 'invalid_credentials'
  | 'login_rate_limited'
  | 'not_authenticated'
  | 'invalid_provider_credential'
  | 'credential_not_found'
  | 'credential_unavailable'
  | 'invalid_profile'
  | 'profile_unavailable'
  | 'invalid_student_resume'
  | 'student_resume_unavailable'
  | 'invalid_job'
  | 'job_unavailable'
  | 'invalid_job_run'
  | 'job_run_unavailable'
  | 'invalid_assistant_session'
  | 'assistant_session_unavailable'
  | 'invalid_reset_token'
  | 'invalid_invite_code'
  | 'invalid_oauth_state'
  | 'oauth_email_unverified'
  | 'oauth_email_unavailable'
  | 'oauth_failed'
  | 'oauth_unavailable'
  | 'reset_rate_limited'
  | 'run_not_found'
  | 'closed'
  | 'storage_failed'

export class AuthError extends Error {
  constructor(readonly code: AuthErrorCode) {
    super(authErrorMessage(code))
    this.name = 'AuthError'
  }
}

export interface AuthUser {
  readonly id: string
  readonly email: string
  readonly createdAt: string
}

export interface AuthSession {
  readonly user: AuthUser
  readonly token: string
  readonly expiresAt: string
  /**
   * `true` when the client asked to be remembered: the cookie carries an
   * `Expires` date and survives a browser restart. `false` means a session
   * cookie that the browser discards when it closes, even though the
   * server-side row still expires on its own (shorter) schedule.
   */
  readonly persistent: boolean
}

export interface AuthCredentials {
  readonly email: string
  readonly password: string
  /** Keep the session across browser restarts. Defaults to `false`. */
  readonly remember?: boolean
}

export interface ProviderCredentialSummary {
  readonly providerId: string
  readonly createdAt: string
  readonly updatedAt: string
}

/** When a profile was first written and last replaced. Never its contents. */
export interface ProfileSummary {
  readonly createdAt: string
  readonly updatedAt: string
}

export interface StoredProfile extends ProfileSummary {
  /**
   * The decrypted payload, exactly as it was written.
   *
   * The service treats this as an opaque string: it enforces a size ceiling and
   * encrypts it, but it does not know — or need to know — that the bytes happen
   * to be the JSON document the HTTP layer validated. Keeping the seam there
   * means the profile shape can change without a storage migration.
   */
  readonly payload: string
}

export interface StoredStudentResumeDraft {
  readonly id: string
  readonly revision: number
  readonly createdAt: string
  readonly updatedAt: string
  readonly payload: string
  readonly metadata?: {
    readonly stage: 'draft' | 'facts_confirmed' | 'professional'
  }
}

export interface StoredStudentResumeAtomicSnapshot {
  readonly document: StoredStudentResumeDraft | null
  readonly task: StoredStudentResumeTask | null
}

export interface StoredStudentResumeAtomicMutation<T> {
  readonly result: T
  readonly document?: StoredStudentResumeDraft
  readonly task?: StoredStudentResumeTask
}

/** Private task state is versioned independently of a confirmed resume draft. */
export interface StoredStudentResumeTask {
  readonly taskId: string
  readonly revision: number
  readonly createdAt: string
  readonly updatedAt: string
  /** The task store validates this opaque UTF-8 payload, including JSON null tombstones. */
  readonly payload: string
}

/** Encrypted, owner-scoped Job payload plus its optimistic revision metadata. */
export interface StoredJobRecord {
  readonly id: string
  readonly revision: number
  readonly createdAt: string
  readonly updatedAt: string
  readonly payload: string
}

export type JobWriteResult =
  | { readonly kind: 'saved'; readonly job: StoredJobRecord }
  | { readonly kind: 'conflict'; readonly revision: number }
  | { readonly kind: 'job_limit_reached' }
  | { readonly kind: 'not_found' }

export type JobDeleteResult =
  | { readonly kind: 'deleted' }
  | {
      readonly kind: 'conflict'
      readonly revision: number
      readonly reason: 'revision' | 'pending_run' | 'assistant_turn_active'
    }
  | { readonly kind: 'not_found' }

export interface JobRunOperation {
  readonly ownerId: string
  readonly jobId: string
  readonly runId: string
  readonly idempotencyKey: string
  readonly requestFingerprint: string
  readonly jobRevision: number
  readonly studentResumeId: string
  readonly studentResumeRevision: number
  readonly state: 'pending' | 'started' | 'missing'
  readonly createdAt: string
  readonly updatedAt: string
  /** Present only while a pending operation needs crash recovery. */
  readonly requestPayload?: string
}

export type JobRunReserveResult =
  | {
      readonly kind: 'reserved' | 'existing'
      readonly operation: JobRunOperation
    }
  | { readonly kind: 'idempotency_conflict' }
  | { readonly kind: 'run_id_conflict' }
  | { readonly kind: 'job_not_found' }
  | { readonly kind: 'job_run_limit_reached' }
  | { readonly kind: 'job_revision_conflict'; readonly revision: number }
  | {
      readonly kind: 'student_resume_revision_conflict'
      readonly resumeId: string | null
      readonly revision: number
    }
  | {
      readonly kind: 'rate_limited'
      readonly decision: WorkRateLimitDecision
    }

export interface JobRunReservationInput {
  readonly jobId: string
  readonly jobRevision: number
  readonly studentResumeId: string
  readonly studentResumeRevision: number
  readonly idempotencyKey: string
  readonly requestFingerprint: string
  readonly runId: string
  readonly requestPayload: string
}

export type AssistantTurnState =
  | 'running'
  | 'awaiting_confirmation'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted'
  | 'outcome_unknown'

export type AssistantTurnOperationState = AssistantTurnState | 'confirming'

export interface StoredAssistantSession {
  readonly id: string
  readonly jobId: string
  readonly revision: number
  readonly status: 'active' | 'stopped'
  readonly createdAt: string
  readonly updatedAt: string
  readonly turnCount: number
  /** Serialized core AssistantSession; encrypted in authenticated storage. */
  readonly payload: string
}

export interface StoredAssistantTurn {
  readonly turnId: string
  readonly idempotencyKey: string
  readonly requestFingerprint: string
  readonly attempt: number
  readonly state: AssistantTurnOperationState
  readonly createdAt: string
  readonly updatedAt: string
  readonly leaseExpiresAt?: string
  readonly confirmationKey?: string
}

export interface AssistantUserMessage {
  readonly id: string
  readonly role: 'user'
  readonly content: string
}

export interface AssistantTurnReservationInput {
  readonly jobId: string
  readonly jobRevision: number
  readonly sessionId: string
  readonly expectedSessionId: string | null
  readonly expectedSessionRevision: number
  readonly studentResumeId: string | null
  readonly studentResumeRevision: number
  readonly idempotencyKey: string
  readonly requestFingerprint: string
  readonly turnId: string
  readonly userMessage: AssistantUserMessage
  readonly sessionPayload: string
  readonly turnCount: number
}

export type AssistantTurnReserveResult =
  | {
      readonly kind: 'reserved'
      readonly session: StoredAssistantSession
      readonly turn: StoredAssistantTurn
      readonly fenceToken: string
    }
  | {
      readonly kind: 'existing'
      readonly session: StoredAssistantSession
      readonly turn: StoredAssistantTurn
    }
  | { readonly kind: 'idempotency_conflict' }
  | { readonly kind: 'idempotency_tombstoned' }
  | { readonly kind: 'turn_id_conflict' }
  | { readonly kind: 'job_not_found' }
  | { readonly kind: 'job_revision_conflict'; readonly revision: number }
  | { readonly kind: 'session_not_found' }
  | { readonly kind: 'session_id_conflict' }
  | { readonly kind: 'session_revision_conflict'; readonly revision: number }
  | { readonly kind: 'session_stopped' }
  | {
      readonly kind: 'student_resume_revision_conflict'
      readonly resumeId: string | null
      readonly revision: number
    }
  | {
      readonly kind: 'turn_active'
      readonly turnId: string
      readonly state: AssistantTurnOperationState
    }
  | { readonly kind: 'turn_limit_reached' }
  | { readonly kind: 'payload_limit' }
  | {
      readonly kind: 'rate_limited'
      readonly decision: WorkRateLimitDecision
    }

export type AssistantProgressWriteResult =
  | {
      readonly kind: 'saved'
      readonly session: StoredAssistantSession
      readonly turn: StoredAssistantTurn
    }
  | { readonly kind: 'session_not_found' }
  | { readonly kind: 'turn_not_found' }
  | { readonly kind: 'session_revision_conflict'; readonly revision: number }
  | { readonly kind: 'turn_count_conflict' }
  | { readonly kind: 'fence_conflict' }
  | { readonly kind: 'turn_state_conflict' }
  | { readonly kind: 'confirmation_in_progress' }
  | { readonly kind: 'turn_limit_reached' }
  | { readonly kind: 'payload_limit' }

export type AssistantTurnRetryResult =
  | {
      readonly kind: 'claimed'
      readonly session: StoredAssistantSession
      readonly turn: StoredAssistantTurn
      readonly fenceToken: string
    }
  | { readonly kind: 'session_not_found' }
  | { readonly kind: 'turn_not_found' }
  | { readonly kind: 'session_revision_conflict'; readonly revision: number }
  | { readonly kind: 'turn_count_conflict' }
  | { readonly kind: 'turn_not_retryable' }
  | { readonly kind: 'turn_active' }
  | { readonly kind: 'turn_limit_reached' }
  | { readonly kind: 'payload_limit' }
  | {
      readonly kind: 'rate_limited'
      readonly decision: WorkRateLimitDecision
    }

export type AssistantConfirmationClaimResult =
  | {
      readonly kind: 'claimed'
      readonly session: StoredAssistantSession
      readonly turn: StoredAssistantTurn
      readonly fenceToken: string
      readonly confirmationKey: string
    }
  | { readonly kind: 'session_not_found' }
  | { readonly kind: 'turn_not_found' }
  | { readonly kind: 'session_revision_conflict'; readonly revision: number }
  | { readonly kind: 'turn_count_conflict' }
  | { readonly kind: 'turn_active' }
  | { readonly kind: 'turn_not_claimable' }
  | { readonly kind: 'turn_limit_reached' }
  | { readonly kind: 'payload_limit' }

export type AssistantSessionDeleteResult =
  | { readonly kind: 'deleted' }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'confirmation_required' }
  | { readonly kind: 'session_revision_conflict'; readonly revision: number }
  | { readonly kind: 'turn_active'; readonly turnId: string }

export type StudentResumeDraftWriteResult =
  | { readonly kind: 'saved'; readonly document: StoredStudentResumeDraft }
  | { readonly kind: 'conflict'; readonly revision: number }

export type StudentResumeTaskWriteResult =
  | { readonly kind: 'saved'; readonly document: StoredStudentResumeTask }
  | { readonly kind: 'conflict'; readonly revision: number }

export interface WorkRateLimitPolicy {
  readonly limit: number
  readonly windowMs: number
  /** Shared across accounts when the server uses a shared model credential. */
  readonly global?: {
    readonly limit: number
    readonly windowMs: number
  }
}

export interface WorkRateLimitDecision {
  readonly allowed: boolean
  readonly limit: number
  readonly remaining: number
  readonly resetAt: string
  readonly retryAfterSeconds: number
}

export interface PasswordScryptParameters {
  readonly cost: number
  readonly blockSize: number
  readonly parallelization: number
  readonly maxmem: number
}

/**
 * Where a reset link is sent. The service never delivers mail itself: it hands
 * the raw link to this port, so tests can capture it and a deployment can plug
 * in SMTP or a transactional email API. The default adapter only records that
 * delivery is unavailable; it never exposes the bearer link or recipient.
 */
export interface AuthEmailPort {
  sendPasswordReset(message: {
    readonly to: string
    readonly resetUrl: string
    readonly expiresAt: string
  }): Promise<void>
}

export function createLoggingEmailPort(
  log: (line: string) => void = (line) => console.log(line)
): AuthEmailPort {
  return {
    async sendPasswordReset() {
      log('[auth] Password reset delivery is not configured.')
    },
  }
}

export interface CredentialEncryptionKey {
  readonly id: string
  readonly key: Buffer
}

export interface AuthServiceOptions {
  readonly databasePath: string
  readonly credentialEncryptionKeys: readonly CredentialEncryptionKey[]
  readonly activeCredentialEncryptionKeyId: string
  readonly passwordScrypt?: PasswordScryptParameters
  readonly sessionTtlMs?: number
  /**
   * Lifetime used when `remember` is not set. Deliberately much shorter than
   * `sessionTtlMs`: the cookie dies with the browser anyway, and a short
   * server-side expiry bounds how long a leaked token stays usable.
   */
  readonly transientSessionTtlMs?: number
  readonly passwordResetTtlMs?: number
  readonly emailPort?: AuthEmailPort
  /** Public base URL used to build the link the user clicks. */
  readonly resetUrlBase?: string
  /** Providers with credentials configured. Empty means social sign-in is off. */
  readonly oauthProviders?: readonly OAuthProviderDescriptor[]
  readonly oauthRedirectBase?: string
  readonly now?: () => Date
}

interface PasswordRecord {
  readonly algorithm: 'scrypt'
  readonly version: 1
  readonly cost: number
  readonly blockSize: number
  readonly parallelization: number
  readonly salt: string
  readonly digest: string
}

interface UserRow {
  readonly id: string
  readonly email: string
  readonly password_hash: string
  readonly created_at: number | bigint
}

interface ProviderCredentialRow {
  readonly user_id: string
  readonly provider_id: string
  readonly key_id: string
  readonly nonce: Uint8Array
  readonly ciphertext: Uint8Array
  readonly auth_tag: Uint8Array
  readonly created_at: number | bigint
  readonly updated_at: number | bigint
}

interface ProfileRow {
  readonly user_id: string
  readonly key_id: string
  readonly nonce: Uint8Array
  readonly ciphertext: Uint8Array
  readonly auth_tag: Uint8Array
  readonly created_at: number | bigint
  readonly updated_at: number | bigint
}

interface StudentResumeDraftRow extends ProfileRow {
  readonly resume_id: string
  readonly revision: number | bigint
}

interface StudentResumeTaskRow extends ProfileRow {
  readonly task_id: string
  readonly revision: number | bigint
}

interface JobRow extends ProfileRow {
  readonly job_id: string
  readonly revision: number | bigint
}

interface JobRunOperationRow {
  readonly user_id: string
  readonly job_id: string
  readonly run_id: string
  readonly idempotency_key: string
  readonly request_fingerprint: string
  readonly job_revision: number | bigint
  readonly student_resume_id: string
  readonly student_resume_revision: number | bigint
  readonly state: 'pending' | 'started' | 'missing'
  readonly key_id: string | null
  readonly nonce: Uint8Array | null
  readonly ciphertext: Uint8Array | null
  readonly auth_tag: Uint8Array | null
  readonly created_at: number | bigint
  readonly updated_at: number | bigint
}

interface AssistantSessionRow {
  readonly user_id: string
  readonly job_id: string
  readonly session_id: string
  readonly revision: number | bigint
  readonly status: 'active' | 'stopped'
  readonly turn_count: number | bigint
  readonly key_id: string
  readonly nonce: Uint8Array
  readonly ciphertext: Uint8Array
  readonly auth_tag: Uint8Array
  readonly created_at: number | bigint
  readonly updated_at: number | bigint
}

interface AssistantTurnRow {
  readonly user_id: string
  readonly job_id: string
  readonly session_id: string
  readonly turn_id: string
  readonly idempotency_key: string
  readonly request_fingerprint: string
  readonly attempt: number | bigint
  readonly state: AssistantTurnOperationState
  readonly fence_token_hash: string | null
  readonly lease_expires_at: number | bigint | null
  readonly confirmation_key: string | null
  readonly created_at: number | bigint
  readonly updated_at: number | bigint
}

const DEFAULT_PASSWORD_SCRYPT: PasswordScryptParameters = {
  cost: 2 ** 17,
  blockSize: 8,
  parallelization: 1,
  maxmem: 256 * 1024 * 1024,
}

function authErrorMessage(code: AuthErrorCode): string {
  switch (code) {
    case 'invalid_configuration':
      return 'Authentication configuration is invalid'
    case 'invalid_registration':
      return 'Registration data is invalid'
    case 'user_exists':
      return 'An account already exists for this email'
    case 'invalid_credentials':
      return 'Email or password is invalid'
    case 'login_rate_limited':
      return 'Too many login attempts; try again later'
    case 'invalid_reset_token':
      return 'The password reset link is invalid or has expired'
    case 'invalid_invite_code':
      return 'A valid invitation code is required to register'
    case 'invalid_oauth_state':
      return 'The sign-in attempt expired or did not match; start again'
    case 'oauth_email_unverified':
      return 'The provider did not verify this email address'
    case 'oauth_email_unavailable':
      return 'The provider did not return an email address'
    case 'oauth_failed':
      return 'Sign-in with that provider failed'
    case 'oauth_unavailable':
      return 'That sign-in provider is not configured'
    case 'reset_rate_limited':
      return 'Too many reset requests; try again later'
    case 'not_authenticated':
      return 'Authentication is required'
    case 'invalid_provider_credential':
      return 'Provider credential data is invalid'
    case 'credential_not_found':
      return 'Provider credential not found'
    case 'credential_unavailable':
      return 'Provider credential is unavailable'
    case 'invalid_profile':
      return 'Profile data is invalid'
    case 'profile_unavailable':
      return 'Profile is unavailable'
    case 'invalid_student_resume':
      return 'Student resume draft is invalid'
    case 'student_resume_unavailable':
      return 'Student resume draft is unavailable'
    case 'invalid_job':
      return 'Job data is invalid'
    case 'job_unavailable':
      return 'Job data is unavailable'
    case 'invalid_job_run':
      return 'Job run data is invalid'
    case 'job_run_unavailable':
      return 'Job run data is unavailable'
    case 'invalid_assistant_session':
      return 'Assistant session data is invalid'
    case 'assistant_session_unavailable':
      return 'Assistant session data is unavailable'
    case 'run_not_found':
      return 'Run not found'
    case 'closed':
      return 'Authentication service is closed'
    case 'storage_failed':
      return 'Authentication storage operation failed'
  }
}

function isPowerOfTwo(value: number): boolean {
  return value > 1 && (value & (value - 1)) === 0
}

function validateOptions(options: AuthServiceOptions): void {
  const parameters = options.passwordScrypt ?? DEFAULT_PASSWORD_SCRYPT
  const keyIds = options.credentialEncryptionKeys.map(({ id }) => id)
  if (
    !options.databasePath.trim() ||
    !options.activeCredentialEncryptionKeyId.trim() ||
    options.credentialEncryptionKeys.length === 0 ||
    new Set(keyIds).size !== keyIds.length ||
    options.credentialEncryptionKeys.some(
      ({ id, key }) => !id.trim() || key.byteLength !== 32
    ) ||
    !keyIds.includes(options.activeCredentialEncryptionKeyId) ||
    !Number.isSafeInteger(parameters.cost) ||
    !isPowerOfTwo(parameters.cost) ||
    !Number.isSafeInteger(parameters.blockSize) ||
    parameters.blockSize < 1 ||
    !Number.isSafeInteger(parameters.parallelization) ||
    parameters.parallelization < 1 ||
    !Number.isSafeInteger(parameters.maxmem) ||
    parameters.maxmem < 128 * parameters.cost * parameters.blockSize ||
    (options.sessionTtlMs !== undefined &&
      (!Number.isSafeInteger(options.sessionTtlMs) ||
        options.sessionTtlMs < 60_000)) ||
    (options.transientSessionTtlMs !== undefined &&
      (!Number.isSafeInteger(options.transientSessionTtlMs) ||
        options.transientSessionTtlMs < 60_000)) ||
    (options.passwordResetTtlMs !== undefined &&
      (!Number.isSafeInteger(options.passwordResetTtlMs) ||
        options.passwordResetTtlMs < 60_000))
  ) {
    throw new AuthError('invalid_configuration')
  }
}

function migrate(database: DatabaseSync): void {
  try {
    database.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS resume_agent_auth_schema (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        version INTEGER NOT NULL CHECK (version >= 1)
      ) STRICT;
      INSERT INTO resume_agent_auth_schema (singleton, version)
      VALUES (1, ${AUTH_SCHEMA_VERSION})
      ON CONFLICT(singleton) DO NOTHING;
      CREATE TABLE IF NOT EXISTS resume_agent_users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS resume_agent_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES resume_agent_users(id) ON DELETE CASCADE
      ) STRICT;
      CREATE INDEX IF NOT EXISTS resume_agent_sessions_user_expiry
      ON resume_agent_sessions (user_id, expires_at);
      CREATE TABLE IF NOT EXISTS resume_agent_password_resets (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER,
        FOREIGN KEY (user_id) REFERENCES resume_agent_users(id) ON DELETE CASCADE
      ) STRICT;
      CREATE INDEX IF NOT EXISTS resume_agent_password_resets_user
      ON resume_agent_password_resets (user_id, expires_at);
      CREATE TABLE IF NOT EXISTS resume_agent_oauth_states (
        state_hash TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        code_verifier TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER
      ) STRICT;
      CREATE TABLE IF NOT EXISTS resume_agent_oauth_identities (
        provider_id TEXT NOT NULL,
        subject TEXT NOT NULL,
        user_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (provider_id, subject),
        FOREIGN KEY (user_id) REFERENCES resume_agent_users(id) ON DELETE CASCADE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS resume_agent_reset_requests (
        email_hash TEXT PRIMARY KEY,
        requests INTEGER NOT NULL CHECK (requests >= 1),
        window_started_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS resume_agent_login_failures (
        email_hash TEXT PRIMARY KEY,
        failures INTEGER NOT NULL CHECK (failures >= 1),
        blocked_until INTEGER
      ) STRICT;
      CREATE TABLE IF NOT EXISTS resume_agent_provider_credentials (
        user_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        key_id TEXT NOT NULL,
        nonce BLOB NOT NULL,
        ciphertext BLOB NOT NULL,
        auth_tag BLOB NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, provider_id),
        FOREIGN KEY (user_id) REFERENCES resume_agent_users(id) ON DELETE CASCADE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS resume_agent_run_owners (
        run_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES resume_agent_users(id) ON DELETE CASCADE
      ) STRICT;
      CREATE INDEX IF NOT EXISTS resume_agent_run_owners_user
      ON resume_agent_run_owners (user_id, created_at);
      CREATE TABLE IF NOT EXISTS resume_agent_profiles (
        user_id TEXT PRIMARY KEY,
        key_id TEXT NOT NULL,
        nonce BLOB NOT NULL,
        ciphertext BLOB NOT NULL,
        auth_tag BLOB NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES resume_agent_users(id) ON DELETE CASCADE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS resume_agent_student_resumes (
        user_id TEXT PRIMARY KEY,
        resume_id TEXT NOT NULL UNIQUE,
        revision INTEGER NOT NULL CHECK (revision >= 1),
        key_id TEXT NOT NULL,
        nonce BLOB NOT NULL,
        ciphertext BLOB NOT NULL,
        auth_tag BLOB NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES resume_agent_users(id) ON DELETE CASCADE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS resume_agent_student_tasks (
        user_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL UNIQUE,
        revision INTEGER NOT NULL CHECK (revision >= 1),
        key_id TEXT NOT NULL,
        nonce BLOB NOT NULL,
        ciphertext BLOB NOT NULL,
        auth_tag BLOB NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES resume_agent_users(id) ON DELETE CASCADE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS resume_agent_jobs (
        user_id TEXT NOT NULL,
        job_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 1),
        key_id TEXT NOT NULL,
        nonce BLOB NOT NULL,
        ciphertext BLOB NOT NULL,
        auth_tag BLOB NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, job_id),
        FOREIGN KEY (user_id) REFERENCES resume_agent_users(id) ON DELETE CASCADE
      ) STRICT;
      CREATE INDEX IF NOT EXISTS resume_agent_jobs_user_updated
      ON resume_agent_jobs (user_id, updated_at DESC);
      CREATE TABLE IF NOT EXISTS resume_agent_job_run_operations (
        user_id TEXT NOT NULL,
        job_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        run_id TEXT NOT NULL UNIQUE,
        request_fingerprint TEXT NOT NULL,
        job_revision INTEGER NOT NULL CHECK (job_revision >= 1),
        student_resume_id TEXT NOT NULL,
        student_resume_revision INTEGER NOT NULL CHECK (student_resume_revision >= 1),
        state TEXT NOT NULL CHECK (state IN ('pending', 'started', 'missing')),
        key_id TEXT,
        nonce BLOB,
        ciphertext BLOB,
        auth_tag BLOB,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, job_id, idempotency_key),
        FOREIGN KEY (user_id, job_id)
          REFERENCES resume_agent_jobs(user_id, job_id) ON DELETE CASCADE,
        CHECK (
          (state = 'pending' AND key_id IS NOT NULL AND nonce IS NOT NULL
            AND ciphertext IS NOT NULL AND auth_tag IS NOT NULL)
          OR
          (state IN ('started', 'missing') AND key_id IS NULL AND nonce IS NULL
            AND ciphertext IS NULL AND auth_tag IS NULL)
        )
      ) STRICT;
      CREATE INDEX IF NOT EXISTS resume_agent_job_run_operations_pending
      ON resume_agent_job_run_operations (user_id, created_at)
      WHERE state = 'pending';
      CREATE TABLE IF NOT EXISTS resume_agent_job_assistant_sessions (
        user_id TEXT NOT NULL,
        job_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 1),
        status TEXT NOT NULL CHECK (status IN ('active', 'stopped')),
        turn_count INTEGER NOT NULL CHECK (turn_count >= 0 AND turn_count <= ${MAX_ASSISTANT_SESSION_TURNS}),
        key_id TEXT NOT NULL,
        nonce BLOB NOT NULL,
        ciphertext BLOB NOT NULL,
        auth_tag BLOB NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, job_id),
        UNIQUE (user_id, job_id, session_id),
        UNIQUE (user_id, session_id),
        FOREIGN KEY (user_id, job_id)
          REFERENCES resume_agent_jobs(user_id, job_id) ON DELETE CASCADE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS resume_agent_job_assistant_turns (
        user_id TEXT NOT NULL,
        job_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        turn_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        request_fingerprint TEXT NOT NULL,
        attempt INTEGER NOT NULL CHECK (attempt >= 1),
        state TEXT NOT NULL CHECK (state IN (
          'running', 'awaiting_confirmation', 'confirming', 'completed',
          'failed', 'cancelled', 'interrupted', 'outcome_unknown'
        )),
        fence_token_hash TEXT,
        lease_expires_at INTEGER,
        confirmation_key TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, job_id, session_id, turn_id),
        UNIQUE (user_id, job_id, idempotency_key),
        FOREIGN KEY (user_id, job_id, session_id)
          REFERENCES resume_agent_job_assistant_sessions(user_id, job_id, session_id)
          ON DELETE CASCADE,
        CHECK (
          (state IN ('running', 'confirming') AND fence_token_hash IS NOT NULL
            AND lease_expires_at IS NOT NULL)
          OR
          (state NOT IN ('running', 'confirming') AND fence_token_hash IS NULL
            AND lease_expires_at IS NULL)
        ),
        CHECK (
          (state = 'confirming' AND confirmation_key IS NOT NULL)
          OR (state <> 'confirming' AND confirmation_key IS NULL)
        )
      ) STRICT;
      CREATE INDEX IF NOT EXISTS resume_agent_job_assistant_turns_active
      ON resume_agent_job_assistant_turns (user_id, job_id, updated_at)
      WHERE state IN ('running', 'awaiting_confirmation', 'confirming');
      CREATE TABLE IF NOT EXISTS resume_agent_job_assistant_idempotency_tombstones (
        user_id TEXT NOT NULL,
        job_id TEXT NOT NULL,
        idempotency_key_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, job_id, idempotency_key_hash),
        FOREIGN KEY (user_id, job_id)
          REFERENCES resume_agent_jobs(user_id, job_id) ON DELETE CASCADE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS resume_agent_work_rate_limits (
        user_id TEXT PRIMARY KEY,
        requests INTEGER NOT NULL CHECK (requests >= 1),
        window_started_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES resume_agent_users(id) ON DELETE CASCADE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS resume_agent_global_work_rate_limits (
        singleton TEXT PRIMARY KEY CHECK (singleton = 'shared'),
        requests INTEGER NOT NULL CHECK (requests >= 1),
        window_started_at INTEGER NOT NULL
      ) STRICT;
      COMMIT;
    `)
    const schema = database
      .prepare(
        'SELECT version FROM resume_agent_auth_schema WHERE singleton = 1'
      )
      .get() as { version?: number | bigint } | undefined
    if (Number(schema?.version) !== AUTH_SCHEMA_VERSION) {
      throw new AuthError('invalid_configuration')
    }
  } catch (error) {
    try {
      database.exec('ROLLBACK')
    } catch {
      // The transaction may already have committed or rolled back.
    }
    if (error instanceof AuthError) throw error
    throw new AuthError('storage_failed')
  }
}

function canonicalEmail(email: string): string {
  const canonical = email.trim().toLocaleLowerCase('en-US')
  if (
    canonical.length < 3 ||
    canonical.length > 320 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(canonical)
  ) {
    throw new AuthError('invalid_registration')
  }
  return canonical
}

function validatePassword(password: string): void {
  if (password.length < 12 || password.length > 128) {
    throw new AuthError('invalid_registration')
  }
}

function derivePassword(
  password: string,
  salt: Buffer,
  parameters: PasswordScryptParameters
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      PASSWORD_DIGEST_BYTES,
      {
        N: parameters.cost,
        r: parameters.blockSize,
        p: parameters.parallelization,
        maxmem: parameters.maxmem,
      },
      (error, key) => (error ? reject(error) : resolve(key))
    )
  })
}

async function passwordRecord(
  password: string,
  parameters: PasswordScryptParameters
): Promise<string> {
  const salt = randomBytes(16)
  const digest = await derivePassword(password, salt, parameters)
  const record: PasswordRecord = {
    algorithm: 'scrypt',
    version: 1,
    cost: parameters.cost,
    blockSize: parameters.blockSize,
    parallelization: parameters.parallelization,
    salt: salt.toString('base64'),
    digest: digest.toString('base64'),
  }
  return JSON.stringify(record)
}

function parsePasswordRecord(value: string): PasswordRecord {
  try {
    const record = JSON.parse(value) as Partial<PasswordRecord>
    if (
      record.algorithm !== 'scrypt' ||
      record.version !== 1 ||
      !Number.isSafeInteger(record.cost) ||
      !isPowerOfTwo(record.cost ?? 0) ||
      !Number.isSafeInteger(record.blockSize) ||
      (record.blockSize ?? 0) < 1 ||
      !Number.isSafeInteger(record.parallelization) ||
      (record.parallelization ?? 0) < 1 ||
      typeof record.salt !== 'string' ||
      typeof record.digest !== 'string'
    ) {
      throw new Error('Invalid password record')
    }
    const salt = Buffer.from(record.salt, 'base64')
    const digest = Buffer.from(record.digest, 'base64')
    if (salt.byteLength !== 16 || digest.byteLength !== PASSWORD_DIGEST_BYTES) {
      throw new Error('Invalid password record encoding')
    }
    return record as PasswordRecord
  } catch {
    throw new AuthError('storage_failed')
  }
}

function toUser(row: Pick<UserRow, 'id' | 'email' | 'created_at'>): AuthUser {
  const createdAt = Number(row.created_at)
  if (!Number.isSafeInteger(createdAt)) throw new AuthError('storage_failed')
  return {
    id: row.id,
    email: row.email,
    createdAt: new Date(createdAt).toISOString(),
  }
}

function sessionTokenHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('base64url')
}

/** Lowercases without throwing, for cleanup paths that must not fail. */
function canonicalEmailSafe(email: string): string {
  try {
    return canonicalEmail(email)
  } catch {
    return email.trim().toLocaleLowerCase('en-US')
  }
}

function loginFailureKey(email: string): string {
  return createHash('sha256').update(email, 'utf8').digest('base64url')
}

function validateProviderId(providerId: string): void {
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/u.test(providerId)) {
    throw new AuthError('invalid_provider_credential')
  }
}

function validateApiKey(apiKey: string): void {
  if (apiKey.length < 1 || apiKey.length > 8_192 || apiKey.includes('\0')) {
    throw new AuthError('invalid_provider_credential')
  }
}

function credentialAdditionalData(
  userId: string,
  providerId: string,
  keyId: string
): Buffer {
  return Buffer.from(
    JSON.stringify({
      schema: PROVIDER_CREDENTIAL_SCHEMA,
      userId,
      providerId,
      keyId,
    }),
    'utf8'
  )
}

function toProviderCredentialSummary(
  row: Pick<ProviderCredentialRow, 'provider_id' | 'created_at' | 'updated_at'>
): ProviderCredentialSummary {
  const createdAt = Number(row.created_at)
  const updatedAt = Number(row.updated_at)
  if (!Number.isSafeInteger(createdAt) || !Number.isSafeInteger(updatedAt)) {
    throw new AuthError('storage_failed')
  }
  return {
    providerId: row.provider_id,
    createdAt: new Date(createdAt).toISOString(),
    updatedAt: new Date(updatedAt).toISOString(),
  }
}

/**
 * Binds the ciphertext to the account it belongs to and to the key that sealed
 * it, so a row copied between users — or decrypted under the wrong key id —
 * fails authentication instead of returning someone else's resume.
 */
function profileAdditionalData(userId: string, keyId: string): Buffer {
  return Buffer.from(
    JSON.stringify({ schema: PROFILE_SCHEMA, userId, keyId }),
    'utf8'
  )
}

function studentResumeAdditionalData(
  userId: string,
  resumeId: string,
  keyId: string
): Buffer {
  return Buffer.from(
    JSON.stringify({
      schema: STUDENT_RESUME_SCHEMA,
      userId,
      resumeId,
      keyId,
    }),
    'utf8'
  )
}

function studentResumeTaskAdditionalData(
  userId: string,
  taskId: string,
  keyId: string,
  revision: number
): Buffer {
  return Buffer.from(
    JSON.stringify({
      schema: STUDENT_RESUME_TASK_SCHEMA,
      userId,
      taskId,
      keyId,
      revision,
    }),
    'utf8'
  )
}

function jobAdditionalData(
  userId: string,
  jobId: string,
  keyId: string
): Buffer {
  return Buffer.from(
    JSON.stringify({ schema: JOB_SCHEMA, userId, jobId, keyId }),
    'utf8'
  )
}

function jobRunRequestAdditionalData(
  userId: string,
  jobId: string,
  studentResumeId: string,
  idempotencyKey: string,
  runId: string,
  requestFingerprint: string,
  keyId: string
): Buffer {
  return Buffer.from(
    JSON.stringify({
      schema: JOB_RUN_REQUEST_SCHEMA,
      userId,
      jobId,
      studentResumeId,
      idempotencyKey,
      runId,
      requestFingerprint,
      keyId,
    }),
    'utf8'
  )
}

function assistantSessionAdditionalData(
  userId: string,
  jobId: string,
  sessionId: string,
  keyId: string
): Buffer {
  return Buffer.from(
    JSON.stringify({
      schema: ASSISTANT_SESSION_SCHEMA,
      userId,
      jobId,
      sessionId,
      keyId,
    }),
    'utf8'
  )
}

interface EncryptedPayload {
  readonly keyId: string
  readonly nonce: Buffer
  readonly ciphertext: Buffer
  readonly authTag: Buffer
}

function encryptPayload(
  payload: string,
  keyId: string,
  key: Buffer,
  additionalData: Buffer
): EncryptedPayload {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce, {
    authTagLength: 16,
  })
  cipher.setAAD(additionalData)
  return {
    keyId,
    nonce,
    ciphertext: Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]),
    authTag: cipher.getAuthTag(),
  }
}

function decryptPayload(
  ciphertextValue: Uint8Array,
  nonceValue: Uint8Array,
  authTagValue: Uint8Array,
  key: Buffer,
  additionalData: Buffer
): string {
  const nonce = Buffer.from(nonceValue)
  const authTag = Buffer.from(authTagValue)
  if (nonce.byteLength !== 12 || authTag.byteLength !== 16) {
    throw new Error('Invalid encrypted payload envelope')
  }
  const decipher = createDecipheriv('aes-256-gcm', key, nonce, {
    authTagLength: 16,
  })
  decipher.setAAD(additionalData)
  decipher.setAuthTag(authTag)
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextValue)),
    decipher.final(),
  ]).toString('utf8')
}

function validateJobPayload(
  userId: string,
  jobId: string,
  payload: string,
  expectedRevision: number
): void {
  if (
    !userId.trim() ||
    userId.length > 128 ||
    !jobId.trim() ||
    jobId.length > 128 ||
    jobId.includes('\0') ||
    payload.length === 0 ||
    payload.includes('\0') ||
    Buffer.byteLength(payload, 'utf8') > MAX_JOB_BYTES ||
    !Number.isSafeInteger(expectedRevision) ||
    expectedRevision < 0 ||
    expectedRevision >= Number.MAX_SAFE_INTEGER
  ) {
    throw new AuthError('invalid_job')
  }
}

function validateJobRunReservation(
  userId: string,
  input: JobRunReservationInput
): void {
  if (
    !userId.trim() ||
    userId.length > 128 ||
    !input.jobId.trim() ||
    input.jobId.length > 128 ||
    input.jobId.includes('\0') ||
    !input.studentResumeId.trim() ||
    input.studentResumeId.length > 128 ||
    input.studentResumeId.includes('\0') ||
    !input.runId.trim() ||
    input.runId.length > 128 ||
    input.runId.includes('\0') ||
    !/^[A-Za-z0-9:_-]{8,128}$/u.test(input.idempotencyKey) ||
    !/^[a-f0-9]{64}$/u.test(input.requestFingerprint) ||
    !Number.isSafeInteger(input.jobRevision) ||
    input.jobRevision < 1 ||
    !Number.isSafeInteger(input.studentResumeRevision) ||
    input.studentResumeRevision < 1 ||
    input.requestPayload.length === 0 ||
    input.requestPayload.includes('\0') ||
    Buffer.byteLength(input.requestPayload, 'utf8') > MAX_JOB_RUN_REQUEST_BYTES
  ) {
    throw new AuthError('invalid_job_run')
  }
}

function validateAssistantSessionIdentity(
  ownerId: string,
  jobId: string,
  sessionId: string
): void {
  if (
    !ownerId.trim() ||
    ownerId.length > 128 ||
    !jobId.trim() ||
    jobId.length > 128 ||
    jobId.includes('\0') ||
    !sessionId.trim() ||
    sessionId.length > 128 ||
    sessionId.includes('\0')
  ) {
    throw new AuthError('invalid_assistant_session')
  }
}

function validateAssistantTurnReservation(
  ownerId: string,
  input: AssistantTurnReservationInput
): void {
  validateAssistantSessionIdentity(ownerId, input.jobId, input.sessionId)
  if (
    input.expectedSessionId !== null &&
    (!input.expectedSessionId.trim() ||
      input.expectedSessionId.length > 128 ||
      input.expectedSessionId.includes('\0'))
  ) {
    throw new AuthError('invalid_assistant_session')
  }
  if (
    !Number.isSafeInteger(input.jobRevision) ||
    input.jobRevision < 1 ||
    !Number.isSafeInteger(input.expectedSessionRevision) ||
    input.expectedSessionRevision < 0 ||
    input.expectedSessionRevision >= Number.MAX_SAFE_INTEGER ||
    (input.studentResumeId === null
      ? input.studentResumeRevision !== 0
      : !input.studentResumeId.trim() ||
        input.studentResumeId.length > 128 ||
        input.studentResumeId.includes('\0') ||
        !Number.isSafeInteger(input.studentResumeRevision) ||
        input.studentResumeRevision < 1) ||
    !/^[A-Za-z0-9:_-]{8,128}$/u.test(input.idempotencyKey) ||
    !/^[a-f0-9]{64}$/u.test(input.requestFingerprint) ||
    !input.turnId.trim() ||
    input.turnId.length > 128 ||
    input.turnId.includes('\0') ||
    !input.userMessage.id.trim() ||
    input.userMessage.id.length > 128 ||
    !input.userMessage.content.trim() ||
    input.userMessage.content.length > 20_000 ||
    !Number.isSafeInteger(input.turnCount) ||
    input.turnCount < 1
  ) {
    throw new AuthError('invalid_assistant_session')
  }
}

function assistantPayloadLimit(
  payload: string,
  turnCount: number
): 'payload_limit' | 'turn_limit_reached' | undefined {
  if (
    !payload ||
    payload.includes('\0') ||
    Buffer.byteLength(payload, 'utf8') > MAX_ASSISTANT_SESSION_BYTES
  ) {
    return 'payload_limit'
  }
  if (
    !Number.isSafeInteger(turnCount) ||
    turnCount < 0 ||
    turnCount > MAX_ASSISTANT_SESSION_TURNS
  ) {
    return 'turn_limit_reached'
  }
  return undefined
}

function assistantFenceHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

function assistantIdempotencyKeyHash(idempotencyKey: string): string {
  return createHash('sha256').update(idempotencyKey, 'utf8').digest('hex')
}

function assistantConfirmationKey(sessionId: string, turnId: string): string {
  const digest = createHash('sha256')
    .update(`${sessionId}\0${turnId}`, 'utf8')
    .digest('hex')
  return `assistant-confirm-${digest}`
}

function assistantLeaseExpiresAt(now: number): number {
  const result = now + DEFAULT_ASSISTANT_TURN_LEASE_MS
  if (!Number.isSafeInteger(result)) {
    throw new AuthError('invalid_assistant_session')
  }
  return result
}

function toStoredAssistantSession(
  row: AssistantSessionRow,
  payload: string
): StoredAssistantSession {
  const revision = Number(row.revision)
  const turnCount = Number(row.turn_count)
  const createdAt = Number(row.created_at)
  const updatedAt = Number(row.updated_at)
  if (
    !row.session_id.trim() ||
    !row.job_id.trim() ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    !['active', 'stopped'].includes(row.status) ||
    !Number.isSafeInteger(turnCount) ||
    turnCount < 0 ||
    turnCount > MAX_ASSISTANT_SESSION_TURNS ||
    !Number.isSafeInteger(createdAt) ||
    !Number.isSafeInteger(updatedAt)
  ) {
    throw new AuthError('assistant_session_unavailable')
  }
  try {
    return {
      id: row.session_id,
      jobId: row.job_id,
      revision,
      status: row.status,
      createdAt: new Date(createdAt).toISOString(),
      updatedAt: new Date(updatedAt).toISOString(),
      turnCount,
      payload,
    }
  } catch {
    throw new AuthError('assistant_session_unavailable')
  }
}

function toStoredAssistantTurn(row: AssistantTurnRow): StoredAssistantTurn {
  const attempt = Number(row.attempt)
  const createdAt = Number(row.created_at)
  const updatedAt = Number(row.updated_at)
  const leaseExpiresAt =
    row.lease_expires_at === null ? undefined : Number(row.lease_expires_at)
  const hasFence = row.fence_token_hash !== null
  if (
    !row.turn_id.trim() ||
    !row.idempotency_key.trim() ||
    !/^[a-f0-9]{64}$/u.test(row.request_fingerprint) ||
    !Number.isSafeInteger(attempt) ||
    attempt < 1 ||
    ![
      'running',
      'awaiting_confirmation',
      'confirming',
      'completed',
      'failed',
      'cancelled',
      'interrupted',
      'outcome_unknown',
    ].includes(row.state) ||
    !Number.isSafeInteger(createdAt) ||
    !Number.isSafeInteger(updatedAt) ||
    (leaseExpiresAt !== undefined && !Number.isSafeInteger(leaseExpiresAt)) ||
    (row.state === 'running' || row.state === 'confirming') !==
      (hasFence && leaseExpiresAt !== undefined) ||
    (row.state !== 'running' &&
      row.state !== 'confirming' &&
      (hasFence || leaseExpiresAt !== undefined)) ||
    (row.state === 'confirming') !== (row.confirmation_key !== null)
  ) {
    throw new AuthError('assistant_session_unavailable')
  }
  try {
    return {
      turnId: row.turn_id,
      idempotencyKey: row.idempotency_key,
      requestFingerprint: row.request_fingerprint,
      attempt,
      state: row.state,
      createdAt: new Date(createdAt).toISOString(),
      updatedAt: new Date(updatedAt).toISOString(),
      ...(leaseExpiresAt === undefined
        ? {}
        : { leaseExpiresAt: new Date(leaseExpiresAt).toISOString() }),
      ...(row.confirmation_key === null
        ? {}
        : { confirmationKey: row.confirmation_key }),
    }
  } catch {
    throw new AuthError('assistant_session_unavailable')
  }
}

function toStoredJobRecord(row: JobRow, payload: string): StoredJobRecord {
  const revision = Number(row.revision)
  const createdAt = Number(row.created_at)
  const updatedAt = Number(row.updated_at)
  if (
    !row.job_id.trim() ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    !Number.isSafeInteger(createdAt) ||
    !Number.isSafeInteger(updatedAt)
  ) {
    throw new AuthError('job_unavailable')
  }
  try {
    return {
      id: row.job_id,
      revision,
      createdAt: new Date(createdAt).toISOString(),
      updatedAt: new Date(updatedAt).toISOString(),
      payload,
    }
  } catch {
    throw new AuthError('job_unavailable')
  }
}

function validateWorkRateLimitPolicy(policy: WorkRateLimitPolicy): void {
  if (
    !Number.isSafeInteger(policy.limit) ||
    policy.limit < 1 ||
    policy.limit > 1_000 ||
    !Number.isSafeInteger(policy.windowMs) ||
    policy.windowMs < 1_000 ||
    policy.windowMs > 24 * 60 * 60 * 1_000 ||
    (policy.global !== undefined &&
      (!Number.isSafeInteger(policy.global.limit) ||
        policy.global.limit < 1 ||
        policy.global.limit > 1_000_000 ||
        !Number.isSafeInteger(policy.global.windowMs) ||
        policy.global.windowMs < 1_000 ||
        policy.global.windowMs > 31 * 24 * 60 * 60 * 1_000))
  ) {
    throw new AuthError('invalid_configuration')
  }
}

function consumeQuotaInTransaction(
  database: DatabaseSync,
  userId: string,
  policy: WorkRateLimitPolicy,
  now: number
): WorkRateLimitDecision {
  validateWorkRateLimitPolicy(policy)
  const accountWindow = inspectQuotaWindow(
    database,
    'resume_agent_work_rate_limits',
    userId,
    now,
    policy.windowMs
  )
  const globalWindow = policy.global
    ? inspectQuotaWindow(
        database,
        'resume_agent_global_work_rate_limits',
        'shared',
        now,
        policy.global.windowMs
      )
    : undefined
  const accountAllowed = accountWindow.requests < policy.limit
  const globalAllowed =
    !policy.global ||
    !globalWindow ||
    globalWindow.requests < policy.global.limit
  const allowed = accountAllowed && globalAllowed
  if (allowed) {
    chargeQuotaWindow(
      database,
      'resume_agent_work_rate_limits',
      userId,
      accountWindow
    )
    if (globalWindow) {
      chargeQuotaWindow(
        database,
        'resume_agent_global_work_rate_limits',
        'shared',
        globalWindow
      )
    }
  }
  const retryAt = Math.max(
    accountAllowed
      ? now
      : accountWindow.windowStartedAt + accountWindow.windowMs,
    globalAllowed || !globalWindow
      ? now
      : globalWindow.windowStartedAt + globalWindow.windowMs
  )
  return {
    allowed,
    limit: policy.limit,
    remaining: Math.max(
      0,
      policy.limit - accountWindow.requests - (allowed ? 1 : 0)
    ),
    resetAt: new Date(retryAt).toISOString(),
    retryAfterSeconds: allowed
      ? 0
      : Math.max(1, Math.ceil((retryAt - now) / 1_000)),
  }
}

function validateProfilePayload(payload: string): void {
  if (
    payload.length === 0 ||
    payload.includes('\0') ||
    Buffer.byteLength(payload, 'utf8') > MAX_PROFILE_BYTES
  ) {
    throw new AuthError('invalid_profile')
  }
}

function validateStudentResumePayload(
  userId: string,
  payload: string,
  expectedRevision: number
): void {
  if (
    !userId.trim() ||
    userId.length > 128 ||
    payload.length === 0 ||
    payload.includes('\0') ||
    Buffer.byteLength(payload, 'utf8') > MAX_STUDENT_RESUME_BYTES ||
    !Number.isSafeInteger(expectedRevision) ||
    expectedRevision < 0 ||
    expectedRevision >= Number.MAX_SAFE_INTEGER
  ) {
    throw new AuthError('invalid_student_resume')
  }
}

function toStoredStudentResumeDraft(
  row: Pick<
    StudentResumeDraftRow,
    'resume_id' | 'revision' | 'created_at' | 'updated_at'
  >,
  payload: string
): StoredStudentResumeDraft {
  const revision = Number(row.revision)
  const createdAt = Number(row.created_at)
  const updatedAt = Number(row.updated_at)
  if (
    !row.resume_id.trim() ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    !Number.isSafeInteger(createdAt) ||
    !Number.isSafeInteger(updatedAt)
  ) {
    throw new AuthError('student_resume_unavailable')
  }
  try {
    return {
      id: row.resume_id,
      revision,
      createdAt: new Date(createdAt).toISOString(),
      updatedAt: new Date(updatedAt).toISOString(),
      payload,
    }
  } catch {
    throw new AuthError('student_resume_unavailable')
  }
}

const STUDENT_RESUME_ENVELOPE_PREFIX = '\0student-resume-record:v1\0'

function validateStudentResumeMetadata(
  value: unknown
): StoredStudentResumeDraft['metadata'] {
  if (value === undefined) return undefined
  if (
    typeof value !== 'object' ||
    value === null ||
    Object.keys(value).length !== 1 ||
    !('stage' in value) ||
    typeof value.stage !== 'string' ||
    !['draft', 'facts_confirmed', 'professional'].includes(String(value.stage))
  )
    throw new AuthError('invalid_student_resume')
  return { stage: value.stage as 'draft' | 'facts_confirmed' | 'professional' }
}

function encodeStudentResumeRecord(document: StoredStudentResumeDraft): string {
  const metadata = validateStudentResumeMetadata(document.metadata)
  return metadata === undefined
    ? document.payload
    : STUDENT_RESUME_ENVELOPE_PREFIX +
        JSON.stringify({ payload: document.payload, metadata })
}

function decodeStudentResumeRecord(
  document: StoredStudentResumeDraft
): StoredStudentResumeDraft {
  if (!document.payload.startsWith(STUDENT_RESUME_ENVELOPE_PREFIX))
    return document
  try {
    const value: unknown = JSON.parse(
      document.payload.slice(STUDENT_RESUME_ENVELOPE_PREFIX.length)
    )
    if (
      typeof value !== 'object' ||
      value === null ||
      Object.keys(value).sort().join(',') !== 'metadata,payload' ||
      !('payload' in value) ||
      typeof value.payload !== 'string' ||
      !('metadata' in value)
    )
      throw new Error('Invalid private resume record')
    validateStudentResumePayload('record', value.payload, 0)
    return {
      ...document,
      payload: value.payload,
      metadata: validateStudentResumeMetadata(value.metadata),
    }
  } catch {
    throw new AuthError('student_resume_unavailable')
  }
}

function validateStudentResumeTaskWrite(
  userId: string,
  payload: string,
  expectedRevision: number | null
): void {
  if (
    !userId.trim() ||
    userId.length > 128 ||
    userId.includes('\0') ||
    payload.length === 0 ||
    payload.includes('\0') ||
    Buffer.byteLength(payload, 'utf8') > MAX_STUDENT_RESUME_TASK_BYTES ||
    Buffer.from(payload, 'utf8').toString('utf8') !== payload ||
    (expectedRevision !== null &&
      (!Number.isSafeInteger(expectedRevision) ||
        expectedRevision < 0 ||
        expectedRevision >= Number.MAX_SAFE_INTEGER))
  ) {
    throw new AuthError('invalid_student_resume')
  }
}

function toStoredStudentResumeTask(
  row: Pick<
    StudentResumeTaskRow,
    'task_id' | 'revision' | 'created_at' | 'updated_at'
  >,
  payload: string
): StoredStudentResumeTask {
  const revision = Number(row.revision)
  const createdAt = Number(row.created_at)
  const updatedAt = Number(row.updated_at)
  if (
    !row.task_id.trim() ||
    row.task_id.length > 128 ||
    row.task_id.includes('\0') ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    !Number.isSafeInteger(createdAt) ||
    !Number.isSafeInteger(updatedAt)
  ) {
    throw new AuthError('student_resume_unavailable')
  }
  try {
    return {
      taskId: row.task_id,
      revision,
      createdAt: new Date(createdAt).toISOString(),
      updatedAt: new Date(updatedAt).toISOString(),
      payload,
    }
  } catch {
    throw new AuthError('student_resume_unavailable')
  }
}

function toProfileSummary(
  row: Pick<ProfileRow, 'created_at' | 'updated_at'>
): ProfileSummary {
  const createdAt = Number(row.created_at)
  const updatedAt = Number(row.updated_at)
  if (!Number.isSafeInteger(createdAt) || !Number.isSafeInteger(updatedAt)) {
    throw new AuthError('storage_failed')
  }
  return {
    createdAt: new Date(createdAt).toISOString(),
    updatedAt: new Date(updatedAt).toISOString(),
  }
}

export class AuthService {
  private closed = false

  private constructor(
    private readonly database: DatabaseSync,
    private readonly passwordScrypt: PasswordScryptParameters,
    private readonly sessionTtlMs: number,
    private readonly transientSessionTtlMs: number,
    private readonly passwordResetTtlMs: number,
    private readonly emailPort: AuthEmailPort,
    private readonly resetUrlBase: string,
    private readonly oauthProviders: readonly OAuthProviderDescriptor[],
    private readonly oauthRedirectBase: string,
    private readonly now: () => Date,
    private readonly dummyPasswordRecord: PasswordRecord,
    private readonly credentialEncryptionKeys: ReadonlyMap<string, Buffer>,
    private readonly activeCredentialEncryptionKeyId: string
  ) {}

  static async open(options: AuthServiceOptions): Promise<AuthService> {
    validateOptions(options)
    let database: DatabaseSync | undefined
    try {
      const { DatabaseSync } = await import('node:sqlite')
      database = new DatabaseSync(options.databasePath, {
        allowExtension: false,
        enableDoubleQuotedStringLiterals: false,
      })
      database.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
      migrate(database)
      const passwordScrypt = options.passwordScrypt ?? DEFAULT_PASSWORD_SCRYPT
      const dummyPasswordRecord = parsePasswordRecord(
        await passwordRecord(
          randomBytes(32).toString('base64url'),
          passwordScrypt
        )
      )
      return new AuthService(
        database,
        passwordScrypt,
        options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS,
        options.transientSessionTtlMs ?? DEFAULT_TRANSIENT_SESSION_TTL_MS,
        options.passwordResetTtlMs ?? DEFAULT_PASSWORD_RESET_TTL_MS,
        options.emailPort ?? createLoggingEmailPort(),
        options.resetUrlBase ?? 'http://localhost:3100',
        options.oauthProviders ?? [],
        options.oauthRedirectBase ?? 'http://localhost:8790',
        options.now ?? (() => new Date()),
        dummyPasswordRecord,
        new Map(
          options.credentialEncryptionKeys.map(({ id, key }) => [
            id,
            Buffer.from(key),
          ])
        ),
        options.activeCredentialEncryptionKeyId
      )
    } catch (error) {
      try {
        database?.close()
      } catch {
        // Opening failed; there is no usable connection to preserve.
      }
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async register(input: AuthCredentials): Promise<AuthSession> {
    this.ensureOpen()
    const email = canonicalEmail(input.email)
    validatePassword(input.password)
    const passwordHash = await passwordRecord(
      input.password,
      this.passwordScrypt
    )
    const createdAt = this.now().getTime()
    const row: UserRow = {
      id: randomUUID(),
      email,
      password_hash: passwordHash,
      created_at: createdAt,
    }
    try {
      this.database
        .prepare(
          `INSERT INTO resume_agent_users (
             id, email, password_hash, created_at
           ) VALUES (?, ?, ?, ?)`
        )
        .run(row.id, row.email, row.password_hash, createdAt)
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.includes('UNIQUE constraint failed')
      ) {
        throw new AuthError('user_exists')
      }
      throw new AuthError('storage_failed')
    }
    this.clearLoginFailures(email)
    return this.issueSession(toUser(row), input.remember === true)
  }

  async login(input: AuthCredentials): Promise<AuthSession> {
    this.ensureOpen()
    let email: string
    try {
      email = canonicalEmail(input.email)
      validatePassword(input.password)
    } catch {
      throw new AuthError('invalid_credentials')
    }
    const now = this.now().getTime()
    this.ensureLoginAllowed(email, now)
    let row: UserRow | undefined
    try {
      row = this.database
        .prepare(
          `SELECT id, email, password_hash, created_at
           FROM resume_agent_users WHERE email = ?`
        )
        .get(email) as unknown as UserRow | undefined
    } catch {
      throw new AuthError('storage_failed')
    }
    // An account created through a provider stores a sentinel instead of a
    // password record. Parsing it would throw a raw error (and a 500 that
    // reveals the account exists), so it is treated as "wrong credentials"
    // and hashed against the dummy record like any other unknown address.
    let record: PasswordRecord
    try {
      record = row
        ? parsePasswordRecord(row.password_hash)
        : this.dummyPasswordRecord
    } catch {
      record = this.dummyPasswordRecord
    }
    const parameters: PasswordScryptParameters = {
      cost: record.cost,
      blockSize: record.blockSize,
      parallelization: record.parallelization,
      maxmem: Math.max(
        this.passwordScrypt.maxmem,
        128 * record.cost * record.blockSize + 1024 * 1024
      ),
    }
    const actual = await derivePassword(
      input.password,
      Buffer.from(record.salt, 'base64'),
      parameters
    )
    const expected = Buffer.from(record.digest, 'base64')
    if (!row || !timingSafeEqual(actual, expected)) {
      this.recordLoginFailure(email, now)
      throw new AuthError('invalid_credentials')
    }
    this.clearLoginFailures(email)
    return this.issueSession(toUser(row), input.remember === true)
  }

  /** Providers exposed to clients; empty when none are configured. */
  listOAuthProviders(): Array<{ id: string; label: string }> {
    return this.oauthProviders.map(({ id, label }) => ({ id, label }))
  }

  /**
   * Begin a sign-in. Returns the URL to send the browser to; the `state` and
   * the PKCE verifier are kept server-side, so a callback can only complete a
   * flow this server actually started.
   */
  beginOAuth(
    providerId: string,
    options: { redirectBase?: string } = {}
  ): string {
    this.ensureOpen()
    const provider = this.oauthProviders.find(
      (entry) => entry.id === providerId
    )
    if (!provider) {
      throw new AuthError('oauth_unavailable')
    }
    const state = randomUrlSafe()
    const codeVerifier = provider.usesPkce ? randomUrlSafe() : undefined
    const now = this.now().getTime()
    try {
      // Drop anything already expired so the table cannot grow without bound.
      this.database
        .prepare('DELETE FROM resume_agent_oauth_states WHERE expires_at <= ?')
        .run(now)
      this.database
        .prepare(
          `INSERT INTO resume_agent_oauth_states (
             state_hash, provider_id, code_verifier, created_at, expires_at, used_at
           ) VALUES (?, ?, ?, ?, ?, NULL)`
        )
        .run(
          sessionTokenHash(state),
          provider.id,
          codeVerifier ?? null,
          now,
          now + OAUTH_STATE_TTL_MS
        )
    } catch {
      throw new AuthError('storage_failed')
    }
    return buildAuthorizeUrl(provider, {
      state,
      redirectUri: this.oauthRedirectUri(provider.id, options.redirectBase),
      ...(codeVerifier ? { codeChallenge: pkceChallenge(codeVerifier) } : {}),
    })
  }

  /**
   * Finish a sign-in. The account is linked by the provider's own subject id,
   * never by email alone: an address the provider has not verified could
   * otherwise be used to take over an existing account.
   */
  async completeOAuth(
    providerId: string,
    options: { code: string; state: string; redirectBase?: string },
    deps: OAuthHttpDeps = {}
  ): Promise<AuthSession> {
    this.ensureOpen()
    const provider = this.oauthProviders.find(
      (entry) => entry.id === providerId
    )
    if (!provider) {
      throw new AuthError('oauth_unavailable')
    }
    const now = this.now().getTime()

    let stateRow:
      | {
          provider_id: string
          code_verifier: string | null
          expires_at: number
          used_at: number | null
        }
      | undefined
    try {
      stateRow = this.database
        .prepare(
          `SELECT provider_id, code_verifier, expires_at, used_at
           FROM resume_agent_oauth_states WHERE state_hash = ?`
        )
        .get(sessionTokenHash(options.state)) as unknown as
        | {
            provider_id: string
            code_verifier: string | null
            expires_at: number
            used_at: number | null
          }
        | undefined
    } catch {
      throw new AuthError('storage_failed')
    }
    if (
      !stateRow ||
      stateRow.provider_id !== provider.id ||
      stateRow.used_at !== null ||
      Number(stateRow.expires_at) <= now
    ) {
      throw new AuthError('invalid_oauth_state')
    }

    let identity: OAuthIdentity
    try {
      const token = await exchangeCodeForToken(
        provider,
        {
          code: options.code,
          redirectUri: this.oauthRedirectUri(provider.id, options.redirectBase),
          ...(stateRow.code_verifier
            ? { codeVerifier: stateRow.code_verifier }
            : {}),
        },
        deps
      )
      identity = await fetchIdentity(provider, token, deps)
    } catch (error) {
      if (
        error instanceof OAuthError &&
        error.code === 'oauth_email_unavailable'
      ) {
        throw new AuthError('oauth_email_unavailable')
      }
      throw new AuthError('oauth_failed')
    }

    try {
      this.database
        .prepare(
          'UPDATE resume_agent_oauth_states SET used_at = ? WHERE state_hash = ?'
        )
        .run(now, sessionTokenHash(options.state))
    } catch {
      throw new AuthError('storage_failed')
    }

    const user = this.linkOAuthIdentity(provider.id, identity, now)
    return this.issueSession(user, false)
  }

  /**
   * Find or create the account behind an identity.
   *
   * A known (provider, subject) pair wins outright. Otherwise the first
   * verified address claims an existing account with that email, or creates
   * one; an unverified address may only ever create a *new* account, so it can
   * never be used to reach somebody else's.
   */
  private linkOAuthIdentity(
    providerId: string,
    identity: OAuthIdentity,
    now: number
  ): AuthUser {
    let email: string
    try {
      email = canonicalEmail(identity.email)
    } catch {
      throw new AuthError('oauth_email_unavailable')
    }
    try {
      const known = this.database
        .prepare(
          `SELECT users.id, users.email, users.created_at
           FROM resume_agent_oauth_identities AS identities
           JOIN resume_agent_users AS users ON users.id = identities.user_id
           WHERE identities.provider_id = ? AND identities.subject = ?`
        )
        .get(providerId, identity.subject) as unknown as
        | Pick<UserRow, 'id' | 'email' | 'created_at'>
        | undefined
      if (known) {
        return toUser(known)
      }

      const existing = this.database
        .prepare(
          'SELECT id, email, created_at FROM resume_agent_users WHERE email = ?'
        )
        .get(email) as unknown as
        | Pick<UserRow, 'id' | 'email' | 'created_at'>
        | undefined

      if (existing && !identity.emailVerified) {
        // Refuse rather than silently creating a second account for the same
        // address: the user would end up with two logins and no explanation.
        throw new AuthError('oauth_email_unverified')
      }

      const row =
        existing ??
        (() => {
          const id = randomUUID()
          this.database
            .prepare(
              'INSERT INTO resume_agent_users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)'
            )
            .run(id, email, OAUTH_ONLY_PASSWORD, now)
          return { id, email, created_at: now }
        })()

      this.database
        .prepare(
          `INSERT INTO resume_agent_oauth_identities (
             provider_id, subject, user_id, created_at
           ) VALUES (?, ?, ?, ?)`
        )
        .run(providerId, identity.subject, row.id, now)
      return toUser(row)
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  /**
   * The callback URL the provider will send the browser back to. `redirectBase`
   * comes from the request that started the flow, so the value always matches
   * the host the browser actually reached; the configured default is only a
   * fallback for callers that have no request context.
   */
  private oauthRedirectUri(providerId: string, redirectBase?: string): string {
    const base = (redirectBase ?? this.oauthRedirectBase).replace(/\/+$/, '')
    return `${base}/v1/auth/oauth/${providerId}/callback`
  }

  /**
   * Start a password reset.
   *
   * Always resolves, and never reveals whether the address has an account:
   * a caller cannot tell "sent" from "no such user". Rate limiting is applied
   * per address so the endpoint cannot be used to spray reset mail.
   */
  async requestPasswordReset(input: { email: string }): Promise<void> {
    this.ensureOpen()
    let email: string
    try {
      email = canonicalEmail(input.email)
    } catch {
      // A malformed address cannot belong to anyone; nothing to do.
      return
    }
    const now = this.now().getTime()
    if (!this.allowResetRequest(email, now)) {
      return
    }

    let row: Pick<UserRow, 'id' | 'email'> | undefined
    try {
      row = this.database
        .prepare('SELECT id, email FROM resume_agent_users WHERE email = ?')
        .get(email) as unknown as Pick<UserRow, 'id' | 'email'> | undefined
    } catch {
      throw new AuthError('storage_failed')
    }
    if (!row) {
      return
    }

    const token = randomBytes(32).toString('base64url')
    const expiresAt = now + this.passwordResetTtlMs
    try {
      // Issuing a new link retires any earlier unused one for this account.
      this.database
        .prepare(
          `UPDATE resume_agent_password_resets SET used_at = ?
           WHERE user_id = ? AND used_at IS NULL`
        )
        .run(now, row.id)
      this.database
        .prepare(
          `INSERT INTO resume_agent_password_resets (
             token_hash, user_id, created_at, expires_at, used_at
           ) VALUES (?, ?, ?, ?, NULL)`
        )
        .run(sessionTokenHash(token), row.id, now, expiresAt)
    } catch {
      throw new AuthError('storage_failed')
    }

    const resetUrl = `${this.resetUrlBase.replace(/\/+$/, '')}/#reset=${token}`
    try {
      await this.emailPort.sendPasswordReset({
        to: row.email,
        resetUrl,
        expiresAt: new Date(expiresAt).toISOString(),
      })
    } catch {
      // The token stays valid; a transport failure is the operator's problem
      // and must not be reported back as "this email does not exist".
    }
  }

  /**
   * Finish a reset. The token is single-use, and every existing session is
   * dropped: whoever held the old password must not keep a live session.
   */
  async resetPassword(input: {
    token: string
    password: string
  }): Promise<void> {
    this.ensureOpen()
    if (!/^[A-Za-z0-9_-]{43}$/u.test(input.token)) {
      throw new AuthError('invalid_reset_token')
    }
    try {
      validatePassword(input.password)
    } catch {
      throw new AuthError('invalid_registration')
    }
    const now = this.now().getTime()

    let row:
      | { user_id: string; expires_at: number; used_at: number | null }
      | undefined
    try {
      row = this.database
        .prepare(
          `SELECT user_id, expires_at, used_at
           FROM resume_agent_password_resets WHERE token_hash = ?`
        )
        .get(sessionTokenHash(input.token)) as unknown as
        | { user_id: string; expires_at: number; used_at: number | null }
        | undefined
    } catch {
      throw new AuthError('storage_failed')
    }
    if (!row || row.used_at !== null || Number(row.expires_at) <= now) {
      throw new AuthError('invalid_reset_token')
    }

    const record = await passwordRecord(input.password, this.passwordScrypt)
    try {
      this.database
        .prepare('UPDATE resume_agent_users SET password_hash = ? WHERE id = ?')
        .run(record, row.user_id)
      this.database
        .prepare(
          'UPDATE resume_agent_password_resets SET used_at = ? WHERE token_hash = ?'
        )
        .run(now, sessionTokenHash(input.token))
      this.database
        .prepare('DELETE FROM resume_agent_sessions WHERE user_id = ?')
        .run(row.user_id)
    } catch {
      throw new AuthError('storage_failed')
    }
    // A successful reset clears any lockout so the new password can be used.
    this.clearLoginFailuresForUser(row.user_id)
  }

  /** False once the address has asked too often inside the window. */
  private allowResetRequest(email: string, now: number): boolean {
    const key = loginFailureKey(email)
    try {
      const row = this.database
        .prepare(
          `SELECT requests, window_started_at
           FROM resume_agent_reset_requests WHERE email_hash = ?`
        )
        .get(key) as
        | { requests: number | bigint; window_started_at: number | bigint }
        | undefined
      if (
        !row ||
        now - Number(row.window_started_at) >= PASSWORD_RESET_WINDOW_MS
      ) {
        this.database
          .prepare(
            `INSERT INTO resume_agent_reset_requests (
               email_hash, requests, window_started_at
             ) VALUES (?, 1, ?)
             ON CONFLICT(email_hash) DO UPDATE SET requests = 1, window_started_at = ?`
          )
          .run(key, now, now)
        return true
      }
      if (Number(row.requests) >= PASSWORD_RESET_REQUEST_LIMIT) {
        return false
      }
      this.database
        .prepare(
          `UPDATE resume_agent_reset_requests SET requests = requests + 1
           WHERE email_hash = ?`
        )
        .run(key)
      return true
    } catch {
      throw new AuthError('storage_failed')
    }
  }

  private clearLoginFailuresForUser(userId: string): void {
    try {
      const user = this.database
        .prepare('SELECT email FROM resume_agent_users WHERE id = ?')
        .get(userId) as { email?: string } | undefined
      if (user?.email) {
        this.clearLoginFailures(canonicalEmailSafe(user.email))
      }
    } catch {
      // Best effort: a stale lockout expires on its own.
    }
  }

  async authenticate(token: string): Promise<AuthUser> {
    this.ensureOpen()
    if (!/^[A-Za-z0-9_-]{43}$/u.test(token)) {
      throw new AuthError('not_authenticated')
    }
    let row: Pick<UserRow, 'id' | 'email' | 'created_at'> | undefined
    try {
      row = this.database
        .prepare(
          `SELECT users.id, users.email, users.created_at
           FROM resume_agent_sessions AS sessions
           JOIN resume_agent_users AS users ON users.id = sessions.user_id
           WHERE sessions.token_hash = ? AND sessions.expires_at > ?`
        )
        .get(sessionTokenHash(token), this.now().getTime()) as unknown as
        | Pick<UserRow, 'id' | 'email' | 'created_at'>
        | undefined
    } catch {
      throw new AuthError('storage_failed')
    }
    if (!row) throw new AuthError('not_authenticated')
    return toUser(row)
  }

  async logout(token: string | undefined): Promise<void> {
    this.ensureOpen()
    if (!token || !/^[A-Za-z0-9_-]{43}$/u.test(token)) return
    try {
      this.database
        .prepare('DELETE FROM resume_agent_sessions WHERE token_hash = ?')
        .run(sessionTokenHash(token))
    } catch {
      throw new AuthError('storage_failed')
    }
  }

  async putProviderCredential(
    userId: string,
    input: { providerId: string; apiKey: string }
  ): Promise<ProviderCredentialSummary> {
    this.ensureOpen()
    validateProviderId(input.providerId)
    validateApiKey(input.apiKey)
    const key = this.credentialEncryptionKeys.get(
      this.activeCredentialEncryptionKeyId
    )
    if (!key) throw new AuthError('invalid_configuration')
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, nonce, {
      authTagLength: 16,
    })
    cipher.setAAD(
      credentialAdditionalData(
        userId,
        input.providerId,
        this.activeCredentialEncryptionKeyId
      )
    )
    const ciphertext = Buffer.concat([
      cipher.update(input.apiKey, 'utf8'),
      cipher.final(),
    ])
    const authTag = cipher.getAuthTag()
    const now = this.now().getTime()
    try {
      this.database
        .prepare(
          `INSERT INTO resume_agent_provider_credentials (
             user_id, provider_id, key_id, nonce, ciphertext, auth_tag,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, provider_id) DO UPDATE SET
             key_id = excluded.key_id,
             nonce = excluded.nonce,
             ciphertext = excluded.ciphertext,
             auth_tag = excluded.auth_tag,
             updated_at = excluded.updated_at`
        )
        .run(
          userId,
          input.providerId,
          this.activeCredentialEncryptionKeyId,
          nonce,
          ciphertext,
          authTag,
          now,
          now
        )
      const row = this.database
        .prepare(
          `SELECT provider_id, created_at, updated_at
           FROM resume_agent_provider_credentials
           WHERE user_id = ? AND provider_id = ?`
        )
        .get(userId, input.providerId) as unknown as
        | Pick<
            ProviderCredentialRow,
            'provider_id' | 'created_at' | 'updated_at'
          >
        | undefined
      if (!row) throw new AuthError('storage_failed')
      return toProviderCredentialSummary(row)
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async listProviderCredentials(
    userId: string
  ): Promise<ProviderCredentialSummary[]> {
    this.ensureOpen()
    try {
      const rows = this.database
        .prepare(
          `SELECT provider_id, created_at, updated_at
           FROM resume_agent_provider_credentials
           WHERE user_id = ? ORDER BY provider_id`
        )
        .all(userId) as unknown as Array<
        Pick<ProviderCredentialRow, 'provider_id' | 'created_at' | 'updated_at'>
      >
      return rows.map(toProviderCredentialSummary)
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async readProviderCredential(
    userId: string,
    providerId: string
  ): Promise<string> {
    this.ensureOpen()
    validateProviderId(providerId)
    let row: ProviderCredentialRow | undefined
    try {
      row = this.database
        .prepare(
          `SELECT user_id, provider_id, key_id, nonce, ciphertext, auth_tag,
                  created_at, updated_at
           FROM resume_agent_provider_credentials
           WHERE user_id = ? AND provider_id = ?`
        )
        .get(userId, providerId) as unknown as ProviderCredentialRow | undefined
    } catch {
      throw new AuthError('storage_failed')
    }
    if (!row) throw new AuthError('credential_not_found')
    const key = this.credentialEncryptionKeys.get(row.key_id)
    if (!key) throw new AuthError('credential_unavailable')
    try {
      const nonce = Buffer.from(row.nonce)
      const authTag = Buffer.from(row.auth_tag)
      if (nonce.byteLength !== 12 || authTag.byteLength !== 16) {
        throw new Error('Invalid encrypted credential envelope')
      }
      const decipher = createDecipheriv('aes-256-gcm', key, nonce, {
        authTagLength: 16,
      })
      decipher.setAAD(
        credentialAdditionalData(row.user_id, row.provider_id, row.key_id)
      )
      decipher.setAuthTag(authTag)
      return Buffer.concat([
        decipher.update(Buffer.from(row.ciphertext)),
        decipher.final(),
      ]).toString('utf8')
    } catch {
      throw new AuthError('credential_unavailable')
    }
  }

  async deleteProviderCredential(
    userId: string,
    providerId: string
  ): Promise<boolean> {
    this.ensureOpen()
    validateProviderId(providerId)
    try {
      const result = this.database
        .prepare(
          `DELETE FROM resume_agent_provider_credentials
           WHERE user_id = ? AND provider_id = ?`
        )
        .run(userId, providerId)
      return result.changes > 0
    } catch {
      throw new AuthError('storage_failed')
    }
  }

  /**
   * Read the caller's profile, or `null` when they have never saved one.
   *
   * `null` rather than a thrown `profile_not_found`: having no profile yet is
   * the normal state of every new account, and an exception would push every
   * caller into a try/catch around the common path.
   */
  async readProfile(userId: string): Promise<StoredProfile | null> {
    this.ensureOpen()
    let row: ProfileRow | undefined
    try {
      row = this.database
        .prepare(
          `SELECT user_id, key_id, nonce, ciphertext, auth_tag,
                  created_at, updated_at
           FROM resume_agent_profiles
           WHERE user_id = ?`
        )
        .get(userId) as unknown as ProfileRow | undefined
    } catch {
      throw new AuthError('storage_failed')
    }
    if (!row) return null
    // Decrypt under the key the row was written with, not the active one: a
    // rotation must not strand profiles that have not been saved since.
    const key = this.credentialEncryptionKeys.get(row.key_id)
    if (!key) throw new AuthError('profile_unavailable')
    try {
      const nonce = Buffer.from(row.nonce)
      const authTag = Buffer.from(row.auth_tag)
      if (nonce.byteLength !== 12 || authTag.byteLength !== 16) {
        throw new Error('Invalid encrypted profile envelope')
      }
      const decipher = createDecipheriv('aes-256-gcm', key, nonce, {
        authTagLength: 16,
      })
      decipher.setAAD(profileAdditionalData(row.user_id, row.key_id))
      decipher.setAuthTag(authTag)
      const payload = Buffer.concat([
        decipher.update(Buffer.from(row.ciphertext)),
        decipher.final(),
      ]).toString('utf8')
      return { ...toProfileSummary(row), payload }
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('profile_unavailable')
    }
  }

  /**
   * Replace the caller's profile. Writes under the active encryption key, so a
   * save is also the moment a rotated profile moves to the new key.
   */
  async putProfile(userId: string, payload: string): Promise<ProfileSummary> {
    this.ensureOpen()
    validateProfilePayload(payload)
    const key = this.credentialEncryptionKeys.get(
      this.activeCredentialEncryptionKeyId
    )
    if (!key) throw new AuthError('invalid_configuration')
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, nonce, {
      authTagLength: 16,
    })
    cipher.setAAD(
      profileAdditionalData(userId, this.activeCredentialEncryptionKeyId)
    )
    const ciphertext = Buffer.concat([
      cipher.update(payload, 'utf8'),
      cipher.final(),
    ])
    const authTag = cipher.getAuthTag()
    const now = this.now().getTime()
    try {
      // `created_at` is deliberately absent from the update set: "档案建立于"
      // must keep meaning the first save, not the most recent one.
      this.database
        .prepare(
          `INSERT INTO resume_agent_profiles (
             user_id, key_id, nonce, ciphertext, auth_tag, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             key_id = excluded.key_id,
             nonce = excluded.nonce,
             ciphertext = excluded.ciphertext,
             auth_tag = excluded.auth_tag,
             updated_at = excluded.updated_at`
        )
        .run(
          userId,
          this.activeCredentialEncryptionKeyId,
          nonce,
          ciphertext,
          authTag,
          now,
          now
        )
      const row = this.database
        .prepare(
          `SELECT created_at, updated_at FROM resume_agent_profiles
           WHERE user_id = ?`
        )
        .get(userId) as unknown as
        | Pick<ProfileRow, 'created_at' | 'updated_at'>
        | undefined
      if (!row) throw new AuthError('storage_failed')
      return toProfileSummary(row)
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  /** `true` when a profile was there to delete. */
  async deleteProfile(userId: string): Promise<boolean> {
    this.ensureOpen()
    try {
      const result = this.database
        .prepare('DELETE FROM resume_agent_profiles WHERE user_id = ?')
        .run(userId)
      return result.changes > 0
    } catch {
      throw new AuthError('storage_failed')
    }
  }

  async readStudentResumeDraft(
    userId: string
  ): Promise<StoredStudentResumeDraft | null> {
    this.ensureOpen()
    if (!userId.trim() || userId.length > 128) {
      throw new AuthError('invalid_student_resume')
    }
    let row: StudentResumeDraftRow | undefined
    try {
      row = this.database
        .prepare(
          `SELECT user_id, resume_id, revision, key_id, nonce, ciphertext,
                  auth_tag, created_at, updated_at
           FROM resume_agent_student_resumes
           WHERE user_id = ?`
        )
        .get(userId) as unknown as StudentResumeDraftRow | undefined
    } catch {
      throw new AuthError('storage_failed')
    }
    if (!row) return null
    return this.readStudentResumeDraftRow(row)
  }

  private readStudentResumeDraftRow(
    row: StudentResumeDraftRow
  ): StoredStudentResumeDraft {
    if (
      row.ciphertext.byteLength === 0 ||
      // JSON envelope escaping can expand an accepted control byte to six bytes.
      row.ciphertext.byteLength > MAX_STUDENT_RESUME_BYTES * 6 + 1024
    ) {
      throw new AuthError('student_resume_unavailable')
    }
    const key = this.credentialEncryptionKeys.get(row.key_id)
    if (!key) throw new AuthError('student_resume_unavailable')
    try {
      const nonce = Buffer.from(row.nonce)
      const authTag = Buffer.from(row.auth_tag)
      if (nonce.byteLength !== 12 || authTag.byteLength !== 16) {
        throw new Error('Invalid encrypted student resume envelope')
      }
      const decipher = createDecipheriv('aes-256-gcm', key, nonce, {
        authTagLength: 16,
      })
      decipher.setAAD(
        studentResumeAdditionalData(row.user_id, row.resume_id, row.key_id)
      )
      decipher.setAuthTag(authTag)
      const payload = Buffer.concat([
        decipher.update(Buffer.from(row.ciphertext)),
        decipher.final(),
      ]).toString('utf8')
      return decodeStudentResumeRecord(toStoredStudentResumeDraft(row, payload))
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('student_resume_unavailable')
    }
  }

  async putStudentResumeDraft(
    userId: string,
    payload: string,
    expectedRevision: number
  ): Promise<StudentResumeDraftWriteResult> {
    this.ensureOpen()
    validateStudentResumePayload(userId, payload, expectedRevision)
    let transactionOpen = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transactionOpen = true
      const existing = this.database
        .prepare(
          `SELECT user_id, resume_id, revision, key_id, nonce, ciphertext,
                  auth_tag, created_at, updated_at
           FROM resume_agent_student_resumes
           WHERE user_id = ?`
        )
        .get(userId) as unknown as StudentResumeDraftRow | undefined
      const currentRevision = Number(existing?.revision ?? 0)
      if (!Number.isSafeInteger(currentRevision) || currentRevision < 0) {
        throw new AuthError('student_resume_unavailable')
      }
      if (currentRevision !== expectedRevision) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'conflict', revision: currentRevision }
      }

      const metadata = existing
        ? this.readStudentResumeDraftRow(existing).metadata
        : { stage: 'draft' as const }

      const key = this.credentialEncryptionKeys.get(
        this.activeCredentialEncryptionKeyId
      )
      if (!key) throw new AuthError('invalid_configuration')
      const resumeId = existing?.resume_id ?? randomUUID()
      const revision = currentRevision + 1
      const now = this.now().getTime()
      if (!Number.isSafeInteger(now)) {
        throw new AuthError('storage_failed')
      }
      const createdAt = existing ? Number(existing.created_at) : now
      if (!Number.isSafeInteger(createdAt)) {
        throw new AuthError('student_resume_unavailable')
      }
      const nonce = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, nonce, {
        authTagLength: 16,
      })
      cipher.setAAD(
        studentResumeAdditionalData(
          userId,
          resumeId,
          this.activeCredentialEncryptionKeyId
        )
      )
      const ciphertext = Buffer.concat([
        cipher.update(
          encodeStudentResumeRecord({
            id: resumeId,
            revision,
            createdAt: new Date(createdAt).toISOString(),
            updatedAt: new Date(now).toISOString(),
            payload,
            metadata,
          }),
          'utf8'
        ),
        cipher.final(),
      ])
      const authTag = cipher.getAuthTag()
      if (existing) {
        const updated = this.database
          .prepare(
            `UPDATE resume_agent_student_resumes SET
               revision = ?, key_id = ?, nonce = ?, ciphertext = ?,
               auth_tag = ?, updated_at = ?
             WHERE user_id = ? AND revision = ?`
          )
          .run(
            revision,
            this.activeCredentialEncryptionKeyId,
            nonce,
            ciphertext,
            authTag,
            now,
            userId,
            expectedRevision
          )
        if (updated.changes !== 1) {
          throw new AuthError('storage_failed')
        }
      } else {
        this.database
          .prepare(
            `INSERT INTO resume_agent_student_resumes (
               user_id, resume_id, revision, key_id, nonce, ciphertext,
               auth_tag, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            userId,
            resumeId,
            revision,
            this.activeCredentialEncryptionKeyId,
            nonce,
            ciphertext,
            authTag,
            now,
            now
          )
      }
      this.database.exec('COMMIT')
      transactionOpen = false
      return {
        kind: 'saved',
        document: {
          ...toStoredStudentResumeDraft(
            {
              resume_id: resumeId,
              revision,
              created_at: createdAt,
              updated_at: now,
            },
            payload
          ),
          ...(metadata ? { metadata } : {}),
        },
      }
    } catch (error) {
      if (transactionOpen) {
        try {
          this.database.exec('ROLLBACK')
        } catch {
          // Preserve the stable storage/configuration error below.
        }
      }
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  /** A synchronous mutation joins confirmed facts and task continuation in one commit. */
  async transactStudentResume<T>(
    userId: string,
    mutate: (
      snapshot: StoredStudentResumeAtomicSnapshot
    ) => StoredStudentResumeAtomicMutation<T>
  ): Promise<T> {
    this.ensureOpen()
    if (!userId.trim() || userId.length > 128 || userId.includes('\0'))
      throw new AuthError('invalid_student_resume')
    let transaction = false
    let callbackFailed = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transaction = true
      if (
        !this.database
          .prepare('SELECT id FROM resume_agent_users WHERE id = ?')
          .get(userId)
      )
        throw new AuthError('not_authenticated')
      const draftRow = this.database
        .prepare(
          'SELECT user_id, resume_id, revision, key_id, nonce, ciphertext, auth_tag, created_at, updated_at FROM resume_agent_student_resumes WHERE user_id = ?'
        )
        .get(userId) as unknown as StudentResumeDraftRow | undefined
      const taskRow = this.database
        .prepare(
          'SELECT user_id, task_id, revision, key_id, nonce, ciphertext, auth_tag, created_at, updated_at FROM resume_agent_student_tasks WHERE user_id = ?'
        )
        .get(userId) as unknown as StudentResumeTaskRow | undefined
      const snapshot: StoredStudentResumeAtomicSnapshot = {
        document: draftRow ? this.readStudentResumeDraftRow(draftRow) : null,
        task: taskRow ? this.readStudentResumeTaskRow(taskRow) : null,
      }
      let mutation: StoredStudentResumeAtomicMutation<T>
      try {
        mutation = mutate(structuredClone(snapshot))
      } catch (error) {
        callbackFailed = true
        throw error
      }
      if (
        !mutation ||
        typeof mutation !== 'object' ||
        'then' in mutation ||
        !('result' in mutation)
      )
        throw new AuthError('invalid_student_resume')
      if (mutation.document)
        this.writeAtomicStudentResumeDraft(
          userId,
          mutation.document,
          snapshot.document
        )
      if (mutation.task)
        this.writeAtomicStudentResumeTask(userId, mutation.task, snapshot.task)
      this.database.exec('COMMIT')
      transaction = false
      return mutation.result
    } catch (error) {
      if (transaction) {
        try {
          this.database.exec('ROLLBACK')
        } catch {}
      }
      if (callbackFailed || error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  private writeAtomicStudentResumeDraft(
    userId: string,
    next: StoredStudentResumeDraft,
    previous: StoredStudentResumeDraft | null
  ): void {
    const expected = previous?.revision ?? 0
    validateStudentResumePayload(userId, next.payload, expected)
    validateStudentResumeMetadata(next.metadata)
    if (
      !next.id.trim() ||
      next.id.length > 128 ||
      next.id.includes('\0') ||
      next.revision !== expected + 1 ||
      (previous &&
        (next.id !== previous.id || next.createdAt !== previous.createdAt))
    )
      throw new AuthError('invalid_student_resume')
    const createdAt = Date.parse(next.createdAt)
    const updatedAt = Date.parse(next.updatedAt)
    if (
      !Number.isSafeInteger(createdAt) ||
      !Number.isSafeInteger(updatedAt) ||
      updatedAt < createdAt
    )
      throw new AuthError('invalid_student_resume')
    const keyId = this.activeCredentialEncryptionKeyId
    const key = this.credentialEncryptionKeys.get(keyId)
    if (!key) throw new AuthError('invalid_configuration')
    const encrypted = encryptPayload(
      encodeStudentResumeRecord(next),
      keyId,
      key,
      studentResumeAdditionalData(userId, next.id, keyId)
    )
    if (previous) {
      const updated = this.database
        .prepare(
          'UPDATE resume_agent_student_resumes SET revision = ?, key_id = ?, nonce = ?, ciphertext = ?, auth_tag = ?, updated_at = ? WHERE user_id = ? AND revision = ?'
        )
        .run(
          next.revision,
          encrypted.keyId,
          encrypted.nonce,
          encrypted.ciphertext,
          encrypted.authTag,
          updatedAt,
          userId,
          expected
        )
      if (updated.changes !== 1) throw new AuthError('storage_failed')
    } else {
      this.database
        .prepare(
          'INSERT INTO resume_agent_student_resumes (user_id, resume_id, revision, key_id, nonce, ciphertext, auth_tag, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(
          userId,
          next.id,
          next.revision,
          encrypted.keyId,
          encrypted.nonce,
          encrypted.ciphertext,
          encrypted.authTag,
          createdAt,
          updatedAt
        )
    }
  }

  private writeAtomicStudentResumeTask(
    userId: string,
    next: StoredStudentResumeTask,
    previous: StoredStudentResumeTask | null
  ): void {
    const expected = previous?.revision ?? 0
    validateStudentResumeTaskWrite(userId, next.payload, expected)
    if (
      !next.taskId.trim() ||
      next.taskId.length > 128 ||
      next.taskId.includes('\0') ||
      next.revision !== expected + 1 ||
      (previous &&
        (next.taskId !== previous.taskId ||
          next.createdAt !== previous.createdAt))
    )
      throw new AuthError('invalid_student_resume')
    const createdAt = Date.parse(next.createdAt)
    const updatedAt = Date.parse(next.updatedAt)
    if (
      !Number.isSafeInteger(createdAt) ||
      !Number.isSafeInteger(updatedAt) ||
      updatedAt < createdAt
    )
      throw new AuthError('invalid_student_resume')
    const keyId = this.activeCredentialEncryptionKeyId
    const key = this.credentialEncryptionKeys.get(keyId)
    if (!key) throw new AuthError('invalid_configuration')
    const encrypted = encryptPayload(
      next.payload,
      keyId,
      key,
      studentResumeTaskAdditionalData(userId, next.taskId, keyId, next.revision)
    )
    if (previous) {
      const updated = this.database
        .prepare(
          'UPDATE resume_agent_student_tasks SET revision = ?, key_id = ?, nonce = ?, ciphertext = ?, auth_tag = ?, updated_at = ? WHERE user_id = ? AND revision = ?'
        )
        .run(
          next.revision,
          encrypted.keyId,
          encrypted.nonce,
          encrypted.ciphertext,
          encrypted.authTag,
          updatedAt,
          userId,
          expected
        )
      if (updated.changes !== 1) throw new AuthError('storage_failed')
    } else {
      this.database
        .prepare(
          'INSERT INTO resume_agent_student_tasks (user_id, task_id, revision, key_id, nonce, ciphertext, auth_tag, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(
          userId,
          next.taskId,
          next.revision,
          encrypted.keyId,
          encrypted.nonce,
          encrypted.ciphertext,
          encrypted.authTag,
          createdAt,
          updatedAt
        )
    }
  }

  async deleteStudentResumeDraft(userId: string): Promise<boolean> {
    this.ensureOpen()
    if (!userId.trim() || userId.length > 128) {
      throw new AuthError('invalid_student_resume')
    }
    try {
      const result = this.database
        .prepare('DELETE FROM resume_agent_student_resumes WHERE user_id = ?')
        .run(userId)
      return result.changes > 0
    } catch {
      throw new AuthError('storage_failed')
    }
  }

  async readStudentResumeTask(
    userId: string
  ): Promise<StoredStudentResumeTask | null> {
    this.ensureOpen()
    if (!userId.trim() || userId.length > 128 || userId.includes('\0')) {
      throw new AuthError('invalid_student_resume')
    }
    try {
      const row = this.database
        .prepare(
          `SELECT user_id, task_id, revision, key_id, nonce, ciphertext,
                  auth_tag, created_at, updated_at
           FROM resume_agent_student_tasks WHERE user_id = ?`
        )
        .get(userId) as unknown as StudentResumeTaskRow | undefined
      return row ? this.readStudentResumeTaskRow(row) : null
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async putStudentResumeTask(
    userId: string,
    payload: string,
    expectedRevision: number
  ): Promise<StudentResumeTaskWriteResult> {
    if (!Number.isSafeInteger(expectedRevision)) {
      throw new AuthError('invalid_student_resume')
    }
    return this.writeStudentResumeTask(userId, payload, expectedRevision)
  }

  /** Keeps a monotonic encrypted tombstone so late results cannot recreate a cleared task. */
  async clearStudentResumeTask(userId: string): Promise<void> {
    await this.writeStudentResumeTask(userId, 'null', null)
  }

  private readStudentResumeTaskRow(
    row: StudentResumeTaskRow
  ): StoredStudentResumeTask {
    const metadata = toStoredStudentResumeTask(row, '')
    if (
      row.ciphertext.byteLength === 0 ||
      row.ciphertext.byteLength > MAX_STUDENT_RESUME_TASK_BYTES
    ) {
      throw new AuthError('student_resume_unavailable')
    }
    const key = this.credentialEncryptionKeys.get(row.key_id)
    if (!key) throw new AuthError('student_resume_unavailable')
    try {
      const payload = decryptPayload(
        row.ciphertext,
        row.nonce,
        row.auth_tag,
        key,
        studentResumeTaskAdditionalData(
          row.user_id,
          row.task_id,
          row.key_id,
          metadata.revision
        )
      )
      return { ...metadata, payload }
    } catch {
      throw new AuthError('student_resume_unavailable')
    }
  }

  private async writeStudentResumeTask(
    userId: string,
    payload: string,
    expectedRevision: number | null
  ): Promise<StudentResumeTaskWriteResult> {
    this.ensureOpen()
    validateStudentResumeTaskWrite(userId, payload, expectedRevision)
    let transactionOpen = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transactionOpen = true
      const existing = this.database
        .prepare(
          `SELECT user_id, task_id, revision, key_id, nonce, ciphertext,
                  auth_tag, created_at, updated_at
           FROM resume_agent_student_tasks WHERE user_id = ?`
        )
        .get(userId) as unknown as StudentResumeTaskRow | undefined
      const currentRevision = Number(existing?.revision ?? 0)
      if (
        !Number.isSafeInteger(currentRevision) ||
        currentRevision < 0 ||
        currentRevision >= Number.MAX_SAFE_INTEGER
      ) {
        throw new AuthError('student_resume_unavailable')
      }
      if (expectedRevision !== null && currentRevision !== expectedRevision) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'conflict', revision: currentRevision }
      }
      // A normal save cannot silently overwrite an inaccessible or tampered
      // row. An explicitly authorized clear may replace unreadable ciphertext.
      if (existing && expectedRevision !== null) {
        this.readStudentResumeTaskRow(existing)
      }
      const now = this.now().getTime()
      const taskId = existing?.task_id ?? randomUUID()
      const revision = currentRevision + 1
      const createdAt = existing ? Number(existing.created_at) : now
      const document = toStoredStudentResumeTask(
        { task_id: taskId, revision, created_at: createdAt, updated_at: now },
        payload
      )
      const keyId = this.activeCredentialEncryptionKeyId
      const key = this.credentialEncryptionKeys.get(keyId)
      if (!key) throw new AuthError('invalid_configuration')
      const encrypted = encryptPayload(
        payload,
        keyId,
        key,
        studentResumeTaskAdditionalData(userId, taskId, keyId, revision)
      )
      if (existing) {
        const updated = this.database
          .prepare(
            `UPDATE resume_agent_student_tasks SET
               revision = ?, key_id = ?, nonce = ?, ciphertext = ?,
               auth_tag = ?, updated_at = ?
             WHERE user_id = ? AND revision = ?`
          )
          .run(
            revision,
            encrypted.keyId,
            encrypted.nonce,
            encrypted.ciphertext,
            encrypted.authTag,
            now,
            userId,
            currentRevision
          )
        if (updated.changes !== 1) throw new AuthError('storage_failed')
      } else {
        this.database
          .prepare(
            `INSERT INTO resume_agent_student_tasks (
               user_id, task_id, revision, key_id, nonce, ciphertext,
               auth_tag, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            userId,
            taskId,
            revision,
            encrypted.keyId,
            encrypted.nonce,
            encrypted.ciphertext,
            encrypted.authTag,
            now,
            now
          )
      }
      this.database.exec('COMMIT')
      transactionOpen = false
      return { kind: 'saved', document }
    } catch (error) {
      if (transactionOpen) {
        try {
          this.database.exec('ROLLBACK')
        } catch {
          // Preserve the stable storage/configuration error below.
        }
      }
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async listJobs(
    userId: string,
    limit: number = MAX_JOB_PAGE_SIZE
  ): Promise<StoredJobRecord[]> {
    this.ensureOpen()
    if (
      !userId.trim() ||
      userId.length > 128 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > MAX_JOB_PAGE_SIZE
    ) {
      throw new AuthError('invalid_job')
    }
    try {
      const rows = this.database
        .prepare(
          `SELECT user_id, job_id, revision, key_id, nonce, ciphertext,
                  auth_tag, created_at, updated_at
           FROM resume_agent_jobs WHERE user_id = ?
           ORDER BY updated_at DESC, job_id LIMIT ?`
        )
        .all(userId, limit) as unknown as JobRow[]
      return rows.map((row) => this.readJobRow(row))
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async readJob(
    userId: string,
    jobId: string
  ): Promise<StoredJobRecord | null> {
    this.ensureOpen()
    if (!userId.trim() || userId.length > 128 || !jobId.trim()) {
      throw new AuthError('invalid_job')
    }
    try {
      const row = this.database
        .prepare(
          `SELECT user_id, job_id, revision, key_id, nonce, ciphertext,
                  auth_tag, created_at, updated_at
           FROM resume_agent_jobs WHERE user_id = ? AND job_id = ?`
        )
        .get(userId, jobId) as unknown as JobRow | undefined
      return row ? this.readJobRow(row) : null
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  /**
   * Create at revision 0 or replace only the exact current revision. Replaying
   * an identical create payload is safe for a client whose response was lost.
   */
  async putJob(
    userId: string,
    jobId: string,
    payload: string,
    expectedRevision: number
  ): Promise<JobWriteResult> {
    this.ensureOpen()
    validateJobPayload(userId, jobId, payload, expectedRevision)
    const keyId = this.activeCredentialEncryptionKeyId
    const key = this.credentialEncryptionKeys.get(keyId)
    if (!key) throw new AuthError('invalid_configuration')
    const encrypted = encryptPayload(
      payload,
      keyId,
      key,
      jobAdditionalData(userId, jobId, keyId)
    )
    const now = this.now().getTime()
    if (!Number.isSafeInteger(now)) throw new AuthError('storage_failed')
    let transactionOpen = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transactionOpen = true
      const existing = this.database
        .prepare(
          `SELECT user_id, job_id, revision, key_id, nonce, ciphertext,
                  auth_tag, created_at, updated_at
           FROM resume_agent_jobs WHERE user_id = ? AND job_id = ?`
        )
        .get(userId, jobId) as unknown as JobRow | undefined
      const currentRevision = Number(existing?.revision ?? 0)
      if (!Number.isSafeInteger(currentRevision) || currentRevision < 0) {
        throw new AuthError('job_unavailable')
      }

      if (expectedRevision === 0 && existing) {
        const current = this.readJobRow(existing)
        this.database.exec('COMMIT')
        transactionOpen = false
        return current.payload === payload
          ? { kind: 'saved', job: current }
          : { kind: 'conflict', revision: currentRevision }
      }
      if (currentRevision !== expectedRevision) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return existing
          ? { kind: 'conflict', revision: currentRevision }
          : { kind: 'not_found' }
      }

      const revision = currentRevision + 1
      if (!Number.isSafeInteger(revision)) throw new AuthError('invalid_job')
      if (existing) {
        const updated = this.database
          .prepare(
            `UPDATE resume_agent_jobs SET
               revision = ?, key_id = ?, nonce = ?, ciphertext = ?,
               auth_tag = ?, updated_at = ?
             WHERE user_id = ? AND job_id = ? AND revision = ?`
          )
          .run(
            revision,
            keyId,
            encrypted.nonce,
            encrypted.ciphertext,
            encrypted.authTag,
            now,
            userId,
            jobId,
            expectedRevision
          )
        if (updated.changes !== 1) throw new AuthError('storage_failed')
      } else {
        const countRow = this.database
          .prepare(
            'SELECT COUNT(*) AS total FROM resume_agent_jobs WHERE user_id = ?'
          )
          .get(userId) as { total?: number | bigint } | undefined
        const totalJobs = Number(countRow?.total)
        if (!Number.isSafeInteger(totalJobs) || totalJobs < 0) {
          throw new AuthError('job_unavailable')
        }
        if (totalJobs >= MAX_JOBS_PER_OWNER) {
          this.database.exec('COMMIT')
          transactionOpen = false
          return { kind: 'job_limit_reached' }
        }
        this.database
          .prepare(
            `INSERT INTO resume_agent_jobs (
               user_id, job_id, revision, key_id, nonce, ciphertext,
               auth_tag, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            userId,
            jobId,
            revision,
            keyId,
            encrypted.nonce,
            encrypted.ciphertext,
            encrypted.authTag,
            now,
            now
          )
      }
      const row = this.database
        .prepare(
          `SELECT user_id, job_id, revision, key_id, nonce, ciphertext,
                  auth_tag, created_at, updated_at
           FROM resume_agent_jobs WHERE user_id = ? AND job_id = ?`
        )
        .get(userId, jobId) as unknown as JobRow | undefined
      if (!row) throw new AuthError('storage_failed')
      const job = this.readJobRow(row)
      this.database.exec('COMMIT')
      transactionOpen = false
      return { kind: 'saved', job }
    } catch (error) {
      if (transactionOpen) {
        try {
          this.database.exec('ROLLBACK')
        } catch {
          // Preserve the stable storage error below.
        }
      }
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async deleteJob(
    userId: string,
    jobId: string,
    expectedRevision: number
  ): Promise<JobDeleteResult> {
    this.ensureOpen()
    if (
      !userId.trim() ||
      userId.length > 128 ||
      !jobId.trim() ||
      jobId.length > 128 ||
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 1
    ) {
      throw new AuthError('invalid_job')
    }
    let transactionOpen = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transactionOpen = true
      const row = this.database
        .prepare(
          `SELECT revision FROM resume_agent_jobs
           WHERE user_id = ? AND job_id = ?`
        )
        .get(userId, jobId) as { revision?: number | bigint } | undefined
      if (!row) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'not_found' }
      }
      const revision = Number(row.revision)
      if (!Number.isSafeInteger(revision) || revision < 1) {
        throw new AuthError('job_unavailable')
      }
      if (revision !== expectedRevision) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'conflict', revision, reason: 'revision' }
      }
      const pending = this.database
        .prepare(
          `SELECT 1 AS pending FROM resume_agent_job_run_operations
           WHERE user_id = ? AND job_id = ? AND state = 'pending'
           LIMIT 1`
        )
        .get(userId, jobId)
      if (pending) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'conflict', revision, reason: 'pending_run' }
      }
      const activeAssistantTurn = this.database
        .prepare(
          `SELECT turn_id FROM resume_agent_job_assistant_turns
           WHERE user_id = ? AND job_id = ?
             AND state IN ('running', 'awaiting_confirmation', 'confirming')
           LIMIT 1`
        )
        .get(userId, jobId) as { turn_id?: string } | undefined
      if (activeAssistantTurn) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return {
          kind: 'conflict',
          revision,
          reason: 'assistant_turn_active',
        }
      }
      const deleted = this.database
        .prepare(
          `DELETE FROM resume_agent_jobs
           WHERE user_id = ? AND job_id = ? AND revision = ?`
        )
        .run(userId, jobId, expectedRevision)
      if (deleted.changes !== 1) throw new AuthError('storage_failed')
      this.database.exec('COMMIT')
      transactionOpen = false
      return { kind: 'deleted' }
    } catch (error) {
      if (transactionOpen) {
        try {
          this.database.exec('ROLLBACK')
        } catch {
          // Preserve the stable storage error below.
        }
      }
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async getAssistantSession(
    ownerId: string,
    jobId: string
  ): Promise<StoredAssistantSession | null> {
    this.ensureOpen()
    if (
      !ownerId.trim() ||
      ownerId.length > 128 ||
      !jobId.trim() ||
      jobId.length > 128 ||
      jobId.includes('\0')
    ) {
      throw new AuthError('invalid_assistant_session')
    }
    try {
      const row = this.readAssistantSessionRowByOwnerAndJob(ownerId, jobId)
      return row ? this.readAssistantSessionRow(row) : null
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async getAssistantTurn(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string
  ): Promise<StoredAssistantTurn | null> {
    this.ensureOpen()
    validateAssistantSessionIdentity(ownerId, jobId, sessionId)
    if (!turnId.trim() || turnId.length > 128 || turnId.includes('\0')) {
      throw new AuthError('invalid_assistant_session')
    }
    try {
      const row = this.readAssistantTurnRowById(
        ownerId,
        jobId,
        sessionId,
        turnId
      )
      return row ? this.assistantTurnFromRow(row) : null
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async reserveAssistantTurn(
    ownerId: string,
    input: AssistantTurnReservationInput,
    policy: WorkRateLimitPolicy
  ): Promise<AssistantTurnReserveResult> {
    this.ensureOpen()
    validateAssistantTurnReservation(ownerId, input)
    validateWorkRateLimitPolicy(policy)
    const payloadLimit = assistantPayloadLimit(
      input.sessionPayload,
      input.turnCount
    )
    if (payloadLimit) return { kind: payloadLimit }
    const now = this.now().getTime()
    if (!Number.isSafeInteger(now)) throw new AuthError('storage_failed')
    let transactionOpen = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transactionOpen = true

      const existingTurn = this.database
        .prepare(
          `SELECT user_id, job_id, session_id, turn_id, idempotency_key,
                  request_fingerprint, attempt, state, fence_token_hash,
                  lease_expires_at, confirmation_key, created_at, updated_at
           FROM resume_agent_job_assistant_turns
           WHERE user_id = ? AND job_id = ? AND idempotency_key = ?`
        )
        .get(ownerId, input.jobId, input.idempotencyKey) as unknown as
        | AssistantTurnRow
        | undefined
      if (existingTurn) {
        if (existingTurn.request_fingerprint !== input.requestFingerprint) {
          this.database.exec('COMMIT')
          transactionOpen = false
          return { kind: 'idempotency_conflict' }
        }
        const sessionRow = this.readAssistantSessionRowByOwnerAndJob(
          ownerId,
          input.jobId
        )
        if (!sessionRow) {
          throw new AuthError('assistant_session_unavailable')
        }
        const result = {
          kind: 'existing' as const,
          session: this.readAssistantSessionRow(sessionRow),
          turn: this.assistantTurnFromRow(existingTurn),
        }
        this.database.exec('COMMIT')
        transactionOpen = false
        return result
      }

      const tombstone = this.database
        .prepare(
          `SELECT 1 AS present
           FROM resume_agent_job_assistant_idempotency_tombstones
           WHERE user_id = ? AND job_id = ? AND idempotency_key_hash = ?`
        )
        .get(
          ownerId,
          input.jobId,
          assistantIdempotencyKeyHash(input.idempotencyKey)
        )
      if (tombstone) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'idempotency_tombstoned' }
      }

      const job = this.database
        .prepare(
          `SELECT revision FROM resume_agent_jobs
           WHERE user_id = ? AND job_id = ?`
        )
        .get(ownerId, input.jobId) as { revision?: number | bigint } | undefined
      if (!job) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'job_not_found' }
      }
      const jobRevision = Number(job.revision)
      if (!Number.isSafeInteger(jobRevision) || jobRevision < 1) {
        throw new AuthError('job_unavailable')
      }
      if (jobRevision !== input.jobRevision) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'job_revision_conflict', revision: jobRevision }
      }

      const resume = this.database
        .prepare(
          `SELECT resume_id, revision FROM resume_agent_student_resumes
           WHERE user_id = ?`
        )
        .get(ownerId) as
        | { resume_id?: string; revision?: number | bigint }
        | undefined
      const currentResumeId = resume?.resume_id ?? null
      const currentResumeRevision = Number(resume?.revision ?? 0)
      if (
        !Number.isSafeInteger(currentResumeRevision) ||
        currentResumeRevision < 0
      ) {
        throw new AuthError('student_resume_unavailable')
      }
      if (
        currentResumeId !== input.studentResumeId ||
        currentResumeRevision !== input.studentResumeRevision
      ) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return {
          kind: 'student_resume_revision_conflict',
          resumeId: currentResumeId,
          revision: currentResumeRevision,
        }
      }

      const existingSessionRow = this.readAssistantSessionRowByOwnerAndJob(
        ownerId,
        input.jobId
      )
      const currentSessionId = existingSessionRow?.session_id ?? null
      if (currentSessionId !== input.expectedSessionId) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'session_id_conflict' }
      }
      if (!existingSessionRow && input.expectedSessionRevision !== 0) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'session_not_found' }
      }
      if (
        existingSessionRow &&
        existingSessionRow.session_id !== input.sessionId
      ) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'session_id_conflict' }
      }
      const currentSessionRevision = Number(existingSessionRow?.revision ?? 0)
      const currentTurnCount = Number(existingSessionRow?.turn_count ?? 0)
      if (
        !Number.isSafeInteger(currentSessionRevision) ||
        currentSessionRevision < 0 ||
        !Number.isSafeInteger(currentTurnCount) ||
        currentTurnCount < 0
      ) {
        throw new AuthError('assistant_session_unavailable')
      }
      if (currentSessionRevision !== input.expectedSessionRevision) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return {
          kind: 'session_revision_conflict',
          revision: currentSessionRevision,
        }
      }
      if (existingSessionRow?.status === 'stopped') {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'session_stopped' }
      }
      const expectedTurnCount = existingSessionRow ? currentTurnCount + 1 : 1
      if (
        input.turnCount !== expectedTurnCount ||
        input.turnCount > MAX_ASSISTANT_SESSION_TURNS
      ) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_limit_reached' }
      }

      const activeTurn = this.database
        .prepare(
          `SELECT turn_id, state FROM resume_agent_job_assistant_turns
           WHERE user_id = ? AND job_id = ?
             AND state IN ('running', 'awaiting_confirmation', 'confirming')
           LIMIT 1`
        )
        .get(ownerId, input.jobId) as
        | { turn_id: string; state: AssistantTurnOperationState }
        | undefined
      if (activeTurn) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return {
          kind: 'turn_active',
          turnId: activeTurn.turn_id,
          state: activeTurn.state,
        }
      }

      const turnIdExists = this.database
        .prepare(
          `SELECT 1 AS found FROM resume_agent_job_assistant_turns
           WHERE user_id = ? AND job_id = ? AND session_id = ? AND turn_id = ?`
        )
        .get(ownerId, input.jobId, input.sessionId, input.turnId)
      if (turnIdExists) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_id_conflict' }
      }

      const decision = consumeQuotaInTransaction(
        this.database,
        ownerId,
        policy,
        now
      )
      if (!decision.allowed) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'rate_limited', decision }
      }

      const createdAt = existingSessionRow
        ? Number(existingSessionRow.created_at)
        : now
      if (!Number.isSafeInteger(createdAt)) {
        throw new AuthError('assistant_session_unavailable')
      }
      const session = this.writeAssistantSessionInTransaction(
        ownerId,
        input.jobId,
        input.sessionId,
        input.expectedSessionRevision,
        'active',
        input.turnCount,
        input.sessionPayload,
        createdAt,
        now
      )
      const fenceToken = randomBytes(32).toString('base64url')
      const leaseExpiresAt = assistantLeaseExpiresAt(now)
      this.database
        .prepare(
          `INSERT INTO resume_agent_job_assistant_turns (
             user_id, job_id, session_id, turn_id, idempotency_key,
             request_fingerprint, attempt, state, fence_token_hash,
             lease_expires_at, confirmation_key, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, 1, 'running', ?, ?, NULL, ?, ?)`
        )
        .run(
          ownerId,
          input.jobId,
          input.sessionId,
          input.turnId,
          input.idempotencyKey,
          input.requestFingerprint,
          assistantFenceHash(fenceToken),
          leaseExpiresAt,
          now,
          now
        )
      const turn: StoredAssistantTurn = {
        turnId: input.turnId,
        idempotencyKey: input.idempotencyKey,
        requestFingerprint: input.requestFingerprint,
        attempt: 1,
        state: 'running',
        createdAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
        leaseExpiresAt: new Date(leaseExpiresAt).toISOString(),
      }
      this.database.exec('COMMIT')
      transactionOpen = false
      return { kind: 'reserved', session, turn, fenceToken }
    } catch (error) {
      if (transactionOpen) {
        try {
          this.database.exec('ROLLBACK')
        } catch {
          // Preserve the stable storage error below.
        }
      }
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async writeAssistantProgress(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    attempt: number,
    fenceToken: string,
    payload: string,
    turnCount: number,
    operationState: Exclude<AssistantTurnState, 'cancelled'>
  ): Promise<AssistantProgressWriteResult> {
    this.ensureOpen()
    validateAssistantSessionIdentity(ownerId, jobId, sessionId)
    const payloadLimit = assistantPayloadLimit(payload, turnCount)
    if (payloadLimit) return { kind: payloadLimit }
    if (
      !Number.isSafeInteger(expectedSessionRevision) ||
      expectedSessionRevision < 1 ||
      !Number.isSafeInteger(attempt) ||
      attempt < 1 ||
      fenceToken.length < 20 ||
      fenceToken.length > 256
    ) {
      throw new AuthError('invalid_assistant_session')
    }
    const now = this.now().getTime()
    if (!Number.isSafeInteger(now)) throw new AuthError('storage_failed')
    let transactionOpen = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transactionOpen = true
      const sessionRow = this.readAssistantSessionRowByOwnerAndJob(
        ownerId,
        jobId
      )
      if (!sessionRow || sessionRow.session_id !== sessionId) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'session_not_found' }
      }
      const currentRevision = Number(sessionRow.revision)
      const currentTurnCount = Number(sessionRow.turn_count)
      if (currentRevision !== expectedSessionRevision) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'session_revision_conflict', revision: currentRevision }
      }
      if (turnCount !== currentTurnCount) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_count_conflict' }
      }
      const turnRow = this.readAssistantTurnRowById(
        ownerId,
        jobId,
        sessionId,
        turnId
      )
      if (!turnRow) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_not_found' }
      }
      if (
        (turnRow.state !== 'running' && turnRow.state !== 'confirming') ||
        Number(turnRow.attempt) !== attempt ||
        turnRow.fence_token_hash !== assistantFenceHash(fenceToken)
      ) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'fence_conflict' }
      }
      if (
        turnRow.state === 'confirming' &&
        (operationState === 'running' ||
          operationState === 'awaiting_confirmation')
      ) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_state_conflict' }
      }
      if (operationState === 'running' && sessionRow.status === 'stopped') {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_state_conflict' }
      }
      const createdAt = Number(sessionRow.created_at)
      const updatedSession = this.writeAssistantSessionInTransaction(
        ownerId,
        jobId,
        sessionId,
        expectedSessionRevision,
        sessionRow.status,
        currentTurnCount,
        payload,
        createdAt,
        now
      )
      const remainsLeased = operationState === 'running'
      const leaseExpiresAt = remainsLeased ? assistantLeaseExpiresAt(now) : null
      const updated = this.database
        .prepare(
          `UPDATE resume_agent_job_assistant_turns SET
             state = ?, fence_token_hash = ?, lease_expires_at = ?,
             confirmation_key = NULL, updated_at = ?
           WHERE user_id = ? AND job_id = ? AND session_id = ? AND turn_id = ?
             AND attempt = ? AND state IN ('running', 'confirming')
             AND fence_token_hash = ?`
        )
        .run(
          operationState,
          remainsLeased ? assistantFenceHash(fenceToken) : null,
          leaseExpiresAt,
          now,
          ownerId,
          jobId,
          sessionId,
          turnId,
          attempt,
          assistantFenceHash(fenceToken)
        )
      if (updated.changes !== 1) {
        throw new AuthError('assistant_session_unavailable')
      }
      const updatedTurn = this.readAssistantTurnRowById(
        ownerId,
        jobId,
        sessionId,
        turnId
      )
      if (!updatedTurn) throw new AuthError('assistant_session_unavailable')
      const turn = this.assistantTurnFromRow(updatedTurn)
      this.database.exec('COMMIT')
      transactionOpen = false
      return { kind: 'saved', session: updatedSession, turn }
    } catch (error) {
      if (transactionOpen) {
        try {
          this.database.exec('ROLLBACK')
        } catch {
          // Preserve the stable storage error below.
        }
      }
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async claimAssistantConfirmation(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    payload: string,
    turnCount: number
  ): Promise<AssistantConfirmationClaimResult> {
    this.ensureOpen()
    validateAssistantSessionIdentity(ownerId, jobId, sessionId)
    const payloadLimit = assistantPayloadLimit(payload, turnCount)
    if (payloadLimit) return { kind: payloadLimit }
    if (
      !Number.isSafeInteger(expectedSessionRevision) ||
      expectedSessionRevision < 1 ||
      !turnId.trim() ||
      turnId.length > 128
    ) {
      throw new AuthError('invalid_assistant_session')
    }
    const now = this.now().getTime()
    if (!Number.isSafeInteger(now)) throw new AuthError('storage_failed')
    let transactionOpen = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transactionOpen = true
      const sessionRow = this.readAssistantSessionRowByOwnerAndJob(
        ownerId,
        jobId
      )
      if (!sessionRow || sessionRow.session_id !== sessionId) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'session_not_found' }
      }
      const currentRevision = Number(sessionRow.revision)
      if (currentRevision !== expectedSessionRevision) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'session_revision_conflict', revision: currentRevision }
      }
      if (turnCount !== Number(sessionRow.turn_count)) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_count_conflict' }
      }
      const turnRow = this.readAssistantTurnRowById(
        ownerId,
        jobId,
        sessionId,
        turnId
      )
      if (!turnRow) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_not_found' }
      }
      const confirmingLeaseExpired =
        turnRow.state === 'confirming' &&
        turnRow.lease_expires_at !== null &&
        Number(turnRow.lease_expires_at) <= now
      if (turnRow.state === 'confirming' && !confirmingLeaseExpired) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_active' }
      }
      if (
        (turnRow.state !== 'awaiting_confirmation' &&
          !confirmingLeaseExpired) ||
        sessionRow.status !== 'active'
      ) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_not_claimable' }
      }
      const confirmationKey =
        turnRow.confirmation_key ?? assistantConfirmationKey(sessionId, turnId)
      const session = this.writeAssistantSessionInTransaction(
        ownerId,
        jobId,
        sessionId,
        expectedSessionRevision,
        'active',
        turnCount,
        payload,
        Number(sessionRow.created_at),
        now
      )
      const fenceToken = randomBytes(32).toString('base64url')
      const leaseExpiresAt = assistantLeaseExpiresAt(now)
      const updated = this.database
        .prepare(
          `UPDATE resume_agent_job_assistant_turns SET
             state = 'confirming', fence_token_hash = ?,
             lease_expires_at = ?, confirmation_key = ?, updated_at = ?
           WHERE user_id = ? AND job_id = ? AND session_id = ? AND turn_id = ?
             AND attempt = ? AND state = ?`
        )
        .run(
          assistantFenceHash(fenceToken),
          leaseExpiresAt,
          confirmationKey,
          now,
          ownerId,
          jobId,
          sessionId,
          turnId,
          Number(turnRow.attempt),
          turnRow.state
        )
      if (updated.changes !== 1) {
        throw new AuthError('assistant_session_unavailable')
      }
      const updatedTurn = this.readAssistantTurnRowById(
        ownerId,
        jobId,
        sessionId,
        turnId
      )
      if (!updatedTurn) throw new AuthError('assistant_session_unavailable')
      const turn = this.assistantTurnFromRow(updatedTurn)
      this.database.exec('COMMIT')
      transactionOpen = false
      return {
        kind: 'claimed',
        session,
        turn,
        fenceToken,
        confirmationKey,
      }
    } catch (error) {
      if (transactionOpen) {
        try {
          this.database.exec('ROLLBACK')
        } catch {
          // Preserve the stable storage error below.
        }
      }
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async claimAssistantTurnRetry(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    sessionPayload: string,
    turnCount: number,
    policy: WorkRateLimitPolicy
  ): Promise<AssistantTurnRetryResult> {
    this.ensureOpen()
    validateAssistantSessionIdentity(ownerId, jobId, sessionId)
    validateWorkRateLimitPolicy(policy)
    const payloadLimit = assistantPayloadLimit(sessionPayload, turnCount)
    if (payloadLimit) return { kind: payloadLimit }
    if (
      !Number.isSafeInteger(expectedSessionRevision) ||
      expectedSessionRevision < 1 ||
      !turnId.trim() ||
      turnId.length > 128
    ) {
      throw new AuthError('invalid_assistant_session')
    }
    const now = this.now().getTime()
    if (!Number.isSafeInteger(now)) throw new AuthError('storage_failed')
    let transactionOpen = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transactionOpen = true
      const sessionRow = this.readAssistantSessionRowByOwnerAndJob(
        ownerId,
        jobId
      )
      if (!sessionRow || sessionRow.session_id !== sessionId) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'session_not_found' }
      }
      const currentRevision = Number(sessionRow.revision)
      if (currentRevision !== expectedSessionRevision) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'session_revision_conflict', revision: currentRevision }
      }
      if (turnCount !== Number(sessionRow.turn_count)) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_count_conflict' }
      }
      const turnRow = this.readAssistantTurnRowById(
        ownerId,
        jobId,
        sessionId,
        turnId
      )
      if (!turnRow) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_not_found' }
      }
      const retryable =
        turnRow.state === 'failed' ||
        turnRow.state === 'interrupted' ||
        turnRow.state === 'outcome_unknown'
      const expiredRunning =
        turnRow.state === 'running' &&
        turnRow.lease_expires_at !== null &&
        Number(turnRow.lease_expires_at) <= now
      if (turnRow.state === 'running' && !expiredRunning) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_active' }
      }
      if (!retryable && !expiredRunning) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_not_retryable' }
      }
      if (sessionRow.status === 'stopped') {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_not_retryable' }
      }
      const decision = consumeQuotaInTransaction(
        this.database,
        ownerId,
        policy,
        now
      )
      if (!decision.allowed) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'rate_limited', decision }
      }
      const newFenceToken = randomBytes(32).toString('base64url')
      const leaseExpiresAt = assistantLeaseExpiresAt(now)
      const createdAt = Number(sessionRow.created_at)
      const newAttempt = Number(turnRow.attempt) + 1
      if (!Number.isSafeInteger(newAttempt)) {
        throw new AuthError('assistant_session_unavailable')
      }
      const session = this.writeAssistantSessionInTransaction(
        ownerId,
        jobId,
        sessionId,
        expectedSessionRevision,
        'active',
        turnCount,
        sessionPayload,
        createdAt,
        now
      )
      const updated = this.database
        .prepare(
          `UPDATE resume_agent_job_assistant_turns SET
             state = 'running', attempt = ?, fence_token_hash = ?,
             lease_expires_at = ?, updated_at = ?
           WHERE user_id = ? AND job_id = ? AND session_id = ? AND turn_id = ?
             AND attempt = ? AND state = ?`
        )
        .run(
          newAttempt,
          assistantFenceHash(newFenceToken),
          leaseExpiresAt,
          now,
          ownerId,
          jobId,
          sessionId,
          turnId,
          Number(turnRow.attempt),
          turnRow.state
        )
      if (updated.changes !== 1) {
        throw new AuthError('assistant_session_unavailable')
      }
      const updatedTurn = this.readAssistantTurnRowById(
        ownerId,
        jobId,
        sessionId,
        turnId
      )
      if (!updatedTurn) throw new AuthError('assistant_session_unavailable')
      const turn = this.assistantTurnFromRow(updatedTurn)
      this.database.exec('COMMIT')
      transactionOpen = false
      return { kind: 'claimed', session, turn, fenceToken: newFenceToken }
    } catch (error) {
      if (transactionOpen) {
        try {
          this.database.exec('ROLLBACK')
        } catch {
          // Preserve the stable storage error below.
        }
      }
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async cancelAssistantTurn(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    expectedSessionRevision: number,
    payload: string,
    turnCount: number
  ): Promise<AssistantProgressWriteResult> {
    this.ensureOpen()
    validateAssistantSessionIdentity(ownerId, jobId, sessionId)
    const payloadLimit = assistantPayloadLimit(payload, turnCount)
    if (payloadLimit) return { kind: payloadLimit }
    if (
      !Number.isSafeInteger(expectedSessionRevision) ||
      expectedSessionRevision < 1 ||
      !turnId.trim() ||
      turnId.length > 128
    ) {
      throw new AuthError('invalid_assistant_session')
    }
    const now = this.now().getTime()
    if (!Number.isSafeInteger(now)) throw new AuthError('storage_failed')
    let transactionOpen = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transactionOpen = true
      const sessionRow = this.readAssistantSessionRowByOwnerAndJob(
        ownerId,
        jobId
      )
      if (!sessionRow || sessionRow.session_id !== sessionId) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'session_not_found' }
      }
      const currentRevision = Number(sessionRow.revision)
      if (currentRevision !== expectedSessionRevision) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'session_revision_conflict', revision: currentRevision }
      }
      if (turnCount !== Number(sessionRow.turn_count)) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_count_conflict' }
      }
      const turnRow = this.readAssistantTurnRowById(
        ownerId,
        jobId,
        sessionId,
        turnId
      )
      if (!turnRow) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_not_found' }
      }
      if (turnRow.state === 'confirming') {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'confirmation_in_progress' }
      }
      if (
        turnRow.state !== 'running' &&
        turnRow.state !== 'awaiting_confirmation'
      ) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_state_conflict' }
      }
      const session = this.writeAssistantSessionInTransaction(
        ownerId,
        jobId,
        sessionId,
        expectedSessionRevision,
        sessionRow.status,
        turnCount,
        payload,
        Number(sessionRow.created_at),
        now
      )
      const updated = this.database
        .prepare(
          `UPDATE resume_agent_job_assistant_turns SET
             state = 'cancelled', fence_token_hash = NULL,
             lease_expires_at = NULL, confirmation_key = NULL, updated_at = ?
           WHERE user_id = ? AND job_id = ? AND session_id = ? AND turn_id = ?
             AND state IN ('running', 'awaiting_confirmation', 'confirming')`
        )
        .run(now, ownerId, jobId, sessionId, turnId)
      if (updated.changes !== 1) {
        throw new AuthError('assistant_session_unavailable')
      }
      const updatedTurn = this.readAssistantTurnRowById(
        ownerId,
        jobId,
        sessionId,
        turnId
      )
      if (!updatedTurn) throw new AuthError('assistant_session_unavailable')
      const turn = this.assistantTurnFromRow(updatedTurn)
      this.database.exec('COMMIT')
      transactionOpen = false
      return { kind: 'saved', session, turn }
    } catch (error) {
      if (transactionOpen) {
        try {
          this.database.exec('ROLLBACK')
        } catch {
          // Preserve the stable storage error below.
        }
      }
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async interruptAssistantTurn(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string,
    attempt: number,
    fenceToken: string,
    payload: string,
    turnCount: number
  ): Promise<AssistantProgressWriteResult> {
    this.ensureOpen()
    validateAssistantSessionIdentity(ownerId, jobId, sessionId)
    const payloadLimit = assistantPayloadLimit(payload, turnCount)
    if (payloadLimit) return { kind: payloadLimit }
    if (
      !turnId.trim() ||
      turnId.length > 128 ||
      !Number.isSafeInteger(attempt) ||
      attempt < 1 ||
      fenceToken.length < 20 ||
      fenceToken.length > 256
    ) {
      throw new AuthError('invalid_assistant_session')
    }
    const now = this.now().getTime()
    if (!Number.isSafeInteger(now)) throw new AuthError('storage_failed')
    let transactionOpen = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transactionOpen = true
      const sessionRow = this.readAssistantSessionRowByOwnerAndJob(
        ownerId,
        jobId
      )
      if (!sessionRow || sessionRow.session_id !== sessionId) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'session_not_found' }
      }
      const currentRevision = Number(sessionRow.revision)
      if (turnCount !== Number(sessionRow.turn_count)) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_count_conflict' }
      }
      const turnRow = this.readAssistantTurnRowById(
        ownerId,
        jobId,
        sessionId,
        turnId
      )
      if (!turnRow) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_not_found' }
      }
      if (
        turnRow.state !== 'running' ||
        Number(turnRow.attempt) !== attempt ||
        turnRow.fence_token_hash !== assistantFenceHash(fenceToken)
      ) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'fence_conflict' }
      }
      const session = this.writeAssistantSessionInTransaction(
        ownerId,
        jobId,
        sessionId,
        currentRevision,
        sessionRow.status,
        turnCount,
        payload,
        Number(sessionRow.created_at),
        now
      )
      const updated = this.database
        .prepare(
          `UPDATE resume_agent_job_assistant_turns SET
             state = 'interrupted', fence_token_hash = NULL,
             lease_expires_at = NULL, confirmation_key = NULL, updated_at = ?
           WHERE user_id = ? AND job_id = ? AND session_id = ? AND turn_id = ?
             AND attempt = ? AND state = 'running' AND fence_token_hash = ?`
        )
        .run(
          now,
          ownerId,
          jobId,
          sessionId,
          turnId,
          attempt,
          assistantFenceHash(fenceToken)
        )
      if (updated.changes !== 1) {
        throw new AuthError('assistant_session_unavailable')
      }
      const updatedTurn = this.readAssistantTurnRowById(
        ownerId,
        jobId,
        sessionId,
        turnId
      )
      if (!updatedTurn) throw new AuthError('assistant_session_unavailable')
      const turn = this.assistantTurnFromRow(updatedTurn)
      this.database.exec('COMMIT')
      transactionOpen = false
      return { kind: 'saved', session, turn }
    } catch (error) {
      if (transactionOpen) {
        try {
          this.database.exec('ROLLBACK')
        } catch {
          // Preserve the stable storage error below.
        }
      }
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async deleteAssistantSession(
    ownerId: string,
    jobId: string,
    sessionId: string,
    expectedSessionRevision: number,
    confirmed: boolean
  ): Promise<AssistantSessionDeleteResult> {
    this.ensureOpen()
    validateAssistantSessionIdentity(ownerId, jobId, sessionId)
    if (
      !Number.isSafeInteger(expectedSessionRevision) ||
      expectedSessionRevision < 1
    ) {
      throw new AuthError('invalid_assistant_session')
    }
    if (!confirmed) return { kind: 'confirmation_required' }
    let transactionOpen = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transactionOpen = true
      const row = this.readAssistantSessionRowByOwnerAndJob(ownerId, jobId)
      if (!row || row.session_id !== sessionId) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'not_found' }
      }
      const revision = Number(row.revision)
      if (revision !== expectedSessionRevision) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'session_revision_conflict', revision }
      }
      const active = this.database
        .prepare(
          `SELECT turn_id FROM resume_agent_job_assistant_turns
           WHERE user_id = ? AND job_id = ? AND session_id = ?
             AND state IN ('running', 'awaiting_confirmation', 'confirming')
           LIMIT 1`
        )
        .get(ownerId, jobId, sessionId) as { turn_id?: string } | undefined
      if (active) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'turn_active', turnId: active.turn_id ?? '' }
      }
      const deletedTurns = this.database
        .prepare(
          `SELECT idempotency_key FROM resume_agent_job_assistant_turns
           WHERE user_id = ? AND job_id = ? AND session_id = ?`
        )
        .all(ownerId, jobId, sessionId) as unknown as Array<{
        idempotency_key: string
      }>
      const addTombstone = this.database.prepare(
        `INSERT INTO resume_agent_job_assistant_idempotency_tombstones (
           user_id, job_id, idempotency_key_hash, created_at
         ) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, job_id, idempotency_key_hash) DO NOTHING`
      )
      const now = this.now().getTime()
      if (!Number.isSafeInteger(now)) throw new AuthError('storage_failed')
      for (const turn of deletedTurns) {
        addTombstone.run(
          ownerId,
          jobId,
          assistantIdempotencyKeyHash(turn.idempotency_key),
          now
        )
      }
      const deleted = this.database
        .prepare(
          `DELETE FROM resume_agent_job_assistant_sessions
           WHERE user_id = ? AND job_id = ? AND session_id = ? AND revision = ?`
        )
        .run(ownerId, jobId, sessionId, expectedSessionRevision)
      if (deleted.changes !== 1) {
        throw new AuthError('assistant_session_unavailable')
      }
      this.database.exec('COMMIT')
      transactionOpen = false
      return { kind: 'deleted' }
    } catch (error) {
      if (transactionOpen) {
        try {
          this.database.exec('ROLLBACK')
        } catch {
          // Preserve the stable storage error below.
        }
      }
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  /**
   * Atomically reserves a job/run association, the idempotency receipt, run
   * ownership, and (for new work only) quota. The encrypted request snapshot
   * lets a retry with the same key resume after the process loses its response.
   */
  async reserveJobRun(
    userId: string,
    input: JobRunReservationInput,
    workRateLimit: WorkRateLimitPolicy
  ): Promise<JobRunReserveResult> {
    this.ensureOpen()
    validateJobRunReservation(userId, input)
    validateWorkRateLimitPolicy(workRateLimit)
    const now = this.now().getTime()
    if (!Number.isSafeInteger(now)) throw new AuthError('storage_failed')
    let transactionOpen = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transactionOpen = true

      const existingOperation = this.database
        .prepare(
          `SELECT user_id, job_id, run_id, idempotency_key,
                  request_fingerprint, job_revision, student_resume_revision,
                  student_resume_id, state, key_id, nonce, ciphertext,
                  auth_tag, created_at, updated_at
           FROM resume_agent_job_run_operations
           WHERE user_id = ? AND job_id = ? AND idempotency_key = ?`
        )
        .get(userId, input.jobId, input.idempotencyKey) as unknown as
        | JobRunOperationRow
        | undefined
      if (existingOperation) {
        if (
          existingOperation.request_fingerprint !== input.requestFingerprint ||
          Number(existingOperation.job_revision) !== input.jobRevision ||
          existingOperation.student_resume_id !== input.studentResumeId ||
          Number(existingOperation.student_resume_revision) !==
            input.studentResumeRevision
        ) {
          this.database.exec('COMMIT')
          transactionOpen = false
          return { kind: 'idempotency_conflict' }
        }
        const operation = this.jobRunOperationFromRow(existingOperation, true)
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'existing', operation }
      }

      const job = this.database
        .prepare(
          `SELECT revision FROM resume_agent_jobs
           WHERE user_id = ? AND job_id = ?`
        )
        .get(userId, input.jobId) as { revision?: number | bigint } | undefined
      if (!job) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'job_not_found' }
      }
      const jobRevision = Number(job.revision)
      if (!Number.isSafeInteger(jobRevision) || jobRevision < 1) {
        throw new AuthError('job_unavailable')
      }
      if (jobRevision !== input.jobRevision) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'job_revision_conflict', revision: jobRevision }
      }

      const studentResume = this.database
        .prepare(
          `SELECT resume_id, revision FROM resume_agent_student_resumes
           WHERE user_id = ?`
        )
        .get(userId) as
        | { resume_id?: string; revision?: number | bigint }
        | undefined
      const currentResumeId = studentResume?.resume_id ?? null
      const currentResumeRevision = Number(studentResume?.revision ?? 0)
      if (
        !Number.isSafeInteger(currentResumeRevision) ||
        currentResumeRevision < 0
      ) {
        throw new AuthError('student_resume_unavailable')
      }
      if (
        currentResumeId !== input.studentResumeId ||
        currentResumeRevision !== input.studentResumeRevision
      ) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return {
          kind: 'student_resume_revision_conflict',
          resumeId: currentResumeId,
          revision: currentResumeRevision,
        }
      }

      const runIdInUse = this.database
        .prepare(
          `SELECT 1 AS used FROM resume_agent_run_owners WHERE run_id = ?
           UNION ALL
           SELECT 1 AS used FROM resume_agent_job_run_operations WHERE run_id = ?
           LIMIT 1`
        )
        .get(input.runId, input.runId)
      if (runIdInUse) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'run_id_conflict' }
      }

      const runCountRow = this.database
        .prepare(
          `SELECT COUNT(*) AS total FROM resume_agent_job_run_operations
           WHERE user_id = ? AND job_id = ?`
        )
        .get(userId, input.jobId) as { total?: number | bigint } | undefined
      const totalRuns = Number(runCountRow?.total)
      if (!Number.isSafeInteger(totalRuns) || totalRuns < 0) {
        throw new AuthError('job_run_unavailable')
      }
      if (totalRuns >= MAX_RUNS_PER_JOB) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'job_run_limit_reached' }
      }

      const decision = consumeQuotaInTransaction(
        this.database,
        userId,
        workRateLimit,
        now
      )
      if (!decision.allowed) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return { kind: 'rate_limited', decision }
      }

      const keyId = this.activeCredentialEncryptionKeyId
      const key = this.credentialEncryptionKeys.get(keyId)
      if (!key) throw new AuthError('invalid_configuration')
      const encrypted = encryptPayload(
        input.requestPayload,
        keyId,
        key,
        jobRunRequestAdditionalData(
          userId,
          input.jobId,
          input.studentResumeId,
          input.idempotencyKey,
          input.runId,
          input.requestFingerprint,
          keyId
        )
      )
      this.database
        .prepare(
          `INSERT INTO resume_agent_run_owners (run_id, user_id, created_at)
           VALUES (?, ?, ?)`
        )
        .run(input.runId, userId, now)
      this.database
        .prepare(
          `INSERT INTO resume_agent_job_run_operations (
             user_id, job_id, idempotency_key, run_id, request_fingerprint,
             job_revision, student_resume_id, student_resume_revision, state,
             key_id, nonce, ciphertext, auth_tag, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)`
        )
        .run(
          userId,
          input.jobId,
          input.idempotencyKey,
          input.runId,
          input.requestFingerprint,
          input.jobRevision,
          input.studentResumeId,
          input.studentResumeRevision,
          keyId,
          encrypted.nonce,
          encrypted.ciphertext,
          encrypted.authTag,
          now,
          now
        )
      const operation: JobRunOperation = {
        ownerId: userId,
        jobId: input.jobId,
        runId: input.runId,
        idempotencyKey: input.idempotencyKey,
        requestFingerprint: input.requestFingerprint,
        jobRevision: input.jobRevision,
        studentResumeId: input.studentResumeId,
        studentResumeRevision: input.studentResumeRevision,
        state: 'pending',
        createdAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
        requestPayload: input.requestPayload,
      }
      this.database.exec('COMMIT')
      transactionOpen = false
      return { kind: 'reserved', operation }
    } catch (error) {
      if (transactionOpen) {
        try {
          this.database.exec('ROLLBACK')
        } catch {
          // Preserve the stable storage error below.
        }
      }
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async getJobRun(
    userId: string,
    jobId: string,
    idempotencyKey: string
  ): Promise<JobRunOperation | null> {
    this.ensureOpen()
    if (
      !userId.trim() ||
      userId.length > 128 ||
      !jobId.trim() ||
      jobId.length > 128 ||
      !/^[A-Za-z0-9:_-]{8,128}$/u.test(idempotencyKey)
    ) {
      throw new AuthError('invalid_job_run')
    }
    try {
      const row = this.database
        .prepare(
          `SELECT user_id, job_id, run_id, idempotency_key,
                  request_fingerprint, job_revision, student_resume_id,
                  student_resume_revision, state, key_id, nonce, ciphertext,
                  auth_tag, created_at, updated_at
           FROM resume_agent_job_run_operations
           WHERE user_id = ? AND job_id = ? AND idempotency_key = ?`
        )
        .get(userId, jobId, idempotencyKey) as unknown as
        | JobRunOperationRow
        | undefined
      return row ? this.jobRunOperationFromRow(row, true) : null
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async getJobRunByRunId(
    userId: string,
    jobId: string,
    runId: string
  ): Promise<JobRunOperation | null> {
    this.ensureOpen()
    if (
      !userId.trim() ||
      userId.length > 128 ||
      !jobId.trim() ||
      jobId.length > 128 ||
      !runId.trim() ||
      runId.length > 128
    ) {
      throw new AuthError('invalid_job_run')
    }
    try {
      const row = this.database
        .prepare(
          `SELECT user_id, job_id, run_id, idempotency_key,
                  request_fingerprint, job_revision, student_resume_id,
                  student_resume_revision, state, key_id, nonce, ciphertext,
                  auth_tag, created_at, updated_at
           FROM resume_agent_job_run_operations
           WHERE user_id = ? AND job_id = ? AND run_id = ?`
        )
        .get(userId, jobId, runId) as unknown as JobRunOperationRow | undefined
      return row ? this.jobRunOperationFromRow(row, true) : null
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async listJobRuns(
    userId: string,
    jobId: string,
    limit: number = MAX_JOB_PAGE_SIZE
  ): Promise<JobRunOperation[]> {
    this.ensureOpen()
    if (
      !userId.trim() ||
      userId.length > 128 ||
      !jobId.trim() ||
      jobId.length > 128 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > MAX_JOB_PAGE_SIZE
    ) {
      throw new AuthError('invalid_job_run')
    }
    try {
      const rows = this.database
        .prepare(
          `SELECT user_id, job_id, run_id, idempotency_key,
                  request_fingerprint, job_revision, student_resume_id,
                  student_resume_revision, state, key_id, nonce, ciphertext,
                  auth_tag, created_at, updated_at
           FROM resume_agent_job_run_operations
           WHERE user_id = ? AND job_id = ?
           ORDER BY created_at DESC, run_id LIMIT ?`
        )
        .all(userId, jobId, limit) as unknown as JobRunOperationRow[]
      return rows.map((row) => this.jobRunOperationFromRow(row, false))
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async markJobRunStarted(
    userId: string,
    jobId: string,
    idempotencyKey: string,
    runId: string,
    requestFingerprint: string
  ): Promise<boolean> {
    return this.transitionJobRunOperation(
      userId,
      jobId,
      idempotencyKey,
      runId,
      requestFingerprint,
      'started'
    )
  }

  async markJobRunMissing(
    userId: string,
    jobId: string,
    idempotencyKey: string,
    runId: string,
    requestFingerprint: string
  ): Promise<boolean> {
    return this.transitionJobRunOperation(
      userId,
      jobId,
      idempotencyKey,
      runId,
      requestFingerprint,
      'missing'
    )
  }

  async claimRun(userId: string, runId: string): Promise<void> {
    this.ensureOpen()
    if (!runId.trim() || runId.length > 128) {
      throw new AuthError('run_not_found')
    }
    try {
      this.database
        .prepare(
          `INSERT INTO resume_agent_run_owners (run_id, user_id, created_at)
           VALUES (?, ?, ?) ON CONFLICT(run_id) DO NOTHING`
        )
        .run(runId, userId, this.now().getTime())
      const row = this.database
        .prepare('SELECT user_id FROM resume_agent_run_owners WHERE run_id = ?')
        .get(runId) as { user_id: string } | undefined
      if (row?.user_id !== userId) throw new AuthError('run_not_found')
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  async isRunOwner(userId: string, runId: string): Promise<boolean> {
    this.ensureOpen()
    if (!runId.trim() || runId.length > 128) return false
    try {
      const row = this.database
        .prepare(
          `SELECT 1 AS owned FROM resume_agent_run_owners
           WHERE run_id = ? AND user_id = ?`
        )
        .get(runId, userId) as { owned: number | bigint } | undefined
      return Number(row?.owned) === 1
    } catch {
      throw new AuthError('storage_failed')
    }
  }

  /** Removes only the caller's opaque Run ownership row after RunStore deletion. */
  async releaseRunOwnership(userId: string, runId: string): Promise<void> {
    this.ensureOpen()
    if (!userId.trim() || !runId.trim() || runId.length > 128) {
      throw new AuthError('run_not_found')
    }
    try {
      this.database
        .prepare(
          'DELETE FROM resume_agent_run_owners WHERE user_id = ? AND run_id = ?'
        )
        .run(userId, runId)
    } catch {
      throw new AuthError('storage_failed')
    }
  }

  async consumeWorkQuota(
    userId: string,
    policy: WorkRateLimitPolicy
  ): Promise<WorkRateLimitDecision> {
    this.ensureOpen()
    if (!userId.trim() || userId.length > 128) {
      throw new AuthError('invalid_configuration')
    }
    validateWorkRateLimitPolicy(policy)
    const now = this.now().getTime()
    if (!Number.isSafeInteger(now)) throw new AuthError('storage_failed')
    let transactionOpen = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transactionOpen = true
      const decision = consumeQuotaInTransaction(
        this.database,
        userId,
        policy,
        now
      )
      this.database.exec('COMMIT')
      transactionOpen = false
      return decision
    } catch (error) {
      if (transactionOpen) {
        try {
          this.database.exec('ROLLBACK')
        } catch {
          // Preserve the stable storage/configuration error below.
        }
      }
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    try {
      this.database.close()
    } finally {
      for (const key of this.credentialEncryptionKeys.values()) key.fill(0)
    }
  }

  private issueSession(user: AuthUser, remember = false): AuthSession {
    const token = randomBytes(32).toString('base64url')
    const createdAt = this.now().getTime()
    const ttl = remember ? this.sessionTtlMs : this.transientSessionTtlMs
    const expiresAt = createdAt + ttl
    try {
      this.database
        .prepare(
          `INSERT INTO resume_agent_sessions (
             token_hash, user_id, created_at, expires_at
           ) VALUES (?, ?, ?, ?)`
        )
        .run(sessionTokenHash(token), user.id, createdAt, expiresAt)
    } catch {
      throw new AuthError('storage_failed')
    }
    return {
      user,
      token,
      expiresAt: new Date(expiresAt).toISOString(),
      persistent: remember,
    }
  }

  private ensureLoginAllowed(email: string, now: number): void {
    try {
      const key = loginFailureKey(email)
      const row = this.database
        .prepare(
          `SELECT blocked_until FROM resume_agent_login_failures
           WHERE email_hash = ?`
        )
        .get(key) as { blocked_until: number | bigint | null } | undefined
      if (!row?.blocked_until) return
      if (Number(row.blocked_until) > now) {
        throw new AuthError('login_rate_limited')
      }
      this.database
        .prepare('DELETE FROM resume_agent_login_failures WHERE email_hash = ?')
        .run(key)
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  private recordLoginFailure(email: string, now: number): void {
    try {
      this.database
        .prepare(
          `INSERT INTO resume_agent_login_failures (
             email_hash, failures, blocked_until
           ) VALUES (?, 1, NULL)
           ON CONFLICT(email_hash) DO UPDATE SET
             failures = failures + 1,
             blocked_until = CASE
               WHEN failures + 1 >= ? THEN COALESCE(blocked_until, ?)
               ELSE blocked_until
             END`
        )
        .run(loginFailureKey(email), LOGIN_FAILURE_LIMIT, now + LOGIN_BLOCK_MS)
    } catch {
      throw new AuthError('storage_failed')
    }
  }

  private clearLoginFailures(email: string): void {
    try {
      this.database
        .prepare('DELETE FROM resume_agent_login_failures WHERE email_hash = ?')
        .run(loginFailureKey(email))
    } catch {
      throw new AuthError('storage_failed')
    }
  }

  private readJobRow(row: JobRow): StoredJobRecord {
    const key = this.credentialEncryptionKeys.get(row.key_id)
    if (!key) throw new AuthError('job_unavailable')
    try {
      const payload = decryptPayload(
        row.ciphertext,
        row.nonce,
        row.auth_tag,
        key,
        jobAdditionalData(row.user_id, row.job_id, row.key_id)
      )
      return toStoredJobRecord(row, payload)
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('job_unavailable')
    }
  }

  private readAssistantSessionRow(
    row: AssistantSessionRow
  ): StoredAssistantSession {
    const key = this.credentialEncryptionKeys.get(row.key_id)
    if (!key) throw new AuthError('assistant_session_unavailable')
    try {
      const payload = decryptPayload(
        row.ciphertext,
        row.nonce,
        row.auth_tag,
        key,
        assistantSessionAdditionalData(
          row.user_id,
          row.job_id,
          row.session_id,
          row.key_id
        )
      )
      if (Buffer.byteLength(payload, 'utf8') > MAX_ASSISTANT_SESSION_BYTES) {
        throw new AuthError('assistant_session_unavailable')
      }
      return toStoredAssistantSession(row, payload)
    } catch (error) {
      if (error instanceof AuthError) throw error
      throw new AuthError('assistant_session_unavailable')
    }
  }

  private readAssistantSessionRowByOwnerAndJob(
    ownerId: string,
    jobId: string
  ): AssistantSessionRow | undefined {
    return this.database
      .prepare(
        `SELECT user_id, job_id, session_id, revision, status, turn_count,
                key_id, nonce, ciphertext, auth_tag, created_at, updated_at
         FROM resume_agent_job_assistant_sessions
         WHERE user_id = ? AND job_id = ?`
      )
      .get(ownerId, jobId) as unknown as AssistantSessionRow | undefined
  }

  private readAssistantTurnRowById(
    ownerId: string,
    jobId: string,
    sessionId: string,
    turnId: string
  ): AssistantTurnRow | undefined {
    return this.database
      .prepare(
        `SELECT user_id, job_id, session_id, turn_id, idempotency_key,
                request_fingerprint, attempt, state, fence_token_hash,
                lease_expires_at, confirmation_key, created_at, updated_at
         FROM resume_agent_job_assistant_turns
         WHERE user_id = ? AND job_id = ? AND session_id = ? AND turn_id = ?`
      )
      .get(ownerId, jobId, sessionId, turnId) as unknown as
      | AssistantTurnRow
      | undefined
  }

  private assistantTurnFromRow(row: AssistantTurnRow): StoredAssistantTurn {
    return toStoredAssistantTurn(row)
  }

  private writeAssistantSessionInTransaction(
    ownerId: string,
    jobId: string,
    sessionId: string,
    expectedRevision: number,
    status: 'active' | 'stopped',
    turnCount: number,
    payload: string,
    createdAt: number,
    updatedAt: number
  ): StoredAssistantSession {
    const keyId = this.activeCredentialEncryptionKeyId
    const key = this.credentialEncryptionKeys.get(keyId)
    if (!key) throw new AuthError('invalid_configuration')
    const encrypted = encryptPayload(
      payload,
      keyId,
      key,
      assistantSessionAdditionalData(ownerId, jobId, sessionId, keyId)
    )
    const revision = expectedRevision + 1
    if (!Number.isSafeInteger(revision)) {
      throw new AuthError('invalid_assistant_session')
    }
    if (expectedRevision === 0) {
      this.database
        .prepare(
          `INSERT INTO resume_agent_job_assistant_sessions (
             user_id, job_id, session_id, revision, status, turn_count,
             key_id, nonce, ciphertext, auth_tag, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          ownerId,
          jobId,
          sessionId,
          revision,
          status,
          turnCount,
          keyId,
          encrypted.nonce,
          encrypted.ciphertext,
          encrypted.authTag,
          createdAt,
          updatedAt
        )
    } else {
      const updated = this.database
        .prepare(
          `UPDATE resume_agent_job_assistant_sessions SET
             revision = ?, status = ?, turn_count = ?, key_id = ?, nonce = ?,
             ciphertext = ?, auth_tag = ?, updated_at = ?
           WHERE user_id = ? AND job_id = ? AND session_id = ?
             AND revision = ?`
        )
        .run(
          revision,
          status,
          turnCount,
          keyId,
          encrypted.nonce,
          encrypted.ciphertext,
          encrypted.authTag,
          updatedAt,
          ownerId,
          jobId,
          sessionId,
          expectedRevision
        )
      if (updated.changes !== 1) throw new AuthError('storage_failed')
    }
    return toStoredAssistantSession(
      {
        user_id: ownerId,
        job_id: jobId,
        session_id: sessionId,
        revision,
        status,
        turn_count: turnCount,
        key_id: keyId,
        nonce: encrypted.nonce,
        ciphertext: encrypted.ciphertext,
        auth_tag: encrypted.authTag,
        created_at: createdAt,
        updated_at: updatedAt,
      },
      payload
    )
  }

  private jobRunOperationFromRow(
    row: JobRunOperationRow,
    includePendingPayload: boolean
  ): JobRunOperation {
    const jobRevision = Number(row.job_revision)
    const studentResumeRevision = Number(row.student_resume_revision)
    const createdAt = Number(row.created_at)
    const updatedAt = Number(row.updated_at)
    if (
      !row.user_id.trim() ||
      !row.job_id.trim() ||
      !row.run_id.trim() ||
      !row.student_resume_id.trim() ||
      !row.idempotency_key.trim() ||
      !/^[a-f0-9]{64}$/u.test(row.request_fingerprint) ||
      !Number.isSafeInteger(jobRevision) ||
      jobRevision < 1 ||
      !Number.isSafeInteger(studentResumeRevision) ||
      studentResumeRevision < 1 ||
      !Number.isSafeInteger(createdAt) ||
      !Number.isSafeInteger(updatedAt) ||
      !['pending', 'started', 'missing'].includes(row.state)
    ) {
      throw new AuthError('job_run_unavailable')
    }

    const hasEnvelope =
      row.key_id !== null &&
      row.nonce !== null &&
      row.ciphertext !== null &&
      row.auth_tag !== null
    if ((row.state === 'pending') !== hasEnvelope) {
      throw new AuthError('job_run_unavailable')
    }

    let requestPayload: string | undefined
    if (row.state === 'pending' && includePendingPayload) {
      const keyId = row.key_id as string
      const key = this.credentialEncryptionKeys.get(keyId)
      if (!key) throw new AuthError('job_run_unavailable')
      try {
        requestPayload = decryptPayload(
          row.ciphertext as Uint8Array,
          row.nonce as Uint8Array,
          row.auth_tag as Uint8Array,
          key,
          jobRunRequestAdditionalData(
            row.user_id,
            row.job_id,
            row.student_resume_id,
            row.idempotency_key,
            row.run_id,
            row.request_fingerprint,
            keyId
          )
        )
      } catch {
        throw new AuthError('job_run_unavailable')
      }
    }

    try {
      return {
        ownerId: row.user_id,
        jobId: row.job_id,
        runId: row.run_id,
        idempotencyKey: row.idempotency_key,
        requestFingerprint: row.request_fingerprint,
        jobRevision,
        studentResumeId: row.student_resume_id,
        studentResumeRevision,
        state: row.state,
        createdAt: new Date(createdAt).toISOString(),
        updatedAt: new Date(updatedAt).toISOString(),
        ...(requestPayload === undefined ? {} : { requestPayload }),
      }
    } catch {
      throw new AuthError('job_run_unavailable')
    }
  }

  private async transitionJobRunOperation(
    userId: string,
    jobId: string,
    idempotencyKey: string,
    runId: string,
    requestFingerprint: string,
    target: 'started' | 'missing'
  ): Promise<boolean> {
    this.ensureOpen()
    if (
      !userId.trim() ||
      userId.length > 128 ||
      !jobId.trim() ||
      jobId.length > 128 ||
      !/^[A-Za-z0-9:_-]{8,128}$/u.test(idempotencyKey) ||
      !runId.trim() ||
      runId.length > 128 ||
      !/^[a-f0-9]{64}$/u.test(requestFingerprint)
    ) {
      throw new AuthError('invalid_job_run')
    }
    const now = this.now().getTime()
    if (!Number.isSafeInteger(now)) throw new AuthError('storage_failed')
    let transactionOpen = false
    try {
      this.database.exec('BEGIN IMMEDIATE')
      transactionOpen = true
      const row = this.database
        .prepare(
          `SELECT run_id, request_fingerprint, state FROM
             resume_agent_job_run_operations
           WHERE user_id = ? AND job_id = ? AND idempotency_key = ?`
        )
        .get(userId, jobId, idempotencyKey) as
        | {
            run_id: string
            request_fingerprint: string
            state: 'pending' | 'started' | 'missing'
          }
        | undefined
      if (
        !row ||
        row.run_id !== runId ||
        row.request_fingerprint !== requestFingerprint
      ) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return false
      }
      if (row.state === target) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return true
      }
      const canTransition =
        target === 'started'
          ? row.state === 'pending'
          : row.state === 'pending' || row.state === 'started'
      if (!canTransition) {
        this.database.exec('COMMIT')
        transactionOpen = false
        return false
      }
      const updated = this.database
        .prepare(
          `UPDATE resume_agent_job_run_operations SET
             state = ?, key_id = NULL, nonce = NULL, ciphertext = NULL,
             auth_tag = NULL, updated_at = ?
           WHERE user_id = ? AND job_id = ? AND idempotency_key = ?
             AND run_id = ? AND request_fingerprint = ? AND state = ?`
        )
        .run(
          target,
          now,
          userId,
          jobId,
          idempotencyKey,
          runId,
          requestFingerprint,
          row.state
        )
      if (updated.changes !== 1) throw new AuthError('storage_failed')
      this.database.exec('COMMIT')
      transactionOpen = false
      return true
    } catch (error) {
      if (transactionOpen) {
        try {
          this.database.exec('ROLLBACK')
        } catch {
          // Preserve the stable storage error below.
        }
      }
      if (error instanceof AuthError) throw error
      throw new AuthError('storage_failed')
    }
  }

  private ensureOpen(): void {
    if (this.closed) throw new AuthError('closed')
  }
}
