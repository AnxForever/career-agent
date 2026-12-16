import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  access,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseEnv } from 'node:util'

export const RELEASE_SCHEMA_VERSION = 1
const REPOSITORY_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
)
const PRIVATE_PATH =
  /(^|\/)(?:\.env(?:\..*)?|\.data|\.smoke|\.git|secrets?)(?:\/|$)/i
const ROOT_PRIVATE_DIRECTORY =
  /^(?:data|logs|reports|backups?|artifacts|tmp)(?:\/|$)/i
const PRIVATE_EXTENSION = /\.(?:sqlite(?:-wal|-shm)?|db|pem|p12|key)$/i
const PERSONAL_FILE = /^baoanxin-resume.*\.ya?ml$/i

function fail(message) {
  throw new Error(message)
}

function safeRelativePath(value) {
  if (typeof value !== 'string' || !value || value.includes('\\')) return false
  if (
    path.posix.isAbsolute(value) ||
    value.split('/').some((part) => !part || part === '.' || part === '..')
  )
    return false
  return (
    !PRIVATE_PATH.test(value) &&
    !ROOT_PRIVATE_DIRECTORY.test(value) &&
    !PRIVATE_EXTENSION.test(value) &&
    !PERSONAL_FILE.test(path.posix.basename(value))
  )
}

function staysInside(parent, candidate) {
  const relative = path.relative(parent, candidate)
  return (
    relative === '' ||
    (!relative.startsWith('..') && !path.isAbsolute(relative))
  )
}

async function realTargetInside(root, linkPath, linkTarget) {
  const realRoot = await realpath(root)
  const lexicalTarget = path.resolve(path.dirname(linkPath), linkTarget)
  if (!staysInside(realRoot, lexicalTarget)) return false
  let ancestor = lexicalTarget
  let resolvedAncestor
  while (!resolvedAncestor) {
    try {
      resolvedAncestor = await realpath(ancestor)
    } catch {
      const parent = path.dirname(ancestor)
      if (parent === ancestor) return false
      ancestor = parent
    }
  }
  if (!staysInside(realRoot, resolvedAncestor)) return false
  const unresolvedSuffix = path.relative(ancestor, lexicalTarget)
  return staysInside(realRoot, path.resolve(resolvedAncestor, unresolvedSuffix))
}

async function walkFiles(root) {
  const result = []
  async function walk(directory, relative = '') {
    const entries = await readdir(directory, { withFileTypes: true })
    entries.sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      const name = relative ? `${relative}/${entry.name}` : entry.name
      if (!safeRelativePath(name))
        fail(`Release contains a private path: ${name.split('/').at(-1)}`)
      const absolutePath = path.join(directory, entry.name)
      if (entry.isSymbolicLink()) {
        const target = await readlink(absolutePath)
        if (
          path.isAbsolute(target) ||
          !(await realTargetInside(root, absolutePath, target))
        ) {
          fail(`Release symbolic link escapes its root: ${name}`)
        }
        result.push({
          absolutePath,
          kind: 'symlink',
          linkTarget: target,
          path: name,
          sizeBytes: Buffer.byteLength(target),
        })
      } else if (entry.isDirectory()) {
        await walk(absolutePath, name)
      } else if (entry.isFile()) {
        const info = await stat(absolutePath)
        result.push({
          absolutePath,
          kind: 'file',
          path: name,
          sizeBytes: info.size,
        })
      } else {
        fail(`Release contains an unsupported file type: ${name}`)
      }
    }
  }
  await walk(root)
  return result
}

async function digestFile(filename) {
  const hash = createHash('sha256')
  const data = await readFile(filename)
  hash.update(data)
  return hash.digest('hex')
}

async function findWebServer(webRoot) {
  const all = await walkFiles(webRoot)
  const candidates = all.filter(
    (file) =>
      path.posix.basename(file.path) === 'server.js' &&
      !file.path.split('/').includes('node_modules')
  )
  if (candidates.length !== 1 || candidates[0].kind !== 'file')
    fail(
      'Linux Next standalone output must contain exactly one application server.js.'
    )
  return candidates[0]
}

export async function rebaseStandaloneLinks(sourceRoot, destinationRoot) {
  const sourceBase = await realpath(sourceRoot)
  const destinationBase = await realpath(destinationRoot)
  async function walk(directory) {
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      const absolutePath = path.join(directory, entry.name)
      if (entry.isSymbolicLink()) {
        const linkRelative = path.relative(destinationBase, absolutePath)
        if (
          !linkRelative ||
          path.isAbsolute(linkRelative) ||
          linkRelative.split(path.sep).some((part) => part === '..')
        ) {
          fail('Next standalone link path is outside its copied bundle.')
        }
        const sourceLink = path.join(sourceBase, linkRelative)
        const sourceTarget = await readlink(sourceLink)
        if (!(await realTargetInside(sourceBase, sourceLink, sourceTarget)))
          fail('Next standalone link points outside its build output.')
        const lexicalTarget = path.resolve(
          path.dirname(sourceLink),
          sourceTarget
        )
        const targetInCopy = path.resolve(
          destinationBase,
          path.relative(sourceBase, lexicalTarget)
        )
        if (!staysInside(destinationBase, targetInCopy))
          fail('Next standalone link cannot be mapped into its copied bundle.')
        const relativeTarget = path.relative(
          path.dirname(absolutePath),
          targetInCopy
        )
        if (path.isAbsolute(relativeTarget) || !relativeTarget)
          fail('Next standalone link could not be made relative.')
        const target = await readlink(absolutePath)
        if (path.isAbsolute(target) || target !== relativeTarget) {
          await unlink(absolutePath)
          await symlink(relativeTarget, absolutePath)
        }
      } else if (entry.isDirectory()) {
        await walk(absolutePath)
      }
    }
  }
  await walk(destinationBase)
}

function sourceRevision() {
  const git = (args) =>
    execFileSync('git', args, {
      cwd: REPOSITORY_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  try {
    const head = git(['rev-parse', 'HEAD'])
    const trackedDiff = execFileSync(
      'git',
      ['diff', '--binary', 'HEAD', '--'],
      {
        cwd: REPOSITORY_ROOT,
        encoding: 'buffer',
        stdio: ['ignore', 'pipe', 'ignore'],
      }
    )
    const untracked = git(['ls-files', '--others', '--exclude-standard', '-z'])
      .split('\0')
      .filter(Boolean)
      .filter((name) =>
        /^(?:packages\/|scripts\/|deploy\/|docs\/|README(?:\.en)?\.md$|package\.json$|pnpm-lock\.yaml$)/.test(
          name
        )
      )
      .sort()
    const hash = createHash('sha256')
    hash.update(trackedDiff)
    for (const relative of untracked) {
      if (!safeRelativePath(relative)) continue
      const absolutePath = path.resolve(REPOSITORY_ROOT, relative)
      const buffer = execFileSync(
        'git',
        ['hash-object', '--no-filters', absolutePath],
        {
          cwd: REPOSITORY_ROOT,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        }
      )
      hash.update(relative)
      hash.update(buffer.trim())
    }
    const status = git(['status', '--porcelain=v1', '--untracked-files=no'])
    return {
      gitHead: head,
      trackedWorktreeDirty: status.length > 0,
      eligibleUntrackedSourceCount: untracked.filter(safeRelativePath).length,
      sourceChangeSha256: hash.digest('hex'),
    }
  } catch {
    fail(
      'A Git repository with a readable HEAD is required to identify the release source.'
    )
  }
}

function run(command, args, env = process.env) {
  const result = spawnSync(command, args, {
    cwd: REPOSITORY_ROOT,
    env,
    stdio: 'inherit',
    windowsHide: true,
  })
  if (result.error || result.status !== 0)
    fail(`${command} failed while preparing the public release.`)
}

function assertLinuxRuntime() {
  if (process.platform !== 'linux' || process.arch !== 'x64')
    fail(
      'Public release assembly requires Linux x64 so Next builds the Linux standalone target.'
    )
  if (Number(process.versions.node.split('.')[0]) !== 24)
    fail('Public release assembly requires the project Node.js 24 runtime.')
  for (const [command, args] of [
    ['bwrap', ['--version']],
    ['xelatex', ['--version']],
  ]) {
    const result = spawnSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    if (result.error || result.status !== 0)
      fail(`Required public runtime tool is unavailable: ${command}.`)
  }
}

async function assembleApi(target) {
  run('pnpm', ['--filter', '@yamlresume/resume-agent-api...', 'build'])
  run('pnpm', [
    '--filter',
    '@yamlresume/resume-agent-api',
    'deploy',
    '--prod',
    '--legacy',
    target,
  ])
  await access(path.join(target, 'dist/server.js'))
  await materializeApiWorkspaceLinks(target)
}

export async function materializeApiWorkspaceLinks(
  apiRoot,
  repositoryRoot = REPOSITORY_ROOT
) {
  const runtimeFilesByPackage = new Map([
    ['@yamlresume/core', ['package.json', 'dist']],
    ['@yamlresume/resume-agent', ['package.json', 'dist']],
    [
      '@yamlresume/reactive-resume-renderer',
      [
        'package.json',
        'dist',
        'vendor',
        'resources',
        'provenance',
        'LICENSE',
        'README.md',
      ],
    ],
  ])
  const apiBase = await realpath(apiRoot)
  const repositoryBase = await realpath(repositoryRoot)
  const packageDirectories = await readdir(
    path.join(repositoryRoot, 'packages'),
    {
      withFileTypes: true,
    }
  )
  const packageRoots = []
  for (const entry of packageDirectories) {
    if (!entry.isDirectory()) continue
    const packageRoot = path.join(repositoryRoot, 'packages', entry.name)
    try {
      const metadata = JSON.parse(
        await readFile(path.join(packageRoot, 'package.json'), 'utf8')
      )
      if (typeof metadata.name === 'string')
        packageRoots.push({ metadata, path: packageRoot })
    } catch {
      // Non-package workspace directories do not provide runtime packages.
    }
  }

  async function findWorkspacePackage(candidate) {
    let resolved
    try {
      resolved = await realpath(candidate)
    } catch {
      return undefined
    }
    for (const item of packageRoots) {
      if (
        resolved === item.path ||
        resolved.startsWith(`${item.path}${path.sep}`)
      ) {
        return item
      }
    }
    return undefined
  }

  async function validateRuntimeFiles(packageRoot, entries) {
    async function inspect(relative) {
      if (
        !safeRelativePath(relative) ||
        /(^|\/)(?:node_modules|tests?|__tests__|tmp|\.tmp)(\/|$)/i.test(
          relative
        )
      ) {
        fail(
          'API workspace runtime contains a private or unsupported runtime path.'
        )
      }
      const absolute = path.join(packageRoot, ...relative.split('/'))
      const info = await lstat(absolute).catch(() => undefined)
      if (!info)
        fail('API workspace runtime resources are missing or unavailable.')
      if (info.isSymbolicLink())
        fail('API workspace runtime may not contain symbolic or reparse links.')
      if (info.isDirectory()) {
        for (const name of await readdir(absolute))
          await inspect(`${relative}/${name}`)
      } else if (!info.isFile()) {
        fail('API workspace runtime contains an unsupported runtime path.')
      }
    }
    for (const relative of entries) await inspect(relative)
  }

  async function materializePackage(link, workspace) {
    const entries = runtimeFilesByPackage.get(workspace.metadata.name)
    if (!entries) fail('Unsupported API workspace runtime package.')
    const source = await realpath(workspace.path)
    if (!staysInside(repositoryBase, source))
      fail('API workspace runtime source escapes its repository.')
    // Verify every required tree before touching the original pnpm link.
    await validateRuntimeFiles(source, entries)
    const rendererEntries =
      workspace.metadata.name === '@yamlresume/reactive-resume-renderer'
        ? [
            'dist/index.js',
            'dist/worker.js',
            'vendor/runtime.mjs',
            'resources/fonts/manifest.json',
          ]
        : []
    await validateRuntimeFiles(source, rendererEntries)
    const parent = await realpath(path.dirname(link))
    if (!staysInside(apiBase, parent))
      fail('API workspace runtime destination escapes its release directory.')
    const staging = await mkdtemp(path.join(parent, '.workspace-runtime-'))
    const backup = `${staging}.original-link`
    try {
      for (const relative of entries) {
        await cp(path.join(source, relative), path.join(staging, relative), {
          recursive: true,
          dereference: false,
          force: false,
        })
      }
      // A link introduced while copying must also fail before replacement.
      await validateRuntimeFiles(staging, [...entries, ...rendererEntries])
      await rename(link, backup)
      try {
        await rename(staging, link)
      } catch (error) {
        await rename(backup, link)
        throw error
      }
      await unlink(backup)
    } finally {
      const remaining = await lstat(staging).catch(() => undefined)
      if (remaining) {
        if (!staysInside(apiBase, staging) || remaining.isSymbolicLink())
          fail('API workspace runtime staging cannot be safely removed.')
        await rm(staging, { recursive: true, force: true })
      }
    }
  }

  async function walk(directory) {
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      const absolutePath = path.join(directory, entry.name)
      if (entry.isSymbolicLink()) {
        const target = await readlink(absolutePath)
        const workspace = await findWorkspacePackage(
          path.resolve(path.dirname(absolutePath), target)
        )
        if (workspace) {
          await materializePackage(absolutePath, workspace)
          continue
        }
        const resolved = await realpath(absolutePath).catch(() => undefined)
        if (!resolved) {
          const candidate = path.resolve(path.dirname(absolutePath), target)
          if (!staysInside(await realpath(apiRoot), candidate))
            fail(
              'API deploy output contains an unresolved external dependency link.'
            )
          continue
        }
        if (!staysInside(await realpath(apiRoot), resolved))
          fail(
            'API deploy output depends on a path outside its release directory.'
          )
      } else if (entry.isDirectory()) {
        await walk(absolutePath)
      }
    }
  }

  await walk(apiRoot)
}

async function assembleWeb(target) {
  const webPackage = path.join(REPOSITORY_ROOT, 'packages/agent-web')
  const standalone = path.join(webPackage, '.next/standalone')
  const sourceStatic = path.join(webPackage, '.next/static')
  const sourcePublic = path.join(webPackage, 'public')
  const buildEnvironment = {
    ...process.env,
    NODE_ENV: 'production',
    NEXT_PUBLIC_AGENT_API_BASE_URL: '',
    AGENT_API_INTERNAL_URL: 'http://127.0.0.1:8789',
    NEXT_TELEMETRY_DISABLED: '1',
  }
  run('pnpm', ['--filter', '@yamlresume/agent-web', 'build'], buildEnvironment)
  const server = await findWebServer(standalone)
  const expectedServerPath = 'packages/agent-web/server.js'
  if (server.path !== expectedServerPath)
    fail(`Unexpected Next standalone entrypoint: ${server.path}`)
  const standaloneCopy = path.join(target, 'standalone')
  await cp(standalone, standaloneCopy, { recursive: true, dereference: false })
  await rebaseStandaloneLinks(standalone, standaloneCopy)
  const relativeServerDirectory = path.posix.dirname(server.path)
  const appDirectory =
    relativeServerDirectory === '.'
      ? standaloneCopy
      : path.join(standaloneCopy, ...relativeServerDirectory.split('/'))
  if (await isDirectory(sourcePublic))
    await cp(sourcePublic, path.join(appDirectory, 'public'), {
      recursive: true,
      dereference: false,
      force: false,
    })
  await cp(sourceStatic, path.join(appDirectory, '.next/static'), {
    recursive: true,
    dereference: false,
    force: false,
  })
}

async function isDirectory(directory) {
  try {
    return (await lstat(directory)).isDirectory()
  } catch {
    return false
  }
}

async function createManifest(staging) {
  const files = await walkFiles(staging)
  const webServer = await findWebServer(path.join(staging, 'web/standalone'))
  const webServerEntry = `web/standalone/${webServer.path}`
  for (const relative of [
    'api/dist/server.js',
    'api/package.json',
    webServerEntry,
  ]) {
    if (!files.some((file) => file.path === relative))
      fail(`Release is missing a required runtime entrypoint: ${relative}`)
  }
  const source = sourceRevision()
  const manifest = {
    schemaVersion: RELEASE_SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    platform: 'linux-x64',
    nodeMajor: Number(process.versions.node.split('.')[0]),
    pnpmVersion: execFileSync('pnpm', ['--version'], {
      cwd: REPOSITORY_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim(),
    source,
    publicProfile: 'invitation-only shared-provider beta',
    runtimeEntries: {
      apiServer: 'api/dist/server.js',
      webServer: webServerEntry,
    },
    files: await Promise.all(
      files.map(
        async ({
          absolutePath,
          kind,
          linkTarget,
          path: relative,
          sizeBytes,
        }) => ({
          ...(kind === 'symlink' ? { linkTarget } : {}),
          kind,
          path: relative,
          sizeBytes,
          sha256:
            kind === 'symlink'
              ? createHash('sha256').update(linkTarget).digest('hex')
              : await digestFile(absolutePath),
        })
      )
    ),
  }
  await writeFile(
    path.join(staging, 'release-manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    { flag: 'wx', mode: 0o600 }
  )
  return manifest
}

export async function validateReleaseDirectory(releaseDirectory) {
  const releaseRoot = path.resolve(releaseDirectory)
  const rootInfo = await lstat(releaseRoot).catch(() => undefined)
  if (!rootInfo?.isDirectory() || rootInfo.isSymbolicLink())
    fail('Release path must be an existing regular directory.')
  const manifestPath = path.join(releaseRoot, 'release-manifest.json')
  const manifestInfo = await lstat(manifestPath).catch(() => undefined)
  if (!manifestInfo?.isFile() || manifestInfo.isSymbolicLink())
    fail('Release manifest must be a regular file.')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  if (
    manifest.schemaVersion !== RELEASE_SCHEMA_VERSION ||
    manifest.platform !== 'linux-x64' ||
    manifest.nodeMajor !== 24 ||
    typeof manifest.source?.gitHead !== 'string' ||
    !/^[0-9a-f]{40}$/.test(manifest.source.gitHead) ||
    typeof manifest.source?.sourceChangeSha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(manifest.source.sourceChangeSha256) ||
    !Array.isArray(manifest.files)
  ) {
    fail('Release manifest is invalid or identifies an unsupported runtime.')
  }
  const actualFiles = (await walkFiles(releaseRoot))
    .filter((file) => file.path !== 'release-manifest.json')
    .sort((left, right) => left.path.localeCompare(right.path))
  const actualByPath = new Map(actualFiles.map((file) => [file.path, file]))
  const entries = [...manifest.files].sort((left, right) =>
    left.path.localeCompare(right.path)
  )
  if (actualFiles.length !== entries.length)
    fail('Release file list differs from its manifest.')
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]
    if (
      !safeRelativePath(entry.path) ||
      entry.path !== actualFiles[index].path ||
      entry.kind !== actualFiles[index].kind ||
      !Number.isSafeInteger(entry.sizeBytes) ||
      !/^[0-9a-f]{64}$/.test(entry.sha256)
    ) {
      fail('Release manifest contains an invalid file entry.')
    }
    const absolutePath = path.join(releaseRoot, ...entry.path.split('/'))
    const actual = actualByPath.get(entry.path)
    const actualSize =
      actual?.kind === 'symlink'
        ? Buffer.byteLength(actual.linkTarget)
        : (await stat(absolutePath)).size
    const actualSha =
      actual.kind === 'symlink'
        ? createHash('sha256').update(actual.linkTarget).digest('hex')
        : await digestFile(absolutePath)
    if (
      actualSize !== entry.sizeBytes ||
      actualSha !== entry.sha256 ||
      (actual.kind === 'symlink' && entry.linkTarget !== actual.linkTarget)
    ) {
      fail(`Release file verification failed: ${entry.path}`)
    }
  }
  for (const required of [
    'api/dist/server.js',
    'api/package.json',
    manifest.runtimeEntries?.webServer,
  ]) {
    const entry =
      typeof required === 'string' ? actualByPath.get(required) : undefined
    if (
      typeof required !== 'string' ||
      !safeRelativePath(required) ||
      !entry ||
      entry.kind !== 'file'
    ) {
      fail(`Release lacks a valid runtime entrypoint ${String(required)}.`)
    }
  }
  return {
    fileCount: actualFiles.length,
    sourceHead: manifest.source.gitHead,
    sourceDirty:
      manifest.source.trackedWorktreeDirty ||
      manifest.source.eligibleUntrackedSourceCount > 0,
    platform: manifest.platform,
    nodeMajor: manifest.nodeMajor,
  }
}

export async function smokePublicService(
  baseUrl,
  fetchImpl = globalThis.fetch
) {
  let base
  try {
    base = new URL(baseUrl)
  } catch {
    fail('Smoke target must be an HTTPS URL.')
  }
  if (base.protocol !== 'https:') fail('Smoke target must be an HTTPS URL.')
  if (
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    base.pathname !== '/'
  ) {
    fail(
      'Smoke target must be the HTTPS origin only, without credentials or a path.'
    )
  }
  const timeout = AbortSignal.timeout(10_000)
  const get = async (route) => {
    let response
    try {
      response = await fetchImpl(new URL(route, base), {
        method: 'GET',
        redirect: 'manual',
        signal: timeout,
        headers: { Accept: 'application/json' },
      })
    } catch {
      fail(`Public service did not respond at ${route}.`)
    }
    if (response.status !== 200)
      fail(
        `Public service health check returned HTTP ${response.status} at ${route}.`
      )
    let payload
    try {
      payload = await response.json()
    } catch {
      fail(`Public service returned invalid JSON at ${route}.`)
    }
    return { payload, response }
  }
  const health = await get('/healthz')
  if (health.payload?.data?.ok !== true)
    fail('Public service health endpoint did not report ready.')
  const capability = await get('/v1/capabilities')
  const runtime = capability.payload?.data?.runtime
  if (
    runtime?.authentication !== 'enabled' ||
    runtime?.registration !== 'invite' ||
    runtime?.runStore !== 'sqlite' ||
    runtime?.providerConfigured !== true
  ) {
    fail('Public service capabilities do not match the protected beta profile.')
  }
  const cacheControl = capability.response.headers.get('cache-control') ?? ''
  if (!/\bno-store\b/i.test(cacheControl))
    fail('Private API responses are missing Cache-Control: no-store.')
  return {
    origin: base.origin,
    health: 'ready',
    authentication: runtime.authentication,
    registration: runtime.registration,
    runStore: runtime.runStore,
    privateResponsesNoStore: true,
  }
}

export async function dryCheckPublicConfiguration(releaseDirectory, envFile) {
  if (process.platform !== 'linux')
    fail('Public runtime configuration can only be checked on Linux.')
  const releaseRoot = path.resolve(releaseDirectory)
  await validateReleaseDirectory(releaseRoot)
  const envText = await readFile(envFile, 'utf8').catch(() =>
    fail('Public environment file could not be read.')
  )
  let environment
  try {
    environment = parseEnv(envText)
  } catch {
    fail('Public environment file syntax is invalid.')
  }
  const entry = pathToFileURL(path.join(releaseRoot, 'api/dist/server.js')).href
  let api
  try {
    api = await import(entry)
  } catch {
    fail('Public API runtime could not be loaded from the release.')
  }
  if (typeof api.assertPublicDeploymentConfiguration !== 'function')
    fail('Release does not expose its public configuration guard.')
  try {
    api.assertPublicDeploymentConfiguration(environment)
  } catch {
    fail('Public environment does not satisfy the API runtime guard.')
  }
  return {
    releaseVerified: true,
    publicConfigurationAccepted: true,
    deploymentProfile: 'invite-only shared-provider beta',
    secretsPrinted: false,
  }
}

async function assembleRelease(destinationArgument) {
  assertLinuxRuntime()
  const destination = path.resolve(REPOSITORY_ROOT, destinationArgument)
  if (
    destination === REPOSITORY_ROOT ||
    !destination.startsWith(`${REPOSITORY_ROOT}${path.sep}`)
  )
    fail('Release destination must be a new directory inside the repository.')
  if (await lstat(destination).catch(() => undefined))
    fail('Release destination already exists; choose a fresh path.')
  await mkdir(path.dirname(destination), { recursive: true })
  const repositoryRealPath = await realpath(REPOSITORY_ROOT)
  const parentRealPath = await realpath(path.dirname(destination))
  if (
    parentRealPath !== repositoryRealPath &&
    !parentRealPath.startsWith(`${repositoryRealPath}${path.sep}`)
  ) {
    fail('Release destination may not resolve outside the repository.')
  }
  const safeDestination = path.join(parentRealPath, path.basename(destination))
  const reservation = `${safeDestination}.lock`
  try {
    await writeFile(reservation, '', { flag: 'wx', mode: 0o600 })
  } catch {
    fail('Another release operation already owns the destination.')
  }
  let staging
  try {
    staging = await mkdtemp(path.join(parentRealPath, '.career-agent-release-'))
    if (await lstat(safeDestination).catch(() => undefined))
      fail('Release destination appeared during assembly; choose a fresh path.')
    const apiTarget = path.join(staging, 'api')
    const webTarget = path.join(staging, 'web')
    await mkdir(webTarget, { recursive: true })
    await assembleApi(apiTarget)
    await assembleWeb(webTarget)
    const manifest = await createManifest(staging)
    await validateReleaseDirectory(staging)
    if (await lstat(safeDestination).catch(() => undefined))
      fail('Release destination appeared during assembly; choose a fresh path.')
    await rename(staging, safeDestination)
    return {
      destination,
      fileCount: manifest.files.length,
      gitHead: manifest.source.gitHead,
      sourceDirty:
        manifest.source.trackedWorktreeDirty ||
        manifest.source.eligibleUntrackedSourceCount > 0,
    }
  } catch (error) {
    if (staging)
      await rm(staging, { force: true, recursive: true }).catch(() => undefined)
    throw error
  } finally {
    await rm(reservation, { force: true }).catch(() => undefined)
  }
}

async function main() {
  const [command, argument] = process.argv.slice(2)
  if (command === 'assemble' && argument) {
    const result = await assembleRelease(argument)
    console.log(JSON.stringify(result))
    return
  }
  if (command === 'validate' && argument) {
    const result = await validateReleaseDirectory(argument)
    console.log(JSON.stringify(result))
    return
  }
  if (command === 'smoke' && argument) {
    const result = await smokePublicService(argument)
    console.log(JSON.stringify(result))
    return
  }
  if (command === 'drycheck' && argument && process.argv[4]) {
    const result = await dryCheckPublicConfiguration(argument, process.argv[4])
    console.log(JSON.stringify(result))
    return
  }
  fail(
    'Usage: node scripts/public-release.mjs assemble <new-output-dir> | validate <release-dir> | drycheck <release-dir> <api.env> | smoke <https-origin>'
  )
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(
      error instanceof Error
        ? error.message
        : 'Public release operation failed.'
    )
    process.exitCode = 1
  })
}
