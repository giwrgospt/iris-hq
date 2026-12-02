import {useEffect,useRef,useState} from 'react'
import card from '../card.generated.json'
import {t,useLang} from '../i18n'
import type {AgentChoice,Lang} from '../../../contracts'

const AGENTS:AgentChoice[]=['pi','claude-code','hermes','other']
const INSTALL='npm install -g @earendil-works/pi-coding-agent'
const PI_URL='https://pi.dev'

export default function Onboarding(){
 const {prefs,setPrefs}=useLang()
 const [lang,setLang]=useState<Lang>(prefs?.lang??'el'),[step,setStep]=useState<'lang'|'agent'|'explain'>('lang'),[agent,setAgent]=useState<AgentChoice>('pi'),[copied,setCopied]=useState(false),[busy,setBusy]=useState(false)
 const first=useRef<HTMLButtonElement>(null)
 const tr=(k:string,v?:Record<string,string|number>)=>t(lang,k,v)
 useEffect(()=>{first.current?.focus()},[step])
 const finish=async(choice:AgentChoice)=>{setBusy(true);try{await setPrefs({lang,agent:choice,onboarded:true})}finally{setBusy(false)}}
 const pickLang=(l:Lang)=>{setLang(l);void setPrefs({lang:l})}
 const copy=()=>{void navigator.clipboard?.writeText(INSTALL).then(()=>{setCopied(true);setTimeout(()=>setCopied(false),2000)}).catch(()=>{})}
 const stepNo=step==='lang'?1:2
 const submitAgent=()=>{if(agent==='pi')void finish('pi');else setStep('explain')}
 const radios=(name:string,items:{id:string;label:string}[],value:string,set:(id:string)=>void)=><div role="radiogroup" aria-label={name} style={{display:'flex',gap:8,flexWrap:'wrap',margin:'12px 0'}}>{items.map((it,i)=><button key={it.id} ref={i===0?first:undefined} type="button" role="radio" aria-checked={value===it.id} className={value===it.id?'primary':''} onClick={()=>set(it.id)}>{it.label}</button>)}</div>
 return <div className="backdrop" style={{zIndex:1000}}><section className="dialog" role="dialog" aria-modal="true" aria-labelledby="ob-title" style={{'--accent':card.uiAccent,maxWidth:520} as React.CSSProperties}>
  <p className="kicker">{tr('ob.stepOf',{n:stepNo,m:2})}</p>
  <h2 id="ob-title">{tr('ob.title')}</h2>
  {step==='lang'&&<>
   <p>{tr('ob.langQ')}</p>
   <div role="radiogroup" aria-label={tr('ob.langGroup')} style={{display:'flex',gap:8,margin:'12px 0'}}>{(['el','en'] as Lang[]).map((l,i)=><button key={l} ref={i===0?first:undefined} type="button" role="radio" aria-checked={lang===l} className={lang===l?'primary':''} onClick={()=>pickLang(l)}>{l==='el'?'Ελληνικά':'English'}</button>)}</div>
   <p className="muted" style={{fontSize:12}}>{tr('ob.langHint')}</p>
   <div className="actions"><button className="primary" onClick={()=>setStep('agent')}>{tr('ob.next')}</button></div>
  </>}
  {step==='agent'&&<>
   <p id="ob-agent-q">{tr('ob.agentQ')}</p>
   {radios(tr('ob.agentGroup'),AGENTS.map(a=>({id:a,label:tr('ob.agent.'+a)})),agent,id=>setAgent(id as AgentChoice))}
   <div className="actions"><button onClick={()=>setStep('lang')}>{tr('ob.back')}</button><button className="primary" disabled={busy} onClick={submitAgent}>{agent==='pi'?tr('ob.finish'):tr('ob.next')}</button></div>
  </>}
  {step==='explain'&&<>
   <h3>{tr('ob.exTitle')}</h3>
   <p>{tr('ob.exBody')}</p>
   <p><button ref={first} type="button" className="link" onClick={()=>void window.api.terminal.openLink(PI_URL).catch(()=>{})}>{tr('ob.exLink')} ↗</button></p>
   <p>{tr('ob.exInstall')}</p>
   <div style={{display:'flex',gap:8,alignItems:'center'}}><code style={{flex:1,padding:8,background:'#0d0a16',border:'1px solid var(--border)',borderRadius:4,wordBreak:'break-all'}}>{INSTALL}</code><button type="button" onClick={copy} aria-live="polite">{copied?tr('ob.copied'):tr('ob.copy')}</button></div>
   <div className="actions"><button onClick={()=>setStep('agent')}>{tr('ob.back')}</button><button className="primary" disabled={busy} onClick={()=>void finish(agent)}>{tr('ob.continue')}</button></div>
  </>}
 </section></div>
}
