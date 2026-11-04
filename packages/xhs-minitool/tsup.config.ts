import { defineConfig } from 'tsup'

export default defineConfig({
  entry: { app: 'src/main.ts' },
  outDir: 'dist/assets',
  format: ['iife'],
  globalName: 'ResumeCheckup',
  target: 'es2017',
  platform: 'browser',
  minify: true,
  clean: true,
  sourcemap: false,
  dts: false,
  splitting: false,
  treeshake: true,
  noExternal: [/.*/],
  outExtension: () => ({ js: '.js' }),
})
