/**
 * MIT License
 *
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 * Copyright (c) 2025 Bytedance Ltd. and/or its affiliates
 * Copyright (c) 2025-2026 DeerFlow Authors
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

// Source: bytedance/deer-flow@a68dc2a1a01d776e45cee10b600105beef44f059, frontend/src/lib/ime.ts.
// Controlled data callbacks replace product-specific network hooks; visual structure retained.
import type { KeyboardEvent } from 'react'

type IMEKeyboardEvent = KeyboardEvent<HTMLElement>

export function isIMEComposing(
  event: IMEKeyboardEvent,
  isComposing = false
): boolean {
  return isComposing || event.nativeEvent.isComposing || event.keyCode === 229
}

// Safari emits the Enter that confirms a composition after compositionend,
// with isComposing false and keyCode 13. React has already flushed the
// composing state by the time that keydown runs.
export const COMPOSITION_CONFIRM_ENTER_MS = 50

export function isCompositionConfirmEnter(
  event: IMEKeyboardEvent,
  compositionEndedAt: number,
  now = Date.now()
): boolean {
  if (event.key !== 'Enter' || event.shiftKey || isIMEComposing(event)) {
    return false
  }
  const elapsed = now - compositionEndedAt
  return elapsed >= 0 && elapsed < COMPOSITION_CONFIRM_ENTER_MS
}
