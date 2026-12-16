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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadArtifact } from '@/components/workbench/artifact-pane'
import type { OutputArtifact } from '@/lib/api/types'

const pdfContent = '%PDF-1.7 synthetic fixture'

function artifact(): OutputArtifact {
  return {
    format: 'pdf',
    style: 'ats-compact',
    filename: 'resume-ats-compact.pdf',
    mediaType: 'application/pdf',
    encoding: 'base64',
    content: btoa(pdfContent),
    sizeBytes: pdfContent.length,
  }
}

const urlDescriptors = {
  createObjectURL: Object.getOwnPropertyDescriptor(URL, 'createObjectURL'),
  revokeObjectURL: Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL'),
}
let createdBlob: Blob | undefined

beforeEach(() => {
  createdBlob = undefined
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: (blob: Blob) => {
      createdBlob = blob
      return 'blob:synthetic-resume'
    },
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: vi.fn(),
  })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const property of ['createObjectURL', 'revokeObjectURL'] as const) {
    const descriptor = urlDescriptors[property]
    if (descriptor) {
      Object.defineProperty(URL, property, descriptor)
    } else {
      Reflect.deleteProperty(URL, property)
    }
  }
})

describe('downloadArtifact', () => {
  it('downloads the PDF Blob with its MIME type, bytes and filename', async () => {
    const createElement = vi.spyOn(document, 'createElement')

    downloadArtifact(artifact())

    const blob = createdBlob
    const anchor = createElement.mock.results[0]?.value as HTMLAnchorElement
    expect(blob).toBeInstanceOf(Blob)
    expect(blob?.type).toBe('application/pdf')
    expect(blob?.size).toBe(pdfContent.length)
    await expect(blob?.text()).resolves.toBe(pdfContent)
    expect(anchor.href).toBe('blob:synthetic-resume')
    expect(anchor.download).toBe('resume-ats-compact.pdf')
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1)
  })
})
