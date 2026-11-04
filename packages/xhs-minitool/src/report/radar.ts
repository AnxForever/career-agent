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

import type { DimensionScore } from '@/types'

export interface RadarOptions {
  size: number
  accent?: string
  grid?: string
  labelColor?: string
  labelSize?: number
  labelGap?: number
}

export function drawRadar(
  ctx: CanvasRenderingContext2D,
  dimensions: DimensionScore[],
  options: RadarOptions
): void {
  const {
    size,
    accent = '#E23D3D',
    grid = '#D9D2C7',
    labelColor = '#6F665C',
    labelSize = 18,
    labelGap = 34,
  } = options
  const center = size / 2
  const radius = size * 0.32
  const count = dimensions.length
  if (count < 3) {
    return
  }

  ctx.save()
  ctx.translate(center, center)

  for (let level = 1; level <= 4; level += 1) {
    ctx.beginPath()
    for (let index = 0; index < count; index += 1) {
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count
      const pointRadius = (radius * level) / 4
      const x = Math.cos(angle) * pointRadius
      const y = Math.sin(angle) * pointRadius
      if (index === 0) {
        ctx.moveTo(x, y)
      } else {
        ctx.lineTo(x, y)
      }
    }
    ctx.closePath()
    ctx.strokeStyle = grid
    ctx.lineWidth = 1
    ctx.stroke()
  }

  for (let index = 0; index < count; index += 1) {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius)
    ctx.strokeStyle = grid
    ctx.lineWidth = 1
    ctx.stroke()
  }

  ctx.beginPath()
  for (let index = 0; index < count; index += 1) {
    const dimension = dimensions[index]
    if (!dimension) {
      continue
    }
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count
    const pointRadius =
      (radius * Math.max(0, Math.min(100, dimension.score))) / 100
    const x = Math.cos(angle) * pointRadius
    const y = Math.sin(angle) * pointRadius
    if (index === 0) {
      ctx.moveTo(x, y)
    } else {
      ctx.lineTo(x, y)
    }
  }
  ctx.closePath()
  ctx.save()
  ctx.globalAlpha = 0.16
  ctx.fillStyle = accent
  ctx.fill()
  ctx.restore()
  ctx.strokeStyle = accent
  ctx.lineWidth = 3
  ctx.stroke()

  ctx.font = `500 ${labelSize}px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`
  ctx.fillStyle = labelColor
  ctx.textBaseline = 'middle'
  for (let index = 0; index < count; index += 1) {
    const dimension = dimensions[index]
    if (!dimension) {
      continue
    }
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count
    const labelRadius = radius + labelGap
    const x = Math.cos(angle) * labelRadius
    const y = Math.sin(angle) * labelRadius
    if (Math.cos(angle) > 0.3) {
      ctx.textAlign = 'left'
    } else if (Math.cos(angle) < -0.3) {
      ctx.textAlign = 'right'
    } else {
      ctx.textAlign = 'center'
    }
    ctx.fillText(dimension.label, x, y)
  }

  ctx.restore()
}
