/**
 * MIT License
 *
 * Copyright (c) 2025 ShadcnStore
 * Copyright (c) 2025 Bytedance Ltd. and/or its affiliates
 * Copyright (c) 2025-2026 DeerFlow Authors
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

// DeerFlow workspace/chats body and SettingsSection layout, pinned at
// a68dc2a1a01d776e45cee10b600105beef44f059 (MIT). The real run table and
// delete actions are retained domain extensions, with separately licensed UI.
'use client'

import { ArrowUpRight, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { DeerflowSettingsSection } from '@/components/deerflow/settings-section'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from './source-table'

export interface RunHistoryItem {
  id: string
  title: string
  subtitle: string
}

export interface RunHistoryViewProps {
  runs: RunHistoryItem[]
  onOpenRun: (runId: string) => void
  onDeleteRun: (runId: string) => Promise<RunHistoryDeleteResult>
  runStore?: 'memory' | 'sqlite'
}

export type RunHistoryDeleteResult =
  | { kind: 'deleted' }
  | { kind: 'not_found' }
  | { kind: 'not_deletable' }
  | { kind: 'error'; message: string }

export function RunHistoryView({
  runs,
  onOpenRun,
  onDeleteRun,
  runStore,
}: RunHistoryViewProps) {
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)
  const [deletingRunId, setDeletingRunId] = useState<string | null>(null)
  const [deleteFeedback, setDeleteFeedback] = useState<{
    runId: string
    message: string
    kind: 'error' | 'status'
  } | null>(null)
  async function confirmDelete(runId: string) {
    setDeletingRunId(runId)
    setDeleteFeedback(null)
    try {
      const result = await onDeleteRun(runId)
      setPendingDeleteId(null)
      if (result.kind === 'not_deletable') {
        setDeleteFeedback({
          runId,
          kind: 'error',
          message: '这次定制仍在执行，已保留记录。任务结束后可以再删除。',
        })
      } else if (result.kind === 'not_found') {
        setDeleteFeedback({
          runId,
          kind: 'status',
          message: '服务端已无此记录，本机历史列表已清理。',
        })
      } else if (result.kind === 'error') {
        setDeleteFeedback({ runId, kind: 'error', message: result.message })
      }
    } catch {
      setPendingDeleteId(null)
      setDeleteFeedback({
        runId,
        kind: 'error',
        message: '暂时无法确认删除状态。记录仍在列表中，请检查连接后重试。',
      })
    } finally {
      setDeletingRunId(null)
    }
  }

  const retention =
    runStore === 'sqlite'
      ? '运行详情保存在本机后端数据库中，重启后仍可读取。'
      : runStore === 'memory'
        ? '当前后端使用内存存储，重启后运行详情会丢失。'
        : '运行详情由当前后端保存，保留时间取决于后端配置。'
  return (
    <div className="mx-auto flex w-full max-w-(--container-width-md) flex-1 flex-col gap-8 px-4 pt-8 pb-6">
      <div className="flex flex-col gap-2">
        <h1 className="sr-only">运行记录</h1>
        <p className="text-sm text-muted-foreground">
          查看、继续或删除已经创建的简历定制。
        </p>
      </div>
      <DeerflowSettingsSection
        title="定制任务"
        description={
          <>
            {runs.length} 次定制 · 列表只保存运行元数据。{retention}
          </>
        }
      >
        <div className="overflow-hidden">
          <Table aria-label="运行记录">
            <TableHeader>
              <TableRow>
                <TableHead className="px-4">定制任务</TableHead>
                <TableHead className="hidden sm:table-cell">最近状态</TableHead>
                <TableHead className="px-4 text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={3}
                    className="h-48 text-center whitespace-normal"
                  >
                    <p className="font-medium">还没有运行记录</p>
                    <p className="mt-2 text-muted-foreground">
                      完成第一次简历定制后，运行会出现在这里。
                    </p>
                    <p className="mt-2 text-xs text-muted-foreground">
                      从侧栏的「新建定制」开始
                    </p>
                  </TableCell>
                </TableRow>
              ) : (
                runs.map((run) => (
                  <TableRow key={run.id}>
                    <TableCell className="max-w-[220px] px-4 whitespace-normal sm:max-w-none">
                      <p className="font-medium break-words">{run.title}</p>
                      <p className="mt-1 text-xs text-muted-foreground sm:hidden">
                        {run.subtitle}
                      </p>
                      {deleteFeedback?.runId === run.id ? (
                        <p
                          role={
                            deleteFeedback.kind === 'error' ? 'alert' : 'status'
                          }
                          className="mt-2 text-sm text-muted-foreground"
                        >
                          {deleteFeedback.message}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground sm:table-cell">
                      {run.subtitle}
                    </TableCell>
                    <TableCell className="px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => onOpenRun(run.id)}
                          title={run.id}
                          aria-label={`打开定制：${run.title}`}
                        >
                          <span className="hidden sm:inline">打开工作台</span>
                          <ArrowUpRight size={15} />
                        </Button>
                        <AlertDialog
                          open={pendingDeleteId === run.id}
                          onOpenChange={(open) => {
                            if (deletingRunId !== run.id) {
                              setPendingDeleteId(open ? run.id : null)
                            }
                          }}
                        >
                          <AlertDialogTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label={`删除定制：${run.title}`}
                                disabled={deletingRunId !== null}
                                onClick={() => setDeleteFeedback(null)}
                              />
                            }
                          >
                            <Trash2 size={16} />
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>
                                删除这次定制？
                              </AlertDialogTitle>
                            </AlertDialogHeader>
                            <AlertDialogDescription>
                              将从账号中删除「{run.title}
                              」这次定制及其版本和导出产物。
                              账号、个人档案和其他定制会保留。运行仍在执行时，服务端会拒绝删除，
                              你可以稍后重试。
                            </AlertDialogDescription>
                            <AlertDialogFooter>
                              <AlertDialogCancel
                                render={
                                  <Button
                                    variant="secondary"
                                    disabled={deletingRunId === run.id}
                                  />
                                }
                              >
                                取消
                              </AlertDialogCancel>
                              <AlertDialogAction
                                variant="destructive"
                                disabled={deletingRunId === run.id}
                                onClick={() => void confirmDelete(run.id)}
                              >
                                {deletingRunId === run.id
                                  ? '正在删除…'
                                  : '删除这次定制'}
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
        {runs.length === 0 && deleteFeedback ? (
          <p
            role={deleteFeedback.kind === 'error' ? 'alert' : 'status'}
            className="mt-4 text-sm text-muted-foreground"
          >
            {deleteFeedback.message}
          </p>
        ) : null}
      </DeerflowSettingsSection>
    </div>
  )
}
