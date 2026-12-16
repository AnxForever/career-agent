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

import { describe, expect, it } from 'vitest'

import {
  JobCreateRequestSchema,
  JobFieldsSchema,
  JobRecordSchema,
  JobRunStartRequestSchema,
} from './jobs'

const JOB_FIELDS = {
  title: '后端开发实习生',
  company: '示例公司',
  location: '上海',
  sourceUrl: 'https://jobs.example.invalid/backend',
  jobDescription: '',
  status: 'saved',
  notes: '',
  appliedOn: null,
  nextActionOn: null,
} as const

describe('job request contracts', () => {
  it('allows a saved job without a pasted description and normalizes blank fields', () => {
    expect(
      JobFieldsSchema.parse({
        title: ' 实习生 ',
        jobDescription: '',
      })
    ).toEqual({
      title: '实习生',
      company: '',
      location: '',
      sourceUrl: '',
      jobDescription: '',
      status: 'saved',
      notes: '',
      appliedOn: null,
      nextActionOn: null,
    })
  })

  it('rejects unsafe source URLs, impossible dates, and text beyond limits', () => {
    expect(
      JobFieldsSchema.safeParse({
        ...JOB_FIELDS,
        sourceUrl: 'javascript:alert(1)',
      }).success
    ).toBe(false)
    expect(
      JobFieldsSchema.safeParse({
        ...JOB_FIELDS,
        sourceUrl: 'https://user:password@example.invalid/job',
      }).success
    ).toBe(false)
    expect(
      JobFieldsSchema.safeParse({ ...JOB_FIELDS, appliedOn: '2026-02-30' })
        .success
    ).toBe(false)
    expect(
      JobFieldsSchema.safeParse({
        ...JOB_FIELDS,
        jobDescription: '岗位'.repeat(15_001),
      }).success
    ).toBe(false)
    expect(
      JobFieldsSchema.safeParse({
        ...JOB_FIELDS,
        notes: '备注'.repeat(2_501),
      }).success
    ).toBe(false)
  })

  it('requires a stable client ID for create and resume ID plus revision for a Run', () => {
    expect(JobCreateRequestSchema.safeParse({ job: JOB_FIELDS }).success).toBe(
      false
    )
    expect(
      JobCreateRequestSchema.parse({
        id: '04f48e2e-1e24-4ff1-bc90-04f48e2e1e24',
        job: JOB_FIELDS,
      }).id
    ).toBe('04f48e2e-1e24-4ff1-bc90-04f48e2e1e24')
    expect(
      JobRunStartRequestSchema.safeParse({
        idempotencyKey: 'run-key-1234',
        expectedJobRevision: 1,
        expectedResumeRevision: 1,
        preferences: {},
      }).success
    ).toBe(false)
    expect(
      JobRunStartRequestSchema.safeParse({
        idempotencyKey: 'run-key-1234',
        expectedJobRevision: 1,
        expectedResumeId: 'resume-1',
        expectedResumeRevision: 1,
      }).success
    ).toBe(true)
  })

  it('keeps application and Run states as separate fields', () => {
    const record = JobRecordSchema.parse({
      id: 'job-1',
      revision: 1,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
      ...JOB_FIELDS,
      runs: [
        {
          runId: 'run-1',
          resumeId: 'resume-1',
          state: 'started',
          runStatus: 'needs_input',
          createdAt: '2026-11-01T00:00:00.000Z',
          resumeRevision: 1,
          jobRevision: 1,
        },
      ],
    })

    expect(record.status).toBe('saved')
    expect(record.runs[0]?.runStatus).toBe('needs_input')
  })
})
