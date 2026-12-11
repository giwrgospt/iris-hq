import { readdir, readFile } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import chokidar from 'chokidar'
import { readJson, lockedUpdateJson, localDay } from './lib'
import { LIVE_PROJECT } from '../../contracts'
import type { AgentState, Approval, Board, Changed, LogCursor, LogEvent, LogQuery, Mission, ProjectUsage, Plan, Project, Task } from '../../contracts'

export const isSlug=(v:unknown):v is string=>typeof v==='string'&&/^[a-z0-9][a-z0-9-]{0,59}$/.test(v)
const dateFile=/^\d{4}-\d{2}-\d{2}\.ndjson$/
const compare=(a:LogCursor,b:LogCursor)=>Date.parse(b.ts)-Date.parse(a.ts)||b.file.localeCompare(a.file)||b.line-a.line
function array<T>(data:unknown,key:string):T[]{if(Array.isArray(data))return data;const v=data&&typeof data==='object'?(data as Record<string,unknown>)[key]:null;return Array.isArray(v)?v:[]}
export function createState(dir:string, onChange:(e:Changed)=>void){
 const path=(file:string)=>join(dir,file), projectFile=(slug:string,name:string)=>{if(!isSlug(slug))throw Error('Invalid project slug');return join(dir,'projects',slug,`${name}.json`)}
 const registry=async()=> (await readJson(path('registry.json'),{projects:[] as Project[]})).projects.filter(x=>isSlug(x.slug)&&typeof x.path==='string'&&typeof x.name==='string')
 const config=()=>readJson(path('config.json'),{activeProject:null as string|null})
 const get=async()=>{const [cfg,projects]=await Promise.all([config(),registry()]);return {activeProject:projects.some(p=>p.slug===cfg.activeProject)?cfg.activeProject:null,projects}}
 const getProject=async(slug:string):Promise<Board|null>=>{const project=(await registry()).find(p=>p.slug===slug)??(slug===LIVE_PROJECT?{slug,name:'Live session',path:''}:undefined);if(!project)return null
  const file=(s:string)=>projectFile(slug,s);const [agents,tasks,plan,approvals,mission,usage]=await Promise.all([
    readJson(file('agents'),{agents:{} as Record<string,AgentState>}),readJson<unknown>(file('tasks'),[]),readJson<Plan|null>(file('plan'),null),readJson<unknown>(file('approvals'),[]),readJson<Mission|null>(file('mission'),null),readJson<unknown>(file('usage'),null)])
  // Normalize plan data without changing files on disk
  const normalizedPlan=normalizePlan(plan)
  // Normalize approvals: drop entries without string id/title
  const normalizedApprovals=array<Approval>(approvals,'approvals').filter(a=>typeof a.id==='string'&&typeof a.title==='string')
  return {project,agents,tasks:array<Task>(tasks,'tasks'),plan:normalizedPlan,approvals:normalizedApprovals,mission,usage:validUsage(usage)}
 }
 const query=async(filter:LogQuery)=>{
  const dir=path('events'),limit=filter.limit??75,files=(await readdir(dir).catch(()=>[])).filter(f=>dateFile.test(f)).sort().reverse()
  const cutoff=localDay(new Date(Date.now()-13*86400000)), rows:{cursor:LogCursor;event:LogEvent}[]=[]
  for(const file of files.filter(f=>f.slice(0,10)>=cutoff)){let line=0;for(const s of (await readFile(join(dir,file),'utf8').catch(()=> '')).split('\n')){line++;if(!s)continue;try{
   const e=JSON.parse(s) as LogEvent;if(!Number.isFinite(Date.parse(e.ts))||typeof e.type!=='string')continue
   if((filter.project&&filter.project!==(e.project??'unattributed'))||(filter.agent&&filter.agent!==(e.agent??'unattributed'))||(filter.type&&filter.type!==e.type))continue
   const cursor={ts:e.ts,file,line};if(!filter.after||compare(cursor,filter.after)>0)rows.push({cursor,event:e})
  }catch{/* tolerate incomplete final line */}}}
  rows.sort((a,b)=>compare(a.cursor,b.cursor));return {events:rows.slice(0,limit).map(r=>r.event),next:rows.length>limit?rows[limit-1].cursor:null}
 }
 const getRecentEvents=async(limit=200)=>(await query({limit})).events
 const getTelemetryStatus=async()=>{const {events}=await query({limit:2000});const sessions=new Set<string>();let liveSession=false;for(const e of events){if(e.type!=='session_start'&&e.type!=='session_end')continue;const id=String(e.payload?.sessionId??'unknown');if(sessions.has(id))continue;sessions.add(id);if(e.type==='session_start'){const pid=Number(e.payload?.pid);if(pid>0){try{process.kill(pid,0)}catch{continue}}liveSession=true;break}}return {lastEventTs:events[0]?.ts??null,liveSession}}
 const setActiveProject=async(slug:string)=>{if(!(await registry()).some(x=>x.slug===slug))return {ok:false,error:'unknown_project'};await lockedUpdateJson(path('config.json'), old=>({...old,activeProject:slug}),{activeProject:null as string|null});return {ok:true}}
 const watcher=chokidar.watch(dir,{ignoreInitial:true,ignored:(p)=>/\.lock$|\.tmp-|(?:^|[\\/])(?:spike|chromium|desktop|proof-[^\\/]+)(?:[\\/]|$)/.test(relative(dir,p)),awaitWriteFinish:{stabilityThreshold:120,pollInterval:25}})
 watcher.on('all',(event,file)=>{if(!['add','change','unlink'].includes(event))return;const rel=relative(dir,file).split(/[\\/]/);const kind=rel[0]==='events'?'events':basename(file).replace(/\.json$/,'');onChange({kind,project:rel[0]==='projects'&&isSlug(rel[1])?rel[1]:null,file:rel.join('/')})});watcher.on('error',()=>{})
 return {dir,path,projectFile,registry,get,getProject,query,getRecentEvents,getTelemetryStatus,setActiveProject,close:()=>watcher.close()}
}
function validUsage(u:unknown):ProjectUsage|null{const o=u as Record<string,unknown>|null;return o&&typeof o==='object'&&typeof o.since==='string'&&typeof o.updatedAt==='string'&&o.agents&&typeof o.agents==='object'&&!Array.isArray(o.agents)?o as unknown as ProjectUsage:null}
function normalizePlan(plan:unknown):Plan|null{
 if(!plan||typeof plan!=='object'||Array.isArray(plan))return null
 const p=plan as Record<string,unknown>
 const title=typeof p.title==='string'?p.title:''
 const scope=typeof p.scope==='string'?p.scope:''
 
 // Normalize risks: string -> [string], non-array -> [], non-strings -> String()
 let risks:string[]
 if(typeof p.risks==='string')risks=[p.risks]
 else if(Array.isArray(p.risks))risks=p.risks.map(r=>typeof r==='string'?r:String(r))
 else risks=[]
 
 // Normalize tasks: must be array with files array in each
 const tasks=Array.isArray(p.tasks)?p.tasks.map((t:unknown)=>{
  if(!t||typeof t!=='object'||Array.isArray(t))return t
  const task=t as Record<string,unknown>
  const files=Array.isArray(task.files)?task.files:task.files===undefined?[]:[]
  return {...task,files}
 }):p.tasks
 
 return {...p,title,scope,risks,tasks} as Plan
}

export type State=ReturnType<typeof createState>
export { readJson, lockedUpdateJson, dirname }
