const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = __dirname;
const upstream = path.join(root, 'upstream');
const runtime = path.join(root, 'runtime');
const names = ['pdf', 'schema', 'fonts', 'utils', 'resume'];
const catalog = {react:'19.3.1', zod:'^4.6.7', fflate:'^0.8.3', '@uiw/color-convert':'^2.10.3'};
const files = [];
fs.mkdirSync(runtime, {recursive:true});
for (const name of names) {
  const pkgRoot = path.join(upstream, 'packages', name);
  const dest = path.join(runtime, 'packages', name);
  const manifest = JSON.parse(fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8'));
  const dependencies = Object.fromEntries(Object.entries(manifest.dependencies || {}).map(([dep, version]) => {
    if (version === 'catalog:') {
      if (!catalog[dep]) throw new Error(`Unmapped catalog dependency ${dep}`);
      version = catalog[dep];
    }
    return [dep, version];
  }));
  fs.mkdirSync(dest, {recursive:true});
  fs.writeFileSync(path.join(dest,'package.json'), JSON.stringify({
    name:manifest.name, version:manifest.version, type:'module', private:true,
    exports:manifest.exports, ...(manifest.imports ? {imports:manifest.imports}:{}), dependencies,
  },null,2)+'\n');
  fs.writeFileSync(path.join(dest,'tsconfig.json'), JSON.stringify({extends:'../../tsconfig.json'},null,2)+'\n');
  function copy(relative) {
    const src = path.join(pkgRoot, relative);
    for (const ent of fs.readdirSync(src,{withFileTypes:true})) {
      const sub = path.join(relative, ent.name);
      if (ent.isDirectory()) { if (!['test','__tests__','fixtures'].includes(ent.name)) copy(sub); continue; }
      if (/\.(test|spec)\./.test(ent.name)) continue;
      const data=fs.readFileSync(path.join(pkgRoot,sub));
      const target=path.join(dest,sub);
      fs.mkdirSync(path.dirname(target),{recursive:true});
      fs.writeFileSync(target,data);
      files.push({path:`packages/${name}/${sub.replaceAll('\\','/')}`,sha256:crypto.createHash('sha256').update(data).digest('hex'),bytes:data.length});
    }
  }
  copy('src');
}
const sourcePatches=[];
const patchesRoot=path.join(root,'patches');
if(fs.existsSync(patchesRoot))for(const name of fs.readdirSync(patchesRoot).filter(name=>name.endsWith('.patch.json')).sort()){
  const patchBytes=fs.readFileSync(path.join(patchesRoot,name));
  const patch=JSON.parse(patchBytes.toString('utf8'));
  const filename=path.resolve(runtime,patch.path);
  if(!filename.startsWith(runtime+path.sep))throw new Error(`Patch target escapes runtime: ${patch.path}`);
  const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
  const before=fs.readFileSync(filename);
  if(hash(before)!==patch.beforeSha256)throw new Error(`Patch before SHA mismatch: ${patch.id}`);
  const text=before.toString('utf8');
  if(!patch.before||text.split(patch.before).length!==2)throw new Error(`Patch must match exactly once: ${patch.id}`);
  const after=Buffer.from(text.replace(patch.before,patch.after),'utf8');
  if(hash(after)!==patch.afterSha256)throw new Error(`Patch after SHA mismatch: ${patch.id}`);
  fs.writeFileSync(filename,after);
  sourcePatches.push({id:patch.id,path:patch.path,beforeSha256:patch.beforeSha256,afterSha256:patch.afterSha256,
    patchSha256:hash(patchBytes),patchFile:`provenance/build/patches/${name}`});
}
fs.writeFileSync(path.join(runtime,'source-patches.json'),JSON.stringify(sourcePatches,null,2)+'\n');
fs.copyFileSync(path.join(upstream,'LICENSE'),path.join(runtime,'LICENSE.upstream'));
fs.writeFileSync(path.join(runtime,'package.json'),JSON.stringify({
  name:'career-agent-reactive-resume-spike',version:'0.0.0',private:true,type:'module',
  dependencies:Object.fromEntries(names.map(name=>[`@reactive-resume/${name}`,'workspace:*'])),
  devDependencies:{tsx:'4.20.6',esbuild:'0.25.12'},
},null,2)+'\n');
fs.writeFileSync(path.join(runtime,'pnpm-workspace.yaml'),'packages:\n  - packages/*\n');
fs.writeFileSync(path.join(runtime,'.npmrc'),'manage-package-manager-versions=false\n');
fs.writeFileSync(path.join(runtime,'tsconfig.json'),JSON.stringify({compilerOptions:{
  jsx:'react-jsx',module:'ESNext',moduleResolution:'Bundler',target:'ES2022',resolveJsonModule:true,esModuleInterop:true,
}},null,2)+'\n');
fs.writeFileSync(path.join(root,'source-manifest.json'),JSON.stringify({
  repository:'https://github.com/reactive-resume/reactive-resume',commit:'e09a4a8a8a78f8499f929733b65ff5bbb613ef31',
  license:'MIT',files,sourcePatches,changes:['Copied original src files byte for byte before applying the independently hashed source patches; omitted tests/specs/test/fixtures directories',
  'Runtime manifests omit dev scripts/dev dependencies and replace catalog protocols using upstream catalog values',
  'Runtime tsconfig uses local base config instead of omitted tooling config workspace'],
},null,2)+'\n');
console.log(JSON.stringify({runtime,files:files.length,bytes:files.reduce((s,x)=>s+x.bytes,0)}));
