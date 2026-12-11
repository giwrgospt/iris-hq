import {homedir} from 'node:os'
import {join,dirname,relative,isAbsolute,resolve} from 'node:path'
import {access,readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {readJson,lockedUpdateJson,appendEvent,localDay,redact,withFileLock} from './state-lib.mjs'
const self=fileURLToPath(import.meta.url),root=dirname(dirname(self));const pathForCard=(p)=>join(p,'app/src/renderer/src/card.generated.json');
const validSlug=x=>typeof x==='string'&&/^[a-z0-9][a-z0-9-]{0,59}$/.test(x);
const contains=(root,child)=>{const r=relative(root,child);return r===''||(!isAbsolute(r)&&r!=='..'&&!r.replaceAll('\\','/').startsWith('../'))};
const exists=p=>access(p).then(()=>true,()=>false);
const iso=x=>new Date(x).toISOString();
const short=(x,n=300)=>typeof x==='string'?x.trim().slice(0,n):'';
export const LIVE='live-session'; // board used when no registered project matches, so live activity is never dropped
// Which team member visualises a subagent: exact name, then a role hint from the subagent type, then any free member.
const HINTS=[['bug',/test|qa|review|verif|debug|bug|lint|audit/],['quill',/doc|writ|readme|changelog|summar|explain|translat/],['lumi',/front|ui|ux|css|react|style|design/],['grim',/back|server|api|db|data|bash|build|deploy|infra|script/],['pip',/research|search|explor|locat|find|analy|product|spec|web/],['rook',/architect|plan|struct|refactor|graph|depend/]];
export function pickMember(type,team,busy,runId='',description=''){
 const names=team.map(a=>a.name),crew=names.slice(1),t=String(type??'').toLowerCase();if(names.includes(t))return t;
 // Hint from the subagent type; for generic types (general-purpose…) from what the task says.
 const find=s=>HINTS.find(([n,re])=>names.includes(n)&&re.test(s))?.[0];const hint=find(t)??find(String(description).toLowerCase());if(hint&&!busy.has(hint))return hint;
 // Generic subagents take the least-requested specialists first, so e.g. a later researcher still finds pip.
 const order=[...['rook','grim','lumi','quill','bug','pip'].filter(n=>crew.includes(n)),...crew];const free=order.find(n=>!busy.has(n));if(free)return free;if(hint)return hint;
 let h=0;for(const c of String(runId||t))h=(h*31+c.charCodeAt(0))>>>0;return crew[h%crew.length]??names[0];
}
const UKEYS=['input','output','cacheRead','cacheWrite','totalTokens','cost'];
// Only finite, non-negative, sane numbers survive; anything else is dropped.
export function cleanUsage(u){if(!u||typeof u!=='object')return null;const o={};for(const k of UKEYS){const v=u[k];if(typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=(k==='cost'?1e6:1e12))o[k]=v}return Object.keys(o).length?o:null}
const types=new Set(['session_start','session_end','prompt','idle','spawn','done','file_touch','command','stage','note']);
function directives(text){
 const result=[];let fence=null;for(let line of String(text??'').split(/\r?\n/)){
  const token=line.match(/^\s*(`{3,}|~{3,})/)?.[1];if(token){if(!fence)fence=token;else if(token.startsWith(fence))fence=null;continue}if(fence)continue;line=line.replace(/(`+)(.*?)\1/g,'').trim();
  const move=line.match(/^🎬\s+([a-z]+)\s*→\s*([a-z]+)\s*·\s*"([^"\r\n]{1,260})"$/u);if(move){result.push({name:move[1],room:move[2],voice:move[3]});continue}
  const approval=line.match(/^🔔\s*approval:\s*([^|]{1,160})\|\s*risk:(low|med|high)\s*\|\s*(.{1,480})$/u);if(approval)result.push({title:approval[1].trim(),risk:approval[2],reason:approval[3].trim()});
 }return result;
}
export async function receive(kind,input,{overrideDir,cardOverride}={}){
 if(!types.has(kind)||!input||typeof input!=='object')return;
 const card=cardOverride??JSON.parse(await readFile(pathForCard(root),'utf8'));
 let dir=overrideDir??process.env.SATORU_DIR;if(!dir){let parent=dirname(self);for(;;){if(await exists(join(parent,'.satoru'))&&await exists(pathForCard(parent))){dir=join(parent,'.satoru');break}const old=parent;parent=dirname(parent);if(parent===old)break}dir??=join(homedir(),'.satoru')}
 if(!isAbsolute(dir)||!await exists(dir))return;
 const p=redact(input),now=Date.now(),at=Number.isFinite(Date.parse(p.ts))?Date.parse(p.ts):now,ts=iso(at),sessionId=short(p.sessionId,140);
 const day=localDay(new Date(at)),eventFile=join(dir,'events',`${day}.ndjson`), teams=new Set(card.team.map(a=>a.name));
 const reg=(await readJson(join(dir,'registry.json'),{projects:[]})).projects.filter(a=>validSlug(a.slug)&&typeof a.path==='string'&&isAbsolute(a.path));
 const pinned=await readJson(join(dir,'session-map.json'),{}),cfg=await readJson(join(dir,'config.json'),{activeProject:null});
 const directive=String(p.lastAssistantText??'').split(/\r?\n/).find(line=>/^\s*🎬\s+@[a-z0-9][a-z0-9-]*\s*$/u.test(line));
 const pinMatch=directive?.match(/@([a-z0-9-]+)/)?.[1];
 const longest=typeof p.cwd==='string'&&isAbsolute(p.cwd)?reg.filter(a=>contains(a.path,p.cwd)).sort((a,b)=>b.path.length-a.path.length)[0]?.slug:null;
 const project=[longest,sessionId&&Object.hasOwn(pinned,sessionId)?pinned[sessionId]:null,pinMatch,['spawn','done','prompt','idle','stage'].includes(kind)?cfg.activeProject:null].find(s=>reg.some(x=>x.slug===s))??(['spawn','done','prompt','idle','stage','session_start'].includes(kind)?LIVE:null);
 const subagentType=kind==='spawn'||kind==='done'?short(p.agent,80):'';let agent=kind==='spawn'||kind==='done'?null:card.team[0].name;
 const phantom=kind==='done'&&!short(p.agent);
 const usage=kind==='done'||kind==='idle'?cleanUsage(p.usage):null;
 const payload={sessionId,...(usage?{usage}:{}),...(Number.isSafeInteger(p.pid)&&p.pid>0?{pid:p.pid}:{}),...(short(p.runId)?{runId:short(p.runId,128)}:{}),...(phantom?{phantom:true}:{}),...(subagentType?{subagentType}:{}),...(p.description?{description:short(p.description)}:{}),...(p.filePath?{filePath:short(p.filePath,500)}:{}),...(p.command?{command:short(p.command,600)}:{}),...(p.finalMessage?{finalMessage:short(p.finalMessage,2000)}:{}),...(p.status?{status:short(p.status,80)}:{}),...(kind==='idle'&&p.lastAssistantText?{reply:(t=>t.length>4000?t.slice(0,4000)+"…":t)(short(p.lastAssistantText,1e9))}:{})}; // reply: lets Iris read Pi's answer aloud
 const event={ts,agent,type:kind,project,payload};const notes=[];
 if(project){
  const base=join(dir,'projects',project),agents=join(base,'agents.json'),queueFile=join(dir,'spawn-queue.json'),approvals=join(base,'approvals.json');
  await withFileLock(join(base,'telemetry'),async()=>{
   // A spawn whose done never arrived (Pi closed mid-run) must not pin the agent forever: drop entries older than 6h.
   const fresh=x=>!(now-Date.parse(x?.ts)>21600000);
   let queue=await readJson(queueFile,[]);if(!Array.isArray(queue))queue=[];queue=queue.filter(fresh);
   if(kind==='spawn'||kind==='done'){const runId=short(p.runId,128);let matched=false;
    const mine=queue.filter(x=>x.project===project),prior=runId?mine.find(x=>x.runId===runId):null;
    agent=prior?.agent??pickMember(subagentType,card.team,new Set(mine.map(x=>x.agent)),runId,short(p.description));event.agent=agent;
    const why=subagentType&&subagentType!==agent?`${subagentType} · ${short(p.description)}`:short(p.description);
    queue=await lockedUpdateJson(queueFile,old=>{const list=(Array.isArray(old)?old:[]).filter(fresh);const match=list.findIndex(x=>x.agent===agent&&x.project===project&&(!runId||x.runId===runId));matched=match>=0;
     if(kind==='spawn'&&!matched)return [...list,{agent,description:why,subagentType,ts,project,runId,sessionId}];if(kind==='done'&&matched)return list.filter((_,i)=>i!==match);if(Array.isArray(old)&&list.length!==old.length)return list},[]);
    if(kind==='done'||!matched)await lockedUpdateJson(agents,old=>{const cur=old.agents?.[agent]??{state:'idle',since:ts};const next=queue.filter(x=>x.agent===agent&&x.project===project);
     if(kind==='spawn'&&at<Date.parse(cur.since)&&cur.state==='completed'&&!matched)return;
     const say=short(p.finalMessage,2000).slice(-120);const newest=next.at(-1);const active=kind==='spawn'||!!newest;
     return {agents:{...old.agents,[agent]:{...cur,state:active?'working':'completed',task:active?short(newest?.description??why,210):'',say:active?'':say,since:ts,heartbeat:ts}}}
    },{agents:{}});
    // Board: a member's spawn starts their first planned task (tagged with runId); the matching done completes it. Never creates tasks.json.
    try{if(teams.has(agent))await lockedUpdateJson(join(base,'tasks.json'),old=>{if(!Array.isArray(old))return;const own=t=>t.owner===agent&&t.status==='in-progress',i=kind==='spawn'?old.findIndex(t=>t.owner===agent&&t.status==='planned'):(r=>r>=0?r:old.findIndex(own))(runId?old.findIndex(t=>own(t)&&t.runId===runId):-1);if(i<0)return;return old.map((t,j)=>j!==i?t:kind==='spawn'?{...t,status:'in-progress',since:ts,...(runId?{runId}:{})}:{...t,status:'done',since:ts})},[])}catch{}
   }
   if(usage){const runId=short(p.runId,128),seenFile=join(base,'usage-seen.json');let dup=false;
    if(kind==='done'&&runId)await lockedUpdateJson(seenFile,old=>{const l=Array.isArray(old)?old:[];if(l.includes(runId)){dup=true;return}return [...l,runId].slice(-500)},[]);
    if(!dup)await lockedUpdateJson(join(base,'usage.json'),old=>{const cur=old&&typeof old==='object'&&old.agents&&typeof old.agents==='object'?old:{since:ts,agents:{}};const t={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:0,runs:0,...cur.agents[agent]};for(const k of UKEYS)t[k]=(Number(t[k])||0)+(usage[k]??0);t.runs=(Number(t.runs)||0)+1;
     return {since:typeof cur.since==='string'?cur.since:ts,updatedAt:ts,agents:{...cur.agents,[agent]:t}}},{since:ts,updatedAt:ts,agents:{}})}
   if(kind==='idle'||kind==='session_start'){
    const parsed=kind==='idle'?directives(p.lastAssistantText):[];let items=await readJson(approvals,[]);if(!Array.isArray(items))items=items.approvals??[];const plan=await readJson(join(base,'plan.json'),null);
    const requested=parsed.filter(x=>x.title);if(requested.length)items=await lockedUpdateJson(approvals,old=>{const a=Array.isArray(old)?old:old.approvals??[];const next=[...a];for(const d of requested){const id='A-'+createHash('md5').update(d.title+day).digest('hex').slice(0,8);if(plan?.status==='awaiting-approval'&&plan.title?.trim().toLowerCase()===d.title.trim().toLowerCase())continue;if(!next.some(x=>x.id===id))next.push({id,...d,ts,status:'pending'})}return next.length!==a.length?next:undefined},[]);
    await lockedUpdateJson(agents,old=>{let changed=false;const all={...old.agents};for(const [name,a] of Object.entries(all)){if(!teams.has(name))continue;const update={...a};let why='';
     if(a.state==='working'&&now-Date.parse(a.heartbeat??a.since)>3600000&&!queue.some(q=>q.agent===name&&q.project===project)){update.state='completed';why='Stale working state reconciled'}
     if((a.intendedRoom==='approval'&&!items.some(x=>x.status==='pending'))||(a.intendedRoom&&now-Date.parse(a.pinTs??a.since)>7200000)){delete update.intendedRoom;delete update.voice;delete update.pinTs;why=why?`${why}; room pin released`:'Room pin released'}
     if(why){all[name]=update;changed=true;notes.push({ts,agent:name,type:'note',project,payload:{description:why}})}
    }for(const d of parsed.filter(x=>teams.has(x.name)&&(x.room==='done'||Object.hasOwn(card.rooms,x.room)))){const cur=all[d.name]??{state:'idle',since:ts};if(cur.pinTs&&Date.parse(cur.pinTs)>at)continue;if(d.room==='done'){const {intendedRoom,voice,pinTs,...remainder}=cur;all[d.name]=remainder}else all[d.name]={...cur,intendedRoom:d.room,voice:d.voice,pinTs:ts};changed=true;notes.push({ts,agent:d.name,type:'stage',project,payload:{description:d.voice,room:d.room}})}
    return changed?{agents:all}:undefined},{agents:{}});
   }
  });
 }
 await appendEvent(eventFile,event);for(const item of notes)await appendEvent(eventFile,item);
}
if(process.argv[1]&&resolve(process.argv[1])===self){try{let input='';process.stdin.setEncoding('utf8');for await(const c of process.stdin){input+=c;if(input.length>16000)break}await receive(process.argv[2],JSON.parse(input))}catch{/* never disrupt the Pi session */}}
