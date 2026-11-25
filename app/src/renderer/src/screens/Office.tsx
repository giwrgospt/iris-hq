import {useEffect,useMemo,useRef,useState} from 'react'
import {LIVE_PROJECT,type AgentState,type Board,type LogEvent} from '../../../contracts'
import card from '../card.generated.json'
import {OFFICE_MAP,SPRITES} from '../officeAssets'
import {EDGES,NODES,ROOM_REGIONS,ROOM_SEATS,WORK_HOME,roomKeys,shortest,type Point,type Room} from '../office-model'
import {IrisBadge} from '../components/IrisBadge'

const lead=card.team[0].name
const isRoom=(r:unknown):r is Room=>typeof r==='string'&&Object.hasOwn(card.rooms,r)
function age(ts?:string,now=Date.now()){const n=Math.max(0,Math.floor((now-Date.parse(ts??''))/60000));return !Number.isFinite(n)?null:n<1?'now':n<60?`${n}m`:`${Math.floor(n/60)}h`}
const roomOf=(name:string|null)=>{const m=card.team.find(a=>a.name===name);return m?card.rooms[m.worksIn as Room]:''}
const kindOf=(e:LogEvent)=>e.payload.subagentType?`${String(e.payload.subagentType)}: `:''
// Ticker/inspector line: who goes where and why for subagent runs; generic otherwise.
const memo=(e:LogEvent)=>e.type==='spawn'?`${e.agent??'?'} → ${roomOf(e.agent)} · ${kindOf(e)}${String(e.payload.description??'')}`:e.type==='done'?`${e.agent??'?'} ✓ ${e.payload.status&&e.payload.status!=='completed'?`(${String(e.payload.status)}) `:''}${kindOf(e)}${String(e.payload.description??'')}`:`${e.agent??'Unattributed'} · ${e.type.replaceAll('_',' ')}${e.payload.description?` — ${String(e.payload.description)}`:''}`
const clip=(s:string,n=90)=>s.length>n?s.slice(0,n-1)+'…':s
function getRoom(member:typeof card.team[number],board:Board|null,row?:AgentState):Room|undefined{
 if(isRoom(row?.intendedRoom))return row.intendedRoom
 const task=board?.tasks.find(t=>t.owner===member.name&&t.status!=='done'&&t.status!=='planned')
 if(member.name===lead&&board?.approvals.some(a=>a.status==='pending'))return 'approval'
 if(board?.plan?.status==='awaiting-approval'&&board.plan.tasks.some(t=>t.owner===member.name))return 'briefing'
 if(task?.status==='blocked')return 'meeting'
 if(task?.status==='in-progress'||row?.state==='working')return member.worksIn as Room
 if(task?.status==='review'||task?.status==='in-review'||row?.state==='blocked')return 'meeting'
 if(member.name===lead)return member.worksIn as Room
}
const clamp=(n:number,a:number,b:number)=>Math.max(a,Math.min(b,n))
const match=(a:Point,b:Point)=>a[0]===b[0]&&a[1]===b[1]
function Walker({name,room,seat,row,selected,now,leaving,visible,onSelect,work}:{name:string;room:Room;seat:Point;row?:AgentState;selected:boolean;now:number;leaving:boolean;visible:boolean;onSelect:()=>void;work:boolean}){
 const [x,setX]=useState<{p:Point;pose:'front'|'side'|'back';right:boolean;ms:number;room:Room;moving:boolean}>({p:seat,pose:'front',right:false,ms:0,room,moving:false})
 const [from,setFrom]=useState<{at:Point;room:Room}>({at:seat,room})
 const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
 useEffect(()=>()=>{if(timer.current)clearTimeout(timer.current)},[])
 useEffect(()=>{
  // Finish the corridor route already underway before accepting a new destination.
  if(!visible||timer.current||(from.room===room&&match(from.at,seat)))return
  const hops=shortest(from.room,room);if(from.room!==room&&!hops.length)return
  const path=from.room===room?[seat]:[...hops.map(id=>NODES[id]),seat];
  function leg(index:number,previous:Point){const p=path[index];if(!p){timer.current=null;setFrom({at:seat,room});setX({p:seat,room,pose:'front',right:false,ms:0,moving:false});return}
   const dx=p[0]-previous[0],dy=p[1]-previous[1];if(!dx&&!dy){leg(index+1,p);return}const ms=clamp(Math.hypot(dx,dy)*32,220,1300);setX({p,room,pose:Math.abs(dx)>Math.abs(dy)?'side':dy<0?'back':'front',right:Math.abs(dx)>Math.abs(dy)&&dx>0,ms,moving:true});timer.current=setTimeout(()=>leg(index+1,p),ms)
  }leg(0,from.at)
 },[room,seat,from,visible])
 const s=SPRITES[name], stale=work&&now-Date.parse(row?.heartbeat??row?.since??'')>900000;
 const text=row?.voice||row?.say||(row?.state==='working'&&row.task?clip(row.task):undefined);return <div className={'walker '+(x.moving?'moving ':'')+(stale?'stale ':'')+(leaving&&x.moving?'leaving ':'')} data-member={name} data-room={x.room} data-moving={x.moving} data-pose={x.pose} data-right={x.right} style={{left:`${x.p[0]}%`,top:`${x.p[1]}%`,zIndex:Math.round(x.p[1]*10),transitionDuration:`${x.ms}ms`}}>
  {text&&<span className="bubble" title={row?.task} style={{borderColor:s?.colour}}>{text}</span>}
  {stale&&<small className="age-tag">{age(row?.heartbeat??row?.since,now)}</small>}
  <button aria-label={`Inspect ${name}`} title={name} className={'sprite '+(selected?'selected':'')} onClick={onSelect} style={{'--member':s?.colour??'var(--accent)'} as React.CSSProperties}><img src={s?.[x.pose]} alt="" style={{transform:x.right?'scaleX(-1)':undefined}}/></button>
 </div>
}
export default function Office({project,liveSession,events,sweep}:{project:Board|null;liveSession:boolean;events:LogEvent[];sweep:boolean}){
 const [demo,setDemo]=useState(false),[step,setStep]=useState(0),[overlay,setOverlay]=useState(false),[inspect,setInspect]=useState(''),[now,setNow]=useState(Date.now())
 useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),800);return()=>clearInterval(timer)},[])
 useEffect(()=>{if(!demo)return;const timer=setInterval(()=>setStep(n=>n+1),6500);return()=>clearInterval(timer)},[demo])
 const groups=Object.values(project?.agents.agents??{});const finishTimes=groups.filter(a=>a.state==='completed').map(a=>Date.parse(a.since));const completed=finishTimes.filter(t=>now-t>=2400).join(',');const timeSlice=liveSession?Math.floor(now/25000):0
 const placements=useMemo(()=>{const reserved=new Set<string>();for(const p of Object.values(WORK_HOME))reserved.add(p.join(','));return card.team.map((m,i)=>{
  const real=project?.agents.agents[m.name];const since=Date.parse(real?.since??'');const finishing=real?.state==='completed'&&now-since>=0&&now-since<2400;const leaving=real?.state==='completed'&&now-since>=2400&&now-since<8500;
  const room=demo?roomKeys[(step+(i*3))%roomKeys.length]:finishing?m.worksIn as Room:getRoom(m,project,real);
  const workSeat=room===m.worksIn?WORK_HOME[m.name]:null;let destination=room??((i+timeSlice)%2?'pantry':'lounge');let seat=workSeat??ROOM_SEATS[destination]?.find(p=>!reserved.has(p.join(',')));
  if(!seat){for(const r of ['pantry','lounge','briefing','meeting'] as Room[]){seat=ROOM_SEATS[r]?.find(p=>!reserved.has(p.join(',')));if(seat){destination=r;break}}}
  const actual=seat??WORK_HOME[m.name];reserved.add(actual.join(','));const task=project?.tasks.find(t=>t.owner===m.name&&t.status==='blocked');const alert=!demo&&m.name===lead&&project?.approvals.some(a=>a.status==='pending')?'amber':!demo&&task?'red':null;
  const row=real?.state==='completed'&&!finishing?{...real,say:undefined}:real;
  return {m,room:destination,seat:actual,row:demo?undefined:row,leaving,alert};
 })},[project,demo,step,completed,timeSlice]);
 const member=card.team.find(m=>m.name===inspect), sprite=member?SPRITES[member.name]:undefined;
 return <section className="office-view">
  <header className="screen-head"><div><p className="kicker">OPERATIONS FLOOR&nbsp; / &nbsp;01</p><h1>Office</h1></div><div className="grow"/><span className={'signal '+(liveSession?'live':'')}>{liveSession?'LIVE':'STANDBY'}</span>{import.meta.env.DEV||!window.location.protocol.startsWith('https')?<button aria-pressed={demo} className={demo?'danger':''} onClick={()=>{setStep(0);setDemo(!demo)}}>DEMO {demo?'ON':'OFF'}</button>:null}{(import.meta.env.DEV||new URLSearchParams(location.search).has('devtools'))&&<button aria-pressed={overlay} onClick={()=>setOverlay(!overlay)}>Coordinates</button>}</header>
  {(!project||project.project.slug===LIVE_PROJECT)&&!demo&&<p className="banner">Live session: βλέπεις τη ζωντανή δραστηριότητα του Pi χωρίς project. Για ξεχωριστό board ανά project, πρόσθεσέ το στα Projects.</p>}{demo&&<p className="banner demo">DEMO · simulated routes only. No tasks or activity are written.</p>}
  <div className="office-grid"><div className="map-wrap"><div className={'map '+((liveSession||demo)&&!sweep?'lit':'dim')} data-lights={(liveSession||demo)&&!sweep?'on':'off'}><img className="floor" src={OFFICE_MAP} alt="Top-down operations floor"/>
   {roomKeys.map(r=>{const [x,y,w,h]=ROOM_REGIONS[r];return <div key={r} className="room-hit" title={card.rooms[r]} style={{left:`${x}%`,top:`${y}%`,width:`${w}%`,height:`${h}%`}}><span>{card.rooms[r]}</span></div>})}
   {(liveSession||demo)&&placements.map(({m,room,seat,row,leaving,alert})=><div className={'actor '+(alert??'')} key={m.name}><Walker name={m.name} row={row} seat={seat} room={room} selected={inspect===m.name} now={now} visible={liveSession||demo} leaving={leaving} work={row?.state==='working'} onSelect={()=>setInspect(m.name)}/></div>)}
   {overlay&&<svg viewBox="0 0 100 100" preserveAspectRatio="none" className="map-overlay">{EDGES.map(([a,b])=><line key={a+b} x1={NODES[a][0]} y1={NODES[a][1]} x2={NODES[b][0]} y2={NODES[b][1]} stroke="#8ceede" strokeWidth=".22"/>)}{Object.entries(WORK_HOME).map(([n,[x,y]])=><g key={n}><circle cx={x} cy={y} r=".6" fill="#bb9bfc"/><text x={x+1} y={y} fill="white" fontSize="1.9">{n}</text></g>)}</svg>}
  </div></div><aside className="roster"><IrisBadge/><span className="kicker">TEAM ROSTER / {card.team.length}</span>{card.team.map(m=>{const row=project?.agents.agents[m.name], pic=SPRITES[m.name];return <button key={m.name} className="person" onClick={()=>setInspect(m.name)}><img src={pic?.portrait} alt="" style={{borderColor:pic?.colour}}/><span><strong>{m.name}</strong><small>{m.role} · {row?.state??'idle'}</small>{row?.task&&<small title={row.task}>{row.state==='working'?`→ ${card.rooms[m.worksIn as Room]} · `:''}{row.task}</small>}</span><span className={'dot '+(row?.state==='working'?'live':'')}/><time>{age(row?.heartbeat??row?.since,now)}</time></button>})}</aside></div>
  <footer className="ticker"><span className="kicker">LIVE TICKER</span>{events[0]?<span title={memo(events[0])}>{memo(events[0])}</span>:<span>Waiting for real activity</span>}</footer>
  {member&&<div className="backdrop" onClick={()=>setInspect('')}><article role="dialog" aria-modal="true" aria-label={`Inspect ${member.name}`} className="dialog person-dialog" onClick={e=>e.stopPropagation()}>
   <button className="close" onClick={()=>setInspect('')} aria-label="Close inspector">×</button><h2>{member.name}</h2><p>{member.role} · {project?.agents.agents[member.name]?.state??'idle'}</p><div className="inspector-art"><img src={sprite?.portraitLarge} alt="Character portrait"/>{(['front','side','back'] as const).map(p=><img key={p} src={sprite?.[p]} alt={p}/>)}</div><p>{project?.agents.agents[member.name]?.task??'No active task'}</p><ul>{events.filter(e=>e.agent===member.name).slice(0,10).map((e,i)=><li key={i}>{memo(e)}</li>)}</ul></article></div>}
 </section>
}
