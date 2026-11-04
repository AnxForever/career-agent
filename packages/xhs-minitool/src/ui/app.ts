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

import { TARGET_LABELS } from '@/data/lexicon'
import { ROLE_ORDER, ROLE_PROFILES } from '@/data/roles'
import {
  followAuthor,
  hasMiniToolApi,
  isMiniTool,
  saveImageToAlbum,
} from '@/platform/bridge'
import { loadDraft, saveDraft } from '@/platform/storage'
import { canvasToBase64, renderReportCard } from '@/report/card'
import { drawRadar } from '@/report/radar'
import { scoreResume } from '@/scorer'
import type {
  DimensionKey,
  DimensionScore,
  Issue,
  RoleKey,
  ScoreResult,
  TargetAudience,
} from '@/types'

const RADAR_LABELS: Record<DimensionKey, string> = {
  basics: '基础',
  structure: '结构',
  impact: '量化',
  language: '动词',
  keywords: '关键词',
  readability: '可读',
}

function totalBand(total: number): string {
  if (total >= 85) {
    return 'good'
  }
  if (total >= 65) {
    return 'fair'
  }
  return 'weak'
}

function dimensionBand(score: number): string {
  if (score >= 80) {
    return 'good'
  }
  if (score >= 60) {
    return 'fair'
  }
  return 'weak'
}

const BAND_COLORS: Record<string, string> = {
  good: '#2F7A3A',
  fair: '#B7791F',
  weak: '#E23D3D',
}

interface AppState {
  screen: 'input' | 'report'
  text: string
  jd: string
  target: TargetAudience
  role: RoleKey
  result: ScoreResult | null
  showAllIssues: boolean
}

const EXAMPLE_RESUME = `李明
电话：13900139000
邮箱：liming@example.com
城市：上海
求职意向：产品运营

教育背景
XX大学 | 市场营销 | 本科 | 2022.09–2026.06

工作经历
某互联网公司 | 运营实习生 | 2025.06–2025.09
- 负责 3 个社群的日常运营，覆盖 1500+ 用户
- 参与 2 场线上活动策划，协助完成活动执行
- 跟进用户反馈，整理 40+ 条问题清单

项目经历
校园活动策划项目 | 项目成员 | 2024.09–2024.12
- 参与活动方案设计，配合团队完成落地
- 负责物料准备和现场执行，保障 200 人活动顺利进行
- 协助整理活动复盘，输出 1 份复盘报告

专业技能
- 熟悉 Excel、PPT、剪映
- 了解 SQL、Python

自我评价
我认真负责，积极向上，团队合作能力强，学习能力强。`

const state: AppState = {
  screen: 'input',
  text: '',
  jd: '',
  target: 'campus',
  role: 'general',
  result: null,
  showAllIssues: false,
}

let draftTimer: number | undefined
let toastTimer: number | undefined

function scheduleSave(): void {
  window.clearTimeout(draftTimer)
  draftTimer = window.setTimeout(() => {
    saveDraft({
      text: state.text,
      jd: state.jd,
      target: state.target,
      role: state.role,
    })
  }, 400)
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) {
    node.className = className
  }
  if (text !== undefined) {
    node.textContent = text
  }
  return node
}

function div(
  className: string,
  ...children: Array<Node | string>
): HTMLDivElement {
  const node = el('div', className)
  for (const child of children) {
    node.append(
      typeof child === 'string' ? document.createTextNode(child) : child
    )
  }
  return node
}

function button(
  className: string,
  label: string,
  onClick: () => void
): HTMLButtonElement {
  const node = el('button', className, label)
  node.type = 'button'
  node.addEventListener('click', onClick)
  return node
}

function radarCanvas(
  dimensions: DimensionScore[],
  accent: string
): HTMLCanvasElement {
  const size = 320
  const ratio = Math.min(2, window.devicePixelRatio || 1)
  const canvas = document.createElement('canvas')
  canvas.className = 'radar-canvas'
  canvas.width = Math.round(size * ratio)
  canvas.height = Math.round(size * ratio)
  canvas.setAttribute('role', 'img')
  canvas.setAttribute(
    'aria-label',
    dimensions
      .map((dimension) => `${dimension.label} ${dimension.score} 分`)
      .join('，')
  )

  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    drawRadar(
      ctx,
      dimensions.map((dimension) => ({
        ...dimension,
        label: RADAR_LABELS[dimension.key],
      })),
      {
        size,
        labelSize: 16,
        labelGap: 24,
        accent,
        grid: '#E4DCD1',
        labelColor: '#6F665C',
      }
    )
  }
  return canvas
}

function dimensionList(dimensions: DimensionScore[]): HTMLDivElement {
  const list = div('dimension-list')
  for (const dimension of dimensions) {
    const row = div('dimension-row')
    const head = div('dimension-head')
    head.append(
      el('span', 'dimension-label', dimension.label),
      el(
        'span',
        `dimension-score band-${dimensionBand(dimension.score)}`,
        `${dimension.score}`
      )
    )
    row.append(head, el('span', 'dimension-detail', dimension.detail))
    list.appendChild(row)
  }
  return list
}

function toast(message: string): void {
  let node = document.getElementById('toast')
  if (!node) {
    node = el('div', 'toast')
    node.id = 'toast'
    document.body.appendChild(node)
  }
  node.textContent = message
  node.classList.add('show')
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    node?.classList.remove('show')
  }, 2400)
}

function targetSelector(): HTMLDivElement {
  const wrap = el('div', 'segmented')
  const targets: TargetAudience[] = [
    'campus',
    'experienced',
    'intern',
    'career-change',
  ]
  for (const target of targets) {
    const item = button('segment', TARGET_LABELS[target], () => {
      state.target = target
      for (const child of Array.from(wrap.children)) {
        child.classList.toggle(
          'active',
          child.getAttribute('data-target') === target
        )
      }
      scheduleSave()
    })
    item.setAttribute('data-target', target)
    item.classList.toggle('active', state.target === target)
    wrap.appendChild(item)
  }
  return wrap
}

function syncRoleChips(): void {
  const wrap = document.getElementById('role-grid')
  if (!wrap) {
    return
  }
  for (const child of Array.from(wrap.children)) {
    child.classList.toggle(
      'active',
      child.getAttribute('data-role') === state.role
    )
  }
}

function roleSelector(): HTMLDivElement {
  const wrap = el('div', 'role-grid')
  wrap.id = 'role-grid'
  for (const role of ROLE_ORDER) {
    const item = button('role-chip', ROLE_PROFILES[role].label, () => {
      state.role = role
      syncRoleChips()
      scheduleSave()
    })
    item.setAttribute('data-role', role)
    item.classList.toggle('active', state.role === role)
    wrap.appendChild(item)
  }
  return wrap
}

function renderInput(): HTMLElement {
  const shell = el('main', 'shell')

  const topbar = el('header', 'topbar')
  const brand = div(
    'brand',
    el('span', 'brand-mark', '简'),
    (() => {
      const text = el('div', 'brand-text')
      text.append(
        el('div', 'brand-name', '简历体检'),
        el('div', 'brand-sub', '30 秒找出最致命的 3 个问题')
      )
      return text
    })()
  )
  topbar.append(brand, el('span', 'badge', '本地计算'))

  const hero = el('section', 'hero')
  hero.append(
    (() => {
      const title = el('h1')
      title.append(
        document.createTextNode('你的简历，'),
        el('br'),
        el('em', undefined, '能过初筛吗？')
      )
      return title
    })(),
    el(
      'p',
      undefined,
      '粘贴简历，按目标岗位做一次结构化体检。不上传、不联网，简历不出手机。'
    ),
    (() => {
      const features = div('feature-row')
      for (const label of ['六维评分', '岗位定制', 'JD 关键词', '报告卡']) {
        features.appendChild(el('span', 'feature', label))
      }
      return features
    })()
  )

  const panel = el('section', 'panel')

  const targetField = div('field')
  targetField.append(el('div', 'field-title', '目标类型'), targetSelector())

  const roleField = div('field')
  roleField.append(
    el('div', 'field-title', '岗位方向（可选，选了更准）'),
    roleSelector(),
    el(
      'p',
      'role-hint',
      '不同方向的筛选重点不同：技术看项目和栈，设计看作品集，金融看证书。'
    )
  )

  const resumeField = div('field')
  const resumeHead = div('field-head')
  const resumeLabel = el('label', undefined, '简历内容')
  resumeLabel.htmlFor = 'resume-input'
  resumeHead.append(
    resumeLabel,
    button('link', '填入示例', () => {
      state.text = EXAMPLE_RESUME
      if (state.role === 'general') {
        state.role = 'product'
        syncRoleChips()
      }
      const textarea = document.getElementById(
        'resume-input'
      ) as HTMLTextAreaElement | null
      if (textarea) {
        textarea.value = EXAMPLE_RESUME
        textarea.dispatchEvent(new Event('input'))
        textarea.focus()
      }
    })
  )
  const resumeInput = el('textarea', 'textarea')
  resumeInput.id = 'resume-input'
  resumeInput.placeholder =
    '把简历全文粘贴到这里：基本信息、教育背景、工作/实习经历、项目经历、专业技能……'
  resumeInput.value = state.text
  resumeInput.addEventListener('input', () => {
    state.text = resumeInput.value
    const length = state.text.trim().length
    const counter = document.getElementById('char-count')
    if (counter) {
      counter.textContent = `${length} 字`
      counter.classList.toggle('warn', length > 0 && length < 600)
    }
    const submit = document.getElementById(
      'submit-button'
    ) as HTMLButtonElement | null
    if (submit) {
      submit.disabled = length < 30
    }
    scheduleSave()
  })

  const hint = div('hint')
  const count = state.text.trim().length
  const counter = el('span', 'counter', `${count} 字`)
  counter.id = 'char-count'
  counter.classList.toggle('warn', count > 0 && count < 600)
  hint.append(counter, el('span', undefined, '建议 600–2500 字'))

  resumeField.append(resumeHead, resumeInput, hint)

  const jdField = div('field')
  const jdToggle = button('collapse', '粘贴 JD，做关键词匹配（可选）', () => {
    const wrap = document.getElementById('jd-wrap')
    if (!wrap) {
      return
    }
    const opened = wrap.hasAttribute('hidden')
    if (opened) {
      wrap.removeAttribute('hidden')
      jdToggle.classList.add('open')
    } else {
      wrap.setAttribute('hidden', '')
      jdToggle.classList.remove('open')
    }
  })
  const jdWrap = el('div')
  jdWrap.id = 'jd-wrap'
  jdWrap.setAttribute('hidden', '')
  const jdInput = el('textarea', 'textarea textarea-small')
  jdInput.id = 'jd-input'
  jdInput.setAttribute('aria-label', '目标岗位 JD')
  jdInput.placeholder =
    '把目标岗位的 JD 粘贴到这里，体检会额外做关键词命中分析。'
  jdInput.value = state.jd
  jdInput.addEventListener('input', () => {
    state.jd = jdInput.value
    scheduleSave()
  })
  jdWrap.appendChild(jdInput)
  if (state.jd.trim().length > 0) {
    jdWrap.removeAttribute('hidden')
    jdToggle.classList.add('open')
  }
  jdField.append(jdToggle, jdWrap)

  const submit = button('primary', '开始体检 →', () => {
    if (state.text.trim().length < 30) {
      toast('再多写一点，至少 30 字')
      return
    }
    submit.disabled = true
    submit.textContent = '体检中…'
    window.setTimeout(() => {
      state.result = scoreResume({
        text: state.text,
        jd: state.jd,
        target: state.target,
        role: state.role,
      })
      state.screen = 'report'
      state.showAllIssues = false
      render()
      window.scrollTo(0, 0)
    }, 320)
  })
  submit.id = 'submit-button'
  submit.disabled = state.text.trim().length < 30

  panel.append(
    targetField,
    roleField,
    resumeField,
    jdField,
    submit,
    el('p', 'privacy', '全程本地计算 · 不会上传简历 · 不接任何外部接口')
  )

  const foot = el('footer', 'foot')
  foot.append(
    el('span', undefined, '评分基于公开简历规范与本地规则，不代表招聘方意见'),
    el('span', undefined, '由 YAMLResume 打造')
  )

  shell.append(topbar, hero, panel, foot)
  return shell
}

function severityLabel(severity: Issue['severity']): string {
  if (severity === 'high') {
    return '优先改'
  }
  if (severity === 'medium') {
    return '建议改'
  }
  return '可优化'
}

function issueCard(issue: Issue, compact: boolean): HTMLElement {
  const card = div('issue-card')
  card.classList.add(`issue-${issue.severity}`)
  const head = div('issue-head')
  const badge = el('span', 'severity', severityLabel(issue.severity))
  badge.classList.add(`severity-${issue.severity}`)
  head.append(badge, el('h3', undefined, issue.title))
  card.appendChild(head)
  card.appendChild(el('p', 'issue-detail', issue.detail))
  if (!compact && issue.evidence) {
    card.appendChild(el('p', 'issue-evidence', `原文：${issue.evidence}`))
  }
  card.appendChild(el('p', 'issue-suggestion', `建议：${issue.suggestion}`))
  if (!compact && issue.example) {
    card.appendChild(el('p', 'issue-example', `示例：${issue.example}`))
  }
  return card
}

function rolePanel(result: ScoreResult): HTMLElement {
  const profile = ROLE_PROFILES[result.role]
  const section = el('section', 'panel role-panel')
  const head = div('section-head')
  head.append(
    el(
      'h2',
      undefined,
      result.role === 'general'
        ? '招聘方最想看的三件事'
        : `${profile.label}岗更看重什么`
    ),
    el('span', 'section-hint', '方向建议')
  )
  const list = el('ul', 'emphasis-list')
  for (const item of profile.emphasis) {
    list.appendChild(el('li', undefined, item))
  }
  section.append(
    head,
    list,
    el('p', 'order-tip', `排序建议：${profile.orderTip}`)
  )
  return section
}

function jdSection(result: ScoreResult): HTMLElement | null {
  if (!result.jdMatch || result.jdMatch.keywords.length === 0) {
    return null
  }
  const section = el('section', 'panel')
  section.appendChild(el('h2', undefined, 'JD 关键词'))
  const chips = el('div', 'chips')
  for (const keyword of result.jdMatch.keywords) {
    const chip = el(
      'span',
      'chip',
      `${keyword.hit ? '✓' : '×'} ${keyword.word}`
    )
    chip.classList.add(keyword.hit ? 'chip-hit' : 'chip-miss')
    chips.appendChild(chip)
  }
  const hits = result.jdMatch.keywords.filter((keyword) => keyword.hit).length
  section.append(
    chips,
    el(
      'p',
      'hint',
      `命中 ${hits}/${result.jdMatch.keywords.length} · 缺失的关键词优先补进技能模块或对应经历`
    )
  )
  return section
}

async function handleSave(): Promise<void> {
  if (!state.result) {
    return
  }
  const canvas = renderReportCard(state.result)
  if (isMiniTool()) {
    const base64 = canvasToBase64(canvas)
    const saved = await saveImageToAlbum(base64)
    toast(saved ? '已保存到相册' : '保存失败，请长按图片保存')
    if (!saved) {
      showCardPreview(canvas)
    }
    return
  }

  const link = document.createElement('a')
  link.download = '简历体检报告.png'
  link.href = canvas.toDataURL('image/png')
  link.click()
  showCardPreview(canvas)
}

function showCardPreview(canvas: HTMLCanvasElement): void {
  const modal = div('modal')
  const inner = div('modal-inner')
  const image = document.createElement('img')
  image.src = canvas.toDataURL('image/png')
  image.alt = '简历体检报告卡'
  const close = button('ghost', '关闭', () => {
    modal.remove()
  })
  inner.append(image, close)
  modal.appendChild(inner)
  modal.addEventListener('click', (event) => {
    if (event.target === modal) {
      modal.remove()
    }
  })
  document.body.appendChild(modal)
}

function renderReport(): HTMLElement {
  const result = state.result
  if (!result) {
    return renderInput()
  }

  const shell = el('main', 'shell report')

  const topbar = el('header', 'topbar')
  topbar.append(
    button('back', '← 重新体检', () => {
      state.screen = 'input'
      render()
      window.scrollTo(0, 0)
    }),
    el('span', 'badge', '本地计算')
  )

  const hero = el('section', 'score-hero')
  const band = totalBand(result.total)
  hero.classList.add(`band-${band}`)
  const total = div('score-total')
  total.append(
    el('div', 'score-caption', '总分'),
    el('div', 'score-num', `${result.total}`),
    el('div', 'score-label', '/ 100')
  )

  const copy = div('score-copy')
  const gradeRow = div('grade-row')
  gradeRow.append(
    el('span', 'grade', result.grade),
    el('span', 'grade-label', result.gradeLabel)
  )
  copy.append(gradeRow, el('p', 'summary', result.summary))
  hero.append(total, copy)

  const radarWrap = div('radar-wrap')
  radarWrap.appendChild(
    radarCanvas(result.dimensions, BAND_COLORS[band] ?? '#E23D3D')
  )

  const dimensionHead = div('section-head')
  dimensionHead.append(
    el('h2', undefined, '六维体检'),
    el('span', 'section-hint', '满分 100')
  )

  const dimensionPanel = el('section', 'panel')
  dimensionPanel.append(
    dimensionHead,
    radarWrap,
    dimensionList(result.dimensions)
  )

  const issuePanel = el('section', 'panel')
  issuePanel.appendChild(el('h2', undefined, '最需要改的 3 件事'))
  const topIssues = result.issues.slice(0, 3)
  if (topIssues.length === 0) {
    const empty = div('empty')
    empty.append(
      el(
        'p',
        undefined,
        '没有发现明显问题，这份简历的结构和表达已经比较扎实。'
      ),
      el(
        'p',
        'hint',
        '可以继续针对具体 JD 做关键词匹配，或让 AI 帮你打磨措辞。'
      )
    )
    issuePanel.appendChild(empty)
  } else {
    for (const issue of topIssues) {
      issuePanel.appendChild(issueCard(issue, true))
    }
  }

  if (result.issues.length > 3) {
    issuePanel.appendChild(
      button(
        'link',
        state.showAllIssues
          ? '收起完整清单 ↑'
          : `查看全部 ${result.issues.length} 条 →`,
        () => {
          state.showAllIssues = !state.showAllIssues
          render()
        }
      )
    )
    if (state.showAllIssues) {
      const all = div('all-issues')
      for (const issue of result.issues.slice(3)) {
        all.appendChild(issueCard(issue, false))
      }
      issuePanel.appendChild(all)
    }
  }

  const actions = el('section', 'actions')
  actions.append(
    button('primary', '保存报告卡', () => {
      void handleSave()
    }),
    button('ghost', '重新体检', () => {
      state.screen = 'input'
      render()
      window.scrollTo(0, 0)
    })
  )
  if (hasMiniToolApi('followAuthor')) {
    actions.insertBefore(
      button('secondary', '关注我，继续改简历', () => {
        void followAuthor().then((ok) => {
          toast(ok ? '已关注，继续加油' : '关注操作未完成')
        })
      }),
      actions.lastChild
    )
  }

  const disclaimer = el(
    'p',
    'disclaimer',
    '评分基于公开简历规范与本地规则，不代表任何招聘方意见。所有文本只在本机计算，不会上传。'
  )

  shell.append(topbar, hero, dimensionPanel, rolePanel(result))
  const jd = jdSection(result)
  if (jd) {
    shell.appendChild(jd)
  }
  shell.append(issuePanel, actions, disclaimer)
  return shell
}

function render(): void {
  const app = document.getElementById('app')
  if (!app) {
    return
  }
  app.innerHTML = ''
  app.appendChild(state.screen === 'input' ? renderInput() : renderReport())
}

export function startApp(): void {
  const draft = loadDraft()
  if (draft) {
    state.text = draft.text
    state.jd = draft.jd
    state.target = draft.target
    state.role = draft.role
  }
  render()
}
