#!/usr/bin/env node
/**
 * MIT License
 *
 * Copyright (c) 2026 AnxForever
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

import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

function parseArgs(argv) {
  const args = { html: '', out: '', chrome: '' }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const next = () => argv[++i] ?? ''

    if (arg === '--html') args.html = next()
    else if (arg === '--out' || arg === '-o') args.out = next()
    else if (arg === '--chrome') args.chrome = next()
    else if (arg === '--help' || arg === '-h') args.help = true
    else throw new Error(`未知参数：${arg}`)
  }

  return args
}

function usage() {
  return `用法：
  node scripts/export-pdf.mjs --html resume.html --out resume.pdf

参数：
      --html    已渲染的 HTML 路径
  -o, --out     PDF 输出路径，默认与 HTML 同名
      --chrome  Chrome/Edge 可执行文件路径
  -h, --help    显示帮助

需要本机有 Playwright 或 Chrome/Edge。都没有时会打印手动打印步骤。`
}

function findChrome() {
  const candidates =
    process.platform === 'win32'
      ? [
          'C:/Program Files/Google/Chrome/Application/chrome.exe',
          'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
          'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
          'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          ]
        : [
            '/usr/bin/google-chrome',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
          ]

  return candidates.find((candidate) => existsSync(candidate)) ?? ''
}

async function loadEngine() {
  for (const name of ['playwright', 'playwright-core']) {
    try {
      const mod = await import(name)
      return { name, mod }
    } catch {
      // 没装就试下一个
    }
  }
  return null
}

function printManualSteps(htmlPath) {
  console.log(`没有找到 Playwright 或 Chrome，改用浏览器打印：`)
  console.log(`  1. 打开 ${htmlPath}`)
  console.log('  2. Ctrl/Cmd + P')
  console.log('  3. 纸张 A4，边距「无」，勾选「背景图形」')
  console.log('  4. 关闭页眉页脚，保存为 PDF')
}

function printWithChrome(chromePath, htmlPath, outPath) {
  const result = spawnSync(
    chromePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--no-pdf-header-footer',
      '--print-to-pdf-no-header',
      `--print-to-pdf=${outPath}`,
      pathToFileURL(htmlPath).href,
    ],
    { stdio: 'pipe', windowsHide: true, encoding: 'utf8' }
  )

  if (result.error) throw result.error
  if (result.status !== 0) {
    const detail = (result.stderr ?? '').trim().slice(-500)
    throw new Error(
      `Chrome 退出码 ${result.status ?? '未知'}${detail ? `：${detail}` : ''}`
    )
  }
  if (!existsSync(outPath)) throw new Error('Chrome 没有生成 PDF')
}

async function main() {
  const args = parseArgs(process.argv.slice(2))

  if (args.help) {
    console.log(usage())
    return
  }

  if (!args.html) throw new Error('缺少 --html（已渲染的 HTML 路径）')

  const htmlPath = resolve(args.html)
  if (!existsSync(htmlPath)) throw new Error(`找不到文件：${htmlPath}`)

  const outPath = resolve(
    args.out || htmlPath.replace(/\.html?$/i, '') + '.pdf'
  )

  const executablePath = args.chrome || process.env.CHROME_PATH || findChrome()
  const engine = await loadEngine()

  if (!engine) {
    if (!executablePath) {
      printManualSteps(htmlPath)
      return
    }

    try {
      printWithChrome(executablePath, htmlPath, outPath)
      console.log(`PDF：${outPath}`)
      console.log('说明：Chrome 命令行导出不做溢出检测，请打开 PDF 检查页数。')
    } catch (error) {
      console.log(`Chrome 导出失败：${error.message}`)
      printManualSteps(htmlPath)
    }
    return
  }

  let browser
  try {
    browser = await engine.mod.chromium.launch(
      executablePath ? { executablePath } : {}
    )
  } catch (error) {
    console.log(`Playwright 启动失败：${error.message}`)
    printManualSteps(htmlPath)
    return
  }

  try {
    const page = await browser.newPage()
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' })

    const fit = await page.evaluate(() => {
      const el = document.querySelector('.page')
      if (!el) return null
      return { mm: el.getBoundingClientRect().height / (96 / 25.4) }
    })

    await page.pdf({
      path: outPath,
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: '0', right: '0', bottom: '0', left: '0' },
    })

    console.log(`PDF：${outPath}`)
    if (fit && fit.mm > 298) {
      console.warn(
        `警告：内容约 ${fit.mm.toFixed(1)}mm，超出 A4 一页（297mm）。` +
          '建议删减 1–2 条 bullet，或换用更紧凑的模板。'
      )
    }
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error(`导出失败：${error.message}`)
  process.exit(1)
})
