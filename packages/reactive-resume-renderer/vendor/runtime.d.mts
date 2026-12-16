/**
 * MIT License
 *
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

export const defaultResumeData: unknown
export function parseResumeData(input: unknown): unknown
export function configureFontReader(reader: (source: string, options: unknown) => Promise<Uint8Array>): void
export function createFontSubsetter(bytes: Uint8Array): Promise<unknown>
export function createFontPreparer(subsetter: unknown): (bytes: Uint8Array, text: string) => Promise<Uint8Array | string>
export function renderResume(engine: unknown, input: unknown): Promise<{
  pdf: Uint8Array
  pageMap: unknown
  layout: unknown
  warnings: string[]
  missingFonts: string[]
}>
export function assertPdfFonts(result: { missingFonts: string[] }, mirror?: string): void
export function lostCharacters(warnings: readonly string[]): string[] | null
export function resumeFontRequests(input: unknown): Array<{
  family: string
  weight: number
  italic: boolean
  src: string
}>
