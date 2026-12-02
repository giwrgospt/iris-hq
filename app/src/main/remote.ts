import {randomBytes} from 'node:crypto'
import {join} from 'node:path'
import {readFile} from 'node:fs/promises'
import {writeJson} from '../../../hooks/state-lib.mjs'
import {oneLine} from './actions'
import type {Lang,RemoteStatus} from '../contracts'

export type NotifyItem={kind:'plan'|'approval';id:string;title:string;project:string}
export type RemoteActions={decidePlan(project:string,d:'approve'|'reject',note:string):unknown;decideApproval(project:string,id:string,d:'approve'|'reject',note:string):unknown}
export type RemoteOpts={getLang?:()=>Lang;stateDir:string;actions:RemoteActions;fetch?:typeof fetch;now?:()=>number;sleep?:(ms:number)=>Promise<void>;currentPlanKey?:(project:string)=>Promise<string|null>;openUrl?:()=>Promise<string|null>}
type Cfg={enabled:boolean;server:string;notifyTopic:string;replyTopic:string}
const topic=()=>'iris-'+randomBytes(18).toString('base64url'),DAY=86400000
const isCfg=(c:unknown):c is Cfg=>{const o=c as Cfg;return !!o&&typeof o.enabled==='boolean'&&typeof o.server==='string'&&/^https:\/\//.test(o.server)&&typeof o.notifyTopic==='string'&&!!o.notifyTopic&&typeof o.replyTopic==='string'&&!!o.replyTopic}

const RS={el:{title:'🔔 Χρειάζεται την έγκρισή σου',approve:'Έγκριση',reject:'Απόρριψη',open:'Άνοιγμα',note:'από κινητό',test:'Δοκιμή ειδοποίησης ✓'},en:{title:'🔔 Your approval is needed',approve:'Approve',reject:'Reject',open:'Open',note:'from mobile',test:'Test notification ✓'}}
export function createRemote(opts:RemoteOpts){
 const rs=()=>RS[opts.getLang?.()??'el']

 const doFetch=opts.fetch??((...a:Parameters<typeof fetch>)=>fetch(...a)),now=opts.now??Date.now,wait=opts.sleep??((ms:number)=>new Promise<void>(r=>setTimeout(r,ms)))
 const file=join(opts.stateDir,'remote.json')
 const nonces=new Map<string,{kind:'plan'|'approval';id:string;project:string;expires:number;planKey?:string}>()
 let cfg:Cfg|null=null,connected=false,lastError:string|null=null,run=0,abort:AbortController|null=null
 async function load():Promise<Cfg>{
  if(cfg)return cfg
  let c:unknown=null;try{c=JSON.parse(await readFile(file,'utf8'))}catch{/* first use */}
  if(!isCfg(c)){c={enabled:false,server:'https://ntfy.sh',notifyTopic:topic(),replyTopic:topic()};await writeJson(file,c)}
  return cfg=c as Cfg
 }
 const msg=(e:unknown)=>oneLine(e instanceof Error?e.message:String(e)).slice(0,200)
 async function publish(body:object){const c=await load(),r=await doFetch(c.server,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({topic:c.notifyTopic,...body})});if(!r.ok)throw Error(`HTTP ${r.status}`)}
 async function notify(item:NotifyItem):Promise<void>{
  try{const c=await load();if(!c.enabled)return
   for(const [k,v] of nonces)if(v.expires<=now())nonces.delete(k)
   const nonce=randomBytes(16).toString('base64url');nonces.set(nonce,{kind:item.kind,id:item.id,project:item.project,expires:now()+DAY,planKey:item.kind==='plan'?item.title:undefined})
   const url=`${c.server}/${c.replyTopic}`,btn=(label:string,decision:string)=>({action:'http',label,url,method:'POST',body:JSON.stringify({nonce,decision}),clear:true})
   const open=await opts.openUrl?.().catch(()=>null)
   await publish({title:rs().title,message:`${item.project}: ${oneLine(item.title).slice(0,120)}`,actions:[btn(rs().approve,'approve'),btn(rs().reject,'reject'),...(open?[{action:'view',label:rs().open,url:open}]:[])]})
  }catch(e){lastError=msg(e)}
 }
 async function handle(line:string){
  let ev:{event?:string;message?:string};try{ev=JSON.parse(line)}catch{return}
  if(ev.event!=='message'||typeof ev.message!=='string')return
  let m:{nonce?:unknown;decision?:unknown};try{m=JSON.parse(ev.message)}catch{return}
  if(!m||typeof m.nonce!=='string'||(m.decision!=='approve'&&m.decision!=='reject'))return
  const n=nonces.get(m.nonce);if(!n)return
  nonces.delete(m.nonce);if(n.expires<=now())return
  try{if(n.kind==='plan'){const cur=await opts.currentPlanKey?.(n.project);if(!cur||cur!==n.planKey)return}
  if(n.kind==='plan')await opts.actions.decidePlan(n.project,m.decision,rs().note);else await opts.actions.decideApproval(n.project,n.id,m.decision,rs().note)}catch(e){lastError=msg(e)}
 }
 async function loop(my:number){
  let delay=2000
  while(run===my){
   const ac=abort=new AbortController()
   try{const c=await load(),r=await doFetch(`${c.server}/${c.replyTopic}/json`,{signal:ac.signal});if(!r.ok||!r.body)throw Error(`HTTP ${r.status}`)
    connected=true;lastError=null;delay=2000
    const rd=r.body.getReader(),dc=new TextDecoder();let buf=''
    for(;;){const {done,value}=await rd.read();if(done)break;buf+=dc.decode(value,{stream:true});let i;while((i=buf.indexOf('\n'))>=0){const l=buf.slice(0,i).trim();buf=buf.slice(i+1);if(l)await handle(l)}}
   }catch(e){if(run!==my)break;lastError=msg(e)}
   connected=false
   if(run!==my)break
   await wait(delay);delay=Math.min(delay*2,60000)
  }
  if(run===my)connected=false
 }
 function start(){stop();const my=++run;void loop(my).catch(e=>{lastError=msg(e)})}
 function stop(){run++;abort?.abort();abort=null;connected=false}
 async function status():Promise<RemoteStatus>{const c=await load();return {enabled:c.enabled,server:c.server,notifyTopic:c.notifyTopic,subscribeUrl:`${c.server}/${c.notifyTopic}`,connected,lastError}}
 async function set(enabled:boolean){const c=await load();if(c.enabled!==enabled){cfg={...c,enabled};await writeJson(file,cfg)}if(enabled)start();else stop();return status()}
 async function test(){try{await publish({title:'Iris HQ',message:rs().test});return {ok:true}}catch(e){return {ok:false,error:msg(e)}}}
 async function init(){if((await load()).enabled)start()}
 return {status,set,test,notify,init,stop}
}
