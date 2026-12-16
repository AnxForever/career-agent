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
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import type {
  CandidateNormalizationResult,
  FollowUpQuestion,
  MaterialDecision,
} from '@/contracts'
import { isEntryScopedAnswerId } from '@/input/question-ids'
import {
  applyInteractionAnswer,
  createInteractionRequests,
  InteractionValidationError,
} from '@/workflow/interaction'

export interface MaterialDecisionApplication {
  resume: CandidateNormalizationResult['resume']
  questions: FollowUpQuestion[]
  /** Decisions that still matched a question and were re-applied. */
  decisions: MaterialDecision[]
  warnings: string[]
}

/**
 * Re-apply user-settled answers to a freshly normalized candidate.
 *
 * `reingestCandidate` rebuilds the profile from the full material set, so an
 * answer the user already gave must not be asked again while the question is
 * still the same. A decision matches only the question with the same id: a
 * conflict id embeds the conflicting values and a model question id embeds the
 * field, prompt and options, so a changed question goes stale and is asked
 * again instead of inheriting an answer it never received.
 *
 * The caller only stores decisions whose id is reusable
 * (`isReusableAnswerId`). A plain model question about an indexed entry is not
 * stored, because its id names the list slot; an entry-scoped id names the
 * entry itself and is applied to the entry's current index.
 */
export function applyMaterialDecisions(
  normalized: Pick<CandidateNormalizationResult, 'resume' | 'questions'>,
  decisions: MaterialDecision[]
): MaterialDecisionApplication {
  if (decisions.length === 0) {
    return {
      resume: normalized.resume,
      questions: normalized.questions,
      decisions: [],
      warnings: [],
    }
  }

  const interactions = createInteractionRequests(normalized.questions)
  const byId = new Map(
    interactions.map((interaction) => [interaction.id, interaction])
  )
  let resume = normalized.resume
  const applied: MaterialDecision[] = []
  // Interactions may be reordered by severity and fall back to a positional id
  // when a producer's id is duplicated, so questions are matched back by their
  // immutable content instead of by list position or by the original id.
  const answered = new Set<string>()
  const warnings: string[] = []

  for (const decision of decisions) {
    const interaction = byId.get(decision.id)
    if (!interaction) continue
    // An entry-scoped id names the entry, not the list slot, so the entry may
    // have moved to another index; the current interaction's field is the one
    // that exists in this resume. The trailing field must still be the same —
    // an id never authorizes writing a different fact.
    if (
      interaction.field !== decision.field &&
      !(
        isEntryScopedAnswerId(decision.id) &&
        sameEntryField(decision.field, interaction.field)
      )
    ) {
      continue
    }
    try {
      resume = applyInteractionAnswer(resume, interaction, decision.value)
    } catch (error) {
      if (error instanceof InteractionValidationError) {
        warnings.push(
          `A previously confirmed value for ${decision.field} is no longer valid for the current candidate profile; the question is asked again.`
        )
        continue
      }
      throw error
    }
    applied.push(
      interaction.field === decision.field
        ? decision
        : { ...decision, field: interaction.field }
    )
    answered.add(questionKey(interaction.field, interaction.prompt))
  }

  return {
    resume,
    questions: normalized.questions.filter(
      (question) =>
        !answered.has(questionKey(question.field, question.question))
    ),
    decisions: applied,
    warnings,
  }
}

function questionKey(field: string, prompt: string): string {
  return `${field}\u0000${prompt}`
}

const INDEXED_SEGMENT = /^(0|[1-9]\d*)$/

/**
 * Whether two paths address the same fact of the same entry, differing only in
 * the entry's list index.
 *
 * An entry-scoped decision id authorizes a moved index, not a different field:
 * `content.work.0.startDate` may become `content.work.2.startDate`, but must
 * not be applied to `content.work.0.position`.
 */
function sameEntryField(left: string, right: string): boolean {
  if (left === right) return true
  const a = left.split('.')
  const b = right.split('.')
  if (a.length !== b.length || a.length < 4) return false
  if (a[0] !== b[0] || a[1] !== b[1]) return false
  if (!INDEXED_SEGMENT.test(a[2] ?? '') || !INDEXED_SEGMENT.test(b[2] ?? '')) {
    return false
  }
  return a.slice(3).join('.') === b.slice(3).join('.')
}
