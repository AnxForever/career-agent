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
  DIMENSION_LABELS,
  FILLER_WORDS,
  LENGTH_RANGE,
  STRONG_VERBS,
  WEAK_VERBS,
  WEIGHTS,
} from '@/data/lexicon'
import { ROLE_PROFILES } from '@/data/roles'
import type {
  DimensionKey,
  DimensionScore,
  JdMatch,
  ResumeInput,
  ResumeStats,
  ScoreResult,
  TargetAudience,
} from '@/types'
import {
  average,
  clamp,
  countBulletsMatching,
  countDuplicateLines,
  countOccurrences,
  countSkillItems,
  isQuantified,
  letterCount,
} from './metrics'
import { buildIssues } from './rules'
import {
  hasContact as detectContact,
  detectSections,
  extractBullets,
  extractJdKeywords,
  hasCity,
  hasEmail,
  hasLink,
  hasPhone,
  hasTargetRole,
  isBullet,
  normalizeText,
  splitLines,
} from './text'

function scoreBasics(text: string): number {
  let score = 0
  if (hasPhone(text)) {
    score += 25
  }
  if (hasEmail(text)) {
    score += 25
  }
  if (hasCity(text)) {
    score += 15
  }
  if (hasTargetRole(text)) {
    score += 15
  }
  if (hasLink(text)) {
    score += 20
  }
  if (!hasPhone(text) && !hasEmail(text)) {
    return Math.min(score, 15)
  }
  return clamp(score)
}

function scoreStructure(
  sectionCount: number,
  hasEducation: boolean,
  hasWork: boolean,
  hasProjects: boolean,
  hasSkills: boolean,
  bulletCount: number
): number {
  let score = 0
  if (hasEducation) {
    score += 20
  }
  if (hasWork) {
    score += 25
  }
  if (hasProjects) {
    score += 20
  }
  if (hasSkills) {
    score += 15
  }
  if (sectionCount >= 4) {
    score += 10
  }
  if (bulletCount >= 8) {
    score += 10
  }
  return clamp(score)
}

function scoreImpact(stats: ResumeStats): number {
  if (stats.bulletCount === 0) {
    return 10
  }
  const ratio = stats.quantifiedCount / stats.bulletCount
  let score = 5
  if (ratio >= 0.9) {
    score = 100
  } else if (ratio >= 0.8) {
    score = 94
  } else if (ratio >= 0.7) {
    score = 86
  } else if (ratio >= 0.6) {
    score = 78
  } else if (ratio >= 0.5) {
    score = 70
  } else if (ratio >= 0.4) {
    score = 60
  } else if (ratio >= 0.3) {
    score = 50
  } else if (ratio >= 0.2) {
    score = 35
  } else if (ratio > 0) {
    score = 20
  }
  if (stats.bulletCount < 4) {
    score = Math.min(score, 60)
  }
  return clamp(score)
}

function scoreLanguage(stats: ResumeStats): number {
  if (stats.bulletCount === 0) {
    return 40
  }
  const weakRatio = stats.weakVerbCount / stats.bulletCount
  let score = 92 - weakRatio * 80
  score -= Math.min(25, stats.fillerCount * 5)
  score += Math.min(8, stats.strongVerbCount * 1.5)
  return clamp(score, 0, 98)
}

function scoreKeywords(
  jdMatch: JdMatch | undefined,
  hasSkills: boolean,
  skillItemCount: number
): number {
  if (jdMatch && jdMatch.keywords.length > 0) {
    const ratio = jdMatch.hitRate
    if (ratio >= 0.85) {
      return 100
    }
    if (ratio >= 0.7) {
      return 92
    }
    if (ratio >= 0.5) {
      return 80
    }
    if (ratio >= 0.3) {
      return 60
    }
    if (ratio > 0) {
      return 40
    }
    return 15
  }
  if (!hasSkills) {
    return 25
  }
  if (skillItemCount >= 8) {
    return 90
  }
  if (skillItemCount >= 5) {
    return 75
  }
  if (skillItemCount >= 3) {
    return 55
  }
  return 35
}

function scoreReadability(
  stats: ResumeStats,
  lines: string[],
  target: TargetAudience
): number {
  let score = 100
  const avg = stats.avgBulletLength
  if (avg < 15) {
    score -= 40
  } else if (avg < 25) {
    score -= 20
  } else if (avg > 100) {
    score -= 45
  } else if (avg > 70) {
    score -= 20
  }

  const longParagraphs = lines.filter(
    (line) => line.length > 150 && !isBullet(line)
  ).length
  score -= Math.min(30, longParagraphs * 10)

  score -= Math.min(20, countDuplicateLines(lines) * 10)

  const [min, max] = LENGTH_RANGE[target]
  if (stats.charCount < min * 0.8) {
    score -= 25
  } else if (stats.charCount < min) {
    score -= 15
  } else if (stats.charCount > max * 1.3) {
    score -= 25
  } else if (stats.charCount > max) {
    score -= 15
  }

  return clamp(score)
}

function buildStats(
  text: string,
  lines: string[],
  bullets: string[],
  sectionCount: number,
  hasSkills: boolean
): ResumeStats {
  return {
    charCount: letterCount(text),
    lineCount: lines.length,
    bulletCount: bullets.length,
    quantifiedCount: bullets.filter(isQuantified).length,
    weakVerbCount: countBulletsMatching(bullets, WEAK_VERBS),
    strongVerbCount: countBulletsMatching(bullets, STRONG_VERBS),
    fillerCount: countOccurrences(text, FILLER_WORDS),
    sectionCount,
    hasContact: detectContact(text),
    hasSkills,
    avgBulletLength: Math.round(
      average(bullets.map((bullet) => bullet.length))
    ),
  }
}

function gradeOf(total: number): { grade: string; gradeLabel: string } {
  if (total >= 85) {
    return { grade: 'A', gradeLabel: '竞争力强' }
  }
  if (total >= 75) {
    return { grade: 'B+', gradeLabel: '不错，还能更好' }
  }
  if (total >= 65) {
    return { grade: 'B', gradeLabel: '及格，但容易被筛掉' }
  }
  if (total >= 50) {
    return { grade: 'C', gradeLabel: '问题明显，建议重写' }
  }
  return { grade: 'D', gradeLabel: '需要系统重做' }
}

function summaryOf(total: number, dimensions: DimensionScore[]): string {
  if (total >= 85) {
    return '整体扎实，再把最弱的一项补上就很有竞争力。'
  }
  if (total >= 75) {
    return '基础不错，补上量化成果会更有说服力。'
  }
  let lowest = dimensions[0]
  for (const dimension of dimensions) {
    if (lowest && dimension.score < lowest.score) {
      lowest = dimension
    }
  }
  const messages: Record<DimensionKey, string> = {
    basics: '基础信息不完整，可能直接被筛掉。',
    structure: '结构不清，招聘方很难快速找到重点。',
    impact: '量化不足，是这份简历最大的问题。',
    language: '表达偏弱，成果感不足。',
    keywords: '和岗位关键词的匹配度偏低。',
    readability: '信息密度和可读性需要调整。',
  }
  return lowest ? messages[lowest.key] : '还有几项明显短板，建议逐条修改。'
}

export function scoreResume(input: ResumeInput): ScoreResult {
  const text = normalizeText(input.text)
  const lines = splitLines(text)
  const sections = detectSections(lines)
  const bullets = extractBullets(lines, sections)
  const role = input.role ?? 'general'

  const hasEducation = (sections.byKey.education?.length ?? 0) > 0
  const hasWork = (sections.byKey.work?.length ?? 0) > 0
  const hasProjects = (sections.byKey.projects?.length ?? 0) > 0
  const hasSkills = (sections.byKey.skills?.length ?? 0) > 0
  const skillItemCount = countSkillItems(sections.byKey.skills ?? [])

  let jdMatch: JdMatch | undefined
  if (input.jd && input.jd.trim().length > 0) {
    const keywords = extractJdKeywords(input.jd, text)
    if (keywords && keywords.length > 0) {
      const hits = keywords.filter((keyword) => keyword.hit).length
      jdMatch = { keywords, hitRate: hits / keywords.length }
    }
  }

  const stats = buildStats(text, lines, bullets, sections.count, hasSkills)
  const baseWeights = WEIGHTS[input.target]
  const bias = ROLE_PROFILES[role].weightBias
  const weightFor = (key: DimensionKey): number =>
    Math.max(1, baseWeights[key] + (bias[key] ?? 0))
  const weights: Record<DimensionKey, number> = {
    basics: weightFor('basics'),
    structure: weightFor('structure'),
    impact: weightFor('impact'),
    language: weightFor('language'),
    keywords: weightFor('keywords'),
    readability: weightFor('readability'),
  }

  const dimensions: DimensionScore[] = [
    {
      key: 'basics',
      label: DIMENSION_LABELS.basics,
      score: scoreBasics(text),
      weight: weights.basics,
      detail: `${
        [
          hasPhone(text),
          hasEmail(text),
          hasCity(text),
          hasTargetRole(text),
          hasLink(text),
        ].filter(Boolean).length
      }/5 项基础信息完整`,
    },
    {
      key: 'structure',
      label: DIMENSION_LABELS.structure,
      score: scoreStructure(
        sections.count,
        hasEducation,
        hasWork,
        hasProjects,
        hasSkills,
        bullets.length
      ),
      weight: weights.structure,
      detail: `${sections.count} 个模块 / ${bullets.length} 条描述`,
    },
    {
      key: 'impact',
      label: DIMENSION_LABELS.impact,
      score: scoreImpact(stats),
      weight: weights.impact,
      detail: `${stats.quantifiedCount}/${stats.bulletCount} 条含量化结果`,
    },
    {
      key: 'language',
      label: DIMENSION_LABELS.language,
      score: Math.round(scoreLanguage(stats)),
      weight: weights.language,
      detail: `${stats.weakVerbCount} 条弱动词 / ${stats.strongVerbCount} 条强动词`,
    },
    {
      key: 'keywords',
      label: DIMENSION_LABELS.keywords,
      score: scoreKeywords(jdMatch, hasSkills, skillItemCount),
      weight: weights.keywords,
      detail: jdMatch
        ? `JD 关键词命中 ${Math.round(jdMatch.hitRate * 100)}%`
        : `技能模块${hasSkills ? ` ${skillItemCount} 项` : '缺失'}`,
    },
    {
      key: 'readability',
      label: DIMENSION_LABELS.readability,
      score: scoreReadability(stats, lines, input.target),
      weight: weights.readability,
      detail: `平均 ${stats.avgBulletLength} 字 / 全文 ${stats.charCount} 字`,
    },
  ]

  const weightSum = dimensions.reduce(
    (sum, dimension) => sum + dimension.weight,
    0
  )
  let total = Math.round(
    dimensions.reduce(
      (sum, dimension) => sum + dimension.score * dimension.weight,
      0
    ) / weightSum
  )

  const [minLength] = LENGTH_RANGE[input.target]
  if (stats.bulletCount < 6) {
    total = Math.min(total, 85)
  } else if (stats.bulletCount < 8) {
    total = Math.min(total, 90)
  }
  if (stats.charCount < minLength * 0.8) {
    total = Math.min(total, 88)
  }

  const { grade, gradeLabel } = gradeOf(total)
  const issues = buildIssues({
    text,
    lines,
    sections,
    bullets,
    stats,
    target: input.target,
    role,
    jdMatch,
  })

  return {
    total,
    grade,
    gradeLabel,
    summary: summaryOf(total, dimensions),
    role,
    dimensions,
    issues,
    stats,
    jdMatch,
  }
}
