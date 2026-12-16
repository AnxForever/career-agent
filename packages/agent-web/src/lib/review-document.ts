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

import { parse, stringify } from 'yaml'

const SECTIONS = [
  'basics',
  'education',
  'work',
  'volunteer',
  'awards',
  'certificates',
  'publications',
  'skills',
  'languages',
  'interests',
  'references',
  'projects',
]

export type RewriteTargetPath =
  | '/content/basics/summary'
  | `/content/work/${number}/summary`
  | `/content/projects/${number}/summary`
  | `/content/projects/${number}/description`

interface ParsedRewriteTarget {
  section: 'basics' | 'work' | 'projects'
  index?: number
  field: 'summary' | 'description'
}
export const SECTION_LABELS: Record<string, string> = {
  basics: '个人简介',
  education: '教育背景',
  work: '工作经历',
  projects: '项目经历',
  skills: '技能',
  volunteer: '志愿经历',
  awards: '获奖',
  certificates: '证书',
  publications: '发表成果',
  languages: '语言',
  interests: '兴趣',
  references: '推荐人',
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
/** Compatibility for the legacy HTML setting emitted outside ResumeSchema. */
export function initialReviewYaml(value: unknown): string {
  const document = record(value) ? structuredClone(value) : {}
  if (Array.isArray(document.layouts)) {
    for (const layout of document.layouts) {
      if (
        record(layout) &&
        layout.engine === 'html' &&
        record(layout.advanced)
      ) {
        const { showSkillLevels: _legacy, ...advanced } = layout.advanced
        layout.advanced = advanced
      }
    }
  }
  return stringify(document)
}
export function reviewDocument(
  yaml: string
): { document: Record<string, unknown>; sections: string[] } | null {
  try {
    const document: unknown = parse(yaml)
    if (!record(document) || !record(document.content)) return null
    const available = SECTIONS.filter(
      (key) => document.content[key] !== undefined
    )
    const layouts = Array.isArray(document.layouts) ? document.layouts : []
    const layout = layouts.find(
      (entry) =>
        record(entry) &&
        record(entry.sections) &&
        Array.isArray(entry.sections.order)
    )
    const order: string[] = layout?.sections?.order ?? []
    return {
      document,
      sections: [
        ...new Set([
          ...order.filter((key) => available.includes(key)),
          ...available,
        ]),
      ],
    }
  } catch {
    return null
  }
}

/**
 * Keep model-assisted edits inside a small set of prose fields. JSON Pointer
 * paths make the API contract unambiguous and keep field names out of prompts.
 */
function parseRewriteTargetPath(path: string): ParsedRewriteTarget | null {
  if (path === '/content/basics/summary') {
    return { section: 'basics', field: 'summary' }
  }
  const match =
    /^\/content\/(work|projects)\/(0|[1-9]\d*)\/(summary|description)$/.exec(
      path
    )
  if (!match) return null
  if (match[1] === 'work' && match[3] !== 'summary') return null
  return {
    section: match[1] as 'work' | 'projects',
    index: Number(match[2]),
    field: match[3] as 'summary' | 'description',
  }
}

function readTargetValue(
  content: Record<string, unknown>,
  target: ParsedRewriteTarget
): string | null {
  const parent =
    target.section === 'basics'
      ? content.basics
      : Array.isArray(content[target.section])
        ? content[target.section][target.index ?? -1]
        : null
  if (!record(parent)) return null
  const value = parent[target.field]
  if (value === undefined) return ''
  return typeof value === 'string' ? value : null
}

/** Return the current prose value only when the pointer targets a supported field. */
export function readRewriteTarget(yaml: string, path: string): string | null {
  const target = parseRewriteTargetPath(path)
  const parsed = reviewDocument(yaml)
  if (!target || !parsed) return null
  return readTargetValue(
    parsed.document.content as Record<string, unknown>,
    target
  )
}

export type RewriteTargetUpdate =
  | { kind: 'updated'; yaml: string }
  | { kind: 'invalid_document' | 'unsupported_target' | 'stale' }

/**
 * Replace one supported text field if it still contains the expected source.
 * Parsing and stringifying a fresh document preserves unrelated user edits.
 */
export function replaceRewriteTarget(
  yaml: string,
  path: string,
  expectedText: string,
  replacementText: string
): RewriteTargetUpdate {
  const target = parseRewriteTargetPath(path)
  if (!target) return { kind: 'unsupported_target' }
  const parsed = reviewDocument(yaml)
  if (!parsed) return { kind: 'invalid_document' }
  const content = parsed.document.content as Record<string, unknown>
  const currentText = readTargetValue(content, target)
  if (currentText === null) return { kind: 'unsupported_target' }
  if (currentText !== expectedText) return { kind: 'stale' }

  const parent =
    target.section === 'basics'
      ? (content.basics as Record<string, unknown>)
      : (content[target.section] as unknown[])[target.index ?? -1]
  const nextParent = { ...(parent as Record<string, unknown>) }
  if (replacementText.length === 0) delete nextParent[target.field]
  else nextParent[target.field] = replacementText

  const nextContent = { ...content }
  if (target.section === 'basics') {
    nextContent.basics = nextParent
  } else {
    const rows = [...(content[target.section] as unknown[])]
    rows[target.index ?? -1] = nextParent
    nextContent[target.section] = rows
  }
  return {
    kind: 'updated',
    yaml: stringify({ ...parsed.document, content: nextContent }),
  }
}

export function reorderReviewSections(yaml: string, order: string[]): string {
  const parsed = reviewDocument(yaml)
  if (
    !parsed ||
    order.length !== parsed.sections.length ||
    new Set(order).size !== order.length ||
    order.some((key) => !parsed.sections.includes(key))
  ) {
    throw new Error('章节顺序无效，简历尚未修改。')
  }
  const layouts = Array.isArray(parsed.document.layouts)
    ? parsed.document.layouts.filter(record)
    : []
  for (const [engine, template] of [
    ['latex', 'jake'],
    ['html', 'calm'],
  ]) {
    if (!layouts.some((layout) => layout.engine === engine))
      layouts.push({ engine, template })
  }
  return stringify({
    ...parsed.document,
    layouts: layouts.map((layout) => ({
      ...layout,
      sections: { ...(record(layout.sections) ? layout.sections : {}), order },
    })),
  })
}
