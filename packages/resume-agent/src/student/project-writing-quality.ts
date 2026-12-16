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

interface WritingToken {
  value: string
  start: number
  end: number
}

interface WritingSentence {
  text: string
  tokens: WritingToken[]
  boundaries: Set<number>
}

interface WritingFragment {
  text: string
  tokens: string[]
}

// These exclusions affect the minimum prose length, never the comparison.
const NON_PROSE_WORDS = new Set(
  (
    'a an and as at by for from i in my of on or our the to we with using ' +
    'api css html java javascript typescript python react vue angular ' +
    'node node.js next.js sqlite sql mysql postgresql mongodb redis ' +
    'docker kubernetes git github c c++ c# .net net go rust swift kotlin ' +
    'php ruby scala r dart flutter tensorflow pytorch'
  ).split(' ')
)

function writingTokens(text: string): WritingToken[] {
  const pattern =
    /\p{Script=Han}|[+-]?\p{N}+(?:[.,]\p{N}+)*(?:[%％])?|\.?\p{Script=Latin}[\p{Script=Latin}\p{M}\p{N}]*(?:(?:[./-])[\p{Script=Latin}\p{M}\p{N}]+|[+#]+)*|[+#%％<>≤≥=]/gu
  return Array.from(text.matchAll(pattern), (match) => ({
    value: match[0].toLowerCase(),
    start: match.index,
    end: match.index + match[0].length,
  }))
}

function writingSentences(value: string): WritingSentence[] {
  return value
    .replace(/^\s*(?:[-*•]|\d+[.)、])\s+/gm, '')
    .split(/[。！？!?；;\n]+|\.(?=\s|$)/u)
    .map((text) => {
      const tokens = writingTokens(text)
      const boundaries = new Set([0, tokens.length])
      for (let index = 1; index < tokens.length; index++) {
        const previous = tokens[index - 1]
        const current = tokens[index]
        if (
          previous &&
          current &&
          /[,，、:：]/u.test(text.slice(previous.end, current.start))
        )
          boundaries.add(index)
      }
      return { text, tokens, boundaries }
    })
    .filter((sentence) => sentence.tokens.length > 0)
}

function fragments(sentence: WritingSentence): WritingFragment[] {
  const boundaries = [...sentence.boundaries].sort(
    (left, right) => left - right
  )
  const ranges: Array<[number, number]> = [[0, sentence.tokens.length]]
  if (boundaries.length > 2) {
    for (let index = 1; index < boundaries.length; index++) {
      const start = boundaries[index - 1]
      const end = boundaries[index]
      if (start !== undefined && end !== undefined) ranges.push([start, end])
    }
  }
  return ranges.map(([start, end]) => ({
    text: sentence.text
      .slice(sentence.tokens[start]?.start, sentence.tokens[end - 1]?.end)
      .trim(),
    tokens: sentence.tokens.slice(start, end).map((token) => token.value),
  }))
}

function sequenceAt(
  tokens: string[],
  fragment: string[],
  start: number
): boolean {
  return fragment.every((token, offset) => tokens[start + offset] === token)
}

function substantial(
  fragment: WritingFragment,
  exclusions: string[][]
): boolean {
  const excluded = new Set<number>()
  for (const phrase of exclusions) {
    if (!phrase.length) continue
    for (
      let start = 0;
      start <= fragment.tokens.length - phrase.length;
      start++
    ) {
      if (sequenceAt(fragment.tokens, phrase, start)) {
        for (let offset = 0; offset < phrase.length; offset++)
          excluded.add(start + offset)
      }
    }
  }
  let hanCharacters = 0
  let latinWords = 0
  fragment.tokens.forEach((token, index) => {
    if (excluded.has(index)) return
    if (/^\p{Script=Han}$/u.test(token)) hanCharacters++
    else if (/\p{Script=Latin}/u.test(token) && !NON_PROSE_WORDS.has(token))
      latinWords++
  })
  return hanCharacters >= 12 || latinWords >= 6
}

function containsFragment(
  sentence: WritingSentence,
  fragment: WritingFragment
): boolean {
  const tokens = sentence.tokens.map((token) => token.value)
  for (const start of sentence.boundaries) {
    const end = start + fragment.tokens.length
    if (
      sentence.boundaries.has(end) &&
      sequenceAt(tokens, fragment.tokens, start)
    )
      return true
  }
  return false
}

/**
 * Finds substantial, textually repeated clauses in an already overlaid project.
 * A null result is deliberately not a claim of semantic writing quality.
 */
export function findProjectWritingOverlap(project: {
  name: string
  description: string
  summary: string
  keywords?: string
}): string | null {
  const description = writingSentences(project.description)
  const summary = writingSentences(project.summary)
  if (!description.length || !summary.length) return null
  const exclusions = [
    project.name,
    ...(project.keywords ?? '').split(/[,，;；|\n]+/u),
  ].map((value) => writingTokens(value).map((token) => token.value))

  for (const [source, target] of [
    [description, summary],
    [summary, description],
  ] as const) {
    for (const sentence of source) {
      for (const fragment of fragments(sentence)) {
        if (
          substantial(fragment, exclusions) &&
          target.some((candidate) => containsFragment(candidate, fragment))
        )
          return fragment.text.length > 160
            ? `${fragment.text.slice(0, 160)}…`
            : fragment.text
      }
    }
  }
  return null
}
