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

import { createHash, randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import {
  ArtifactInputError,
  extractArtifact,
  type InputFile,
  StudentResumeInterviewMessageSchema,
} from '@yamlresume/resume-agent'
import Busboy from 'busboy'
import { z } from 'zod'

export const STUDENT_MATERIAL_MAX_FILES = 12
export const STUDENT_MATERIAL_MAX_FILE_BYTES = 12 * 1024 * 1024
export const STUDENT_MATERIAL_MAX_TOTAL_BYTES = 30 * 1024 * 1024
export const STUDENT_MATERIAL_MAX_BODY_BYTES = 32 * 1024 * 1024
export const STUDENT_MATERIAL_MAX_TEXT_LENGTH = 50_000
// Twelve 2,000-character history entries may use four UTF-8 bytes per
// character; the transport must not reject that valid character contract.
const MAX_FIELD_BYTES = 128 * 1024
const METADATA_FIELDS = new Set([
  'requestId',
  'draftRevision',
  'message',
  'recentHistory',
])

const MetadataSchema = z.strictObject({
  requestId: z.string().regex(/^[A-Za-z0-9:_-]{8,64}$/u),
  draftRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  message: z.string().max(4_000),
  recentHistory: z.array(StudentResumeInterviewMessageSchema).max(12),
})

export type StudentMaterialRequestMetadata = z.infer<typeof MetadataSchema>
export interface ParsedStudentMaterialRequest {
  metadata: StudentMaterialRequestMetadata
  files: InputFile[]
}

export interface StudentMaterialSource {
  id: string
  filename: string
  mediaType: string
  text?: string
  imageDataUrl?: string
}

export interface StudentMaterialMetadata {
  id: string
  filename: string
  mediaType: string
  status: 'ready' | 'needs_text' | 'failed'
  code?: string
  message?: string
}

export interface PreparedStudentMaterials {
  sources: StudentMaterialSource[]
  materials: StudentMaterialMetadata[]
}

export class StudentMaterialRequestError extends Error {
  constructor(
    readonly code:
      | 'invalid_student_material_request'
      | 'student_material_limit_exceeded',
    readonly status: 400 | 413,
    message: string
  ) {
    super(message)
    this.name = 'StudentMaterialRequestError'
  }
}

function invalidRequest(): StudentMaterialRequestError {
  return new StudentMaterialRequestError(
    'invalid_student_material_request',
    400,
    '上传请求无效，请检查文件和说明后重试。'
  )
}

function limitExceeded(message: string): StudentMaterialRequestError {
  return new StudentMaterialRequestError(
    'student_material_limit_exceeded',
    413,
    message
  )
}

function uploadedMaterialId(
  filename: string,
  mediaType: string,
  data: Buffer
): string {
  const extension = filename.split('.').at(-1)?.toLowerCase() ?? ''
  return `material:${createHash('sha256').update(mediaType.toLowerCase()).update('\0').update(extension).update('\0').update(data).digest('hex')}`
}

/** Reads bounded in-memory material parts. Original files are never persisted. */
export async function parseStudentMaterialRequest(
  request: IncomingMessage
): Promise<ParsedStudentMaterialRequest> {
  if (request.aborted) throw invalidRequest()
  const contentType = request.headers['content-type']
  if (!contentType?.toLowerCase().startsWith('multipart/form-data;')) {
    request.resume()
    throw invalidRequest()
  }
  const declaredLength = Number(request.headers['content-length'])
  if (declaredLength > STUDENT_MATERIAL_MAX_BODY_BYTES) {
    request.resume()
    throw limitExceeded('上传内容超过32MiB，请分批上传。')
  }

  return new Promise((resolve, reject) => {
    let parser: ReturnType<typeof Busboy>
    try {
      parser = Busboy({
        headers: { 'content-type': contentType },
        defParamCharset: 'utf8',
        limits: {
          fileSize: STUDENT_MATERIAL_MAX_FILE_BYTES + 1,
          files: STUDENT_MATERIAL_MAX_FILES,
          fieldSize: MAX_FIELD_BYTES,
          fields: METADATA_FIELDS.size,
          parts: STUDENT_MATERIAL_MAX_FILES + METADATA_FIELDS.size,
        },
      })
    } catch {
      request.resume()
      reject(invalidRequest())
      return
    }
    let settled = false
    let bodyBytes = 0
    let totalFileBytes = 0
    const fields = new Map<string, string>()
    const files: InputFile[] = []
    const cleanup = (): void => {
      request.off('data', countBody)
      request.off('aborted', onAborted)
      request.off('error', onRequestError)
    }
    const fail = (error: Error): void => {
      if (settled) return
      settled = true
      cleanup()
      request.unpipe(parser)
      request.resume()
      reject(error)
      // Finish the current synchronous Busboy callback before destroying its
      // streams. Every file stream has an error listener; drain only the HTTP
      // request after rejection and retain no further body or file chunks.
      queueMicrotask(() => parser.destroy())
    }
    const countBody = (chunk: Buffer): void => {
      bodyBytes += chunk.length
      if (bodyBytes > STUDENT_MATERIAL_MAX_BODY_BYTES) {
        fail(limitExceeded('上传内容超过32MiB，请分批上传。'))
      }
    }
    const onAborted = (): void => fail(invalidRequest())
    const onRequestError = (): void => fail(invalidRequest())
    request.on('data', countBody)
    request.once('aborted', onAborted)
    request.once('error', onRequestError)

    parser.on('field', (name, value, info) => {
      if (settled) return
      if (
        !METADATA_FIELDS.has(name) ||
        fields.has(name) ||
        info.nameTruncated ||
        info.valueTruncated
      ) {
        fail(invalidRequest())
        return
      }
      fields.set(name, value)
    })
    parser.on('file', (fieldName, file, info) => {
      file.on('error', () => fail(invalidRequest()))
      const filename = info.filename.split(/[\\/]/u).at(-1) ?? ''
      if (
        settled ||
        fieldName !== 'files' ||
        !filename ||
        filename.length > 255 ||
        [...filename].some((character) => {
          const code = character.charCodeAt(0)
          return code < 32 || code === 127
        })
      ) {
        file.resume()
        if (!settled) fail(invalidRequest())
        return
      }
      const chunks: Buffer[] = []
      let fileBytes = 0
      let truncated = false
      file.on('limit', () => {
        truncated = true
        fail(limitExceeded('单个文件不能超过12MiB，请压缩或拆分后上传。'))
      })
      file.on('data', (chunk: Buffer) => {
        if (settled) return
        fileBytes += chunk.length
        totalFileBytes += chunk.length
        if (fileBytes > STUDENT_MATERIAL_MAX_FILE_BYTES) {
          fail(limitExceeded('单个文件不能超过12MiB，请压缩或拆分后上传。'))
          return
        }
        if (totalFileBytes > STUDENT_MATERIAL_MAX_TOTAL_BYTES) {
          fail(limitExceeded('本批文件合计不能超过30MiB，请分批上传。'))
          return
        }
        chunks.push(chunk)
      })
      file.on('end', () => {
        if (settled || truncated) return
        const data = Buffer.concat(chunks)
        const id = uploadedMaterialId(filename, info.mimeType, data)
        if (fileBytes === 0) {
          files.push({ id, filename, mediaType: info.mimeType, text: '' })
          return
        }
        files.push({
          id,
          filename,
          mediaType: info.mimeType,
          contentBase64: data.toString('base64'),
        })
      })
    })
    parser.on('filesLimit', () =>
      fail(limitExceeded('每批最多上传12个文件，请分批处理。'))
    )
    parser.on('fieldsLimit', () => fail(invalidRequest()))
    parser.on('partsLimit', () =>
      fail(limitExceeded('上传项目过多，请分批处理。'))
    )
    parser.on('error', () => fail(invalidRequest()))
    parser.on('close', () => {
      cleanup()
      if (settled) return
      try {
        const rawRevision = fields.get('draftRevision') ?? ''
        if (!/^\d+$/u.test(rawRevision) || files.length === 0) {
          throw invalidRequest()
        }
        const metadata = MetadataSchema.parse({
          requestId: fields.get('requestId'),
          draftRevision: Number(rawRevision),
          message: fields.get('message') ?? '',
          recentHistory: fields.has('recentHistory')
            ? JSON.parse(fields.get('recentHistory') ?? '')
            : [],
        })
        if (
          metadata.recentHistory.some(
            (message) => message.id === metadata.requestId
          )
        ) {
          throw invalidRequest()
        }
        settled = true
        resolve({ metadata, files })
      } catch {
        fail(invalidRequest())
      }
    })
    request.pipe(parser)
  })
}

const FILE_FAILURE_MESSAGES: Record<string, string> = {
  unsupported_file_type: '暂不支持这个文件类型，请改用PDF、Word、文本或图片。',
  file_type_mismatch: '文件内容与扩展名或类型不一致，请重新导出后上传。',
  invalid_file_encoding: '文件编码无法读取，请重新保存后上传。',
  corrupt_document: '文件损坏或无法解析，请重新导出后上传。',
  encrypted_document: '文件已加密，请先解锁或上传可读取的副本。',
  document_limit_exceeded:
    '文件的解压或解析范围超过安全限制（PDF每份最多100页），请拆分后上传。',
  document_extraction_failed:
    '未能读取文件正文，请尝试文字版、截图或复制相关内容。',
  empty_extracted_text: '文件没有可读取文字，请上传可选中文字的版本或截图。',
}

/** Extracts each file independently so one unreadable document remains visible. */
export async function prepareStudentMaterials(
  files: InputFile[],
  options: { signal?: AbortSignal } = {}
): Promise<PreparedStudentMaterials> {
  const sources: StudentMaterialSource[] = []
  const materials: StudentMaterialMetadata[] = []
  const seen = new Map<string, { index: number; fingerprint: string }>()
  let textLength = 0
  for (const file of files) {
    options.signal?.throwIfAborted()
    const id = file.id ?? `material:${randomUUID()}`
    const fingerprint = createHash('sha256')
      .update(file.mediaType ?? '')
      .update('\0')
      .update(file.contentBase64 ?? file.text ?? '')
      .digest('hex')
    const duplicate = seen.get(id)
    if (duplicate) {
      if (duplicate.fingerprint !== fingerprint) throw invalidRequest()
      const material = materials[duplicate.index]
      if (material?.status === 'ready') {
        material.code = 'duplicate_material_merged'
        material.message =
          '本批包含内容相同的材料，已合并读取，不会重复生成经历。'
      }
      continue
    }
    seen.set(id, { index: materials.length, fingerprint })
    const metadata = {
      id,
      filename: file.filename,
      mediaType: file.mediaType ?? 'application/octet-stream',
    }
    try {
      const artifact = await extractArtifact({ ...file, id })
      options.signal?.throwIfAborted()
      metadata.mediaType = artifact.mediaType
      if (!artifact.text?.trim() && !artifact.imageDataUrl) {
        materials.push({
          ...metadata,
          status: 'needs_text',
          code: 'material_requires_text',
          message:
            '文件没有可提取文字；扫描PDF请改传页面截图或可选中文字的版本。',
        })
        continue
      }
      textLength += artifact.text?.length ?? 0
      if (textLength > STUDENT_MATERIAL_MAX_TEXT_LENGTH) {
        throw limitExceeded(
          '材料文字超过本轮处理范围，请分批上传或只保留相关页面。'
        )
      }
      sources.push({
        ...metadata,
        ...(artifact.text ? { text: artifact.text } : {}),
        ...(artifact.imageDataUrl
          ? { imageDataUrl: artifact.imageDataUrl }
          : {}),
      })
      materials.push({
        ...metadata,
        status: 'ready',
        ...(artifact.imageDataUrl
          ? {
              code: 'visual_recognition_requires_review',
              message:
                '图片将交由模型识别；视觉识别结果没有逐字文字核验，请对照原图确认。',
            }
          : artifact.warnings.length
            ? {
                code: 'material_extraction_warning',
                message:
                  '文件已提取，但解析器报告可能不完整，请对照原文件核对。',
              }
            : {}),
      })
    } catch (error) {
      options.signal?.throwIfAborted()
      if (error instanceof StudentMaterialRequestError) throw error
      const code =
        error instanceof ArtifactInputError
          ? error.code
          : 'document_extraction_failed'
      materials.push({
        ...metadata,
        status: 'failed',
        code,
        message:
          FILE_FAILURE_MESSAGES[code] ??
          FILE_FAILURE_MESSAGES.document_extraction_failed,
      })
    }
  }
  return { sources, materials }
}
