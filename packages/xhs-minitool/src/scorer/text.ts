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
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
 * FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
 * IN THE SOFTWARE.
 */

import {
  DATE_FORMAT_GROUPS,
  ENGLISH_STOP_WORDS,
  SECTION_KEYWORDS,
  SKILL_ALIASES,
  SKILL_TERMS,
} from '@/data/lexicon'
import type { JdKeyword } from '@/types'

export interface Sections {
  byKey: Record<string, string[]>
  count: number
}

const BULLET_PATTERN = /^\s*(?:[-*•·▪◦●○]|\d{1,2}[.、)）]|[（(]\d{1,2}[)）])\s*/

const EMAIL_PATTERN = /[\w.+-]+@[\w-]+\.[\w.-]+/
const PHONE_PATTERN = /(?:\+?86[-\s]?)?1[3-9]\d{9}/
const LANDLINE_PATTERN = /\(?0\d{2,3}\)?[-\s]?\d{7,8}/
const CITY_PATTERN =
  /(北京|上海|广州|深圳|杭州|成都|武汉|南京|西安|苏州|重庆|天津|长沙|郑州|青岛|厦门|福州|济南|合肥|宁波|东莞|佛山|珠海|无锡|大连|沈阳|昆明)/
const LINK_PATTERN =
  /(https?:\/\/|github\.com|linkedin\.com|gitee\.com|作品集|个人网站|portfolio)/i
const TARGET_ROLE_PATTERN =
  /(求职意向|目标岗位|应聘岗位|意向岗位|求职方向|期望职位|expected role|objective)/i
const SENTENCE_SEPARATOR = /[。；;！!？?]/

export function normalizeText(input: string): string {
  return input
    .replace(/\r\n?/g, '\n')
    .replace(/[​-‍﻿]/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function splitLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

export function isBullet(line: string): boolean {
  return BULLET_PATTERN.test(line)
}

export function stripBullet(line: string): string {
  return line.replace(BULLET_PATTERN, '').trim()
}

function headingOf(line: string): { key: string; inline: string } | null {
  if (isBullet(line)) {
    return null
  }

  const withoutHash = line.replace(/^#+\s*/, '').trim()
  if (withoutHash.length === 0 || withoutHash.length > 24) {
    return null
  }
  if (SENTENCE_SEPARATOR.test(withoutHash)) {
    return null
  }

  const colonIndex = withoutHash.search(/[:：]/)
  const label =
    colonIndex >= 0 ? withoutHash.slice(0, colonIndex).trim() : withoutHash
  const inline = colonIndex >= 0 ? withoutHash.slice(colonIndex + 1).trim() : ''

  if (label.length === 0 || label.length > 16) {
    return null
  }

  const lower = label.toLowerCase()
  for (const key of Object.keys(SECTION_KEYWORDS)) {
    const words = SECTION_KEYWORDS[key]
    if (!words) {
      continue
    }
    if (words.some((word) => lower.includes(word.toLowerCase()))) {
      return { key, inline }
    }
  }

  return null
}

export function detectSections(lines: string[]): Sections {
  const byKey: Record<string, string[]> = {}
  let current = ''

  for (const line of lines) {
    const heading = headingOf(line)
    if (heading) {
      current = heading.key
      if (!byKey[current]) {
        byKey[current] = []
      }
      if (heading.inline.length > 0) {
        byKey[current]?.push(heading.inline)
      }
      continue
    }

    if (current.length > 0) {
      if (!byKey[current]) {
        byKey[current] = []
      }
      byKey[current]?.push(stripBullet(line))
    }
  }

  return { byKey, count: Object.keys(byKey).length }
}

function normalizeKey(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

export function extractBullets(lines: string[], sections: Sections): string[] {
  const nonExperience = new Set<string>()
  for (const key of ['skills', 'awards', 'languages']) {
    for (const line of sections.byKey[key] ?? []) {
      nonExperience.add(normalizeKey(line))
    }
  }

  const explicit = lines
    .filter(isBullet)
    .map(stripBullet)
    .filter((bullet) => !nonExperience.has(normalizeKey(bullet)))

  if (explicit.length >= 3) {
    return dedupe(explicit)
  }

  const sectionLines = [
    ...(sections.byKey.work ?? []),
    ...(sections.byKey.projects ?? []),
    ...(sections.byKey.education ?? []),
  ].filter((line) => line.length >= 10 && line.length <= 160)

  const sentences: string[] = []
  for (const line of sectionLines) {
    if (SENTENCE_SEPARATOR.test(line)) {
      for (const part of line.split(SENTENCE_SEPARATOR)) {
        const trimmed = part.trim()
        if (trimmed.length >= 8 && trimmed.length <= 140) {
          sentences.push(trimmed)
        }
      }
    } else {
      sentences.push(line)
    }
  }

  return dedupe([...explicit, ...sentences])
}

function dedupe(items: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of items) {
    const key = item.replace(/\s+/g, ' ').trim()
    if (key.length === 0 || seen.has(key)) {
      continue
    }
    seen.add(key)
    result.push(key)
  }
  return result
}

export function hasPhone(text: string): boolean {
  return PHONE_PATTERN.test(text) || LANDLINE_PATTERN.test(text)
}

export function hasEmail(text: string): boolean {
  return EMAIL_PATTERN.test(text)
}

export function hasCity(text: string): boolean {
  return CITY_PATTERN.test(text)
}

export function hasLink(text: string): boolean {
  return LINK_PATTERN.test(text)
}

export function hasTargetRole(text: string): boolean {
  return TARGET_ROLE_PATTERN.test(text)
}

export function hasContact(text: string): boolean {
  return hasPhone(text) || hasEmail(text)
}

export function countDateFormats(text: string): number {
  let count = 0
  for (const [, pattern] of DATE_FORMAT_GROUPS) {
    if (pattern.test(text)) {
      count += 1
    }
  }
  return count
}

export function containsTerm(textLower: string, term: string): boolean {
  const target = term.toLowerCase()
  if (/^[a-z0-9+#./\- ]+$/.test(target)) {
    if (target.includes(' ')) {
      return textLower.includes(target)
    }
    const tokens: string[] = textLower.match(/[a-z0-9+#./-]+/g) ?? []
    return tokens.indexOf(target) >= 0
  }
  return textLower.includes(target)
}

function bigramHit(textLower: string, term: string): boolean {
  if (term.length < 4) {
    return false
  }
  const grams: string[] = []
  for (let index = 0; index + 2 <= term.length; index += 1) {
    grams.push(term.slice(index, index + 2))
  }
  if (grams.length < 2) {
    return false
  }
  const hits = grams.filter((gram) => textLower.includes(gram)).length
  return hits >= 2 && hits / grams.length >= 0.6
}

function termHits(textLower: string, term: string): boolean {
  if (containsTerm(textLower, term)) {
    return true
  }
  const aliases = SKILL_ALIASES[term]
  if (aliases?.some((alias) => containsTerm(textLower, alias))) {
    return true
  }
  return bigramHit(textLower, term)
}

export function extractJdKeywords(
  jd: string,
  resume: string
): JdKeyword[] | undefined {
  const jdLower = jd.toLowerCase()
  const resumeLower = resume.toLowerCase()
  if (jdLower.trim().length === 0) {
    return undefined
  }

  const candidates: string[] = []
  const seen = new Set<string>()

  for (const term of SKILL_TERMS) {
    if (containsTerm(jdLower, term) && !seen.has(term)) {
      seen.add(term)
      candidates.push(term)
    }
  }

  const englishTokens = jdLower.match(/[a-z][a-z0-9+#./-]{1,24}/g) ?? []
  const frequency: Record<string, number> = {}
  for (const token of englishTokens) {
    if (ENGLISH_STOP_WORDS.indexOf(token) >= 0) {
      continue
    }
    if (seen.has(token)) {
      continue
    }
    frequency[token] = (frequency[token] ?? 0) + 1
  }

  const extra = Object.keys(frequency)
    .sort((a, b) => (frequency[b] ?? 0) - (frequency[a] ?? 0))
    .slice(0, 10)

  for (const token of extra) {
    if (!seen.has(token)) {
      seen.add(token)
      candidates.push(token)
    }
  }

  const deduped = candidates.filter((term, index) => {
    if (!/[一-龥]/.test(term)) {
      return true
    }
    return !candidates.some(
      (other, otherIndex) =>
        otherIndex !== index &&
        other.length > term.length &&
        other.indexOf(term) >= 0
    )
  })

  return deduped.slice(0, 15).map((word) => ({
    word,
    hit: termHits(resumeLower, word),
  }))
}
