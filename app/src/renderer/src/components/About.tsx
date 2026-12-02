import {useEffect,useRef,useState} from 'react'
import card from '../card.generated.json'
import type {AppInfo,Lang} from '../../../contracts'
import {useLang} from '../i18n'

export default function About({close}:{close:()=>void}){
 const {t,lang,setPrefs}=useLang()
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
   <button className="close" aria-label={t('about.close')} onClick={close}>×</button>
   <h2>{card.appName}</h2>
   {error?<p className="failure">{error}</p>:!info?<p className="muted">{t('about.loading')}</p>:<>
    <p style={{marginBottom:12}}><strong>{t('about.version')}</strong> {info.version}</p>
    <p style={{marginBottom:12}}><strong>{t('about.license')}</strong> {info.license}</p>
    <section style={{marginBottom:12}}>
     <p><strong>{t('about.logs')}</strong></p>
     <code style={{display:'block',padding:8,background:'#0d0a16',border:'1px solid var(--border)',borderRadius:4,marginTop:6,marginBottom:6,wordBreak:'break-all'}}>{info.logDir}</code>
     <button onClick={openLogs}>{t('about.openLogs')}</button>
    </section>
    <p style={{marginBottom:12}}><strong>{t('about.backups')}</strong><br/><code style={{fontSize:11,color:'#c8b8dc'}}>{info.backupDir}</code></p>
    <p className="muted" style={{fontSize:12,marginBottom:12}}>{t('about.updates')}</p>
    <p className="muted" style={{fontSize:12}}>{t('about.notices',{file:'THIRD_PARTY_NOTICES.txt'})}</p>
    <div role="radiogroup" aria-label={t('about.language')} style={{display:'flex',gap:8,alignItems:'center',marginTop:12}}>
     <strong>{t('about.language')}:</strong>
     {(['el','en'] as Lang[]).map(l=><button key={l} type="button" role="radio" aria-checked={lang===l} className={lang===l?'primary':''} onClick={()=>void setPrefs({lang:l})}>{l==='el'?'Ελληνικά':'English'}</button>)}
    </div>
   </>}
  </div>
 </div>
}
