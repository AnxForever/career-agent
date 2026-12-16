import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const toolRoot = process.env.REACTIVE_RENDERER_BUILD_TOOLS || packageRoot;
const requireTools = createRequire(path.join(toolRoot, 'package.json'));
const { build } = await import(pathToFileURL(requireTools.resolve('esbuild')).href);
await build({
  absWorkingDir: packageRoot,
  entryPoints: ['src/index.ts', 'src/data.ts', 'src/runtime.ts', 'src/worker.ts', 'src/types.ts'],
  outdir: 'dist',
  bundle: false,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  sourcemap: false,
});
execFileSync(process.execPath, [requireTools.resolve('typescript/bin/tsc'), '--project', path.join(packageRoot, 'tsconfig.json')], {
  cwd: packageRoot,
  stdio: 'inherit',
  windowsHide: true,
});
