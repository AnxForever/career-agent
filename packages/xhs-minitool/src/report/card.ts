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

import { ROLE_PROFILES } from '@/data/roles'
import type { ScoreResult, Severity } from '@/types'
import { drawRadar } from './radar'

const CARD_WIDTH = 1080
const CARD_HEIGHT = 1500
const ACCENT = '#E23D3D'
const INK = '#1F1F1F'
const MUTED = '#6F665C'
const FAINT = '#A39A8E'
const LINE = '#E4DCD1'
const PAPER = '#F7F4EF'

const SEVERITY_COLOR: Record<Severity, string> = {
  high: ACCENT,
  medium: '#D99A2B',
  low: '#8A8178',
}

function setFont(
  ctx: CanvasRenderingContext2D,
  size: number,
  weight = '400'
): void {
  ctx.font = `${weight} ${size}px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.min(radius, width / 2, height / 2)
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + width - r, y)
  ctx.arcTo(x + width, y, x + width, y + r, r)
  ctx.lineTo(x + width, y + height - r)
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r)
  ctx.lineTo(x + r, y + height)
  ctx.arcTo(x, y + height, x, y + height - r, r)
  ctx.lineTo(x, y + r)
  ctx.arcTo(x, y, x + r, y, r)
  ctx.closePath()
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const lines: string[] = []
  let current = ''
  for (const char of text) {
    const next = current + char
    if (current.length > 0 && ctx.measureText(next).width > maxWidth) {
      lines.push(current)
      current = char
    } else {
      current = next
    }
  }
  if (current.length > 0) {
    lines.push(current)
  }
  return lines
}

function drawWrapped(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number
): number {
  const lines = wrapText(ctx, text, maxWidth).slice(0, maxLines)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (line) {
      ctx.fillText(line, x, y + index * lineHeight)
    }
  }
  return y + lines.length * lineHeight
}

function todayLabel(): string {
  const now = new Date()
  const month = `${now.getMonth() + 1}`.padStart(2, '0')
  const day = `${now.getDate()}`.padStart(2, '0')
  return `${now.getFullYear()}.${month}.${day}`
}

interface CardItem {
  title: string
  detail: string
  severity: Severity
}

function cardItems(result: ScoreResult): CardItem[] {
  if (result.issues.length > 0) {
    return result.issues.slice(0, 3).map((issue) => ({
      title: issue.title,
      detail: issue.suggestion,
      severity: issue.severity,
    }))
  }
  return [
    {
      title: '基础信息完整',
      detail: '联系方式、求职意向和作品链接都齐全',
      severity: 'low',
    },
    {
      title: '成果量化充分',
      detail: '描述里有清晰的数字、比例或规模',
      severity: 'low',
    },
    {
      title: '表达有力',
      detail: '强动词为主，结构清楚，阅读负担低',
      severity: 'low',
    },
  ]
}

export function drawReportCard(
  ctx: CanvasRenderingContext2D,
  result: ScoreResult
): void {
  ctx.clearRect(0, 0, CARD_WIDTH, CARD_HEIGHT)
  ctx.fillStyle = PAPER
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT)
  ctx.fillStyle = ACCENT
  ctx.fillRect(0, 0, CARD_WIDTH, 14)

  ctx.textBaseline = 'top'
  setFont(ctx, 26, '600')
  ctx.fillStyle = MUTED
  ctx.textAlign = 'left'
  ctx.fillText('简历体检报告', 72, 58)

  setFont(ctx, 20)
  ctx.fillStyle = FAINT
  ctx.textAlign = 'right'
  ctx.fillText(todayLabel(), CARD_WIDTH - 72, 63)

  if (result.role !== 'general') {
    setFont(ctx, 18)
    ctx.fillStyle = FAINT
    ctx.textAlign = 'left'
    ctx.fillText(`岗位方向 · ${ROLE_PROFILES[result.role].label}`, 72, 94)
  }

  setFont(ctx, 24)
  ctx.fillStyle = FAINT
  ctx.textAlign = 'left'
  ctx.fillText('总分', 72, 124)

  setFont(ctx, 168, '700')
  ctx.fillStyle = INK
  const scoreText = `${result.total}`
  ctx.fillText(scoreText, 72, 150)
  const scoreWidth = ctx.measureText(scoreText).width

  setFont(ctx, 28)
  ctx.fillStyle = FAINT
  ctx.fillText('/ 100', 72 + scoreWidth + 12, 270)

  roundRect(ctx, 72, 350, 116, 54, 27)
  ctx.fillStyle = ACCENT
  ctx.fill()
  setFont(ctx, 28, '700')
  ctx.fillStyle = '#FFFFFF'
  ctx.textAlign = 'center'
  ctx.fillText(result.grade, 130, 361)

  setFont(ctx, 26, '500')
  ctx.fillStyle = MUTED
  ctx.textAlign = 'left'
  ctx.fillText(result.gradeLabel, 208, 362)

  ctx.save()
  ctx.translate(610, 100)
  drawRadar(ctx, result.dimensions, { size: 420 })
  ctx.restore()

  setFont(ctx, 30, '500')
  ctx.fillStyle = INK
  drawWrapped(ctx, result.summary, 72, 466, 936, 44, 2)

  ctx.strokeStyle = LINE
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(72, 566)
  ctx.lineTo(CARD_WIDTH - 72, 566)
  ctx.stroke()

  const columns = [72, 576]
  const barWidth = 432
  for (let index = 0; index < result.dimensions.length; index += 1) {
    const dimension = result.dimensions[index]
    if (!dimension) {
      continue
    }
    const column = index % 2
    const row = Math.floor(index / 2)
    const x = columns[column] ?? 72
    const y = 606 + row * 86

    setFont(ctx, 22, '500')
    ctx.fillStyle = MUTED
    ctx.textAlign = 'left'
    ctx.fillText(dimension.label, x, y)

    setFont(ctx, 22, '700')
    ctx.fillStyle = INK
    ctx.textAlign = 'right'
    ctx.fillText(`${dimension.score}`, x + barWidth, y)

    roundRect(ctx, x, y + 38, barWidth, 10, 5)
    ctx.fillStyle = '#E7E0D6'
    ctx.fill()

    const filled = Math.max(0, Math.min(100, dimension.score))
    if (filled > 0) {
      roundRect(ctx, x, y + 38, (barWidth * filled) / 100, 10, 5)
      ctx.fillStyle = ACCENT
      ctx.fill()
    }
  }

  ctx.strokeStyle = LINE
  ctx.beginPath()
  ctx.moveTo(72, 884)
  ctx.lineTo(CARD_WIDTH - 72, 884)
  ctx.stroke()

  setFont(ctx, 30, '700')
  ctx.fillStyle = INK
  ctx.textAlign = 'left'
  ctx.fillText('最需要改的 3 件事', 72, 916)

  const items = cardItems(result)
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    if (!item) {
      continue
    }
    const y = 980 + index * 126
    ctx.beginPath()
    ctx.arc(84, y + 18, 8, 0, Math.PI * 2)
    ctx.fillStyle = SEVERITY_COLOR[item.severity]
    ctx.fill()

    setFont(ctx, 26, '600')
    ctx.fillStyle = INK
    ctx.textAlign = 'left'
    ctx.fillText(item.title, 108, y)

    setFont(ctx, 20)
    ctx.fillStyle = MUTED
    drawWrapped(ctx, item.detail, 108, y + 42, 860, 30, 2)
  }

  ctx.strokeStyle = LINE
  ctx.beginPath()
  ctx.moveTo(72, 1390)
  ctx.lineTo(CARD_WIDTH - 72, 1390)
  ctx.stroke()

  setFont(ctx, 20, '500')
  ctx.fillStyle = MUTED
  ctx.textAlign = 'left'
  ctx.fillText('全程本地计算 · 简历不出手机', 72, 1416)

  setFont(ctx, 18)
  ctx.fillStyle = FAINT
  ctx.textAlign = 'right'
  ctx.fillText('简历体检 · 在小红书搜索「简历体检」', CARD_WIDTH - 72, 1418)
}

export function renderReportCard(result: ScoreResult): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = CARD_WIDTH
  canvas.height = CARD_HEIGHT
  const ctx = canvas.getContext('2d')
  if (ctx) {
    drawReportCard(ctx, result)
  }
  return canvas
}

export function canvasToBase64(canvas: HTMLCanvasElement): string {
  return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '')
}
