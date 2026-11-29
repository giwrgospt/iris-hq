import {useEffect,useRef,useState} from 'react'
import card from '../card.generated.json'
import type {AppInfo} from '../../../contracts'

export default function About({close}:{close:()=>void}){
 const [info,setInfo]=useState<AppInfo|null>(null),[error,setError]=useState<string|null>(null)

 const closeRef=useRef(close);closeRef.current=close
 useEffect(()=>{
  window.api.about.info().then(setInfo,e=>setError(String(e)))
  const esc=(e:KeyboardEvent)=>{if(e.key==='Escape')closeRef.current()}
  window.addEventListener('keydown',esc)
  return()=>window.removeEventListener('keydown',esc)
 },[])

 const openLogs=()=>{
  window.api.about.openLogs().catch(e=>setError(String(e)))
 }

 return <div className="backdrop" onClick={close}>
  <div className="dialog" onClick={e=>e.stopPropagation()}>
   <button className="close" onClick={close}>×</button>
   <h2>{card.appName}</h2>
   {error?<p className="failure">{error}</p>:!info?<p className="muted">Φόρτωση…</p>:<>
    <p style={{marginBottom:12}}><strong>Έκδοση:</strong> {info.version}</p>
    <p style={{marginBottom:12}}><strong>Licence:</strong> {info.license}</p>
    <section style={{marginBottom:12}}>
     <p><strong>Φάκελος logs:</strong></p>
     <code style={{display:'block',padding:8,background:'#0d0a16',border:'1px solid var(--border)',borderRadius:4,marginTop:6,marginBottom:6,wordBreak:'break-all'}}>{info.logDir}</code>
     <button onClick={openLogs}>Άνοιγμα φακέλου logs</button>
    </section>
    <p style={{marginBottom:12}}><strong>Φάκελος backups:</strong><br/><code style={{fontSize:11,color:'#c8b8dc'}}>{info.backupDir}</code></p>
    <p className="muted" style={{fontSize:12,marginBottom:12}}>Οι ενημερώσεις έρχονται αυτόματα από το GitHub.</p>
    <p className="muted" style={{fontSize:12}}>Οι άδειες των βιβλιοθηκών τρίτων βρίσκονται στο <code>THIRD_PARTY_NOTICES.txt</code> μέσα στον φάκελο εγκατάστασης.</p>
   </>}
  </div>
 </div>
}
