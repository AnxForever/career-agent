/** @type {import('next').NextConfig} */
const nextConfig = {
  // Native Windows builds use next start without privileged symlink creation.
  output: process.platform === 'win32' ? undefined : 'standalone',
  // Next 16 auto-writes AGENTS.md/CLAUDE.md into the package on dev; keep the
  // committed file surface deterministic instead. Next 16 guidance lives in
  // node_modules/next/dist/docs/ when needed.
  agentRules: false,
  // Hide the dev-only overlay badge so it does not sit over the sidebar footer.
  devIndicators: false,
  // Both loopback spellings are used for local browser acceptance.
  allowedDevOrigins: ['127.0.0.1'],
  // Keep the same-origin material-upload proxy aligned with the API's bounded
  // 30 MiB file batch plus multipart metadata; Next otherwise buffers 10 MiB.
  experimental: { proxyClientMaxBodySize: '32mb' },

  /**
   * Serve the agent API from this same origin.
   *
   * Set AGENT_API_INTERNAL_URL (server-side, e.g. http://127.0.0.1:8787) and
   * every /v1 and /healthz request is proxied to it. The browser then talks to
   * one origin only, which means the client needs no configured backend
   * address, there is no CORS preflight, and the session cookie is first-party
   * rather than a cross-site one that browsers increasingly block.
   *
   * The loopback fallback also covers same-origin development clients.
   */
  async rewrites() {
    // Local development and standalone deployments keep the API beside Web.
    const target =
      process.env.AGENT_API_INTERNAL_URL?.trim() || 'http://127.0.0.1:8787'
    const base = target.replace(/\/+$/, '')
    return [
      { source: '/healthz', destination: `${base}/healthz` },
      { source: '/v1/:path*', destination: `${base}/v1/:path*` },
    ]
  },
}

export default nextConfig
