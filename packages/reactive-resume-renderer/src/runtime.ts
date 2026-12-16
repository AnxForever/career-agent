/**
 * MIT License
 *
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 * Copyright (c) 2026 Career Agent contributors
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

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import * as forme from '@formepdf/core'
import {
  assertPdfFonts,
  configureFontReader,
  createFontPreparer,
  createFontSubsetter,
  lostCharacters,
  renderResume,
} from '../vendor/runtime.mjs'
import { parseResumeData } from './data.js'
import type {
  ReactiveResumePageMap,
  ReactiveResumeRenderResult,
  ReactiveResumeTemplate,
} from './types.js'

const MAX_PDF_BYTES = 12 * 1024 * 1024
const MAX_PAGES = 64
const SUPPORTED_TEMPLATES = new Set<ReactiveResumeTemplate>([
  'bronzor',
  'leafish',
  'pikachu',
])

type FontRecord = { url: string; file: string; sha256: string }
let engine:
  | Promise<{
      renderSerializedDocWithLayout: (
        document: Record<string, unknown>
      ) => ReturnType<typeof forme.renderSerializedDocWithLayout>
      prepareFont: ReturnType<typeof createFontPreparer>
    }>
  | undefined

/** No network fallback: every allowed catalog URL resolves to a hash-checked package resource. */
async function createOfflineEngine() {
  const records = JSON.parse(
    await readFile(
      new URL('../resources/fonts/manifest.json', import.meta.url),
      'utf8'
    )
  ) as FontRecord[]
  const fontFiles = new Map<string, Uint8Array>()
  for (const record of records) {
    if (!/^[A-Za-z0-9-]+\.ttf$/.test(record.file))
      throw new Error('Invalid packaged font resource.')
    const bytes = await readFile(
      new URL(`../resources/fonts/${record.file}`, import.meta.url)
    )
    if (
      createHash('sha256').update(bytes).digest('hex').toLowerCase() !==
      record.sha256.toLowerCase()
    ) {
      throw new Error('Packaged font checksum does not match.')
    }
    fontFiles.set(record.url, bytes)
  }
  configureFontReader(async (source) => {
    const bytes = fontFiles.get(source)
    if (!bytes) throw new Error('Font is outside the packaged catalog.')
    return bytes
  })
  const wasm = await readFile(
    new URL(import.meta.resolve('harfbuzzjs/dist/harfbuzz-subset.wasm'))
  )
  return {
    renderSerializedDocWithLayout: (document: Record<string, unknown>) =>
      forme.renderSerializedDocWithLayout(document, { auditContent: true }),
    prepareFont: createFontPreparer(await createFontSubsetter(wasm)),
  }
}

export function isReactiveResumeTemplate(
  value: unknown
): value is ReactiveResumeTemplate {
  return (
    typeof value === 'string' &&
    SUPPORTED_TEMPLATES.has(value as ReactiveResumeTemplate)
  )
}

/** Run from the bounded worker; this is not an in-process sandbox or a general image/URL renderer. */
export async function renderReactiveResume(input: {
  template: ReactiveResumeTemplate
  data: unknown
}): Promise<ReactiveResumeRenderResult> {
  if (!isReactiveResumeTemplate(input.template))
    throw new Error('Unsupported resume template.')
  const data = parseResumeData(input.data)
  if (data.picture.url.trim())
    throw new Error('Pictures are not supported by this renderer.')
  data.metadata.template = input.template
  engine ??= createOfflineEngine()
  const result = await renderResume(await engine, {
    data,
    template: input.template,
    readImage: async () => {
      throw new Error('External images are disabled.')
    },
  })
  assertPdfFonts(result)
  const lost = lostCharacters(result.warnings)
  if (lost !== null) throw new Error('A character could not be rendered.')
  if (result.warnings.some((warning) => warning.startsWith('render defect:'))) {
    throw new Error('A layout defect was reported.')
  }
  const pageMap = result.pageMap as ReactiveResumePageMap
  if (
    result.pdf.byteLength < 5 ||
    result.pdf.byteLength > MAX_PDF_BYTES ||
    pageMap.pages.length < 1 ||
    pageMap.pages.length > MAX_PAGES
  ) {
    throw new Error('Rendered document exceeds supported limits.')
  }
  return {
    pdf: result.pdf,
    pageCount: pageMap.pages.length,
    pageMap,
    warnings: result.warnings,
    missingFonts: [],
    lostCharacters: [],
  }
}
