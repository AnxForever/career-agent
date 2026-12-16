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

// Source: bytedance/deer-flow@a68dc2a1a01d776e45cee10b600105beef44f059, frontend/src/core/streamdown/fences.ts.
/**
 * Fence and indented-code detection shared by the render path
 * (`streamdown/preprocess.ts`) and the export scrub
 * (`messages/utils.ts::stripInternalMarkers`). Kept dependency-free: both
 * consumers already depend on each other's module graph, so the regexes live
 * in a leaf module they can import without a cycle.
 */
export const INDENTED_CODE_RE = /^(?: {4}|\t)/

// Marker-aware: tracks the opening character and run length, so a tilde fence
// containing a shorter backtick run (or a 4-backtick block containing a
// 3-backtick run) does not prematurely close the fence.
export const FENCE_MARKER_RE = /^ {0,3}(`{3,}|~{3,})/

/**
 * Whether `line` closes the fenced block opened by `fence`.
 *
 * Stricter than a bare marker match: a closing fence may not carry an info
 * string, so ``` ```python ``` is content of an outer ``` fence rather than its
 * end. Every fence consumer has to apply this, otherwise the block ends early
 * and whatever follows — a leaked ``<project>`` block on the render path, real
 * user content on the export path — is treated as prose.
 */
export function isClosingFence(line: string, fence: string): boolean {
  const trimmedLine = line.trimEnd()
  const indentationLength = trimmedLine.length - trimmedLine.trimStart().length
  const fenceMarker = trimmedLine.slice(indentationLength)
  const fenceChar = fence.charAt(0)

  if (indentationLength > 3 || !fenceMarker.startsWith(fenceChar)) {
    return false
  }

  return (
    fenceMarker.length >= fence.length &&
    [...fenceMarker].every((char) => char === fenceChar)
  )
}
