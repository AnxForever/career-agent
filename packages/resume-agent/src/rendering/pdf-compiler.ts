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

import { execFile } from 'node:child_process'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const MAX_COMPILE_MS = 60_000
const OUTER_GRACE_MS = 2_000
const MAX_PDF_BYTES = 12 * 1024 * 1024
const MAX_COMPILER_OUTPUT_BYTES = 1024 * 1024
const LINUX_BWRAP = '/usr/bin/bwrap'
const LINUX_XELATEX = '/usr/bin/xelatex'

export type PdfCompilerMode = 'native' | 'isolated' | 'disabled'
export type NativePdfCompiler = 'auto' | 'tectonic' | 'xelatex'

export class PdfCompilerError extends Error {
  readonly code:
    | 'pdf_disabled'
    | 'pdf_sandbox_unavailable'
    | 'pdf_compile_failed'

  constructor(code: PdfCompilerError['code'], message: string) {
    super(message)
    this.name = 'PdfCompilerError'
    this.code = code
  }
}

export interface PdfCompilerOptions {
  mode?: PdfCompilerMode | string
  nativeCompiler?: NativePdfCompiler
  platform?: NodeJS.Platform
  temporaryDirectory?: string
  execute?: typeof execFileAsync
  canAccess?: (filePath: string) => Promise<void>
}

function isMissingExecutable(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as NodeJS.ErrnoException).code === 'ENOENT'
  )
}

function isPdfCompilerError(error: unknown): error is PdfCompilerError {
  return error instanceof PdfCompilerError
}

async function assertReadable(filePath: string): Promise<void> {
  try {
    await access(filePath)
  } catch {
    throw new PdfCompilerError(
      'pdf_sandbox_unavailable',
      'PDF isolation requirements are unavailable.'
    )
  }
}

function boundedTimeout(timeoutMs: number): number {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
    throw new PdfCompilerError('pdf_compile_failed', 'PDF compilation failed.')
  }
  return Math.min(timeoutMs, MAX_COMPILE_MS)
}

function isolatedArguments(
  executablePath: string,
  texPath: string,
  timeoutMs: number
): string[] {
  const worker = [
    "const {spawnSync}=require('node:child_process');",
    "const {readFileSync}=require('node:fs');",
    `const timeout=${timeoutMs};`,
    'const result=spawnSync("/usr/bin/xelatex",["-halt-on-error","-interaction=batchmode","-no-shell-escape","-output-directory","/work","/input/resume.tex"],{timeout,maxBuffer:1048576,windowsHide:true});',
    'if(result.error||result.status!==0)process.exit(1);',
    `const pdf=readFileSync(${JSON.stringify('/work/resume.pdf')});`,
    `if(pdf.length>${MAX_PDF_BYTES})process.exit(2);`,
    'process.stdout.write(pdf);',
  ].join('')

  return [
    '--unshare-all',
    '--cap-drop',
    'ALL',
    '--die-with-parent',
    '--new-session',
    '--clearenv',
    '--setenv',
    'PATH',
    '/usr/bin:/bin',
    '--setenv',
    'HOME',
    '/tmp',
    '--setenv',
    'LANG',
    'C.UTF-8',
    '--setenv',
    'LC_ALL',
    'C.UTF-8',
    '--setenv',
    'TEXMFHOME',
    '/tmp/texmfhome',
    '--setenv',
    'TEXMFCONFIG',
    '/tmp/texmf-config',
    '--setenv',
    'TEXMFVAR',
    '/tmp/texmf-var',
    '--setenv',
    'TEXMFCACHE',
    '/tmp/texmf-cache',
    '--ro-bind',
    '/usr',
    '/usr',
    '--symlink',
    '/usr/bin',
    '/bin',
    '--symlink',
    '/usr/lib',
    '/lib',
    '--symlink',
    '/usr/lib64',
    '/lib64',
    '--ro-bind-try',
    '/etc/fonts',
    '/etc/fonts',
    '--ro-bind-try',
    '/etc/texmf',
    '/etc/texmf',
    '--ro-bind-try',
    '/var/lib/texmf',
    '/var/lib/texmf',
    '--dir',
    '/runtime',
    '--ro-bind',
    executablePath,
    '/runtime/node',
    '--dir',
    '/input',
    '--ro-bind',
    texPath,
    '/input/resume.tex',
    '--dir',
    '/work',
    '--size',
    String(MAX_PDF_BYTES * 2),
    '--tmpfs',
    '/work',
    '--dir',
    '/tmp',
    '--size',
    String(MAX_PDF_BYTES),
    '--tmpfs',
    '/tmp',
    '--proc',
    '/proc',
    '--dev',
    '/dev',
    '--chdir',
    '/work',
    '--',
    '/runtime/node',
    '-e',
    worker,
  ]
}

async function compileNative(
  texPath: string,
  pdfPath: string,
  workdir: string,
  timeoutMs: number,
  execute: typeof execFileAsync,
  selectedCompiler: NativePdfCompiler
): Promise<Buffer> {
  const nativeEnvironment: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? '',
    ...(process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}),
    ...(process.env.WINDIR ? { WINDIR: process.env.WINDIR } : {}),
    HOME: workdir,
    TMPDIR: workdir,
    TEMP: workdir,
    TMP: workdir,
  }
  // Local native Tectonic and TeX installations use these explicit caches.
  // Preserve them for development while continuing to omit provider, SMTP,
  // auth, and general application environment variables.
  for (const key of [
    'TECTONIC_CACHE_DIR',
    'TEXMFHOME',
    'TEXMFCONFIG',
    'TEXMFVAR',
    'TEXMFCACHE',
    'MIKTEX_USERCONFIG',
    'MIKTEX_USERDATA',
    'MIKTEX_USERINSTALL',
  ]) {
    const value = process.env[key]
    if (value) nativeEnvironment[key] = value
  }

  let sawExecutable = false
  const compilers =
    selectedCompiler === 'auto' ? ['xelatex', 'tectonic'] : [selectedCompiler]
  for (const compiler of compilers) {
    const args =
      compiler === 'xelatex'
        ? [
            '-halt-on-error',
            '-interaction=nonstopmode',
            '-no-shell-escape',
            '-output-directory',
            workdir,
            texPath,
          ]
        : ['--outdir', workdir, texPath]
    try {
      await execute(compiler, args, {
        cwd: workdir,
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: MAX_COMPILER_OUTPUT_BYTES,
        env: nativeEnvironment,
      })
      sawExecutable = true
      const pdf = await readFile(pdfPath)
      if (pdf.byteLength > MAX_PDF_BYTES) {
        throw new PdfCompilerError(
          'pdf_compile_failed',
          'PDF compilation failed.'
        )
      }
      return pdf
    } catch (error) {
      if (!sawExecutable && isMissingExecutable(error)) continue
      throw new PdfCompilerError(
        'pdf_compile_failed',
        'PDF compilation failed.'
      )
    }
  }
  throw new PdfCompilerError(
    'pdf_sandbox_unavailable',
    'No native PDF compiler is available.'
  )
}

async function compileIsolated(
  texPath: string,
  temporaryDirectory: string,
  timeoutMs: number,
  execute: typeof execFileAsync,
  platform: NodeJS.Platform,
  canAccess: (filePath: string) => Promise<void>
): Promise<Buffer> {
  if (platform !== 'linux') {
    throw new PdfCompilerError(
      'pdf_sandbox_unavailable',
      'PDF isolation is supported only on Linux.'
    )
  }
  await canAccess(LINUX_BWRAP)
  await canAccess(LINUX_XELATEX)
  await canAccess(process.execPath)

  const args = isolatedArguments(process.execPath, texPath, timeoutMs)
  try {
    const result = await execute(LINUX_BWRAP, args, {
      cwd: temporaryDirectory,
      windowsHide: true,
      timeout: timeoutMs + OUTER_GRACE_MS,
      maxBuffer: MAX_PDF_BYTES,
      encoding: 'buffer',
      env: { PATH: '/usr/bin:/bin' },
    })
    const pdf = Buffer.isBuffer(result.stdout)
      ? result.stdout
      : Buffer.from(result.stdout)
    if (
      pdf.byteLength > MAX_PDF_BYTES ||
      !pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))
    ) {
      throw new Error('invalid PDF output')
    }
    return pdf
  } catch {
    throw new PdfCompilerError('pdf_compile_failed', 'PDF compilation failed.')
  }
}

export class DefaultPdfCompiler {
  private readonly mode: PdfCompilerMode
  private readonly platform: NodeJS.Platform
  private readonly temporaryDirectory: string
  private readonly execute: typeof execFileAsync
  private readonly canAccess: (filePath: string) => Promise<void>
  private readonly nativeCompiler: NativePdfCompiler

  constructor(options: PdfCompilerOptions = {}) {
    const configuredMode = (options.mode ?? getPdfCompilerMode()).trim()
    if (
      configuredMode !== 'native' &&
      configuredMode !== 'isolated' &&
      configuredMode !== 'disabled'
    ) {
      throw new PdfCompilerError(
        'pdf_sandbox_unavailable',
        'Invalid PDF compiler mode.'
      )
    }
    this.mode = configuredMode
    this.platform = options.platform ?? process.platform
    this.temporaryDirectory = options.temporaryDirectory ?? tmpdir()
    this.execute = options.execute ?? execFileAsync
    this.canAccess = options.canAccess ?? assertReadable
    this.nativeCompiler = options.nativeCompiler ?? getNativePdfCompiler()
  }

  async compile(latex: string, requestedTimeoutMs: number): Promise<Buffer> {
    if (this.mode === 'disabled') {
      throw new PdfCompilerError('pdf_disabled', 'PDF export is disabled.')
    }
    const timeoutMs = boundedTimeout(requestedTimeoutMs)
    const workdir = await mkdtemp(
      path.join(this.temporaryDirectory, 'yamlresume-agent-pdf-')
    ).catch(() => {
      throw new PdfCompilerError(
        this.mode === 'isolated'
          ? 'pdf_sandbox_unavailable'
          : 'pdf_compile_failed',
        'PDF compiler workspace is unavailable.'
      )
    })
    try {
      const texPath = path.join(workdir, 'resume.tex')
      await writeFile(texPath, latex, { encoding: 'utf8', mode: 0o600 })
      if (this.mode === 'isolated') {
        return await compileIsolated(
          texPath,
          workdir,
          timeoutMs,
          this.execute,
          this.platform,
          this.canAccess
        )
      }
      return await compileNative(
        texPath,
        path.join(workdir, 'resume.pdf'),
        workdir,
        timeoutMs,
        this.execute,
        this.nativeCompiler
      )
    } catch (error) {
      if (isPdfCompilerError(error)) throw error
      throw new PdfCompilerError(
        'pdf_compile_failed',
        'PDF compilation failed.'
      )
    } finally {
      await rm(workdir, { force: true, recursive: true }).catch(() => undefined)
    }
  }
}

export function getPdfCompilerMode(
  env: NodeJS.ProcessEnv = process.env
): PdfCompilerMode {
  const mode = env.RESUME_AGENT_PDF_MODE?.trim() || 'native'
  if (mode !== 'native' && mode !== 'isolated' && mode !== 'disabled') {
    throw new PdfCompilerError(
      'pdf_sandbox_unavailable',
      'Invalid PDF compiler mode.'
    )
  }
  return mode
}

/** Selects a trusted native compiler without executing arbitrary configuration. */
export function getNativePdfCompiler(
  env: NodeJS.ProcessEnv = process.env
): NativePdfCompiler {
  const compiler = env.RESUME_AGENT_PDF_NATIVE_COMPILER?.trim() || 'auto'
  if (
    compiler !== 'auto' &&
    compiler !== 'tectonic' &&
    compiler !== 'xelatex'
  ) {
    throw new PdfCompilerError(
      'pdf_sandbox_unavailable',
      'Invalid native PDF compiler configuration.'
    )
  }
  return compiler
}
