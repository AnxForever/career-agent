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
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Sidebar } from '@/components/launcher/sidebar'
import { SidebarProvider } from '@/components/ui/sidebar'

function renderSidebar(element: ReactElement) {
  return render(<SidebarProvider>{element}</SidebarProvider>)
}

describe('Sidebar account navigation', () => {
  it('keeps the resume primary and groups the existing supporting routes', () => {
    const onSelectItem = vi.fn()
    renderSidebar(
      <Sidebar
        activeItem="resume"
        onSelectItem={onSelectItem}
        onOpenSettings={vi.fn()}
      />
    )
    expect(
      screen
        .getByRole('button', { name: '我的简历' })
        .getAttribute('aria-current')
    ).toBe('page')
    const jobTools = screen.getByRole('group', { name: '求职工具' })
    fireEvent.click(within(jobTools).getByRole('button', { name: '新建定制' }))
    expect(onSelectItem).toHaveBeenCalledWith('new')
    const utilities = screen.getByRole('group', { name: '更多' })
    expect(
      within(utilities).getByRole('button', { name: '使用指南' })
    ).toBeTruthy()
    expect(
      within(utilities).getByRole('button', { name: '运行记录' })
    ).toBeTruthy()
  })

  it('opens the job workspace from primary navigation', () => {
    const onSelectItem = vi.fn()

    renderSidebar(
      <Sidebar
        activeItem="resume"
        onSelectItem={onSelectItem}
        onOpenSettings={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: '求职看板' }))

    expect(onSelectItem).toHaveBeenCalledWith('jobs')
  })

  it('opens recent-run search from the collapsed source sidebar and selects its result', () => {
    const onSelectRun = vi.fn()
    renderSidebar(
      <Sidebar
        activeItem="resume"
        recentRuns={[
          { id: 'agent-run', title: 'Agent 应用投递', subtitle: '已完成' },
          { id: 'frontend-run', title: '前端投递', subtitle: '已完成' },
        ]}
        onSelectItem={vi.fn()}
        onSelectRun={onSelectRun}
        onOpenSettings={vi.fn()}
      />
    )
    const trigger = screen
      .getAllByRole('button', { name: '切换导航' })
      .find((button) => button.getAttribute('data-slot') === 'sidebar-trigger')
    if (!trigger) throw new Error('Expected the source header trigger')
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('button', { name: '搜索运行记录' }))
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索运行记录' }), {
      target: { value: 'Agent' },
    })
    expect(screen.queryByRole('button', { name: /前端投递/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Agent 应用投递/ }))
    expect(onSelectRun).toHaveBeenCalledWith('agent-run')
  })

  it('opens the profile without invoking logout', async () => {
    const onSelectItem = vi.fn()
    const onLogout = vi.fn()

    renderSidebar(
      <Sidebar
        activeItem="new"
        onSelectItem={onSelectItem}
        onOpenSettings={vi.fn()}
        onLogout={onLogout}
        userEmail="user@example.com"
      />
    )

    fireEvent.click(screen.getByRole('button', { name: '账户菜单' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '个人主页' }))

    expect(onSelectItem).toHaveBeenCalledWith('profile')
    expect(onLogout).not.toHaveBeenCalled()
  })

  it('keeps logout as a separate explicit action', async () => {
    const onSelectItem = vi.fn()
    const onLogout = vi.fn()

    renderSidebar(
      <Sidebar
        activeItem="new"
        onSelectItem={onSelectItem}
        onOpenSettings={vi.fn()}
        onLogout={onLogout}
        userEmail="user@example.com"
      />
    )

    fireEvent.click(screen.getByRole('button', { name: '账户菜单' }))
    expect(onLogout).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('menuitem', { name: '退出登录' }))

    expect(onLogout).toHaveBeenCalledOnce()
    expect(onSelectItem).not.toHaveBeenCalled()
  })

  it('keeps navigation usable after collapse without consuming editor shortcuts', () => {
    const onSelectItem = vi.fn()
    renderSidebar(
      <>
        <Sidebar
          activeItem="resume"
          onSelectItem={onSelectItem}
          onOpenSettings={vi.fn()}
        />
        <textarea aria-label="未发送内容" />
      </>
    )
    const findTrigger = () => {
      const trigger = screen
        .getAllByRole('button', { name: '切换导航' })
        .find(
          (button) => button.getAttribute('data-slot') === 'sidebar-trigger'
        )
      if (!trigger) throw new Error('Expected the source header trigger')
      return trigger
    }
    const trigger = findTrigger()
    fireEvent.keyDown(screen.getByRole('textbox', { name: '未发送内容' }), {
      key: 'b',
      ctrlKey: true,
    })
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(trigger)
    expect(findTrigger().getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: '求职看板' }))
    expect(onSelectItem).toHaveBeenCalledWith('jobs')
  })
})
