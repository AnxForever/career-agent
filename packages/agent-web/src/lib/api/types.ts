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

/**
 * Mirrors of the `@yamlresume/resume-agent` public contracts.
 *
 * These are hand-written on purpose. The backend package depends on zod 4 and
 * pulls in `@yamlresume/core`; the browser bundle only needs the response
 * shapes. Keep this file aligned with
 * `packages/resume-agent/src/contracts.ts` — the backend is the source of
 * truth, and any disagreement means this file is stale.
 */

export type AgentRunStatus =
  | 'queued'
  | 'ingesting_inputs'
  | 'normalizing_candidate'
  | 'analyzing_jd'
  | 'matching_evidence'
  | 'drafting'
  | 'validating'
  | 'rendering'
  | 'needs_input'
  | 'completed'
  | 'failed'

export type TraceStatus = 'started' | 'completed' | 'failed'

export type TraceMetadataValue = string | number | boolean

export interface AgentTraceEvent {
  name: string
  status: TraceStatus
  at: string
  metadata?: Record<string, TraceMetadataValue>
}

export type InteractionSeverity = 'blocking' | 'important' | 'optional'

export type InteractionPrivacy = 'standard' | 'personal' | 'sensitive'

export interface InteractionTextControl {
  type: 'text'
  minLength: number
  maxLength: number
}

export interface InteractionTextareaControl {
  type: 'textarea'
  minLength: number
  maxLength: number
}

export interface InteractionChoiceOption {
  value: string
  label: string
  description?: string
  recommended?: boolean
}

export interface InteractionSingleChoiceControl {
  type: 'single_choice'
  options: InteractionChoiceOption[]
  allowCustom: boolean
}

export interface InteractionMultiChoiceControl {
  type: 'multi_choice'
  options: InteractionChoiceOption[]
  allowCustom: boolean
  minSelections: number
  maxSelections: number
}

export interface InteractionNumberControl {
  type: 'number'
  min?: number
  max?: number
  integer?: boolean
}

export interface InteractionDateControl {
  type: 'date'
  min?: string
  max?: string
}

export interface InteractionDateRangeControl {
  type: 'date_range'
  min?: string
  max?: string
  allowOpenEnd?: boolean
}

export interface InteractionUrlControl {
  type: 'url'
  maxLength: number
}

export interface InteractionConfirmControl {
  type: 'confirm'
  confirmLabel?: string
  cancelLabel?: string
}

export interface InteractionFileControl {
  type: 'file'
  acceptedMediaTypes: string[]
  maxFiles: number
}

/**
 * The ten control types the backend ships. A newer backend may add an unknown
 * `type` at runtime — renderers must treat the discriminated union as
 * non-exhaustive and degrade on the `else` branch (a `{ type: string }` member
 * is deliberately NOT part of this union, because `type: string` would
 * overlap every literal and destroy narrowing).
 */
export type InteractionControl =
  | InteractionTextControl
  | InteractionTextareaControl
  | InteractionSingleChoiceControl
  | InteractionMultiChoiceControl
  | InteractionNumberControl
  | InteractionDateControl
  | InteractionDateRangeControl
  | InteractionUrlControl
  | InteractionFileControl
  | InteractionConfirmControl

export interface InteractionRequest {
  id: string
  field: string
  prompt: string
  reason: string
  required: boolean
  severity: InteractionSeverity
  privacy: InteractionPrivacy
  control: InteractionControl
}

export interface InteractionAnswer {
  interactionId: string
  idempotencyKey: string
  value: unknown
}

export interface AgentRunFailure {
  code: string
  message: string
}

export interface ResumeAgentRun {
  id: string
  status: AgentRunStatus
  createdAt: string
  updatedAt: string
  interactions?: InteractionRequest[]
  result?: TailorResumeResult
  error?: AgentRunFailure
}

export type RequirementImportance = 'must-have' | 'nice-to-have'

export type RequirementCategory =
  | 'technical'
  | 'domain'
  | 'responsibility'
  | 'soft-skill'
  | 'other'

export interface JobRequirement {
  id: string
  text: string
  keywords: string[]
  importance: RequirementImportance
  category: RequirementCategory
}

export type Seniority =
  | 'intern'
  | 'junior'
  | 'mid'
  | 'senior'
  | 'lead'
  | 'unknown'

export interface JobSpec {
  targetTitle: string
  seniority: Seniority
  company?: string
  summary: string
  requirements: JobRequirement[]
  keywords: string[]
}

export type MatchStatus = 'matched' | 'partial' | 'missing'

export interface Evidence {
  id: string
  path: string
  section: string
  text: string
}

/** Request for a one-paragraph model suggestion against a completed Run. */
export interface ParagraphRewriteRequest {
  documentYaml: string
  targetPath: string
  originalText: string
  instruction: string
}

/** A reviewable suggestion; receiving one never saves or changes the Run. */
export interface ParagraphRewriteSuggestion {
  targetPath: string
  originalText: string
  suggestedText: string
  explanation: string
  evidenceIds: string[]
  warnings: string[]
}

export interface RequirementMatch {
  requirementId: string
  requirement: string
  status: MatchStatus
  evidenceIds: string[]
  rationale: string
}

export interface MatchReport {
  score: number
  matchedRequirements: RequirementMatch[]
  missingRequirements: RequirementMatch[]
  selectedEvidenceIds: string[]
}

export type ResumeChangeType = 'added' | 'removed' | 'changed' | 'reordered'

export interface ResumeChange {
  type: ResumeChangeType
  path: string
  section: string
  before?: unknown
  after?: unknown
}

export interface ResumeDiff {
  changes: ResumeChange[]
  counts: Record<ResumeChangeType, number>
}

export interface QualityWarning {
  code: string
  severity: 'info' | 'warning'
  message: string
}

export interface QualityReport {
  requirementCoverage: number
  mustHaveCoverage: number
  keywordCoverage: number
  matchedKeywords: string[]
  missingKeywords: string[]
  missingMustHave: string[]
  warnings: QualityWarning[]
}

export type OutputFormat =
  | 'yaml'
  | 'json'
  | 'markdown'
  | 'html'
  | 'latex'
  | 'pdf'
  | 'docx'

export type StylePresetID =
  | 'ats-compact'
  | 'modern-professional'
  | 'modern-classic'
  | 'modern-casual'
  | 'developer-two-column'

/**
 * Mirrors the backend `TailorPreferencesSchema`, which is what `POST /v1/runs`
 * accepts and what a saved profile stores as its defaults.
 *
 * It lives here rather than in `lib/presets.ts` because it is a backend
 * contract, not a UI scenario preset: the transport layer has to name it, and
 * a transport importing from the launcher's preset list would be backwards.
 * `lib/presets.ts` re-exports it for existing callers.
 */
export interface TailorPreferences {
  language?: string
  maxPages?: 1 | 2
  targetTitle?: string
  formats: OutputFormat[]
  styles: StylePresetID[]
}

export type JobStatus =
  | 'saved'
  | 'preparing'
  | 'applied'
  | 'interview'
  | 'offer'
  | 'rejected'
  | 'withdrawn'

export interface JobFields {
  title: string
  company: string
  location: string
  sourceUrl: string
  jobDescription: string
  status: JobStatus
  notes: string
  appliedOn: string | null
  nextActionOn: string | null
}

export interface JobRunSummary {
  runId: string
  state: 'pending' | 'started' | 'missing'
  runStatus: AgentRunStatus | null
  createdAt: string
  resumeId: string
  resumeRevision: number
  jobRevision: number
}

export interface JobRecord extends JobFields {
  id: string
  revision: number
  createdAt: string
  updatedAt: string
  runs: JobRunSummary[]
}

export interface StartJobRunRequest {
  idempotencyKey: string
  expectedJobRevision: number
  expectedResumeId: string
  expectedResumeRevision: number
  preferences: TailorPreferences
}

export interface StartJobRunResponse extends JobRunSummary {
  jobId: string
}

export type JobAssistantMode = 'model' | 'offline'

export type JobAssistantToolName =
  | 'analyze_job'
  | 'match_resume'
  | 'prepare_interview'
  | 'review_interview_answer'
  | 'tailor_resume'
  | 'run_reference'

export type JobAssistantTurnStatus =
  | 'running'
  | 'awaiting_confirmation'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted'
  | 'outcome_unknown'

export type JobAssistantStepStatus =
  | 'running'
  | 'succeeded'
  | 'awaiting_confirmation'
  | 'failed'

export interface JobAssistantUsage {
  modelCalls: number
  durationMs: number
  transportAttempts: number
  provider?: string
  model?: string
  inputTokens?: number
  outputTokens?: number
}

export interface JobAssistantRunReference {
  kind: 'run_reference'
  runId: string
  runStatus: AgentRunStatus
  createdAt: string
  jobRevision: number
  resumeId: string
  resumeRevision: number
}

export interface JobAssistantInterviewQuestion {
  id: string
  question: string
  requirementId: string
  evidenceIds: string[]
  sourceLabel: 'resume_evidence' | 'job_requirement_without_evidence'
}

export interface JobAssistantSourceRequirement {
  requirementId: string
  text: string
  sourceLabel: 'saved_job_description'
}

export interface JobAssistantAnswerSubmission {
  sourceTurnId: string
  questionId: string
}

export interface JobAssistantPractice {
  sourceTurnId: string
  questionId: string
  questionText: string
  sourceJobRevision: number
  sourceResumeId: string
  sourceResumeRevision: number
  previousAttemptTurnId?: string
}

export type JobAssistantFeedbackDimensionName =
  | 'relevance'
  | 'structure'
  | 'specificity'
  | 'evidence'

export interface JobAssistantFeedbackDimension {
  dimension: JobAssistantFeedbackDimensionName
  status: 'clear' | 'partial' | 'missing'
  feedback: string
  answerQuotes: string[]
  evidenceIds: string[]
}

export interface JobAssistantInterviewFeedback {
  kind: 'interview_feedback'
  sourceTurnId: string
  questionId: string
  questionText: string
  sourceJobRevision: number
  sourceResumeId: string
  sourceResumeRevision: number
  sourceRequirement: JobAssistantSourceRequirement
  evidence: Evidence[]
  summary: string
  dimensions: JobAssistantFeedbackDimension[]
  improvements: string[]
  followUps: string[]
  claimsToVerify: Array<{ quote: string; reason: string }>
  previousAttemptTurnId?: string
}

export type JobAssistantStepResult =
  | { kind: 'job_analysis'; jobSpec: JobSpec }
  | {
      kind: 'resume_match'
      jobSpec: JobSpec
      matchReport: MatchReport
      evidence: Evidence[]
    }
  | {
      kind: 'interview_preparation'
      questions: JobAssistantInterviewQuestion[]
      sourceRequirements: JobAssistantSourceRequirement[]
      evidence: Evidence[]
    }
  | JobAssistantInterviewFeedback
  | {
      kind: 'tailor_proposal'
      action: 'generate_tailored_resume'
      jobTitle: string
      summary: string
      jobRevision: number
      resumeId: string
      resumeRevision: number
      preferences: TailorPreferences
    }
  | JobAssistantRunReference

export interface JobAssistantStep {
  id: string
  tool: JobAssistantToolName
  status: JobAssistantStepStatus
  summary: string
  result?: JobAssistantStepResult
  error?: { code: string; message: string }
}

export interface JobAssistantTurn {
  id: string
  idempotencyKey: string
  message: string
  reply: string
  status: JobAssistantTurnStatus
  needsInput: boolean
  mode: JobAssistantMode
  steps: JobAssistantStep[]
  jobRevision: number
  resumeId?: string
  resumeRevision?: number
  createdAt: string
  updatedAt: string
  practice?: JobAssistantPractice
  error?: { code: string; message: string }
  usage: JobAssistantUsage
}

export interface JobAssistantSession {
  id: string
  jobId: string
  status: 'active' | 'stopped'
  revision: number
  createdAt: string
  updatedAt: string
  turns: JobAssistantTurn[]
}

export interface JobAssistantResponse {
  session: JobAssistantSession | null
  mode: JobAssistantMode
}

export interface JobAssistantMessageRequest {
  idempotencyKey: string
  message: string
  expectedRevision: number
  expectedSessionId: string | null
  answerSubmission?: JobAssistantAnswerSubmission
}

export interface JobAssistantTurnRequest {
  expectedSessionId: string
  expectedRevision: number
}

export interface JobAssistantConfirmationRequest
  extends JobAssistantTurnRequest {
  decision: 'approve' | 'reject'
}

/**
 * A standing supplement to the base resume.
 *
 * Only `text` and `link` persist. Uploaded files (PDF, DOCX) are deliberately
 * not stored server-side — they travel with each run instead — so nothing here
 * should imply a file library exists.
 */
export interface ProfileMaterial {
  id: string
  kind: 'text' | 'link'
  title: string
  value: string
  createdAt: string
}

export interface ProfilePayload {
  resumeYaml: string
  /** Defaults for new runs, matching what `POST /v1/runs` accepts. */
  preferences: TailorPreferences | null
  materials: ProfileMaterial[]
}

export interface ProfileSummary {
  /** First save; preserved across later replacements. */
  createdAt: string
  updatedAt: string
}

/**
 * What `GET /v1/profile` returns. The server writes the shapes above but reads
 * them back loosely so a document an older build stored still round-trips;
 * `lib/profile.ts` is where that looseness is narrowed.
 */
export interface ProfileResponse extends ProfilePayload, ProfileSummary {}

export interface OutputArtifact {
  format: OutputFormat
  style: StylePresetID
  filename: string
  mediaType: string
  encoding: 'utf8' | 'base64'
  content: string
  sizeBytes: number
}

export interface ArtifactFailure {
  format: OutputFormat
  style: StylePresetID
  code: string
  message: string
}

export interface RenderedVariant {
  style: StylePresetID
  label: string
  template: string
  artifacts: OutputArtifact[]
  failures: ArtifactFailure[]
}

export interface RenderedResume {
  yaml?: string
  json?: string
  markdown?: string
  html?: string
  latex?: string
  artifacts: OutputArtifact[]
  failures: ArtifactFailure[]
}

export interface FollowUpQuestion {
  field: string
  question: string
  reason: string
  severity: InteractionSeverity
}

export interface TailorResumeResult {
  status: 'completed'
  jobSpec: JobSpec
  matchReport: MatchReport
  sourceEvidence?: Evidence[]
  diff: ResumeDiff
  quality: QualityReport
  resume: unknown
  rendered: RenderedResume
  variants: RenderedVariant[]
  questions: FollowUpQuestion[]
  warnings: string[]
  trace: AgentTraceEvent[]
}

export interface ResumeVersionSummary {
  id: string
  parentId?: string
  kind: 'generated' | 'user'
  title: string
  createdAt: string
}

export interface ResumeVersion extends ResumeVersionSummary {
  yaml: string
  resume: unknown
  variants: RenderedVariant[]
  diff: ResumeDiff
}

/** Browser-only mirrors of resume-agent/src/student; never import its Node runtime. */
export type StudentResumeTemplate =
  | 'campus-clean'
  | 'modern-professional'
  | 'academic-classic'
  | 'executive-serif'
  | 'creative-sidebar'
  | 'technical-compact'
  | 'editorial-modern'
  | 'rr-bronzor'
  | 'rr-leafish'
  | 'rr-pikachu'

export interface StudentResumeBasicsDraft {
  name: string
  email: string
  phone: string
  headline: string
  url: string
  location: string
  summary: string
}

export interface StudentEducationDraft {
  id: string
  institution: string
  url: string
  degree: string
  area: string
  startDate: string
  endDate: string
  score: string
  courses: string
  summary: string
}

export interface StudentInternshipDraft {
  id: string
  name: string
  position: string
  startDate: string
  endDate: string
  summary: string
  url: string
  keywords: string
}

export interface StudentProjectDraft {
  id: string
  name: string
  description: string
  url: string
  startDate: string
  endDate: string
  keywords: string
  summary: string
}

export interface StudentCampusActivityDraft {
  id: string
  organization: string
  position: string
  startDate: string
  endDate: string
  summary: string
  url: string
}

export interface StudentAwardDraft {
  id: string
  awarder: string
  title: string
  date: string
  summary: string
}

export interface StudentSkillDraft {
  id: string
  name: string
  level: string
  keywords: string
}

export interface StudentResumeDraft {
  schemaVersion: 1
  template: StudentResumeTemplate
  basics: StudentResumeBasicsDraft
  education: StudentEducationDraft[]
  internships: StudentInternshipDraft[]
  projects: StudentProjectDraft[]
  campusActivities: StudentCampusActivityDraft[]
  awards: StudentAwardDraft[]
  skills: StudentSkillDraft[]
}

/** Authorization is supplied only by an explicit candidate-confirmation action. */
export interface StudentResumeConfirmationFollowUp {
  kind: 'compose' | 'accept_professional' | 'save_facts'
  sourceRequestId: string
  expectedTaskId: string
  expectedTaskRevision: number
  expectedDocumentId: string | null
  confirmationId: string
}

/** Server-owned, revision-bound operation; reading it never authorizes a new attempt. */
export interface StudentResumeContinuation {
  id: string
  requestId: string
  confirmationId: string
  sourceRequestId: string
  documentId: string
  draftRevision: number
  draftFingerprint: string
  status:
    | 'ready'
    | 'running'
    | 'needs_review'
    | 'needs_input'
    | 'completed'
    | 'interrupted'
    | 'unknown'
    | 'stale'
    | 'blocked'
  reason?: string
}

export interface StudentResumeSaveRequest {
  draft: StudentResumeDraft
  expectedRevision: number
  followUp?: StudentResumeConfirmationFollowUp
}

export interface StudentResumeDocument {
  id: string
  revision: number
  createdAt: string
  updatedAt: string
  draft: StudentResumeDraft
  /** Absent on legacy APIs; a saved facts draft is not a professional deliverable. */
  metadata?: { stage: 'draft' | 'facts_confirmed' | 'professional' }
  continuation?: StudentResumeContinuation | null
}

export type StudentPdfIntegrity = 'verified' | 'not_verified'

export type StudentPdfInspectionStatus =
  | 'passed'
  | 'warning'
  | 'blocking'
  | 'not_checked'

export type StudentPdfInspectionCheckId =
  | 'page_count'
  | 'extractable_text'
  | 'short_last_page'
  | 'key_text'
  | 'glyphs'
  | 'provenance'

export type StudentPdfInspectionCode =
  | 'pages_measured'
  | 'text_extracted'
  | 'no_extractable_text'
  | 'short_last_page'
  | 'no_short_last_page'
  | 'single_page'
  | 'geometry_not_supported'
  | 'key_text_retained'
  | 'key_text_missing'
  | 'no_expected_keys'
  | 'glyph_review_required'
  | 'provenance_review_required'
  | 'inspection_partial'
  | 'inspection_unavailable'
  | 'inspection_limit'

export interface StudentPdfInspectionCheck {
  id: StudentPdfInspectionCheckId
  status: StudentPdfInspectionStatus
  code: StudentPdfInspectionCode
  pages?: number[]
  fields?: string[]
  count?: number
}

/** Mirrors the bounded PDF inspection wire contract, not extracted resume text. */
export interface StudentPdfInspection {
  schemaVersion: 1
  inspectionVersion: 'pdf-text-v1'
  revision: number
  template: StudentResumeTemplate
  pdfSha256: string
  coverage: 'complete' | 'partial' | 'not_checked'
  actualPages?: number
  pages?: Array<{
    page: number
    textRows: number
    textBandCoverage: number
    textChars: number
  }>
  checks: StudentPdfInspectionCheck[]
}

export interface StudentResumePdf {
  blob: Blob
  revision: number
  template: StudentResumeTemplate
  sha256: string
  filename: string
  /** Optional so older API adapters remain compatible; new transport always sets it. */
  integrity?: StudentPdfIntegrity
  /** Accepted only after verifying actual bytes and the complete binding tuple. */
  inspection?: StudentPdfInspection
}

export type StudentInterviewCollection =
  | 'basics'
  | 'education'
  | 'internships'
  | 'projects'
  | 'campusActivities'
  | 'awards'
  | 'skills'

export interface StudentResumeInterviewMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
}

export interface StudentResumeInterviewRequest {
  /** Free-form messages use agent; omitted/collect preserve the legacy interview contract. */
  intent?: 'collect' | 'compose' | 'agent'
  /** Claims an existing server-owned continuation using its stable requestId. */
  continuationId?: string
  requestId: string
  draftRevision: number
  currentDraft: StudentResumeDraft
  message: string
  recentHistory: StudentResumeInterviewMessage[]
}

export interface StudentResumeInterviewCandidate {
  proposalId: string
  collection: StudentInterviewCollection
  entryId: string
  isNewEntry: boolean
  fields: Array<
    | {
        operation?: undefined
        field: string
        value: string
        source: { messageId: string; quote: string }
      }
    | {
        operation: 'clear'
        field: 'description'
        value: ''
        source: { messageId: string; quote: string }
      }
  >
}

export interface StudentResumeInterviewQuestion {
  collection: StudentInterviewCollection
  field: string
  question: string
  reason: string
  optional: boolean
  canSkip: true
}

export interface StudentResumeInterviewResponse {
  mode: 'model' | 'guided'
  requestId: string
  draftRevision: number
  /** Server-owned origin of the returned candidates; absent on legacy responses. */
  candidateOperation?: 'collect_facts' | 'compose_resume'
  reply: string
  candidates: StudentResumeInterviewCandidate[]
  nextQuestion: StudentResumeInterviewQuestion | null
  status: 'continue' | 'complete' | 'skipped'
  warnings: string[]
  /** Present after free-form document upload; extraction remains reviewable. */
  materials?: StudentResumeMaterialResult[]
  /** Executed tool results only; never hidden reasoning or simulated progress. */
  agent?: StudentResumeAgentResult
}

export interface StudentResumeAgentResult {
  status:
    | 'completed'
    | 'needs_input'
    | 'needs_review'
    | 'limited'
    | 'cancelled'
    | 'outcome_unknown'
    | 'failed'
  steps: Array<{
    id: string
    tool:
      | 'read_resume'
      | 'assess_resume'
      | 'collect_facts'
      | 'compose_resume'
      | 'recommend_style'
    status: 'succeeded' | 'reused' | 'failed'
    summary: string
  }>
  styleRecommendation?: { template: StudentResumeTemplate; reason: string }
  usage?: {
    modelCalls: number
    toolCalls: number
    totalTokens: number
    durationMs: number
  }
  error?: { code: string }
}

export interface StudentResumeMaterialRequest {
  requestId: string
  draftRevision: number
  message: string
  recentHistory: StudentResumeInterviewMessage[]
}

export interface StudentResumeMaterialResult {
  id: string
  filename: string
  mediaType: string
  status: 'ready' | 'needs_text' | 'failed'
  code?: string
  message?: string
}

/** Owner-scoped read projection; clients cannot write assistant or tool results. */
export interface StudentResumeTaskView {
  taskId: string
  revision: number
  draftRevision: number
  draftFingerprint: string
  goal: string
  history: StudentResumeInterviewMessage[]
  response: StudentResumeInterviewResponse | null
  continuation?: StudentResumeContinuation | null
  status:
    | 'idle'
    | 'running'
    | 'needs_input'
    | 'needs_review'
    | 'completed'
    | 'interrupted'
    | 'stale'
  materials: Array<{
    id: string
    filename: string
    mediaType: string
    requiresReupload: boolean
    characterCount: number
  }>
  stale: boolean
  createdAt: string
  updatedAt: string
}
