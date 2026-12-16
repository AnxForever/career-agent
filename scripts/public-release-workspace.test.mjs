/**
 * MIT License
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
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

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { materializeApiWorkspaceLinks } from './public-release.mjs'

const temporaryRoots = new Set()
const runtimeFiles = {
  'dist/index.js': 'export const ready = true;\n',
  'dist/worker.js': 'process.stdout.write("synthetic worker");\n',
  'vendor/runtime.mjs': 'export const renderer = "pinned";\n',
  'vendor/THIRD_PARTY_LICENSES.txt': 'Synthetic third party notice\n',
  'resources/fonts/noto-sc.ttf': 'synthetic font bytes\n',
  'resources/fonts/manifest.json': '[{"file":"noto-sc.ttf"}]\n',
  'provenance/snapshot.json': '{"commit":"synthetic"}\n',
  LICENSE: 'Synthetic MIT notice\n',
  'README.md': 'Synthetic runtime readme\n',
}

async function fixture({
  name = '@yamlresume/reactive-resume-renderer',
  omit,
} = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'career-workspace-release-'))
  temporaryRoots.add(root)
  const repository = path.join(root, 'repository')
  const packageRoot = path.join(repository, 'packages/renderer')
  const apiRoot = path.join(root, 'api')
  const link = path.join(
    apiRoot,
    'node_modules/@yamlresume/reactive-resume-renderer'
  )
  await mkdir(packageRoot, { recursive: true })
  await mkdir(path.dirname(link), { recursive: true })
  await writeFile(
    path.join(packageRoot, 'package.json'),
    JSON.stringify({ name })
  )
  for (const [relative, content] of Object.entries(runtimeFiles)) {
    if (omit && (relative === omit || relative.startsWith(`${omit}/`))) continue
    await mkdir(path.dirname(path.join(packageRoot, relative)), {
      recursive: true,
    })
    await writeFile(path.join(packageRoot, relative), content)
  }
  for (const relative of [
    '.env',
    '.data/private.sqlite',
    'tests/private.test.js',
    'tmp/private.txt',
  ]) {
    await mkdir(path.dirname(path.join(packageRoot, relative)), {
      recursive: true,
    })
    await writeFile(path.join(packageRoot, relative), 'not runtime content')
  }
  // Directory junctions work without Windows Developer Mode. They exercise the
  // same reparse-link behavior that pnpm workspace links have on this platform.
  await symlink(
    packageRoot,
    link,
    process.platform === 'win32' ? 'junction' : 'dir'
  )
  return { root, repository, packageRoot, apiRoot, link }
}

test.after(async () => {
  for (const root of temporaryRoots) {
    const relative = path.relative(path.resolve(tmpdir()), root)
    assert.ok(
      relative && !relative.startsWith('..') && !path.isAbsolute(relative)
    )
    await rm(root, { recursive: true, force: true })
  }
})

test('materializes the renderer worker, vendor, fonts and notices without package-private files', async () => {
  const f = await fixture()
  await materializeApiWorkspaceLinks(f.apiRoot, f.repository)
  assert.equal((await lstat(f.link)).isSymbolicLink(), false)
  assert.deepEqual(
    (await readdir(f.link)).sort(),
    [
      'LICENSE',
      'README.md',
      'dist',
      'package.json',
      'provenance',
      'resources',
      'vendor',
    ].sort()
  )
  for (const [relative, original] of Object.entries(runtimeFiles)) {
    const copied = await readFile(path.join(f.link, relative))
    assert.equal(
      createHash('sha256').update(copied).digest('hex'),
      createHash('sha256').update(original).digest('hex')
    )
  }
  assert.equal(
    await readFile(path.join(f.packageRoot, '.env'), 'utf8'),
    'not runtime content'
  )
})

test('keeps the original workspace link intact when a required resource is missing', async () => {
  for (const omit of ['resources', 'dist/worker.js']) {
    const f = await fixture({ omit })
    await assert.rejects(
      materializeApiWorkspaceLinks(f.apiRoot, f.repository),
      /missing|unavailable/i
    )
    assert.equal((await lstat(f.link)).isSymbolicLink(), true)
    assert.equal(await realpath(f.link), await realpath(f.packageRoot))
    assert.deepEqual(await readdir(path.dirname(f.link)), [
      path.basename(f.link),
    ])
  }
})

test('retains the original core and agent materialization boundary', async () => {
  for (const name of ['@yamlresume/core', '@yamlresume/resume-agent']) {
    const f = await fixture({ name })
    await materializeApiWorkspaceLinks(f.apiRoot, f.repository)
    assert.equal((await lstat(f.link)).isSymbolicLink(), false)
    assert.deepEqual((await readdir(f.link)).sort(), ['dist', 'package.json'])
    assert.equal(
      await readFile(path.join(f.link, 'dist/index.js'), 'utf8'),
      runtimeFiles['dist/index.js']
    )
  }
})

test('rejects an unsupported workspace package before removing its link', async () => {
  const f = await fixture({ name: '@yamlresume/unreviewed-runtime' })
  await assert.rejects(
    materializeApiWorkspaceLinks(f.apiRoot, f.repository),
    /unsupported.*workspace/i
  )
  assert.equal((await lstat(f.link)).isSymbolicLink(), true)
  assert.equal(await realpath(f.link), await realpath(f.packageRoot))
})

test('rejects a font-directory junction instead of following it outside the runtime package', async () => {
  const f = await fixture({ omit: 'resources/fonts' })
  const external = path.join(f.root, 'outside-fonts')
  await mkdir(external)
  await mkdir(path.join(f.packageRoot, 'resources'), { recursive: true })
  await writeFile(path.join(external, 'private.ttf'), 'outside package')
  await symlink(
    external,
    path.join(f.packageRoot, 'resources/fonts'),
    process.platform === 'win32' ? 'junction' : 'dir'
  )
  await assert.rejects(
    materializeApiWorkspaceLinks(f.apiRoot, f.repository),
    /link|reparse/i
  )
  assert.equal((await lstat(f.link)).isSymbolicLink(), true)
  assert.equal(
    await readFile(path.join(external, 'private.ttf'), 'utf8'),
    'outside package'
  )
})

test('rejects private or test paths inside an allowed runtime tree without replacing the link', async () => {
  for (const relative of [
    'resources/.env',
    'vendor/tests/internal.txt',
    'resources/tmp/private.txt',
  ]) {
    const f = await fixture()
    await mkdir(path.dirname(path.join(f.packageRoot, relative)), {
      recursive: true,
    })
    await writeFile(path.join(f.packageRoot, relative), 'not releasable')
    await assert.rejects(
      materializeApiWorkspaceLinks(f.apiRoot, f.repository),
      /private|runtime.*path/i
    )
    assert.equal((await lstat(f.link)).isSymbolicLink(), true)
  }
})
