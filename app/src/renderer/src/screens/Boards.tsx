import {useEffect,useState} from 'react'
import type {ActionResult,Approval,Board,Decision,LogCursor,LogEvent,LogQuery,Plan,Project,TerminalStatus} from '../../../contracts'
import card from '../card.generated.json'
import {SPRITES} from '../officeAssets'
import {useLang} from '../i18n'
const portrait=(name:string)=>SPRITES[name]?.portrait
const fmt=(ts?:string)=>ts&&Number.isFinite(Date.parse(ts))?new Date(ts).toLocaleString():''
const needs=(board:Board|null)=>{
 const plan=board?.plan?.status==='awaiting-approval'?board.plan:null
 const approvals=board?.approvals.filter(a=>a.status==='pending')??[]
 const alerts=board?.tasks.filter(t=>t.status==='blocked'||(t.status==='in-progress'&&Date.now()-Date.parse(t.since??'')>1200000))??[]
 return {plan,approvals,alerts,count:Number(!!plan)+approvals.length+alerts.length}
}
export {needs}
export function phase(board:Board|null){if(!board?.tasks.length)return '';if(board.tasks.some(t=>t.status!=='done'))return 'executing';return board.tasks.every(t=>t.verified===true)?'ready':'validation'}
export function Head({eyebrow,title,children}:{eyebrow:string;title:string;children?:React.ReactNode}){return <header className="screen-head"><div><p className="kicker">{eyebrow}</p><h1>{title}</h1></div><div className="grow"/>{children}</header>}
export function Empty(){const {t}=useLang();return <p className="panel empty">{t('b.noProject')}</p>}
export function Projects({status,active,onNotice}:{status:TerminalStatus;active:string|null;onNotice:(s:string)=>void}){
 const {t}=useLang()
 const [list,setList]=useState<(Project&{branch:string|null;dirty:boolean|null})[]>([]),[action,setAction]=useState<'add'|'new'|null>(null),[name,setName]=useState(''),[base,setBase]=useState(''),[busy,setBusy]=useState(false)
 const update=()=>window.api.projects.list().then(setList).catch(e=>onNotice(String(e)))
 useEffect(()=>{void update();return window.api.onStateChanged(e=>{if(e.kind==='registry'||e.kind==='config')void update()})},[active]);
 const call=async(p:Promise<ActionResult>)=>{setBusy(true);try{const r=await p;if(r.ok){setAction(null);setName('');setBase('');void update()}else if(r.error!=='cancelled')onNotice((r.error??t('proj.actionFailed')).replaceAll('_',' '))}catch(e){onNotice(String(e))}finally{setBusy(false)}}
 return <div className="view"><Head eyebrow={t('proj.eyebrow')} title={t('proj.title')}><button onClick={()=>setAction('add')} disabled={busy}>{t('proj.addExisting')}</button><button title={!status.piRunning?t('proj.launchFirst'):undefined} className="primary" onClick={()=>setAction('new')} disabled={!status.piRunning||busy}>{t('proj.new')}</button></Head>
 {!list.length&&<p className="panel empty">{t('proj.empty')}</p>}{list.map(p=><div className="project-row panel" key={p.slug}><div><strong>{p.name}</strong><code>{p.path}</code></div><div className="grow"/><span className="chip">{p.branch??t('proj.noBranch')}</span><span className={'chip '+(p.dirty?'warn':'')}>{p.dirty===null?t('proj.unknown'):p.dirty?t('proj.dirty'):t('proj.clean')}</span><button title={!status.piRunning?t('proj.launchFirst'):undefined} disabled={!status.piRunning||active===p.slug||busy} onClick={()=>void call(window.api.projects.load(p.slug))}>{active===p.slug?t('proj.active'):t('proj.load')}</button></div>)}
 {action&&<div className="backdrop" onClick={()=>setAction(null)}>
 <form className="dialog" onClick={e=>e.stopPropagation()} onSubmit={e=>{e.preventDefault();void call(action==='new'?window.api.projects.new(name.trim(),base.trim()||undefined):window.api.projects.add(name.trim()))}}>
 <h2>{action==='new'?t('proj.new').replace(/^\+ /,''):t('proj.addExisting').replace(/^\+ /,'')}</h2>
 <label>{action==='new'?t('proj.name'):t('proj.path')}<input autoFocus required value={name} onChange={e=>setName(e.target.value)}/>
 </label>{action==='new'&&<label>{t('proj.base')}<input value={base} onChange={e=>setBase(e.target.value)} placeholder={t('proj.baseHint')}/>
 </label>}<div className="actions">
 <button type="button" onClick={()=>setAction(null)}>{t('proj.cancel')}</button>{action==='add'&&<button type="button" onClick={()=>void call(window.api.projects.add())}>{t('proj.browse')}</button>}<button className="primary" disabled={busy}>{action==='new'?t('proj.create'):t('proj.register')}</button>
 </div>
 </form>
 </div>}
 </div>
}
export function Tasks({board}:{board:Board|null}){const {t:tt}=useLang();const columns=['planned','in-progress','review','blocked','done'];return <div className="view"><Head eyebrow={tt('tasks.eyebrow')} title={tt('tasks.title')}/>{!board?<Empty/>:<div className="kanban">{columns.map(key=><section key={key} className="panel"><h2>{tt('tasks.'+key)}</h2>{board.tasks.filter(t=>(t.status==='in-review'?'review':t.status)===key).map(t=><article className="task" key={t.id} style={{borderColor:SPRITES[t.owner]?.colour}}><strong>{t.title}</strong><div className="owner"><img src={portrait(t.owner)} alt=""/>{t.owner}</div>{key==='done'&&<span className={'chip '+(t.verified?'okay':'warn')}>{t.verified?tt('tasks.verified'):tt('tasks.unverified')}</span>}</article>)}</section>)}</div>}</div>}
export function usageRows(board:Board|null){const u=board?.usage?.agents??{};const order=card.team.map(a=>a.name);const rank=(n:string)=>{const i=order.indexOf(n);return i<0?order.length:i};const rows=Object.entries(u).sort((a,b)=>rank(a[0])-rank(b[0])||a[0].localeCompare(b[0])).map(([name,v])=>({name,runs:v.runs,tokens:v.totalTokens,cost:v.cost}));return {rows,total:{runs:rows.reduce((n,r)=>n+r.runs,0),tokens:rows.reduce((n,r)=>n+r.tokens,0),cost:rows.reduce((n,r)=>n+r.cost,0)}}}
const fmtTok=(n:number)=>n>=1e6?(n/1e6).toFixed(1)+'M':n>=1e3?(n/1e3).toFixed(1)+'k':String(n)
const fmtCost=(c:number)=>c?'$'+c.toFixed(c<0.01?4:2):'—'
export function Brief({board,onPlan}:{board:Board|null;onPlan:()=>void}){const {t}=useLang();const m=board?.mission;const us=usageRows(board);return <div className="view"><Head eyebrow={t('brief.eyebrow')} title={t('brief.title')}>{phase(board)&&<span className="chip">{t('phase.'+phase(board))}</span>}</Head>{!board?<Empty/>:<><article className="panel rich"><h2>{m?.title??board.project.name}</h2><p>{m?.summary??t('brief.none')}</p>{m?.scope&&<p>{m.scope}</p>}<ul>{m?.objectives?.map((x,i)=><li key={i}>{x}</li>)}</ul></article><section className="panel" aria-labelledby="usage-h"><h2 id="usage-h">{t('usage.title')}</h2>{us.rows.length?<><table><thead><tr><th scope="col">{t('usage.agent')}</th><th scope="col">{t('usage.runs')}</th><th scope="col">{t('usage.tokens')}</th><th scope="col">{t('usage.cost')}</th></tr></thead><tbody>{us.rows.map(r=><tr key={r.name}><th scope="row">{r.name}</th><td>{r.runs}</td><td>{fmtTok(r.tokens)}</td><td>{fmtCost(r.cost)}</td></tr>)}</tbody><tfoot><tr><th scope="row">{t('usage.total')}</th><td>{us.total.runs}</td><td>{fmtTok(us.total.tokens)}</td><td>{fmtCost(us.total.cost)}</td></tr></tfoot></table><p className="muted">{t('usage.since',{date:(board.usage?.since??'').slice(0,10)})}</p></>:<p className="muted">{t('usage.empty')}</p>}</section>{board.plan&&<button className="panel decision-row" onClick={onPlan}>{board.plan.title}<span className="chip">{board.plan.status}</span></button>}</>}</div>}
export function Decisions({board,onPlan,onApproval,notice}:{board:Board|null;onPlan:()=>void;onApproval:(a:Approval)=>void;notice:(s:string)=>void}){const {t}=useLang();const [ask,setAsk]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');const pending=board?.approvals.filter(a=>a.status==='pending')??[]
 useEffect(()=>{if(!ask)return;const esc=(e:KeyboardEvent)=>{if(e.key==='Escape')setAsk(false)};window.addEventListener('keydown',esc);return()=>window.removeEventListener('keydown',esc)},[ask])
 async function approveAll(){if(!board)return;setBusy(true);setError('');try{const r=await window.api.decisions.approveAll(board.project.slug,'');if(!r.ok){setError(r.error??t('dec.failed'));return}notice(r.injected?t('dec.savedSent'):t('dec.savedNoLive',{name:card.team[0].name}));setAsk(false)}catch(e){setError(String(e))}finally{setBusy(false)}}
 return <div className="view">
<Head eyebrow={t('dec.eyebrow')} title={t('dec.title')}/>{!board?<Empty/>:<>{pending.length>=2&&<button className="primary" disabled={busy} onClick={()=>setAsk(true)}>{t('dec.approveAll',{n:pending.length})}</button>}{ask&&<div className="backdrop" onClick={()=>setAsk(false)}><section className="dialog" role="dialog" aria-modal="true" aria-labelledby="dec-all-title" onClick={e=>e.stopPropagation()}><h2 id="dec-all-title">{t('dec.approveAllTitle')}</h2><ul>{pending.map(a=><li key={a.id}>{a.title}</li>)}</ul>{error&&<p className="failure" role="alert">{error}</p>}<div className="actions"><button autoFocus disabled={busy} onClick={()=>setAsk(false)}>{t('dec.cancel')}</button><button className="primary" disabled={busy} onClick={()=>void approveAll()}>{t('dec.approveAll',{n:pending.length})}</button></div></section></div>}{board.plan&&<button className="panel decision-row" onClick={onPlan}>
<span>{board.plan.title}<small>{fmt(board.plan.decidedAt)} {board.plan.note}</small>
</span>
<span className="chip">{board.plan.status}</span>
</button>}{[...board.approvals].sort((a,b)=>Number(b.status==='pending')-Number(a.status==='pending')||Date.parse(b.ts)-Date.parse(a.ts)).map(a=>
<button className="panel decision-row" key={a.id} onClick={()=>onApproval(a)}>
<span>
<strong>{a.title}</strong>
<small>{a.reason} · {fmt(a.decidedAt??a.ts)} {a.note}</small>
</span>
<span className={'chip '+(a.risk==='high'?'warn':'')}>{t('dec.risk',{r:a.risk})}</span>
<span className="chip">{a.status}</span>
</button>)}{!board.plan&&!board.approvals.length&&<p className="panel empty">{t('dec.none')}</p>}</>}</div>}
function conflictsOf(plan:Plan){const files=new Map<string,Set<string>>();for(const t of plan.tasks)for(const f of t.files??[]){const name=f.toLowerCase().replaceAll('\\','/').replace(/(^|\/)\.\//g,'$1');const owners=files.get(name)??new Set<string>();owners.add(t.id);files.set(name,owners)}return [...files].filter(([,s])=>s.size>1).map(([p])=>p)}
export function DecisionModal({board,kind,close,notice}:{board:Board;kind:'plan'|string;close:()=>void;notice:(s:string)=>void}){
 const {t}=useLang()
 const [note,setNote]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');const p=kind==='plan'?board.plan:null,a=kind==='plan'?undefined:board.approvals.find(x=>x.id===kind);if(!p&&!a)return null;
 const conflicting=p?conflictsOf(p):[],pending=p?.status==='awaiting-approval'||a?.status==='pending';
 async function decide(d:Decision){setBusy(true);try{const r=await (p?window.api.decisions.decidePlan(board.project.slug,d,note):window.api.decisions.decideApproval(board.project.slug,a!.id,d,note));if(!r.ok){setError(r.conflicts?.length?t('dec.conflictPaths',{list:r.conflicts.join(', ')}):r.error??t('dec.failed'));return}if(!r.injected)notice(t('dec.savedNoLive',{name:card.team[0].name}));else notice(t('dec.savedSent'));close()}catch(e){setError(String(e))}finally{setBusy(false)}}
 return <div className="backdrop" onClick={close}><section className="dialog" role="dialog" aria-modal="true" aria-label={p?t('dec.inspectPlan'):t('dec.inspectApproval')} onClick={e=>e.stopPropagation()}><button aria-label={t('dec.close')} className="close" onClick={close}>×</button><p className="kicker">{p?t('dec.opPlan'):t('dec.opApproval')}</p><h2>{p?.title??a?.title}</h2><p>{p?.scope??a?.reason}</p>{a&&<span className="chip">{t('dec.risk',{r:a.risk})}</span>}{p?.risks?.length? <ul>{[p.risks].flat().map((r,i)=><li key={i}>{String(r)}</li>)}</ul>:null}
 {p?.tasks.map(t=><article className="plan-row" key={t.id}><img src={portrait(t.owner)} alt="" style={{borderColor:SPRITES[t.owner]?.colour}}/><div><strong>{t.title}</strong><small>{t.owner}</small>{t.files?.map(f=><code key={f} className={conflicting.includes(f.toLowerCase().replaceAll('\\','/').replace(/(^|\/)\.\//g,'$1'))?'failure':''}>{f}</code>)}</div></article>)}
 {conflicting.length>0&&<p className="failure">{t('dec.resolveOverlap',{list:conflicting.join(', ')})}</p>}{error&&<p className="failure" role="alert">{error}</p>}{pending?<><label>{t('dec.note')}<textarea maxLength={800} value={note} onChange={e=>setNote(e.target.value)}/></label><div className="actions"><button disabled={busy} onClick={()=>void decide('reject')}>{t('dec.reject')}</button><button disabled={busy} onClick={()=>void decide(p?'changes':'discuss')}>{p?t('dec.changes'):t('dec.discuss')}</button><button className="primary" disabled={busy||conflicting.length>0} onClick={()=>void decide('approve')}>{p?t('dec.approveStart'):t('dec.approve')}</button></div></>:<p className="chip">{p?.status??a?.status} · {fmt(p?.decidedAt??a?.decidedAt)} {p?.note??a?.note}</p>}
 </section></div>
}
const logs=['session_start','session_end','prompt','idle','spawn','done','file_touch','command','stage','note'];
export function Timeline({projects}:{projects:Project[]}){const {t}=useLang();const [filter,setFilter]=useState<LogQuery>({limit:25}),[events,setEvents]=useState<LogEvent[]>([]),[cursor,setCursor]=useState<LogCursor|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[pages,setPages]=useState(1);
 const change=(v:LogQuery)=>{setPages(1);setFilter(v)};
 useEffect(()=>{let gone=false,seq=0;const read=async()=>{const id=++seq;setBusy(true);try{const rows:LogEvent[]=[];let next:LogCursor|null=null;for(let i=0;i<pages;i++){const r=await window.api.timeline.query({...filter,after:next??undefined});if(gone||id!==seq)return;rows.push(...r.events);next=r.next;if(!next)break}setEvents(rows);setCursor(next)}catch(e){if(!gone&&id===seq)setError(String(e))}finally{if(!gone&&id===seq)setBusy(false)}};void read();const off=window.api.onStateChanged(e=>{if(e.kind==='events')void read()});return()=>{gone=true;off()}},[filter,pages]);
 const older=()=>{if(cursor&&!busy)setPages(n=>n+1)};
 const day=(ts:string)=>new Date(ts).toLocaleDateString(undefined,{day:'numeric',month:'long',year:'numeric'});
 return <div className="view"><Head eyebrow={t('tl.eyebrow')} title={t('tl.title')}><select aria-label={t('tl.projectFilter')} onChange={e=>change({...filter,project:e.target.value})}><option value="">{t('tl.allProjects')}</option><option value="unattributed">{t('tl.unattributed')}</option>{projects.map(p=><option value={p.slug} key={p.slug}>{p.name}</option>)}</select><select aria-label={t('tl.memberFilter')} onChange={e=>change({...filter,agent:e.target.value})}><option value="">{t('tl.allMembers')}</option><option value="unattributed">{t('tl.unattributed')}</option>{card.team.map(a=><option key={a.name}>{a.name}</option>)}</select><select aria-label={t('tl.eventFilter')} onChange={e=>change({...filter,type:e.target.value})}><option value="">{t('tl.allEvents')}</option>{logs.map(t=><option key={t}>{t}</option>)}</select></Head>
 {error&&<p className="failure">{error}</p>}{!events.length&&<p className="panel empty">{t('tl.none')}</p>}{events.map((e,i)=><div key={i}>{(i===0||day(events[i-1].ts)!==day(e.ts))&&<h2 className="day">{day(e.ts)}</h2>}<article className="event-row"><time>{new Date(e.ts).toLocaleTimeString()}</time><strong>{e.agent??t('tl.unattributed')}</strong><span className="chip">{e.type}</span><span>{e.project??t('tl.unattributed')}</span><small>{String(e.payload.description??e.payload.filePath??e.payload.finalMessage??'')}</small></article></div>)}{cursor&&<button disabled={busy} onClick={()=>void older()}>{t('tl.older')}</button>}
 </div>
}
