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

export type {
  LlmAdapter,
  LlmReply,
  LlmRequest,
  Message,
  ToolCall,
  ToolDefinition,
  ToolSpec,
} from './contracts'
export type { AgentErrorCode, AgentErrorScope } from './errors'
export { AgentError } from './errors'
export type {
  ApprovalDecision,
  ApprovalRecord,
  ApprovalRequest,
  ApprovalStatus,
  ApprovalStore,
  ApprovalSummary,
} from './harness/approval'
export {
  APPROVAL_RECORD_VERSION,
  APPROVAL_STATUSES,
  ApprovalGate,
  ApprovalPendingError,
  ApprovalRejectedError,
  approvalRequestId,
  FileApprovalStore,
} from './harness/approval'
export type { ResumeRunOptions, StartRunOptions } from './harness/run'
export { resumeRun, runWithCheckpoint } from './harness/run'
export type {
  HarnessStoreErrorCode,
  RunRecord,
  RunStatus,
  RunStore,
  RunSummary,
} from './harness/store'
export {
  FileRunStore,
  HarnessStoreError,
  RUN_RECORD_VERSION,
  RUN_STATUSES,
} from './harness/store'
export type {
  TelemetryEvent,
  TelemetryEventType,
  TelemetryFields,
  TelemetryRecorderOptions,
  TelemetryStore,
  TelemetryTimeline,
  TextProbe,
  ToolUsage,
} from './harness/telemetry'
export {
  attachAgentTelemetry,
  attachWorkflowTelemetry,
  DEFAULT_SAMPLE_RATE,
  FileTelemetryStore,
  MAX_TELEMETRY_TEXT,
  probeText,
  redactFields,
  redactText,
  replayTelemetry,
  TELEMETRY_VERSION,
  TelemetryRecorder,
  telemetryEventSchema,
} from './harness/telemetry'
export type {
  JsonValue,
  ResumeWorkflowOptions,
  StartWorkflowOptions,
  WorkflowDefinition,
  WorkflowEvent,
  WorkflowRecord,
  WorkflowStage,
  WorkflowStageContext,
  WorkflowStatus,
  WorkflowStore,
  WorkflowSummary,
} from './harness/workflow'
export {
  FileWorkflowStore,
  resumeWorkflow,
  runWorkflow,
  WORKFLOW_RECORD_VERSION,
  WORKFLOW_STATUSES,
} from './harness/workflow'
export type { OpenAICompatibleConfig } from './llm/openai-tools'
export {
  createAdapterFromEnv,
  OpenAIToolsAdapter,
} from './llm/openai-tools'
export type { ScriptedAdapter, ScriptedStep } from './llm/scripted'
export {
  createScriptedAdapter,
  final,
  toolStep,
} from './llm/scripted'
export type {
  AgentCheckpointState,
  AgentEvent,
  AgentOptions,
  AgentResult,
  AgentResumeState,
  AgentStopReason,
} from './loop'
export { DEFAULT_MAX_STEPS, DEFAULT_MAX_TOOL_CALLS, runAgent } from './loop'
export { DEFAULT_SYSTEM_PROMPT } from './prompt'
export type { Bm25Index, Bm25Options } from './rag/bm25'
export {
  createBm25Index,
  DEFAULT_TOP_K,
  tokenize,
} from './rag/bm25'
export type { ChunkOptions } from './rag/chunk'
export { chunkDocument } from './rag/chunk'
export type {
  CaseResult,
  RetrievalCase,
  RetrievalReport,
} from './rag/eval'
export {
  evaluateRetrieval,
  evaluateTokenOverlapBaseline,
  formatReport,
} from './rag/eval'
export type { KnowledgeChunk, RetrievalHit } from './rag/types'
export type { ChatSessionOptions } from './session'
export { ChatSession, DEFAULT_MAX_HISTORY_CHARS, trimHistory } from './session'
export type { InvokeOptions, ToolObservation } from './tools'
export {
  DEFAULT_MAX_OBSERVATION_CHARS,
  DEFAULT_TOOL_TIMEOUT_MS,
  ToolRegistry,
} from './tools'
export {
  calculateTool,
  clockTool,
  createReadTextFileTool,
} from './tools/builtin'
export type { SearchKnowledgeInput } from './tools/knowledge'
export {
  createSearchKnowledgeTool,
  formatHits,
} from './tools/knowledge'
