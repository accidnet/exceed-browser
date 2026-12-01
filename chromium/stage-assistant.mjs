import {access, copyFile, mkdir, readdir, realpath, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const sourceRoot = process.argv[2];
if (!sourceRoot) throw Error('Usage: node chromium/stage-assistant.mjs <Chromium src checkout>');
const src = await realpath(sourceRoot);
await access(path.join(src,'chrome','BUILD.gn'));
await access(path.join(src,'chrome','browser','extensions','extension_service.cc'));
const project = fileURLToPath(new URL('../',import.meta.url));
const source = path.join(project,'extension');
const destination = path.join(src,'exceed');
const marker = path.join(destination,'.exceed-staged');
try {
  const existing = await stat(destination);
  if (!existing.isDirectory()) throw Error('Expected an Exceed staging directory.');
  await access(marker);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  // Only initialize a new or empty directory, preserving unrelated checkout files.
  const entries = await readdir(destination).catch(e=>{if(e.code==='ENOENT') return []; throw e;});
  if (entries.length) throw Error('Refusing to overwrite a nonempty src/exceed without .exceed-staged');
}
await mkdir(destination,{recursive:true});
await writeFile(marker,'Exceed Browser build inputs\n');
let gn = '# Generated from the Exceed Browser extension tree.\n';
for (const [subdir,target] of [['','assistant_files'],['icons','assistant_icons']]) {
  const entries = await readdir(path.join(source,subdir),{withFileTypes:true});
  const sources = [];
  for (const entry of entries.sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
    if (!subdir && entry.name==='icons' && entry.isDirectory()) continue;
    if (!entry.isFile() || !/^[a-zA-Z0-9._-]+$/.test(entry.name)) throw Error('Unexpected assistant input: '+entry.name);
    const relative = [subdir,entry.name].filter(Boolean).join('/');
    const targetFile = path.join(destination,relative);
    await mkdir(path.dirname(targetFile),{recursive:true});
    await copyFile(path.join(source,relative),targetFile);
    sources.push('    "'+relative+'",');
  }
  gn += '\n'+target+' = [\n'+sources.join('\n')+'\n]\n';
}
await writeFile(path.join(destination,'assistant_files.gni'),gn);
await copyFile(path.join(project,'chromium','assistant.BUILD.gn'),path.join(destination,'BUILD.gn'));
console.log('Staged assistant sources in '+destination);
