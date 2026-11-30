import {useEffect,useState} from 'react'
import type {FeedbackItem,FeedbackKind,FeedbackStatus} from '../../../contracts'
import {Head} from './Boards'

const kindLabels:Record<FeedbackKind|'all','Όλα'|'Bugs'|'Προτάσεις'|'Θόρυβος'|'Αταξινόμητα'>={all:'Όλα',bug:'Bugs',idea:'Προτάσεις',noise:'Θόρυβος',unclassified:'Αταξινόμητα'}
const statusLabels:Record<FeedbackStatus|'pending','Εκκρεμούν'|'Εγκρίθηκαν'|'Απορρίφθηκαν'>={pending:'Εκκρεμούν',new:'Εκκρεμούν',triaged:'Εκκρεμούν',approved:'Εγκρίθηκαν',rejected:'Απορρίφθηκαν'}
const sourceLabels={reddit:'Reddit',hn:'HN',github:'GitHub'}
const verdictLabels={reproduced:'Αναπαράχθηκε','not-reproduced':'Δεν αναπαράχθηκε',worth:'Αξίζει',maybe:'Ίσως',no:'Όχι',info:'Πληροφορία'}
const recommendationLabels={worth:'Αξίζει',maybe:'Ίσως',no:'Όχι'}

function relativeDate(ts:string){const ms=Date.now()-Date.parse(ts),s=Math.floor(ms/1e3),m=Math.floor(s/60),h=Math.floor(m/60),d=Math.floor(h/24);if(d>0)return `${d}η`;if(h>0)return `${h}ω`;if(m>0)return `${m}λ`;return `${s}δ`}

function FeedbackCard({item,onRefresh,groupSize=1}:{item:FeedbackItem;onRefresh:()=>void;groupSize?:number}){
 const [expanded,setExpanded]=useState(false),[target,setTarget]=useState<'plan'|'issue'>(item.kind==='bug'?'issue':'plan'),[busy,setBusy]=useState(false),[result,setResult]=useState<{ok:boolean;draftPath?:string;error?:string}|null>(null)
 const pending=item.status==='new'||item.status==='triaged'
 const recommend=item.recommendation?{label:recommendationLabels[item.recommendation],cls:item.recommendation==='worth'?'okay':item.recommendation==='maybe'?'warn':''}:{label:'',cls:''}

 async function decide(decision:'approve'|'reject'){setBusy(true);setResult(null);try{const r=await window.api.feedback.decide({id:item.id,decision,target:decision==='approve'?target:undefined});setResult(r);if(r.ok)onRefresh()}catch(e){setResult({ok:false,error:String(e)})}finally{setBusy(false)}}

 const lines=item.text.split('\n'),clamped=lines.length>6||item.text.length>480
 return <article className="panel feedback-card">
  <div className="feedback-header">
   <span className={'chip '+(item.kind==='bug'?'warn':'')}>{kindLabels[item.kind]}</span>
   <span className="chip">{sourceLabels[item.source]}</span>
   <a href={item.url} target="_blank" rel="noopener noreferrer" className="feedback-link" onClick={e=>{e.preventDefault();void window.api.terminal.openLink(item.url)}}>↗</a>
   <strong className="feedback-author">{item.author}</strong>
   <time className="feedback-date">{relativeDate(item.createdAt)}</time>
   {groupSize>1&&<span className="chip" title="Ίδιο θέμα">×{groupSize}</span>}
  </div>
  <p className={'feedback-text '+(clamped&&!expanded?'clamped':'')}>{item.text}</p>
  {clamped&&<button className="feedback-expand" onClick={()=>setExpanded(x=>!x)}>{expanded?'λιγότερα':'περισσότερα'}</button>}
  {item.verdicts.length>0&&<div className="feedback-verdicts">{item.verdicts.map((v,i)=><div className="verdict-row" key={i}><strong>{v.agent}</strong><span className={'chip '+(v.verdict==='reproduced'||v.verdict==='worth'?'okay':v.verdict==='no'||v.verdict==='not-reproduced'?'failure':'')}>{verdictLabels[v.verdict]}</span><small>{v.note}</small>{v.evidence&&<code>{v.evidence}</code>}</div>)}</div>}
  {item.recommendation&&<div className="feedback-recommendation"><span className={'chip '+recommend.cls}>{recommend.label}</span>{item.recommendationNote&&<small>{item.recommendationNote}</small>}</div>}
  {!item.verdicts.length&&pending&&<p className="muted">Δεν έχει ελεγχθεί ακόμα</p>}
  {pending?<div className="feedback-actions"><label className="feedback-target">Στόχος:<select value={target} onChange={e=>setTarget(e.target.value as 'plan'|'issue')} disabled={busy} aria-label="Στόχος έγκρισης"><option value="plan">Plan</option><option value="issue">Issue</option></select></label><button disabled={busy} onClick={()=>void decide('reject')}>Απόρριψη</button><button className="primary" disabled={busy} onClick={()=>void decide('approve')}>Έγκριση</button></div>:<div className="feedback-decided"><span className={'chip '+(item.status==='approved'?'okay':'failure')}>{statusLabels[item.status]}</span><time>{item.decidedAt&&relativeDate(item.decidedAt)}</time>{item.draftPath&&<code>{item.draftPath}</code>}</div>}
  {result&&<p className={result.ok?'okay':'failure'} role="alert" aria-live="polite">{result.ok?`Αποθηκεύτηκε${result.draftPath?` → ${result.draftPath}`:''} (θα δημιουργηθεί draft μόνο)`:result.error??'Αποτυχία'}</p>}
 </article>
}

export default function Feedback(){
 const [items,setItems]=useState<FeedbackItem[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[kindFilter,setKindFilter]=useState<FeedbackKind|'all'>('all'),[statusFilter,setStatusFilter]=useState<'pending'|FeedbackStatus>('pending')

 const load=async()=>{setLoading(true);setError('');try{const list=await window.api.feedback.list();setItems(list)}catch(e){setError(String(e))}finally{setLoading(false)}}
 useEffect(()=>{void load()},[])

 const filtered=items.filter(i=>(kindFilter==='all'||i.kind===kindFilter)&&(statusFilter==='pending'?i.status==='new'||i.status==='triaged':i.status===statusFilter))
 const grouped=new Map<string,FeedbackItem[]>()
 for(const item of filtered){const key=item.groupId??item.id;if(!grouped.has(key))grouped.set(key,[]);grouped.get(key)!.push(item)}

 const counts={bug:items.filter(i=>i.kind==='bug').length,idea:items.filter(i=>i.kind==='idea').length,noise:items.filter(i=>i.kind==='noise').length,pending:items.filter(i=>i.status==='new'||i.status==='triaged').length}

 return <div className="view"><Head eyebrow="COMMUNITY / FEEDBACK" title="Feedback"><div className="feedback-counts"><span>Bugs: {counts.bug}</span><span>Προτάσεις: {counts.idea}</span><span>Θόρυβος: {counts.noise}</span><span>Εκκρεμούν: {counts.pending}</span></div></Head>
  <div className="feedback-filters"><label>Είδος:<select value={kindFilter} onChange={e=>setKindFilter(e.target.value as FeedbackKind|'all')} aria-label="Φίλτρο είδους">{(['all','bug','idea','noise','unclassified'] as const).map(k=><option key={k} value={k}>{kindLabels[k]}</option>)}</select></label><label>Κατάσταση:<select value={statusFilter} onChange={e=>setStatusFilter(e.target.value as 'pending'|FeedbackStatus)} aria-label="Φίλτρο κατάστασης">{(['pending','approved','rejected'] as const).map(s=><option key={s} value={s}>{statusLabels[s]}</option>)}</select></label></div>
  {error&&<p className="failure" role="alert">{error}</p>}{loading&&<p className="muted">Φόρτωση…</p>}{!loading&&filtered.length===0&&<p className="panel empty">{items.length===0?'Δεν υπάρχει feedback ακόμα. Τα σχόλια και τα Issues θα εμφανιστούν εδώ όταν συλλεχθούν.':'Δεν υπάρχουν αποτελέσματα με αυτά τα φίλτρα.'}</p>}{[...grouped.values()].map(group=>{const first=group[0];return <div key={first.groupId??first.id}>{group.map(item=><FeedbackCard key={item.id} item={item} onRefresh={load} groupSize={group.length}/>)}</div>})}
 </div>
}
