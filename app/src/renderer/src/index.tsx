import {useEffect,useRef,useState} from 'react'
import TimerWidget from './components/TimerWidget'
import PiDone from './components/PiDone'
import {createRoot} from 'react-dom/client'
import card from './card.generated.json'
import {useMissionControl} from './hooks'
import Terminal,{emptyTerminal} from './Terminal'
import Office from './screens/Office'
import { VoicePanel } from './components/VoicePanel'
import {Brief,DecisionModal,Decisions,Head,Projects,Tasks,Timeline,needs} from './screens/Boards'
import Feedback from './screens/Feedback'
import ErrorBoundary from './components/ErrorBoundary'
import About from './components/About'
import './style.css'
import type {SetupItem} from '../../contracts'
const tabs=['Office','Projects','Tasks','Decisions','Brief','Timeline','Feedback','Voice'] as const;type Tab=typeof tabs[number];const icons=['▦','◇','▤','⚑','⊙','≡','◈','🎙️'];
function ExtensionSettings(){const [settings,setSettings]=useState<{path:string;installed:boolean;source:string|null}|null>(null),[msg,say]=useState('');const load=()=>void window.api.globalExtension.status().then(setSettings,e=>say(String(e)));useEffect(load,[]);return <div className="view"><Head eyebrow="LOCAL INTEGRATION" title="Settings"/><SetupPanel/><section className="panel rich"><h2>Global Pi adapter</h2><p>Project telemetry is already discovered from this repo. Reload or restart Pi after installing or removing the optional global adapter.</p>{settings&&<><code>{settings.path}</code><details><summary>Preview exact extension source</summary><pre>{settings.source}</pre></details><button onClick={()=>void window.api.globalExtension.set(!settings.installed).then(r=>{say(r.ok?'Saved. Reload Pi to apply.':r.error??'No changes');load()},e=>say(String(e)))}>{settings.installed?'Remove adapter':'Install adapter…'}</button></>}{msg&&<p>{msg}</p>}</section></div>}
// Startup check: a chip in the header when something required is missing; the list with fixes is in Settings.
function useSetup(){const [items,setItems]=useState<SetupItem[]|null>(null);const check=()=>void window.api.checkSetup().then(setItems).catch(()=>{});useEffect(check,[]);return [items,check] as const}
function SetupChip({open}:{open:()=>void}){const [items]=useSetup();const missing=items?.filter(i=>i.required&&!i.ok)??[]
 if(!missing.length)return null
 return <button className="chip warn" title="Άνοιξε τις ρυθμίσεις για οδηγίες" onClick={open}>⚠ Λείπει: {missing.map(i=>i.label.split(' (')[0]).join(', ')}</button>}
function SetupPanel(){const [items,check]=useSetup()
 return <section className="panel rich"><h2>Έλεγχος εγκατάστασης</h2><p>Τι χρειάζεται το Iris HQ σε αυτόν τον υπολογιστή.</p>{items?<ul>{items.map(i=><li key={i.id}><span className={i.ok?'okay':i.required?'failure':'warn'}>{i.ok?'✓':'✗'}</span> {i.label}{!i.ok&&<p className="muted">{i.fix}</p>}</li>)}</ul>:<p className="muted">Έλεγχος…</p>}<button onClick={check}>Έλεγχος ξανά</button></section>}
// Shows only when a newer installer exists in iris-hq/release (checked at start and every 10 minutes).
function UpdateButton(){const [u,setU]=useState<{current:string;available:string|null;ready?:boolean}|null>(null),[busy,setBusy]=useState(false)
 const install=()=>{setBusy(true);void window.api.installUpdate().then(r=>{if(!r.ok)setBusy(false)}).catch(()=>setBusy(false))}
 // the main process watches the build folder and announces a new installer at once; polling is a backup
 useEffect(()=>{const check=()=>void window.api.checkUpdate().then(setU).catch(()=>{});check();const t=setInterval(check,120000)
  const offA=window.api.update.onAvailable(check),offR=window.api.update.onRequest(install),offReady=window.api.update.onReady(check);return()=>{clearInterval(t);offA();offR();offReady()}},[])
 if(!u?.available)return null
 return <button className="chip update" disabled={busy} title={`Τρέχουσα έκδοση ${u.current}`} onClick={install}>{u.ready?`⬆ Ενημέρωση έτοιμη — επανεκκίνηση ${u.available}`:`⬆ Ενημέρωση ${u.available}`}</button>}
function App(){const {board,projects,active,events,liveSession,error}=useMissionControl();const [tab,setTab]=useState<Tab|'Settings'>('Office'),[status,setStatus]=useState(emptyTerminal),[decision,setDecision]=useState(''),[notice,setNotice]=useState(''),[sweep,setSweep]=useState(false),[railCollapsed,setRailCollapsed]=useState(()=>{try{return localStorage.getItem('hq-rail-collapsed')==='1'}catch{return false}}),[aboutOpen,setAboutOpen]=useState(false);const noticeTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),old=useRef<string|null>(null),count=useRef(0),[clock,setClock]=useState(Date.now()),attention=needs(board);
 useEffect(()=>{const t=setInterval(()=>setClock(Date.now()),20000);return()=>clearInterval(t)},[])
 const flash=(s:string)=>{setNotice(s);clearTimeout(noticeTimer.current);noticeTimer.current=setTimeout(()=>setNotice(''),4800)};
 useEffect(()=>{if(!board||old.current===active)return;old.current=active;setSweep(true);flash(`Now working on ${board.project.name}`);const t=setTimeout(()=>setSweep(false),650);return()=>clearTimeout(t)},[active,board?.project.slug]);
 useEffect(()=>{if(attention.count>count.current){try{const c=new AudioContext(),o=c.createOscillator(),g=c.createGain();o.type='sine';o.frequency.value=520;g.gain.setValueAtTime(.035,c.currentTime);g.gain.exponentialRampToValueAtTime(.001,c.currentTime+.25);o.connect(g);g.connect(c.destination);o.start();o.stop(c.currentTime+.28);o.onended=()=>void c.close()}catch{/* silent if no audio device */}}count.current=attention.count},[attention.count]);
 useEffect(()=>{document.title=card.appName;const listener=(e:KeyboardEvent)=>{if(e.key==='Escape'){setDecision('');setAboutOpen(false)}if(e.ctrlKey&&e.key.toLowerCase()==='b'&&!document.activeElement?.closest('.xterm, input, textarea, [contenteditable="true"]')){e.preventDefault();setRailCollapsed(x=>!x)}};window.addEventListener('keydown',listener);return()=>window.removeEventListener('keydown',listener)},[]);
 useEffect(()=>{try{localStorage.setItem('hq-rail-collapsed',railCollapsed?'1':'0')}catch{}},[railCollapsed])
 return <div className="app" style={{'--accent':card.uiAccent} as React.CSSProperties} data-clock={clock}>
  <header className="titlebar"><div className="brand"><span className="brand-symbol">◆</span><strong>{card.appName}</strong><small>MISSION CONTROL</small></div><div className="grow"/><button aria-label="Minimize" onClick={()=>void window.api.window('minimize')}>─</button><button aria-label="Maximize or restore" onClick={()=>void window.api.window('maximize')}>□</button><button className="quit" aria-label="Close window" onClick={()=>void window.api.window('close')}>×</button></header>
  <div className={'desktop '+(railCollapsed?'rail-collapsed':'')}><aside className="rail"><div className="rail-header"><span className="kicker">WORKSPACE</span></div><button className="rail-toggle" aria-expanded={!railCollapsed} aria-label={railCollapsed?'Ανάπτυξη μπάρας':'Σύμπτυξη μπάρας'} title={(railCollapsed?'Ανάπτυξη':'Σύμπτυξη')+' μπάρας (Ctrl+B)'} onClick={()=>setRailCollapsed(x=>!x)}>{railCollapsed?'›':'‹'}</button>{tabs.map((x,i)=><button className={x===tab?'current':''} aria-current={x===tab?'page':undefined} aria-label={x} title={x} onClick={()=>setTab(x)} key={x}><span>{icons[i]}</span><span className="tab-label">{x}</span></button>)}<div className="grow"/><button className={tab==='Settings'?'current':''} aria-label="Settings" title="Settings" onClick={()=>setTab('Settings')}><span>⚙</span><span className="tab-label">Settings</span></button><footer><span className={'dot '+(liveSession?'live':'')}/><span className="footer-label"> {liveSession?'Telemetry live':'Local standby'}</span></footer></aside>
   <main className="workspace"><div className="hud"><span className="kicker">⌁ &nbsp; MISSION CONTROL</span><span className="hud-path">{board?`Working on ${board.project.name}`:'No project loaded'}</span><div className="grow"/><SetupChip open={()=>setTab('Settings')}/><UpdateButton/>{board?.plan&&board.plan.status!=='awaiting-approval'&&<button className="chip" onClick={()=>setDecision('plan')}>Plan · {board.plan.status}</button>}<button className="chip" onClick={()=>setAboutOpen(true)} title="Πληροφορίες εφαρμογής">ⓘ</button><span className={'signal '+(liveSession?'live':'')}>{liveSession?'Connected':'Local'}</span></div>
   {attention.count>0&&<div className="attention"><strong>● &nbsp; NEEDS YOU · {attention.count}</strong>{attention.plan&&<button onClick={()=>setDecision('plan')}>{attention.plan.title}</button>}{attention.approvals.map(a=><button key={a.id} onClick={()=>setDecision(a.id)}>{a.title}</button>)}{attention.alerts.length>0&&<button onClick={()=>setTab('Tasks')}>{attention.alerts.length} task alert(s)</button>}</div>}
   {error&&<div className="banner failure">{error}</div>}
   <div className={'stage '+(tab==='Office'?'side':'')}><ErrorBoundary label="Περιεχόμενο καρτέλας" key={tab}><div className={'surface '+(tab==='Office'?'office-surface':'')}>
    {tab==='Office'&&<Office key={active??'none'} project={board} liveSession={liveSession} events={events} sweep={sweep}/>}
    {tab==='Projects'&&<Projects status={status} active={active} onNotice={flash}/>}{tab==='Tasks'&&<Tasks board={board}/>}
    {tab==='Decisions'&&<Decisions board={board} onPlan={()=>setDecision('plan')} onApproval={a=>setDecision(a.id)}/>}
    {tab==='Brief'&&<Brief board={board} onPlan={()=>setDecision('plan')}/>}{tab==='Timeline'&&<Timeline projects={projects}/>}{tab==='Feedback'&&<Feedback/>}{tab==='Settings'&&<ExtensionSettings/>}
    {tab==='Voice'&&<VoicePanel/>}
   </div></ErrorBoundary>
   <Terminal onStatus={setStatus}/></div>
  </main></div>
  {decision&&board&&<ErrorBoundary label="Παράθυρο απόφασης" onClose={()=>setDecision('')}><DecisionModal key={decision} board={board} kind={decision} close={()=>setDecision('')} notice={flash}/></ErrorBoundary>}{aboutOpen&&<About close={()=>setAboutOpen(false)}/>}{notice&&<div className="toast" role="status">{notice}</div>}<PiDone events={events}/><TimerWidget/>
 </div>
}
createRoot(document.getElementById('root')!).render(<ErrorBoundary label="Εφαρμογή"><App/></ErrorBoundary>);
