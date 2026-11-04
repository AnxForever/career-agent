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

import type { DimensionKey, RoleKey } from '@/types'

export interface RoleProfile {
  key: RoleKey
  label: string
  emphasis: string[]
  orderTip: string
  weightBias: Partial<Record<DimensionKey, number>>
}

/**
 * Role-specific guidance, distilled from public resume guides:
 * Harvard OCS / MIT CAPD (action verb + impact + numbers), consulting resume
 * norms (80%+ quantified bullets, problem-solving signal), design portfolio
 * research (portfolio link is a hard gate), finance (CPA/CFA and tool names),
 * Chinese campus recruiting write-ups (tech/product/ops differences), and
 * teacher / medical / legal qualification requirements.
 */
export const ROLE_PROFILES: Record<RoleKey, RoleProfile> = {
  general: {
    key: 'general',
    label: '通用',
    emphasis: [
      '每条经历写「动作 + 对象 + 量化结果」，而不是岗位职责',
      '一页、倒序、与目标 JD 的关键词对齐',
      '把最强的证据放进前 1/3 页面',
    ],
    orderTip:
      '通用顺序：基本信息 → 教育/工作经历 → 项目 → 技能 → 证书。按目标岗位把最相关的模块往前放。',
    weightBias: {},
  },
  tech: {
    key: 'tech',
    label: '技术研发',
    emphasis: [
      '技术栈、项目落地和性能/规模指标',
      '项目写清「技术难点 + 你的动作 + 结果」',
      'GitHub、开源或可访问的 demo 是加分项',
      '机械 / 土木 / 电子等工程岗改列软件、参数与验证结果',
    ],
    orderTip:
      '校招：教育 → 项目 → 实习 → 技能；社招：工作 → 项目 → 技能 → 教育。',
    weightBias: {
      basics: -3,
      structure: 2,
      impact: 3,
      keywords: 4,
      readability: -2,
    },
  },
  product: {
    key: 'product',
    label: '产品运营',
    emphasis: [
      '需求洞察、数据闭环和上线结果',
      '写清 DAU / 留存 / 转化 / GMV 等结果指标',
      '体现跨团队推动和取舍，而不只是「负责」',
    ],
    orderTip:
      '经历按「业务目标 → 你的动作 → 结果」组织；求职意向写到具体方向（如 B 端 / 内容社区）。',
    weightBias: {
      basics: -2,
      impact: 2,
      language: 1,
      keywords: 3,
      readability: -1,
    },
  },
  marketing: {
    key: 'marketing',
    label: '市场销售',
    emphasis: [
      '销售额、客户数、转化率、渠道和排名',
      '没有绝对值就用达成率、相对排名和过程指标',
      '每条经历写「开拓 + 成交 + 结果对比」',
    ],
    orderTip:
      '把最强的一段业绩放最前；求职意向写清销售类型（大客户 / 渠道 / 电销）。',
    weightBias: {
      basics: -2,
      structure: -1,
      impact: 4,
      language: 1,
      keywords: 2,
      readability: -1,
    },
  },
  design: {
    key: 'design',
    label: '设计创意',
    emphasis: [
      '作品集链接是第一硬指标',
      '案例讲清问题、取舍、过程和业务结果',
      'Figma / Sketch / Adobe 等工具与协作方式',
    ],
    orderTip:
      '基本信息第一行放作品集链接；经历围绕 3–5 个案例写「改了什么、结果如何」。',
    weightBias: {
      basics: 4,
      structure: -1,
      impact: 1,
      language: 1,
      keywords: -2,
      readability: 3,
    },
  },
  finance: {
    key: 'finance',
    label: '金融财会',
    emphasis: [
      'CPA / CFA / 从业资格等证书',
      'Excel、SQL、Bloomberg / Wind 等工具',
      '交易或模型类型，以及零差错记录',
    ],
    orderTip: '校招：教育 → 实习 → 证书 → 技能；社招：经历 → 证书 → 教育。',
    weightBias: {
      basics: 4,
      structure: 1,
      impact: 2,
      language: 1,
      keywords: 2,
      readability: -1,
    },
  },
  consulting: {
    key: 'consulting',
    label: '咨询分析',
    emphasis: [
      '八成以上 bullet 带数字',
      '问题拆解与结构化表达',
      '领导力、协作和可验证的影响',
    ],
    orderTip:
      '一页、教育在前、倒序；每条 bullet 用「动作 + 方法 + 量化结果」。',
    weightBias: {
      basics: -2,
      structure: 3,
      impact: 4,
      language: 1,
      readability: 2,
    },
  },
  education: {
    key: 'education',
    label: '教育科研',
    emphasis: [
      '教师资格证 / 普通话等硬门槛',
      '课时、班级、学生规模和成绩提升',
      '教研、班主任或论文/课题等产出',
    ],
    orderTip: '教学/科研经历放前 1/3；资格证写在基本信息或紧随教育背景。',
    weightBias: {
      basics: 3,
      structure: 2,
      impact: 1,
      keywords: 1,
    },
  },
  'medical-legal': {
    key: 'medical-legal',
    label: '医疗法律',
    emphasis: [
      '执业医师 / 护士执业 / 法律职业资格等资质',
      '规培、科室轮转或案件/项目数量',
      '零差错、患者/客户反馈等结果',
    ],
    orderTip:
      '资质证书放在教育之后、经历之前；医疗写到二级学科，法律写明案件类型。',
    weightBias: {
      basics: 5,
      structure: 2,
      impact: 1,
      language: 1,
      keywords: 1,
      readability: -1,
    },
  },
}

export const ROLE_ORDER: RoleKey[] = [
  'general',
  'tech',
  'product',
  'marketing',
  'design',
  'finance',
  'consulting',
  'education',
  'medical-legal',
]
