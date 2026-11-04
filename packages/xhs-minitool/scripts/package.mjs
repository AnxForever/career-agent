import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { dirname, extname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateRawSync } from 'node:zlib'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const src = join(root, 'src')
const zipPath = join(root, 'resume-checkup.zip')

const ALLOWED_EXTENSIONS = new Set([
  '.html',
  '.css',
  '.js',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.woff',
  '.woff2',
  '.json',
])

const FORBIDDEN_PATH_PARTS = [
  'node_modules/',
  '.git/',
  '.DS_Store',
  '.map',
  'vite.config.',
  'webpack.config.',
  'tsup.config.',
]

function fail(message) {
  console.error(`\n✗ ${message}`)
  process.exit(1)
}

function warn(message) {
  console.warn(`⚠ ${message}`)
}

function walk(dir) {
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const absolute = join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...walk(absolute))
    } else if (entry.isFile()) {
      files.push({
        name: relative(dist, absolute).split('\\').join('/'),
        data: readFileSync(absolute),
      })
    }
  }
  return files
}

function createZip(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0
  const now = new Date()
  const dosTime =
    ((now.getHours() << 11) |
      (now.getMinutes() << 5) |
      (now.getSeconds() >> 1)) &
    0xffff
  const dosDate =
    (((now.getFullYear() - 1980) << 9) |
      ((now.getMonth() + 1) << 5) |
      now.getDate()) &
    0xffff

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const data = entry.data
    const compressed = deflateRawSync(data)
    const crc = crc32(data) >>> 0

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt16LE(dosTime, 10)
    local.writeUInt16LE(dosDate, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)

    localParts.push(local, name, compressed)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt16LE(dosTime, 12)
    central.writeUInt16LE(dosDate, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)

    centralParts.push(central, name)
    offset += local.length + name.length + compressed.length
  }

  const centralOffset = offset
  const centralBuffer = Buffer.concat(centralParts)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralBuffer.length, 12)
  end.writeUInt32LE(centralOffset, 16)
  end.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralBuffer, end])
}

mkdirSync(dist, { recursive: true })
cpSync(join(root, 'index.html'), join(dist, 'index.html'))
cpSync(join(src, 'styles.css'), join(dist, 'styles.css'))

if (!existsSync(join(dist, 'assets', 'app.js'))) {
  fail('dist/assets/app.js is missing; run tsup first')
}

const files = walk(dist).sort((a, b) => a.name.localeCompare(b.name))

for (const file of files) {
  const extension = extname(file.name).toLowerCase()
  if (!ALLOWED_EXTENSIONS.has(extension)) {
    fail(`unsupported file type in package: ${file.name}`)
  }
  if (extension === '.html' && file.name !== 'index.html') {
    fail(`only one HTML entry is allowed: ${file.name}`)
  }
  for (const part of FORBIDDEN_PATH_PARTS) {
    if (file.name.includes(part)) {
      fail(`forbidden file in package: ${file.name}`)
    }
  }
}

if (!files.some((file) => file.name === 'index.html')) {
  fail('index.html must be at the zip root')
}

const html = readFileSync(join(dist, 'index.html'), 'utf8')
if (/<script(?![^>]*\bsrc=)/i.test(html)) {
  fail('index.html contains an inline <script>; CSP forbids it')
}
if (/type=["']module["']/i.test(html)) {
  fail('index.html uses type="module"; the container expects a classic script')
}
if (/https?:\/\//i.test(html)) {
  fail('index.html references an external URL')
}
if (/<base\b/i.test(html)) {
  fail('index.html uses <base>; relative paths only')
}
if (/\son[a-z]+\s*=/i.test(html)) {
  fail('index.html contains an inline event handler')
}

const jsFile = files.find((file) => file.name.endsWith('.js'))
if (jsFile) {
  const code = jsFile.data.toString('utf8')
  const banned = [
    [/\bfetch\s*\(/, 'fetch('],
    [/\bXMLHttpRequest\b/, 'XMLHttpRequest'],
    [/\bWebSocket\b/, 'WebSocket'],
    [/\beval\s*\(/, 'eval('],
    [/\bnew Function\b/, 'new Function'],
  ]
  for (const [pattern, label] of banned) {
    if (pattern.test(code)) {
      warn(`bundle references ${label}; verify it cannot run at runtime`)
    }
  }
}

const uncompressed = files.reduce((sum, file) => sum + file.data.length, 0)
if (uncompressed > 30 * 1024 * 1024) {
  fail('uncompressed package exceeds 30MB')
}

const zip = createZip(files)
if (zip.length > 10 * 1024 * 1024) {
  fail('zip exceeds the 10MB platform limit')
}
if (zip.length > 2 * 1024 * 1024) {
  warn('zip is larger than the 2MB recommendation')
}

if (process.argv.includes('--zip')) {
  writeFileSync(zipPath, zip)
}

const sizeKb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`
console.log(`\n✓ dist ready: ${files.length} files, ${sizeKb(uncompressed)}`)
console.log(`✓ staged files: ${files.map((file) => file.name).join(', ')}`)
if (process.argv.includes('--zip')) {
  console.log(`✓ ${relative(process.cwd(), zipPath)}: ${sizeKb(zip.length)}`)
}
