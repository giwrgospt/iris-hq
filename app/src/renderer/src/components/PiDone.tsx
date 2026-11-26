import {useEffect,useRef,useState} from 'react'
import type {LogEvent} from '../../../contracts'

export function playQuestChime(){
 try{
  const c=new AudioContext(),notes=[{f:523.25,d:.09},{f:659.25,d:.09},{f:783.99,d:.22}];let t=c.currentTime
  notes.forEach(({f,d})=>{const o=c.createOscillator(),g=c.createGain();o.type='triangle';o.frequency.value=f;g.gain.setValueAtTime(.001,t);g.gain.exponentialRampToValueAtTime(.35,t+.01);g.gain.exponentialRampToValueAtTime(.001,t+d);o.connect(g);g.connect(c.destination);o.start(t);o.stop(t+d);t+=d});setTimeout(()=>void c.close(),500)
 }catch{/* silent if no audio device */}
}

export function firstLine(reply:unknown):string{
 if(typeof reply!=='string')return ''
 const stripped=reply.split('\n').map(l=>l.trim().replace(/^[#*`>\-]+\s*/,'')).find(l=>l)??''
 return stripped.length>120?stripped.slice(0,120)+'…':stripped
}

export function newIdle(events:LogEvent[],lastSeen:number):LogEvent|null{
 let newest:LogEvent|null=null,newestTs=lastSeen
 for(const e of events)if(e.type==='idle'){const ts=Date.parse(e.ts);if(ts>newestTs){newest=e;newestTs=ts}}
 return newest
}

export default function PiDone({events,projectName}:{events:LogEvent[];projectName?:string}){
 // Events load async: the first non-empty list is only the baseline (no chime on app start/reload).
 const lastSeen=useRef<number|null>(null),[show,setShow]=useState(false),[idle,setIdle]=useState<LogEvent|null>(null)
 useEffect(()=>{if(!events.length)return;if(lastSeen.current===null){lastSeen.current=newIdle(events,0)?Date.parse(newIdle(events,0)!.ts):0;return}const ev=newIdle(events,lastSeen.current);if(!ev)return;lastSeen.current=Date.parse(ev.ts);setIdle(ev);playQuestChime();if(!document.hasFocus())setShow(true)},[events])
 useEffect(()=>{if(!show)return;const t=setTimeout(()=>setShow(false),6000);return()=>clearTimeout(t)},[show,idle])
 if(!show||!idle)return null
 const reply=typeof idle.payload?.reply==='string'?idle.payload.reply:''
 return <div className="pi-done" role="status" aria-live="polite" onClick={()=>setShow(false)}><div className="pi-done-badge">✓</div><div><strong>Το Pi τελείωσε</strong>{projectName&&<span className="pi-done-project">{projectName}</span>}{reply&&<p className="pi-done-reply">{firstLine(reply)}</p>}</div></div>
}
