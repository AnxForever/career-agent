import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
const meta=JSON.parse(await fs.readFile('dist/metafile.json','utf8'));
const upstream=path.resolve('../upstream');
const packages=new Map();
const inputs=[];
const sourcePatches=JSON.parse(await fs.readFile('source-patches.json','utf8'));
const repositoryLicenses={
  '@formepdf/core':{file:'../licenses/formepdf-v0.31.0-MIT.txt',commit:'a46ef40dda421ea51dc7770ee102f82b23d22cc9',url:'https://github.com/formepdf/forme/blob/a46ef40dda421ea51dc7770ee102f82b23d22cc9/LICENSE'},
  '@formepdf/react':{file:'../licenses/formepdf-v0.31.0-MIT.txt',commit:'a46ef40dda421ea51dc7770ee102f82b23d22cc9',url:'https://github.com/formepdf/forme/blob/a46ef40dda421ea51dc7770ee102f82b23d22cc9/LICENSE'},
  '@formepdf/shared':{file:'../licenses/formepdf-v0.31.0-MIT.txt',commit:'a46ef40dda421ea51dc7770ee102f82b23d22cc9',url:'https://github.com/formepdf/forme/blob/a46ef40dda421ea51dc7770ee102f82b23d22cc9/LICENSE'},
  '@uiw/color-convert':{file:'../licenses/uiw-react-color-v2.10.3-MIT.txt',commit:'89fa80e9bdd3bddd24ba1c002f585660d8cb6c53',url:'https://github.com/uiwjs/react-color/blob/89fa80e9bdd3bddd24ba1c002f585660d8cb6c53/LICENSE'},
};
async function pkgFor(file){
  let current=path.dirname(file);
  for (;;) {
    try { const manifest=JSON.parse(await fs.readFile(path.join(current,'package.json'),'utf8'));
      if(manifest.name) return {root:current,manifest};
    } catch {}
    const next=path.dirname(current);if(next===current)return null;current=next;
  }
}
for (const relative of Object.keys(meta.inputs)) {
  const file=path.resolve(relative);const bytes=await fs.readFile(file);
  const record={path:relative,sha256:hash(bytes),bytes:bytes.length};
  if(relative.startsWith('packages/')) {
    const original=await fs.readFile(path.join(upstream,relative));
    record.upstreamSha256=hash(original);record.matchesUpstream=record.sha256===record.upstreamSha256;
    if(!record.matchesUpstream){
      const patch=sourcePatches.find(patch=>patch.path===relative);
      if(!patch||patch.beforeSha256!==record.upstreamSha256||patch.afterSha256!==record.sha256)
        throw new Error(`Unrecorded upstream source modification: ${relative}`);
      record.appliedPatchId=patch.id;record.patchSha256=patch.patchSha256;
    }
  } else if(relative.startsWith('node_modules/')) {
    const pkg=await pkgFor(file);if(pkg)packages.set(pkg.root,pkg);
  }
  inputs.push(record);
}
for(const dep of ['@formepdf/core','harfbuzzjs']){
  const file=require.resolve(dep==='harfbuzzjs'?'harfbuzzjs/dist/harfbuzz-subset.wasm':dep);
  const pkg=await pkgFor(file);if(pkg)packages.set(pkg.root,pkg);
}
let licenseText='Third party license files for the RR renderer bundle and external core/HarfBuzz dependencies.\n';
const packageInfo=[];
for(const {root,manifest} of [...packages.values()].sort((a,b)=>a.manifest.name.localeCompare(b.manifest.name))){
  const files=(await fs.readdir(root)).filter(name=>/^(licen[cs]e|copying|notice|copyright)([.-]|$)/i.test(name));
  licenseText+=`\n${'='.repeat(72)}\n${manifest.name}@${manifest.version} (${manifest.license||'see file'})\n`;
  const licenses=[];
  for(const name of files){const content=await fs.readFile(path.join(root,name));
    licenseText+=`\n--- ${name} ---\n${content.toString('utf8')}\n`;
    licenses.push({name,sha256:hash(content)});
  }
  if(!files.length&&repositoryLicenses[manifest.name]){
    const source=repositoryLicenses[manifest.name];const content=await fs.readFile(source.file);
    licenseText+=`\n--- Official repository LICENSE at ${source.commit} ---\nSource: ${source.url}\n${content.toString('utf8')}\n`;
    licenses.push({name:'LICENSE (official repository)',sha256:hash(content),url:source.url,commit:source.commit});
  }else if(!files.length)licenseText+='No top-level license text shipped in this package. Review the package repository license before distribution.\n';
  packageInfo.push({name:manifest.name,version:manifest.version,license:manifest.license,licenses});
}
const outputs=[];
for(const filename of ['index.mjs','index.mjs.LEGAL.txt']){const bytes=await fs.readFile(path.join('dist',filename));outputs.push({path:filename,bytes:bytes.length,sha256:hash(bytes)});}
await fs.writeFile('dist/THIRD_PARTY_LICENSES.txt',licenseText);
await fs.writeFile('dist/provenance.json',JSON.stringify({
  repository:'https://github.com/reactive-resume/reactive-resume',commit:'e09a4a8a8a78f8499f929733b65ff5bbb613ef31',
  upstreamLicense:'MIT',generatedFrom:'build.mjs + entry.ts',sourcePatches,inputs,packages:packageInfo,outputs,
},null,2)+'\n');
console.log(JSON.stringify({inputs:inputs.length,upstreamInputs:inputs.filter(x=>x.matchesUpstream).length,patchedInputs:inputs.filter(x=>x.appliedPatchId).length,packages:packageInfo.length,missingLicenseFiles:packageInfo.filter(x=>!x.licenses.length).map(x=>x.name)}));
