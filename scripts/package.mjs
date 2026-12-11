import { access,readFile,mkdir,writeFile,rm,readdir,stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import {dirname,join,basename} from 'node:path'
import {fileURLToPath} from 'node:url'
import {generateNotices} from './notices.mjs'
const root=dirname(dirname(fileURLToPath(import.meta.url))),app=join(root,'app'),req=createRequire(join(app,'package.json')),sharp=req('sharp'),{build,Platform}=req('electron-builder');
// Hash a file with sha256
async function hashFile(path){const hash=createHash('sha256'),data=await readFile(path);hash.update(data);return hash.digest('hex')}
// Hash unpacked directory (sorted paths+contents)
async function hashUnpacked(dir){try{const files=await walkDir(dir);files.sort();const hash=createHash('sha256');for(const f of files){hash.update(f);hash.update(await readFile(join(dir,f)))}return hash.digest('hex')}catch{return ''}}
async function walkDir(dir,rel=''){const entries=await readdir(join(dir,rel),{withFileTypes:true}).catch(()=>[]);const files=[];for(const e of entries){const p=join(rel,e.name);if(e.isDirectory())files.push(...await walkDir(dir,p));else if(e.isFile())files.push(p.replace(/\\/g,'/'))}return files}
// Create zip using Windows built-in tar (bsdtar)
function tarZip(zipPath,cwd,entries){return new Promise((ok,fail)=>{const args=['-a','-c','-f',zipPath,'-C',cwd,...entries];const child=spawn(join(process.env.SystemRoot??'C:\Windows','System32','tar.exe'),args,{stdio:'inherit'});child.on('error',fail);child.on('exit',code=>code===0?ok():fail(new Error(`tar exit ${code}`)))})}
const card=JSON.parse(await readFile(join(app,'src/renderer/src/card.generated.json'),'utf8'));const src=join(root,'raw/icon.png'),meta=await sharp(src).metadata(),size=Math.max(meta.width,meta.height);const bg={r:0,g:0,b:0,alpha:0};const square=await sharp(src).resize(size,size,{fit:'contain',background:bg}).png().toBuffer();
const sizes=[16,24,32,48,64,128,256],png=await Promise.all([...new Set([...sizes,512,1024])].map(n=>sharp(square).resize(n,n).png().toBuffer().then(b=>[n,b]))).then(a=>new Map(a));
const dest=join(app,'build');await mkdir(dest,{recursive:true});
// Generate third-party notices
await generateNotices(join(dest,'THIRD_PARTY_NOTICES.txt'))
const ico=Buffer.alloc(6+16*sizes.length);ico.writeUInt16LE(1,2);ico.writeUInt16LE(sizes.length,4);let offset=ico.length;
sizes.forEach((n,i)=>{const base=6+16*i;ico[base]=ico[base+1]=n===256?0:n;ico.writeUInt16LE(1,base+4);ico.writeUInt16LE(32,base+6);ico.writeUInt32LE(png.get(n).length,base+8);ico.writeUInt32LE(offset,base+12);offset+=png.get(n).length});await writeFile(join(dest,'icon.ico'),Buffer.concat([ico,...sizes.map(n=>png.get(n))]));
const icns=Buffer.alloc(8);icns.write('icns');const parts=[['icp4',16],['icp5',32],['icp6',64],['ic07',128],['ic08',256],['ic09',512],['ic10',1024]].flatMap(([kind,n])=>{const h=Buffer.alloc(8);h.write(kind);h.writeUInt32BE(png.get(n).length+8,4);return [h,png.get(n)]});icns.writeUInt32BE(8+parts.reduce((n,b)=>n+b.length,0),4);await writeFile(join(dest,'icon.icns'),Buffer.concat([icns,...parts]));await writeFile(join(dest,'icon.png'),png.get(512));
const shortcuts=process.argv.includes('--shortcut');const patchOnly=process.argv.includes('--patch');const target=process.argv.includes('--dir')||patchOnly?'dir':process.platform==='win32'?'nsis':process.platform==='darwin'?'dmg':'AppImage';const platform=process.platform==='win32'?Platform.WINDOWS:process.platform==='darwin'?Platform.MAC:Platform.LINUX;
process.env.ELECTRON_BUILDER_CACHE??=join(root,'.cache/builder');process.env.ELECTRON_CACHE??=join(root,'.cache/electron');
// Windows node-pty ships Node-API binaries; use them when present, rebuild other targets.
const winPrebuild=process.platform==='win32'&&await access(join(app,'node_modules/node-pty/prebuilds',`win32-${process.arch}`,'conpty.node')).then(()=>true,()=>false);
// Code signing: electron-builder signs only when CSC_LINK (+ CSC_KEY_PASSWORD) is set; without it the build stays unsigned as before.
// Do NOT set signAndEditExecutable:false — that also stops embedding the icon/version info into the .exe.

const licenseResources=[]
// Add LICENSE if it exists (quill creates it; skip gracefully if missing)
try{await access(join(root,'LICENSE'));licenseResources.push({from:join(root,'LICENSE'),to:'LICENSE'})}catch{/* no LICENSE yet */}
// Add THIRD_PARTY_NOTICES.txt from build dir
licenseResources.push({from:join(dest,'THIRD_PARTY_NOTICES.txt'),to:'THIRD_PARTY_NOTICES.txt'})

const config={appId:'local.iris.hq',publish:null,productName:card.appName,artifactName:`${card.appName}-\${version}-\${arch}.\${ext}`,directories:{app,output:join(root,'release'),buildResources:dest},files:['out/**','package.json'],asarUnpack:['node_modules/node-pty/**'],npmRebuild:!winPrebuild,win:{icon:join(dest,'icon.ico')},nsis:{oneClick:true,createDesktopShortcut:shortcuts,createStartMenuShortcut:true},mac:{icon:join(dest,'icon.icns')},linux:{icon:join(dest,'icon.png'),category:'Development'},extraResources:[
 ...licenseResources,
 {from:join(root,'hooks'),to:'hq/hooks',filter:['*.mjs']},{from:join(app,'src/renderer/src/card.generated.json'),to:'hq/app/src/renderer/src/card.generated.json'},{from:join(root,'raw/icon.png'),to:'hq/raw/icon.png'},{from:join(root,'.pi'),to:'hq/.pi',filter:['agents/*.md','!agents/echo.md','extensions/iris-hq.ts']},{from:join(root,'AGENTS.md'),to:'hq/AGENTS.md'},{from:join(root,'scripts/update-splash.ps1'),to:'hq/scripts/update-splash.ps1'},{from:join(app,'build','tray.png'),to:'hq/raw/tray.png'},{from:join(app,'build','tray@2x.png'),to:'hq/raw/tray@2x.png'},{from:join(root,'HQ.md'),to:'hq/HQ.md'}]};
await build({projectDir:app,targets:platform.createTarget([target]),config,publish:'never'}); // never auto-publish (CI uploads with gh)
// Before deleting win-unpacked, create a patch zip + manifest for fast updates (Windows NSIS, or --patch alone: no installer).
if(process.platform==='win32'&&(target==='nsis'||patchOnly)){const pkg=JSON.parse(await readFile(join(app,'package.json'),'utf8'));const electronPkg=JSON.parse(await readFile(join(app,'node_modules/electron/package.json'),'utf8'));const resourcesDir=join(root,'release','win-unpacked','resources');const patchName=`Iris HQ-${pkg.version}-patch`;const patchZip=join(root,'release',`${patchName}.zip`);const patchJson=join(root,'release',`${patchName}.json`);const unpackedHash=await hashUnpacked(join(resourcesDir,'app.asar.unpacked'));await tarZip(patchZip,resourcesDir,['app.asar','hq']);const zipStat=await stat(patchZip);const zipHash=await hashFile(patchZip);const manifest={version:pkg.version,electron:electronPkg.version,unpackedHash,sha256:zipHash,size:zipStat.size};await writeFile(patchJson,JSON.stringify(manifest,null,2))}
// The installer is the only thing users run: drop the unpacked build so no old runnable copy is left behind.
if(target!=='dir'||patchOnly)for(const d of ['win-unpacked','win-unpacked.tmp'])await rm(join(root,'release',d),{recursive:true,force:true});
