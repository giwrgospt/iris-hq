import {useCallback,useEffect,useRef,useState} from 'react'
import type {TimerInfo,VoiceEvent} from '../../../contracts'
import {useLang} from '../i18n'

// Floating timer bar: appears only while a timer runs or the alarm rings, floats over the app and can be
// dragged anywhere inside the window (position remembered). When a timer ends the alarm sound loops,
// like an alarm clock, until "Σταμάτα" (click, Escape, or saying "σταμάτα") or after 2 minutes.
const POS_KEY='hq-timer-pos', RING_LIMIT_MS=120000
const pad=(n:number)=>String(n).padStart(2,'0')
const clock=(ms:number)=>{const s=Math.max(0,Math.ceil(ms/1000)),h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=s%60;return h?`${h}:${pad(m)}:${pad(x)}`:`${pad(m)}:${pad(x)}`}
type Tr=(k:string,v?:Record<string,string|number>)=>string
const human=(sec:number,t:Tr)=>{const h=Math.floor(sec/3600),m=Math.floor(sec%3600/60),s=sec%60;return [h&&(h===1?t('timer.hour1'):t('timer.hours',{n:h})),m&&(m===1?t('timer.min1'):t('timer.mins',{n:m})),s&&t('timer.secs',{n:s})].filter(Boolean).join(' ')||t('timer.zero')}
const clamp=(n:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,n))

export default function TimerWidget(){
 const {t}=useLang(),tRef=useRef(t);tRef.current=t
 const [timers,setTimers]=useState<TimerInfo[]>([]),[ring,setRing]=useState<string|null>(null),[now,setNow]=useState(Date.now())
 const [pos,setPos]=useState<{x:number;y:number}>(()=>{try{const p=JSON.parse(localStorage.getItem(POS_KEY)||'null');if(Number.isFinite(p?.x)&&Number.isFinite(p?.y))return p}catch{}return {x:window.innerWidth-300,y:64}})
 const box=useRef<HTMLDivElement>(null),drag=useRef<{dx:number;dy:number}|null>(null),audio=useRef<HTMLAudioElement|null>(null),ringTimer=useRef<ReturnType<typeof setTimeout>|null>(null)
 const live=useRef<TimerInfo[]>([]);live.current=timers

 const stop=useCallback(()=>{audio.current?.pause();if(ringTimer.current)clearTimeout(ringTimer.current);setRing(null);void window.api.alarm.setRinging(false).catch(()=>{})},[])
 const start=useCallback((label:string)=>{
  audio.current??=Object.assign(new Audio('./sounds/alarm.mp3'),{loop:true})
  audio.current.currentTime=0;void audio.current.play().catch(()=>{})
  setRing(label);void window.api.alarm.setRinging(true).catch(()=>{})
  if(ringTimer.current)clearTimeout(ringTimer.current);ringTimer.current=setTimeout(stop,RING_LIMIT_MS)
 },[stop])

 useEffect(()=>{
  void window.api.voice.listTimers().then(r=>setTimers(r.timers)).catch(()=>{})
  const off=window.api.voice.onEvent((e:VoiceEvent)=>{if(e.type!=='timer')return;const t=e.payload
   if(t.event==='started'&&t.id!=null&&t.seconds&&t.endsAt)setTimers(list=>[...list.filter(x=>x.id!==t.id),{id:t.id!,seconds:t.seconds!,endsAt:t.endsAt!}])
   else if(t.event==='cancelled')setTimers(list=>t.id==null?[]:list.filter(x=>x.id!==t.id))
   else if(t.event==='done'){const done=live.current.find(x=>x.id===t.id);start(done?tRef.current('timer.titleWith',{d:human(done.seconds,tRef.current)}):tRef.current('timer.title'));setTimers(list=>list.filter(x=>x.id!==t.id))}
   else if(t.event==='alarm')start(tRef.current('timer.alarm'))})
  const offStop=window.api.alarm.onStop(stop)
  const esc=(e:KeyboardEvent)=>{if(e.key==='Escape'&&audio.current&&!audio.current.paused)stop()}
  window.addEventListener('keydown',esc)
  return()=>{off();offStop();window.removeEventListener('keydown',esc);stop()}
 },[start,stop])

 useEffect(()=>{if(!timers.length)return;const t=setInterval(()=>setNow(Date.now()),250);return()=>clearInterval(t)},[timers.length])
 // keep the bar inside the window when it is resized
 useEffect(()=>{const fit=()=>setPos(p=>{const w=box.current?.offsetWidth??280,h=box.current?.offsetHeight??90;return {x:clamp(p.x,0,window.innerWidth-w),y:clamp(p.y,0,window.innerHeight-h)}});fit();window.addEventListener('resize',fit);return()=>window.removeEventListener('resize',fit)},[timers.length,ring])

 const down=(e:React.PointerEvent)=>{if((e.target as HTMLElement).closest('button'))return;drag.current={dx:e.clientX-pos.x,dy:e.clientY-pos.y};(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)}
 const move=(e:React.PointerEvent)=>{if(!drag.current)return;const w=box.current?.offsetWidth??280,h=box.current?.offsetHeight??90;setPos({x:clamp(e.clientX-drag.current.dx,0,window.innerWidth-w),y:clamp(e.clientY-drag.current.dy,0,window.innerHeight-h)})}
 const up=()=>{if(!drag.current)return;drag.current=null;setPos(p=>{localStorage.setItem(POS_KEY,JSON.stringify(p));return p})}

 if(!timers.length&&!ring)return null
 return <div ref={box} className={'timer-widget'+(ring?' ringing':'')} style={{left:pos.x,top:pos.y}} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} role="timer" aria-live="polite">
  <header><span className="kicker">⏱ TIMER</span><span className="grip" aria-hidden>⠿</span></header>
  {ring&&<div className="timer-ring"><strong>⏰ {ring}</strong><span>{t('timer.over')}</span><button className="primary" onClick={stop}>{t('timer.stop')}</button></div>}
  {[...timers].sort((a,b)=>a.endsAt-b.endsAt).map(t=>{const tr=tRef.current,left=t.endsAt-now,done=1-clamp(left/(t.seconds*1000),0,1)
   return <div className="timer-row" key={t.id}>
    <div className="timer-main"><span className="timer-clock">{clock(left)}</span><small>{human(t.seconds,tr)}</small><button className="timer-x" title={tr('timer.cancel')} aria-label={tr('timer.cancelTimer')} onClick={()=>{setTimers(list=>list.filter(x=>x.id!==t.id));void window.api.voice.cancelTimer(t.id).catch(()=>{})}}>✕</button></div>
    <div className="timer-bar"><span style={{width:`${done*100}%`}}/></div>
   </div>})}
 </div>
}
