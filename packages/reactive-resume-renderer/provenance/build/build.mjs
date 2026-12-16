import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
const require=createRequire(import.meta.url);
const result=await build({
  entryPoints:['entry.ts'],outfile:'dist/index.mjs',bundle:true,platform:'node',format:'esm',target:'node24',
  external:['@formepdf/core','@formepdf/core/*'],metafile:true,legalComments:'linked',
  banner:{js:'import { createRequire as __rrCreateRequire } from "node:module"; const require = __rrCreateRequire(import.meta.url);'},
  plugins:[{name:'css-tree-cjs-for-static-json',setup(build){
    build.onResolve({filter:/^css-tree$/},args=>({path:require.resolve('css-tree',{paths:[args.resolveDir]})}));
  }}],
});
await fs.writeFile('dist/metafile.json',JSON.stringify(result.metafile,null,2)+'\n');
console.log(JSON.stringify({inputs:Object.keys(result.metafile.inputs).length,outputs:Object.fromEntries(Object.entries(result.metafile.outputs).map(([name,x])=>[name,{bytes:x.bytes,imports:x.imports,exports:x.exports}]))}));
