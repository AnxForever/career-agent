/**
 * MIT License
 *
 * Copyright (c) 2025 Bytedance Ltd. and/or its affiliates
 * Copyright (c) 2025-2026 DeerFlow Authors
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
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

'use client'

// Direct composition from DeerFlow workspace-sidebar.tsx, workspace-header.tsx,
// workspace-nav-chat-list.tsx, recent-chat-list.tsx and workspace-nav-menu.tsx,
// a68dc2a1a01d776e45cee10b600105beef44f059 (MIT). Career routes replace thread routes.
import {
  BookOpen,
  BriefcaseBusiness,
  ChevronsUpDown,
  History,
  LogOut,
  MessageSquarePlus,
  SearchIcon,
  Settings,
  SquarePen,
  UserRound,
} from 'lucide-react'
import { useId, useState } from 'react'
import { Logo } from '@/components/brand/logo'
import { WorkspaceSidebarTrigger } from '@/components/deerflow/workspace-header'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  Sidebar as SidebarRoot,
  useSidebar,
} from '@/components/ui/sidebar'

export type ShellView = 'resume' | 'jobs' | 'new' | 'plaza' | 'runs' | 'profile'

export interface RecentRun {
  id: string
  title: string
  subtitle: string
}

export interface SidebarProps {
  activeItem: ShellView
  recentRuns?: RecentRun[]
  onSelectItem: (id: ShellView) => void
  onSelectRun?: (id: string) => void
  onOpenSettings: () => void
  onLogout?: () => void
  userEmail?: string
}

const SUPPORTING_NAV = [
  {
    label: '求职工具',
    items: [
      { id: 'jobs' as const, label: '求职看板', icon: BriefcaseBusiness },
      { id: 'new' as const, label: '新建定制', icon: SquarePen },
    ],
  },
  {
    label: '更多',
    items: [
      { id: 'plaza' as const, label: '使用指南', icon: BookOpen },
      { id: 'runs' as const, label: '运行记录', icon: History },
    ],
  },
]

export function Sidebar({
  activeItem,
  recentRuns = [],
  onSelectItem,
  onSelectRun,
  onOpenSettings,
  onLogout,
  userEmail,
}: SidebarProps) {
  const { isMobile, open, setOpen } = useSidebar()
  const expanded = isMobile || open
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const searchId = useId()
  const normalizedQuery = query.trim().toLocaleLowerCase('zh-CN')
  const visibleRuns = normalizedQuery
    ? recentRuns.filter((run) =>
        `${run.title} ${run.subtitle}`
          .toLocaleLowerCase('zh-CN')
          .includes(normalizedQuery)
      )
    : recentRuns

  return (
    <SidebarRoot variant="sidebar" collapsible="icon">
      <SidebarHeader className="py-0">
        <div className="group/workspace-header flex h-12 flex-col justify-center">
          {expanded ? (
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                className="text-primary ml-2 cursor-pointer font-serif"
                aria-label="Career Agent 工作区"
                onClick={() => onSelectItem('resume')}
              >
                <Logo />
              </button>
              <WorkspaceSidebarTrigger />
            </div>
          ) : (
            <div className="flex w-full cursor-pointer items-center justify-center">
              <span className="text-primary block pt-1 font-serif group-hover/workspace-header:hidden">
                CA
              </span>
              <WorkspaceSidebarTrigger className="hidden pl-2 group-hover/workspace-header:block" />
            </div>
          )}
        </div>
        <SidebarMenu className="gap-1">
          <SidebarMenuItem>
            <SidebarMenuButton
              isActive={activeItem === 'resume'}
              aria-current={activeItem === 'resume' ? 'page' : undefined}
              aria-label="我的简历"
              tooltip="我的简历"
              onClick={() => onSelectItem('resume')}
              className="text-muted-foreground"
            >
              <MessageSquarePlus size={16} />
              <span>我的简历</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <nav aria-label="主导航">
          {recentRuns.length > 0 ? (
            <SidebarGroup className="pt-1">
              <SidebarMenu className="gap-1">
                <SidebarMenuItem>
                  <SidebarMenuButton
                    onClick={() => {
                      if (!isMobile && !open) setOpen(true)
                      setSearchOpen((value) => !value)
                    }}
                    aria-label="搜索运行记录"
                    aria-expanded={searchOpen}
                    tooltip="搜索运行记录"
                    className="text-muted-foreground"
                  >
                    <SearchIcon />
                    <span>搜索运行记录</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroup>
          ) : null}
          {SUPPORTING_NAV.map((group) => (
            <fieldset
              key={group.label}
              aria-label={group.label}
              className="relative flex w-full min-w-0 flex-col border-0 p-2 pt-1"
            >
              <SidebarMenu className="gap-1">
                {group.items.map(({ id, label, icon: Icon }) => (
                  <SidebarMenuItem key={id}>
                    <SidebarMenuButton
                      isActive={activeItem === id}
                      aria-current={activeItem === id ? 'page' : undefined}
                      aria-label={label}
                      tooltip={label}
                      onClick={() => onSelectItem(id)}
                      className="text-muted-foreground"
                    >
                      <Icon />
                      <span>{label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </fieldset>
          ))}
        </nav>
        {expanded && recentRuns.length > 0 ? (
          <SidebarGroup>
            <SidebarGroupLabel>最近定制</SidebarGroupLabel>
            <SidebarGroupContent>
              {searchOpen ? (
                <>
                  <label className="sr-only" htmlFor={searchId}>
                    搜索运行记录
                  </label>
                  <SidebarInput
                    id={searchId}
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="搜索运行记录"
                    className="mb-2"
                  />
                </>
              ) : null}
              <SidebarMenu className="gap-1">
                {visibleRuns.length === 0 ? (
                  <SidebarMenuItem className="px-2 py-2 text-xs leading-relaxed text-muted-foreground">
                    没有匹配「{query.trim()}」的运行记录。
                  </SidebarMenuItem>
                ) : (
                  visibleRuns.map((run) => (
                    <SidebarMenuItem key={run.id}>
                      <SidebarMenuButton
                        onClick={() => onSelectRun?.(run.id)}
                        title={run.subtitle}
                      >
                        <span className="truncate">{run.title}</span>
                        <span className="sr-only">{run.subtitle}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))
                )}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ) : null}
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu className="w-full gap-1">
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <SidebarMenuButton
                    size="lg"
                    aria-label="账户菜单"
                    className="data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground"
                  />
                }
              >
                {expanded ? (
                  <div className="text-muted-foreground flex w-full items-center gap-2 text-left text-sm">
                    <Settings className="size-4" />
                    <span>设置和更多</span>
                    <ChevronsUpDown className="text-muted-foreground ml-auto size-4" />
                    {userEmail ? (
                      <span className="sr-only">{userEmail}</span>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex size-full items-center justify-center">
                    <Settings className="text-muted-foreground size-4" />
                  </div>
                )}
              </DropdownMenuTrigger>
              <DropdownMenuContent
                className="w-(--anchor-width) min-w-56 rounded-lg"
                align="end"
                sideOffset={4}
              >
                <DropdownMenuGroup>
                  <DropdownMenuItem aria-label="设置" onClick={onOpenSettings}>
                    <Settings />
                    设置
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    aria-label="个人主页"
                    onClick={() => onSelectItem('profile')}
                  >
                    <UserRound />
                    个人主页
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                {onLogout ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuItem
                        aria-label="退出登录"
                        onClick={onLogout}
                      >
                        <LogOut />
                        退出登录
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      {!isMobile ? <SidebarRail /> : null}
    </SidebarRoot>
  )
}
