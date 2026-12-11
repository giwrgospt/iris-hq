import {randomBytes} from 'node:crypto'
import {join} from 'node:path'
import {readFile} from 'node:fs/promises'
import {writeJson} from '../../../hooks/state-lib.mjs'
import {oneLine} from './actions'
import type {Lang,RemoteStatus} from '../contracts'

export type NotifyItem={kind:'plan'|'approval';id:string;title:string;project:string}
export type RemoteOpts={getLang?:()=>Lang;stateDir:string;fetch?:typeof fetch;openUrl?:()=>Promise<string|null>}
type Cfg={enabled:boolean;server:string;notifyTopic:string;replyTopic:string}
const topic=()=>'iris-'+randomBytes(18).toString('base64url')
const isCfg=(c:unknown):c is Cfg=>{const o=c as Cfg;return !!o&&typeof o.enabled==='boolean'&&typeof o.server==='string'&&/^https:\/\//.test(o.server)&&typeof o.notifyTopic==='string'&&!!o.notifyTopic&&typeof o.replyTopic==='string'&&!!o.replyTopic}

const RS={el:{title:'🔔 Χρειάζεται την έγκρισή σου',open:'Άνοιγμα',test:'Δοκιμή ειδοποίησης ✓'},en:{title:'🔔 Your approval is needed',open:'Open',test:'Test notification ✓'}}
export function createRemote(opts:RemoteOpts){
 const rs=()=>RS[opts.getLang?.()??'el']

 const doFetch=opts.fetch??((...a:Parameters<typeof fetch>)=>fetch(...a))
 const file=join(opts.stateDir,'remote.json')
 let cfg:Cfg|null=null,lastError:string|null=null
 async function load():Promise<Cfg>{
  if(cfg)return cfg
  let c:unknown=null;try{c=JSON.parse(await readFile(file,'utf8'))}catch{/* first use */}
  if(!isCfg(c)){/* replyTopic is unused (legacy remote.json compat) */c={enabled:false,server:'https://ntfy.sh',notifyTopic:topic(),replyTopic:topic()};await writeJson(file,c)}
  return cfg=c as Cfg
 }
 const msg=(e:unknown)=>oneLine(e instanceof Error?e.message:String(e)).slice(0,200)
 async function publish(body:object){const c=await load(),r=await doFetch(c.server,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({topic:c.notifyTopic,...body})});if(!r.ok)throw Error(`HTTP ${r.status}`);lastError=null}
 async function notify(item:NotifyItem):Promise<void>{
  try{const c=await load();if(!c.enabled)return
   const open=await opts.openUrl?.().catch(()=>null)
   await publish({title:rs().title,message:`${item.project}: ${oneLine(item.title).slice(0,120)}`,actions:open?[{action:'view',label:rs().open,url:open}]:[]})
  }catch(e){lastError=msg(e)}
 }
 async function status():Promise<RemoteStatus>{const c=await load();return {enabled:c.enabled,server:c.server,notifyTopic:c.notifyTopic,subscribeUrl:`${c.server}/${c.notifyTopic}`,connected:c.enabled&&lastError===null,lastError}}
 async function set(enabled:boolean){const c=await load();if(c.enabled!==enabled){cfg={...c,enabled};await writeJson(file,cfg)}return status()}
 async function test(){try{await publish({title:'Iris HQ',message:rs().test});return {ok:true}}catch(e){return {ok:false,error:msg(e)}}}
 async function init(){await load()}
 return {status,set,test,notify,init}
}
