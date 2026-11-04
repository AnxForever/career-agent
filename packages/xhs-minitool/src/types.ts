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

export type TargetAudience =
  | 'campus'
  | 'experienced'
  | 'intern'
  | 'career-change'

export type RoleKey =
  | 'general'
  | 'tech'
  | 'product'
  | 'marketing'
  | 'design'
  | 'finance'
  | 'consulting'
  | 'education'
  | 'medical-legal'

export type DimensionKey =
  | 'basics'
  | 'structure'
  | 'impact'
  | 'language'
  | 'keywords'
  | 'readability'

export type Severity = 'high' | 'medium' | 'low'

export interface ResumeInput {
  text: string
  jd?: string
  target: TargetAudience
  role?: RoleKey
}

export interface DimensionScore {
  key: DimensionKey
  label: string
  score: number
  weight: number
  detail: string
}

export interface Issue {
  id: string
  severity: Severity
  dimension: DimensionKey
  title: string
  detail: string
  evidence?: string
  suggestion: string
  example?: string
}

export interface JdKeyword {
  word: string
  hit: boolean
}

export interface JdMatch {
  keywords: JdKeyword[]
  hitRate: number
}

export interface ResumeStats {
  charCount: number
  lineCount: number
  bulletCount: number
  quantifiedCount: number
  weakVerbCount: number
  strongVerbCount: number
  fillerCount: number
  sectionCount: number
  hasContact: boolean
  hasSkills: boolean
  avgBulletLength: number
}

export interface ScoreResult {
  total: number
  grade: string
  gradeLabel: string
  summary: string
  role: RoleKey
  dimensions: DimensionScore[]
  issues: Issue[]
  stats: ResumeStats
  jdMatch?: JdMatch
}
