/**
 * MIT License
 *
 * Copyright (c) 2023–Present PPResume (https://ppresume.com)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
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

type BridgeCallback = (result: unknown) => void

interface BridgeOptions {
  [key: string]: unknown
  success?: BridgeCallback
  fail?: BridgeCallback
}

type BridgeFunction = (options: BridgeOptions) => unknown

interface MiniToolApi {
  writeTempFile?: BridgeFunction
  saveImageToPhotosAlbum?: BridgeFunction
  followAuthor?: BridgeFunction
  postNote?: BridgeFunction
  [key: string]: unknown
}

interface XhsWindow {
  xhs?: {
    miniTool?: MiniToolApi
  }
}

function getMiniTool(): MiniToolApi | undefined {
  return (window as unknown as XhsWindow).xhs?.miniTool
}

export function isMiniTool(): boolean {
  return Boolean(getMiniTool())
}

export function hasMiniToolApi(name: string): boolean {
  const api = getMiniTool()
  return Boolean(api && typeof api[name] === 'function')
}

function callBridge(
  fn: BridgeFunction,
  options: BridgeOptions = {}
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (callback: () => void): void => {
      if (settled) {
        return
      }
      settled = true
      callback()
    }

    const timer = window.setTimeout(() => {
      finish(() => reject(new Error('bridge-timeout')))
    }, 6000)

    try {
      const result = fn({
        ...options,
        success: (value: unknown) => {
          window.clearTimeout(timer)
          finish(() => resolve(value))
        },
        fail: (value: unknown) => {
          window.clearTimeout(timer)
          finish(() => reject(value))
        },
      })
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        ;(result as Promise<unknown>).then(
          (value) => {
            window.clearTimeout(timer)
            finish(() => resolve(value))
          },
          (error) => {
            window.clearTimeout(timer)
            finish(() => reject(error))
          }
        )
      }
    } catch (error) {
      window.clearTimeout(timer)
      finish(() => reject(error))
    }
  })
}

function filePathOf(result: unknown): string | undefined {
  if (!result || typeof result !== 'object') {
    return undefined
  }
  const record = result as Record<string, unknown>
  const path = record.filePath ?? record.tempFilePath ?? record.path
  return typeof path === 'string' && path.length > 0 ? path : undefined
}

/**
 * Save a PNG data URL to the album. The documented flow is:
 * canvas -> base64 -> writeTempFile -> saveImageToPhotosAlbum({ filePath }).
 */
export async function saveImageToAlbum(base64: string): Promise<boolean> {
  const api = getMiniTool()
  if (!api || typeof api.saveImageToPhotosAlbum !== 'function') {
    return false
  }

  let filePath: string | undefined
  if (typeof api.writeTempFile === 'function') {
    try {
      const temp = await callBridge(api.writeTempFile, { base64 })
      filePath = filePathOf(temp)
    } catch {
      filePath = undefined
    }
  }

  try {
    await callBridge(
      api.saveImageToPhotosAlbum,
      filePath ? { filePath } : { base64 }
    )
    return true
  } catch {
    return false
  }
}

export async function followAuthor(): Promise<boolean> {
  const api = getMiniTool()
  if (!api || typeof api.followAuthor !== 'function') {
    return false
  }
  try {
    await callBridge(api.followAuthor, {})
    return true
  } catch {
    return false
  }
}
