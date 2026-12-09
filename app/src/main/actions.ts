import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdir, realpath, stat, writeFile} from 'node:fs/promises'
import {basename, isAbsolute, join, normalize, relative, resolve} from 'node:path'
import type {Approval, Decision, Plan, Project, Task} from '../contracts'
import card from '../renderer/src/card.generated.json'
import {lockedUpdateJson, type State} from './state'
import type {Terminals} from './terminal'
import {redact} from '../../../hooks/state-lib.mjs'
const exec=promisify(execFile)
export const oneLine=(v:string)=>redact(v).replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]+/g,' ').trim().slice(0,1600)
// Greek → Latin (ELOT-style, simplified) so Greek names get readable ASCII slugs; slugs must stay [a-z0-9-].
const greek:Record<string,string>={α:'a',β:'v',γ:'g',δ:'d',ε:'e',ζ:'z',η:'i',θ:'th',ι:'i',κ:'k',λ:'l',μ:'m',ν:'n',ξ:'x',ο:'o',π:'p',ρ:'r',σ:'s',ς:'s',τ:'t',υ:'y',φ:'f',χ:'ch',ψ:'ps',ω:'o'}
// Pi's markdown reply -> the whole reply as sentence-bounded text for Greek TTS (no code, links or markup):
// as many full sentences as fit in max; a first sentence longer than max is word-cut with '…'.
export const speechParts=(v:string)=>{const code=v.includes('```'),F=/```[\s\S]*?(```|$)/g,link=/https?:\/\/\S/.test(v.replace(F,' ')),text=v.replace(/\[([^\]]*)\]\([^)]*\)/g,'$1').replace(F,' ').replace(/`([^`]*)`/g,'$1').replace(/https?:\/\/\S+/g,' ').replace(/^\s*[#>|*-]+\s*/gm,'').replace(/[*_~#|]/g,'').replace(/\s+/g,' ').trim();return {text,code,link}}
export const notices=(p:{code:boolean,link:boolean})=>[p.link&&'Υπάρχει σύνδεσμος.',p.code&&'Υπάρχει κώδικας στην οθόνη.'].filter(Boolean).join(' ')
export const speakable=(v:string,max=1500)=>{const {text:t,code,link}=speechParts(v),ss=(t.match(/.*?[.!?;…](?=\s|$)|.+$/g)??[]).map(x=>x.trim()).filter(Boolean),a=ss[0]??'';let s=a.length>max?(()=>{const c=a.slice(0,max+1).replace(/\s+\S*$/,'');return (c.length<=max?c:a.slice(0,max)).trimEnd()+'…'})():a;if(a.length<=max)for(const x of ss.slice(1)){if((s+' '+x).length>max)break;s+=' '+x};return [s,notices({code,link})].filter(Boolean).join(' ')}
// A spoken key name alone ("Enter", "πάτα escape", "Tab.") presses the key instead of typing the word.
const KEYS:Record<string,string>={enter:'\r',escape:'\u001b',esc:'\u001b',tab:'\t',backspace:'\u007f',up:'\u001b[A',down:'\u001b[B','πάνω':'\u001b[A','κάτω':'\u001b[B','πανω':'\u001b[A','κατω':'\u001b[B'}
export const voiceKey=(text:string)=>{const w=text.normalize('NFC').toLowerCase().replace(/[.,!?;:«»"']/g,' ').replace(/^\s*(πάτα|πάτησε|πατα|πατησε|press|hit)(\s+το)?\s+/u,'').trim();return Object.hasOwn(KEYS,w)?KEYS[w]:null}
// "Άλλαξε το μοντέλο σε Claude Opus 5-5" / "switch the model to GPT 5" / "βάλε το Claude Opus 5-5"
// -> Pi's "/model claude-opus-5-5" (exact id switches at once, otherwise Pi opens its picker filtered by it).
const MODEL_FAMILIES='claude|opus|sonnet|haiku|gpt|o\\d|gemini|gemma|nemotron|mistral|codestral|qwen|deepseek|llama|grok|kimi|glm|minimax|phi'
const PROVIDERS=['openrouter','nvidia','freellmapi','anthropic','openai','google','ollama','lmstudio','groq','mistral','deepseek','xai']
// Parakeet writes English names in Greek letters: accent-free Greek spelling -> Latin token (numbers too).
const SPOKEN:Record<string,string>={σονετ:'sonnet',οπους:'opus',χαικου:'haiku',κλοντ:'claude',κλοουντ:'claude',κλωντ:'claude',τζεμα:'gemma',γκεμα:'gemma',τζεμινι:'gemini',τζεμιναι:'gemini','τζι πι τι':'gpt',τζιπιτι:'gpt',ντιπσικ:'deepseek',κουεν:'qwen',λαμα:'llama',μιστραλ:'mistral',κιμι:'kimi',γκροκ:'grok',νεμοτρον:'nemotron',ωτο:'auto',οτο:'auto',αουτο:'auto','οπεν ραουτερ':'openrouter',οπενρουτερ:'openrouter',οπενραουτερ:'openrouter','φρι ελ ελ εμ':'freellmapi',φριλλμ:'freellmapi',ανθρωπικ:'anthropic',ανθροπικ:'anthropic',ενβιντια:'nvidia',νβιντια:'nvidia',ολαμα:'ollama',ενα:'1',δυο:'2',τρια:'3',τεσσερα:'4',πεντε:'5',εξι:'6',επτα:'7',εφτα:'7',οχτω:'8',οκτω:'8',εννεα:'9',εννια:'9',δεκα:'10'}
const SPOKEN_RE=new RegExp(`(?<!\\p{L})(?:${Object.keys(SPOKEN).sort((a,b)=>b.length-a.length).join('|')})(?!\\p{L})`,'gu')
const plain=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').normalize('NFC').toLowerCase()
const latin=(s:string)=>plain(s).replace(SPOKEN_RE,m=>SPOKEN[m])
// Whole spoken name -> exact model id, checked first. χρήστης will fill in more.
export const ALIASES:Record<string,string>={'το γρήγορο':'freellmapi/auto'}
export function modelCommand(text:string):string|null{
 const t=latin(text.trim().replace(/[.!?;«»"]+$/u,'').replace(/^\s*(?:ίρις|ιρις|iris)[,\s]+/iu,''))
 const alias=/^(?:βαλε|αλλαξε|γυρνα|περνα|switch|change|set|use)(?:\s+(?:to|the|το|στο|σε))*(?:\s+(?:μοντελο|model)(?:\s+(?:σε|στο|to|με))?)?\s+(.+)$/iu.exec(t)?.[1]?.trim()
 const bare=(s:string)=>latin(s).replace(/^(?:το|τον|τη|την|the)\s+/u,''),hit=alias&&Object.entries(ALIASES).find(([k])=>bare(k)===bare(alias))
 if(hit)return hit[1]
 const explicit=/^(?:άλλαξε|αλλαξε|βάλε|βαλε|γύρνα|γυρνα|πέρνα|περνα|switch|change|set|use)(?:\s+(?:to|the|το|στο|σε))*\s+(?:μοντέλο|μοντελο|model)(?:\s+(?:σε|στο|to|με))?\s+(.+)$/iu.exec(t)
 const implicit=explicit?null:new RegExp(`^(?:βάλε|βαλε|άλλαξε σε|αλλαξε σε|πέρνα σε|περνα σε|switch to|use)\\s+(?:το\\s+|τον\\s+|the\\s+)?((?:${PROVIDERS.join('|')}\\s+)?(?:${MODEL_FAMILIES})\\b.*)$`,'iu').exec(t)
 let name=(explicit??implicit)?.[1]?.trim(),from=''
 const tail=name&&/^(.+?)\s+(?:απο|from)\s+(\S+)$/iu.exec(name)  // "σόνετ από όπεν ράουτερ" -> openrouter/sonnet
 if(tail&&PROVIDERS.includes(tail[2].toLowerCase())){name=tail[1];from=tail[2].toLowerCase()+'/'}
 if(!name||name.length>80||/[\u0370-\u03ff]{3,}/u.test(name.replace(/\b(?:σε|το)\b/gu,'')))return null  // Greek words left = not a model name
 const words=name.toLowerCase().replace(/[,]/g,' ').split(/\s+/).filter(Boolean)
 const provider=from||(words.length>1&&PROVIDERS.includes(words[0])?words.shift()+'/':'')
 return !provider&&words.join('-')==='auto'?'freellmapi/auto':provider+words.join('-')
}
// "σλας μόντελ" / "σελας μοντέλο σόνετ" / "slash think high" -> Pi's "/model" / "/model sonnet" / "/think high".
const SLASH:Record<string,string>={μοντελ:'model',μοντελο:'model',μοντελα:'model',μοντελς:'model',θινκ:'think',θινκινγκ:'think',σκεψη:'think',νιου:'new',νεο:'new',ρεζιουμ:'resume',κομπακτ:'compact',χελπ:'help',βοηθεια:'help',σεσιον:'session',τρι:'tree',κουιτ:'quit',εξοδος:'quit',σετινγκς:'settings',ρυθμισεις:'settings'}
export function slashCommand(text:string):string|null{
 const m=/^(?:σλας|σελας|σλαας|σλαζ|slash|καθετος)\s+(\S+)(?:\s+(.+))?$/u.exec(latin(text.trim().replace(/[.!?;«»"]+$/u,'').replace(/^\s*(?:ίρις|ιρις|iris)[,\s]+/iu,'')))
 if(!m)return null
 const cmd=SLASH[m[1]]??(/^[a-z][a-z0-9:_-]*$/.test(m[1])?m[1]:null)
 if(!cmd)return null
 const args=(m[2]??'').trim(),a=cmd==='model'&&args?(modelCommand(`άλλαξε μοντέλο σε ${args}`)??args):cmd==='think'&&args?(thinkCommand(`σκέψη ${args}`)??args):args
 return a?`/${cmd} ${a}`:`/${cmd}`
}
// "θίνκινγκ χάι" / "σκέψη μέτρια" / "χωρίς σκέψη" -> Pi's thinking level (off|low|medium|high).
const THINK:Record<string,string>={χαι:'high',high:'high',υψηλη:'high',υψηλο:'high',μεγιστη:'high',μεγιστο:'high',μιντιουμ:'medium',medium:'medium',μετρια:'medium',μετριο:'medium',λοου:'low',low:'low',χαμηλη:'low',χαμηλο:'low',οφ:'off',off:'off'}
export function thinkCommand(text:string):string|null{
 const t=plain(text).trim().replace(/[.!?;«»"]+$/u,'').replace(/[,\s]+παρακαλω$/u,'').replace(/^(?:ιρις|iris)[,\s]+/u,'').replace(/^(?:παρακαλω|μπορεις να|θελω να|θα ηθελα να)[,\s]+(?:μου\s+)?/u,'').replace(/^(?:βαλεις|βαλε|αλλαξεις|αλλαξε)\s+(?:την?\s+|το\s+)?/u,'').trim()
 if(/^(?:χωρις σκεψη|κλεισε(?:ις)? (?:την? )?σκεψη|no thinking)$/u.test(t))return 'off'
 const m=/^(?:θινκινγκ?|thinking|think|σκεψη)(?:\s+(?:σε|στο|to))?\s+(\S+)$/u.exec(t)
 return m&&Object.hasOwn(THINK,m[1])?THINK[m[1]]:null
}
export const slugOf=(s:string)=>s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'').replace(/[α-ω]/g,c=>greek[c]??'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60)
export function within(root:string,path:string){const r=relative(root,path);return r===''||(!isAbsolute(r)&&r!=='..'&&!r.startsWith(`..${process.platform==='win32'?'\\':'/'}`))}
export function conflictsFor(plan:Plan):string[]{const hit=new Map<string,{name:string;owners:Set<string>}>();for(const t of plan.tasks)for(const f of t.files??[]){const n=normalize(f.replace(/\\/g,'/')).replaceAll('\\','/');const key=n.toLowerCase();const slot=hit.get(key)??{name:n,owners:new Set()};slot.owners.add(t.id);hit.set(key,slot)}return [...hit.values()].filter(n=>n.owners.size>1).map(n=>n.name)}
function validPlan(p:Plan|null):p is Plan {return !!p&&typeof p.title==='string'&&Array.isArray(p.tasks)&&new Set(p.tasks.map(t=>t.id)).size===p.tasks.length&&p.tasks.every(t=>typeof t.id==='string'&&typeof t.title==='string'&&card.team.some(a=>a.name===t.owner)&&Array.isArray(t.files)&&t.files.every(f=>typeof f==='string'&&f.length>0&&!isAbsolute(f)&&!f.split(/[\\/]/).includes('..')))}
export function createActions(state:State, tty:Terminals, workRoot:string){
 const git=async(cwd:string,args:string[])=> (await exec('git',['-C',cwd,...args],{timeout:7000,windowsHide:true})).stdout.trim()
 // Canonicalise the root once, like candidates, so a workspace opened through a junction/link still matches.
 let rootReal:Promise<string>|undefined
 const root=()=>rootReal??=realpath(workRoot).catch(()=>workRoot)
 const allowedDir=async(path:string)=>{const p=await realpath(path);if(!within(await root(),p)||!(await stat(p)).isDirectory())throw Error('outside_workspace');return p}
 const list=async()=>Promise.all((await state.registry()).map(async p=>{try{const cwd=await allowedDir(p.path);const [branch,dirty]=await Promise.all([git(cwd,['rev-parse','--abbrev-ref','HEAD']).catch(()=>git(cwd,['symbolic-ref','--short','HEAD'])),git(cwd,['status','--porcelain'])]);return {...p,branch,dirty:!!dirty}}catch{return {...p,branch:null,dirty:null}}}))
 const register=async(p:Project)=>{let exists=false;await lockedUpdateJson(state.path('registry.json'),old=>{exists=old.projects.some(x=>x.slug===p.slug||x.path===p.path);if(!exists)return {projects:[...old.projects,p]}},{projects:[] as Project[]});if(exists)return {ok:false,error:'already_exists'};await state.setActiveProject(p.slug);return {ok:true,project:p}}
 const load=async(slug:string)=>{if(!(await tty.status()).piRunning)return {ok:false,error:'pi_not_running'};const p=(await state.registry()).find(x=>x.slug===slug);if(!p)return {ok:false,error:'unknown_project'};await allowedDir(p.path);const r=await state.setActiveProject(slug);if(!r.ok)return r;return {...r,...await tty.inject(oneLine(`Switch the active project to ${p.name} at ${p.path}.`))}}
 const add=async(input:string)=>{const path=await allowedDir(input), name=basename(path), slug=slugOf(name);return slug?register({slug,name,path}):{ok:false,error:'invalid_name'}}
 const newProject=async(name:string,base?:string)=>{if(!(await tty.status()).piRunning)return {ok:false,error:'pi_not_running'};const slug=slugOf(name);if(!slug)return {ok:false,error:'invalid_name'};
  const baseDir=base?await allowedDir(base):join(workRoot,'projects');if(!base){await mkdir(baseDir,{recursive:true});await allowedDir(baseDir)}
  if((await state.registry()).some(p=>p.slug===slug))return {ok:false,error:'already_exists'};const path=resolve(baseDir,slug);try{await mkdir(path)}catch(e){if((e as NodeJS.ErrnoException).code==='EEXIST')return {ok:false,error:'already_exists'};throw e}
  await git(path,['init']);await writeFile(join(path,'README.md'),`# ${oneLine(name)}\n`,{flag:'wx'});return register({slug,name:oneLine(name),path})}
 const decidePlan=async(slug:string,decision:Decision,note:string)=>{if(!['approve','changes','reject'].includes(decision))return {ok:false,error:'invalid_decision'};if(!(await state.registry()).some(x=>x.slug===slug))return {ok:false,error:'unknown_project'};
  let title='',error='no_pending_plan',conflicts:string[]=[],board:Task[]|null=null
  await lockedUpdateJson<Plan|null>(state.projectFile(slug,'plan'),p=>{if(!validPlan(p)||p.status!=='awaiting-approval')return;conflicts=conflictsFor(p);if(decision==='approve'&&conflicts.length){error='conflict';return}title=p.title;const status=decision==='approve'?'approved':decision==='changes'?'changes-requested':'rejected';const decidedAt=new Date().toISOString();if(decision==='approve')board=p.tasks.map(t=>({id:t.id,title:t.title,owner:t.owner,files:t.files,status:'planned' as const,since:decidedAt}));return {...p,status,note:oneLine(note),decidedAt}},null)
  if(board)await lockedUpdateJson<Task[]>(state.projectFile(slug,'tasks'),()=>board??undefined,[])
  return title?{ok:true,...await tty.inject(oneLine(`Plan ${decision==='approve'?'approved':decision==='changes'?'needs changes':'rejected'} in ${card.appName}: ${title}. ${decision==='approve'?'Proceed.':note}`))}:{ok:false,error,conflicts}}
 const decideApproval=async(slug:string,id:string,decision:Decision,note:string)=>{if(!['approve','reject','discuss'].includes(decision))return {ok:false,error:'invalid_decision'};if(!(await state.registry()).some(x=>x.slug===slug))return {ok:false,error:'unknown_project'};
  let title='';await lockedUpdateJson<Approval[]|{approvals:Approval[]}>(state.projectFile(slug,'approvals'),old=>{const rows=Array.isArray(old)?old:old.approvals;const item=rows.find(x=>x.id===id&&x.status==='pending');if(!item)return;title=item.title;const status:Approval['status']=decision==='approve'?'approved':decision==='reject'?'rejected':'discussed';const changed=rows.map(x=>x===item?{...x,status,note:oneLine(note),decidedAt:new Date().toISOString()}:x);return Array.isArray(old)?changed:{approvals:changed}},[])
  return title?{ok:true,...await tty.inject(oneLine(`${card.appName} approval ${decision}: ${title}. ${note}`))}:{ok:false,error:'no_pending_approval'}}
 const approveAllApprovals=async(slug:string,note:string)=>{if(!(await state.registry()).some(x=>x.slug===slug))return {ok:false,error:'unknown_project',count:0}
  const titles:string[]=[];await lockedUpdateJson<Approval[]|{approvals:Approval[]}>(state.projectFile(slug,'approvals'),old=>{const rows=Array.isArray(old)?old:old.approvals;if(!rows.some(x=>x.status==='pending'))return;const decidedAt=new Date().toISOString();const changed=rows.map(x=>{if(x.status!=='pending')return x;titles.push(x.title);return {...x,status:'approved' as const,note:oneLine(note),decidedAt}});return Array.isArray(old)?changed:{approvals:changed}},[])
  const n=titles.length;if(!n)return {ok:false,error:'no_pending_approval',count:0}
  let shown:string[]=[],len=0;for(const t of titles){if(len+t.length+3>1500)break;shown.push(t);len+=t.length+3}
  const list=shown.join(' | ')+(shown.length<n?` | +${n-shown.length} more`:'')
  return {ok:true,count:n,...await tty.inject(oneLine(`${card.appName} approvals approve (${n}): ${list}. ${note}`))}}
 return {list,load,add,newProject,decidePlan,decideApproval,approveAllApprovals}
}
