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

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'vitest'
import {
  getDefaultResumeData,
  parseResumeData,
  renderReactiveResume,
} from '../dist/index.js'
import { resumeFontRequests } from '../vendor/runtime.mjs'
import type { ReactiveResumeTemplate } from './types.js'

const packageRoot = fileURLToPath(new URL('../', import.meta.url))
const worker = fileURLToPath(new URL('../dist/worker.js', import.meta.url))
const taskRoot = path.resolve(
  packageRoot,
  '../../.data/resume-template-adapter-20261114/package-tests'
)
await mkdir(taskRoot, { recursive: true })
const cwd = await mkdtemp(path.join(taskRoot, 'isolated-cwd-'))

function dataFor(template: ReactiveResumeTemplate = 'bronzor') {
  const data = getDefaultResumeData(template)
  data.basics.name = '陈霖'
  data.basics.headline = 'AI 应用工程师 · 合成样例'
  data.basics.email = 'synthetic@example.invalid'
  data.metadata.page.locale = 'zh-CN'
  data.summary.title = '个人简介'
  data.summary.content =
    '<p>本页只验证中文、标点和 TypeScript / Python 混排，不代表真实个人经历。</p>'
  data.metadata.layout.pages = [
    {
      fullWidth: template === 'bronzor',
      main: ['summary', 'projects'],
      sidebar: ['skills'],
    },
  ]
  data.sections.projects.title = '项目经历'
  data.sections.projects.items = [
    {
      id: 'project-1',
      hidden: false,
      name: 'Synthetic Agent',
      period: '',
      dates: { start: '2025-03', end: null, present: true },
      website: {
        url: 'https://example.invalid/project',
        label: '项目演示',
        inlineLink: false,
      },
      description:
        '<ul><li>整理材料并保留来源。</li><li>支持建议审阅、确认和撤销。</li></ul>',
    },
  ]
  return data
}

function runWorker(
  input: unknown
): Promise<{ code: number | null; stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--max-old-space-size=512', worker],
      {
        cwd,
        windowsHide: true,
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          TEMP: cwd,
          TMP: cwd,
          TMPDIR: cwd,
          XDG_CACHE_HOME: cwd,
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      }
    )
    const output: Buffer[] = []
    const errors: Buffer[] = []
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('Worker test exceeded 15 seconds.'))
    }, 15_000)
    child.stdout.on('data', (chunk) => output.push(chunk))
    child.stderr.on('data', (chunk) => errors.push(chunk))
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({
        code,
        stdout: Buffer.concat(output),
        stderr: Buffer.concat(errors).toString('utf8'),
      })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input))
  })
}

test('all three original templates produce PDF bytes from an unrelated cwd with packaged CJK fonts', async () => {
  for (const template of ['bronzor', 'leafish', 'pikachu'] as const) {
    const result = await runWorker({ template, data: dataFor(template) })
    assert.equal(result.code, 0, result.stderr)
    assert.equal(result.stdout.subarray(0, 5).toString(), '%PDF-')
    assert.ok(result.stdout.byteLength > 10_000)
    assert.equal(result.stderr, '')
  }
})

test('quality API retains actual pages and semantic mapping', async () => {
  const result = await renderReactiveResume({
    template: 'leafish',
    data: dataFor('leafish'),
  })
  assert.equal(result.pageCount, result.pageMap.pages.length)
  assert.equal(result.pageCount, 1)
  assert.ok(result.pageMap.nodes.some((node) => node.kind === 'section'))
  assert.deepEqual(result.lostCharacters, [])
  assert.deepEqual(result.missingFonts, [])
})

test('defaults are cloned; parsing a candidate does not mutate the shared upstream default', () => {
  const first = getDefaultResumeData()
  first.basics.name = 'changed'
  assert.equal(getDefaultResumeData().basics.name, '')
  assert.equal(parseResumeData(dataFor()).basics.name, '陈霖')
})

test('CJK semibold requests use real 600 faces only for the two patched local families', () => {
  for (const template of ['bronzor', 'leafish', 'pikachu'] as const) {
    const data = parseResumeData(dataFor(template))
    const family = data.metadata.typography.heading.fontFamily
    const requests = resumeFontRequests(data)
    assert.ok(
      requests.some((font) => font.family === family && font.weight === 600)
    )
  }
  const otherCjk = dataFor('pikachu')
  otherCjk.metadata.typography.heading.fontFamily = 'Noto Serif TC'
  const otherRequests = resumeFontRequests(parseResumeData(otherCjk))
  assert.equal(
    otherRequests.some(
      (font) => font.family === 'Noto Serif TC' && font.weight === 600
    ),
    false
  )
})

test('remote pictures are rejected before PDF output', async () => {
  const data = dataFor()
  data.picture.url = 'https://example.invalid/private-photo.png'
  const result = await runWorker({ template: 'bronzor', data })
  assert.equal(result.code, 1)
  assert.equal(result.stdout.byteLength, 0)
  assert.equal(result.stderr, 'resume_renderer_failed\n')
})

test('unavailable fonts fail closed and diagnostics do not echo the supplied identity', async () => {
  const data = dataFor()
  data.basics.name = 'PRIVATE-IDENTITY-MUST-NOT-LEAK'
  data.metadata.typography.body.fontFamily = 'IBM Plex Serif'
  const result = await runWorker({ template: 'bronzor', data })
  assert.equal(result.code, 1)
  assert.equal(result.stdout.byteLength, 0)
  assert.equal(result.stderr, 'resume_renderer_failed\n')
})

test('missing glyphs fail closed instead of emitting question-mark substitutions', async () => {
  const data = dataFor()
  data.summary.content += '<p>\u{10ffff}</p>'
  const result = await runWorker({ template: 'bronzor', data })
  assert.equal(result.code, 1)
  assert.equal(result.stdout.byteLength, 0)
})

test('unsupported template, malformed JSON and oversized input emit no partial PDF', async () => {
  for (const input of [
    { template: 'onyx', data: dataFor() },
    '{bad json',
    ' '.repeat(1024 * 1024 + 1),
  ]) {
    const result = await runWorker(input)
    assert.equal(result.code, 1)
    assert.equal(result.stdout.byteLength, 0)
    assert.equal(result.stderr, 'resume_renderer_failed\n')
  }
})
