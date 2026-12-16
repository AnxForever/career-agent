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

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { WorkbenchViewProps } from '@/components/workbench/workbench'
import { WorkbenchView } from '@/components/workbench/workbench'
import type { AgentApiClient } from '@/lib/api/client'
import type { InteractionRequest } from '@/lib/api/types'
import { initialWorkbenchState } from '@/lib/run/state'

const { useRunStreamMock } = vi.hoisted(() => ({ useRunStreamMock: vi.fn() }))

vi.mock('@/components/workbench/use-run-stream', () => ({
  useRunStream: useRunStreamMock,
}))

vi.mock('@/components/workbench/stage-panels', () => ({
  DiffPanel: () => null,
  JobSpecPanel: () => null,
  MatchPanel: () => null,
  QualityPanel: () => null,
  StageSkeleton: () => null,
}))

function streamState(
  status: 'idle' | 'running' | 'needs_input' | 'completed' | 'failed' | 'lost',
  pendingInteractions: InteractionRequest[] = []
) {
  return {
    ...initialWorkbenchState(),
    status,
    pendingInteractions,
  }
}

function renderWorkbench(overrides: Partial<WorkbenchViewProps> = {}) {
  const props: WorkbenchViewProps = {
    runId: 'run-1',
    client: {} as AgentApiClient,
    onBack: vi.fn(),
    onStartNew: vi.fn(),
    ...overrides,
  }
  return render(<WorkbenchView {...props} />)
}

describe('WorkbenchView', () => {
  it('uses the caller’s return destination for a run opened from the job board', () => {
    useRunStreamMock.mockReturnValue({
      state: streamState('idle'),
      stop: null,
    })

    renderWorkbench({ backLabel: '返回求职看板' })

    expect(screen.getByRole('button', { name: '返回求职看板' })).toBeTruthy()
  })

  it('shows the result warning even when the current provider later changes', () => {
    useRunStreamMock.mockReturnValue({
      state: {
        ...streamState('completed'),
        result: {
          warnings: [
            'Offline provider: the resume text was not rewritten; evidence was selected by job keyword overlap.',
          ],
        },
      },
      stop: null,
    })
    renderWorkbench()
    expect(
      screen.getByText('离线演示结果：本次没有调用模型，简历正文未改写。')
    ).toBeTruthy()
  })

  it('reports each observed status so the caller can update run history', () => {
    const onRunStatusChange = vi.fn()
    useRunStreamMock.mockReturnValue({ state: streamState('idle'), stop: null })

    const { rerender } = renderWorkbench({ onRunStatusChange })
    expect(onRunStatusChange).toHaveBeenCalledWith('run-1', 'idle')

    useRunStreamMock.mockReturnValue({
      state: streamState('completed'),
      stop: null,
    })
    rerender(
      <WorkbenchView
        runId="run-1"
        client={{} as AgentApiClient}
        onBack={vi.fn()}
        onStartNew={vi.fn()}
        onRunStatusChange={onRunStatusChange}
      />
    )

    expect(onRunStatusChange).toHaveBeenCalledTimes(2)
    expect(onRunStatusChange).toHaveBeenLastCalledWith('run-1', 'completed')
  })

  it('makes the document workspace primary and collapses source diagnostics by default', () => {
    useRunStreamMock.mockReturnValue({
      state: {
        ...streamState('completed'),
        result: {
          resume: { content: { basics: { name: 'Synthetic Candidate' } } },
          variants: [],
          warnings: [],
          jobSpec: {},
          matchReport: {},
          diff: {},
          quality: {},
          sourceEvidence: [],
        },
      },
      stop: null,
    })
    renderWorkbench()

    const diagnostics = screen
      .getByText('来源与运行诊断')
      .closest('details') as HTMLDetailsElement
    expect(diagnostics.open).toBe(false)
    expect(screen.getByLabelText('简历审阅与版本')).toBeTruthy()
  })

  it('keeps a selected interaction file on screen and reuses it after an API error', async () => {
    const answerRun = vi
      .fn()
      .mockResolvedValueOnce({
        kind: 'error' as const,
        error: { code: 'network_error', message: '连接断开' },
      })
      .mockResolvedValueOnce({ kind: 'ok' as const, data: {} })
    const fileRequest: InteractionRequest = {
      id: 'q-file',
      field: 'content.basics.name',
      prompt: '上传包含姓名的材料',
      reason: '需要补充材料',
      required: true,
      severity: 'blocking',
      privacy: 'personal',
      control: {
        type: 'file',
        acceptedMediaTypes: ['application/pdf'],
        maxFiles: 1,
      },
    }
    useRunStreamMock.mockReturnValue({
      state: streamState('needs_input', [fileRequest]),
      stop: null,
    })
    renderWorkbench({ client: { answerRun } as unknown as AgentApiClient })
    const file = new File(['proof'], 'proof.pdf', {
      type: 'application/pdf',
    })

    fireEvent.change(screen.getByLabelText('选择需要补充的文件'), {
      target: { files: [file] },
    })
    fireEvent.click(screen.getByRole('button', { name: '上传并继续' }))

    await screen.findByText('回答失败：连接断开')
    expect(screen.getByText('proof.pdf')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重试上传' }))
    await waitFor(() => expect(answerRun).toHaveBeenCalledTimes(2))

    const firstCall = answerRun.mock.calls[0] as unknown as [
      string,
      { interactionId: string; idempotencyKey: string; value: unknown },
      Array<{ fileId: string; file: File }>,
    ]
    const secondCall = answerRun.mock.calls[1] as unknown as typeof firstCall
    const [runId, answer, files] = firstCall
    expect(runId).toBe('run-1')
    expect(answer).toMatchObject({
      interactionId: 'q-file',
      value: [{ fileId: expect.any(String), mediaType: 'application/pdf' }],
    })
    expect(files).toHaveLength(1)
    expect(files[0]?.file).toBe(file)
    expect(files[0]?.fileId).toBe(
      (answer.value as Array<{ fileId: string }>)[0]?.fileId
    )
    expect(secondCall[1]).toEqual(answer)
    expect(secondCall[2]?.[0]?.file).toBe(file)
    expect(secondCall[2]?.[0]?.fileId).toBe(files[0]?.fileId)
  })

  it('describes missing runs without assuming why they disappeared', () => {
    useRunStreamMock.mockReturnValue({ state: streamState('lost'), stop: null })
    renderWorkbench()

    expect(screen.getByText('未找到这条运行记录')).toBeTruthy()
    expect(
      screen.getByText(/服务或账号已切换、记录过期，或记录已被删除/)
    ).toBeTruthy()
    expect(screen.getByText(/页面刷新后，已选附件需要重新选择/)).toBeTruthy()
    expect(screen.queryByText(/服务已重启/)).toBeNull()
  })

  it('does not promise that a failed run will pass after retry', () => {
    useRunStreamMock.mockReturnValue({
      state: streamState('failed'),
      stop: null,
    })
    renderWorkbench()

    expect(screen.getByText(/再次运行仍可能遇到同样的问题/)).toBeTruthy()
    expect(screen.queryByText(/重跑一次通常就能通过/)).toBeNull()
  })
})
