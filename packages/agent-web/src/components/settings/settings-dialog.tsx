/**
 * MIT License
 *
 * Copyright (c) 2025 Bytedance Ltd. and/or affiliates.
 * Copyright (c) 2025-2026 DeerFlow Authors.
 * Copyright (c) 2025 ShadcnStore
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

'use client'

import { CableIcon, DatabaseIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { DeerflowSettingsSection } from '@/components/deerflow/settings-section'
import { Button } from '@/components/deerflow/ui/button'
import { Input } from '@/components/deerflow/ui/input'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'

import { cx } from '@/lib/cx'
import {
  type AppSettings,
  backendUrlError,
  clearLocalData,
  normalizeBaseUrl,
} from '@/lib/settings'

export interface SettingsDialogProps {
  open: boolean
  settings: AppSettings
  onClose: () => void
  onSave: (settings: AppSettings) => void
}

export function SettingsDialog({
  open,
  settings,
  onClose,
  onSave,
}: SettingsDialogProps) {
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl)
  const [cleared, setCleared] = useState(false)
  const [addressError, setAddressError] = useState<string | null>(null)
  const [activeSection, setActiveSection] = useState<'connection' | 'local'>(
    'connection'
  )

  useEffect(() => {
    if (open) {
      setBaseUrl(settings.baseUrl)
      setCleared(false)
      setAddressError(null)
      setActiveSection('connection')
    }
  }, [open, settings.baseUrl])

  function handleSave() {
    const invalid = backendUrlError(baseUrl)
    if (invalid) {
      setAddressError(invalid)
      setActiveSection('connection')
      return
    }
    onSave({ baseUrl: normalizeBaseUrl(baseUrl) })
    onClose()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next, _eventDetails) => {
        if (!next) {
          onClose()
        }
      }}
    >
      {/* Actual DeerFlow settings dialog composition, commit
          a68dc2a1a01d776e45cee10b600105beef44f059. Existing save/cancel contract. */}
      <DialogContent className="flex h-[75vh] max-h-[calc(100vh-2rem)] flex-col sm:max-w-5xl md:max-w-6xl">
        <DialogHeader className="gap-1">
          <DialogTitle>设置</DialogTitle>
          <DialogDescription>
            管理服务连接与此浏览器的本地数据。
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
          <nav
            aria-label="设置章节"
            className="bg-sidebar min-h-0 overflow-y-auto rounded-lg border p-2"
          >
            <ul className="space-y-1 pr-1">
              {(
                [
                  { id: 'connection', label: '服务连接', icon: CableIcon },
                  { id: 'local', label: '本地数据', icon: DatabaseIcon },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <li key={id}>
                  <button
                    type="button"
                    onClick={() => setActiveSection(id)}
                    aria-current={activeSection === id ? 'page' : undefined}
                    className={cx(
                      'flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                      activeSection === id
                        ? 'bg-primary text-primary-foreground shadow-sm'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    <Icon className="size-4" />
                    <span>{label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <div className="h-full min-h-0 overflow-y-auto rounded-lg border">
            <div className="space-y-8 p-6">
              <div hidden={activeSection !== 'connection'}>
                <DeerflowSettingsSection
                  title="服务连接"
                  description="连接当前工作区使用的后端服务。"
                >
                  <Field>
                    <FieldLabel htmlFor="settings-backend-url">
                      后端地址
                    </FieldLabel>
                    <Input
                      id="settings-backend-url"
                      value={baseUrl}
                      onChange={(event) => setBaseUrl(event.target.value)}
                      placeholder="留空 = 与本站同源"
                    />
                    {addressError ? (
                      <p role="alert" className="text-xs text-error-emphasis">
                        {addressError}
                      </p>
                    ) : null}
                    <FieldDescription>
                      留空表示后端和本站由同一个地址提供（部署时的常见做法），此时无需配置。
                      只有后端跑在别处时才需要填写，例如本地开发用的
                      http://localhost:8787。API Key
                      只在后端环境变量里配置，不会保存在浏览器。
                    </FieldDescription>
                  </Field>
                </DeerflowSettingsSection>
              </div>
              <div hidden={activeSection !== 'local'}>
                <DeerflowSettingsSection
                  title="本地数据"
                  description="输入草稿和运行记录只保存在本机浏览器，不上云。清除后无法恢复。"
                >
                  <Button
                    variant="outline"
                    type="button"
                    onClick={() => {
                      clearLocalData()
                      setCleared(true)
                    }}
                    className={cx(
                      'self-start',
                      cleared && 'text-success-emphasis'
                    )}
                  >
                    {cleared ? '已清除本地数据' : '清除本地数据'}
                  </Button>
                  {/* The button's own label change is not announced on its own, and
                  success must not be conveyed by color alone. */}
                  <output className="sr-only">
                    {cleared ? '本地数据已清除' : ''}
                  </output>
                </DeerflowSettingsSection>
              </div>
            </div>
          </div>
        </div>

        <DialogFooter>
          <DialogClose render={<Button variant="secondary">取消</Button>} />
          <Button variant="default" type="button" onClick={handleSave}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
