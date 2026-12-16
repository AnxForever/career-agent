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

import { existsSync } from 'node:fs'
import path from 'node:path'

export function pnpmInvocation(
  args,
  {
    nodePath = process.execPath,
    pnpmEntry = process.env.npm_execpath,
    platform = process.platform,
  } = {}
) {
  if (pnpmEntry && /pnpm\.(?:cjs|mjs|js)$/i.test(pnpmEntry)) {
    return { command: nodePath, args: [pnpmEntry, ...args] }
  }
  if (platform === 'win32') {
    const directory = path.dirname(nodePath)
    for (const entry of [
      path.join(directory, 'node_modules/pnpm/bin/pnpm.cjs'),
      path.join(directory, 'node_modules/pnpm/bin/pnpm.mjs'),
      path.join(directory, 'node_modules/corepack/dist/pnpm.js'),
    ]) {
      if (existsSync(entry)) return { command: nodePath, args: [entry, ...args] }
    }
    throw new Error('The native pnpm JavaScript entry could not be located.')
  }
  return { command: 'pnpm', args }
}
