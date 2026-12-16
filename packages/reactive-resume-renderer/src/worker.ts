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

import { isReactiveResumeTemplate, renderReactiveResume } from './runtime.js'

const MAX_INPUT_BYTES = 1024 * 1024

// The parent also strips secrets from this process environment and enforces time/memory/concurrency limits.
globalThis.fetch = async () => {
  throw new Error('Network is disabled in this renderer.')
}

async function main() {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of process.stdin) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += buffer.byteLength
    if (bytes > MAX_INPUT_BYTES)
      throw new Error('Render input exceeds supported limits.')
    chunks.push(buffer)
  }
  const request: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (
    typeof request !== 'object' ||
    request === null ||
    !('template' in request) ||
    !('data' in request) ||
    !isReactiveResumeTemplate(request.template)
  ) {
    throw new Error('Invalid render request.')
  }
  const result = await renderReactiveResume({
    template: request.template,
    data: request.data,
  })
  process.stdout.write(result.pdf)
}

main().catch(() => {
  // Never echo input, provider configuration, file paths or upstream errors into the protocol.
  process.stderr.write('resume_renderer_failed\n')
  process.exitCode = 1
})
