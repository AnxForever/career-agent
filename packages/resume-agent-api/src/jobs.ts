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
  type AgentRunStatus,
  TailorPreferencesSchema,
} from '@yamlresume/resume-agent'
import { z } from 'zod'

export const JOB_LIST_LIMIT = 200
export const JOB_DESCRIPTION_MAX_LENGTH = 30_000
export const JOB_NOTES_MAX_LENGTH = 5_000
export const JOB_SOURCE_URL_MAX_LENGTH = 2_048

export const JobStatusSchema = z.enum([
  'saved',
  'preparing',
  'applied',
  'interview',
  'offer',
  'rejected',
  'withdrawn',
])

const ISO_DATE_SCHEMA = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`)
    return (
      !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
    )
  }, 'Date must be a real calendar date')

const SourceUrlSchema = z
  .string()
  .trim()
  .max(JOB_SOURCE_URL_MAX_LENGTH)
  .refine((value) => {
    if (!value) return true
    try {
      const url = new URL(value)
      return (
        (url.protocol === 'https:' || url.protocol === 'http:') &&
        !url.username &&
        !url.password
      )
    } catch {
      return false
    }
  }, 'Source URL must be an HTTP or HTTPS URL without credentials')

export const JobFieldsSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  company: z.string().trim().max(200).default(''),
  location: z.string().trim().max(200).default(''),
  sourceUrl: SourceUrlSchema.default(''),
  jobDescription: z.string().trim().max(JOB_DESCRIPTION_MAX_LENGTH),
  status: JobStatusSchema.default('saved'),
  notes: z.string().trim().max(JOB_NOTES_MAX_LENGTH).default(''),
  appliedOn: ISO_DATE_SCHEMA.nullable().default(null),
  nextActionOn: ISO_DATE_SCHEMA.nullable().default(null),
})

export type JobFields = z.infer<typeof JobFieldsSchema>
export type JobStatus = z.infer<typeof JobStatusSchema>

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

export const JobRunSummarySchema = z.strictObject({
  runId: z.string().min(1).max(128),
  resumeId: z.string().min(1).max(128),
  state: z.enum(['pending', 'started', 'missing']),
  runStatus: AgentRunStatusSchema.nullable(),
  createdAt: z.string().datetime(),
  resumeRevision: z.number().int().min(1),
  jobRevision: z.number().int().min(1),
})

export type JobRunSummary = z.infer<typeof JobRunSummarySchema>
export type { AgentRunStatus }

export const JobRecordSchema = z.strictObject({
  id: z.string().min(1).max(128),
  revision: z.number().int().min(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  ...JobFieldsSchema.shape,
  runs: z.array(JobRunSummarySchema).max(JOB_LIST_LIMIT),
})

export type JobRecord = z.infer<typeof JobRecordSchema>

export const JobCreateRequestSchema = z.strictObject({
  /** Client generated UUID makes a retry safe if the create response is lost. */
  id: z.string().uuid(),
  job: JobFieldsSchema,
})

export const JobUpdateRequestSchema = z.strictObject({
  expectedRevision: z
    .number()
    .int()
    .min(1)
    .max(Number.MAX_SAFE_INTEGER - 1),
  job: JobFieldsSchema,
})

export const JobDeleteRequestSchema = z.strictObject({
  expectedRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
})

export const JobRunStartRequestSchema = z.strictObject({
  idempotencyKey: z.string().trim().min(8).max(128),
  expectedJobRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  expectedResumeRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  expectedResumeId: z.string().trim().min(1).max(128),
  preferences: TailorPreferencesSchema.optional(),
})

export type JobRunStartRequest = z.infer<typeof JobRunStartRequestSchema>

export const JobRunStartResponseSchema = z.strictObject({
  jobId: z.string().min(1).max(128),
  runId: z.string().min(1).max(128),
  resumeId: z.string().min(1).max(128),
  state: z.enum(['pending', 'started']),
  runStatus: AgentRunStatusSchema.nullable(),
  createdAt: z.string().datetime(),
  jobRevision: z.number().int().min(1),
  resumeRevision: z.number().int().min(1),
})

export type JobRunStartResponse = z.infer<typeof JobRunStartResponseSchema>

export const JobRunRetryResponseSchema = JobRunStartResponseSchema
export type JobRunRetryResponse = JobRunStartResponse
