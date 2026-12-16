/**
 * MIT License
 *
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

import { type Resume, ResumeSchema } from '@yamlresume/core'
import { z } from 'zod'

import {
  JobRequirementSchema,
  type LlmClient,
  TailorPreferencesSchema,
} from '@/contracts'

/**
 * Only user-visible career state is stored in a session. Model prompts,
 * completions and internal reasoning are deliberately excluded.
 */
export const AssistantSessionStatusSchema = z.enum(['active', 'stopped'])
export type AssistantSessionStatus = z.infer<
  typeof AssistantSessionStatusSchema
>

export const AssistantConversationMessageSchema = z.strictObject({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(4_000),
})
export type AssistantConversationMessage = z.infer<
  typeof AssistantConversationMessageSchema
>

export const AssistantToolSchema = z.enum([
  'analyze_job',
  'match_resume',
  'prepare_interview',
  'tailor_resume',
  'review_interview_answer',
  'run_reference',
])
export type AssistantTool = z.infer<typeof AssistantToolSchema>
export const MODEL_SELECTABLE_ASSISTANT_TOOLS = [
  'analyze_job',
  'match_resume',
  'prepare_interview',
  'tailor_resume',
] as const
export type ModelSelectableAssistantTool =
  (typeof MODEL_SELECTABLE_ASSISTANT_TOOLS)[number]

export const AssistantEvidenceSchema = z.strictObject({
  id: z.string().min(1).max(256),
  path: z.string().min(1).max(512),
  section: z.string().max(128),
  text: z.string().max(1_200),
})

export const AssistantMatchReportSchema = z.strictObject({
  score: z.number().min(0).max(1),
  matchedRequirements: z
    .array(
      z.strictObject({
        requirementId: z.string().min(1).max(128),
        requirement: z.string().min(1).max(300),
        status: z.enum(['matched', 'partial']),
        evidenceIds: z.array(z.string().min(1).max(256)).max(2),
        rationale: z.string().max(500),
      })
    )
    .max(60),
  missingRequirements: z
    .array(
      z.strictObject({
        requirementId: z.string().min(1).max(128),
        requirement: z.string().min(1).max(300),
        status: z.literal('missing'),
        evidenceIds: z.array(z.string().min(1).max(256)).max(2),
        rationale: z.string().max(500),
      })
    )
    .max(60),
  selectedEvidenceIds: z.array(z.string().min(1).max(256)).max(120),
})

const AgentRunStatusSchema = z.enum([
  'queued',
  'ingesting_inputs',
  'normalizing_candidate',
  'needs_input',
  'analyzing_jd',
  'matching_evidence',
  'drafting',
  'validating',
  'rendering',
  'completed',
  'failed',
])

/** Bound model output before it is shown to a user or stored in a turn. */
export const AssistantJobSpecSchema = z.strictObject({
  targetTitle: z.string().trim().min(1).max(200),
  seniority: z.enum(['intern', 'junior', 'mid', 'senior', 'lead', 'unknown']),
  company: z.string().max(200).optional(),
  summary: z.string().trim().min(1).max(2_000),
  requirements: z
    .array(
      JobRequirementSchema.extend({
        id: z.string().min(1).max(128),
        text: z.string().trim().min(1).max(300),
        keywords: z.array(z.string().trim().min(1).max(80)).max(12),
      }).strict()
    )
    .max(60),
  keywords: z.array(z.string().trim().min(1).max(80)).max(60),
})

export const AssistantStructuredOutputSummarySchema = z.strictObject({
  modelCalls: z.number().int().min(1).max(2),
  repairAttempts: z.number().int().min(0).max(1),
  normalizedOutput: z.boolean(),
  repairIssues: z
    .array(
      z.strictObject({
        path: z.string().max(512),
        code: z.string().max(128),
      })
    )
    .max(20),
})

export const AssistantTurnStatusSchema = z.enum([
  'running',
  'awaiting_confirmation',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
  'outcome_unknown',
])
export type AssistantTurnStatus = z.infer<typeof AssistantTurnStatusSchema>

export const AssistantToolQuestionSchema = z.strictObject({
  id: z.string().min(1).max(128),
  question: z.string().trim().min(1).max(800),
  requirementId: z.string().min(1).max(128),
  evidenceIds: z.array(z.string().min(1).max(256)).max(20),
  sourceLabel: z.enum(['resume_evidence', 'job_requirement_without_evidence']),
})
export type AssistantToolQuestion = z.infer<typeof AssistantToolQuestionSchema>

export const AssistantRunReferenceSchema = z.strictObject({
  kind: z.literal('run_reference'),
  runId: z.string().min(1).max(128),
  runStatus: AgentRunStatusSchema,
  createdAt: z.string().datetime(),
  jobRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  resumeId: z.string().min(1).max(128),
  resumeRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
})

export const AssistantTailorProposalSchema = z.strictObject({
  kind: z.literal('tailor_proposal'),
  action: z.literal('generate_tailored_resume'),
  jobTitle: z.string().min(1).max(200),
  summary: z.string().trim().min(1).max(1_000),
  jobRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  resumeId: z.string().min(1).max(128),
  resumeRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  preferences: TailorPreferencesSchema,
})

export const AssistantInterviewDimensionSchema = z.strictObject({
  dimension: z.enum(['relevance', 'structure', 'specificity', 'evidence']),
  status: z.enum(['clear', 'partial', 'missing']),
  feedback: z.string().trim().min(1).max(800),
  /** Every quote is validated against the submitted answer before storage. */
  answerQuotes: z.array(z.string().trim().min(1).max(300)).max(3),
  evidenceIds: z.array(z.string().min(1).max(256)).max(10),
})
export type AssistantInterviewDimension = z.infer<
  typeof AssistantInterviewDimensionSchema
>

export const AssistantInterviewAnswerSubmissionSchema = z.strictObject({
  sourceTurnId: z.string().min(1).max(128),
  questionId: z.string().min(1).max(128),
})
export type AssistantInterviewAnswerSubmission = z.infer<
  typeof AssistantInterviewAnswerSubmissionSchema
>

export const AssistantTurnPracticeSchema = z.strictObject({
  sourceTurnId: z.string().min(1).max(128),
  questionId: z.string().min(1).max(128),
  questionText: z.string().trim().min(1).max(800),
  sourceJobRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  sourceResumeId: z.string().min(1).max(128),
  sourceResumeRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  previousAttemptTurnId: z.string().min(1).max(128).optional(),
})
export type AssistantTurnPractice = z.infer<typeof AssistantTurnPracticeSchema>

export const AssistantPreviousInterviewAttemptSchema = z.strictObject({
  turnId: z.string().min(1).max(128),
  answer: z.string().trim().min(1).max(4_000),
  dimensions: z
    .array(
      z.strictObject({
        dimension: AssistantInterviewDimensionSchema.shape.dimension,
        status: AssistantInterviewDimensionSchema.shape.status,
      })
    )
    .max(4),
})
export type AssistantPreviousInterviewAttempt = z.infer<
  typeof AssistantPreviousInterviewAttemptSchema
>

/** Internal, server-resolved context. Never accept this object from the client. */
export const AssistantInterviewPracticeContextSchema = z
  .strictObject({
    sourceTurnId: z.string().min(1).max(128),
    sourceJobRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    sourceResumeId: z.string().min(1).max(128),
    sourceResumeRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    question: AssistantToolQuestionSchema,
    sourceRequirement: z.strictObject({
      requirementId: z.string().min(1).max(128),
      text: z.string().trim().min(1).max(300),
      sourceLabel: z.literal('saved_job_description'),
    }),
    evidence: z.array(AssistantEvidenceSchema).max(20),
    previousAttempt: AssistantPreviousInterviewAttemptSchema.optional(),
  })
  .superRefine((context, issue) => {
    if (
      context.question.requirementId !== context.sourceRequirement.requirementId
    ) {
      issue.addIssue({
        code: 'custom',
        path: ['sourceRequirement', 'requirementId'],
        message: 'The source requirement must belong to the selected question.',
      })
    }
    const evidenceIds = new Set(context.evidence.map((entry) => entry.id))
    const questionEvidenceIds = new Set(context.question.evidenceIds)
    if (
      context.question.evidenceIds.some((id) => !evidenceIds.has(id)) ||
      context.evidence.some((entry) => !questionEvidenceIds.has(entry.id))
    ) {
      issue.addIssue({
        code: 'custom',
        path: ['evidence'],
        message:
          'Only evidence IDs from the selected question may be passed to a review.',
      })
    }
    if (
      context.question.sourceLabel === 'resume_evidence' &&
      context.question.evidenceIds.length === 0
    ) {
      issue.addIssue({
        code: 'custom',
        path: ['question', 'evidenceIds'],
        message:
          'A resume-evidence question requires at least one evidence reference.',
      })
    }
  })
export type AssistantInterviewPracticeContext = z.infer<
  typeof AssistantInterviewPracticeContextSchema
>

export const AssistantInterviewFeedbackDimensionSchema =
  AssistantInterviewDimensionSchema

export const AssistantInterviewFeedbackSchema = z.strictObject({
  kind: z.literal('interview_feedback'),
  sourceTurnId: z.string().min(1).max(128),
  questionId: z.string().min(1).max(128),
  questionText: z.string().trim().min(1).max(800),
  sourceJobRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  sourceResumeId: z.string().min(1).max(128),
  sourceResumeRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  sourceRequirement: z.strictObject({
    requirementId: z.string().min(1).max(128),
    text: z.string().trim().min(1).max(300),
    sourceLabel: z.literal('saved_job_description'),
  }),
  evidence: z.array(AssistantEvidenceSchema).max(20),
  summary: z.string().trim().min(1).max(1_200),
  dimensions: z.array(AssistantInterviewFeedbackDimensionSchema).length(4),
  improvements: z.array(z.string().trim().min(1).max(500)).max(3),
  followUps: z.array(z.string().trim().min(1).max(500)).max(2),
  claimsToVerify: z
    .array(
      z.strictObject({
        quote: z.string().trim().min(1).max(300),
        reason: z.string().trim().min(1).max(500),
      })
    )
    .max(12),
  previousAttemptTurnId: z.string().min(1).max(128).optional(),
})
export type AssistantInterviewFeedback = z.infer<
  typeof AssistantInterviewFeedbackSchema
>

export const AssistantToolResultSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('job_analysis'),
    jobSpec: AssistantJobSpecSchema,
    structuredOutput: AssistantStructuredOutputSummarySchema.optional(),
  }),
  z.strictObject({
    kind: z.literal('resume_match'),
    jobSpec: AssistantJobSpecSchema,
    matchReport: AssistantMatchReportSchema,
    evidence: z.array(AssistantEvidenceSchema).max(120),
    structuredOutput: AssistantStructuredOutputSummarySchema.optional(),
  }),
  z.strictObject({
    kind: z.literal('interview_preparation'),
    questions: z.array(AssistantToolQuestionSchema).min(1).max(6),
    sourceRequirements: z
      .array(
        z.strictObject({
          requirementId: z.string().min(1).max(128),
          text: z.string().min(1).max(300),
          sourceLabel: z.literal('saved_job_description'),
        })
      )
      .min(1)
      .max(6),
    evidence: z.array(AssistantEvidenceSchema).max(120),
  }),
  AssistantInterviewFeedbackSchema,
  AssistantTailorProposalSchema,
  AssistantRunReferenceSchema,
])
export type AssistantToolResult = z.infer<typeof AssistantToolResultSchema>

export const AssistantStepStatusSchema = z.enum([
  'running',
  'succeeded',
  'awaiting_confirmation',
  'failed',
])
export type AssistantStepStatus = z.infer<typeof AssistantStepStatusSchema>

export const AssistantStepSchema = z.strictObject({
  id: z.string().min(1).max(128),
  tool: AssistantToolSchema,
  status: AssistantStepStatusSchema,
  summary: z.string().trim().min(1).max(1_000),
  result: AssistantToolResultSchema.optional(),
  error: z
    .strictObject({
      code: z.string().min(1).max(128),
      message: z.string().trim().min(1).max(500),
    })
    .optional(),
})
export type AssistantStep = z.infer<typeof AssistantStepSchema>

export const AssistantPriorObservationSchema = z
  .strictObject({
    jobId: z.string().min(1).max(128),
    jobRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    resumeId: z.string().min(1).max(128).optional(),
    resumeRevision: z
      .number()
      .int()
      .min(1)
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
    step: AssistantStepSchema,
  })
  .superRefine((observation, context) => {
    const { step } = observation
    if (step.status !== 'succeeded') {
      context.addIssue({
        code: 'custom',
        path: ['step', 'status'],
        message: 'Only completed read-only tool observations may be reused.',
      })
    }
    if (
      step.tool !== 'analyze_job' &&
      step.tool !== 'match_resume' &&
      step.tool !== 'prepare_interview'
    ) {
      context.addIssue({
        code: 'custom',
        path: ['step', 'tool'],
        message: 'Only read-only job-assistant results may be reused.',
      })
    }
    if (step.tool === 'analyze_job' && step.result?.kind !== 'job_analysis') {
      context.addIssue({
        code: 'custom',
        path: ['step', 'result'],
        message: 'A completed job-analysis observation requires a JobSpec.',
      })
    }
    if (
      (step.tool === 'match_resume' || step.tool === 'prepare_interview') &&
      (!observation.resumeId ||
        !observation.resumeRevision ||
        step.result?.kind !==
          (step.tool === 'match_resume'
            ? 'resume_match'
            : 'interview_preparation'))
    ) {
      context.addIssue({
        code: 'custom',
        path: ['resumeId'],
        message:
          'A candidate-dependent observation requires its pinned resume.',
      })
    }
  })
export type AssistantPriorObservation = z.infer<
  typeof AssistantPriorObservationSchema
>

export const AssistantTurnUsageSchema = z.strictObject({
  modelCalls: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  durationMs: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  transportAttempts: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  provider: z.string().min(1).max(80).optional(),
  model: z.string().min(1).max(128).optional(),
  inputTokens: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  outputTokens: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
})
export type AssistantTurnUsage = z.infer<typeof AssistantTurnUsageSchema>

export const AssistantTurnErrorSchema = z.strictObject({
  code: z.string().min(1).max(128),
  message: z.string().trim().min(1).max(500),
})
export type AssistantTurnError = z.infer<typeof AssistantTurnErrorSchema>

export const AssistantTurnSchema = z.strictObject({
  id: z.string().min(1).max(128),
  idempotencyKey: z.string().min(8).max(128),
  message: z.string().trim().min(1).max(4_000),
  reply: z.string().trim().min(1).max(4_000),
  needsInput: z.boolean(),
  practice: AssistantTurnPracticeSchema.optional(),
  status: AssistantTurnStatusSchema,
  mode: z.enum(['model', 'offline']),
  steps: z.array(AssistantStepSchema).max(4),
  jobRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  resumeId: z.string().min(1).max(128).optional(),
  resumeRevision: z
    .number()
    .int()
    .min(1)
    .max(Number.MAX_SAFE_INTEGER)
    .optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  error: AssistantTurnErrorSchema.optional(),
  usage: AssistantTurnUsageSchema,
})
export type AssistantTurn = z.infer<typeof AssistantTurnSchema>

export const AssistantSessionSchema = z.strictObject({
  id: z.string().min(1).max(128),
  jobId: z.string().min(1).max(128),
  status: AssistantSessionStatusSchema,
  revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  turns: z.array(AssistantTurnSchema).max(50),
})
export type AssistantSession = z.infer<typeof AssistantSessionSchema>

export const AssistantSessionResponseSchema = z.strictObject({
  session: AssistantSessionSchema.nullable(),
})
export type AssistantSessionResponse = z.infer<
  typeof AssistantSessionResponseSchema
>

export const AssistantDecisionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('final'),
    reply: z.string().trim().min(1).max(4_000),
  }),
  z.strictObject({
    kind: z.literal('clarify'),
    reply: z.string().trim().min(1).max(4_000),
    missing: z.array(z.string().trim().min(1).max(240)).max(6).optional(),
  }),
  z.strictObject({
    kind: z.literal('tool'),
    tool: z.enum(MODEL_SELECTABLE_ASSISTANT_TOOLS),
    purpose: z.string().trim().min(1).max(240),
  }),
])
export type AssistantDecision = z.infer<typeof AssistantDecisionSchema>

export const AssistantJobContextSchema = z.strictObject({
  id: z.string().min(1).max(128),
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  title: z.string().trim().min(1).max(200),
  company: z.string().max(200),
  jobDescription: z.string().max(30_000),
  sourceUrl: z.string().max(2_048).optional(),
})
export type AssistantJobContext = z.infer<typeof AssistantJobContextSchema>

export const AssistantResumeContextSchema = z.strictObject({
  id: z.string().min(1).max(128),
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  resume: z.custom<Resume>((value) => {
    return ResumeSchema.safeParse(value).success
  }),
})
export type AssistantResumeContext = z.infer<
  typeof AssistantResumeContextSchema
>

export const AssistantTurnInputSchema = z.strictObject({
  id: z.string().min(1).max(128),
  idempotencyKey: z.string().min(8).max(128),
  message: z.string().trim().min(1).max(4_000),
  /** Server resolves this from a successful turn in the same owner/job session. */
  interviewPractice: AssistantInterviewPracticeContextSchema.optional(),
  history: z.array(AssistantConversationMessageSchema).max(10).default([]),
  /** Derived by the server from this session; never accept it from the client. */
  priorObservations: z
    .array(AssistantPriorObservationSchema)
    .max(4)
    .default([]),
  job: AssistantJobContextSchema,
  resume: AssistantResumeContextSchema.optional(),
  preferences: TailorPreferencesSchema.optional(),
  resumeTurn: z
    .strictObject({ steps: z.array(AssistantStepSchema).max(4) })
    .optional(),
})
export type AssistantTurnInput = z.input<typeof AssistantTurnInputSchema>
export type AssistantTurnInputData = z.infer<typeof AssistantTurnInputSchema>

export const AssistantTurnEventInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('step_started'),
    step: AssistantStepSchema,
  }),
  z.strictObject({
    kind: z.literal('step_completed'),
    step: AssistantStepSchema,
  }),
  z.strictObject({
    kind: z.literal('step_waiting_confirmation'),
    step: AssistantStepSchema,
  }),
  z.strictObject({ kind: z.literal('step_failed'), step: AssistantStepSchema }),
  z.strictObject({
    kind: z.literal('turn_awaiting_confirmation'),
    reply: z.string().min(1).max(4_000),
    stepId: z.string().min(1).max(128),
  }),
  z.strictObject({
    kind: z.literal('turn_completed'),
    reply: z.string().min(1).max(4_000),
    needsInput: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal('turn_failed'),
    status: z.enum(['failed', 'cancelled', 'outcome_unknown']),
    error: AssistantTurnErrorSchema,
  }),
])
export type AssistantTurnEventInput = z.infer<
  typeof AssistantTurnEventInputSchema
>

export const AssistantTurnEventSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('step_started'),
    step: AssistantStepSchema,
    usage: AssistantTurnUsageSchema,
  }),
  z.strictObject({
    kind: z.literal('step_completed'),
    step: AssistantStepSchema,
    usage: AssistantTurnUsageSchema,
  }),
  z.strictObject({
    kind: z.literal('step_waiting_confirmation'),
    step: AssistantStepSchema,
    usage: AssistantTurnUsageSchema,
  }),
  z.strictObject({
    kind: z.literal('step_failed'),
    step: AssistantStepSchema,
    usage: AssistantTurnUsageSchema,
  }),
  z.strictObject({
    kind: z.literal('turn_awaiting_confirmation'),
    reply: z.string().min(1).max(4_000),
    stepId: z.string().min(1).max(128),
    usage: AssistantTurnUsageSchema,
  }),
  z.strictObject({
    kind: z.literal('turn_completed'),
    reply: z.string().min(1).max(4_000),
    needsInput: z.boolean(),
    usage: AssistantTurnUsageSchema,
  }),
  z.strictObject({
    kind: z.literal('turn_failed'),
    status: z.enum(['failed', 'cancelled', 'outcome_unknown']),
    error: AssistantTurnErrorSchema,
    usage: AssistantTurnUsageSchema,
  }),
])
export type AssistantTurnEvent = z.infer<typeof AssistantTurnEventSchema>

export interface AssistantTurnOptions {
  llm: LlmClient
  mode: 'model' | 'offline'
  signal?: AbortSignal
  now?: () => Date
  onProgress?: (event: AssistantTurnEvent) => Promise<void>
  limits?: {
    maxTools?: number
    maxDecisions?: number
    maxModelCalls?: number
    maxTokens?: number
    timeoutMs?: number
  }
}
