/**
 * MIT License
 *
 * Copyright (c) 2025 Bytedance Ltd. and/or its affiliates
 * Copyright (c) 2025-2026 DeerFlow Authors
 * Copyright (c) 2025 ShadcnStore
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

// Actual DeerFlow ai-elements/artifact primitives, commit
// a68dc2a1a01d776e45cee10b600105beef44f059 (MIT). The resume format/style
// controls are domain extensions backed by the unchanged artifact controller.

'use client'

import { Download, Eye, FileCode2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  Artifact,
  ArtifactContent,
  ArtifactHeader,
} from '@/components/deerflow/artifact-panel'
import { Button } from '@/components/deerflow/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { OutputArtifact, RenderedVariant } from '@/lib/api/types'
import { cx } from '@/lib/cx'

const FORMAT_LABELS: Record<string, string> = {
  yaml: 'YAML',
  json: 'JSON',
  markdown: 'MD',
  html: 'HTML',
  latex: 'LaTeX',
  pdf: 'PDF',
  docx: 'DOCX',
  txt: 'TXT',
  rtf: 'RTF',
  odt: 'ODT',
}

export function downloadArtifact(artifact: OutputArtifact): void {
  const blob =
    artifact.encoding === 'base64'
      ? base64Blob(artifact.content, artifact.mediaType)
      : new Blob([artifact.content], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = artifact.filename
  anchor.click()
  URL.revokeObjectURL(url)
}

function base64Blob(content: string, mediaType: string): Blob {
  const binary = atob(content)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new Blob([bytes], { type: mediaType })
}

function htmlArtifact(variant: RenderedVariant): OutputArtifact | undefined {
  return variant.artifacts.find((artifact) => artifact.format === 'html')
}

function textArtifact(
  variant: RenderedVariant,
  format: string
): OutputArtifact | undefined {
  return variant.artifacts.find((artifact) => artifact.format === format)
}

export interface ArtifactPaneProps {
  variants: RenderedVariant[]
}

export function ArtifactPane({ variants }: ArtifactPaneProps) {
  const [styleIndex, setStyleIndex] = useState(0)
  const [view, setView] = useState<'preview' | 'source'>('preview')
  const variant = variants[Math.min(styleIndex, variants.length - 1)]

  const html = useMemo(
    () => (variant ? htmlArtifact(variant) : undefined),
    [variant]
  )

  if (!variant) {
    return (
      <div className="flex h-full min-h-64 items-center justify-center p-8 text-center">
        <p className="text-foreground-muted text-sm">
          渲染完成后产物会显示在这里。
        </p>
      </div>
    )
  }

  const failures = variant.failures
  const hasFailures = failures.length > 0

  return (
    <Artifact
      data-ui-source="deerflow/ai-elements/artifact"
      className="min-h-0 flex-1 rounded-none border-0 shadow-none"
    >
      <ArtifactHeader className="flex-col items-stretch gap-2 py-2">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="text-foreground-muted text-xs">排版样式</span>
            <Select
              items={variants.map((entry, index) => ({
                value: String(index),
                label: entry.label,
              }))}
              value={String(styleIndex)}
              onValueChange={(value) => {
                if (value !== null) setStyleIndex(Number(value))
              }}
            >
              <SelectTrigger aria-label="样式" className="w-full max-w-[240px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {variants.map((entry, index) => (
                  <SelectItem key={entry.style} value={String(index)}>
                    {entry.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onClick={() => setView('preview')}
              aria-pressed={view === 'preview'}
              className={cx(
                'gap-1.5',
                view === 'preview'
                  ? 'bg-secondary text-secondary-foreground'
                  : 'text-foreground-muted'
              )}
            >
              <Eye size={14} />
              预览
            </Button>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onClick={() => setView('source')}
              aria-pressed={view === 'source'}
              className={cx(
                'gap-1.5',
                view === 'source'
                  ? 'bg-secondary text-secondary-foreground'
                  : 'text-foreground-muted'
              )}
            >
              <FileCode2 size={14} />
              源码
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {variant.artifacts.map((artifact) => (
            <Button
              key={`${artifact.format}-${artifact.style}`}
              size="sm"
              variant={artifact.format === 'pdf' ? 'default' : 'outline'}
              onClick={() => downloadArtifact(artifact)}
              className="gap-1.5"
            >
              <Download size={13} />
              {FORMAT_LABELS[artifact.format] ?? artifact.format}
            </Button>
          ))}
          {variant.failures.map((failure) => (
            <span
              key={`${failure.format}-${failure.style}`}
              title={failure.message}
              className="bg-error-subtle text-error-emphasis flex items-center gap-2 rounded-full px-3 py-2 text-xs font-medium"
            >
              {FORMAT_LABELS[failure.format] ?? failure.format} 失败
            </span>
          ))}
        </div>

        {hasFailures ? (
          <p className="text-foreground-muted mt-2 text-xs leading-relaxed">
            有 {failures.length} 个格式渲染失败，其余产物不受影响，仍可下载。
          </p>
        ) : null}
      </ArtifactHeader>

      <ArtifactContent className="min-h-[400px] overflow-hidden bg-muted/30 p-0">
        {view === 'preview' && html ? (
          <iframe
            title="简历预览"
            srcDoc={html.content}
            className="h-full w-full border-0"
            sandbox=""
          />
        ) : view === 'preview' ? (
          <div className="flex h-full items-center justify-center p-6">
            <p className="text-foreground-muted max-w-[280px] text-center text-sm leading-relaxed">
              这个样式没有 HTML 产物。可以下载 PDF 查看，或切到源码视图。
            </p>
          </div>
        ) : (
          <pre className="break-anywhere text-foreground-muted h-full overflow-auto p-4 font-mono text-xs leading-relaxed">
            {textArtifact(variant, 'yaml')?.content ??
              textArtifact(variant, 'markdown')?.content ??
              textArtifact(variant, 'latex')?.content ??
              '（这个样式没有可展示的文本源码）'}
          </pre>
        )}
      </ArtifactContent>

      {variant.template ? (
        <p className="border-t px-4 py-2 text-xs text-muted-foreground">
          LaTeX 模板：{variant.template}
        </p>
      ) : null}
    </Artifact>
  )
}
