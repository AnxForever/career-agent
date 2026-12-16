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

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TEMPLATE_DIR = join(ROOT, 'templates')
const LIST_KEYS = [
  'education',
  'work',
  'projects',
  'skills',
  'awards',
  'certificates',
  'languages',
]

function parseArgs(argv) {
  const args = { data: '', template: '', out: '', accent: '', list: false }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const next = () => argv[++i] ?? ''

    if (arg === '--data' || arg === '-d') args.data = next()
    else if (arg === '--template' || arg === '-t') args.template = next()
    else if (arg === '--out' || arg === '-o') args.out = next()
    else if (arg === '--accent') args.accent = next()
    else if (arg === '--list') args.list = true
    else if (arg === '--help' || arg === '-h') args.help = true
    else throw new Error(`未知参数：${arg}`)
  }

  return args
}

function usage() {
  return `用法：
  node scripts/render.mjs --data resume.json --template jake-single --out resume.html

参数：
  -d, --data       resume.json 路径
  -t, --template   模板 id，默认取 templates/index.json 的 default
  -o, --out        输出 HTML 路径，默认 resume.html
      --accent     覆盖主题色，如 #1f3a5f
      --list       列出所有模板
  -h, --help       显示帮助`
}

function loadJson(file) {
  const text = readFileSync(file, 'utf8').replace(/^﻿/, '')
  return JSON.parse(text)
}

function toUrl(value) {
  if (!value) return ''
  const raw = String(value).trim()
  if (/^(https?:|mailto:)/i.test(raw)) return raw
  return `https://${raw.replace(/^\/+/, '')}`
}

function normalize(input) {
  const data = structuredClone(input)
  data.basics = data.basics ?? {}

  const basics = data.basics
  basics.name = basics.name ?? '未命名'
  basics.githubUrl = toUrl(basics.github)
  basics.websiteUrl = toUrl(basics.url)

  for (const key of LIST_KEYS) {
    if (!Array.isArray(data[key])) data[key] = []
  }

  for (const key of ['education', 'work', 'projects']) {
    for (const item of data[key]) {
      item.start = item.start ?? item.startDate ?? ''
      item.end = item.end ?? item.endDate ?? ''
      if (!item.end) item.end = '至今'
      if (!Array.isArray(item.highlights)) item.highlights = []
      if (!Array.isArray(item.keywords)) item.keywords = []
    }
  }

  for (const group of data.skills) {
    if (!Array.isArray(group.keywords)) group.keywords = []
  }

  return data
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function lookup(path, context, root) {
  if (path === '.') return context

  const walk = (start) => {
    let current = start
    for (const key of path.split('.')) {
      if (current === null || current === undefined) return undefined
      current = current[key]
    }
    return current
  }

  const local = walk(context)
  return local === undefined ? walk(root) : local
}

function isTruthy(value) {
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'string') return value.trim().length > 0
  return Boolean(value)
}

const TOKEN_RE =
  /\{\{\{\s*([^{}]+?)\s*\}\}\}|\{\{\s*([^{}]+?)\s*\}\}/g

function parse(template) {
  const root = { type: 'root', children: [] }
  const stack = [root]
  let cursor = 0

  const pushText = (text) => {
    if (text) stack[stack.length - 1].children.push({ type: 'text', value: text })
  }

  for (const match of template.matchAll(TOKEN_RE)) {
    pushText(template.slice(cursor, match.index))
    cursor = match.index + match[0].length

    const isRaw = match[1] !== undefined
    const inner = (match[1] ?? match[2]).trim()
    const current = stack[stack.length - 1]

    if (inner.startsWith('#each ')) {
      const node = { type: 'each', key: inner.slice(6).trim(), children: [] }
      current.children.push(node)
      stack.push(node)
    } else if (inner.startsWith('#section ')) {
      const node = {
        type: 'section',
        key: inner.slice(9).trim(),
        children: [],
      }
      current.children.push(node)
      stack.push(node)
    } else if (inner.startsWith('^')) {
      const node = { type: 'inverted', key: inner.slice(1).trim(), children: [] }
      current.children.push(node)
      stack.push(node)
    } else if (inner.startsWith('/')) {
      if (stack.length === 1) throw new Error(`多余的闭合标签：{{${inner}}}`)
      stack.pop()
    } else {
      current.children.push({ type: 'var', key: inner, raw: isRaw })
    }
  }

  pushText(template.slice(cursor))

  if (stack.length !== 1) {
    throw new Error('模板里有未闭合的 {{#each}} 或 {{#section}}')
  }

  return root
}

function renderNodes(nodes, context, root) {
  let out = ''

  for (const node of nodes) {
    if (node.type === 'text') {
      out += node.value
      continue
    }

    if (node.type === 'var') {
      const value = lookup(node.key, context, root)
      if (value === undefined || value === null) continue
      out += node.raw ? String(value) : escapeHtml(value)
      continue
    }

    const value = lookup(node.key, context, root)

    if (node.type === 'each') {
      if (!Array.isArray(value)) continue
      for (const item of value) {
        out += renderNodes(node.children, item, root)
      }
    } else if (node.type === 'section') {
      if (isTruthy(value)) out += renderNodes(node.children, context, root)
    } else if (node.type === 'inverted') {
      if (!isTruthy(value)) out += renderNodes(node.children, context, root)
    }
  }

  return out
}

function loadTemplate(id) {
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error(`模板 id 不合法：${id}`)

  const dir = join(TEMPLATE_DIR, id)
  if (!existsSync(dir)) throw new Error(`找不到模板：${id}`)

  const metaPath = join(dir, 'meta.json')
  const meta = existsSync(metaPath) ? loadJson(metaPath) : {}

  return {
    id,
    dir,
    meta,
    html: readFileSync(join(dir, 'index.html'), 'utf8'),
    css: readFileSync(join(dir, 'styles.css'), 'utf8'),
  }
}

function inlineStyles(html, css, accent) {
  const override = accent ? `:root { --accent: ${accent}; }\n` : ''
  const style = `<style>\n${override}${css}\n</style>`
  if (html.includes('<!-- STYLE -->')) {
    return html.replace('<!-- STYLE -->', style)
  }
  return html.replace('</head>', `${style}\n  </head>`)
}

function main() {
  const args = parseArgs(process.argv.slice(2))

  if (args.help) {
    console.log(usage())
    return
  }

  const index = loadJson(join(TEMPLATE_DIR, 'index.json'))

  if (args.list) {
    for (const template of index.templates) {
      console.log(
        `${template.id.padEnd(16)} ${template.name}  —  ${template.description}`
      )
    }
    return
  }

  if (!args.data) throw new Error('缺少 --data（resume.json 路径）')

  const templateId = args.template || index.default
  const template = loadTemplate(templateId)
  const data = normalize(loadJson(args.data))
  const rendered = renderNodes(parse(template.html).children, data, data)
  const html = inlineStyles(rendered, template.css, args.accent)
  const outPath = resolve(args.out || 'resume.html')

  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, html, 'utf8')

  const leftover = html.includes('{{')
  console.log(`模板：${templateId}（${template.meta.name ?? ''}）`)
  console.log(`输出：${outPath}`)
  if (leftover) {
    console.warn('警告：输出里仍有未替换的 {{ }}，检查字段名与模板语法')
  }
  if (!data.basics.email && !data.basics.phone) {
    console.warn('警告：basics 里没有邮箱和电话')
  }
}

try {
  main()
} catch (error) {
  console.error(`渲染失败：${error.message}`)
  process.exit(1)
}
