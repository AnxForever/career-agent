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

import { spawn } from 'node:child_process'
import { access, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type {
  PdfInspectionFailureCode,
  PdfInspectionKey,
  PdfInspectionMeasurement,
} from './pdf-inspection-measure'

export const PDF_INSPECTION_MAX_PDF_BYTES = 12 * 1024 * 1024
export const PDF_INSPECTION_MAX_METADATA_BYTES = 64 * 1024
export const PDF_INSPECTION_MAX_OUTPUT_BYTES = 32 * 1024
const MAX_STDERR_BYTES = 64 * 1024
const MAX_INSPECTION_MS = 10_000
const MAX_KEYS = 128
const MAX_PATH_LENGTH = 128
const MAX_KEY_CHARACTERS = 1024
const MAX_PAGES = 10
const require = createRequire(import.meta.url)
const FAILURE_CODES = new Set<PdfInspectionFailureCode>([
  'pdf_invalid',
  'input_limit_exceeded',
  'page_limit_exceeded',
  'text_limit_exceeded',
  'inspection_cancelled',
  'inspection_timeout',
  'inspection_failed',
  'inspection_unavailable',
])

/** All options are trusted operator configuration, never HTTP request fields. */
export interface PdfInspectorOptions {
  temporaryDirectory?: string
  env?: NodeJS.ProcessEnv
  workerPath?: string
  /** A trusted test/operator may shorten, but cannot extend, the 10s ceiling. */
  timeoutMs?: number
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function onlyKeys(value: Record<string, unknown>, names: readonly string[]) {
  return Object.keys(value).every((name) => names.includes(name))
}

function integer(
  value: unknown,
  minimum: number,
  maximum: number
): value is number {
  return (
    Number.isSafeInteger(value) &&
    (value as number) >= minimum &&
    (value as number) <= maximum
  )
}

function expectedKeysAreValid(value: unknown): value is PdfInspectionKey[] {
  if (!Array.isArray(value) || value.length > MAX_KEYS) return false
  const paths = new Set<string>()
  for (const key of value) {
    if (
      !record(key) ||
      !onlyKeys(key, ['path', 'value', 'kind']) ||
      typeof key.path !== 'string' ||
      key.path.length > MAX_PATH_LENGTH ||
      !/^[A-Za-z_][A-Za-z0-9_]*(?:\.(?:[A-Za-z_][A-Za-z0-9_]*|[0-9]+))*$/u.test(
        key.path
      ) ||
      paths.has(key.path) ||
      typeof key.value !== 'string' ||
      !key.value.trim() ||
      key.value.length > MAX_KEY_CHARACTERS ||
      !['text', 'email', 'phone'].includes(String(key.kind))
    )
      return false
    paths.add(key.path)
  }
  return true
}

function notChecked(
  code: PdfInspectionFailureCode,
  total: number
): PdfInspectionMeasurement {
  return {
    coverage: 'not_checked',
    code,
    pages: [],
    keys: { checked: 0, total, missing: [], hits: [] },
  }
}

export interface PdfInspectionFrame {
  pdf: Buffer
  expectedKeys: PdfInspectionKey[]
}

/** Strict binary protocol; the PDF is never JSON/base64 or an executable URL. */
export function parsePdfInspectionFrame(
  input: Buffer
): PdfInspectionFrame | null {
  if (!Buffer.isBuffer(input) || input.length < 4) return null
  const length = input.readUInt32BE(0)
  if (
    !length ||
    length > PDF_INSPECTION_MAX_METADATA_BYTES ||
    input.length < 4 + length
  )
    return null
  try {
    const metadata: unknown = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(
        input.subarray(4, 4 + length)
      )
    )
    if (
      !record(metadata) ||
      !onlyKeys(metadata, ['pdfByteLength', 'expectedKeys']) ||
      !integer(metadata.pdfByteLength, 5, PDF_INSPECTION_MAX_PDF_BYTES) ||
      !expectedKeysAreValid(metadata.expectedKeys) ||
      input.length !== 4 + length + metadata.pdfByteLength
    )
      return null
    const pdf = input.subarray(4 + length)
    if (!pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))) return null
    return { pdf, expectedKeys: metadata.expectedKeys }
  } catch {
    return null
  }
}

function measurementFromOutput(
  output: Buffer,
  expectedKeys: PdfInspectionKey[]
): PdfInspectionMeasurement | null {
  try {
    const value: unknown = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(output)
    )
    if (
      !record(value) ||
      !onlyKeys(value, ['coverage', 'code', 'actualPages', 'pages', 'keys'])
    )
      return null
    if (
      !['complete', 'partial', 'not_checked'].includes(String(value.coverage))
    )
      return null
    if (
      value.code !== undefined &&
      !FAILURE_CODES.has(value.code as PdfInspectionFailureCode)
    )
      return null
    if (
      value.coverage === 'complete'
        ? value.code !== undefined
        : value.code === undefined
    )
      return null
    if (
      value.actualPages !== undefined &&
      !integer(value.actualPages, 1, Number.MAX_SAFE_INTEGER)
    )
      return null
    if (!Array.isArray(value.pages) || value.pages.length > MAX_PAGES)
      return null
    if (
      value.pages.length &&
      !integer(value.actualPages, value.pages.length, Number.MAX_SAFE_INTEGER)
    )
      return null
    let totalCharacters = 0
    let totalRows = 0
    for (const [index, page] of value.pages.entries()) {
      if (
        !record(page) ||
        !onlyKeys(page, [
          'page',
          'textRows',
          'textChars',
          'textBandCoverage',
          'geometrySupported',
        ]) ||
        page.page !== index + 1 ||
        !integer(page.textRows, 0, 20_000) ||
        !integer(page.textChars, 0, 100_000) ||
        typeof page.textBandCoverage !== 'number' ||
        !Number.isFinite(page.textBandCoverage) ||
        page.textBandCoverage < 0 ||
        page.textBandCoverage > 1 ||
        typeof page.geometrySupported !== 'boolean' ||
        (!page.geometrySupported &&
          (page.textRows !== 0 || page.textBandCoverage !== 0))
      )
        return null
      totalCharacters += page.textChars as number
      totalRows += page.textRows as number
    }
    if (totalCharacters > 300_000 || totalRows > 60_000) return null
    if (
      !record(value.keys) ||
      !onlyKeys(value.keys, ['checked', 'total', 'missing', 'hits'])
    )
      return null
    const keys = value.keys
    if (
      keys.total !== expectedKeys.length ||
      !integer(keys.checked, 0, expectedKeys.length)
    )
      return null
    if (
      !Array.isArray(keys.missing) ||
      !Array.isArray(keys.hits) ||
      keys.missing.length + keys.hits.length !== keys.checked
    )
      return null
    const allowed = new Set(expectedKeys.map((key) => key.path))
    const seen = new Set<string>()
    for (const missing of keys.missing) {
      if (
        typeof missing !== 'string' ||
        !allowed.has(missing) ||
        seen.has(missing)
      )
        return null
      seen.add(missing)
    }
    for (const hit of keys.hits) {
      if (
        !record(hit) ||
        !onlyKeys(hit, ['path', 'page']) ||
        typeof hit.path !== 'string' ||
        !allowed.has(hit.path) ||
        seen.has(hit.path) ||
        !integer(hit.page, 1, value.pages.length)
      )
        return null
      seen.add(hit.path)
    }
    if (
      value.coverage === 'complete' &&
      (value.actualPages !== value.pages.length || keys.checked !== keys.total)
    )
      return null
    if (value.coverage === 'partial' && keys.missing.length) return null
    if (
      value.coverage === 'not_checked' &&
      (value.pages.length || keys.checked)
    )
      return null
    return value as unknown as PdfInspectionMeasurement
  } catch {
    return null
  }
}

async function ensureTemporaryRoot(candidate: string): Promise<string> {
  if (!path.isAbsolute(candidate))
    throw new Error('Unavailable temporary directory')
  const absolute = path.resolve(candidate)
  const sourceDirectory = await realpath(process.cwd())
  let ancestor = absolute
  while (true) {
    try {
      const canonicalAncestor = await realpath(ancestor)
      if (ancestor === absolute && canonicalAncestor === sourceDirectory)
        throw new Error('Source directory is not a temporary root')
      break
    } catch (error) {
      if (
        record(error) &&
        error.code === 'ENOENT' &&
        path.dirname(ancestor) !== ancestor
      ) {
        ancestor = path.dirname(ancestor)
        continue
      }
      throw error
    }
  }
  await mkdir(absolute, { recursive: true, mode: 0o700 })
  const canonical = await realpath(absolute)
  if (canonical === sourceDirectory)
    throw new Error('Source directory is not a temporary root')
  return canonical
}

function childEnvironment(
  source: NodeJS.ProcessEnv,
  workdir: string
): NodeJS.ProcessEnv {
  const systemRoot = source.SYSTEMROOT ?? source.SystemRoot
  const windowsDirectory = source.WINDIR ?? source.windir
  return {
    ...(systemRoot ? { SYSTEMROOT: systemRoot } : {}),
    ...(windowsDirectory ? { WINDIR: windowsDirectory } : {}),
    HOME: workdir,
    USERPROFILE: workdir,
    APPDATA: workdir,
    LOCALAPPDATA: workdir,
    TEMP: workdir,
    TMP: workdir,
    TMPDIR: workdir,
    XDG_CACHE_HOME: workdir,
  }
}

class ExecutionFailure extends Error {
  constructor(readonly code: PdfInspectionFailureCode) {
    super('PDF inspection unavailable')
  }
}

function execute(
  worker: string,
  input: Buffer,
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--max-old-space-size=256', worker],
      {
        cwd,
        env,
        windowsHide: true,
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
      }
    )
    let failure: PdfInspectionFailureCode | undefined
    let outputBytes = 0
    let errorBytes = 0
    const chunks: Buffer[] = []
    const stop = (code: PdfInspectionFailureCode) => {
      if (failure) return
      failure = code
      child.kill('SIGKILL')
      child.stdin.destroy()
    }
    const cancel = () => stop('inspection_cancelled')
    const timer = setTimeout(() => stop('inspection_timeout'), timeoutMs)
    signal?.addEventListener('abort', cancel, { once: true })
    child.once('error', () => stop('inspection_unavailable'))
    child.stdin.once('error', () => stop('inspection_failed'))
    child.stdout.once('error', () => stop('inspection_failed'))
    child.stderr.once('error', () => stop('inspection_failed'))
    child.stdout.on('data', (chunk: Buffer) => {
      outputBytes += chunk.length
      if (outputBytes > PDF_INSPECTION_MAX_OUTPUT_BYTES) {
        stop('inspection_failed')
        return
      }
      if (!failure) chunks.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      errorBytes += chunk.length
      if (errorBytes > MAX_STDERR_BYTES) stop('inspection_failed')
    })
    child.once('close', (code, exitSignal) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      if (failure || code !== 0 || exitSignal)
        reject(new ExecutionFailure(failure ?? 'inspection_failed'))
      else resolve(Buffer.concat(chunks, outputBytes))
    })
    if (signal?.aborted) cancel()
    else child.stdin.end(input)
  })
}

export class PdfInspector {
  constructor(private readonly options: PdfInspectorOptions = {}) {}

  async inspect(
    pdf: Buffer,
    expectedKeys: PdfInspectionKey[],
    options: { signal?: AbortSignal } = {}
  ): Promise<PdfInspectionMeasurement> {
    const total = Array.isArray(expectedKeys)
      ? Math.min(expectedKeys.length, MAX_KEYS)
      : 0
    if (options.signal?.aborted)
      return notChecked('inspection_cancelled', total)
    if (
      !Buffer.isBuffer(pdf) ||
      pdf.length > PDF_INSPECTION_MAX_PDF_BYTES ||
      !expectedKeysAreValid(expectedKeys)
    )
      return notChecked('input_limit_exceeded', total)
    if (!pdf.subarray(0, 5).equals(Buffer.from('%PDF-')))
      return notChecked('pdf_invalid', total)
    let metadata: Buffer
    try {
      metadata = Buffer.from(
        JSON.stringify({ pdfByteLength: pdf.length, expectedKeys })
      )
    } catch {
      return notChecked('input_limit_exceeded', total)
    }
    if (metadata.length > PDF_INSPECTION_MAX_METADATA_BYTES)
      return notChecked('input_limit_exceeded', total)
    const timeoutMs = this.options.timeoutMs ?? MAX_INSPECTION_MS
    if (!integer(timeoutMs, 1, Number.MAX_SAFE_INTEGER))
      return notChecked('inspection_unavailable', total)
    let workdir: string | undefined
    let canonicalRoot: string | undefined
    try {
      const worker =
        this.options.workerPath ??
        require.resolve('@yamlresume/resume-agent/pdf-inspection-worker')
      if (!path.isAbsolute(worker))
        return notChecked('inspection_unavailable', total)
      await access(worker)
      const env = this.options.env ?? process.env
      canonicalRoot = await ensureTemporaryRoot(
        this.options.temporaryDirectory ?? env.TMPDIR ?? env.TEMP ?? tmpdir()
      )
      if (options.signal?.aborted)
        return notChecked('inspection_cancelled', total)
      workdir = await mkdtemp(
        path.join(canonicalRoot, 'yamlresume-pdf-inspection-')
      )
      const prefix = Buffer.alloc(4)
      prefix.writeUInt32BE(metadata.length)
      const input = Buffer.concat([prefix, metadata, pdf])
      // This limits V8 old-space, not total RSS/native/WASM memory. A fixed
      // process with a hard deadline is not an operating-system sandbox.
      const output = await execute(
        worker,
        input,
        workdir,
        childEnvironment(env, workdir),
        Math.min(timeoutMs, MAX_INSPECTION_MS),
        options.signal
      )
      return (
        measurementFromOutput(output, expectedKeys) ??
        notChecked('inspection_failed', total)
      )
    } catch (error) {
      return notChecked(
        error instanceof ExecutionFailure
          ? error.code
          : 'inspection_unavailable',
        total
      )
    } finally {
      // Only remove our immediate mkdtemp child after the process emitted
      // close. A replaced junction must not escape the canonical trusted root.
      if (workdir && canonicalRoot && path.dirname(workdir) === canonicalRoot) {
        try {
          const current = await realpath(workdir)
          if (current === workdir && path.dirname(current) === canonicalRoot)
            await rm(workdir, { recursive: true, force: true })
        } catch {
          /* Cleanup failures never expose a host path to the caller. */
        }
      }
    }
  }
}
