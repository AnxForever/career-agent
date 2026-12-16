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

import { spawn } from 'node:child_process'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  getPdfCompilerMode,
  PdfCompilerError,
  type PdfCompilerMode,
} from './pdf-compiler'

const MAX_COMPILE_MS = 60_000
const MAX_INPUT_BYTES = 1024 * 1024
const MAX_PDF_BYTES = 12 * 1024 * 1024
const MAX_STDERR_BYTES = 1024 * 1024
const require = createRequire(import.meta.url)

export interface ReactivePdfExecutionOptions {
  cwd: string
  env: NodeJS.ProcessEnv
  input: Buffer
  timeoutMs: number
}

export interface ReactivePdfExecutionResult {
  stdout: Buffer
  code: number | null
  signal: NodeJS.Signals | null
}

export type ReactivePdfExecutor = (
  command: string,
  args: string[],
  options: ReactivePdfExecutionOptions
) => Promise<ReactivePdfExecutionResult>

export interface ReactivePdfCompilerOptions {
  mode?: PdfCompilerMode | string
  env?: NodeJS.ProcessEnv
  temporaryDirectory?: string
  /** Trusted operator injection only; never populate from request content. */
  workerPath?: string
  execute?: ReactivePdfExecutor
}

function compilationFailure(): PdfCompilerError {
  // Neither raw child errors nor stderr are safe public diagnostics: they can
  // contain a host path, untrusted input or an operator's secret.
  return new PdfCompilerError('pdf_compile_failed', 'PDF compilation failed.')
}

function serializeInput(input: unknown): Buffer {
  try {
    const json = JSON.stringify(input)
    if (json === undefined || Buffer.byteLength(json) > MAX_INPUT_BYTES) {
      throw compilationFailure()
    }
    return Buffer.from(json)
  } catch {
    throw compilationFailure()
  }
}

function cleanEnvironment(
  source: NodeJS.ProcessEnv,
  workdir: string
): NodeJS.ProcessEnv {
  // A plain API env object may preserve Windows' original Path/SystemRoot
  // spelling rather than process.env's case-insensitive property behaviour.
  const executablePath = source.PATH ?? source.Path
  const systemRoot = source.SYSTEMROOT ?? source.SystemRoot
  const windowsDirectory = source.WINDIR ?? source.windir
  return {
    ...(executablePath ? { PATH: executablePath } : {}),
    ...(systemRoot ? { SYSTEMROOT: systemRoot } : {}),
    ...(windowsDirectory ? { WINDIR: windowsDirectory } : {}),
    HOME: workdir,
    TEMP: workdir,
    TMP: workdir,
    TMPDIR: workdir,
    XDG_CACHE_HOME: workdir,
  }
}

const executeProcess: ReactivePdfExecutor = (command, args, options) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let failed = false
    let outputBytes = 0
    let errorBytes = 0
    const chunks: Buffer[] = []
    const abort = () => {
      if (failed) return
      failed = true
      // Wait for close below. kill() alone does not mean the process or its
      // stdio has closed, so the outer finally must not remove cwd yet.
      child.kill('SIGKILL')
      child.stdin.destroy()
    }
    const timer = setTimeout(abort, options.timeoutMs)
    child.once('error', abort)
    child.stdin.once('error', abort)
    child.stdout.once('error', abort)
    child.stderr.once('error', abort)
    child.stdout.on('data', (chunk: Buffer) => {
      outputBytes += chunk.byteLength
      if (outputBytes > MAX_PDF_BYTES) {
        abort()
        return
      }
      if (!failed) chunks.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      // Count only. Do not retain or expose untrusted diagnostics.
      errorBytes += chunk.byteLength
      if (errorBytes > MAX_STDERR_BYTES) abort()
    })
    child.once('close', (code, signal) => {
      clearTimeout(timer)
      if (failed || code !== 0 || signal) {
        reject(compilationFailure())
        return
      }
      resolve({ stdout: Buffer.concat(chunks, outputBytes), code, signal })
    })
    child.stdin.end(options.input)
  })

export class ReactivePdfCompiler {
  private readonly options: ReactivePdfCompilerOptions

  constructor(options: ReactivePdfCompilerOptions = {}) {
    this.options = options
  }

  /** Policy guard also used before preparing data for an injected compiler. */
  assertExecutionAllowed(): void {
    const env = this.options.env ?? process.env
    const mode = getPdfCompilerMode({
      RESUME_AGENT_PDF_MODE: this.options.mode ?? env.RESUME_AGENT_PDF_MODE,
    })
    if (mode === 'disabled') {
      throw new PdfCompilerError('pdf_disabled', 'PDF export is disabled.')
    }
    if (
      mode === 'isolated' ||
      env.RESUME_AGENT_DEPLOYMENT?.trim() === 'public'
    ) {
      // A bounded native child is not an OS sandbox. Until the worker's code,
      // WASM and fonts form a closed minimal mount, do not fall back to native
      // from public/isolated configuration or mount the entire repository.
      throw new PdfCompilerError(
        'pdf_sandbox_unavailable',
        'Reactive PDF isolation is unavailable.'
      )
    }
  }

  async compile(
    input: unknown,
    requestedTimeoutMs = MAX_COMPILE_MS
  ): Promise<Buffer> {
    this.assertExecutionAllowed()
    const env = this.options.env ?? process.env
    if (!Number.isSafeInteger(requestedTimeoutMs) || requestedTimeoutMs < 1) {
      throw compilationFailure()
    }
    const timeoutMs = Math.min(requestedTimeoutMs, MAX_COMPILE_MS)
    const serialized = serializeInput(input)
    let workerPath: string
    try {
      workerPath =
        this.options.workerPath ??
        require.resolve('@yamlresume/reactive-resume-renderer/worker')
      if (!path.isAbsolute(workerPath))
        throw new Error('Worker path must be absolute')
      await access(workerPath)
    } catch {
      throw new PdfCompilerError(
        'pdf_sandbox_unavailable',
        'Reactive PDF runtime is unavailable.'
      )
    }
    const temporaryDirectory = path.resolve(
      this.options.temporaryDirectory ?? env.TMPDIR ?? env.TEMP ?? tmpdir()
    )
    const workdir = await mkdtemp(
      path.join(temporaryDirectory, 'yamlresume-reactive-pdf-')
    ).catch(() => {
      throw compilationFailure()
    })
    try {
      const result = await (this.options.execute ?? executeProcess)(
        process.execPath,
        // This bounds V8 old-space only, not native/WASM memory or total RSS.
        // Native execution stays a trusted-development mode, not isolation.
        ['--max-old-space-size=512', workerPath],
        {
          cwd: workdir,
          env: cleanEnvironment(env, workdir),
          input: serialized,
          timeoutMs,
        }
      )
      if (
        result.code !== 0 ||
        result.signal ||
        !Buffer.isBuffer(result.stdout) ||
        result.stdout.byteLength > MAX_PDF_BYTES ||
        !result.stdout.subarray(0, 5).equals(Buffer.from('%PDF-'))
      )
        throw compilationFailure()
      return result.stdout
    } catch {
      throw compilationFailure()
    } finally {
      // mkdtemp created this immediate child of the trusted temp directory;
      // never derive a recursive cleanup target from input or worker output.
      if (path.dirname(workdir) === temporaryDirectory) {
        await rm(workdir, { recursive: true, force: true }).catch(
          () => undefined
        )
      }
    }
  }
}
