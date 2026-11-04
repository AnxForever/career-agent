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

import type {
  DimensionKey,
  Issue,
  ResumeStats,
  RoleKey,
  Severity,
  TargetAudience,
} from '@/types'
import type { Sections } from './text'
import { containsTerm, hasLink } from './text'

interface RoleContext {
  text: string
  sections: Sections
  bullets: string[]
  stats: ResumeStats
  target: TargetAudience
}

const TECH_TERMS = [
  'javascript',
  'typescript',
  'java',
  'python',
  'golang',
  'c++',
  'c#',
  'rust',
  'php',
  'ruby',
  'react',
  'vue',
  'angular',
  'node.js',
  'spring',
  'django',
  'flask',
  'kubernetes',
  'docker',
  'mysql',
  'redis',
  'mongodb',
  'postgresql',
  'linux',
  'git',
  'aws',
  '阿里云',
  '腾讯云',
  '微服务',
  '分布式',
  '算法',
  '机器学习',
  '深度学习',
  'pytorch',
  'tensorflow',
  'sql',
  '前端',
  '后端',
  '全栈',
  '运维',
  '数据分析',
  '大数据',
  'autocad',
  'solidworks',
  'catia',
  'ansys',
  'matlab',
  'labview',
  'plc',
  '单片机',
  '嵌入式',
  '电路',
  '机械设计',
  '结构设计',
  '工艺',
  '有限元',
  '仿真',
  '土木',
  '电气',
  '自动化',
  '通信',
  '射频',
  'fpga',
]

const PRODUCT_TERMS = [
  '需求',
  'prd',
  '用户调研',
  '竞品',
  '原型',
  '上线',
  '迭代',
  '用户增长',
  '留存',
  '转化',
  'dau',
  'mau',
  'gmv',
  'roi',
  'ab测试',
  'a/b',
  '活跃',
  '复购',
  '拉新',
  '促活',
  '社群',
  '活动策划',
  '运营',
  '产品经理',
  '用户反馈',
]

const PRODUCT_METRICS = [
  'dau',
  'mau',
  '留存',
  '转化',
  'gmv',
  'roi',
  '复购',
  '活跃',
  '拉新',
  '点击率',
  '完播率',
  '用户增长',
  '客单价',
  '渗透率',
]

const MARKET_TERMS = [
  '销售',
  '客户',
  '渠道',
  '业绩',
  '营收',
  '成交',
  '续约',
  '回款',
  '市场',
  '品牌',
  '投放',
  'sem',
  'seo',
  '广告',
  '线索',
  '客单价',
  '大客户',
  '地推',
  '赞助',
]

const MARKET_METRICS = [
  '销售额',
  '营收',
  'gmv',
  '成交',
  '转化率',
  '达成率',
  '回款',
  '客户数',
  '客单价',
  '排名',
  '线索',
  '续约率',
]

const DESIGN_TOOLS = [
  'figma',
  'sketch',
  'photoshop',
  'illustrator',
  'after effects',
  'c4d',
  'blender',
  'axure',
  'principle',
  'framer',
  'protopie',
  '手绘',
  '排版',
  '设计系统',
  '交互设计',
  '视觉设计',
  'ui',
  'ux',
]

const PORTFOLIO_TERMS = [
  '作品集',
  'portfolio',
  'behance',
  'dribbble',
  '站酷',
  'zcool',
  '个人网站',
  'github.io',
  'notion.site',
  'artstation',
]

const FINANCE_CERTS = [
  'cpa',
  'cfa',
  'acca',
  'frm',
  '证券从业',
  '基金从业',
  '期货从业',
  '银行从业',
  '初级会计',
  '中级会计',
  '注册会计师',
  '税务师',
]

const FINANCE_TOOLS = [
  'excel',
  'vba',
  'sql',
  'python',
  'bloomberg',
  'wind',
  'factset',
  'capital iq',
  'tableau',
  'power bi',
  'sap',
  'oracle',
  '用友',
  '金蝶',
  '财务建模',
  '估值',
]

const CONSULTING_TERMS = [
  '分析',
  '拆解',
  '假设',
  '模型',
  '方案',
  '结论',
  '建议',
  '洞察',
  '结构化',
  '行业研究',
  '竞品',
  '市场规模',
  '商业分析',
  '咨询',
]

const TEACHING_TERMS = [
  '教师',
  '授课',
  '教学',
  '班主任',
  '家教',
  '支教',
  '教研',
  '课程',
  '课堂',
  '学生',
  '备课',
  '试讲',
  '培训机构',
  '辅导',
]

const EDU_CERTS = ['教师资格', '教资', '普通话']

const RESEARCH_TERMS = [
  '论文',
  '科研',
  '实验',
  '课题',
  '实验室',
  '专利',
  '发表',
  'sci',
  '核心期刊',
  '大创',
  '国自然',
  '文献综述',
  '样本',
]

const MEDICAL_TERMS = [
  '医院',
  '临床',
  '护理',
  '医师',
  '护士',
  '规培',
  '门诊',
  '病房',
  '手术',
  '患者',
  '科室',
  '病区',
  '药学',
  '影像',
  '检验',
  '医生',
]

const MEDICAL_LICENSES = [
  '执业医师',
  '执业助理医师',
  '护士执业',
  '护士资格',
  '执业资格',
  '规培',
  '住院医师规范化培训',
  '职称',
  '资格证',
]

const LEGAL_TERMS = [
  '律师',
  '律所',
  '法务',
  '诉讼',
  '非诉',
  '合同审查',
  '尽职调查',
  '案件',
  '法院',
  '检察院',
  '仲裁',
  '合规',
  '法律检索',
  '法学',
]

const LEGAL_CERTS = ['法律职业资格', '法考', '律师执业', '司法考试', 'a证']

function makeIssue(
  id: string,
  severity: Severity,
  dimension: DimensionKey,
  title: string,
  detail: string,
  suggestion: string,
  example?: string
): Issue {
  return { id, severity, dimension, title, detail, suggestion, example }
}

function hasAny(textLower: string, terms: string[]): boolean {
  return terms.some((term) => containsTerm(textLower, term))
}

function buildTechIssues(textLower: string, context: RoleContext): Issue[] {
  const issues: Issue[] = []
  if (!hasAny(textLower, TECH_TERMS)) {
    issues.push(
      makeIssue(
        'role-tech-stack',
        'medium',
        'keywords',
        '没有看到技术栈 / 工程工具',
        '技术岗筛选时先找语言、框架、工具；工程岗则先找软件、设备和工艺。',
        '在技能模块按「熟练 / 掌握 / 了解」列出工具和能力；工程岗补充设备、标准或工艺。',
        '开发：TypeScript、React、MySQL；工程：SolidWorks、ANSYS、PLC'
      )
    )
  }

  const hasProjects = (context.sections.byKey.projects?.length ?? 0) > 0
  if (
    (context.target === 'campus' || context.target === 'intern') &&
    !hasProjects
  ) {
    issues.push(
      makeIssue(
        'role-tech-projects',
        'high',
        'structure',
        '技术岗没有项目经历',
        '校招/实习的技术岗，项目是判断动手能力的主要证据，课程列表替代不了。',
        '补 1–2 个能讲清「难点 + 你的动作 + 结果」的项目，附 GitHub 或 demo。',
        '校园二手交易平台 | 前端负责人 | 2024.09–2024.12：从 0 到 1 搭建 React + TypeScript 前端，服务 3000+ 用户'
      )
    )
  }
  return issues
}

function buildProductIssues(textLower: string): Issue[] {
  if (!hasAny(textLower, PRODUCT_TERMS)) {
    return [
      makeIssue(
        'role-product-signal',
        'high',
        'structure',
        '看不到产品/运营方向的经历',
        '简历里没有需求、调研、上线、活动或增长相关内容，和目标岗位对不上。',
        '把最相关的一段经历改写成「业务目标 → 你的动作 → 结果」，求职意向写清具体方向。'
      ),
    ]
  }
  if (!hasAny(textLower, PRODUCT_METRICS)) {
    return [
      makeIssue(
        'role-product-metric',
        'medium',
        'impact',
        '缺少产品/运营的结果指标',
        '这个方向看的是「做完之后发生了什么」，只写动作和流程很难判断水平。',
        '补 DAU、留存、转化率、GMV、复购等至少一个结果指标；没有绝对值就写相对变化。',
        '策划 618 活动，触达 5 万用户，新增活跃 1.2 万，转化率 8%'
      ),
    ]
  }
  return []
}

function buildMarketingIssues(textLower: string): Issue[] {
  if (!hasAny(textLower, MARKET_TERMS)) {
    return [
      makeIssue(
        'role-marketing-signal',
        'high',
        'structure',
        '看不到销售/市场相关经历',
        '没有客户、渠道、转化或业绩线索，招聘方无法判断你是否做过这个方向。',
        '把社团拉赞助、地推、社群带货等经历按「开拓 + 成交 + 结果」改写。'
      ),
    ]
  }
  if (!hasAny(textLower, MARKET_METRICS)) {
    return [
      makeIssue(
        'role-marketing-metric',
        'medium',
        'impact',
        '销售/市场业绩缺少数字',
        '这个方向最先看结果：卖了多少、转化多少、排名如何。',
        '补销售额、客户数、转化率或达成率；没有绝对值就用「团队前 10%」「区域第 2/28」。',
        '三个月完成销售目标的 120%，签约 18 家客户，回款 50 万元'
      ),
    ]
  }
  return []
}

function buildDesignIssues(textLower: string, text: string): Issue[] {
  const issues: Issue[] = []
  if (!hasLink(text) && !hasAny(textLower, PORTFOLIO_TERMS)) {
    issues.push(
      makeIssue(
        'role-design-portfolio',
        'high',
        'basics',
        '没有作品集链接',
        '设计岗没有作品集，基本等于没有简历；链接缺失或失效会被直接跳过。',
        '在基本信息第一行放可访问的作品集链接（站酷、Behance、个人站均可）。',
        '作品集：yourname.zcool.com.cn'
      )
    )
  }
  if (!hasAny(textLower, DESIGN_TOOLS)) {
    issues.push(
      makeIssue(
        'role-design-tools',
        'medium',
        'keywords',
        '没有看到设计工具',
        '招聘方需要确认你能独立产出和交付，工具与协作方式是基础信号。',
        '写出 Figma / Sketch / Adobe 系列等工具，并标注熟练程度或使用场景。'
      )
    )
  }
  return issues
}

function buildFinanceIssues(
  textLower: string,
  target: TargetAudience
): Issue[] {
  const issues: Issue[] = []
  if (!hasAny(textLower, FINANCE_CERTS)) {
    issues.push(
      makeIssue(
        'role-finance-cert',
        target === 'campus' ? 'medium' : 'low',
        'basics',
        '没有写金融/财会证书',
        '校招金融岗常把 CPA、CFA、从业资格当作筛选条件，缺失会明显吃亏。',
        '已通过就写全称 + 缩写 + 年份；在考就写「CFA Level II Candidate」或「备考中」。',
        'CPA（注册会计师）专业阶段已通过 4 科 / 2025'
      )
    )
  }
  if (!hasAny(textLower, FINANCE_TOOLS)) {
    issues.push(
      makeIssue(
        'role-finance-tools',
        'medium',
        'keywords',
        '没有看到财务/数据工具',
        'Excel、SQL、Wind、Bloomberg 等工具是金融岗的日常语言。',
        '在技能模块列出工具 + 熟练度 + 使用场景，例如「Excel（数据透视、VBA）」。'
      )
    )
  }
  return issues
}

function buildConsultingIssues(
  textLower: string,
  context: RoleContext
): Issue[] {
  const issues: Issue[] = []
  const ratio =
    context.stats.bulletCount > 0
      ? context.stats.quantifiedCount / context.stats.bulletCount
      : 0
  if (context.stats.bulletCount >= 4 && ratio < 0.5) {
    issues.push(
      makeIssue(
        'role-consulting-quant',
        'high',
        'impact',
        '量化条目不足（咨询/分析岗）',
        '咨询简历通常要求八成以上 bullet 带数字，只有职责描述会被认为「没有影响」。',
        '给每条 bullet 补规模、方法、结果三类数字；没有精确值可用合理估算并标注约数。',
        '访谈 25 位用户，输出 3 条假设并验证，推动改版后转化率 +12%'
      )
    )
  } else if (context.stats.bulletCount >= 4 && ratio < 0.8) {
    issues.push(
      makeIssue(
        'role-consulting-quant',
        'medium',
        'impact',
        '量化条目还不够（咨询/分析岗）',
        '这个方向默认每条经历都能说清影响，八成以上 bullet 带数字才稳。',
        '优先给最近一段经历补齐规模、方法和结果三类数字。'
      )
    )
  }
  if (!hasAny(textLower, CONSULTING_TERMS)) {
    issues.push(
      makeIssue(
        'role-consulting-structure',
        'low',
        'structure',
        '缺少问题拆解的信号',
        '咨询/分析岗看重你如何定义问题、拆解假设、得出结论。',
        '在项目里写清「问题 → 拆解 → 方法 → 结论/建议」，而不是只写执行动作。'
      )
    )
  }
  return issues
}

function buildEducationIssues(textLower: string): Issue[] {
  const teaching = hasAny(textLower, TEACHING_TERMS)
  const research = hasAny(textLower, RESEARCH_TERMS)
  const issues: Issue[] = []
  if (!teaching && !research) {
    issues.push(
      makeIssue(
        'role-education-signal',
        'high',
        'structure',
        '看不到教学或科研经历',
        '教育/科研方向需要授课、教研、实验或论文等硬证据。',
        '补教学实践（课时、班级、学生规模、成绩变化）或科研经历（课题、方法、产出）。'
      )
    )
  }
  if (teaching && !hasAny(textLower, EDU_CERTS)) {
    issues.push(
      makeIssue(
        'role-education-cert',
        'medium',
        'basics',
        '有教学经历，但没写教师资格证',
        '教师招聘通常先看资格证；有授课经历却没写证书，会被认为信息不完整。',
        '在基本信息或教育背景后写清「学段 + 学科 + 教师资格证 + 取得年份」。',
        '高中数学教师资格证 · 2024'
      )
    )
  }
  return issues
}

function buildMedicalLegalIssues(textLower: string): Issue[] {
  const medical = hasAny(textLower, MEDICAL_TERMS)
  const legal = hasAny(textLower, LEGAL_TERMS)
  const issues: Issue[] = []
  if (!medical && !legal) {
    issues.push(
      makeIssue(
        'role-regulated-signal',
        'medium',
        'structure',
        '看不到医疗/法律相关经历',
        '这两个方向都要求资质和实践证据，通用经历无法替代。',
        '补充医院/律所/法院实习、科室轮转或案件处理经历，并写清数量与结果。'
      )
    )
    return issues
  }
  if (medical && !hasAny(textLower, MEDICAL_LICENSES)) {
    issues.push(
      makeIssue(
        'role-medical-license',
        'high',
        'basics',
        '医疗/护理方向缺少执业资质',
        '医院筛选先看执业资格和规培，缺了这些基本不会进入下一轮。',
        '写清执业医师/护士执业/规培的类别、方向和取得时间；在考就写「备考中」。'
      )
    )
  }
  if (legal && !hasAny(textLower, LEGAL_CERTS)) {
    issues.push(
      makeIssue(
        'role-legal-cert',
        'high',
        'basics',
        '法律方向缺少法律职业资格',
        '律所和法务岗普遍把法考（法律职业资格）作为第一道门槛。',
        '写明「法律职业资格 A 证」及年份；未通过可写「客观题已通过 / 预计 2026 年通过」。'
      )
    )
  }
  return issues
}

export function buildRoleIssues(role: RoleKey, context: RoleContext): Issue[] {
  const textLower = context.text.toLowerCase()
  switch (role) {
    case 'tech':
      return buildTechIssues(textLower, context)
    case 'product':
      return buildProductIssues(textLower)
    case 'marketing':
      return buildMarketingIssues(textLower)
    case 'design':
      return buildDesignIssues(textLower, context.text)
    case 'finance':
      return buildFinanceIssues(textLower, context.target)
    case 'consulting':
      return buildConsultingIssues(textLower, context)
    case 'education':
      return buildEducationIssues(textLower)
    case 'medical-legal':
      return buildMedicalLegalIssues(textLower)
    case 'general':
      return []
    default:
      return []
  }
}
