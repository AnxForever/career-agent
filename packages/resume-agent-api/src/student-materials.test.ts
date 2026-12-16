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

import { readFile } from 'node:fs/promises'
import { type InputFile, resumeToDocx } from '@yamlresume/resume-agent'
import { describe, expect, it } from 'vitest'
import { prepareStudentMaterials } from './student-materials'

function emptyPdf(): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 4 0 R >>',
    '<< /Length 0 >>\nstream\n\nendstream',
  ]
  let body = '%PDF-1.4\n'
  const offsets = [0]
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(body))
    body += `${index + 1} 0 obj\n${object}\nendobj\n`
  }
  const start = Buffer.byteLength(body)
  body += `xref\n0 5\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join('')}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`
  return Buffer.from(body)
}

describe('student materials extraction adapter', () => {
  it('does not count duplicate source content twice in the same upload batch', async () => {
    const files: InputFile[] = [
      {
        id: 'material:same-file',
        filename: '项目.txt',
        text: '项'.repeat(30_000),
      },
      {
        id: 'material:same-file',
        filename: '项目副本.txt',
        text: '项'.repeat(30_000),
      },
    ]
    const result = await prepareStudentMaterials(files)
    expect(result.sources).toHaveLength(1)
    expect(result.materials).toHaveLength(1)
  })

  it('accepts partial project material without forcing it through a complete resume schema', async () => {
    const result = await prepareStudentMaterials([
      {
        id: 'material:readme',
        filename: 'README.md',
        text: '# 资料助手\n使用 Python 处理公开资料。',
      },
    ])
    expect(result.sources).toMatchObject([
      { id: 'material:readme', text: '# 资料助手\n使用 Python 处理公开资料。' },
    ])
    expect(result.materials).toMatchObject([
      { status: 'ready', mediaType: 'text/markdown' },
    ])
  })

  it('continues readable files while identifying a corrupt one without leaking its data', async () => {
    const result = await prepareStudentMaterials([
      {
        id: 'material:bad',
        filename: 'corrupt.pdf',
        mediaType: 'application/pdf',
        contentBase64: Buffer.from('SYNTHETIC_PRIVATE_CONTENT').toString(
          'base64'
        ),
      },
      {
        id: 'material:good',
        filename: '经历.txt',
        text: '负责用户界面与接口联调。',
      },
    ])
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.id).toBe('material:good')
    expect(result.materials).toMatchObject([
      { status: 'failed' },
      { status: 'ready' },
    ])
    expect(JSON.stringify(result.materials)).not.toContain(
      'SYNTHETIC_PRIVATE_CONTENT'
    )
  })

  it('uses the real digital PDF and DOCX extraction paths', async () => {
    const pdf = await readFile(
      new URL('../../resume-agent/src/input/fixtures/text.pdf', import.meta.url)
    )
    const docx = await resumeToDocx({
      content: {
        basics: { name: 'Fictional Student', email: 'student@example.invalid' },
        education: [],
        projects: [
          {
            name: 'Document project',
            summary: 'Implemented a TypeScript parser.',
          },
        ],
      },
    })
    const result = await prepareStudentMaterials([
      {
        id: 'material:pdf',
        filename: 'candidate.pdf',
        contentBase64: pdf.toString('base64'),
      },
      {
        id: 'material:docx',
        filename: 'candidate.docx',
        contentBase64: docx.toString('base64'),
      },
    ])
    expect(result.sources[0]?.text).toContain('TypeScript PDF fixture')
    expect(result.sources[1]?.text).toContain('Document project')
    expect(
      result.materials.every((material) => material.status === 'ready')
    ).toBe(true)
  })

  it('does not pretend to OCR a PDF without text', async () => {
    const result = await prepareStudentMaterials([
      {
        id: 'material:scan',
        filename: 'scan.pdf',
        contentBase64: emptyPdf().toString('base64'),
      },
    ])
    expect(result.sources).toEqual([])
    expect(result.materials).toMatchObject([
      { status: 'needs_text', code: 'material_requires_text' },
    ])
    expect(result.materials[0]?.message).toContain('截图')
  })

  it('keeps a verified image binary as visual input and explicitly marks it for review', async () => {
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j17sAAAAASUVORK5CYII='
    const result = await prepareStudentMaterials([
      { id: 'material:image', filename: 'screen.png', contentBase64: png },
    ])
    expect(result.sources[0]?.imageDataUrl).toBe(`data:image/png;base64,${png}`)
    expect(result.sources[0]?.text).toBeUndefined()
    expect(result.materials).toMatchObject([
      { status: 'ready', code: 'visual_recognition_requires_review' },
    ])
  })

  it('rejects excessive extracted context rather than silently truncating facts', async () => {
    const files: InputFile[] = [
      { id: 'material:large', filename: 'large.txt', text: 'a'.repeat(50_001) },
    ]
    await expect(prepareStudentMaterials(files)).rejects.toMatchObject({
      status: 413,
      code: 'student_material_limit_exceeded',
    })
  })

  it('honors cancellation before parsing another file', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(
      prepareStudentMaterials([{ filename: 'note.txt', text: 'test' }], {
        signal: controller.signal,
      })
    ).rejects.toMatchObject({ name: 'AbortError' })
  })
})
