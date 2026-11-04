import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const port = Number(process.env.PORT || 4173)

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
}

const server = createServer((request, response) => {
  const url = decodeURIComponent((request.url || '/').split('?')[0] || '/')
  const safe = normalize(url).replace(/^(\.\.[/\\])+/, '')
  let file = join(dist, safe === '/' ? 'index.html' : safe)

  if (!existsSync(file) || statSync(file).isDirectory()) {
    file = join(dist, 'index.html')
  }

  try {
    const body = readFileSync(file)
    response.writeHead(200, {
      'Content-Type':
        CONTENT_TYPES[extname(file).toLowerCase()] ||
        'application/octet-stream',
      'Cache-Control': 'no-store',
    })
    response.end(body)
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    response.end('Not found')
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log(`Preview: http://127.0.0.1:${port}`)
})
