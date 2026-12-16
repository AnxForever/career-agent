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
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StudentPdfInspection } from '@/lib/api/types'
import { DeliveryCheck, type DeliveryCheckProps } from './delivery-check'

afterEach(cleanup)

function report(
  overrides: Partial<StudentPdfInspection> = {}
): StudentPdfInspection {
  return {
    schemaVersion: 1,
    inspectionVersion: 'pdf-text-v1',
    revision: 3,
    template: 'rr-bronzor',
    pdfSha256: 'a'.repeat(64),
    coverage: 'complete',
    actualPages: 2,
    pages: [
      { page: 1, textRows: 38, textBandCoverage: 0.76, textChars: 1200 },
      { page: 2, textRows: 5, textBandCoverage: 0.12, textChars: 160 },
    ],
    checks: [
      { id: 'page_count', status: 'passed', code: 'pages_measured' },
      { id: 'extractable_text', status: 'passed', code: 'text_extracted' },
      {
        id: 'short_last_page',
        status: 'warning',
        code: 'short_last_page',
        pages: [2],
      },
      {
        id: 'key_text',
        status: 'warning',
        code: 'key_text_missing',
        fields: ['projects.0.name', 'education.0.institution'],
        count: 4,
      },
      { id: 'glyphs', status: 'not_checked', code: 'glyph_review_required' },
      {
        id: 'provenance',
        status: 'not_checked',
        code: 'provenance_review_required',
      },
    ],
    ...overrides,
  }
}

function setup(overrides: Partial<DeliveryCheckProps> = {}) {
  const props: DeliveryCheckProps = {
    inspection: report(),
    integrity: 'verified',
    stale: false,
    rendering: false,
    hasPdf: true,
    onRecheck: vi.fn(),
    onEdit: vi.fn(),
    onShowPage: vi.fn(),
    onReturnToConversation: vi.fn(),
    ...overrides,
  }
  const view = render(<DeliveryCheck {...props} />)
  return { ...view, props }
}

describe('current PDF delivery checks', () => {
  it('shows actual pages and real statuses without certifying unchecked fonts or sources', () => {
    setup()
    expect(screen.getByText('实际 2 页')).toBeTruthy()
    expect(screen.getByText('已通过 2 项')).toBeTruthy()
    expect(screen.getByText('需调整 2 项')).toBeTruthy()
    expect(screen.getByText('未检查 2 项')).toBeTruthy()
    expect(
      screen.getByRole('button', { name: '未检查 · 字体与缺字' })
    ).toBeTruthy()
    expect(
      screen.getByRole('button', { name: '未检查 · 内容来源' })
    ).toBeTruthy()
    expect(screen.getByText(/本次文件检查未验证字形显示/)).toBeTruthy()
    expect(screen.getByText(/自动检查不能认证经历和数字/)).toBeTruthy()
    expect(screen.queryByText(/ATS|美观分|通过率/)).toBeNull()
  })

  it('uses supplied page and field locations only after explicit clicks', () => {
    const { props } = setup()
    expect(props.onRecheck).not.toHaveBeenCalled()
    expect(props.onEdit).not.toHaveBeenCalled()
    expect(props.onShowPage).not.toHaveBeenCalled()
    fireEvent.click(
      screen.getByRole('button', { name: '查看末页内容涉及的第2页' })
    )
    expect(props.onShowPage).toHaveBeenCalledExactlyOnceWith(2)
    fireEvent.click(
      screen.getByRole('button', { name: '编辑第1条项目经历 · 项目名称' })
    )
    expect(props.onEdit).toHaveBeenCalledExactlyOnceWith('projects.0.name')
    expect(screen.queryByText('projects.0.name')).toBeNull()
    expect(screen.getByText(/另有 2 项未展开/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重新生成并检查' }))
    expect(props.onRecheck).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '回到对话调整' }))
    expect(props.onReturnToConversation).toHaveBeenCalledTimes(1)
  })

  it('keeps page locations as text when no real page-navigation callback exists', () => {
    setup({ onShowPage: undefined, onEdit: undefined })
    expect(screen.getByText('第2页')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /查看.*第2页/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /编辑第1条项目/ })).toBeNull()
    expect(screen.queryByRole('button', { name: '去辅助编辑' })).toBeNull()
  })

  it('does not show passed rows from a stale report', () => {
    setup({ stale: true })
    expect(screen.getByText('检查已过期')).toBeTruthy()
    expect(screen.queryByText('实际 2 页')).toBeNull()
    expect(screen.queryByText('已通过 2 项')).toBeNull()
    expect(
      screen.queryByRole('button', { name: '已通过 · 实际页数' })
    ).toBeNull()
  })

  it('treats missing and rejected file integrity as unverified, even when a report was supplied', () => {
    const { rerender, props } = setup({ integrity: 'not_verified' })
    expect(screen.getByText('文件核对未完成')).toBeTruthy()
    expect(screen.queryByText('已通过 2 项')).toBeNull()
    rerender(<DeliveryCheck {...props} integrity={undefined} />)
    expect(screen.getByText('文件核对未完成')).toBeTruthy()
    expect(screen.queryByText('实际 2 页')).toBeNull()
  })

  it('shows a neutral absent-report state without guessing a server failure or old API', () => {
    setup({ inspection: undefined })
    expect(screen.getByText('本次文件暂无可用报告')).toBeTruthy()
    expect(screen.getByText(/未检查/)).toBeTruthy()
    expect(screen.queryByText(/检查失败|旧版本|已通过/)).toBeNull()
  })

  it('clears old results while rendering and disables only the regeneration action', () => {
    const { props } = setup({ rendering: true, stale: true })
    expect(screen.getByText('正在重新生成')).toBeTruthy()
    expect(screen.queryByText('已通过 2 项')).toBeNull()
    expect(screen.queryByText('检查已过期')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '重新生成并检查' }))
    expect(props.onRecheck).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '回到对话调整' }))
    expect(props.onReturnToConversation).toHaveBeenCalledTimes(1)
  })

  it('does not present an old report when no PDF exists', () => {
    setup({ hasPdf: false })
    expect(screen.getByText('先生成简历文件')).toBeTruthy()
    expect(screen.queryByText('已通过 2 项')).toBeNull()
    expect(screen.queryByText('实际 2 页')).toBeNull()
  })

  it('keeps blocking findings distinct and sends only the supplied field path to editing', () => {
    const inspected = report()
    inspected.checks[3] = {
      id: 'key_text',
      status: 'blocking',
      code: 'key_text_missing',
      fields: ['basics.name'],
      count: 1,
    }
    const { props } = setup({ inspection: inspected })
    expect(screen.getByText('需先处理 1 项')).toBeTruthy()
    expect(
      screen.getByRole('button', { name: '需先处理 · 关键信息' })
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '编辑姓名' }))
    expect(props.onEdit).toHaveBeenCalledExactlyOnceWith('basics.name')
    expect(screen.queryByText('basics.name')).toBeNull()
  })

  it('shows explicit unavailable checks as unchecked instead of inventing a pass or document defect', () => {
    const inspected = report({
      coverage: 'not_checked',
      actualPages: undefined,
      pages: undefined,
    })
    inspected.checks = inspected.checks.map((check) => ({
      id: check.id,
      status: 'not_checked',
      code:
        check.id === 'glyphs'
          ? 'glyph_review_required'
          : check.id === 'provenance'
            ? 'provenance_review_required'
            : 'inspection_unavailable',
    }))
    setup({ inspection: inspected })
    expect(screen.getByText('页数尚未确认')).toBeTruthy()
    expect(screen.getByText('未检查 6 项')).toBeTruthy()
    expect(screen.getAllByText(/本次未能完成这项检查/)).toHaveLength(4)
    expect(screen.queryByRole('button', { name: /已通过 ·/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /需先处理 ·/ })).toBeNull()
  })
})
