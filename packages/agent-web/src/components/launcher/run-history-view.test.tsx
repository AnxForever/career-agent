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
 */

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  type RunHistoryDeleteResult,
  RunHistoryView,
} from '@/components/launcher/run-history-view'

const runs = [
  {
    id: 'run-1',
    title: '目标岗位',
    subtitle: '2026-10-26 · 已完成',
  },
]

function renderHistory(result: RunHistoryDeleteResult = { kind: 'deleted' }) {
  const onOpenRun = vi.fn()
  const onDeleteRun = vi.fn(async () => result)
  render(
    <RunHistoryView
      runs={runs}
      onOpenRun={onOpenRun}
      onDeleteRun={onDeleteRun}
      runStore="sqlite"
    />
  )
  return { onOpenRun, onDeleteRun }
}

describe('RunHistoryView · delete a saved run', () => {
  it('keeps open and delete as separate controls and asks before deletion', () => {
    const { onOpenRun, onDeleteRun } = renderHistory()
    const open = screen.getByRole('button', { name: '打开定制：目标岗位' })
    const remove = screen.getByRole('button', { name: '删除定制：目标岗位' })

    expect(open.parentElement?.contains(remove)).toBe(true)
    expect(open.contains(remove)).toBe(false)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(onOpenRun).not.toHaveBeenCalled()
    expect(onDeleteRun).not.toHaveBeenCalled()

    fireEvent.click(remove)

    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(screen.getByText(/这次定制及其版本和导出产物/)).toBeTruthy()
    expect(screen.getByText(/账号、个人档案和其他定制会保留/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(onDeleteRun).not.toHaveBeenCalled()
  })

  it('keeps the entry and explains that an active run must finish first', async () => {
    const { onDeleteRun } = renderHistory({ kind: 'not_deletable' })
    fireEvent.click(screen.getByRole('button', { name: '删除定制：目标岗位' }))
    fireEvent.click(screen.getByRole('button', { name: '删除这次定制' }))

    expect(onDeleteRun).toHaveBeenCalledWith('run-1')
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('这次定制仍在执行')
    expect(screen.getByText('目标岗位')).toBeTruthy()
    expect(onDeleteRun).toHaveBeenCalledWith('run-1')
  })

  it('does not need a cached status to offer a server-checked delete action', () => {
    const onDeleteRun = vi.fn(async () => ({ kind: 'not_deletable' as const }))
    render(
      <RunHistoryView
        runs={[{ id: 'run-1', title: '状态未知', subtitle: '历史记录' }]}
        onOpenRun={vi.fn()}
        onDeleteRun={onDeleteRun}
      />
    )

    expect(
      screen.getByRole('button', { name: '删除定制：状态未知' })
    ).toBeTruthy()
  })
})
