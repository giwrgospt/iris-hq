import {useEffect,useMemo,useState} from 'react'
import {THINKING_LEVELS} from '../../../contracts'
import type {AgentModelInfo,ThinkingLevel} from '../../../contracts'
import {useLang} from '../i18n'

function Row({a,models}:{a:AgentModelInfo;models:string[]}){
  const {t}=useLang()
  const [model,setModel]=useState<string|null>(a.model),[thinking,setThinking]=useState<ThinkingLevel|null>(a.thinking)
  const [saved,setSaved]=useState<{model:string|null;thinking:ThinkingLevel|null}>({model:a.model,thinking:a.thinking})
  const [q,setQ]=useState(a.model??''),[open,setOpen]=useState(false),[idx,setIdx]=useState(0),[msg,setMsg]=useState('')
  const dflt=t('am.default')
  const matches=useMemo(()=>{const s=q.trim().toLowerCase();const m=(s&&s!==(model??'').toLowerCase()?models.filter(x=>x.toLowerCase().includes(s)):models).slice(0,50);return m},[q,models,model])
  const opts:(string|null)[]=[null,...matches]
  const id=`am-${a.name}`
  const pick=(v:string|null)=>{setModel(v);setQ(v??'');setOpen(false);setMsg('')}
  const changed=model!==saved.model||thinking!==saved.thinking
  const save=()=>void window.api.agentModels.set(a.name,model,thinking).then(r=>{if(r.ok){setSaved({model,thinking});setMsg(t('am.saved'))}else setMsg(r.error??'error')},e=>setMsg(String(e)))
  const onKey=(e:React.KeyboardEvent)=>{
    if(e.key==='ArrowDown'){e.preventDefault();setOpen(true);setIdx(i=>Math.min(i+1,opts.length-1))}
    else if(e.key==='ArrowUp'){e.preventDefault();setIdx(i=>Math.max(i-1,0))}
    else if(e.key==='Enter'&&open){e.preventDefault();pick(opts[idx]??null)}
    else if(e.key==='Escape'&&open){e.stopPropagation();setOpen(false)}
  }
  return <div style={{display:'flex',gap:8,alignItems:'flex-start',flexWrap:'wrap',margin:'8px 0'}}>
    <strong style={{minWidth:120}}>{a.name}</strong>
    <div style={{position:'relative',flex:'1 1 280px'}}>
      <input role="combobox" aria-label={`${a.name}: ${t('am.search')}`} aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={open?`${id}-o${idx}`:undefined}
        value={q} placeholder={dflt} style={{width:'100%'}}
        onChange={e=>{setQ(e.target.value);setOpen(true);setIdx(0);setMsg('')}} onFocus={()=>setOpen(true)} onBlur={()=>{setOpen(false);setQ(model??'')}} onKeyDown={onKey}/>
      {open&&<ul id={`${id}-list`} role="listbox" aria-label={a.name} style={{position:'absolute',zIndex:10,left:0,right:0,maxHeight:220,overflowY:'auto',margin:0,padding:0,listStyle:'none',background:'var(--panel,#222)',border:'1px solid #666'}}>
        {opts.map((o,i)=><li key={o??'__default'} id={`${id}-o${i}`} role="option" aria-selected={i===idx} style={{padding:'3px 8px',cursor:'pointer',background:i===idx?'rgba(128,128,128,.35)':undefined}}
          onMouseDown={e=>{e.preventDefault();pick(o)}}>{o??dflt}</li>)}
      </ul>}
    </div>
    <select aria-label={`${a.name}: ${t('am.thinking')}`} value={thinking??''} onChange={e=>{setThinking((e.target.value||null) as ThinkingLevel|null);setMsg('')}}>
      <option value="">{t('am.thinkDefault')}</option>{THINKING_LEVELS.map(l=><option key={l} value={l}>{l}</option>)}
    </select>
    <button disabled={!changed} onClick={save}>{t('am.save')}</button>
    <span role="status" style={{flexBasis:'100%'}}>{msg}</span>
  </div>
}

export default function AgentModels(){
  const {t}=useLang()
  const [agents,setAgents]=useState<AgentModelInfo[]|null>(null),[err,setErr]=useState(''),[models,setModels]=useState<string[]>([]),[modelsErr,setModelsErr]=useState('')
  useEffect(()=>{
    void window.api.agentModels.list().then(r=>{if(r.ok)setAgents(r.agents);else setErr(/no active project/i.test(r.error??'')?t('am.noProject'):(r.error??'error'))},e=>setErr(String(e)))
    void window.api.agentModels.models().then(r=>{if(r.ok)setModels(r.models);else setModelsErr(r.error??t('am.modelsErr'))},e=>setModelsErr(String(e)))
  },[])
  return <section className="panel rich"><h2>{t('am.title')}</h2>
    {err&&<p role="alert">{err}</p>}{modelsErr&&<p role="alert">{t('am.modelsErr')}: {modelsErr}</p>}
    {agents?.map(a=><Row key={a.name} a={a} models={models}/>)}
  </section>
}
