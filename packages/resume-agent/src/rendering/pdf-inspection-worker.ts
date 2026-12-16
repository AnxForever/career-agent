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

import {
  makeNotCheckedMeasurement,
  measurePdfInspection,
} from './pdf-inspection-measure'
import {
  PDF_INSPECTION_MAX_METADATA_BYTES,
  PDF_INSPECTION_MAX_OUTPUT_BYTES,
  PDF_INSPECTION_MAX_PDF_BYTES,
  parsePdfInspectionFrame,
} from './pdf-inspector'

// Fixed executable entry point. No request-controlled import, URL, path or argv.
async function main() {
  let result = makeNotCheckedMeasurement('input_limit_exceeded', 0)
  const chunks: Buffer[] = []
  const prefix = Buffer.alloc(4)
  let prefixLength = 0
  let length = 0
  try {
    for await (const incoming of process.stdin) {
      const chunk = Buffer.isBuffer(incoming) ? incoming : Buffer.from(incoming)
      length += chunk.length
      if (
        length >
        4 + PDF_INSPECTION_MAX_METADATA_BYTES + PDF_INSPECTION_MAX_PDF_BYTES
      )
        throw new Error('Input limit')
      chunks.push(chunk)
      if (prefixLength < 4) {
        const take = Math.min(4 - prefixLength, chunk.length)
        chunk.copy(prefix, prefixLength, 0, take)
        prefixLength += take
        // A split four-byte prefix is still bounded; reject an impossible
        // metadata allocation without waiting for the rest of the PDF.
        if (
          prefixLength === 4 &&
          prefix.readUInt32BE(0) > PDF_INSPECTION_MAX_METADATA_BYTES
        )
          throw new Error('Metadata limit')
      }
    }
    const frame = parsePdfInspectionFrame(Buffer.concat(chunks, length))
    if (frame)
      result = await measurePdfInspection(frame.pdf, frame.expectedKeys)
  } catch {
    // No raw PDF.js message, stdin payload, key value or host path is emitted.
  }
  let output = JSON.stringify(result)
  if (Buffer.byteLength(output) > PDF_INSPECTION_MAX_OUTPUT_BYTES) {
    output = JSON.stringify(makeNotCheckedMeasurement('inspection_failed', 0))
  }
  process.stdout.write(output)
}

await main()
