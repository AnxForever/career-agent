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

import { describe, expect, it } from 'vitest'

import { scoreResume } from './score'

const STRONG_RESUME = `张三
电话：13800138000
邮箱：zhangsan@example.com
城市：北京
求职意向：前端开发工程师
GitHub：github.com/zhangsan

教育背景
XX大学 | 计算机科学与技术 | 本科 | 2022.09–2026.06
GPA：3.8/4.0

工作经历
字节跳动 | 前端开发实习生 | 2025.06–2025.09
- 主导重构内容管理后台的表格组件，将首屏渲染时间从 3.2s 降到 1.1s（-65%）
- 搭建自动化测试流程，覆盖 120 个核心用例，回归时间从 2 小时缩短到 15 分钟
- 推动设计系统落地，统一 18 个业务页面的组件规范

项目经历
校园二手交易平台 | 前端负责人 | 2024.09–2024.12
- 从 0 到 1 搭建 React + TypeScript 前端，服务 3000+ 注册用户
- 优化图片懒加载，将首屏加载时间降低 40%
- 设计并实现 12 个可复用组件，开发效率提升 30%

专业技能
- 熟练：JavaScript、TypeScript、React、Vue
- 掌握：Node.js、Webpack、Vite
- 了解：Docker、Kubernetes

奖项荣誉
- 2024 年蓝桥杯省赛一等奖`

const WEAK_RESUME = `个人简历
我认真负责，积极向上，团队合作能力强。

工作经历
某公司 运营 2023-2024
- 负责日常运营
- 参与活动策划
- 协助团队完成工作`

describe('scoreResume', () => {
  it('scores a complete, quantified resume above a weak one', () => {
    const strong = scoreResume({ text: STRONG_RESUME, target: 'campus' })
    const weak = scoreResume({ text: WEAK_RESUME, target: 'campus' })

    expect(strong.total).toBeGreaterThan(weak.total)
    expect(strong.total).toBeGreaterThanOrEqual(75)
    expect(weak.total).toBeLessThan(60)

    for (const dimension of [...strong.dimensions, ...weak.dimensions]) {
      expect(Number.isInteger(dimension.score)).toBe(true)
    }
  })

  it('detects contact, sections and quantified bullets', () => {
    const result = scoreResume({ text: STRONG_RESUME, target: 'campus' })

    expect(result.stats.hasContact).toBe(true)
    expect(result.stats.sectionCount).toBeGreaterThanOrEqual(4)
    expect(result.stats.bulletCount).toBeGreaterThanOrEqual(6)
    expect(result.stats.quantifiedCount).toBeGreaterThanOrEqual(4)
  })

  it('raises the expected issues for a weak resume', () => {
    const result = scoreResume({ text: WEAK_RESUME, target: 'campus' })
    const ids = result.issues.map((issue) => issue.id)

    expect(ids).toContain('contact')
    expect(ids).toContain('no-quantification')
    expect(ids).toContain('weak-verbs')
    expect(ids).toContain('filler-words')
  })

  it('matches JD keywords and reports missing ones', () => {
    const result = scoreResume({
      text: STRONG_RESUME,
      target: 'campus',
      jd: '负责 React 前端开发，熟悉 TypeScript、Node.js，有数据分析经验优先。',
    })

    expect(result.jdMatch).toBeDefined()
    expect(result.jdMatch?.keywords.length).toBeGreaterThan(0)
    expect(result.jdMatch?.hitRate).toBeGreaterThan(0)

    const missing = result.jdMatch?.keywords
      .filter((keyword) => !keyword.hit)
      .map((keyword) => keyword.word)
    expect(missing).toContain('数据分析')
  })

  it('handles an empty resume without throwing', () => {
    const result = scoreResume({ text: '', target: 'campus' })

    expect(result.total).toBeGreaterThanOrEqual(0)
    expect(result.total).toBeLessThan(30)
    expect(result.stats.bulletCount).toBe(0)
    expect(result.issues.length).toBeGreaterThan(0)
  })

  it('detects English section headings', () => {
    const result = scoreResume({
      text: `John Doe
john@example.com

Education
MIT | Computer Science | 2020-2024

Experience
Google | Engineer | 2024-2025
- Built a service that reduced latency by 40%

Skills
JavaScript, React, Node.js`,
      target: 'experienced',
    })

    expect(result.stats.sectionCount).toBeGreaterThanOrEqual(3)
    expect(result.stats.hasSkills).toBe(true)
  })

  it('matches a Chinese compound across adjacent phrases', () => {
    const result = scoreResume({
      text: `张三
电话：13800138000
邮箱：zhangsan@example.com
求职意向：运营

工作经历
某公司 | 运营实习生 | 2025.06–2025.09
- 负责 3 个社群的日常运营，覆盖 1500+ 用户`,
      target: 'campus',
      jd: '熟悉社群运营和活动策划',
    })

    const community = result.jdMatch?.keywords.find(
      (keyword) => keyword.word === '社群运营'
    )
    expect(community?.hit).toBe(true)
  })

  it('extracts common Chinese JD compound terms', () => {
    const result = scoreResume({
      text: STRONG_RESUME,
      target: 'campus',
      jd: '负责产品运营、活动策划与用户增长，熟练使用 SQL。',
    })

    const words = result.jdMatch?.keywords.map((keyword) => keyword.word) ?? []
    expect(words).toContain('产品运营')
    expect(words).toContain('活动策划')
    expect(words).toContain('用户增长')
    expect(words).not.toContain('运营')
  })

  it('defaults to the general role and reports it', () => {
    const result = scoreResume({ text: STRONG_RESUME, target: 'campus' })

    expect(result.role).toBe('general')
    expect(result.issues.map((issue) => issue.id)).not.toContain(
      'role-tech-stack'
    )
  })

  it('shifts dimension weights by role', () => {
    const basicsWeight = (role: 'design' | 'tech'): number => {
      const result = scoreResume({
        text: STRONG_RESUME,
        target: 'campus',
        role,
      })
      const basics = result.dimensions.find(
        (dimension) => dimension.key === 'basics'
      )
      return basics?.weight ?? 0
    }

    expect(basicsWeight('design')).toBe(19)
    expect(basicsWeight('tech')).toBe(12)
  })

  it('flags a tech resume without a stack or projects', () => {
    const result = scoreResume({
      text: `张三
电话：13800138000
邮箱：zhangsan@example.com
求职意向：研发工程师

工作经历
某公司 | 实习生 | 2024.01–2024.06
- 参与团队日常开发工作
- 协助完成会议记录`,
      target: 'campus',
      role: 'tech',
    })
    const ids = result.issues.map((issue) => issue.id)

    expect(ids).toContain('role-tech-stack')
    expect(ids).toContain('role-tech-projects')
  })

  it('accepts engineering tools as a tech stack', () => {
    const result = scoreResume({
      text: `张三
电话：13800138000
邮箱：zhangsan@example.com
求职意向：机械设计工程师

教育背景
XX大学 | 机械设计制造及其自动化 | 本科 | 2022.09–2026.06

项目经历
减速器课程设计 | 负责人 | 2025.03–2025.06
- 使用 SolidWorks 完成 3D 建模与装配，输出 12 张工程图
- 用 ANSYS 完成有限元仿真，减重 15% 且强度达标`,
      target: 'campus',
      role: 'tech',
    })

    expect(result.issues.map((issue) => issue.id)).not.toContain(
      'role-tech-stack'
    )
  })

  it('requires a portfolio for design instead of the generic link tip', () => {
    const result = scoreResume({
      text: `张三
电话：13800138000
邮箱：zhangsan@example.com
求职意向：视觉设计师

工作经历
某公司 | 设计实习生 | 2024.01–2024.06
- 完成 12 张活动海报设计
- 维护 3 个产品的视觉规范`,
      target: 'campus',
      role: 'design',
    })
    const ids = result.issues.map((issue) => issue.id)

    expect(ids).toContain('role-design-portfolio')
    expect(ids).not.toContain('no-link')
  })

  it('asks finance candidates for certificates and tools', () => {
    const result = scoreResume({
      text: `张三
电话：13800138000
邮箱：zhangsan@example.com
求职意向：财务分析

工作经历
某公司 | 财务实习生 | 2024.01–2024.06
- 整理凭证 300 份，差错率为 0
- 协助完成月度报表`,
      target: 'campus',
      role: 'finance',
    })
    const ids = result.issues.map((issue) => issue.id)

    expect(ids).toContain('role-finance-cert')
    expect(ids).toContain('role-finance-tools')
  })

  it('holds consulting resumes to a higher quantification bar', () => {
    const result = scoreResume({
      text: `张三
电话：13800138000
邮箱：zhangsan@example.com
求职意向：咨询顾问

工作经历
某公司 | 实习生 | 2024.01–2024.06
- 负责公众号内容排版
- 参与线下活动执行
- 协助整理用户反馈
- 维护社群日常秩序`,
      target: 'campus',
      role: 'consulting',
    })
    const quant = result.issues.find(
      (issue) => issue.id === 'role-consulting-quant'
    )

    expect(quant?.severity).toBe('high')
  })

  it('asks teaching resumes for a teacher certificate', () => {
    const result = scoreResume({
      text: `张三
电话：13800138000
邮箱：zhangsan@example.com
求职意向：高中数学教师

工作经历
某中学 | 实习教师 | 2024.09–2024.12
- 独立带班授课 40 课时，班级平均分提升 8 分
- 参与教研组备课与试讲`,
      target: 'campus',
      role: 'education',
    })

    expect(result.issues.map((issue) => issue.id)).toContain(
      'role-education-cert'
    )
  })

  it('requires licenses for medical resumes', () => {
    const result = scoreResume({
      text: `张三
电话：13800138000
邮箱：zhangsan@example.com
求职意向：临床医师

工作经历
某医院 | 实习医师 | 2024.09–2024.12
- 参与门诊跟诊，累计接诊 200+ 人次
- 完成 30 份病历书写，零差错`,
      target: 'campus',
      role: 'medical-legal',
    })
    const ids = result.issues.map((issue) => issue.id)

    expect(ids).toContain('role-medical-license')
    expect(ids).not.toContain('role-legal-cert')
  })
})
