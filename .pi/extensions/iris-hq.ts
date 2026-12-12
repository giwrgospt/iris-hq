import type {ExtensionAPI,ExtensionContext} from '@earendil-works/pi-coding-agent'
import {spawn} from 'node:child_process'
import {existsSync,mkdirSync,readFileSync,renameSync,unlinkSync,writeFileSync,readdirSync,statSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {homedir} from 'node:os'
import {fileURLToPath} from 'node:url'
const HOOK_OVERRIDE: string | undefined = undefined
const hook=HOOK_OVERRIDE??fileURLToPath(new URL('../../hooks/telemetry.mjs',import.meta.url))
const defaultState=join(dirname(dirname(hook)),'.satoru')
const clean=(value:unknown,n=2000)=>typeof value==='string'?value.slice(0,n):undefined
const num=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:undefined
function usageOf(u:unknown){if(!u||typeof u!=='object')return undefined;const r=u as Record<string,unknown>,o:Record<string,number>={}
 for(const k of ['input','output','cacheRead','cacheWrite','totalTokens']){const v=num(r[k]);if(v!==undefined)o[k]=v}
 const c=r.cost,cost=num(c&&typeof c==='object'?(c as Record<string,unknown>).total:c);if(cost!==undefined)o.cost=cost
 return Object.keys(o).length?o:undefined}
function sumUsage(list:(Record<string,number>|undefined)[]){const t:Record<string,number>={};for(const u of list)if(u)for(const[k,v]of Object.entries(u))t[k]=(t[k]??0)+v;return Object.keys(t).length?t:undefined}
export default function(pi:ExtensionAPI){
 const g=globalThis as Record<symbol,unknown>;const K=Symbol.for('iris-hq.extension');if(g[K])return;g[K]=true
 pi.on('session_shutdown',()=>{g[K]=false})
 let turnUsage:Record<string,number>|undefined;let info:{sessionId:string;cwd:string}|undefined, lastAssistantText='';const seen=new Set<string>();
 function send(event:string,data:Record<string,unknown>={},ctx?:ExtensionContext,flush=false){try{
  if(ctx)info={sessionId:ctx.sessionManager.getSessionId(),cwd:ctx.cwd};if(!info)return;
  if(!process.env.SATORU_DIR&&!existsSync(defaultState)&&!existsSync(join(homedir(),'.satoru')))return;
  const child=spawn('node',[hook,event],{windowsHide:true,stdio:['pipe','ignore','ignore']});child.once('error',()=>{});child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({event,ts:new Date().toISOString(),pid:process.pid,...info,...data}),'utf8');
  // Pi can exit before the last pipe write drains, so only the shutdown handler waits, with a hard bound.
  if(flush)return new Promise<void>(resolve=>{const timer=setTimeout(resolve,1800);const done=()=>{clearTimeout(timer);resolve()};child.once('exit',done);child.once('error',done)});
  child.unref();
 }catch{/* The adapter must never disrupt the Pi session. */}}

 // Phone answers for ask_user_question: <STATE>/ask/<id>.json (question) <-> <id>.answer.json (reply), via rpiv:ask-user:* events.
 {const askDir=()=>join(process.env.SATORU_DIR??defaultState,'ask'),safe=(id:string)=>id.replace(/[^A-Za-z0-9_-]/g,'_').slice(0,100)
  const open=new Map<string,string>();let timer:ReturnType<typeof setInterval>|undefined
  const rm=(f:string)=>{try{unlinkSync(f)}catch{}}
  const close=(id:string)=>{try{const s=safe(id);open.delete(id);rm(join(askDir(),s+'.json'));rm(join(askDir(),s+'.answer.json'));if(!open.size&&timer){clearInterval(timer);timer=undefined}}catch{}}
  const poll=()=>{try{for(const id of [...open.keys()]){const f=join(askDir(),safe(id)+'.answer.json');if(!existsSync(f))continue
   let a:{answers?:unknown;requestId?:unknown}|undefined;try{a=JSON.parse(readFileSync(f,'utf8'))}catch{}rm(f)
   if(a&&Array.isArray(a.answers))pi.events.emit('rpiv:ask-user:answer',{toolCallId:id,answers:a.answers,...(typeof a.requestId==='string'?{requestId:a.requestId}:{})})}}catch{}}
  const trim=(v:unknown,n:number)=>typeof v==='string'?v.trim().slice(0,n):''
  pi.events.on('rpiv:ask-user:prompt',(v:unknown)=>{try{const p=v as {toolCallId?:unknown;questions?:unknown};if(typeof p?.toolCallId!=='string'||!p.toolCallId||!Array.isArray(p.questions))return
   const questions=p.questions.slice(0,8).map((q:any)=>({question:trim(q?.question,500),header:trim(q?.header,60),multiSelect:!!q?.multiSelect,options:(Array.isArray(q?.options)?q.options:[]).slice(0,20).map((o:any)=>({label:trim(o?.label,200),description:trim(o?.description,400)}))}))
   const dir=askDir();mkdirSync(dir,{recursive:true});const f=join(dir,safe(p.toolCallId)+'.json'),tmp=f+'.tmp-'+process.pid
   writeFileSync(tmp,JSON.stringify({id:p.toolCallId,ts:Date.now(),questions}),{mode:0o600});renameSync(tmp,f)
   open.set(p.toolCallId,f);if(!timer){timer=setInterval(poll,700);timer.unref?.()}}catch{}})
  pi.events.on('rpiv:ask-user:blocked',(v:unknown)=>{try{const p=v as {active?:unknown;toolCallId?:unknown};if(p?.active===false&&typeof p.toolCallId==='string')close(p.toolCallId)}catch{}})
  pi.events.on('rpiv:ask-user:answer-result',(v:unknown)=>{try{const p=v as {ok?:unknown;toolCallId?:unknown};if(p?.ok===true&&typeof p.toolCallId==='string')close(p.toolCallId)}catch{}})
  pi.on('session_shutdown',()=>{try{for(const id of [...open.keys()])close(id)}catch{}})}
 pi.on('session_start',(_e,c)=>{seen.clear();lastAssistantText='';send('session_start',{},c)})
 pi.on('session_shutdown',async(_e,c)=>{await send('session_end',{},c,true);info=undefined})
 pi.on('before_agent_start',(_e,c)=>{lastAssistantText='';turnUsage=undefined;send('prompt',{},c)})
 pi.on('agent_end',e=>{try{turnUsage=sumUsage(e.messages.map(m=>m.role==='assistant'?usageOf((m as {usage?:unknown}).usage):undefined))}catch{};const message=[...e.messages].reverse().find(x=>x.role==='assistant');if(message?.role==='assistant'&&Array.isArray(message.content))lastAssistantText=message.content.flatMap(p=>p.type==='text'?[p.text]:[]).join('\n').slice(-8000)})
 pi.on('agent_settled',(_e,c)=>{send('idle',{lastAssistantText,...(turnUsage?{usage:turnUsage}:{})},c);lastAssistantText='';turnUsage=undefined})
 pi.on('tool_result',(e,c)=>{if(e.isError)return;if(e.toolName==='write'||e.toolName==='edit'){const filePath=clean(e.input.path,500);if(filePath)send('file_touch',{filePath},c)}else if(e.toolName==='bash'){const command=clean(e.input.command,600);if(command)send('command',{command},c)}})
 for(const kind of ['created','started','completed','failed'])pi.events.on(`subagents:${kind}`, (value)=>{if(!value||typeof value!=='object')return;const p=value as Record<string,unknown>;const runId=clean(p.id,128), agent=clean(p.type,80),description=clean(p.description,300);if(kind==='started'||kind==='created'){if(runId&&seen.has(runId))return;if(runId)seen.add(runId);send('spawn',{runId,agent,description})}else{if(runId)seen.delete(runId);send('done',{runId,agent,description,finalMessage:clean(p.result),usage:usageOf(p.usage),status:clean(p.status,80)})}})
 // /think <level> (sent by Iris voice): Pi clamps the level to what the model supports.
 const LEVELS=['off','minimal','low','medium','high','xhigh','max'] as const
 pi.registerCommand('think',{description:'Set thinking level: off|minimal|low|medium|high|xhigh|max',handler:async(args,ctx)=>{try{
  const level=String(args??'').trim().toLowerCase() as typeof LEVELS[number]
  if(!LEVELS.includes(level)){ctx.ui.notify(`Thinking level: ${pi.getThinkingLevel()}. Use /think ${LEVELS.join('|')}`,'warning');return}
  pi.setThinkingLevel(level);ctx.ui.notify(`Thinking level: ${pi.getThinkingLevel()}`,'info')
 }catch{/* never disrupt Pi */}}})
}
