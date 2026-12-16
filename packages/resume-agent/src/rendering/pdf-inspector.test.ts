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

import { existsSync } from 'node:fs'
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PdfInspector as ProcessPdfInspector,
  parsePdfInspectionFrame,
} from './pdf-inspector'

const PDF = Buffer.from('%PDF-1.7\nSYNTHETIC_FILE')
const keys = [
  {
    path: 'basics.name',
    value: 'SYNTHETIC_PRIVATE_VALUE',
    kind: 'text' as const,
  },
]
const measurement = {
  coverage: 'complete',
  actualPages: 1,
  pages: [
    {
      page: 1,
      textRows: 3,
      textChars: 48,
      textBandCoverage: 0.1,
      geometrySupported: true,
    },
  ],
  keys: {
    checked: 1,
    total: 1,
    missing: [],
    hits: [{ path: 'basics.name', page: 1 }],
  },
}
const roots: string[] = []
const controllers = new Set<AbortController>()
const pendingWork = new Set<Promise<unknown>>()
const require = createRequire(import.meta.url)

function ownController() {
  const controller = new AbortController()
  controllers.add(controller)
  return controller
}

function track<T>(pending: Promise<T>): Promise<T> {
  pendingWork.add(pending)
  // Observe settlement without creating an unconsumed rejecting finally
  // promise. Assertions still await the original, unmodified promise.
  const settled = () => pendingWork.delete(pending)
  void pending.then(settled, settled)
  return pending
}

/** Test ownership only: the real process implementation remains unchanged. */
class PdfInspector extends ProcessPdfInspector {
  override inspect(
    ...[pdf, expectedKeys, options = {}]: Parameters<
      ProcessPdfInspector['inspect']
    >
  ) {
    const controller = ownController()
    const abort = () => controller.abort(options.signal?.reason)
    if (options.signal?.aborted) abort()
    else options.signal?.addEventListener('abort', abort, { once: true })
    const pending = super.inspect(pdf, expectedKeys, {
      signal: controller.signal,
    })
    const settled = () => options.signal?.removeEventListener('abort', abort)
    void pending.then(settled, settled)
    return track(pending)
  }
}

function frame(metadata: unknown, pdf = PDF) {
  const bytes = Buffer.from(JSON.stringify(metadata))
  const prefix = Buffer.alloc(4)
  prefix.writeUInt32BE(bytes.length)
  return Buffer.concat([prefix, bytes, pdf])
}

function fixture(body: (root: string) => string) {
  // Register before the first await: a timed-out preparation must not later
  // create a fixture or launch a child after its test's teardown has run.
  const controller = ownController()
  return track(
    (async () => {
      const base = path.resolve(
        process.cwd(),
        '../../.data/commercial-resume-readiness-20261114/boundary-tests'
      )
      await mkdir(base, { recursive: true })
      controller.signal.throwIfAborted()
      const root = await mkdtemp(path.join(base, 'fixture-'))
      roots.push(root)
      controller.signal.throwIfAborted()
      const workerPath = path.join(root, 'synthetic-worker.mjs')
      await writeFile(workerPath, body(root))
      controller.signal.throwIfAborted()
      return { root, workerPath }
    })()
  )
}

async function settleOwnedWork() {
  for (const controller of controllers)
    controller.abort(new Error('Test inspection cleanup'))
  // inspect() settles only after child close and its own temporary-directory
  // cleanup. Keep fixture roots until all test-owned work has settled, even
  // when Vitest has already timed out the test body.
  while (pendingWork.size) await Promise.allSettled([...pendingWork])
}

afterEach(async () => {
  await settleOwnedWork()
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))
  )
  controllers.clear()
}, 20_000)

describe('PdfInspector hard process boundary', () => {
  it.each(['professional/campus-clean', 'reactive/rr-leafish'])(
    'runs the actual PDF.js worker against the real Chinese %s sample',
    async (sample) => {
      const controller = ownController()
      const loader = pathToFileURL(require.resolve('tsx/esm/api')).href
      const source = pathToFileURL(
        path.resolve(__dirname, 'pdf-inspection-worker.ts')
      ).href
      const { root, workerPath } = await fixture(
        () => `
        import { tsImport } from ${JSON.stringify(loader)};
        await tsImport(${JSON.stringify(source)}, import.meta.url);
      `
      )
      const pdf = await readFile(
        path.resolve(
          __dirname,
          '../../../agent-web/public/resume-templates',
          `${sample}.pdf`
        )
      )
      const result = await new PdfInspector({
        workerPath,
        temporaryDirectory: root,
      }).inspect(
        pdf,
        [
          { path: 'basics.name', value: '林沐', kind: 'text' },
          {
            path: 'basics.email',
            value: 'linmu@example.invalid',
            kind: 'email',
          },
        ],
        { signal: controller.signal }
      )
      expect(result.coverage).toBe('complete')
      expect(result.actualPages).toBe(1)
      expect(result.pages[0].textChars).toBeGreaterThan(500)
      expect(result.keys).toMatchObject({ checked: 2, total: 2, missing: [] })
      expect(result.keys.hits).toEqual([
        { path: 'basics.name', page: 1 },
        { path: 'basics.email', page: 1 },
      ])
      expect(JSON.stringify(result)).not.toContain('linmu@example.invalid')
      expect(await readdir(root)).toEqual(['synthetic-worker.mjs'])
    },
    // Product ceiling remains 10s. The test includes TSX cold start, child
    // close, and teardown, so Vitest must not expire at the same boundary.
    20_000
  )

  it('frames raw bytes separately from metadata, strips secrets, and cleans only after close', async () => {
    const { root, workerPath } = await fixture(
      (root) => `
      import { readFileSync, writeFileSync, existsSync } from 'node:fs';
      const input = readFileSync(0);
      const length = input.readUInt32BE(0);
      const metadata = JSON.parse(input.subarray(4,4+length).toString('utf8'));
      const pdf = input.subarray(4+length);
      const receipt = { metadata, pdf:pdf.toString(), argv:process.argv, env:process.env, cwd:process.cwd() };
      process.stdout.end(${JSON.stringify(JSON.stringify(measurement))});
      setTimeout(() => {
        receipt.cwdExistedBeforeClose = existsSync(process.cwd());
        writeFileSync(${JSON.stringify(path.join(root, 'receipt.json'))}, JSON.stringify(receipt));
        process.exit(0);
      }, 150);
    `
    )
    const inspector = new PdfInspector({
      workerPath,
      temporaryDirectory: root,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        WINDIR: process.env.WINDIR,
        NODE_OPTIONS: '--inspect=0',
        NODE_PATH: 'UNTRUSTED_NODE_PATH',
        OPENAI_API_KEY: 'PRIVATE_SECRET_SENTINEL',
        AUTH_SECRET: 'PRIVATE_AUTH_SENTINEL',
      },
    })
    expect(await inspector.inspect(PDF, keys)).toEqual(measurement)
    const receipt = JSON.parse(
      await readFile(path.join(root, 'receipt.json'), 'utf8')
    )
    expect(receipt.metadata).toEqual({
      pdfByteLength: PDF.length,
      expectedKeys: keys,
    })
    expect(receipt.pdf).toBe(PDF.toString())
    expect(receipt.argv.join(' ')).not.toContain(keys[0].value)
    for (const name of [
      'NODE_OPTIONS',
      'NODE_PATH',
      'OPENAI_API_KEY',
      'AUTH_SECRET',
    ])
      expect(receipt.env[name]).toBeUndefined()
    for (const name of [
      'HOME',
      'USERPROFILE',
      'TEMP',
      'TMP',
      'TMPDIR',
      'XDG_CACHE_HOME',
    ])
      expect(receipt.env[name]).toBe(receipt.cwd)
    expect(receipt.cwdExistedBeforeClose).toBe(true)
    expect(existsSync(receipt.cwd)).toBe(false)
    expect((await readdir(root)).sort()).toEqual([
      'receipt.json',
      'synthetic-worker.mjs',
    ])
  })

  it('kills a stalled real child at the bounded deadline and removes its workdir', async () => {
    const { root, workerPath } = await fixture(
      () => 'process.stdin.resume(); setInterval(() => {}, 1000)'
    )
    const began = Date.now()
    const result = await new PdfInspector({
      workerPath,
      temporaryDirectory: root,
      timeoutMs: 250,
    }).inspect(PDF, keys)
    expect(result).toMatchObject({
      coverage: 'not_checked',
      code: 'inspection_timeout',
      pages: [],
      keys: { checked: 0, total: 1 },
    })
    expect(Date.now() - began).toBeLessThan(4000)
    expect(await readdir(root)).toEqual(['synthetic-worker.mjs'])
  })

  it('cancels a running child, waits for close, and returns no private diagnostics', async () => {
    const { root, workerPath } = await fixture(
      (root) => `
      import { writeFileSync } from 'node:fs';
      process.stdin.resume();
      writeFileSync(${JSON.stringify(path.join(root, 'started'))}, process.cwd());
      console.error('PRIVATE_PDF_CONTENT_AND_HOST_PATH');
      setInterval(() => {}, 1000);
    `
    )
    const controller = new AbortController()
    const pending = new PdfInspector({
      workerPath,
      temporaryDirectory: root,
    }).inspect(PDF, keys, { signal: controller.signal })
    await vi.waitFor(() =>
      expect(existsSync(path.join(root, 'started'))).toBe(true)
    )
    const workdir = await readFile(path.join(root, 'started'), 'utf8')
    controller.abort(new Error('PRIVATE_CANCEL_REASON'))
    const result = await pending
    expect(result.code).toBe('inspection_cancelled')
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE_|HOST_PATH/)
    expect(existsSync(workdir)).toBe(false)
  })

  it('settles test-owned running work before fixture teardown can remove its root', async () => {
    const { root, workerPath } = await fixture(
      (root) => `
      import { writeFileSync } from 'node:fs';
      process.stdin.resume();
      writeFileSync(${JSON.stringify(path.join(root, 'started'))}, process.cwd());
      setInterval(() => {}, 1000);
    `
    )
    const pending = new PdfInspector({
      workerPath,
      temporaryDirectory: root,
    }).inspect(PDF, keys)
    await vi.waitFor(() =>
      expect(existsSync(path.join(root, 'started'))).toBe(true)
    )
    const workdir = await readFile(path.join(root, 'started'), 'utf8')
    await settleOwnedWork()
    expect((await pending).code).toBe('inspection_cancelled')
    expect(existsSync(workdir)).toBe(false)
    expect(existsSync(root)).toBe(true)
    expect((await readdir(root)).sort()).toEqual([
      'started',
      'synthetic-worker.mjs',
    ])
  })

  it('does not spawn for pre-aborted or immediately queued cancellation', async () => {
    const { root, workerPath } = await fixture(
      (root) => `
      import { writeFileSync } from 'node:fs';
      writeFileSync(${JSON.stringify(path.join(root, 'must-not-run'))}, 'started');
      process.stdin.resume(); setInterval(() => {}, 1000);
    `
    )
    const inspector = new PdfInspector({ workerPath, temporaryDirectory: root })
    const already = new AbortController()
    already.abort(new Error('PRIVATE_REASON'))
    expect(
      (await inspector.inspect(PDF, keys, { signal: already.signal })).code
    ).toBe('inspection_cancelled')
    const queued = new AbortController()
    const pending = inspector.inspect(PDF, keys, { signal: queued.signal })
    queued.abort(new Error('PRIVATE_REASON'))
    expect((await pending).code).toBe('inspection_cancelled')
    expect(await readdir(root)).toEqual(['synthetic-worker.mjs'])
  })

  it('treats a closed child input pipe as failure even if stdout claims success', async () => {
    const { root, workerPath } = await fixture(
      () => `
      process.stdin.destroy();
      process.stdout.write(${JSON.stringify(JSON.stringify(measurement))});
      setTimeout(() => process.exit(0), 50);
    `
    )
    const bytes = Buffer.alloc(12 * 1024 * 1024)
    PDF.copy(bytes)
    const result = await new PdfInspector({
      workerPath,
      temporaryDirectory: root,
    }).inspect(bytes, keys)
    expect(result).toMatchObject({
      coverage: 'not_checked',
      code: 'inspection_failed',
    })
    expect(await readdir(root)).toEqual(['synthetic-worker.mjs'])
  })

  it.each([
    `process.stdout.write('x'.repeat(32769)); setInterval(()=>{},1000)`,
    `process.stderr.write('PRIVATE_' + 'x'.repeat(65537)); setInterval(()=>{},1000)`,
    `process.stdout.write('PRIVATE_BROKEN_JSON');`,
    `process.stdout.write(${JSON.stringify(JSON.stringify({ ...measurement, secret: 'PRIVATE_EXTRA_FIELD' }))});`,
    `process.stdout.write(${JSON.stringify(JSON.stringify({ ...measurement, keys: { ...measurement.keys, hits: [{ path: 'anotherOwner.secret', page: 1 }] } }))});`,
  ])(
    'rejects untrusted worker output and never exposes its content (%#)',
    async (body) => {
      const { root, workerPath } = await fixture(() => body)
      const result = await new PdfInspector({
        workerPath,
        temporaryDirectory: root,
      }).inspect(PDF, keys)
      expect(result).toMatchObject({
        coverage: 'not_checked',
        code: 'inspection_failed',
      })
      expect(JSON.stringify(result)).not.toContain('PRIVATE')
      expect(await readdir(root)).toEqual(['synthetic-worker.mjs'])
    }
  )

  it('rejects oversized input and metadata before resolving a worker or creating a directory', async () => {
    const missingRoot = path.resolve(
      process.cwd(),
      '../../.data/must-not-create-pdf-inspection'
    )
    const inspector = new PdfInspector({
      workerPath: path.join(missingRoot, 'missing.mjs'),
      temporaryDirectory: missingRoot,
    })
    expect(
      (await inspector.inspect(Buffer.alloc(12 * 1024 * 1024 + 1), keys)).code
    ).toBe('input_limit_exceeded')
    const excessiveKeys = Array.from({ length: 128 }, (_, index) => ({
      path: `projects.${index}.name`,
      value: '文'.repeat(1024),
      kind: 'text' as const,
    }))
    expect((await inspector.inspect(PDF, excessiveKeys)).code).toBe(
      'input_limit_exceeded'
    )
    expect(existsSync(missingRoot)).toBe(false)
  })

  it('rejects a relative temporary root without creating it', async () => {
    const temporaryDirectory = 'must-not-create-relative-inspection-root'
    const result = await new PdfInspector({
      workerPath: process.execPath,
      temporaryDirectory,
    }).inspect(PDF, keys)
    expect(result.code).toBe('inspection_unavailable')
    expect(existsSync(path.resolve(temporaryDirectory))).toBe(false)
  })

  it('rejects using the source working directory itself as the temporary root', async () => {
    const result = await new PdfInspector({
      workerPath: process.execPath,
      temporaryDirectory: process.cwd(),
    }).inspect(PDF, keys)
    expect(result.code).toBe('inspection_unavailable')
  })

  it('accepts an absolute trusted TMPDIR from the operator environment', async () => {
    const { root, workerPath } = await fixture(
      () => `
      process.stdin.resume();
      process.stdin.on('end', () => process.stdout.write(${JSON.stringify(JSON.stringify(measurement))}));
    `
    )
    const result = await new PdfInspector({
      workerPath,
      env: {
        TMPDIR: root,
        TEMP: 'unused-lower-priority-root',
        SystemRoot: process.env.SystemRoot,
        WINDIR: process.env.WINDIR,
      },
    }).inspect(PDF, keys)
    expect(result).toEqual(measurement)
    expect(await readdir(root)).toEqual(['synthetic-worker.mjs'])
  })
})

describe('PDF inspection binary input protocol', () => {
  it('accepts only an exact raw-PDF frame with the declared metadata and byte count', () => {
    expect(
      parsePdfInspectionFrame(
        frame({ pdfByteLength: PDF.length, expectedKeys: keys })
      )
    ).toEqual({ pdf: PDF, expectedKeys: keys })
  })

  it('rejects truncated or trailing bytes rather than inspecting a different binary', () => {
    const valid = frame({ pdfByteLength: PDF.length, expectedKeys: keys })
    expect(
      parsePdfInspectionFrame(valid.subarray(0, valid.length - 1))
    ).toBeNull()
    expect(
      parsePdfInspectionFrame(Buffer.concat([valid, Buffer.from('extra')]))
    ).toBeNull()
  })

  it.each([
    {
      pdfByteLength: PDF.length,
      expectedKeys: keys,
      url: 'https://private.example/file',
    },
    { pdfByteLength: 0, expectedKeys: keys },
    { pdfByteLength: PDF.length, expectedKeys: [...keys, ...keys] },
    {
      pdfByteLength: PDF.length,
      expectedKeys: [{ ...keys[0], path: 'owner/../../secret' }],
    },
    { pdfByteLength: PDF.length, expectedKeys: [{ ...keys[0], kind: 'url' }] },
  ])(
    'rejects malformed metadata without accepting a URL/path/executable (%#)',
    (metadata) => {
      expect(parsePdfInspectionFrame(frame(metadata))).toBeNull()
    }
  )

  it('rejects oversized metadata declared by the prefix before allocating it', () => {
    const prefix = Buffer.alloc(4)
    prefix.writeUInt32BE(65537)
    expect(parsePdfInspectionFrame(prefix)).toBeNull()
  })
})
