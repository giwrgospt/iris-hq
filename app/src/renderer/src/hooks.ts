import {useEffect,useState} from 'react'
import {LIVE_PROJECT,type Board,type Changed,type LogEvent,type Project} from '../../contracts'
export function useMissionControl(){
 const [board,setBoard]=useState<Board|null>(null),[projects,setProjects]=useState<Project[]>([]),[active,setActive]=useState<string|null>(null),[events,setEvents]=useState<LogEvent[]>([]),[liveSession,setLive]=useState(false),[error,setError]=useState('')
 useEffect(()=>{let gone=false,slug:string|null=null,stateRev=0,boardRev=0,logRev=0
  async function readBoard(){const version=++boardRev, captured=slug;const b=await window.api.state.getProject(captured??LIVE_PROJECT);if(!gone&&version===boardRev)setBoard(b)}
  async function config(){const version=++stateRev;const s=await window.api.state.get();if(gone||version!==stateRev)return;const changed=slug!==s.activeProject;slug=s.activeProject;setActive(slug);setProjects(s.projects);if(changed||version===1){setBoard(null);await readBoard()}}
  async function logs(){const version=++logRev;const [rows,status]=await Promise.all([window.api.state.getRecentEvents(),window.api.state.getTelemetryStatus()]);if(!gone&&version===logRev){setEvents(rows);setLive(status.liveSession)}}
  const run=(p:Promise<unknown>)=>void p.catch(e=>{if(!gone)setError(String(e.message??e))})
  const off=window.api.onStateChanged((e:Changed)=>{if(e.kind==='events')run(logs());else if(e.kind==='config'||e.kind==='registry')run(config());else if(e.project&&e.project===(slug??LIVE_PROJECT))run(readBoard())});run(config());run(logs());return()=>{gone=true;off()}
 },[])
 return {board,projects,active,events,liveSession,error}
}
