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

// Source: bytedance/deer-flow@a68dc2a1a01d776e45cee10b600105beef44f059, frontend/src/core/streamdown/preprocess.ts and core/messages/utils.ts (marker constants only).
import { FENCE_MARKER_RE, INDENTED_CODE_RE, isClosingFence } from './fences'
export const INTERNAL_MARKER_TAGS = [
  'current_uploads',
  'uploaded_files',
  'slash_skill_activation',
  'system-reminder',
  'memory',
  'current_date',
  'project',
  'documents',
] as const
// Regex matching any opening, closing, or self-closing internal marker tag.
// e.g. <memory>, </memory>, <memory attr="x">, <memory/>
const _INTERNAL_TAG_RE = new RegExp(
  `</?(?:${INTERNAL_MARKER_TAGS.join('|')})(?:\\s[^>]*)?/?>`,
  'g'
)

// Regex matching the start/end of a fenced code block (3+ backticks or tildes).
// Captures the marker string so we can compare character and length.

/**
 * Strip leaked system-internal HTML tags from markdown content.
 *
 * Backend-injected markers like ``<memory>…</memory>`` can occasionally
 * reach the UI renderer (e.g. when a ``hide_from_ui`` reminder leaks through
 * the filter).  React's DOM renderer logs "unrecognized tag" console errors
 * for unknown HTML elements.  This function strips the tag markers while
 * preserving the inner content — unlike {@link stripInternalMarkers} in
 * ``utils.ts``, which removes the entire block.
 *
 * Code-aware: tags inside fenced code blocks (````` `````) and indented code
 * blocks (4-space indent) are left untouched, so user-written meta-discussions
 * about the memory system are not silently stripped.
 *
 * Fence tracking is marker-aware (tracking the opening character and run
 * length) so that a tilde-fenced block containing a shorter backtick run, or a
 * 4-backtick block containing a 3-backtick run, does not prematurely close the
 * fence. A fence line that carries an info string never closes one either, so
 * a `` ```python `` line inside a plain ``` fence stays sample code.
 */
export function stripLeakedSystemTags(markdown: string): string {
  const lines = markdown.split('\n')
  let fenceMarker: string | null = null

  return lines
    .map((line) => {
      const fenceMatch = FENCE_MARKER_RE.exec(line)
      if (fenceMatch?.[1]) {
        const marker = fenceMatch[1]
        if (fenceMarker === null) {
          // Opening a fenced code block
          fenceMarker = marker
        } else if (isClosingFence(line, fenceMarker)) {
          // Closing fence: same character, at least as long, no info string
          fenceMarker = null
        }
        // Otherwise: different fence type or shorter run inside a fence
        // (e.g. ``` inside ~~~~, or `` inside `````) — stay inside.
        return line
      }
      if (fenceMarker !== null || INDENTED_CODE_RE.test(line)) {
        return line
      }
      return line.replace(_INTERNAL_TAG_RE, '')
    })
    .join('\n')
}
