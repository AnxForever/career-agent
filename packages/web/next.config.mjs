/** @type {import('next').NextConfig} */
const nextConfig = {
  output: process.platform === 'win32' ? undefined : 'standalone',
  transpilePackages: ['@yamlresume/core'],
}

export default nextConfig
