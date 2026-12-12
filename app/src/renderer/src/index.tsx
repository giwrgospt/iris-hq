import {useEffect,useRef,useState} from 'react'
import TimerWidget from './components/TimerWidget'
import PiDone from './components/PiDone'
import {createRoot} from 'react-dom/client'
import card from './card.generated.json'
import {useMissionControl} from './hooks'
export function VoiceToggle(){
  const {t}=useLang()
  const [enabled,setEnabled]=useState(true),[busy,setBusy]=useState(false)
  useEffect(()=>{const v=window.api.voice;let live=true;v.getEnabled().then(s=>live&&setEnabled(s.enabled)).catch(()=>{});const off=v.onEnabled(s=>setEnabled(s.enabled));return()=>{live=false;off?.()}},[])
  const flip=async()=>{setBusy(true);try{setEnabled((await window.api.voice.setEnabled(!enabled)).enabled)}catch{}finally{setBusy(false)}}
  return <button className={'iris-switch'+(enabled?'':' off')} aria-pressed={enabled} disabled={busy} title={t(enabled?'voice.tipOn':'voice.tipOff')} onClick={()=>void flip()}><svg aria-hidden="true" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg><span>{t('voice.name')}</span><i className="iris-track"><i className="iris-knob"/></i><b>{t(enabled?'voice.on':'voice.off')}</b></button>
}
import Terminal,{emptyTerminal} from './Terminal'
import Office from './screens/Office'
import { VoicePanel } from './components/VoicePanel'
import { PhonePanel } from './components/PhonePanel'
import {Brief,DecisionModal,Decisions,Head,Projects,Tasks,Timeline,needs} from './screens/Boards'
import {lazy,Suspense} from 'react'
// Feedback is optional (absent on public builds): resolved at build time, tab hidden when missing.
const feedbackMod=import.meta.glob('./screens/Feedback.tsx'),feedbackLoader=Object.values(feedbackMod)[0],Feedback=feedbackLoader?lazy(feedbackLoader as ()=>Promise<{default:React.ComponentType}>):null
import ErrorBoundary from './components/ErrorBoundary'
import AgentModels from './components/AgentModels'
import About from './components/About'
import Onboarding,{InstallBlock} from './components/Onboarding'
import {INSTALL_COMMANDS} from '../../contracts'
import {useLang,t as tr} from './i18n'
import './style.css'
import type {SetupItem,AgentChoice,TuneMode} from '../../contracts'
const allTabs=['Office','Projects','Tasks','Decisions','Brief','Timeline','Feedback','Voice'] as const;type Tab=typeof allTabs[number];const tabs=allTabs.filter(x=>x!=='Feedback'||Feedback);const icons=['▦','◇','▤','⚑','⊙','≡','◈','🎙️'];
function AgentPanel(){const {t,prefs,setPrefs}=useLang();const cur=prefs?.agent??null,ids:AgentChoice[]=['pi','claude-code','hermes','other']
 return <section className="panel rich"><h2>{t('agent.title')}</h2><p>{t('agent.current')} <strong>{cur?t('ob.agent.'+cur):t('agent.none')}</strong></p><div role="radiogroup" aria-label={t('agent.title')} style={{display:'flex',gap:8,flexWrap:'wrap',margin:'12px 0'}}>{ids.map(a=><button key={a} type="button" role="radio" aria-checked={cur===a} className={cur===a?'primary':''} onClick={()=>void setPrefs({agent:a})}>{t('ob.agent.'+a)}</button>)}</div>{cur&&INSTALL_COMMANDS[cur]&&<InstallBlock key={cur} agent={cur} tr={t}/>}<p className="muted">{t('agent.note')}</p></section>}
function TunePanel(){const {t,prefs,setPrefs}=useLang();const tu=prefs?.tune;if(!tu)return null
 const hours=Array.from({length:24},(_,h)=><option key={h} value={h}>{String(h).padStart(2,'0')}:00</option>),modes:[TuneMode,string][]=[['weekly','tune.weekly'],['on-error','tune.onError'],['manual','tune.manual']]
 return <><section className="panel rich"><fieldset style={{border:0,padding:0,margin:0}}><legend><h2>{t('tune.title')}</h2></legend><div role="radiogroup" style={{display:'flex',gap:8,flexWrap:'wrap',margin:'12px 0'}}>{modes.map(([m,k])=><button key={m} type="button" role="radio" aria-checked={tu.mode===m} className={tu.mode===m?'primary':''} onClick={()=>void setPrefs({tune:{mode:m}})}>{t(k)}</button>)}</div></fieldset>
 {tu.mode==='weekly'&&<p><label>{t('tune.day')} <select value={tu.day} onChange={e=>void setPrefs({tune:{day:Number(e.target.value)}})}>{[1,2,3,4,5,6,0].map(d=><option key={d} value={d}>{t('tune.d'+d)}</option>)}</select></label> <label>{t('tune.hour')} <select value={tu.hour} onChange={e=>void setPrefs({tune:{hour:Number(e.target.value)}})}>{hours}</select></label></p>}
 {tu.mode!=='manual'&&<p className="muted">{t(tu.mode==='weekly'?'tune.help':'tune.helpErr')}</p>}</section>
 </>}
function ExtensionSettings(){const {t}=useLang();const [settings,setSettings]=useState<{path:string;installed:boolean;source:string|null}|null>(null),[msg,say]=useState('');const load=()=>void window.api.globalExtension.status().then(setSettings,e=>say(String(e)));useEffect(load,[]);return <div className="view"><Head eyebrow={t('settings.eyebrow')} title={t('settings.title')}/><SetupPanel/><PhonePanel/><AgentPanel/><TunePanel/><section className="panel rich"><h2>{t('settings.adapter')}</h2><p>{t('settings.adapterDesc')}</p>{settings&&<><code>{settings.path}</code><details><summary>{t('settings.preview')}</summary><pre>{settings.source}</pre></details><button onClick={()=>void window.api.globalExtension.set(!settings.installed).then(r=>{say(r.ok?t('settings.saved'):r.error??t('settings.noChanges'));load()},e=>say(String(e)))}>{settings.installed?t('settings.remove'):t('settings.install')}</button></>}{msg&&<p>{msg}</p>}</section></div>}
// Startup check: a chip in the header when something required is missing; the list with fixes is in Settings.
function useSetup(){const [items,setItems]=useState<SetupItem[]|null>(null);const check=()=>void window.api.checkSetup().then(setItems).catch(()=>{});useEffect(check,[]);return [items,check] as const}
function SetupChip({open}:{open:()=>void}){const {t}=useLang();const [items]=useSetup();const missing=items?.filter(i=>i.required&&!i.ok)??[]
 if(!missing.length)return null
 return <button className="chip warn" title={t('setup.openHint')} onClick={open}>⚠ {t('setup.missing')} {missing.map(i=>i.label.split(' (')[0]).join(', ')}</button>}
function SetupPanel(){const {t}=useLang();const [items,check]=useSetup()
 return <section className="panel rich"><h2>{t('setup.title')}</h2><p>{t('setup.desc')}</p>{items?<ul>{items.map(i=><li key={i.id}><span className={i.ok?'okay':i.required?'failure':'warn'}>{i.ok?'✓':'✗'}</span> {i.label}{!i.ok&&<p className="muted">{i.fix}</p>}</li>)}</ul>:<p className="muted">{t('setup.checking')}</p>}<button onClick={check}>{t('setup.recheck')}</button></section>}
// Shows only when a newer installer exists in iris-hq/release (checked at start and every 10 minutes).
function UpdateButton(){const {t}=useLang();const [u,setU]=useState<{current:string;available:string|null;ready?:boolean}|null>(null),[busy,setBusy]=useState(false)
 const install=()=>{setBusy(true);void window.api.installUpdate().then(r=>{if(!r.ok)setBusy(false)}).catch(()=>setBusy(false))}
 // the main process watches the build folder and announces a new installer at once; polling is a backup
 useEffect(()=>{const check=()=>void window.api.checkUpdate().then(setU).catch(()=>{});check();const t=setInterval(check,120000)
  const offA=window.api.update.onAvailable(check),offR=window.api.update.onRequest(install),offReady=window.api.update.onReady(check);return()=>{clearInterval(t);offA();offR();offReady()}},[])
 if(!u?.available)return null
 return <button className="chip update" disabled={busy} title={t('update.current',{v:u.current})} onClick={install}>{u.ready?t('update.ready',{v:u.available}):t('update.available',{v:u.available})}</button>}
function App(){const {t,prefs}=useLang();const {board,projects,active,events,liveSession,error}=useMissionControl();const [tab,setTab]=useState<Tab|'Settings'>('Office'),[status,setStatus]=useState(emptyTerminal),[decision,setDecision]=useState(''),[notice,setNotice]=useState(''),[sweep,setSweep]=useState(false),[railCollapsed,setRailCollapsed]=useState(()=>{try{return localStorage.getItem('hq-rail-collapsed')==='1'}catch{return false}}),[aboutOpen,setAboutOpen]=useState(false);const noticeTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),old=useRef<string|null>(null),count=useRef(0),[clock,setClock]=useState(Date.now()),attention=needs(board);
 useEffect(()=>{const t=setInterval(()=>setClock(Date.now()),20000);return()=>clearInterval(t)},[])
 const flash=(s:string)=>{setNotice(s);clearTimeout(noticeTimer.current);noticeTimer.current=setTimeout(()=>setNotice(''),4800)};
 useEffect(()=>{if(!board||old.current===active)return;old.current=active;setSweep(true);flash(t('app.nowWorking',{name:board.project.name}));const tm=setTimeout(()=>setSweep(false),650);return()=>clearTimeout(tm)},[active,board?.project.slug]);
 useEffect(()=>{if(attention.count>count.current){try{const c=new AudioContext(),o=c.createOscillator(),g=c.createGain();o.type='sine';o.frequency.value=520;g.gain.setValueAtTime(.035,c.currentTime);g.gain.exponentialRampToValueAtTime(.001,c.currentTime+.25);o.connect(g);g.connect(c.destination);o.start();o.stop(c.currentTime+.28);o.onended=()=>void c.close()}catch{/* silent if no audio device */}}count.current=attention.count},[attention.count]);
 useEffect(()=>{document.title=card.appName;const listener=(e:KeyboardEvent)=>{if(e.key==='Escape'){setDecision('');setAboutOpen(false)}if(e.ctrlKey&&e.key.toLowerCase()==='b'&&!document.activeElement?.closest('.xterm, input, textarea, [contenteditable="true"]')){e.preventDefault();setRailCollapsed(x=>!x)}};window.addEventListener('keydown',listener);return()=>window.removeEventListener('keydown',listener)},[]);
 useEffect(()=>{try{localStorage.setItem('hq-rail-collapsed',railCollapsed?'1':'0')}catch{}},[railCollapsed])
 return <div className="app" style={{'--accent':card.uiAccent} as React.CSSProperties} data-clock={clock}>
  <header className="titlebar"><div className="brand"><span className="brand-symbol">◆</span><strong>{card.appName}</strong><small>{t('app.missionControl')}</small></div><VoiceToggle/><div className="grow"/><button aria-label={t('app.minimize')} onClick={()=>void window.api.window('minimize')}>─</button><button aria-label={t('app.maximize')} onClick={()=>void window.api.window('maximize')}>□</button><button className="quit" aria-label={t('app.close')} onClick={()=>void window.api.window('close')}>×</button></header>
  <div className={'desktop '+(railCollapsed?'rail-collapsed':'')}>
  <aside className="rail">
  <div className="rail-header">
  <span className="kicker">{t('app.workspace')}</span>
  </div>
  <button className="rail-toggle" aria-expanded={!railCollapsed} aria-label={railCollapsed?t('app.expandRail'):t('app.collapseRail')} title={(railCollapsed?t('app.expand'):t('app.collapse'))+' '+t('app.railHint')} onClick={()=>setRailCollapsed(x=>!x)}>{railCollapsed?'›':'‹'}</button>{tabs.map((x,i)=>
  <button className={x===tab?'current':''} aria-current={x===tab?'page':undefined} aria-label={x==='Feedback'?x:t('tab.'+x)} title={x==='Feedback'?x:t('tab.'+x)} onClick={()=>setTab(x)} key={x}>
  <span>{icons[allTabs.indexOf(x)]}</span>
  <span className="tab-label">{x==='Feedback'?x:t('tab.'+x)}</span>
  </button>)}<div className="grow"/>
  <button className={tab==='Settings'?'current':''} aria-label={t('tab.Settings')} title={t('tab.Settings')} onClick={()=>setTab('Settings')}>
  <span>⚙</span>
  <span className="tab-label">{t('tab.Settings')}</span>
  </button>
  <footer>
  <span className={'dot '+(liveSession?'live':'')}/>
  <span className="footer-label"> {liveSession?t('app.live'):t('app.standby')}</span>
  </footer>
  </aside>
   <main className="workspace"><div className="hud"><span className="kicker">⌁ &nbsp; {t('app.missionControl')}</span><span className="hud-path">{board?t('app.working',{name:board.project.name}):t('app.noProject')}</span><div className="grow"/><SetupChip open={()=>setTab('Settings')}/><UpdateButton/>{board?.plan&&board.plan.status!=='awaiting-approval'&&<button className="chip" onClick={()=>setDecision('plan')}>{t('app.plan')} · {board.plan.status}</button>}<button className="chip" onClick={()=>setAboutOpen(true)} title={t('app.about')}>ⓘ</button><span className={'signal '+(liveSession?'live':'')}>{liveSession?t('app.connected'):t('app.local')}</span></div>
   {attention.count>0&&<div className="attention"><strong>● &nbsp; {t('app.needsYou')} · {attention.count}</strong>{attention.plan&&<button onClick={()=>setDecision('plan')}>{attention.plan.title}</button>}{attention.approvals.map(a=><button key={a.id} onClick={()=>setDecision(a.id)}>{a.title}</button>)}{attention.alerts.length>0&&<button onClick={()=>setTab('Tasks')}>{t('app.taskAlerts',{n:attention.alerts.length})}</button>}</div>}
   {error&&<div className="banner failure">{error}</div>}
   <div className={'stage '+(tab==='Office'?'side':'')}><ErrorBoundary label={t('app.tabContent')} key={tab}><div className={'surface '+(tab==='Office'?'office-surface':'')}>
    {tab==='Office'&&<Office key={active??'none'} project={board} liveSession={liveSession} events={events} sweep={sweep}/>}
    {tab==='Projects'&&<Projects status={status} active={active} onNotice={flash}/>}{tab==='Tasks'&&<Tasks board={board}/>}
    {tab==='Decisions'&&<Decisions board={board} onPlan={()=>setDecision('plan')} onApproval={a=>setDecision(a.id)} notice={flash}/>}
    {tab==='Brief'&&<Brief board={board} onPlan={()=>setDecision('plan')}/>}{tab==='Timeline'&&<Timeline projects={projects}/>}{tab==='Feedback'&&Feedback&&<Suspense fallback={null}><Feedback/></Suspense>}{tab==='Settings'&&<><ExtensionSettings/><div className="view"><AgentModels/></div></>}
    {tab==='Voice'&&<VoicePanel/>}
   </div></ErrorBoundary>
   <Terminal onStatus={setStatus}/></div>
  </main></div>
  {decision&&board&&<ErrorBoundary label={t('app.decisionWindow')} onClose={()=>setDecision('')}><DecisionModal key={decision} board={board} kind={decision} close={()=>setDecision('')} notice={flash}/></ErrorBoundary>}{aboutOpen&&<About close={()=>setAboutOpen(false)}/>}{notice&&<div className="toast" role="status">{notice}</div>}<PiDone events={events}/><TimerWidget/>{prefs&&!prefs.onboarded&&<Onboarding/>}
 </div>
}
createRoot(document.getElementById('root')!).render(<ErrorBoundary label={tr('el','app.app')}><App/></ErrorBoundary>);
