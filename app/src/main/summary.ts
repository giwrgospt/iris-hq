import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {homedir} from 'node:os'
import {speechParts,speakable,notices} from './actions'

type Config={baseUrl:string,apiKey:string,model:string}
const SYSTEM='Συνόψισε το κείμενο στα ελληνικά σε 1 έως 3 σύντομες προτάσεις για ανάγνωση φωναχτά. Μόνο τα πιο σημαντικά. Χωρίς markdown, λίστες, κώδικα ή συνδέσμους.'
// freellmapi provider from Pi's models.json, read once; the key is never logged.
let cached:Promise<Config|null>|null=null
const loadConfig=()=>cached??=readFile(join(homedir(),'.pi','agent','models.json'),'utf8').then(s=>{const p=JSON.parse(s)?.providers?.freellmapi;return typeof p?.baseUrl==='string'&&p.baseUrl&&typeof p?.apiKey==='string'?{baseUrl:p.baseUrl.replace(/\/+$/,''),apiKey:p.apiKey,model:'auto'}:null}).catch(()=>null)

// Pi's reply -> a short Greek AI summary (+ code/link notices) for TTS; falls back to the first sentences. Never throws.
export async function summarizeForSpeech(reply:string,opts:{fetch?:typeof fetch,timeoutMs?:number,config?:Config}={}):Promise<string>{
 const fallback=()=>speakable(reply,220)
 try{
  const parts=speechParts(reply);if(parts.text.length<=220)return fallback()
  const cfg=opts.config??await loadConfig();if(!cfg)return fallback()
  const ac=new AbortController(),timer=setTimeout(()=>ac.abort(),opts.timeoutMs??6000)
  try{
   const r=await(opts.fetch??fetch)(`${cfg.baseUrl}/chat/completions`,{method:'POST',signal:ac.signal,headers:{'content-type':'application/json',authorization:`Bearer ${cfg.apiKey}`},body:JSON.stringify({model:cfg.model,max_tokens:200,temperature:0.2,messages:[{role:'system',content:SYSTEM},{role:'user',content:parts.text.slice(0,6000)}]})})
   if(!r.ok)return fallback()
   const j=await r.json() as {choices?:{message?:{content?:unknown}}[]},raw=j?.choices?.[0]?.message?.content
   let s=typeof raw==='string'?raw.replace(/```[\s\S]*?(```|$)/g,' ').replace(/https?:\/\/\S+/g,' ').replace(/^\s*[#>|*-]+\s*/gm,'').replace(/[*_~#|`]/g,'').replace(/\s+/g,' ').trim():''
   if(!s)return fallback()
   if(s.length>400)s=s.slice(0,400).replace(/\s+\S*$/,'').trimEnd()+'…'
   return [s,notices(parts)].filter(Boolean).join(' ')
  }finally{clearTimeout(timer)}
 }catch{return fallback()}
}
