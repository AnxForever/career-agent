/** Rebuild fixed Reactive Resume templates and the explicit font patch inside a new D-drive workspace. */
import fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const packageRoot = fileURLToPath(new URL('../', import.meta.url))
const provenanceRoot = path.join(packageRoot, 'provenance')
const templatesRoot = path.join(provenanceRoot, 'build')
const repository = 'https://github.com/reactive-resume/reactive-resume.git'
const commit = 'e09a4a8a8a78f8499f929733b65ff5bbb613ef31'
const packageNames = ['pdf', 'schema', 'fonts', 'utils', 'resume']
const args = process.argv.slice(2)
const option = (name) => {
  const index = args.indexOf(name)
  if (index < 0) return undefined
  const value = args[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`)
  return value
}
const write = args.includes('--write')
const defaultBase = process.platform === 'win32' ? 'D:\\codex-work\\_tmp' : '/mnt/d/codex-work/_tmp'
const taskRoot = path.resolve(option('--workdir') ?? path.join(defaultBase, `rr-vendor-${Date.now()}-${process.pid}`))
const pnpmCliOption = option('--pnpm-cli')
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')
const isD = (value) => process.platform === 'win32' ? /^D:\\/i.test(value) : value.startsWith('/mnt/d/')

async function requireD(value) {
  const absolute = path.resolve(value)
  if (!isD(absolute)) throw new Error(`D-drive task path required: ${absolute}`)
  let ancestor = absolute
  while (!existsSync(ancestor)) {
    const parent = path.dirname(ancestor)
    if (parent === ancestor) throw new Error(`D-drive ancestor unavailable: ${absolute}`)
    ancestor = parent
  }
  const resolved = await fs.realpath(ancestor)
  if (!isD(resolved)) throw new Error(`Path redirects outside D: ${absolute} -> ${resolved}`)
  return absolute
}

await requireD(packageRoot)
await requireD(taskRoot)
if (existsSync(taskRoot) && (await fs.readdir(taskRoot)).length) {
  throw new Error(`Rebuild workdir must be new or empty: ${taskRoot}`)
}
await fs.mkdir(taskRoot, { recursive: true })
await requireD(taskRoot)
const cache = path.join(taskRoot, 'cache')
const temporary = path.join(taskRoot, 'tmp')
for (const directory of [cache, temporary]) await fs.mkdir(directory, { recursive: true })
const env = { ...process.env }
const controlled = new Set(['temp', 'tmp', 'tmpdir', 'xdg_cache_home', 'npm_config_cache', 'npm_config_userconfig', 'corepack_home', 'pnpm_store_path'])
for (const name of Object.keys(env)) if (controlled.has(name.toLowerCase())) delete env[name]
Object.assign(env, {
  TEMP: temporary, TMP: temporary, TMPDIR: temporary,
  XDG_CACHE_HOME: cache, NPM_CONFIG_CACHE: path.join(cache, 'npm'),
  NPM_CONFIG_USERCONFIG: path.join(taskRoot, 'npmrc'),
  COREPACK_HOME: path.join(cache, 'corepack'), COREPACK_ENABLE_PROJECT_SPEC: '0',
  PNPM_STORE_PATH: path.join(cache, 'pnpm-store'), GIT_TERMINAL_PROMPT: '0',
  PYTHONDONTWRITEBYTECODE: '1',
})
await fs.writeFile(env.NPM_CONFIG_USERCONFIG, 'audit=false\nfund=false\n')
const run = (executable, parameters, cwd = taskRoot) => {
  const result = spawnSync(executable, parameters, { cwd, env, stdio: 'inherit', shell: false })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${path.basename(executable)} exited with ${result.status}`)
}

const upstream = path.join(taskRoot, 'upstream')
run('git', ['init', upstream])
run('git', ['-C', upstream, 'config', 'core.autocrlf', 'false'])
run('git', ['-C', upstream, 'config', 'core.longpaths', 'true'])
run('git', ['-C', upstream, 'remote', 'add', 'origin', repository])
run('git', ['-C', upstream, 'sparse-checkout', 'init', '--cone'])
run('git', ['-C', upstream, 'sparse-checkout', 'set', ...packageNames.map((name) => `packages/${name}`)])
run('git', ['-C', upstream, 'fetch', '--depth=1', '--filter=blob:none', 'origin', commit])
run('git', ['-C', upstream, 'checkout', '--detach', 'FETCH_HEAD'])
const sourceManifest = JSON.parse(await fs.readFile(path.join(provenanceRoot, 'source-manifest.json'), 'utf8'))
if (sourceManifest.commit !== commit) throw new Error('Source manifest commit differs from the build pin')
for (const entry of sourceManifest.files) {
  const filename = path.join(upstream, entry.path)
  if ((await fs.lstat(filename)).isSymbolicLink()) throw new Error(`Source symlink refused: ${entry.path}`)
  const bytes = await fs.readFile(filename)
  if (sha256(bytes) !== entry.sha256) throw new Error(`Unmodified Git blob check failed: ${entry.path}`)
}
console.log(`Verified ${sourceManifest.files.length} untouched source files against raw Git blob SHA-256`)

await fs.copyFile(path.join(templatesRoot, 'prepare-runtime.cjs'), path.join(taskRoot, 'prepare-runtime.cjs'))
await fs.cp(path.join(templatesRoot, 'patches'), path.join(taskRoot, 'patches'), { recursive: true })
run(process.execPath, [path.join(taskRoot, 'prepare-runtime.cjs')])
const runtime = path.join(taskRoot, 'runtime')
for (const name of ['entry.ts', 'build.mjs', 'provenance.mjs', 'pnpm-lock.yaml']) {
  await fs.copyFile(path.join(templatesRoot, name), path.join(runtime, name))
}
const runtimeManifestPath = path.join(runtime, 'package.json')
const runtimeManifest = JSON.parse(await fs.readFile(runtimeManifestPath, 'utf8'))
runtimeManifest.dependencies['@formepdf/core'] = '0.31.0'
runtimeManifest.dependencies.harfbuzzjs = '1.6.4'
await fs.writeFile(runtimeManifestPath, `${JSON.stringify(runtimeManifest, null, 2)}\n`)

let pnpmCli = pnpmCliOption && path.resolve(pnpmCliOption)
if (!pnpmCli) {
  const npmCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
  if (!existsSync(npmCli)) throw new Error('npm CLI not found beside Node; supply --pnpm-cli with an existing pnpm.cjs path')
  const bootstrap = path.join(cache, 'pnpm-bootstrap')
  await fs.mkdir(bootstrap, { recursive: true })
  await fs.writeFile(path.join(bootstrap, 'package.json'), '{"name":"rr-vendor-build-tool","version":"0.0.0","private":true}\n')
  run(process.execPath, [npmCli, 'install', '--prefix', bootstrap, '--no-save', '--package-lock=false', '--ignore-scripts', 'pnpm@10.12.3'])
  pnpmCli = path.join(bootstrap, 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')
}
run(process.execPath, [pnpmCli, '--dir', runtime, 'install', '--frozen-lockfile', '--ignore-scripts', '--store-dir', env.PNPM_STORE_PATH])

const licenses = path.join(taskRoot, 'licenses')
await fs.mkdir(licenses, { recursive: true })
const officialLicenses = [
  { file: 'formepdf-v0.31.0-MIT.txt', url: 'https://raw.githubusercontent.com/formepdf/forme/a46ef40dda421ea51dc7770ee102f82b23d22cc9/LICENSE', sha256: '5ef5899f4d13492e13ae42ce4e086e0847788eaf33c9f3db30817d0443d7e527' },
  { file: 'uiw-react-color-v2.10.3-MIT.txt', url: 'https://raw.githubusercontent.com/uiwjs/react-color/89fa80e9bdd3bddd24ba1c002f585660d8cb6c53/LICENSE', sha256: 'fd1f049b3bb5cbaf5143516b72dbc6805cd30cca0cda94edb37160e37662fd17' },
]
for (const license of officialLicenses) {
  const response = await fetch(license.url, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`Official license HTTP ${response.status}: ${license.url}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (sha256(bytes) !== license.sha256) throw new Error(`Official license hash mismatch: ${license.file}`)
  await fs.writeFile(path.join(licenses, license.file), bytes)
}
run(process.execPath, ['build.mjs'], runtime)
run(process.execPath, ['provenance.mjs'], runtime)
run(process.execPath, ['--input-type=module', '-e', "const m=await import('./dist/index.mjs');if(!m.parseResumeData(m.defaultResumeData))throw new Error('Schema/import check failed');console.log('Node runtime import and schema check passed')"], runtime)

const distribution = path.join(taskRoot, 'distribution')
await fs.mkdir(distribution)
const dist = path.join(runtime, 'dist')
const originalCode = await fs.readFile(path.join(dist, 'index.mjs'), 'utf8')
const oldReference = 'please see index.mjs.LEGAL.txt'
if (!originalCode.includes(oldReference)) throw new Error('Expected linked legal notice absent')
await fs.writeFile(path.join(distribution, 'runtime.mjs'), originalCode.replace(oldReference, 'please see runtime.mjs.LEGAL.txt'))
for (const [source, destination] of [
  [path.join(dist, 'index.mjs.LEGAL.txt'), 'runtime.mjs.LEGAL.txt'],
  [path.join(dist, 'THIRD_PARTY_LICENSES.txt'), 'THIRD_PARTY_LICENSES.txt'],
  [path.join(runtime, 'LICENSE.upstream'), 'LICENSE.reactive-resume'],
]) await fs.copyFile(source, path.join(distribution, destination))
const manifest = JSON.parse(await fs.readFile(path.join(dist, 'provenance.json'), 'utf8'))
manifest.sourceBundleSha256 = manifest.outputs.find((entry) => entry.path === 'index.mjs').sha256
manifest.distributionChanges = ['Output renamed index.mjs to runtime.mjs; linked legal comment renamed to runtime.mjs.LEGAL.txt. No template source changes. The narrow font normalization patch is recorded in sourcePatches.']
manifest.sourceByteConvention = 'Raw Git blob bytes; core.autocrlf=false; all copied source SHA-256 verified before installation.'
manifest.outputs = await Promise.all(['runtime.mjs', 'runtime.mjs.LEGAL.txt', 'THIRD_PARTY_LICENSES.txt', 'LICENSE.reactive-resume'].map(async (name) => {
  const bytes = await fs.readFile(path.join(distribution, name))
  return { path: `vendor/${name}`, bytes: bytes.length, sha256: sha256(bytes) }
}))

if (write) {
  await requireD(path.join(packageRoot, 'vendor'))
  await requireD(provenanceRoot)
  for (const entry of manifest.outputs) await fs.copyFile(path.join(distribution, path.basename(entry.path)), path.join(packageRoot, entry.path))
  await fs.writeFile(path.join(provenanceRoot, 'vendor-provenance.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  await fs.copyFile(path.join(dist, 'metafile.json'), path.join(provenanceRoot, 'metafile.json'))
  console.log('Replaced only vendor files and generated vendor provenance')
} else {
  for (const entry of manifest.outputs) {
    const current = await fs.readFile(path.join(packageRoot, entry.path))
    if (sha256(current) !== entry.sha256) throw new Error(`Rebuild differs: ${entry.path}; inspect ${distribution} before using --write`)
  }
  console.log('All four vendor artifact hashes match; product files were not modified')
}
console.log(JSON.stringify({ commit, taskRoot, outputs: manifest.outputs }, null, 2))
