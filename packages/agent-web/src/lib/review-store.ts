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

import { createStore } from 'zustand/vanilla'
import type { ParagraphRewriteSuggestion } from '@/lib/api/types'
import {
  type RewriteTargetPath,
  readRewriteTarget,
  replaceRewriteTarget,
} from '@/lib/review-document'

export type ReviewTab = 'preview' | 'edit' | 'history'
export type RewriteStatus =
  | 'idle'
  | 'editing'
  | 'requesting'
  | 'ready'
  | 'accepted'
  | 'stale'
  | 'error'
  | 'undone'

export interface RewriteTarget {
  path: RewriteTargetPath
  label: string
  originalText: string
}

export type RewriteSuggestion = ParagraphRewriteSuggestion

export interface RewriteRequestTicket {
  requestId: number
  runId: string
  versionId: string
  baseVersionId: string
  targetPath: RewriteTargetPath
  originalText: string
  instruction: string
}

interface AcceptedRewrite {
  targetPath: RewriteTargetPath
  label: string
  beforeText: string
  afterText: string
}

interface RewriteState {
  status: RewriteStatus
  target: RewriteTarget | null
  instruction: string
  suggestion: RewriteSuggestion | null
  requestId: number
  error: string | null
}

export type RewriteAcceptResult =
  | { kind: 'accepted' }
  | { kind: 'not_ready' }
  | { kind: 'stale' }
  | { kind: 'invalid_document' }

export type RewriteUndoResult =
  | { kind: 'undone'; label: string }
  | { kind: 'empty' }
  | { kind: 'confirmation_required'; label: string; currentText: string }
  | { kind: 'changed_again'; label: string; currentText: string }
  | { kind: 'unavailable'; label: string }

export interface ReviewState {
  runId: string
  draft: string
  saved: string
  activeId: string
  baseId: string
  tab: ReviewTab
  confirmed: boolean
  forceDirty: boolean
  rewrite: RewriteState
  acceptedRewrites: AcceptedRewrite[]
  edit: (draft: string) => void
  setTab: (tab: ReviewTab) => void
  confirm: (confirmed: boolean) => void
  open: (id: string, yaml: string) => void
  branch: (latestId: string) => void
  selectRewriteTarget: (target: RewriteTarget) => void
  setRewriteInstruction: (instruction: string) => void
  beginRewrite: () => RewriteRequestTicket | null
  resolveRewrite: (
    ticket: RewriteRequestTicket,
    suggestion: RewriteSuggestion
  ) => boolean
  failRewrite: (ticket: RewriteRequestTicket, message: string) => boolean
  acceptRewrite: () => RewriteAcceptResult
  undoRewrite: (expectedCurrentText?: string) => RewriteUndoResult
  clearRewrite: () => void
}

function idleRewrite(requestId: number): RewriteState {
  return {
    status: 'idle',
    target: null,
    instruction: '',
    suggestion: null,
    requestId,
    error: null,
  }
}

function isCurrentRequest(
  state: ReviewState,
  ticket: RewriteRequestTicket
): boolean {
  return (
    state.rewrite.status === 'requesting' &&
    state.rewrite.requestId === ticket.requestId &&
    state.runId === ticket.runId &&
    state.activeId === ticket.versionId &&
    state.baseId === ticket.baseVersionId &&
    state.rewrite.target?.path === ticket.targetPath &&
    state.rewrite.target.originalText === ticket.originalText &&
    state.rewrite.instruction === ticket.instruction
  )
}

export function createReviewStore(initialYaml: string, runId = '') {
  return createStore<ReviewState>()((set, get) => ({
    runId,
    draft: initialYaml,
    saved: initialYaml,
    activeId: 'generated',
    baseId: 'generated',
    tab: 'preview',
    confirmed: false,
    forceDirty: false,
    rewrite: idleRewrite(0),
    acceptedRewrites: [],
    edit: (draft) =>
      set((state) => {
        const target = state.rewrite.target
        const invalidatePending = state.rewrite.status === 'requesting'
        const staleReady =
          state.rewrite.status === 'ready' &&
          target !== null &&
          readRewriteTarget(draft, target.path) !== target.originalText
        return {
          draft,
          confirmed: false,
          rewrite: invalidatePending
            ? {
                ...state.rewrite,
                status: 'editing',
                requestId: state.rewrite.requestId + 1,
                suggestion: null,
                error: '简历内容已变化，旧请求结果会被丢弃。请重新生成建议。',
              }
            : staleReady
              ? {
                  ...state.rewrite,
                  status: 'stale',
                  error: '当前段落已变化。请基于最新内容重新生成建议。',
                }
              : state.rewrite,
        }
      }),
    setTab: (tab) => set({ tab }),
    confirm: (confirmed) => set({ confirmed }),
    open: (id, yaml) =>
      set((state) => ({
        draft: yaml,
        saved: yaml,
        activeId: id,
        baseId: id,
        confirmed: false,
        forceDirty: false,
        rewrite: idleRewrite(state.rewrite.requestId + 1),
        acceptedRewrites: [],
      })),
    branch: (latestId) =>
      set((state) => ({
        baseId: latestId,
        forceDirty: true,
        confirmed: false,
        tab: 'edit',
        rewrite: idleRewrite(state.rewrite.requestId + 1),
      })),
    selectRewriteTarget: (target) =>
      set((state) => ({
        rewrite: {
          status: 'editing',
          target,
          instruction: '',
          suggestion: null,
          requestId: state.rewrite.requestId + 1,
          error: null,
        },
      })),
    setRewriteInstruction: (instruction) =>
      set((state) => ({
        rewrite: {
          ...state.rewrite,
          status: 'editing',
          requestId:
            state.rewrite.status === 'requesting'
              ? state.rewrite.requestId + 1
              : state.rewrite.requestId,
          suggestion: null,
          instruction,
          error:
            state.rewrite.status === 'requesting'
              ? '修改了改写要求，旧请求结果会被丢弃。'
              : null,
        },
      })),
    beginRewrite: () => {
      const state = get()
      const target = state.rewrite.target
      const instruction = state.rewrite.instruction.trim()
      if (!target || !instruction) return null
      const requestId = state.rewrite.requestId + 1
      const ticket: RewriteRequestTicket = {
        requestId,
        runId: state.runId,
        versionId: state.activeId,
        baseVersionId: state.baseId,
        targetPath: target.path,
        originalText: target.originalText,
        instruction,
      }
      set((current) => ({
        rewrite: {
          ...current.rewrite,
          status: 'requesting',
          instruction,
          requestId,
          suggestion: null,
          error: null,
        },
      }))
      return ticket
    },
    resolveRewrite: (ticket, suggestion) => {
      const state = get()
      if (!isCurrentRequest(state, ticket)) return false
      if (
        suggestion.targetPath !== ticket.targetPath ||
        suggestion.originalText !== ticket.originalText ||
        suggestion.suggestedText.trim().length === 0
      ) {
        set((current) => ({
          rewrite: {
            ...current.rewrite,
            status: 'error',
            error:
              suggestion.suggestedText.trim().length === 0
                ? '没有生成可比较的改写内容，请调整要求后重试。'
                : '改写响应与当前段落不一致，请重新生成。',
          },
        }))
        return false
      }
      if (
        readRewriteTarget(state.draft, ticket.targetPath) !==
        ticket.originalText
      ) {
        set((current) => ({
          rewrite: {
            ...current.rewrite,
            status: 'stale',
            error: '当前段落已变化。请基于最新内容重新生成建议。',
          },
        }))
        return false
      }
      set((current) => ({
        rewrite: {
          ...current.rewrite,
          status: 'ready',
          suggestion,
          error: null,
        },
      }))
      return true
    },
    failRewrite: (ticket, message) => {
      if (!isCurrentRequest(get(), ticket)) return false
      set((state) => ({
        rewrite: { ...state.rewrite, status: 'error', error: message },
      }))
      return true
    },
    acceptRewrite: () => {
      const state = get()
      const target = state.rewrite.target
      const suggestion = state.rewrite.suggestion
      if (state.rewrite.status !== 'ready' || !target || !suggestion)
        return { kind: 'not_ready' }
      const result = replaceRewriteTarget(
        state.draft,
        target.path,
        suggestion.originalText,
        suggestion.suggestedText
      )
      if (result.kind === 'stale') {
        set((current) => ({
          rewrite: {
            ...current.rewrite,
            status: 'stale',
            error: '当前段落已变化。请基于最新内容重新生成建议。',
          },
        }))
        return { kind: 'stale' }
      }
      if (result.kind !== 'updated') {
        set((current) => ({
          rewrite: {
            ...current.rewrite,
            status: 'error',
            error: '无法更新当前简历文档，请检查源码后重试。',
          },
        }))
        return { kind: 'invalid_document' }
      }
      set((current) => ({
        draft: result.yaml,
        confirmed: false,
        acceptedRewrites: [
          ...current.acceptedRewrites,
          {
            targetPath: target.path,
            label: target.label,
            beforeText: suggestion.originalText,
            afterText: suggestion.suggestedText,
          },
        ],
        rewrite: { ...current.rewrite, status: 'accepted', error: null },
      }))
      return { kind: 'accepted' }
    },
    undoRewrite: (expectedCurrentText) => {
      const state = get()
      const accepted = state.acceptedRewrites.at(-1)
      if (!accepted) return { kind: 'empty' }
      const currentText = readRewriteTarget(state.draft, accepted.targetPath)
      if (currentText === null)
        return { kind: 'unavailable', label: accepted.label }
      if (
        expectedCurrentText !== undefined &&
        currentText !== expectedCurrentText
      ) {
        return {
          kind: 'changed_again',
          label: accepted.label,
          currentText,
        }
      }
      if (
        currentText !== accepted.afterText &&
        expectedCurrentText === undefined
      ) {
        return {
          kind: 'confirmation_required',
          label: accepted.label,
          currentText,
        }
      }
      const result = replaceRewriteTarget(
        state.draft,
        accepted.targetPath,
        currentText,
        accepted.beforeText
      )
      if (result.kind !== 'updated')
        return { kind: 'unavailable', label: accepted.label }
      set((current) => ({
        draft: result.yaml,
        confirmed: false,
        acceptedRewrites: current.acceptedRewrites.slice(0, -1),
        rewrite:
          current.rewrite.target?.path === accepted.targetPath
            ? {
                status: 'undone',
                target: {
                  ...current.rewrite.target,
                  originalText: accepted.beforeText,
                },
                instruction: current.rewrite.instruction,
                suggestion: null,
                requestId: current.rewrite.requestId + 1,
                error: null,
              }
            : current.rewrite,
      }))
      return { kind: 'undone', label: accepted.label }
    },
    clearRewrite: () =>
      set((state) => ({ rewrite: idleRewrite(state.rewrite.requestId + 1) })),
  }))
}
