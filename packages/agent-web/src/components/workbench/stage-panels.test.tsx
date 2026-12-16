/**
 * MIT License
 *
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to
 * deal in the Software without restriction, including without limitation the
 * rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
 * sell copies of the Software, and to permit persons to whom the Software is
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

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MatchPanel } from '@/components/workbench/stage-panels'
import type { Evidence, MatchReport } from '@/lib/api/types'

const match: MatchReport = {
  score: 1,
  matchedRequirements: [
    {
      requirementId: 'typescript',
      requirement: 'TypeScript experience',
      status: 'matched',
      evidenceIds: ['candidate.content.basics.summary', 'artifact.resume-doc'],
      rationale: 'The selected evidence contains TypeScript experience.',
    },
  ],
  missingRequirements: [],
  selectedEvidenceIds: [
    'candidate.content.basics.summary',
    'artifact.resume-doc',
  ],
}

const sourceEvidence: Evidence[] = [
  {
    id: 'candidate.content.basics.summary',
    path: 'candidate.content.basics.summary',
    section: 'basics',
    text: 'Candidate evidence with literal markup: <img src=x onerror=alert(1)> & safe text.',
  },
  {
    id: 'artifact.resume-doc',
    path: 'artifact.resume-doc',
    section: 'uploaded-document',
    text: 'Extracted text from the uploaded resume document.',
  },
]

describe('MatchPanel evidence details', () => {
  it('frames the report as job requirements and evidence, including content to add', () => {
    render(
      <MatchPanel
        match={{
          ...match,
          missingRequirements: [
            {
              requirementId: 'testing',
              requirement: '自动化测试经验',
              status: 'missing',
              evidenceIds: [],
              rationale: '当前材料没有对应经历。',
            },
          ],
        }}
      />
    )

    expect(screen.getByText('岗位需求与经历证据')).toBeTruthy()
    expect(screen.getByText('有经历证据')).toBeTruthy()
    expect(screen.getByText('待补充内容')).toBeTruthy()
    expect(screen.getByText(/不代表录用概率/)).toBeTruthy()
  })

  it('expands normalized evidence with its source and safely rendered text', () => {
    const { container } = render(
      <MatchPanel match={match} evidence={sourceEvidence} />
    )

    const summaries = screen.getAllByText(/展开证据 ·/)
    expect(summaries).toHaveLength(2)
    fireEvent.click(summaries[0])
    fireEvent.click(summaries[1])

    expect(screen.getByText('候选档案归一化条目')).toBeTruthy()
    expect(screen.getByText('上传材料提取文本')).toBeTruthy()
    expect(
      screen.getByText(
        'Candidate evidence with literal markup: <img src=x onerror=alert(1)> & safe text.'
      )
    ).toBeTruthy()
    expect(
      screen.getByText('Extracted text from the uploaded resume document.')
    ).toBeTruthy()
    expect(container.querySelector('img')).toBeNull()
    expect(
      screen.getByText(
        '如已保存，下方内容展示流程使用的归一化候选条目或上传材料提取文本，不代表原文件逐字引文。'
      )
    ).toBeTruthy()
  })

  it('shows only the field location when a legacy run has no saved snapshot', () => {
    render(<MatchPanel match={match} />)

    fireEvent.click(screen.getAllByText(/展开证据 ·/)[0])

    expect(screen.getAllByText('仅保存字段位置')).toHaveLength(2)
    expect(
      screen.getAllByText('未保存对应的证据内容快照，目前只能查看字段位置。')
    ).toHaveLength(2)
    expect(
      screen.queryByText(/Candidate evidence with literal markup/)
    ).toBeNull()
  })
})
