import {useEffect,useRef,useState} from 'react'
import card from '../card.generated.json'
import type {AppInfo} from '../../../contracts'

export default function About({close}:{close:()=>void}){
 const [info,setInfo]=useState<AppInfo|null>(null),[error,setError]=useState<string|null>(null),[tokenSet,setTokenSet]=useState(false),[token,setToken]=useState(''),[tokenBusy,setTokenBusy]=useState(false),[tokenMsg,setTokenMsg]=useState('')

 const closeRef=useRef(close);closeRef.current=close
 useEffect(()=>{
  window.api.about.info().then(setInfo,e=>setError(String(e)))
  window.api.update.tokenStatus().then(s=>setTokenSet(s.set)).catch(()=>{})
  const esc=(e:KeyboardEvent)=>{if(e.key==='Escape')closeRef.current()}
  window.addEventListener('keydown',esc)
  return()=>window.removeEventListener('keydown',esc)
 },[])

 const saveToken=()=>{
  setTokenBusy(true);setTokenMsg('')
  window.api.update.setToken(token).then(r=>{
   setTokenBusy(false)
   if(r.ok){setTokenSet(true);setToken('');setTokenMsg('Αποθηκεύτηκε. Θα ελέγχει για ενημερώσεις αυτόματα.')}
   else if(r.error==='invalid_token')setTokenMsg('Το token δεν είναι έγκυρο.')
   else if(r.error==='no_access')setTokenMsg('Το token δεν έχει πρόσβαση στο repo.')
   else if(r.error==='network')setTokenMsg('Δεν υπάρχει σύνδεση με το GitHub. Δοκίμασε ξανά.')
   else if(r.error==='no_encryption')setTokenMsg('Δεν είναι διαθέσιμη η ασφαλής αποθήκευση στα Windows.')
  },e=>{setTokenBusy(false);setTokenMsg(String(e))})
 }
 const removeToken=()=>{
  setTokenBusy(true);setTokenMsg('')
  window.api.update.setToken(null).then(()=>{setTokenBusy(false);setTokenSet(false);setTokenMsg('')},e=>{setTokenBusy(false);setTokenMsg(String(e))})
 }
 const handleKeyDown=(e:React.KeyboardEvent<HTMLInputElement>)=>{if(e.key==='Enter'&&token&&!tokenBusy)saveToken()}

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
    <section style={{marginBottom:12}}>
     <p><strong>Ενημερώσεις από GitHub</strong></p>
     <p className={tokenSet?'okay':'muted'} style={{marginTop:6,marginBottom:8}}>{tokenSet?'Συνδεδεμένο ✓':'Χωρίς token — οι αυτόματες ενημερώσεις είναι ανενεργές'}</p>
     <label htmlFor="gh-token" style={{display:'block',fontSize:12,marginBottom:4}}>GitHub token (μόνο ανάγνωση)</label>
     <div style={{display:'flex',gap:8,marginBottom:8}}>
      <input id="gh-token" type="password" autoComplete="off" placeholder="GitHub token (μόνο ανάγνωση)" value={token} onChange={e=>setToken(e.target.value)} onKeyDown={handleKeyDown} disabled={tokenBusy} style={{flex:1}}/>
      <button onClick={saveToken} disabled={!token||tokenBusy}>Αποθήκευση</button>
      {tokenSet&&<button onClick={removeToken} disabled={tokenBusy}>Αφαίρεση</button>}
     </div>
     {tokenMsg&&<p aria-live="polite" className={tokenMsg.startsWith('Αποθηκεύτηκε')?'okay':'failure'} style={{fontSize:12,marginTop:4}}>{tokenMsg}</p>}
    </section>
    <p className="muted" style={{fontSize:12}}>Οι άδειες των βιβλιοθηκών τρίτων βρίσκονται στο <code>THIRD_PARTY_NOTICES.txt</code> μέσα στον φάκελο εγκατάστασης.</p>
   </>}
  </div>
 </div>
}
