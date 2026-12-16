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

import { StudentResumeDraftSchema } from '@yamlresume/resume-agent'
import type { AuthService } from './auth'
import { StudentResumeDocumentMetadataSchema } from './student-resume-confirmation'
import {
  type StudentResumeConfirmationMutation,
  type StudentResumeConfirmationSnapshot,
  type StudentResumeConfirmationStore,
  validateStudentResumeConfirmationMutation,
} from './student-resume-confirmation-store'
import {
  StudentResumeTaskPayloadSchema,
  serializeStudentResumeTask,
} from './student-resume-task-store'

/** Uses AuthService's existing encrypted connection for both writes. */
export class AuthStudentResumeConfirmationStore
  implements StudentResumeConfirmationStore
{
  constructor(private readonly auth: AuthService) {}

  async transact<T>(
    ownerId: string,
    mutate: (
      snapshot: StudentResumeConfirmationSnapshot
    ) => StudentResumeConfirmationMutation<T>
  ): Promise<T> {
    return this.auth.transactStudentResume(ownerId, (raw) => {
      const snapshot: StudentResumeConfirmationSnapshot = {
        document: raw.document
          ? {
              id: raw.document.id,
              revision: raw.document.revision,
              createdAt: raw.document.createdAt,
              updatedAt: raw.document.updatedAt,
              draft: StudentResumeDraftSchema.parse(
                JSON.parse(raw.document.payload)
              ),
              ...(raw.document.metadata
                ? {
                    metadata: StudentResumeDocumentMetadataSchema.parse(
                      raw.document.metadata
                    ),
                  }
                : {}),
            }
          : null,
        task: raw.task
          ? {
              taskId: raw.task.taskId,
              revision: raw.task.revision,
              createdAt: raw.task.createdAt,
              updatedAt: raw.task.updatedAt,
              data:
                raw.task.payload === 'null'
                  ? null
                  : StudentResumeTaskPayloadSchema.parse(
                      JSON.parse(raw.task.payload)
                    ),
            }
          : null,
      }
      const next = validateStudentResumeConfirmationMutation(
        snapshot,
        mutate(snapshot)
      )
      return {
        result: next.result,
        ...(next.document
          ? {
              document: {
                id: next.document.id,
                revision: next.document.revision,
                createdAt: next.document.createdAt,
                updatedAt: next.document.updatedAt,
                payload: JSON.stringify(
                  StudentResumeDraftSchema.parse(next.document.draft)
                ),
                ...(next.document.metadata
                  ? {
                      metadata: StudentResumeDocumentMetadataSchema.parse(
                        next.document.metadata
                      ),
                    }
                  : {}),
              },
            }
          : {}),
        ...(next.task
          ? {
              task: {
                taskId: next.task.taskId,
                revision: next.task.revision,
                createdAt: next.task.createdAt,
                updatedAt: next.task.updatedAt,
                payload:
                  next.task.data === null
                    ? 'null'
                    : serializeStudentResumeTask(next.task.data),
              },
            }
          : {}),
      }
    })
  }
}
