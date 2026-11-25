import {readdir,readFile,mkdir,writeFile,rename,copyFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {join,relative} from 'node:path'
import {randomUUID} from 'node:crypto'
const root=fileURLToPath(new URL('../',import.meta.url))
const ART_DIR=fileURLToPath(new URL('../../iris-hq%20characters/',import.meta.url))
const MAP_FILE='Περίτεχνο διαστημικό αρχηγείο pixel art.png'
const ICON_FILE='Σκοτεινός σταθμός Iris HQ.png'
const sharp=createRequire(join(root,'app/package.json'))('sharp')
const src=join(root,'app/src/renderer/src')
const card=JSON.parse(await readFile(join(src,'card.generated.json'),'utf8'))
const cardText=await readFile(join(root,'mission.card.md'),'utf8');const pixelArt=/^ART_STYLE:.*pixel art/mi.test(cardText);const poseKernel=pixelArt?'nearest':'lanczos3'
const out=join(root,'app/public/assets')
const names=new Map(), inventory=[], assigned=new Map(), ids=new Map()
const inspect=async(path)=>{const m=await sharp(path,{animated:false}).metadata();const {data,info}=await sharp(path).ensureAlpha().raw().toBuffer({resolveWithObject:true});let transparent=false;for(let i=3;i<data.length;i+=info.channels) if(data[i]<255){transparent=true;break}return {width:m.width,height:m.pageHeight??m.height,transparent}}
const files=await readdir(ART_DIR,{withFileTypes:true})
const image=/\.(png|gif|jpe?g|webp|bmp)$/iu
const loose=files.filter(f=>f.isFile()&&image.test(f.name)).map(f=>f.name)
if(loose.length!==2||!loose.includes(MAP_FILE)||!loose.includes(ICON_FILE)) throw Error(`Expected only the map and icon at art root; found ${loose.join(', ')}`)
for(const d of files.filter(f=>f.isDirectory())){const n=d.name.toLowerCase().replace(/\s*\([^()]*\)\s*$/u,'');if(names.has(n)||!card.team.some(m=>m.name===n))throw Error(`Unmapped art folder ${d.name}`);names.set(n,d.name)}
for(const m of card.team){const folder=names.get(m.name);if(!folder)throw Error(`Missing folder for ${m.name}`);for(const [pose,d] of Object.entries({front:'south',side:'west',back:'north'})){const p=`${folder}/Idle/rotations/${d}.png`;assigned.set(p,{name:m.name,pose});ids.set(`${m.name}:${pose}`,p)}}
async function scan(dir=''){for(const d of await readdir(join(ART_DIR,dir),{withFileTypes:true})){const id=[dir,d.name].filter(Boolean).join('/'),path=join(ART_DIR,id);if(d.isDirectory())await scan(id);else if(d.isFile()){const usage=assigned.get(id)??(id===MAP_FILE?'office map':id===ICON_FILE?'raw icon':'ignored');inventory.push({file:id,usage,...(image.test(d.name)?await inspect(path):{}),...(d.name==='metadata.json'?{metadata:JSON.parse(await readFile(path,'utf8'))}:{})})}}}
await scan();
const atomic=async(file,data)=>{await mkdir(join(file,'..'),{recursive:true});const tmp=`${file}.tmp-${randomUUID()}`;await writeFile(tmp,data);await rename(tmp,file)}
await atomic(join(root,'proof/part-03-inventory.json'),JSON.stringify(inventory,null,2)+'\n')
const missing=[...assigned.keys()].filter(p=>!inventory.some(x=>x.file===p));if(missing.length)throw Error(`Missing poses: ${missing.join(', ')}`)
async function load(id){const {data,info:{width:w,height:h}}=await sharp(join(ART_DIR,id)).ensureAlpha().raw().toBuffer({resolveWithObject:true});let alpha=false;for(let i=3;i<data.length;i+=4)if(data[i]<255){alpha=true;break}
 if(!alpha){const corners=[0,w-1,w*(h-1),w*h-1].map(i=>[...data.subarray(i*4,i*4+3)]),seen=new Uint8Array(w*h),q=[0,w-1,w*(h-1),w*h-1];for(let i=0;i<q.length;i++){const p=q[i];if(seen[p])continue;seen[p]=1;if(!corners.some(c=>c.every((v,j)=>Math.abs(v-data[p*4+j])<=28)))continue;data[p*4+3]=0;const x=p%w,y=Math.floor(p/w);if(x)q.push(p-1);if(x<w-1)q.push(p+1);if(y)q.push(p-w);if(y<h-1)q.push(p+w)}}
 let l=w,r=-1,t=h,b=-1;for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(data[(y*w+x)*4+3]>10){l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)}if(r<l)throw Error(`Empty sprite: ${id}`);
 return {data,w,h,l,t,width:r-l+1,height:b-t+1}}
const crop=(p,h=p.height)=>sharp(p.data,{raw:{width:p.w,height:p.h,channels:4}}).extract({left:p.l,top:p.t,width:p.width,height:h})
const clear={r:0,g:0,b:0,alpha:0}; const square=async(p,w,h,s,base)=>sharp({create:{width:s,height:s,channels:4,background:clear}}).composite([{input:await p.resize(w,h,{fit:'fill',kernel:poseKernel}).png().toBuffer(),left:Math.floor((s-w)/2),top:base? s-h : Math.floor((s-h)/2)}]).png().toBuffer()
const used=[], palette={};function colour(p){const bins=new Map();for(let i=0;i<p.data.length;i+=4){const [r,g,b,a]=p.data.subarray(i,i+4);const max=Math.max(r,g,b),min=Math.min(r,g,b);if(a<160||max<70||min>220||max-min<32)continue;const k=[r,g,b].map(x=>Math.floor(x/32)*32+16).join(',');bins.set(k,(bins.get(k)||0)+1)}const choices=[...bins].sort((a,b)=>b[1]-a[1]).map(([s])=>s.split(',').map(Number));return choices.find(c=>used.every(u=>Math.hypot(...u.map((v,i)=>v-c[i]))>48))||[145,120,225]}
const output=[], sheet=[], rows=[]
async function put(id,buf){await atomic(join(out,id),buf);const m=await sharp(buf).metadata();output.push({file:id,width:m.width,height:m.height})}
for(const [row,m] of card.team.entries()){
 const poses=await Promise.all(['front','side','back'].map(p=>load(ids.get(`${m.name}:${p}`)))); const scale=Math.floor(232/Math.max(...poses.map(p=>Math.max(p.height,p.width))));if(scale<1)throw Error(`Cannot use an integer scale for ${m.name}`)
 const color=colour(poses[0]);used.push(color);const hex=`#${color.map(x=>x.toString(16).padStart(2,'0')).join('')}`;const dir=`characters/${m.name}`;const a=p=>`./assets/${dir}/${p}.png`
 palette[m.name]={front:a('front_256'),side:a('side_256'),back:a('back_256'),portrait:a('portrait_128'),portraitLarge:a('portrait_512'),colour:hex}
 rows.push({name:m.name, scale, silhouettes:poses.map(p=>[p.width,p.height]), colour:hex});
 for(const [col,pose] of ['front','side','back'].entries()){const p=poses[col],b=await square(crop(p),p.width*scale,p.height*scale,256,true);await put(`${dir}/${pose}_256.png`,b);await put(`${dir}/${pose}_48.png`,await sharp(b).resize(48,48,{kernel:'nearest'}).png().toBuffer());sheet.push({input:await sharp(b).resize(96,96,{kernel:'nearest'}).png().toBuffer(),left:132+col*106,top:35+row*105})}
 const p=poses[0],h=Math.max(1,Math.round(p.height*.45)),s=Math.max(p.width,h);const head=await square(crop(p,h),p.width,h,s,false);
 for(const size of [512,128])await put(`${dir}/portrait_${size}.png`,await sharp(head).resize(size,size,{kernel:'nearest'}).png().toBuffer())
 sheet.push({input:await sharp(head).resize(80,80,{kernel:'nearest'}).png().toBuffer(),left:454,top:44+row*105});
}
await put('office/office_full_map.png',await sharp(join(ART_DIR,MAP_FILE)).resize(1448,1086,{kernel:poseKernel}).png().toBuffer());
await mkdir(join(root,'raw'),{recursive:true});await copyFile(join(ART_DIR,ICON_FILE),join(root,'raw/icon.png'));
await atomic(join(src,'officeAssets.ts'),`export const OFFICE_MAP = './assets/office/office_full_map.png'\nexport const SPRITES: Record<string,{front:string;side:string;back:string;portrait:string;portraitLarge:string;colour:string}> = ${JSON.stringify(palette,null,2)}\nexport { ROOM_REGIONS, ROOM_SEATS, ROOM_DOORS, NODES, EDGES, ROOM_NODE, WORK_HOME } from './office-model'\n`);
const labels=rows.map((r,i)=>`<text x="13" y="${72+i*105}">${r.name} ×${r.scale}</text><rect x="14" y="${82+i*105}" width="45" height="16" fill="${r.colour}"/><path d="M 130 ${133+i*105} H 446" stroke="#66528e"/>`).join('');
const bg=Buffer.from(`<svg width="560" height="${45+rows.length*105}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#14111e"/><g fill="#e6ddf6" font-family="monospace" font-size="15"><text x="132" y="24">Front       West        Back        Portrait</text>${labels}</g></svg>`);
await atomic(join(root,'proof/part-03-contact.png'),await sharp(bg).composite(sheet).png().toBuffer());
await atomic(join(root,'proof/part-03-output.json'),JSON.stringify({sources:inventory.length,westVisualCheck:['first card member','frontend member'],rows,output},null,2)+'\n');
console.log(`${inventory.length} source files, ${output.length} output images; proof/part-03-contact.png`);
