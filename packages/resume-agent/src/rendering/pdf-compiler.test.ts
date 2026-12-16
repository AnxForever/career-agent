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

import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  DefaultPdfCompiler,
  getNativePdfCompiler,
  getPdfCompilerMode,
  PdfCompilerError,
} from './pdf-compiler'

const temporaryDirectories: string[] = []

async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'pdf-compiler-test-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { force: true, recursive: true }))
  )
})

describe('PDF compiler mode', () => {
  it('defaults to native development and accepts isolated and disabled modes', () => {
    expect(getPdfCompilerMode({})).toBe('native')
    expect(getPdfCompilerMode({ RESUME_AGENT_PDF_MODE: 'isolated' })).toBe(
      'isolated'
    )
    expect(getPdfCompilerMode({ RESUME_AGENT_PDF_MODE: 'disabled' })).toBe(
      'disabled'
    )
  })

  it('rejects unknown modes instead of falling back to the host compiler', () => {
    expect(() =>
      getPdfCompilerMode({ RESUME_AGENT_PDF_MODE: 'automatic' })
    ).toThrowError(PdfCompilerError)
  })

  it('keeps disabled PDF export from starting a compiler', async () => {
    const execute = vi.fn()
    const compiler = new DefaultPdfCompiler({
      mode: 'disabled',
      execute: execute as never,
    })

    await expect(compiler.compile('synthetic', 1_000)).rejects.toMatchObject({
      code: 'pdf_disabled',
    })
    expect(execute).not.toHaveBeenCalled()
  })
})

describe('isolated PDF compiler', () => {
  it('uses a bounded clean sandbox and never places request content in argv or env', async () => {
    const directory = await createTemporaryDirectory()
    const pdf = Buffer.from('%PDF-1.7\nisolated')
    let command = ''
    let args: string[] = []
    let env: Record<string, string> | undefined
    let timeout = 0
    let texPath = ''
    const compiler = new DefaultPdfCompiler({
      mode: 'isolated',
      platform: 'linux',
      temporaryDirectory: directory,
      canAccess: async () => undefined,
      execute: (async (file, passedArgs, options) => {
        command = String(file)
        args = passedArgs.map(String)
        env = options.env as Record<string, string>
        timeout = Number(options.timeout)
        const inputIndex = args.indexOf('/input/resume.tex')
        texPath = args[inputIndex - 1] ?? ''
        return { stdout: pdf, stderr: Buffer.alloc(0) } as never
      }) as never,
    })

    await expect(
      compiler.compile('SYNTHETIC_LATEX_SENTINEL', 90_000)
    ).resolves.toEqual(pdf)

    expect(command).toBe('/usr/bin/bwrap')
    expect(args).toContain('--unshare-all')
    expect(args).toContain('--clearenv')
    expect(args.join('\n')).toContain('-no-shell-escape')
    expect(args).toContain('/work')
    expect(args.join('\n')).not.toContain('SYNTHETIC_LATEX_SENTINEL')
    expect(args).not.toContain('--share-net')
    expect(env).toEqual({ PATH: '/usr/bin:/bin' })
    expect(timeout).toBe(62_000)
    await expect(readFile(texPath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('fails closed on non-Linux platforms and never falls back to native', async () => {
    const execute = vi.fn()
    const compiler = new DefaultPdfCompiler({
      mode: 'isolated',
      platform: 'win32',
      temporaryDirectory: await createTemporaryDirectory(),
      execute: execute as never,
    })

    await expect(compiler.compile('synthetic', 1_000)).rejects.toMatchObject({
      code: 'pdf_sandbox_unavailable',
      message: 'PDF isolation is supported only on Linux.',
    })
    expect(execute).not.toHaveBeenCalled()
  })

  it('maps sandbox failures to a stable error without exposing host details', async () => {
    const compiler = new DefaultPdfCompiler({
      mode: 'isolated',
      platform: 'linux',
      temporaryDirectory: await createTemporaryDirectory(),
      canAccess: async () => undefined,
      execute: (async () => {
        throw new Error('SECRET_FROM_HOST /var/lib/private')
      }) as never,
    })

    await expect(compiler.compile('synthetic', 1_000)).rejects.toMatchObject({
      code: 'pdf_compile_failed',
      message: 'PDF compilation failed.',
    })
  })

  it('rejects non-PDF output and tears down its temporary source', async () => {
    const directory = await createTemporaryDirectory()
    let texPath = ''
    const compiler = new DefaultPdfCompiler({
      mode: 'isolated',
      platform: 'linux',
      temporaryDirectory: directory,
      canAccess: async () => undefined,
      execute: (async (_file, args) => {
        const inputIndex = args.indexOf('/input/resume.tex')
        texPath = String(args[inputIndex - 1])
        return {
          stdout: Buffer.from('not a pdf'),
          stderr: Buffer.alloc(0),
        } as never
      }) as never,
    })

    await expect(compiler.compile('synthetic', 1_000)).rejects.toMatchObject({
      code: 'pdf_compile_failed',
    })
    await expect(readFile(texPath)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readdir(directory)).toEqual([])
  })
})

describe('native development compiler', () => {
  it('uses explicitly selected Tectonic without invoking an installed global XeLaTeX', async () => {
    const directory = await createTemporaryDirectory()
    const calls: string[] = []
    const expected = Buffer.from('%PDF-1.7\nexplicit-tectonic')
    const compiler = new DefaultPdfCompiler({
      mode: 'native',
      nativeCompiler: 'tectonic',
      temporaryDirectory: directory,
      execute: (async (file, args) => {
        calls.push(String(file))
        if (file !== 'tectonic') throw new Error('Global compiler must not run')
        await writeFile(path.join(String(args[1]), 'resume.pdf'), expected)
        return { stdout: '', stderr: '' } as never
      }) as never,
    })
    await expect(compiler.compile('synthetic', 4_000)).resolves.toEqual(
      expected
    )
    expect(calls).toEqual(['tectonic'])
  })

  it('does not fall back to a different compiler when the explicitly selected one is missing', async () => {
    const execute = vi.fn(async () => {
      throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    })
    const compiler = new DefaultPdfCompiler({
      mode: 'native',
      nativeCompiler: 'tectonic',
      temporaryDirectory: await createTemporaryDirectory(),
      execute: execute as never,
    })
    await expect(compiler.compile('synthetic', 1_000)).rejects.toMatchObject({
      code: 'pdf_sandbox_unavailable',
    })
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute).toHaveBeenCalledWith(
      'tectonic',
      expect.any(Array),
      expect.any(Object)
    )
  })

  it('accepts only trusted compiler names from configuration', () => {
    expect(getNativePdfCompiler({})).toBe('auto')
    expect(
      getNativePdfCompiler({ RESUME_AGENT_PDF_NATIVE_COMPILER: 'tectonic' })
    ).toBe('tectonic')
    expect(() =>
      getNativePdfCompiler({
        RESUME_AGENT_PDF_NATIVE_COMPILER: 'private-command',
      })
    ).toThrowError(PdfCompilerError)
  })

  it('falls back from a missing XeLaTeX binary to Tectonic', async () => {
    const directory = await createTemporaryDirectory()
    const expectedPdf = Buffer.from('%PDF-1.7\nnative')
    const calls: string[] = []
    const compiler = new DefaultPdfCompiler({
      mode: 'native',
      temporaryDirectory: directory,
      execute: (async (file, args) => {
        calls.push(String(file))
        if (file === 'xelatex') {
          throw Object.assign(new Error(), { code: 'ENOENT' })
        }
        const workdir = String(args[1])
        await writeFile(path.join(workdir, 'resume.pdf'), expectedPdf)
        return { stdout: '', stderr: '' } as never
      }) as never,
    })

    await expect(compiler.compile('synthetic', 4_000)).resolves.toEqual(
      expectedPdf
    )
    expect(calls).toEqual(['xelatex', 'tectonic'])
  })

  it('caps compile time and sanitizes native compiler errors', async () => {
    const directory = await createTemporaryDirectory()
    const receivedOptions: Array<Record<string, unknown>> = []
    const compiler = new DefaultPdfCompiler({
      mode: 'native',
      temporaryDirectory: directory,
      execute: (async (_file, _args, options) => {
        receivedOptions.push(options as Record<string, unknown>)
        throw new Error('private compiler output /var/private')
      }) as never,
    })

    await expect(compiler.compile('synthetic', 90_000)).rejects.toMatchObject({
      code: 'pdf_compile_failed',
      message: 'PDF compilation failed.',
    })
    expect(receivedOptions[0]?.timeout).toBe(60_000)
    expect(JSON.stringify(receivedOptions[0]?.env)).not.toContain(
      'OPENAI_API_KEY'
    )
  })

  it('preserves explicit local TeX caches without inheriting service secrets', async () => {
    const directory = await createTemporaryDirectory()
    const received: Array<Record<string, string | undefined>> = []
    const names = [
      'TECTONIC_CACHE_DIR',
      'TEXMFVAR',
      'OPENAI_API_KEY',
      'RESUME_AGENT_SMTP_PASS',
    ]
    const before = Object.fromEntries(
      names.map((name) => [name, process.env[name]])
    )
    process.env.TECTONIC_CACHE_DIR = 'D:\\private\\tectonic-cache'
    process.env.TEXMFVAR = 'D:\\private\\texmf-cache'
    process.env.OPENAI_API_KEY = 'local-synthetic-secret'
    process.env.RESUME_AGENT_SMTP_PASS = 'local-synthetic-mail-secret'

    try {
      const compiler = new DefaultPdfCompiler({
        mode: 'native',
        temporaryDirectory: directory,
        execute: (async (_file, _args, options) => {
          received.push(options.env as Record<string, string | undefined>)
          throw new Error('synthetic compiler failure')
        }) as never,
      })
      await expect(compiler.compile('synthetic', 1_000)).rejects.toMatchObject({
        code: 'pdf_compile_failed',
      })
    } finally {
      for (const name of names) {
        const previous = before[name]
        if (previous === undefined) delete process.env[name]
        else process.env[name] = previous
      }
    }

    expect(received[0]?.TECTONIC_CACHE_DIR).toBe('D:\\private\\tectonic-cache')
    expect(received[0]?.TEXMFVAR).toBe('D:\\private\\texmf-cache')
    expect(received[0]?.OPENAI_API_KEY).toBeUndefined()
    expect(received[0]?.RESUME_AGENT_SMTP_PASS).toBeUndefined()
  })
})
