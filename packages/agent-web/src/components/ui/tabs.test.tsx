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

import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

function renderTabs(orientation: 'horizontal' | 'vertical') {
  return render(
    <Tabs defaultValue="details" orientation={orientation}>
      <TabsList>
        <TabsTrigger value="details">岗位详情</TabsTrigger>
        <TabsTrigger value="assistant">岗位助手</TabsTrigger>
      </TabsList>
      <TabsContent value="details">岗位内容</TabsContent>
      <TabsContent value="assistant">助手内容</TabsContent>
    </Tabs>
  )
}

describe('Tabs', () => {
  it('uses Base UI horizontal orientation data for layout and active styling', () => {
    const { container } = renderTabs('horizontal')
    const root = container.querySelector('[data-slot="tabs"]')
    const list = screen.getByRole('tablist')
    const activeTab = screen.getByRole('tab', { name: '岗位详情' })

    expect(root?.getAttribute('data-orientation')).toBe('horizontal')
    expect(root?.className).toContain('data-[orientation=horizontal]:flex-col')
    expect(list.className).toContain(
      'group-data-[orientation=horizontal]/tabs:h-8'
    )
    expect(activeTab.hasAttribute('data-active')).toBe(true)
  })

  it('uses the vertical orientation for list layout and keyboard semantics', () => {
    const { container } = renderTabs('vertical')
    const root = container.querySelector('[data-slot="tabs"]')
    const list = screen.getByRole('tablist')

    expect(root?.getAttribute('data-orientation')).toBe('vertical')
    expect(list.getAttribute('aria-orientation')).toBe('vertical')
    expect(list.className).toContain(
      'group-data-[orientation=vertical]/tabs:flex-col'
    )
  })
})
