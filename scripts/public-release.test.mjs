import assert from 'node:assert/strict'
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  dryCheckPublicConfiguration,
  rebaseStandaloneLinks,
  smokePublicService,
  validateReleaseDirectory,
} from './public-release.mjs'

const temporaryRoots = new Set()
const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
)

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'career-public-release-'))
  temporaryRoots.add(root)
  await mkdir(path.join(root, 'api/dist'), { recursive: true })
  await mkdir(path.join(root, 'web/standalone/packages/agent-web'), {
    recursive: true,
  })
  const runtimeFiles = [
    ['api/dist/server.js', 'export const ready = true;\n'],
    [
      'api/package.json',
      '{"name":"@yamlresume/resume-agent-api","type":"module"}\n',
    ],
    ['web/standalone/packages/agent-web/server.js', 'process.exit(0);\n'],
  ]
  for (const [relative, content] of runtimeFiles)
    await writeFile(path.join(root, relative), content)
  const files = []
  for (const [relative, content] of runtimeFiles) {
    const { createHash } = await import('node:crypto')
    files.push({
      path: relative,
      kind: 'file',
      sizeBytes: Buffer.byteLength(content),
      sha256: createHash('sha256').update(content).digest('hex'),
    })
  }
  await writeFile(
    path.join(root, 'release-manifest.json'),
    JSON.stringify({
      schemaVersion: 1,
      platform: 'linux-x64',
      nodeMajor: 24,
      source: {
        gitHead: '0123456789abcdef0123456789abcdef01234567',
        trackedWorktreeDirty: true,
        eligibleUntrackedSourceCount: 0,
        sourceChangeSha256: 'a'.repeat(64),
      },
      runtimeEntries: {
        apiServer: 'api/dist/server.js',
        webServer: 'web/standalone/packages/agent-web/server.js',
      },
      files,
    })
  )
  return root
}

test.after(async () => {
  await Promise.all(
    [...temporaryRoots].map((directory) =>
      rm(directory, { recursive: true, force: true })
    )
  )
})

test('validates a release manifest, hashes, runtime entries and Linux target', async () => {
  const root = await fixture()
  assert.deepEqual(await validateReleaseDirectory(root), {
    fileCount: 3,
    sourceHead: '0123456789abcdef0123456789abcdef01234567',
    sourceDirty: true,
    platform: 'linux-x64',
    nodeMajor: 24,
  })
})

test('rejects a changed artifact after assembly', async () => {
  const root = await fixture()
  await writeFile(
    path.join(root, 'api/dist/server.js'),
    'changed private artifact\n'
  )
  await assert.rejects(validateReleaseDirectory(root), /verification failed/)
})

test('rejects accidental private databases and dotenv files', async () => {
  const root = await fixture()
  await mkdir(path.join(root, 'api/.data'), { recursive: true })
  await writeFile(path.join(root, 'api/.data/runs.sqlite'), 'private')
  await assert.rejects(validateReleaseDirectory(root), /private path/)

  const envRoot = await fixture()
  await writeFile(path.join(envRoot, 'web/.env.production'), 'secret')
  await assert.rejects(validateReleaseDirectory(envRoot), /private path/)
})

test(
  'accepts a relative artifact link that resolves inside the release root',
  {
    skip: process.platform !== 'linux',
  },
  async () => {
    const root = await fixture()
    const relative = 'web/standalone/packages/agent-web/node_modules/server.js'
    const target = path.join(root, relative)
    await mkdir(path.dirname(target), { recursive: true })
    await symlink('../server.js', target)
    const { createHash } = await import('node:crypto')
    const manifestPath = path.join(root, 'release-manifest.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    manifest.files.push({
      path: relative,
      kind: 'symlink',
      linkTarget: '../server.js',
      sizeBytes: Buffer.byteLength('../server.js'),
      sha256: createHash('sha256').update('../server.js').digest('hex'),
    })
    await writeFile(manifestPath, JSON.stringify(manifest))
    const result = await validateReleaseDirectory(root)
    assert.equal(result.fileCount, 4)
  }
)

test(
  'rebases Next standalone absolute symlinks inside the bundle to portable relative links',
  {
    skip: process.platform !== 'linux',
  },
  async () => {
    const root = await fixture()
    const source = path.join(root, 'build/standalone')
    const destination = path.join(root, 'release/standalone')
    const sourcePackage = path.join(source, 'node_modules/pkg')
    const destinationPackage = path.join(destination, 'node_modules/pkg')
    await mkdir(sourcePackage, { recursive: true })
    await writeFile(
      path.join(sourcePackage, 'index.js'),
      'export const ok = true;'
    )
    await symlink('pkg', path.join(source, 'node_modules/pkg-current'))
    await symlink('missing-peer', path.join(source, 'node_modules/optional'))
    await mkdir(destination, { recursive: true })
    await cp(source, destination, { recursive: true, dereference: false })
    const copiedLink = path.join(destination, 'node_modules/pkg-current')
    assert.equal(path.isAbsolute(await readlink(copiedLink)), true)
    await rebaseStandaloneLinks(source, destination)
    const linkTarget = await readlink(copiedLink)
    assert.equal(path.isAbsolute(linkTarget), false)
    assert.equal(
      await import('node:fs/promises').then((fs) => fs.realpath(copiedLink)),
      destinationPackage
    )
    assert.equal(
      await import('node:fs/promises').then((fs) =>
        fs.realpath(path.join(destinationPackage, 'index.js'))
      ),
      path.join(destinationPackage, 'index.js')
    )
    const optionalTarget = await readlink(
      path.join(destination, 'node_modules/optional')
    )
    assert.equal(path.isAbsolute(optionalTarget), false)
  }
)

test(
  'records an optional missing link only when its unresolved path stays inside the release',
  {
    skip: process.platform !== 'linux',
  },
  async () => {
    const root = await fixture()
    const relative =
      'web/standalone/packages/agent-web/node_modules/optional.js'
    const linkTarget = '../optional-peer.js'
    const target = path.join(root, relative)
    await mkdir(path.dirname(target), { recursive: true })
    await symlink(linkTarget, target)
    const { createHash } = await import('node:crypto')
    const manifestPath = path.join(root, 'release-manifest.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    manifest.files.push({
      path: relative,
      kind: 'symlink',
      linkTarget,
      sizeBytes: Buffer.byteLength(linkTarget),
      sha256: createHash('sha256').update(linkTarget).digest('hex'),
    })
    await writeFile(manifestPath, JSON.stringify(manifest))
    const result = await validateReleaseDirectory(root)
    assert.equal(result.fileCount, 4)
  }
)

test(
  'rejects an artifact link that resolves outside the release root',
  {
    skip: process.platform !== 'linux',
  },
  async () => {
    const root = await fixture()
    const target = path.join(
      root,
      'web/standalone/packages/agent-web/outside.js'
    )
    await symlink('../../../../../../etc/passwd', target)
    await assert.rejects(validateReleaseDirectory(root), /escapes its root/)
  }
)

test('smokes HTTPS health and capabilities without making a model request', async () => {
  const requests = []
  const smoke = await smokePublicService(
    'https://resume.example.com',
    async (url, options) => {
      requests.push({ url: String(url), options })
      if (String(url).endsWith('/healthz'))
        return new Response(JSON.stringify({ data: { ok: true } }), {
          status: 200,
          headers: { 'Cache-Control': 'no-store' },
        })
      return new Response(
        JSON.stringify({
          data: {
            runtime: {
              authentication: 'enabled',
              registration: 'invite',
              runStore: 'sqlite',
              providerConfigured: true,
            },
          },
        }),
        { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
      )
    }
  )
  assert.equal(smoke.health, 'ready')
  assert.equal(smoke.registration, 'invite')
  assert.equal(requests.length, 2)
  assert.ok(requests.every((request) => request.options.method === 'GET'))
  assert.ok(requests.every((request) => request.options.redirect === 'manual'))
})

test('refuses an HTTP smoke target and unsafe environment-bearing URL', async () => {
  await assert.rejects(
    smokePublicService('http://resume.example.com'),
    /HTTPS URL/
  )
  await assert.rejects(
    smokePublicService('https://user:password@resume.example.com'),
    /HTTPS origin only/
  )
})

test('public systemd web unit receives no API secret file', async () => {
  const apiUnit = await readFile(
    path.join(repositoryRoot, 'deploy/public/systemd/career-agent-api.service'),
    'utf8'
  )
  const webUnit = await readFile(
    path.join(repositoryRoot, 'deploy/public/systemd/career-agent-web.service'),
    'utf8'
  )
  assert.match(apiUnit, /EnvironmentFile=\/etc\/career-agent\/api\.env/)
  assert.match(apiUnit, /Environment=RESUME_AGENT_HOST=127\.0\.0\.1/)
  assert.match(apiUnit, /Environment=RESUME_AGENT_DEPLOYMENT=public/)
  assert.match(apiUnit, /ProtectSystem=strict/)
  assert.match(
    webUnit,
    /Environment=AGENT_API_INTERNAL_URL=http:\/\/127\.0\.0\.1:8789/
  )
  assert.doesNotMatch(
    webUnit,
    /EnvironmentFile=|OPENAI_API_KEY|CREDENTIAL_KEYS/
  )
})

test('Nginx routes same-origin API through loopback, limits sign-up and disables proxy caching', async () => {
  const site = await readFile(
    path.join(repositoryRoot, 'deploy/public/nginx/resume.example.com.conf'),
    'utf8'
  )
  const zones = await readFile(
    path.join(repositoryRoot, 'deploy/public/nginx/http-security.conf'),
    'utf8'
  )
  assert.match(
    site,
    /location = \/v1\/auth\/register[\s\S]*?limit_req zone=career_register/
  )
  assert.match(
    site,
    /location \/v1\/[\s\S]*?proxy_pass http:\/\/127\.0\.0\.1:3109/
  )
  assert.match(
    site,
    /location \/api\/v1\/[\s\S]*?proxy_pass http:\/\/127\.0\.0\.1:8789/
  )
  assert.match(site, /proxy_no_cache 1/)
  assert.match(site, /proxy_cache_bypass 1/)
  assert.match(zones, /zone=career_auth/)
  assert.match(zones, /zone=career_register/)
  assert.doesNotMatch(site, /chat\.baxfor\.fun|auth_basic/)
})

test(
  'drycheck invokes the guard shipped in the release without printing its inputs',
  {
    skip: process.platform !== 'linux',
  },
  async () => {
    const root = await fixture()
    await writeFile(
      path.join(root, 'api/dist/server.js'),
      "export function assertPublicDeploymentConfiguration(env) { if (env.NODE_ENV !== 'production' || env.RESUME_AGENT_CREDENTIAL_KEYS !== '{private}') throw new Error('private'); }\n"
    )
    const { createHash } = await import('node:crypto')
    const serverPath = path.join(root, 'api/dist/server.js')
    const content = await import('node:fs/promises').then((fs) =>
      fs.readFile(serverPath, 'utf8')
    )
    const manifestPath = path.join(root, 'release-manifest.json')
    const manifest = JSON.parse(
      await import('node:fs/promises').then((fs) =>
        fs.readFile(manifestPath, 'utf8')
      )
    )
    const entry = manifest.files.find(
      (file) => file.path === 'api/dist/server.js'
    )
    entry.sizeBytes = Buffer.byteLength(content)
    entry.sha256 = createHash('sha256').update(content).digest('hex')
    await writeFile(manifestPath, JSON.stringify(manifest))
    const envDirectory = await mkdtemp(
      path.join(tmpdir(), 'career-public-env-')
    )
    temporaryRoots.add(envDirectory)
    const envPath = path.join(envDirectory, 'api.env')
    await writeFile(
      envPath,
      'NODE_ENV=production\nRESUME_AGENT_CREDENTIAL_KEYS={private}\n'
    )
    const result = await dryCheckPublicConfiguration(root, envPath)
    assert.equal(result.publicConfigurationAccepted, true)
    assert.equal(JSON.stringify(result).includes('private'), false)
  }
)
