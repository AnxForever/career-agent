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

import { readFileSync, readdirSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const app = join(root, 'packages/agent-web')
const manifest = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8'))
const allowed = new Set([
  '@base-ui/react', '@dnd-kit/core', '@dnd-kit/sortable', '@dnd-kit/utilities',
  '@yamlresume/core', 'class-variance-authority', 'clsx', 'lucide-react',
  'motion', 'next', 'react', 'react-dom', 'react-resizable-panels',
  'tailwind-merge', 'yaml', 'zustand',
  // Pinned DeerFlow theme and Markdown renderer; neither adds a chat/store runtime.
  'next-themes', 'streamdown',
  // Scoped PDF tool: actual EmbedPDF chrome in its isolated shadow root. Its
  // internal Preact UI is not used for the surrounding DeerFlow application.
  // See student-resume/pdf-viewer.provenance.json and the preview research doc.
  '@embedpdf/viewer-react',
])
const errors = []
for (const [name, version] of Object.entries(manifest.dependencies)) {
  if (!allowed.has(name)) errors.push('Unreviewed runtime dependency: ' + name)
  if (
    !String(version).startsWith('workspace:') &&
    !/^\d+\.\d+\.\d+([+-].+)?$/.test(String(version))
  ) errors.push('Pin an exact version: ' + name)
}
const require = createRequire(join(app, 'package.json'))
const react = realpathSync(require.resolve('react'))
for (const name of ['@base-ui/react', '@dnd-kit/core', 'motion', 'zustand', 'react-resizable-panels', 'next-themes', 'streamdown', '@embedpdf/viewer-react']) {
  // Resolve from the installed manifest so ESM-only renderers need no CJS entry.
  const nested = createRequire(realpathSync(join(app, 'node_modules', name, 'package.json')))
  if (realpathSync(nested.resolve('react')) !== react) {
    errors.push('Duplicate React resolution: ' + name)
  }
}
function scan(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) scan(path)
    else if (/\.(ts|tsx|css)$/.test(entry.name)) {
      const source = readFileSync(path, 'utf8')
      if (/(?:from\s+|@import\s+)["'](?:@appica\/|@radix-ui\/|radix-ui|framer-motion|@tabler\/|@heroicons\/|@phosphor-icons\/|@mui\/|antd|jotai|recoil|redux)/.test(source)) {
        errors.push('Competing UI/icon/motion/state import: ' + path)
      }
    }
  }
}
scan(join(app, 'src'))
if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
} else {
  console.log('Agent UI dependency policy passed: pinned DeerFlow presentation; one application primitive, icon, motion and state family; scoped EmbedPDF tool; shared React resolution.')
}

