/**
 * MIT License
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
 * of the Software, and to permit persons to whom the Software is furnished to
 * do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

export const MAX_INSPECTION_PDF_BYTES = 12 * 1024 * 1024
export const MAX_INSPECTION_METADATA_BYTES = 64 * 1024
export const MAX_INSPECTION_KEYS = 128

export type PdfInspectionFailureCode =
  | 'pdf_invalid'
  | 'input_limit_exceeded'
  | 'page_limit_exceeded'
  | 'text_limit_exceeded'
  | 'inspection_cancelled'
  | 'inspection_timeout'
  | 'inspection_failed'
  | 'inspection_unavailable'

export interface PdfInspectionKey {
  path: string
  value: string
  kind: 'text' | 'email' | 'phone'
}

export interface PdfInspectionPageMeasurement {
  page: number
  textRows: number
  textChars: number
  textBandCoverage: number
  geometrySupported: boolean
}

export interface PdfInspectionMeasurement {
  coverage: 'complete' | 'partial' | 'not_checked'
  code?: PdfInspectionFailureCode
  actualPages?: number
  pages: PdfInspectionPageMeasurement[]
  keys: {
    checked: number
    total: number
    missing: string[]
    hits: Array<{ path: string; page: number }>
  }
}

export interface PdfInspectionLimits {
  maxPages: number
  maxItemsPerPage: number
  maxCharsPerPage: number
  maxChunksPerPage: number
  maxTotalItems: number
  maxTotalChars: number
  maxTotalChunks: number
  /** Cooperative deadline only; PdfInspector enforces the process deadline. */
  deadlineMs: number
}

export const PDF_INSPECTION_LIMITS: Readonly<PdfInspectionLimits> = {
  maxPages: 10,
  maxItemsPerPage: 20_000,
  maxCharsPerPage: 100_000,
  maxChunksPerPage: 1_000,
  maxTotalItems: 60_000,
  maxTotalChars: 300_000,
  maxTotalChunks: 3_000,
  deadlineMs: 8_000,
}

const PDF_PACKAGE = fileURLToPath(
  new URL('../../', import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs'))
)
const RESOURCE_DIRECTORIES: Record<string, string> = {
  standardFontDataUrl: path.join(PDF_PACKAGE, 'standard_fonts'),
  cMapUrl: path.join(PDF_PACKAGE, 'cmaps'),
  wasmUrl: path.join(PDF_PACKAGE, 'wasm'),
}
const KEY_PATH =
  /^[A-Za-z_][A-Za-z0-9_]*(?:\.(?:[A-Za-z_][A-Za-z0-9_]*|[0-9]+))*$/u

export function makeNotCheckedMeasurement(
  code: PdfInspectionFailureCode,
  total: number
): PdfInspectionMeasurement {
  return {
    coverage: 'not_checked',
    code,
    pages: [],
    keys: {
      checked: 0,
      total: Number.isSafeInteger(total)
        ? Math.max(0, Math.min(total, MAX_INSPECTION_KEYS))
        : 0,
      missing: [],
      hits: [],
    },
  }
}

function normalize(value: string, kind: PdfInspectionKey['kind']): string {
  const compact = value
    .normalize('NFKC')
    .replace(/[\s\u200b-\u200d\ufeff]/gu, '')
  if (kind === 'email') return compact.toLowerCase()
  if (kind === 'phone') return compact.replace(/\D/gu, '')
  return compact
}

function validKeys(keys: PdfInspectionKey[]): boolean {
  if (!Array.isArray(keys) || keys.length > MAX_INSPECTION_KEYS) return false
  const seen = new Set<string>()
  return keys.every((key) => {
    if (
      !key ||
      typeof key.path !== 'string' ||
      key.path.length > 128 ||
      !KEY_PATH.test(key.path) ||
      seen.has(key.path) ||
      typeof key.value !== 'string' ||
      key.value.length > 1_024 ||
      !['text', 'email', 'phone'].includes(key.kind) ||
      !normalize(key.value, key.kind)
    )
      return false
    seen.add(key.path)
    return true
  })
}

function safeLimits(
  requested: Partial<PdfInspectionLimits> = {}
): PdfInspectionLimits | null {
  const limits = { ...PDF_INSPECTION_LIMITS }
  for (const name of Object.keys(PDF_INSPECTION_LIMITS) as Array<
    keyof PdfInspectionLimits
  >) {
    const value = requested[name]
    if (value === undefined) continue
    if (!Number.isSafeInteger(value) || value < 1) return null
    limits[name] = Math.min(value, limits[name])
  }
  return limits
}

interface Position {
  y: number
  start: number
  end: number
}

function pageGeometry(
  positions: Position[],
  height: number,
  supported: boolean
) {
  if (!supported)
    return { textRows: 0, textBandCoverage: 0, geometrySupported: false }
  const rows: number[] = []
  for (const y of positions.map((item) => item.y).sort((a, b) => a - b)) {
    if (rows.length === 0 || y - rows[rows.length - 1] > 2.5) rows.push(y)
  }
  const intervals: Array<{ start: number; end: number }> = []
  for (const { start, end } of positions.sort((a, b) => a.start - b.start)) {
    if (end <= start) continue
    const last = intervals[intervals.length - 1]
    if (!last || start > last.end) intervals.push({ start, end })
    else last.end = Math.max(last.end, end)
  }
  const coverage =
    intervals.reduce(
      (sum, interval) => sum + interval.end - interval.start,
      0
    ) / height
  return {
    textRows: rows.length,
    textBandCoverage: Math.max(
      0,
      Math.min(1, Math.round(coverage * 10_000) / 10_000)
    ),
    geometrySupported: true,
  }
}

class TextBudgetExceeded extends Error {}

/**
 * Reads final in-memory PDF bytes only. No URL, filesystem path, shell, model,
 * rendering mutation or text-bearing diagnostics are accepted or returned.
 * Run through PdfInspector for a hard process deadline; this helper alone is
 * not a CPU/memory sandbox and its timer can only interrupt cooperative work.
 */
export async function measurePdfInspection(
  pdf: Buffer,
  expectedKeys: PdfInspectionKey[],
  options: { signal?: AbortSignal; limits?: Partial<PdfInspectionLimits> } = {}
): Promise<PdfInspectionMeasurement> {
  const total = Array.isArray(expectedKeys) ? expectedKeys.length : 0
  const limits = safeLimits(options.limits)
  if (options.signal?.aborted)
    return makeNotCheckedMeasurement('inspection_cancelled', total)
  try {
    if (
      !Buffer.isBuffer(pdf) ||
      pdf.byteLength < 5 ||
      pdf.byteLength > MAX_INSPECTION_PDF_BYTES ||
      !validKeys(expectedKeys) ||
      !limits ||
      Buffer.byteLength(
        JSON.stringify({ pdfByteLength: pdf.byteLength, expectedKeys })
      ) > MAX_INSPECTION_METADATA_BYTES
    )
      return makeNotCheckedMeasurement('input_limit_exceeded', total)
  } catch {
    return makeNotCheckedMeasurement('input_limit_exceeded', total)
  }
  if (!pdf.subarray(0, 5).equals(Buffer.from('%PDF-')))
    return makeNotCheckedMeasurement('pdf_invalid', total)
  // safeLimits was checked before doing any parser work.
  if (!limits) return makeNotCheckedMeasurement('input_limit_exceeded', total)
  const deadline = performance.now() + limits.deadlineMs
  const controller = new AbortController()
  let cancelled: PdfInspectionFailureCode | undefined
  let task: ReturnType<typeof getDocument> | undefined
  let actualPages: number | undefined
  let resourcesFailed = false
  const pages: PdfInspectionPageMeasurement[] = []
  const hits = new Map<string, number>()
  const normalizedKeys = expectedKeys.map((key) => ({
    ...key,
    normalized: normalize(key.value, key.kind),
  }))
  const stop = (code: PdfInspectionFailureCode) => {
    if (controller.signal.aborted) return
    cancelled = code
    controller.abort()
    void task?.destroy().catch(() => undefined)
  }
  const abort = () => stop('inspection_cancelled')
  options.signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(() => stop('inspection_timeout'), limits.deadlineMs)
  const checkActive = () => {
    if (performance.now() >= deadline) stop('inspection_timeout')
    if (controller.signal.aborted) throw new Error('Inspection stopped')
  }
  const partial = (
    code: PdfInspectionFailureCode
  ): PdfInspectionMeasurement => ({
    coverage: 'partial',
    code,
    actualPages,
    pages,
    keys: {
      checked: hits.size,
      total,
      missing: [],
      hits: expectedKeys
        .filter((key) => hits.has(key.path))
        .map((key) => ({ path: key.path, page: hits.get(key.path) as number })),
    },
  })
  try {
    checkActive()
    class LocalBinaryDataFactory {
      async fetch({
        kind,
        filename,
      }: {
        kind: string
        filename: string
      }): Promise<Uint8Array> {
        const directory = RESOURCE_DIRECTORIES[kind]
        if (
          !directory ||
          typeof filename !== 'string' ||
          /[\\/]/u.test(filename) ||
          filename === '.' ||
          filename === '..'
        ) {
          resourcesFailed = true
          throw new Error('PDF resource unavailable')
        }
        try {
          return new Uint8Array(await readFile(path.join(directory, filename)))
        } catch {
          resourcesFailed = true
          throw new Error('PDF resource unavailable')
        }
      }
    }
    task = getDocument({
      data: new Uint8Array(pdf),
      BinaryDataFactory: LocalBinaryDataFactory,
      disableFontFace: true,
      useSystemFonts: false,
      enableXfa: false,
      useWorkerFetch: false,
      standardFontDataUrl: `${RESOURCE_DIRECTORIES.standardFontDataUrl.replaceAll('\\', '/')}/`,
      stopAtErrors: true,
      verbosity: 0,
    })
    const document = await task.promise
    checkActive()
    actualPages = document.numPages
    if (!Number.isSafeInteger(actualPages) || actualPages < 1)
      throw new Error('Invalid page count')
    if (actualPages > limits.maxPages) return partial('page_limit_exceeded')
    let totalItems = 0
    let totalChars = 0
    let totalChunks = 0
    for (let pageNumber = 1; pageNumber <= actualPages; pageNumber++) {
      checkActive()
      const page = await document.getPage(pageNumber)
      const viewport = page.getViewport({ scale: 1 })
      let geometrySupported =
        page.rotate % 180 === 0 &&
        Number.isFinite(viewport.height) &&
        viewport.height > 0
      const positions: Position[] = []
      let text = ''
      let items = 0
      let chars = 0
      let chunks = 0
      const reader = page.streamTextContent().getReader()
      try {
        while (true) {
          checkActive()
          const next = await reader.read()
          checkActive()
          if (next.done) break
          if (
            ++chunks > limits.maxChunksPerPage ||
            ++totalChunks > limits.maxTotalChunks
          )
            throw new TextBudgetExceeded()
          for (const item of next.value.items) {
            checkActive()
            if (!('str' in item) || typeof item.str !== 'string') continue
            // Empty and whitespace items still consume parsing work and budget.
            if (
              ++items > limits.maxItemsPerPage ||
              ++totalItems > limits.maxTotalItems
            )
              throw new TextBudgetExceeded()
            chars += item.str.length
            totalChars += item.str.length
            if (
              chars > limits.maxCharsPerPage ||
              totalChars > limits.maxTotalChars
            )
              throw new TextBudgetExceeded()
            text += `${item.str} `
            if (!item.str.trim()) continue
            const matrix = item.transform
            const valid =
              Array.isArray(matrix) &&
              matrix.length === 6 &&
              matrix.every(Number.isFinite) &&
              Number.isFinite(item.height) &&
              item.height > 0 &&
              Number.isFinite(item.width) &&
              item.width >= 0 &&
              item.dir !== 'ttb' &&
              Math.abs(matrix[1]) < 0.01 &&
              Math.abs(matrix[2]) < 0.01
            if (!valid) {
              geometrySupported = false
              continue
            }
            const baseline = viewport.convertToViewportPoint(
              matrix[4],
              matrix[5]
            )[1]
            const top = viewport.convertToViewportPoint(
              matrix[4],
              matrix[5] + Math.abs(item.height)
            )[1]
            positions.push({
              y: baseline,
              start: Math.max(0, Math.min(top, baseline)),
              end: Math.min(viewport.height, Math.max(top, baseline)),
            })
          }
        }
      } finally {
        // PDF.js requires an Error reason in its stream cancellation protocol;
        // undefined closes the web stream before its transport marks it closed,
        // allowing a pending CLOSE message to reject outside this promise.
        await reader
          .cancel(new Error('PDF inspection stream closed'))
          .catch(() => undefined)
        reader.releaseLock()
        page.cleanup()
      }
      // Only a completely read page contributes metrics or confirmed key hits.
      pages.push({
        page: pageNumber,
        textChars: text.replace(/\s/gu, '').length,
        ...pageGeometry(positions, viewport.height, geometrySupported),
      })
      const canonical = {
        text: normalize(text, 'text'),
        email: normalize(text, 'email'),
        phone: normalize(text, 'phone'),
      }
      for (const key of normalizedKeys) {
        if (!hits.has(key.path) && canonical[key.kind].includes(key.normalized))
          hits.set(key.path, pageNumber)
      }
    }
    if (resourcesFailed) return partial('inspection_failed')
    return {
      coverage: 'complete',
      actualPages,
      pages,
      keys: {
        checked: total,
        total,
        missing: expectedKeys
          .filter((key) => !hits.has(key.path))
          .map((key) => key.path),
        hits: expectedKeys
          .filter((key) => hits.has(key.path))
          .map((key) => ({
            path: key.path,
            page: hits.get(key.path) as number,
          })),
      },
    }
  } catch (error) {
    if (error instanceof TextBudgetExceeded)
      return partial('text_limit_exceeded')
    const invalid =
      error instanceof Error &&
      ['InvalidPDFException', 'FormatError', 'PasswordException'].includes(
        error.name
      )
    const result = makeNotCheckedMeasurement(
      cancelled ?? (invalid ? 'pdf_invalid' : 'inspection_failed'),
      total
    )
    if (actualPages !== undefined) result.actualPages = actualPages
    return result
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', abort)
    await task?.destroy().catch(() => undefined)
  }
}
