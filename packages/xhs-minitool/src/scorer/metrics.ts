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

import { ACHIEVEMENT_UNITS } from '@/data/lexicon'

export function clamp(value: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, value))
}

export function average(values: number[]): number {
  if (values.length === 0) {
    return 0
  }
  let sum = 0
  for (const value of values) {
    sum += value
  }
  return sum / values.length
}

export function truncate(text: string, max = 42): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= max) {
    return clean
  }
  return `${clean.slice(0, max - 1)}…`
}

export function countOccurrences(text: string, words: string[]): number {
  const lower = text.toLowerCase()
  let count = 0
  for (const word of words) {
    const needle = word.toLowerCase()
    let index = lower.indexOf(needle)
    while (index >= 0) {
      count += 1
      index = lower.indexOf(needle, index + needle.length)
    }
  }
  return count
}

export function countBulletsMatching(
  bullets: string[],
  words: string[]
): number {
  return bullets.filter((bullet) => {
    const lower = bullet.toLowerCase()
    return words.some((word) => lower.indexOf(word.toLowerCase()) >= 0)
  }).length
}

export function findBulletsMatching(
  bullets: string[],
  words: string[]
): string[] {
  return bullets.filter((bullet) => {
    const lower = bullet.toLowerCase()
    return words.some((word) => lower.indexOf(word.toLowerCase()) >= 0)
  })
}

export function isQuantified(text: string): boolean {
  if (ACHIEVEMENT_UNITS.test(text)) {
    return true
  }
  return /(?:^|\s)(?:top|rank|no\.?\s*\d+|前\s*\d+)(?:\s|$)/i.test(text)
}

export function countDuplicateLines(lines: string[]): number {
  const seen = new Set<string>()
  let duplicates = 0
  for (const line of lines) {
    const key = line.replace(/\s+/g, '').toLowerCase()
    if (key.length < 6) {
      continue
    }
    if (seen.has(key)) {
      duplicates += 1
    } else {
      seen.add(key)
    }
  }
  return duplicates
}

export function countSkillItems(lines: string[]): number {
  if (lines.length === 0) {
    return 0
  }
  const joined = lines.join('，')
  return joined
    .split(/[,，、/|;；\n]/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0).length
}

export function letterCount(text: string): number {
  return text.replace(/\s+/g, '').length
}
