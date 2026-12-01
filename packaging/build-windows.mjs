import {mkdir, readFile, writeFile, stat, rename} from 'node:fs/promises';
import {createReadStream, createWriteStream} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {brandLocales} from './brand-locales.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const build = path.join(root, 'build');
const dist = path.join(root, 'dist');
const ext = path.join(root, 'extension');
const version = (await readFile(path.join(root, 'VERSION'), 'utf8')).trim();
const pin = JSON.parse(await readFile(path.join(root, 'packaging/chromium.lock.json'), 'utf8'));
const archiveName = new URL(pin.url).pathname.split('/').pop();
const engine = path.join(build, archiveName.replace(/\.zip$/, ''));
const archive = path.join(build,'chromium.zip');
const system = process.env.SystemRoot;
await Promise.all([mkdir(build,{recursive:true}),mkdir(dist,{recursive:true})]);

function run(file,args,cwd=root) {
  const result = spawnSync(file,args,{cwd,stdio:'inherit',windowsHide:true});
  if (result.error || result.status !== 0) throw result.error || Error(file + ' exited with ' + result.status);
}
async function sha(file) {
  const hash = createHash('sha256');
  for await (const data of createReadStream(file)) hash.update(data);
  return hash.digest('hex');
}
if (await sha(archive).catch(()=>null) !== pin.sha256) {
  const response = await fetch(pin.url);
  if (!response.ok) throw Error('Chromium download failed (' + response.status + ')');
  await pipeline(response.body,createWriteStream(archive+'.part'));
  if (await sha(archive+'.part') !== pin.sha256) throw Error('Chromium archive SHA-256 mismatch');
  await rename(archive+'.part',archive);
}
// Always extract into a clean directory to keep removed upstream files out of subsequent releases.
const {mkdtemp,rm} = await import('node:fs/promises');
const staging = await mkdtemp(path.join(build,'stage-'));
const stagedEngine = path.join(staging,path.basename(engine));
try {
  run(path.join(system,'System32','tar.exe'),['-xf',archive,'-C',staging]);
  await brandLocales(path.join(stagedEngine,'locales'));
  const imageSizes = [16,32,48,128,256];
  const images = await Promise.all(imageSizes.map(size=>readFile(path.join(ext,'icons','exceed-'+size+'.png'))));
  const index = Buffer.alloc(6+16*images.length);
  index.writeUInt16LE(1,2); index.writeUInt16LE(images.length,4);
  let offset = index.length;
  for (const [i,img] of images.entries()) {
    const pos=6+i*16;
    index[pos]=index[pos+1]=imageSizes[i]%256;
    index.writeUInt16LE(1,pos+4); index.writeUInt16LE(32,pos+6);
    index.writeUInt32LE(img.length,pos+8); index.writeUInt32LE(offset,pos+12); offset+=img.length;
  }
  const icon = path.join(build,'exceed.ico');
  await writeFile(icon, Buffer.concat([index,...images]));
  const compiler = path.join(system, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  const iconTool = path.join(build, 'BrandEngineIcon.exe');
  run(compiler, ['/nologo', '/codepage:65001', '/platform:x64', '/out:'+iconTool, path.join(root,'packaging','windows','BrandEngineIcon.cs')]);
  run(iconTool, [path.join(stagedEngine,'chrome.exe'), icon]);
  run(iconTool, [path.join(stagedEngine,'chrome.dll'), icon, '101']);
  run(compiler,['/nologo','/codepage:65001','/target:winexe','/platform:x64','/win32icon:'+icon,'/out:'+path.join(build,'Exceed.exe'),path.join(root,'packaging','windows','Launcher.cs')]);
  run(process.env.GO_EXE || 'go',['build','-trimpath','-ldflags=-s -w','-o',path.join(build,'ExceedHost.exe'),'.'],path.join(root,'host'));
  const iscc = process.env.ISCC || path.join(process.env['ProgramFiles(x86)'],'Inno Setup 6','ISCC.exe');
  run(iscc,['/Qp','/DProductVersion='+version,'/DEngineDir='+stagedEngine,path.join(root,'packaging','windows','setup.iss')]);
  const installer='ExceedBrowser-'+version+'-windows-x64-setup.exe';
  await stat(path.join(dist,installer));
  await writeFile(path.join(dist,'SHA256SUMS.txt'),(await sha(path.join(dist,installer)))+'  '+installer+'\n');
  console.log(path.join(dist,installer));
} finally {
  if (path.dirname(staging) !== build) throw Error('Unexpected staging directory');
  await rm(staging,{recursive:true,force:true});
}
