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
  FILLER_WORDS,
  FIRST_PERSON,
  LENGTH_RANGE,
  WEAK_VERBS,
} from '@/data/lexicon'
import type {
  DimensionKey,
  Issue,
  JdMatch,
  ResumeStats,
  RoleKey,
  Severity,
  TargetAudience,
} from '@/types'
import {
  countDuplicateLines,
  countOccurrences,
  findBulletsMatching,
  isQuantified,
  truncate,
} from './metrics'
import { buildRoleIssues } from './roleRules'
import type { Sections } from './text'
import { countDateFormats, hasLink, hasTargetRole } from './text'

export interface RuleContext {
  text: string
  lines: string[]
  sections: Sections
  bullets: string[]
  stats: ResumeStats
  target: TargetAudience
  role?: RoleKey
  jdMatch?: JdMatch
}

const SEVERITY_RANK: Record<Severity, number> = {
  high: 3,
  medium: 2,
  low: 1,
}

function makeIssue(
  id: string,
  severity: Severity,
  dimension: DimensionKey,
  title: string,
  detail: string,
  suggestion: string,
  evidence?: string,
  example?: string
): Issue {
  return {
    id,
    severity,
    dimension,
    title,
    detail,
    suggestion,
    evidence,
    example,
  }
}

function joinEvidence(items: string[]): string | undefined {
  if (items.length === 0) {
    return undefined
  }
  return items.map((item) => truncate(item)).join('；')
}

export function buildIssues(context: RuleContext): Issue[] {
  const { text, lines, sections, bullets, stats, target, role, jdMatch } =
    context
  const issues: Issue[] = []

  if (!stats.hasContact) {
    issues.push(
      makeIssue(
        'contact',
        'high',
        'basics',
        '缺少联系方式',
        '没有检测到手机号或邮箱，招聘方无法联系你。',
        '在简历顶部写清手机号、邮箱、所在城市和求职意向。',
        undefined,
        '张三 | 138-0000-0000 | zhangsan@example.com | 北京 | 求职意向：产品经理'
      )
    )
  }

  if (!hasTargetRole(text)) {
    issues.push(
      makeIssue(
        'target-role',
        'medium',
        'basics',
        '没有写求职意向',
        '招聘方需要先判断你想做什么岗位。',
        '在基本信息里加一行「求职意向：具体岗位」。',
        undefined,
        '求职意向：产品经理（B 端 / 数据方向）'
      )
    )
  }

  const hasWork = (sections.byKey.work?.length ?? 0) > 0
  const hasProjects = (sections.byKey.projects?.length ?? 0) > 0
  if (!hasWork && !hasProjects) {
    issues.push(
      makeIssue(
        'no-experience',
        'high',
        'structure',
        '没有识别到工作或项目经历',
        '简历的主体应该是你做过什么，而不是自我评价。',
        '至少写 1 段工作/实习经历，或 2 个项目经历，每段 2–4 条 bullet。',
        undefined,
        '项目经历：校园二手交易平台 | 前端负责人 | 2025.03–2025.06'
      )
    )
  }

  if ((sections.byKey.education?.length ?? 0) === 0) {
    issues.push(
      makeIssue(
        'no-education',
        'medium',
        'structure',
        '没有识别到教育背景',
        '校招和实习简历里，教育背景是硬性信息。',
        '补充学校、专业、学历、起止时间和相关课程/GPA。',
        undefined,
        '教育背景：XX 大学 | 计算机科学与技术 | 本科 | 2022.09–2026.06'
      )
    )
  }

  if ((sections.byKey.skills?.length ?? 0) === 0) {
    issues.push(
      makeIssue(
        'no-skills',
        'medium',
        'keywords',
        '没有独立的技能模块',
        '技能散落在经历里，招聘方和系统都很难快速抓取关键词。',
        '加一个「专业技能」模块，按「熟练 / 掌握 / 了解」分组列 6–10 项。',
        undefined,
        '专业技能：Python（熟练）、SQL（熟练）、Tableau（掌握）、A/B 测试（掌握）'
      )
    )
  }

  const ratio =
    stats.bulletCount > 0 ? stats.quantifiedCount / stats.bulletCount : 0
  if (stats.bulletCount > 0 && stats.quantifiedCount === 0) {
    issues.push(
      makeIssue(
        'no-quantification',
        'high',
        'impact',
        '没有任何量化成果',
        '每条经历都在说「做了什么」，没有说「做成了什么」。',
        '至少给 3 条 bullet 补上数字：规模、效率、增长、成本、排名。',
        joinEvidence(
          bullets.filter((bullet) => !isQuantified(bullet)).slice(0, 2)
        ),
        '把「优化了页面加载速度」改成「将首屏加载时间从 3.2s 降到 1.1s（-65%）」'
      )
    )
  } else if (stats.bulletCount >= 4 && ratio < 0.3) {
    issues.push(
      makeIssue(
        'low-quantification',
        'medium',
        'impact',
        `量化描述偏少（${stats.quantifiedCount}/${stats.bulletCount} 条）`,
        '大部分 bullet 只有动作，没有结果，说服力不够。',
        '优先给最近一段经历补 2–3 个数字，再往前补。',
        joinEvidence(
          bullets.filter((bullet) => !isQuantified(bullet)).slice(0, 2)
        ),
        '「负责社群运营」→「运营 3 个 500 人社群，月活跃率从 18% 提升到 41%」'
      )
    )
  }

  const weakRatio =
    stats.bulletCount > 0 ? stats.weakVerbCount / stats.bulletCount : 0
  if (weakRatio > 0.25) {
    issues.push(
      makeIssue(
        'weak-verbs',
        weakRatio > 0.5 ? 'high' : 'medium',
        'language',
        `弱动词使用偏多（${stats.weakVerbCount}/${stats.bulletCount} 条）`,
        '「负责 / 参与 / 协助」只说明你在场，不说明你主导了什么。',
        '把弱动词换成强动词：主导、搭建、设计、优化、推动、落地。',
        joinEvidence(findBulletsMatching(bullets, WEAK_VERBS).slice(0, 2)),
        '「负责用户增长」→「主导用户增长，3 个月新增 2 万注册用户」'
      )
    )
  }

  const fillers = FILLER_WORDS.filter((word) => text.indexOf(word) >= 0)
  if (fillers.length > 0) {
    issues.push(
      makeIssue(
        'filler-words',
        'medium',
        'language',
        `出现 ${fillers.length} 个空话词`,
        '空话词占篇幅，却不提供任何新信息。',
        '删掉这些词，用具体事实或结果替代。',
        truncate(fillers.join('、'), 60)
      )
    )
  }

  const firstPerson = countOccurrences(text, FIRST_PERSON)
  if (firstPerson > 0) {
    issues.push(
      makeIssue(
        'first-person',
        'low',
        'language',
        '出现了第一人称',
        '简历默认以「我」为主语，写「我负责」反而显得啰嗦。',
        '删掉「我 / 本人」，直接以动词开头。',
        undefined,
        '「我负责了活动策划」→「策划并落地 3 场线下活动，到场 600+ 人」'
      )
    )
  }

  const [min, max] = LENGTH_RANGE[target]
  if (stats.charCount < min * 0.8) {
    issues.push(
      makeIssue(
        'too-short',
        'medium',
        'readability',
        `篇幅偏短（${stats.charCount} 字）`,
        '信息量不足以支撑一次完整的筛选。',
        `写到 ${min}–${max} 字，优先补经历和量化结果。`,
        undefined
      )
    )
  } else if (stats.charCount > max * 1.3) {
    issues.push(
      makeIssue(
        'too-long',
        'medium',
        'readability',
        `篇幅偏长（${stats.charCount} 字）`,
        '招聘方初筛通常只有 10–20 秒，过长会稀释重点。',
        `压缩到 ${min}–${max} 字，删掉与目标岗位无关的经历。`,
        undefined
      )
    )
  }

  const longBullets = bullets.filter((bullet) => bullet.length > 100)
  if (longBullets.length > 0) {
    issues.push(
      makeIssue(
        'long-bullets',
        'medium',
        'readability',
        `${longBullets.length} 条描述过长`,
        '一条 bullet 超过 100 字，重点会被淹没。',
        '每条控制在一行到两行，按「动作 + 方法 + 结果」拆开。',
        joinEvidence(longBullets.slice(0, 2))
      )
    )
  }

  const shortBullets = bullets.filter((bullet) => bullet.length < 12)
  if (bullets.length >= 4 && shortBullets.length / bullets.length > 0.3) {
    issues.push(
      makeIssue(
        'short-bullets',
        'low',
        'readability',
        `${shortBullets.length} 条描述过短`,
        '只有关键词，没有动作和结果。',
        '补成「做了什么 + 怎么做的 + 结果如何」。',
        joinEvidence(shortBullets.slice(0, 2))
      )
    )
  }

  if (countDateFormats(text) > 2) {
    issues.push(
      makeIssue(
        'date-format',
        'low',
        'structure',
        '日期格式不统一',
        '同一份简历里出现多种日期写法，显得不专业。',
        '统一成 YYYY.MM 或 YYYY 年 M 月，全文只保留一种。',
        undefined
      )
    )
  }

  const duplicates = countDuplicateLines(lines)
  if (duplicates > 0) {
    issues.push(
      makeIssue(
        'duplicates',
        'low',
        'readability',
        `发现 ${duplicates} 行重复内容`,
        '重复描述会浪费篇幅，也会让招聘方怀疑真实性。',
        '合并重复项，保留信息量最大的一条。',
        undefined
      )
    )
  }

  if (!hasLink(text)) {
    issues.push(
      makeIssue(
        'no-link',
        'low',
        'basics',
        '没有作品链接',
        'GitHub、作品集或 LinkedIn 能显著增加可信度。',
        '加一行链接；没有的话，用项目描述里的可验证成果替代。',
        undefined,
        'GitHub：github.com/yourname'
      )
    )
  }

  if (jdMatch && jdMatch.keywords.length > 0 && jdMatch.hitRate < 0.5) {
    const missing = jdMatch.keywords
      .filter((keyword) => !keyword.hit)
      .slice(0, 6)
      .map((keyword) => keyword.word)
    issues.push(
      makeIssue(
        'jd-gap',
        'medium',
        'keywords',
        `JD 关键词命中率偏低（${Math.round(jdMatch.hitRate * 100)}%）`,
        '简历里缺少 JD 反复强调的技能或工具。',
        '把真实具备的缺失关键词补进技能模块或对应经历，不要硬编。',
        missing.join('、')
      )
    )
  }

  const roleIssues = buildRoleIssues(role ?? 'general', {
    text,
    sections,
    bullets,
    stats,
    target,
  })
  const hasPortfolioIssue = roleIssues.some(
    (issue) => issue.id === 'role-design-portfolio'
  )

  const merged = hasPortfolioIssue
    ? issues.filter((issue) => issue.id !== 'no-link')
    : issues

  return [...merged, ...roleIssues].sort(
    (a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]
  )
}
