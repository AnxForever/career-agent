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

export {
  CAREER_ASSISTANT_DECISION_SCHEMA_NAME,
  CAREER_ASSISTANT_MAX_CALL_DURATION_MS,
  CAREER_ASSISTANT_MAX_DECISIONS,
  CAREER_ASSISTANT_MAX_DURATION_MS,
  CAREER_ASSISTANT_MAX_MODEL_CALLS,
  CAREER_ASSISTANT_MAX_TOOL_CALLS,
  CAREER_ASSISTANT_MAX_TOTAL_TOKENS,
  CareerAssistantRuntimeSchemas,
  createOfflineAssistantLlm,
  runAssistantTurn,
} from './assistant/agent'
export type {
  AssistantConversationMessage,
  AssistantDecision,
  AssistantInterviewAnswerSubmission,
  AssistantInterviewDimension,
  AssistantInterviewFeedback,
  AssistantInterviewPracticeContext,
  AssistantJobContext,
  AssistantPreviousInterviewAttempt,
  AssistantPriorObservation,
  AssistantResumeContext,
  AssistantSession,
  AssistantSessionResponse,
  AssistantSessionStatus,
  AssistantStep,
  AssistantStepStatus,
  AssistantTool,
  AssistantToolQuestion,
  AssistantToolResult,
  AssistantTurn,
  AssistantTurnError,
  AssistantTurnEvent,
  AssistantTurnEventInput,
  AssistantTurnInput,
  AssistantTurnInputData,
  AssistantTurnOptions,
  AssistantTurnPractice,
  AssistantTurnStatus,
  AssistantTurnUsage,
  ModelSelectableAssistantTool,
} from './assistant/contracts'
export {
  AssistantConversationMessageSchema,
  AssistantDecisionSchema,
  AssistantEvidenceSchema,
  AssistantInterviewAnswerSubmissionSchema,
  AssistantInterviewDimensionSchema,
  AssistantInterviewFeedbackDimensionSchema,
  AssistantInterviewFeedbackSchema,
  AssistantInterviewPracticeContextSchema,
  AssistantJobContextSchema,
  AssistantJobSpecSchema,
  AssistantMatchReportSchema,
  AssistantPreviousInterviewAttemptSchema,
  AssistantPriorObservationSchema,
  AssistantResumeContextSchema,
  AssistantRunReferenceSchema,
  AssistantSessionResponseSchema,
  AssistantSessionSchema,
  AssistantSessionStatusSchema,
  AssistantStepSchema,
  AssistantStepStatusSchema,
  AssistantTailorProposalSchema,
  AssistantToolQuestionSchema,
  AssistantToolResultSchema,
  AssistantToolSchema,
  AssistantTurnErrorSchema,
  AssistantTurnEventInputSchema,
  AssistantTurnEventSchema,
  AssistantTurnInputSchema,
  AssistantTurnPracticeSchema,
  AssistantTurnSchema,
  AssistantTurnStatusSchema,
  AssistantTurnUsageSchema,
  MODEL_SELECTABLE_ASSISTANT_TOOLS,
} from './assistant/contracts'
export type {
  AgentRunFailure,
  AgentRunStatus,
  AgentTraceEvent,
  CandidateInput,
  CandidateInputData,
  CandidateNormalizationResult,
  ChatMessage,
  ChatRequest,
  ChatResponse,
  DraftResponse,
  Evidence,
  ExtractedArtifact,
  ExtractedArtifactKind,
  FollowUpQuestion,
  InputBundle,
  InputFile,
  InteractionAnswer,
  InteractionChoiceOption,
  InteractionConfirmControl,
  InteractionControl,
  InteractionDateControl,
  InteractionDateRangeControl,
  InteractionFileControl,
  InteractionFileReference,
  InteractionMultiChoiceControl,
  InteractionNumberControl,
  InteractionRequest,
  InteractionSingleChoiceControl,
  InteractionTextareaControl,
  InteractionTextControl,
  InteractionUrlControl,
  JobRequirement,
  JobSpec,
  JsonCompletionRequest,
  LlmCallOptions,
  LlmClient,
  LlmImageAttachment,
  MatchReport,
  MatchStatus,
  MaterialDecision,
  QualityReport,
  QualityWarning,
  RenderedResume,
  RequirementMatch,
  ResumeAgentRun,
  ResumeChange,
  ResumeChangeType,
  ResumeDiff,
  ResumeTailoringCheckpoint,
  StructuredOutputTelemetry,
  TailorPreferences,
  TailorResumeRequest,
  TailorResumeRequestData,
  TailorResumeResult,
} from './contracts'
export {
  CandidateArtifactExtractionResponseSchema,
  CandidateInputSchema,
  CandidateNormalizationResponseSchema,
  ChatMessageSchema,
  ChatRequestSchema,
  ChatResponseSchema,
  DraftResponseSchema,
  FollowUpQuestionSchema,
  InteractionAnswerSchema,
  InteractionChoiceOptionSchema,
  InteractionControlSchema,
  InteractionRequestSchema,
  JobRequirementSchema,
  JobSpecSchema,
  TailorPreferencesSchema,
  TailorResumeRequestSchema,
} from './contracts'
export type {
  EvalCampaignAggregate,
  EvalCampaignConfiguration,
  EvalCampaignConfigurationData,
  EvalCampaignReport,
} from './evaluation/campaign'
export {
  EvalCampaignConfigurationSchema,
  runEvaluationCampaign,
} from './evaluation/campaign'
export type {
  EvalAssertionCode,
  EvalAssertionResult,
  EvalCase,
  EvalCaseData,
  EvalCaseProvenance,
  EvalCaseResult,
  EvalDataset,
  EvalExecute,
  EvalExecutionDiagnostic,
  EvalExecutionResult,
  EvalExpectations,
  EvalFailureCode,
  EvalReport,
} from './evaluation/contracts'
export {
  EvalCaseProvenanceSchema,
  EvalCaseSchema,
  EvalDatasetSchema,
  EvalExecutionResultSchema,
  EvalExpectationsSchema,
} from './evaluation/contracts'
export { paraphraseHeavyDevelopmentCases } from './evaluation/fixtures/paraphrase-heavy'
export { publicJobDerivedDevelopmentCases } from './evaluation/fixtures/public-job-derived'
export { retrievalParaphraseCases } from './evaluation/fixtures/retrieval-paraphrase'
export type {
  ResumeHumanReview,
  ResumeHumanReviewAgreementMetric,
  ResumeHumanReviewBatch,
  ResumeHumanReviewCaseVariantAggregate,
  ResumeHumanReviewDimension,
  ResumeHumanReviewIssueCode,
  ResumeHumanReviewPairwiseExactAgreement,
  ResumeHumanReviewRating,
  ResumeHumanReviewRatingCounts,
  ResumeHumanReviewRecommendation,
  ResumeHumanReviewRecommendationCounts,
  ResumeHumanReviewReport,
} from './evaluation/human-review'
export {
  RESUME_HUMAN_REVIEW_DIMENSIONS,
  RESUME_HUMAN_REVIEW_RUBRIC_REVISION,
  ResumeHumanReviewBatchSchema,
  ResumeHumanReviewIssueCodeSchema,
  ResumeHumanReviewRatingSchema,
  ResumeHumanReviewRecommendationSchema,
  ResumeHumanReviewSchema,
  resumeHumanReviewRubricV1,
  summarizeResumeHumanReviews,
} from './evaluation/human-review'
export type {
  RetrievalCase,
  RetrievalCaseData,
  RetrievalCaseResult,
  RetrievalMatcher,
  RetrievalMetrics,
  RetrievalReport,
} from './evaluation/retrieval'
export {
  evaluateRetrieval,
  hybridRetrievalMatcher,
  lexicalRetrievalMatcher,
  RetrievalCaseSchema,
  RetrievalDatasetSchema,
} from './evaluation/retrieval'
export { runEvaluation } from './evaluation/runner'
export type { ArtifactInputErrorCode } from './input/artifacts'
export {
  ArtifactInputError,
  extractArtifact,
  extractArtifacts,
} from './input/artifacts'
export { artifactEvidence, normalizeCandidateInput } from './input/candidate'
export type {
  CandidateMaterial,
  MaterialConflict,
  MaterialConflictValue,
  MaterialMergeResult,
} from './input/conflicts'
export {
  ENTRY_SCOPED_CONFLICT_ID_PREFIX,
  MATERIAL_CONFLICT_ID_PREFIX,
  materialConflictId,
  materialConflictQuestionId,
  materialConflictQuestions,
  mergeCandidateMaterials,
} from './input/conflicts'
export type { IntraFileConflictReport } from './input/intra-file-conflicts'
export { intraFileConflictQuestions } from './input/intra-file-conflicts'
export {
  canonicalEntryScope,
  canonicalQuestionField,
  ENTRY_SCOPED_QUESTION_ID_PREFIX,
  isEntryScopedAnswerId,
  isEntryScopedQuestionId,
  isReusableAnswerId,
  isStableQuestionId,
  MODEL_QUESTION_ID_PREFIX,
  modelQuestionId,
} from './input/question-ids'
export { createOfflineLlmClient } from './llm/offline'
export type { OpenAICompatibleConfig } from './llm/openai-compatible'
export {
  createOpenAICompatibleClientFromEnv,
  LlmConfigurationError,
  LlmRequestError,
  OpenAICompatibleClient,
} from './llm/openai-compatible'
export type {
  StructuredOutputIssueSummary,
  StructuredOutputResult,
  StructuredOutputSpec,
} from './llm/structured-output'
export {
  completeStructuredOutput,
  StructuredOutputValidationError,
} from './llm/structured-output'
export type { RequirementEvidenceHint } from './prompts'
export {
  DefaultPdfCompiler,
  renderResumeVariant,
  resumeToDocx,
} from './rendering/artifacts'
export type {
  PdfInspectionKey,
  PdfInspectionMeasurement,
} from './rendering/pdf-inspection-measure'
export type { PdfInspectorOptions } from './rendering/pdf-inspector'
export { PdfInspector } from './rendering/pdf-inspector'
export type { ReactivePdfCompilerOptions } from './rendering/reactive-pdf-compiler'
export { ReactivePdfCompiler } from './rendering/reactive-pdf-compiler'
export type { ReactiveResumeRenderInput } from './rendering/reactive-resume-input'
export { prepareReactiveResumeInput } from './rendering/reactive-resume-input'
export {
  applyStylePreset,
  getStylePreset,
  resolveStyleIDs,
  STYLE_PRESETS,
} from './rendering/styles'
export type {
  EmbeddingClient,
  HashEmbeddingOptions,
} from './retrieval/embeddings'
export {
  cosineSimilarity,
  createHashEmbeddingClient,
} from './retrieval/embeddings'
export type {
  HybridMatchOptions,
  HybridMatchReport,
  SemanticAcceptance,
  SemanticAcceptanceSummary,
  SemanticMatch,
  SemanticMatchSummary,
} from './retrieval/hybrid'
export {
  buildHybridMatchReport,
  DEFAULT_BACKGROUND_SENTENCES,
  DEFAULT_SEMANTIC_ACCEPTANCE,
  DEFAULT_SEMANTIC_MARGIN,
  DEFAULT_SEMANTIC_TOP_K,
} from './retrieval/hybrid'
export type { Passage, PassageOptions } from './retrieval/passages'
export { buildPassages } from './retrieval/passages'
export type { TransformersEmbeddingOptions } from './retrieval/transformers-embeddings'
export {
  createTransformersEmbeddingClient,
  DEFAULT_TRANSFORMERS_EMBEDDING_MODEL,
  EmbeddingModelUnavailableError,
} from './retrieval/transformers-embeddings'
export type {
  ParagraphRewriteErrorCode,
  ParagraphRewriteRequest,
  ParagraphRewriteSuggestion,
  ParagraphRewriteTarget,
} from './rewrite/paragraph'
export {
  MAX_REWRITE_DOCUMENT_LENGTH,
  MAX_REWRITE_EVIDENCE_ITEMS,
  MAX_REWRITE_EVIDENCE_TEXT_LENGTH,
  MAX_REWRITE_INSTRUCTION_LENGTH,
  MAX_REWRITE_PARAGRAPH_LENGTH,
  ParagraphRewriteError,
  ParagraphRewriteRequestSchema,
  ParagraphRewriteSuggestionSchema,
  parseParagraphRewriteTarget,
  suggestParagraphRewrite,
  validateParagraphRewriteRequest,
  validateParagraphRewriteSuggestion,
} from './rewrite/paragraph'
export type {
  StudentResumeAgentLimits,
  StudentResumeAgentOptions,
  StudentResumeAgentResponse,
  StudentResumeAgentTool,
  StudentResumeAgentTrace,
} from './student/agent'
export {
  runStudentResumeAgent,
  STUDENT_AGENT_LIMITS,
  StudentResumeAgentResponseSchema,
  StudentResumeAgentToolSchema,
  StudentResumeAgentTraceSchema,
} from './student/agent'
export type {
  StudentAwardDraft,
  StudentCampusActivityDraft,
  StudentEducationDraft,
  StudentInternshipDraft,
  StudentProjectDraft,
  StudentResumeBasicsDraft,
  StudentResumeDraft,
  StudentResumeTemplate,
  StudentSkillDraft,
} from './student/contracts'
export {
  createEmptyStudentResumeDraft,
  STUDENT_RESUME_DRAFT_SCHEMA_VERSION,
  STUDENT_RESUME_MAX_ENTRIES_PER_SECTION,
  STUDENT_RESUME_MAX_TEXT_LENGTH,
  StudentAwardDraftSchema,
  StudentCampusActivityDraftSchema,
  StudentEducationDraftSchema,
  StudentInternshipDraftSchema,
  StudentProjectDraftSchema,
  StudentResumeBasicsDraftSchema,
  StudentResumeDraftSchema,
  StudentResumeTemplateSchema,
  StudentSkillDraftSchema,
} from './student/contracts'
export type {
  StudentResumeConversionResult,
  StudentResumeIssue,
  StudentResumeIssueCode,
} from './student/document'
export {
  STUDENT_TEMPLATE_STYLE,
  toStudentResume,
} from './student/document'
export type {
  StudentInterviewCollection,
  StudentInterviewErrorCode,
  StudentResumeInterviewCandidate,
  StudentResumeInterviewMessage,
  StudentResumeInterviewOptions,
  StudentResumeInterviewQuestion,
  StudentResumeInterviewRequest,
  StudentResumeInterviewResponse,
  StudentResumeMaterialSource,
} from './student/interview'
export {
  createGuidedStudentResumeInterview,
  interviewStudentResume,
  STUDENT_INTERVIEW_MAX_CANDIDATES,
  STUDENT_INTERVIEW_MAX_CONTEXT_LENGTH,
  STUDENT_INTERVIEW_MAX_HISTORY_ITEMS,
  STUDENT_INTERVIEW_MAX_HISTORY_MESSAGE_LENGTH,
  STUDENT_INTERVIEW_MAX_MESSAGE_LENGTH,
  STUDENT_INTERVIEW_MAX_MODEL_CALLS,
  STUDENT_INTERVIEW_MAX_TOTAL_TOKENS,
  StudentInterviewCollectionSchema,
  StudentResumeInterviewCandidateSchema,
  StudentResumeInterviewError,
  StudentResumeInterviewMessageSchema,
  StudentResumeInterviewQuestionSchema,
  StudentResumeInterviewRequestSchema,
  StudentResumeInterviewResponseSchema,
  validateStudentResumeInterviewRequest,
} from './student/interview'
export type { PdfInspectionSummary } from './student/pdf-inspection'
export {
  buildPdfInspectionSummary,
  encodeInspectionHeader,
  getExpectedPdfKeys,
  PdfInspectionSummarySchema,
} from './student/pdf-inspection'
export type {
  ReactiveResumeStudentTemplate,
  StudentResumeTemplateMetadata,
} from './student/template-catalog'
export {
  getStudentResumeTemplateMetadata,
  isReactiveResumeStudentTemplate,
} from './student/template-catalog'
export { buildResumeDiff } from './transparency/diff'
export { buildQualityReport } from './transparency/quality'
export { buildEvidenceIndex } from './validation/evidence'
export type {
  AgentValidationStage,
  DraftValidationErrorCode,
  DraftValidationErrorOptions,
} from './validation/resume'
export {
  CandidateValidationError,
  DraftValidationError,
  parseCandidateResume,
  prepareDraftResume,
  validateNormalizationFacts,
} from './validation/resume'
export type {
  ResumeTailoringAgentOptions,
  ResumeTailoringRunOptions,
} from './workflow/agent'
export { ResumeTailoringAgent } from './workflow/agent'
export {
  applyInteractionAnswer,
  createInteractionRequests,
  InteractionValidationError,
  validateInteractionAnswer,
} from './workflow/interaction'
export type {
  ClaimedRunTask,
  ClaimRunTaskOptions,
  DeleteTerminalRunResult,
  DurableRunStore,
  ResumeAgentRunServiceOptions,
  RunAnswerErrorCode,
  RunStartConflictReason,
  RunStore,
  RunTask,
  RunTaskKind,
  StoredResumeAgentRun,
} from './workflow/run'
export {
  InMemoryRunStore,
  ResumeAgentRunService,
  RunAnswerError,
  RunStartConflictError,
} from './workflow/run'
export type {
  RunStoreErrorCode,
  SqliteRunStoreOptions,
} from './workflow/sqlite-run-store'
export {
  RunStoreError,
  SQLITE_RUN_STORE_SCHEMA_VERSION,
  SqliteRunStore,
} from './workflow/sqlite-run-store'
export type { ResumeVersion, ResumeVersionSummary } from './workflow/versions'
export {
  ResumeVersionError,
  ResumeVersionService,
  SaveResumeVersionSchema,
} from './workflow/versions'
