import {randomBytes,randomUUID,timingSafeEqual} from 'node:crypto'
import {createServer,type IncomingMessage,type Server,type ServerResponse} from 'node:http'
import {execFile} from 'node:child_process'
import {dirname,join,resolve,sep,extname} from 'node:path'
import {mkdir,readdir,stat,readFile,rename,unlink,writeFile} from 'node:fs/promises'
import {redact} from '../../../hooks/state-lib.mjs'
import {oneLine} from './actions'
import {t as L} from './i18n'
import type {Lang,Board,LogEvent,MobileStatus,Project} from '../contracts'

export type MobileExec=(cmd:string,args:string[])=>Promise<{stdout:string}>
export type MobileState={get():Promise<{activeProject:string|null;projects:Project[]}>;getProject(slug:string):Promise<Board|null>;getRecentEvents(limit?:number):Promise<LogEvent[]>}
export type MobileActions={decidePlan(p:string,d:'approve'|'reject'|'changes',n:string):Promise<{ok:boolean;error?:string}>;decideApproval(p:string,id:string,d:'approve'|'reject'|'discuss',n:string):Promise<{ok:boolean;error?:string}>;approveAllApprovals(p:string,n:string):Promise<{ok:boolean;count?:number;error?:string}>}
export type MobileOpts={getLang?:()=>Lang;stateDir:string;staticDir:string;state:MobileState;actions:MobileActions;inject(text:string):Promise<{injected:boolean;reason?:string}>;exec?:MobileExec;platform?:NodeJS.Platform;env?:NodeJS.ProcessEnv;now?:()=>number;startPi?():Promise<{ok:boolean;error?:string}>;update?:{check():Promise<{current:string;available:string|null}>;install():Promise<{ok:boolean;error?:string}>;piBusy():Promise<boolean>};piStatus?():Promise<{attached:boolean;running:boolean}>;voice?:{get():{enabled:boolean;running:boolean};set(enabled:boolean):Promise<{enabled:boolean;running:boolean}>}}
type Cfg={enabled:boolean;port:number;token:string}
// writeJson redacts keys named "token"; the pairing token must be stored verbatim, so write atomically here.
async function writeJson(file:string,data:unknown){await mkdir(dirname(file),{recursive:true});const tmp=`${file}.tmp-${randomUUID()}`;try{await writeFile(tmp,JSON.stringify(data,null,2),{flag:'wx',mode:0o600});for(let i=0;;i++){try{await rename(tmp,file);break}catch(e){if(i>=40||!['EPERM','EACCES','EBUSY'].includes((e as NodeJS.ErrnoException).code??''))throw e;await new Promise(r=>setTimeout(r,50+i*10))}}}finally{await unlink(tmp).catch(()=>{})}}
const newToken=()=>randomBytes(32).toString('base64url')
const isCfg=(c:unknown):c is Cfg=>{const o=c as Cfg;return !!o&&typeof o.enabled==='boolean'&&Number.isInteger(o.port)&&o.port>=0&&o.port<65536&&typeof o.token==='string'&&o.token.length>=32}
const defaultExec:MobileExec=(cmd,args)=>new Promise((ok,fail)=>execFile(cmd,args,{timeout:15000,windowsHide:true,maxBuffer:4_000_000},(e,stdout,stderr)=>{if(e){Object.assign(e,{stdout:String(stdout),stderr:String(stderr)});fail(e)}else ok({stdout:String(stdout)})}))
const TYPES:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.json':'application/json','.ico':'image/x-icon','.woff2':'font/woff2','.map':'application/json'}
const CSP="default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'"
const hostOk=(h:string|undefined)=>{if(!h)return false;const n=h.toLowerCase().replace(/:\d+$/,'');return n==='localhost'||n==='127.0.0.1'||n.endsWith('.ts.net')}
const slim=(t:{id:string;title:string;owner:string;status?:string})=>({id:t.id,title:t.title,owner:t.owner,status:t.status??'planned'})
class HttpErr extends Error{constructor(readonly code:number){super(String(code))}}

const MS={el:{note:'από κινητό',noTs:'Το Tailscale δεν βρέθηκε'},en:{note:'from mobile',noTs:'Tailscale not found'}}
export function createMobile(opts:MobileOpts){
  const lang=()=>opts.getLang?.()??'el',ms=()=>MS[lang()]

 const exec=opts.exec??defaultExec,now=opts.now??Date.now,file=join(opts.stateDir,'mobile.json'),root=resolve(opts.staticDir)
 let cfg:Cfg|null=null,server:Server|null=null,boundPort:number|null=null,lastError:string|null=null,serving=false,fails:number[]=[]
 const fullMsg=(e:unknown)=>{const x=e as {stdout?:string;stderr?:string;message?:string};const t=[x?.message,x?.stdout,x?.stderr].filter(Boolean).join(' ');const urls=t.match(/https:\/\/login\.tailscale\.com\/\S+/g)??[];const base=oneLine(t.replace(/https:\/\/login\.tailscale\.com\/\S+/g,'')).slice(0,300);return (base+' '+urls.join(' ')).trim().slice(0,400)}
 const msg=(e:unknown)=>oneLine(e instanceof Error?e.message:String(e)).slice(0,200)
 async function load():Promise<Cfg>{
  if(cfg)return cfg
  let c:unknown=null;try{c=JSON.parse(await readFile(file,'utf8'))}catch{/* first use */}
  if(!isCfg(c)){c={enabled:false,port:47821,token:newToken()};await writeJson(file,c)}
  return cfg=c as Cfg
 }
 const send=(res:ServerResponse,code:number,body:unknown)=>{const s=JSON.stringify(body);res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(s)}
 function authed(req:IncomingMessage,token:string){
  const m=/^Bearer (.+)$/.exec(String(req.headers.authorization??''));if(!m)return false
  const a=Buffer.from(m[1]),b=Buffer.from(token);return a.length===b.length&&timingSafeEqual(a,b)
 }
 async function body(req:IncomingMessage,max=8192):Promise<Record<string,unknown>>{
  if(!/^application\/json\b/i.test(String(req.headers['content-type']??'')))throw new HttpErr(400)
  const chunks:Buffer[]=[];let n=0
  for await(const c of req){n+=(c as Buffer).length;if(n>max)throw new HttpErr(413);chunks.push(c as Buffer)}
  try{const v=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!v||typeof v!=='object'||Array.isArray(v))throw 0;return v as Record<string,unknown>}catch{throw new HttpErr(400)}
 }
 async function active(){const {activeProject}=await opts.state.get();return activeProject}
 async function board(){
  const {activeProject,projects}=await opts.state.get(),b=activeProject?await opts.state.getProject(activeProject):null
  if(!activeProject||!b)return {project:null,plan:null,tasks:[],approvals:[],agents:[]}
  const p=projects.find(x=>x.slug===activeProject)
  return {project:{slug:activeProject,name:p?.name??b.project?.name??activeProject},
   plan:b.plan?{title:oneLine(b.plan.title),status:b.plan.status,tasks:b.plan.tasks.map(t=>slim({...t,title:oneLine(t.title)}))}:null,
   tasks:b.tasks.map(t=>slim({...t,title:oneLine(t.title)})),
   approvals:b.approvals.filter(a=>a.status==='pending').map(a=>({id:a.id,title:oneLine(a.title),risk:a.risk,reason:oneLine(a.reason??'')})),
   agents:Object.entries(b.agents?.agents??{}).map(([name,a])=>({name,state:a.state,...(a.task?{task:oneLine(a.task)}:{})}))}
 }
 const askSafe=(id:string)=>id.replace(/[^A-Za-z0-9_-]/g,'_').slice(0,100)
 type AskQ={question:string;header:string;multiSelect:boolean;options:{label:string;description:string}[]}
 async function openQuestion():Promise<{id:string;ts:number;questions:AskQ[]}|null>{
  const dir=join(opts.stateDir,'ask');let best:{id:string;ts:number;questions:AskQ[]}|null=null
  try{for(const f of await readdir(dir)){if(!/^[A-Za-z0-9_-]+\.json$/.test(f)||f.endsWith('.answer.json'))continue
   try{const j=JSON.parse(await readFile(join(dir,f),'utf8')),m=(await stat(join(dir,f))).mtimeMs,ts=typeof j.ts==='number'?j.ts:m
    if(typeof j.id!=='string'||!Array.isArray(j.questions)||now()-ts>7200000||(best&&best.ts>=ts))continue
    best={id:j.id,ts,questions:j.questions.slice(0,8).map((q:any)=>({question:oneLine(redact(String(q?.question??''))).slice(0,500),header:oneLine(redact(String(q?.header??''))).slice(0,60),multiSelect:!!q?.multiSelect,options:(Array.isArray(q?.options)?q.options:[]).slice(0,20).map((o:any)=>({label:oneLine(redact(String(o?.label??''))).slice(0,200),description:oneLine(redact(String(o?.description??''))).slice(0,400)}))}))}}catch{/* skip bad file */}}}catch{/* no dir */}
  return best
 }
 async function replies(){
  const ev=await opts.state.getRecentEvents(200),out:{ts:string;text:string}[]=[]
  for(const e of ev){if(e.type==='idle'&&typeof e.payload?.reply==='string'&&e.payload.reply)out.push({ts:e.ts,text:redact(e.payload.reply).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'').slice(0,4000)})}
  return {replies:out.sort((a,b)=>Date.parse(b.ts)-Date.parse(a.ts)).slice(0,10)}
 }
 async function api(req:IncomingMessage,res:ServerResponse,path:string){
  const method=req.method
  if(method==='GET'&&path==='/api/board'){const q=await openQuestion();return send(res,200,{...await board(),question:q?{id:q.id,questions:q.questions}:null})}
  if(method==='POST'&&path==='/api/answer'){
   const b=await body(req),bad=()=>send(res,400,{ok:false,error:'Invalid request'})
   if(typeof b.id!=='string'||!b.id||b.id.length>200||!Array.isArray(b.answers)||b.answers.length>8)return bad()
   const q=await openQuestion();if(!q||q.id!==b.id)return send(res,200,{ok:false,error:'No open question'})
   const seen=new Set<number>(),answers:{questionIndex:number;optionIndexes:number[]}[]=[]
   for(const a of b.answers as any[]){const qi=a?.questionIndex,oi=a?.optionIndexes
    if(!Number.isInteger(qi)||qi<0||qi>=q.questions.length||seen.has(qi)||!Array.isArray(oi))return bad()
    const qq=q.questions[qi];if(oi.length>20||!oi.every((i:unknown)=>Number.isInteger(i)&&(i as number)>=0&&(i as number)<qq.options.length)||new Set(oi).size!==oi.length)return bad()
    if(qq.multiSelect?oi.length<1:oi.length!==1)return bad()
    seen.add(qi);answers.push({questionIndex:qi,optionIndexes:oi})}
   if(seen.size!==q.questions.length)return bad()
   await writeJson(join(opts.stateDir,'ask',askSafe(q.id)+'.answer.json'),{answers,requestId:randomUUID()})
   return send(res,200,{ok:true})
  }
  if(method==='GET'&&path==='/api/replies')return send(res,200,await replies())
  if(method==='POST'&&path==='/api/decide'){
   const b=await body(req),kind=b.kind,decision=b.decision,note=b.note===undefined?'':b.note
   if(kind==='all-approvals'){if(decision!=='approve'||typeof note!=='string'||note.length>500||b.id!==undefined)return send(res,400,{ok:false,error:'Invalid request'})
    const proj=await active();if(!proj)return send(res,200,{ok:false,error:'No active project'})
    const r=await opts.actions.approveAllApprovals(proj,oneLine(note)||ms().note)
    return send(res,200,{ok:!!r?.ok,count:r?.count??0,...(r?.error?{error:oneLine(String(r.error))}:{})})}
   if((kind!=='plan'&&kind!=='approval')||(decision!=='approve'&&decision!=='changes'&&decision!=='reject')||typeof note!=='string'||note.length>500||(kind==='approval'&&(typeof b.id!=='string'||!b.id||b.id.length>100)))return send(res,400,{ok:false,error:'Invalid request'})
   const proj=await active();if(!proj)return send(res,200,{ok:false,error:'No active project'})
   const n=oneLine(note)||ms().note
   const r=kind==='plan'?await opts.actions.decidePlan(proj,decision,n):await opts.actions.decideApproval(proj,b.id as string,decision==='changes'?'discuss':decision,n)
   return send(res,200,{ok:!!r?.ok,...(r?.error?{error:oneLine(String(r.error))}:{})})
  }
  if(method==='GET'&&path==='/api/status'){
   const pi=opts.piStatus?await opts.piStatus():{attached:false,running:false},v=opts.voice?.get()??{enabled:true,running:false}
   return send(res,200,{lang:lang(),pi:{attached:!!pi.attached,running:!!pi.running},voice:{enabled:!!v.enabled,running:!!v.running}})
  }
  if(method==='GET'&&path==='/api/update'){const r=opts.update?await opts.update.check():{current:'',available:null};return send(res,200,{current:r.current,available:r.available})}
  if(method==='POST'&&path==='/api/update'){
   await body(req);if(!opts.update)return send(res,200,{ok:false,error:'Not available'})
   if(await opts.update.piBusy())return send(res,200,{ok:false,error:L(lang(),'mobileUpdatePiBusy')})
   const r=await opts.update.install();return send(res,200,{ok:!!r?.ok,...(r?.error?{error:oneLine(String(r.error))}:{})})
  }
  if(method==='POST'&&path==='/api/pi/start'){
   await body(req);if(!opts.startPi)return send(res,200,{ok:false,error:'Not available'})
   const r=await opts.startPi();return send(res,200,{ok:!!r?.ok,...(r?.error?{error:oneLine(String(r.error))}:{})})
  }
  if(method==='POST'&&path==='/api/voice'){
   const b=await body(req);if(typeof b.enabled!=='boolean')return send(res,400,{ok:false,error:'Invalid request'})
   if(!opts.voice)return send(res,200,{ok:false,error:'Not available'})
   const v=await opts.voice.set(b.enabled);return send(res,200,{ok:true,voice:{enabled:!!v.enabled,running:!!v.running}})
  }
  if(method==='POST'&&path==='/api/message'){
   const b=await body(req);if(typeof b.text!=='string'||!b.text.trim()||b.text.length>2000)return send(res,400,{ok:false,error:'Invalid text'})
   const t=oneLine('[κινητό] '+oneLine(b.text));if(opts.startPi){try{await opts.startPi()}catch{/* inject reports */}}
    const r=await opts.inject(t)
   return send(res,200,{ok:true,injected:!!r.injected,...(r.reason?{reason:r.reason}:{})})
  }
  if(method==='POST'&&path==='/api/image'){
   const b=await body(req,12*1024*1024),cap=b.caption===undefined?'':b.caption
   if(typeof b.data!=='string'||typeof cap!=='string'||cap.length>500)return send(res,400,{ok:false,error:'Invalid image'})
   const buf=Buffer.from(b.data.replace(/^data:[^,]*;base64,/i,'').replace(/\s/g,''),'base64')
   if(!buf.length)return send(res,400,{ok:false,error:'Invalid image'})
   if(buf.length>8*1024*1024)return send(res,413,{ok:false,error:'Image too large'})
   const ext=buf.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))?'png':buf.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff]))?'jpg':buf.length>=12&&buf.toString('latin1',0,4)==='RIFF'&&buf.toString('latin1',8,12)==='WEBP'?'webp':''
   if(!ext)return send(res,400,{ok:false,error:'Invalid image'})
   const dir=join(opts.stateDir,'mobile-inbox'),stamp=new Date(now()).toISOString().replace(/[-:]/g,'').replace('T','-').slice(0,15),abs=join(dir,`mobile-${stamp}-${randomBytes(2).toString('hex')}.${ext}`)
   await mkdir(dir,{recursive:true});await writeFile(abs,buf,{mode:0o600})
   try{const old=(await readdir(dir)).filter(f=>/^mobile-.+\.(png|jpg|webp)$/.test(f)).sort().reverse().slice(50);for(const f of old)await unlink(join(dir,f)).catch(()=>{})}catch{/* best effort */}
   if(opts.startPi){try{await opts.startPi()}catch{/* inject reports */}}
   const r=await opts.inject(oneLine('[κινητό] screenshot: '+abs+(cap.trim()?' — '+oneLine(cap):'')))
   return send(res,200,{ok:true,injected:!!r.injected,...(r.reason?{reason:r.reason}:{})})
  }
  send(res,404,{ok:false,error:'Not found'})
 }
 async function serveStatic(res:ServerResponse,path:string){
  let rel:string|null=null
  if(path==='/')rel='mobile.html';else if(path==='/mobile.webmanifest')rel=path.slice(1);else if(/^\/assets\/.+$/.test(path)||/^\/icon[^/]*\.png$/.test(path))rel=path.slice(1)
  if(rel){try{rel=decodeURIComponent(rel)}catch{rel=null}}
  if(rel&&rel.split(/[\/]/).some(x=>x==='..'||x.startsWith('.')))rel=null
  const full=rel&&!rel.includes('\0')?resolve(root,rel):null
  if(!full||!full.startsWith(root+sep))return send(res,404,{ok:false,error:'Not found'})
  try{const data=await readFile(full),type=TYPES[extname(full).toLowerCase()];if(!type)throw 0
   const h:Record<string,string>={'Content-Type':type,'X-Content-Type-Options':'nosniff'};if(type.startsWith('text/html'))h['Content-Security-Policy']=CSP
   res.writeHead(200,h);res.end(data)}catch{send(res,404,{ok:false,error:'Not found'})}
 }
 async function route(req:IncomingMessage,res:ServerResponse){
  if(!hostOk(req.headers.host))return send(res,403,{ok:false,error:'Forbidden'})
  const post=req.method==='POST';if(post){const o=req.headers.origin;if(o!==undefined){let h='';try{h=new URL(o).hostname}catch{/* bad */}if(!h||!hostOk(h))return send(res,403,{ok:false,error:'Forbidden'})}}
  const path=new URL(req.url??'/','http://x').pathname
  if(path==='/api'||path.startsWith('/api/')){
   const t=now();fails=fails.filter(x=>t-x<300000);if(fails.length>10)return send(res,429,{ok:false,error:'Too many attempts'})
   if(!authed(req,(await load()).token)){fails.push(t);return send(res,401,{ok:false,error:'Unauthorized'})}
   return api(req,res,path)
  }
  if(req.method!=='GET'&&req.method!=='HEAD')return send(res,405,{ok:false,error:'Method not allowed'})
  return serveStatic(res,path)
 }
 const listen=(port:number)=>new Promise<void>((ok,fail)=>{
  const s=createServer((req,res)=>{route(req,res).catch(e=>{if(!res.headersSent)send(res,e instanceof HttpErr?e.code:500,{ok:false,error:e instanceof HttpErr?'Rejected':'Server error'});else res.end()})})
  s.once('error',fail);s.listen(port,'127.0.0.1',()=>{s.off('error',fail);server=s;boundPort=(s.address() as {port:number}).port;ok()})
 })
 async function unlisten(){const s=server;server=null;boundPort=null;if(s){s.closeAllConnections?.();await new Promise<void>(r=>s.close(()=>r()))}}
 const missing=(e:unknown)=>(e as NodeJS.ErrnoException)?.code==='ENOENT'
 let tsBin='tailscale'
 const ts=async(args:string[])=>{try{return await exec(tsBin,args)}catch(e){
  if(!missing(e)||(opts.platform??process.platform)!=='win32')throw e
  const env=opts.env??process.env,dirs=[env.ProgramFiles??'C:\\Program Files',env['ProgramFiles(x86)']].filter(Boolean) as string[]
  for(const d of dirs){const b=join(d,'Tailscale','tailscale.exe');try{const r=await exec(b,args);tsBin=b;return r}catch(e2){if(!missing(e2)){tsBin=b;throw e2}}}
  throw e}}
 async function dns():Promise<{state:MobileStatus['tailscale'];dns:string|null}>{
  try{const j=JSON.parse((await ts(['status','--json'])).stdout),d=typeof j?.Self?.DNSName==='string'?j.Self.DNSName.replace(/\.$/,''):null
   return {state:serving&&d?'serving':'stopped',dns:d}}catch(e){return {state:missing(e)?'missing':'stopped',dns:null}}
 }
 async function status():Promise<MobileStatus>{
  const c=await load(),t=await dns(),ok=c.enabled&&t.state==='serving'&&t.dns
  return {enabled:c.enabled,port:boundPort??c.port,tailscale:t.state,pairUrl:ok?`https://${t.dns}/#k=${c.token}`:null,lastError}
 }
 async function begin(){
  const c=await load();lastError=null
  try{if(!server)await listen(c.port)}catch(e){lastError=msg(e);return}
  try{await ts(['serve','--bg',String(boundPort)]);serving=true}catch(e){serving=false;lastError=missing(e)?ms().noTs:fullMsg(e)}
 }
 async function end(){
  if(serving||server){try{await ts(['serve','--https=443','off'])}catch(e){if(!missing(e))lastError=msg(e)}}
  serving=false;await unlisten()
 }
 async function set(enabled:boolean){
  const c=await load()
  if(c.enabled!==enabled){cfg={...c,enabled};await writeJson(file,cfg)}
  if(enabled)await begin();else await end()
  return status()
 }
 async function rotateKey(){const c=await load();cfg={...c,token:newToken()};await writeJson(file,cfg);fails=[];return status()}
 async function init(){if((await load()).enabled)await begin()}
 async function stop(){serving=false;await unlisten()}
 return {status,set,rotateKey,init,stop,port:()=>boundPort}
}
