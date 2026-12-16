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
  ReactivePdfCompiler,
  type ReactivePdfExecutor,
} from './reactive-pdf-compiler'

const roots: string[] = []

async function fixture(body: string) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'reactive-pdf-test-'))
  roots.push(root)
  const workerPath = path.join(root, 'synthetic-worker.mjs')
  await writeFile(workerPath, body)
  return { root, workerPath }
}

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))
  )
})

describe('Reactive PDF execution policy', () => {
  it.each([
    ['disabled', 'pdf_disabled'],
    ['isolated', 'pdf_sandbox_unavailable'],
    ['unknown', 'pdf_sandbox_unavailable'],
  ])(
    'rejects %s before resolving a worker or creating work files',
    async (mode, code) => {
      const execute = vi.fn()
      const compiler = new ReactivePdfCompiler({
        mode,
        temporaryDirectory: path.join(
          os.tmpdir(),
          'nonexistent-parent-must-stay-absent'
        ),
        execute,
      })
      await expect(
        compiler.compile({ template: 'bronzor' })
      ).rejects.toMatchObject({ code })
      expect(execute).not.toHaveBeenCalled()
    }
  )

  it('uses the explicitly provided API environment when deciding whether PDF is disabled', async () => {
    const compiler = new ReactivePdfCompiler({
      env: { RESUME_AGENT_PDF_MODE: 'disabled' },
    })
    await expect(compiler.compile({})).rejects.toMatchObject({
      code: 'pdf_disabled',
    })
  })

  it('does not use native execution in public deployment even if mode was misconfigured', async () => {
    const execute = vi.fn()
    const compiler = new ReactivePdfCompiler({
      env: {
        RESUME_AGENT_DEPLOYMENT: 'public',
        RESUME_AGENT_PDF_MODE: 'native',
      },
      execute,
    })
    await expect(compiler.compile({})).rejects.toMatchObject({
      code: 'pdf_sandbox_unavailable',
    })
    expect(execute).not.toHaveBeenCalled()
  })
})

describe('Reactive PDF native process', () => {
  it('sends data through stdin, removes secrets and node overrides, and cleans the work directory', async () => {
    const { root, workerPath } = await fixture(`
      import { readFileSync } from 'node:fs';
      const input = JSON.parse(readFileSync(0, 'utf8'));
      process.stdout.write('%PDF-1.7\\n' + JSON.stringify({
        input, argv: process.argv, execArgv: process.execArgv,
        env: process.env, cwd: process.cwd(),
      }));
    `)
    const compiler = new ReactivePdfCompiler({
      workerPath,
      temporaryDirectory: root,
      env: {
        RESUME_AGENT_PDF_MODE: 'native',
        PATH: process.env.PATH,
        SYSTEMROOT: process.env.SYSTEMROOT,
        WINDIR: process.env.WINDIR,
        NODE_OPTIONS: '--inspect=0',
        NODE_PATH: 'SYNTHETIC_NODE_PATH',
        OPENAI_API_KEY: 'SYNTHETIC_API_SECRET',
        SMTP_PASSWORD: 'SYNTHETIC_SMTP_SECRET',
        AUTH_SECRET: 'SYNTHETIC_AUTH_SECRET',
      },
    })
    const input = { template: 'bronzor', data: { name: '合成材料_SENTINEL' } }
    const pdf = await compiler.compile(input)
    const receipt = JSON.parse(pdf.subarray('%PDF-1.7\n'.length).toString())
    expect(receipt.input).toEqual(input)
    expect(receipt.argv.join(' ')).not.toContain('合成材料_SENTINEL')
    expect(receipt.execArgv).toEqual(['--max-old-space-size=512'])
    expect(receipt.env.NODE_OPTIONS).toBeUndefined()
    expect(receipt.env.NODE_PATH).toBeUndefined()
    expect(receipt.env.OPENAI_API_KEY).toBeUndefined()
    expect(receipt.env.SMTP_PASSWORD).toBeUndefined()
    expect(receipt.env.AUTH_SECRET).toBeUndefined()
    for (const key of ['HOME', 'TEMP', 'TMP', 'TMPDIR', 'XDG_CACHE_HOME']) {
      expect(receipt.env[key]).toBe(receipt.cwd)
    }
    expect(path.dirname(receipt.cwd)).toBe(root)
    expect(await readdir(root)).toEqual(['synthetic-worker.mjs'])
    await expect(readFile(receipt.cwd)).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })

  it('caps a longer requested deadline at 60 seconds without putting data in argv', async () => {
    const { root, workerPath } = await fixture('')
    const execute = vi.fn<ReactivePdfExecutor>(async () => ({
      stdout: Buffer.from('%PDF-1.7'),
      code: 0,
      signal: null,
    }))
    const compiler = new ReactivePdfCompiler({
      mode: 'native',
      workerPath,
      temporaryDirectory: root,
      execute,
    })
    await compiler.compile(
      { template: 'leafish', data: 'UNTRUSTED_DATA' },
      120_000
    )
    expect(execute).toHaveBeenCalledWith(
      process.execPath,
      ['--max-old-space-size=512', workerPath],
      expect.objectContaining({ timeoutMs: 60_000 })
    )
    expect(execute.mock.calls[0]?.[1]).not.toContain('UNTRUSTED_DATA')
    expect(await readdir(root)).toEqual(['synthetic-worker.mjs'])
  })

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 2.5])(
    'rejects invalid timeout %s before starting a process',
    async (timeout) => {
      const execute = vi.fn()
      const compiler = new ReactivePdfCompiler({ mode: 'native', execute })
      await expect(compiler.compile({}, timeout)).rejects.toMatchObject({
        code: 'pdf_compile_failed',
      })
      expect(execute).not.toHaveBeenCalled()
    }
  )

  it('accepts exactly 1 MiB of serialized input and rejects one byte more', async () => {
    const { root, workerPath } = await fixture('')
    const execute = vi.fn<ReactivePdfExecutor>(async () => ({
      stdout: Buffer.from('%PDF-1.7'),
      code: 0,
      signal: null,
    }))
    const compiler = new ReactivePdfCompiler({
      mode: 'native',
      workerPath,
      temporaryDirectory: root,
      execute,
    })
    const limit = 1024 * 1024
    await compiler.compile('a'.repeat(limit - 2))
    expect(execute.mock.calls[0]?.[2]?.input.byteLength).toBe(limit)
    await expect(compiler.compile('a'.repeat(limit - 1))).rejects.toMatchObject(
      { code: 'pdf_compile_failed' }
    )
    expect(execute).toHaveBeenCalledOnce()
    expect(await readdir(root)).toEqual(['synthetic-worker.mjs'])
  })

  it('counts serialized UTF-8 bytes and rejects unserializable input before starting a process', async () => {
    const execute = vi.fn()
    const compiler = new ReactivePdfCompiler({ mode: 'native', execute })
    const cyclic: { self?: unknown } = {}
    cyclic.self = cyclic
    for (const input of [undefined, cyclic, BigInt(1), '中'.repeat(400_000)]) {
      await expect(compiler.compile(input)).rejects.toMatchObject({
        code: 'pdf_compile_failed',
        message: 'PDF compilation failed.',
      })
    }
    expect(execute).not.toHaveBeenCalled()
  })

  it.each([
    { name: 'not a PDF', output: 'not a PDF', exitCode: 0 },
    {
      name: 'partial valid output but nonzero exit',
      output: '%PDF-1.7',
      exitCode: 7,
    },
  ])('rejects $name and cleans up', async ({ output, exitCode }) => {
    const { root, workerPath } = await fixture(`
      import {readFileSync} from 'node:fs';readFileSync(0);
      process.stdout.write(${JSON.stringify(output)});process.exitCode=${exitCode};
    `)
    const compiler = new ReactivePdfCompiler({
      mode: 'native',
      workerPath,
      temporaryDirectory: root,
    })
    await expect(compiler.compile({})).rejects.toMatchObject({
      code: 'pdf_compile_failed',
      message: 'PDF compilation failed.',
    })
    expect(await readdir(root)).toEqual(['synthetic-worker.mjs'])
  })

  it('accepts exactly 12 MiB of PDF bytes', async () => {
    const { root, workerPath } = await fixture(`
      import {readFileSync} from 'node:fs';readFileSync(0);
      const output=Buffer.alloc(12*1024*1024);output.write('%PDF-1.7');
      process.stdout.write(output);
    `)
    const compiler = new ReactivePdfCompiler({
      mode: 'native',
      workerPath,
      temporaryDirectory: root,
    })
    expect((await compiler.compile({})).byteLength).toBe(12 * 1024 * 1024)
    expect(await readdir(root)).toEqual(['synthetic-worker.mjs'])
  })

  it('terminates a PDF stream one byte over 12 MiB before accepting it', async () => {
    const { root, workerPath } = await fixture(`
      import {readFileSync} from 'node:fs';readFileSync(0);
      const output=Buffer.alloc(12*1024*1024+1);output.write('%PDF-1.7');
      process.stdout.write(output);
    `)
    const compiler = new ReactivePdfCompiler({
      mode: 'native',
      workerPath,
      temporaryDirectory: root,
    })
    await expect(compiler.compile({})).rejects.toMatchObject({
      code: 'pdf_compile_failed',
    })
    expect(await readdir(root)).toEqual(['synthetic-worker.mjs'])
  })

  it('terminates excessive stderr and never exposes its secret or host details', async () => {
    const { root, workerPath } = await fixture(`
      import {readFileSync} from 'node:fs';readFileSync(0);
      process.stderr.write('SYNTHETIC_PRIVATE_SECRET /private/host/path'+'x'.repeat(1024*1024));
      process.stdout.write('%PDF-1.7');
    `)
    const compiler = new ReactivePdfCompiler({
      mode: 'native',
      workerPath,
      temporaryDirectory: root,
    })
    await expect(compiler.compile({})).rejects.toMatchObject({
      code: 'pdf_compile_failed',
      message: 'PDF compilation failed.',
    })
    expect(await readdir(root)).toEqual(['synthetic-worker.mjs'])
  })

  it('accepts exactly 1 MiB of ignored diagnostic bytes', async () => {
    const { root, workerPath } = await fixture(`
      import {readFileSync} from 'node:fs';readFileSync(0);
      process.stderr.write(Buffer.alloc(1024*1024));process.stdout.write('%PDF-1.7');
    `)
    const compiler = new ReactivePdfCompiler({
      mode: 'native',
      workerPath,
      temporaryDirectory: root,
    })
    expect(await compiler.compile({})).toEqual(Buffer.from('%PDF-1.7'))
    expect(await readdir(root)).toEqual(['synthetic-worker.mjs'])
  })

  it('terminates an unresponsive worker, waits for it to close, and only then removes cwd', async () => {
    const { root, workerPath } = await fixture('')
    const pidFile = path.join(root, 'pid.txt')
    await writeFile(
      workerPath,
      `
      import {readFileSync,writeFileSync} from 'node:fs';readFileSync(0);
      writeFileSync(${JSON.stringify(pidFile)},String(process.pid));
      process.stdout.write('%PDF-1.7');setInterval(()=>{},1000);
    `
    )
    const compiler = new ReactivePdfCompiler({
      mode: 'native',
      workerPath,
      temporaryDirectory: root,
    })
    await expect(compiler.compile({}, 800)).rejects.toMatchObject({
      code: 'pdf_compile_failed',
    })
    const pid = Number(await readFile(pidFile, 'utf8'))
    expect(() => process.kill(pid, 0)).toThrow()
    expect((await readdir(root)).sort()).toEqual([
      'pid.txt',
      'synthetic-worker.mjs',
    ])
  })

  it('handles a worker that exits before reading its input without an unhandled EPIPE', async () => {
    const { root, workerPath } = await fixture(`
      process.stdin.destroy();process.stdout.write('%PDF-1.7');process.exit(0);
    `)
    const compiler = new ReactivePdfCompiler({
      mode: 'native',
      workerPath,
      temporaryDirectory: root,
    })
    await expect(
      compiler.compile('x'.repeat(1024 * 1024 - 2))
    ).rejects.toMatchObject({ code: 'pdf_compile_failed' })
    expect(await readdir(root)).toEqual(['synthetic-worker.mjs'])
  })

  it('rejects a missing worker without exposing the configured host path', async () => {
    const execute = vi.fn()
    const compiler = new ReactivePdfCompiler({
      mode: 'native',
      workerPath: path.join(
        os.tmpdir(),
        'SYNTHETIC_PRIVATE_MISSING_WORKER.mjs'
      ),
      execute,
    })
    await expect(compiler.compile({})).rejects.toMatchObject({
      code: 'pdf_sandbox_unavailable',
      message: 'Reactive PDF runtime is unavailable.',
    })
    expect(execute).not.toHaveBeenCalled()
  })

  it('redacts execution failures and still removes the temporary work directory', async () => {
    const { root, workerPath } = await fixture('')
    const compiler = new ReactivePdfCompiler({
      mode: 'native',
      workerPath,
      temporaryDirectory: root,
      execute: async () => {
        throw new Error('SYNTHETIC_PRIVATE_SECRET /private/host/path')
      },
    })
    await expect(compiler.compile({})).rejects.toMatchObject({
      code: 'pdf_compile_failed',
      message: 'PDF compilation failed.',
    })
    expect(await readdir(root)).toEqual(['synthetic-worker.mjs'])
  })
})
