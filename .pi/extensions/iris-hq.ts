import type {ExtensionAPI,ExtensionContext} from '@earendil-works/pi-coding-agent'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {homedir} from 'node:os'
import {fileURLToPath} from 'node:url'
const HOOK_OVERRIDE: string | undefined = undefined
const hook=HOOK_OVERRIDE??fileURLToPath(new URL('../../hooks/telemetry.mjs',import.meta.url))
const defaultState=join(dirname(dirname(hook)),'.satoru')
const clean=(value:unknown,n=2000)=>typeof value==='string'?value.slice(0,n):undefined
export default function(pi:ExtensionAPI){
 const g=globalThis as Record<symbol,unknown>;const K=Symbol.for('iris-hq.extension');if(g[K])return;g[K]=true
 pi.on('session_shutdown',()=>{g[K]=false})
 let info:{sessionId:string;cwd:string}|undefined, lastAssistantText='';const seen=new Set<string>();
 function send(event:string,data:Record<string,unknown>={},ctx?:ExtensionContext,flush=false){try{
  if(ctx)info={sessionId:ctx.sessionManager.getSessionId(),cwd:ctx.cwd};if(!info)return;
  if(!process.env.SATORU_DIR&&!existsSync(defaultState)&&!existsSync(join(homedir(),'.satoru')))return;
  const child=spawn('node',[hook,event],{windowsHide:true,stdio:['pipe','ignore','ignore']});child.once('error',()=>{});child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({event,ts:new Date().toISOString(),pid:process.pid,...info,...data}),'utf8');
  // Pi can exit before the last pipe write drains, so only the shutdown handler waits, with a hard bound.
  if(flush)return new Promise<void>(resolve=>{const timer=setTimeout(resolve,1800);const done=()=>{clearTimeout(timer);resolve()};child.once('exit',done);child.once('error',done)});
  child.unref();
 }catch{/* The adapter must never disrupt the Pi session. */}}
 pi.on('session_start',(_e,c)=>{seen.clear();lastAssistantText='';send('session_start',{},c)})
 pi.on('session_shutdown',async(_e,c)=>{await send('session_end',{},c,true);info=undefined})
 pi.on('before_agent_start',(_e,c)=>{lastAssistantText='';send('prompt',{},c)})
 pi.on('agent_end',e=>{const message=[...e.messages].reverse().find(x=>x.role==='assistant');if(message?.role==='assistant'&&Array.isArray(message.content))lastAssistantText=message.content.flatMap(p=>p.type==='text'?[p.text]:[]).join('\n').slice(-8000)})
 pi.on('agent_settled',(_e,c)=>{send('idle',{lastAssistantText},c);lastAssistantText=''})
 pi.on('tool_result',(e,c)=>{if(e.isError)return;if(e.toolName==='write'||e.toolName==='edit'){const filePath=clean(e.input.path,500);if(filePath)send('file_touch',{filePath},c)}else if(e.toolName==='bash'){const command=clean(e.input.command,600);if(command)send('command',{command},c)}})
 for(const kind of ['created','started','completed','failed'])pi.events.on(`subagents:${kind}`, (value)=>{if(!value||typeof value!=='object')return;const p=value as Record<string,unknown>;const runId=clean(p.id,128), agent=clean(p.type,80),description=clean(p.description,300);if(kind==='started'||kind==='created'){if(runId&&seen.has(runId))return;if(runId)seen.add(runId);send('spawn',{runId,agent,description})}else{if(runId)seen.delete(runId);send('done',{runId,agent,description,finalMessage:clean(p.result),status:clean(p.status,80)})}})
 // /think <level> (sent by Iris voice): Pi clamps the level to what the model supports.
 const LEVELS=['off','minimal','low','medium','high','xhigh','max'] as const
 pi.registerCommand('think',{description:'Set thinking level: off|minimal|low|medium|high|xhigh|max',handler:async(args,ctx)=>{try{
  const level=String(args??'').trim().toLowerCase() as typeof LEVELS[number]
  if(!LEVELS.includes(level)){ctx.ui.notify(`Thinking level: ${pi.getThinkingLevel()}. Use /think ${LEVELS.join('|')}`,'warning');return}
  pi.setThinkingLevel(level);ctx.ui.notify(`Thinking level: ${pi.getThinkingLevel()}`,'info')
 }catch{/* never disrupt Pi */}}})
}
