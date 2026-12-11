import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {readdir,readFile,realpath,rename,unlink,writeFile} from 'node:fs/promises'
import {join,sep} from 'node:path'
import {isThinkingLevel,type AgentModelInfo,type ThinkingLevel} from '../contracts'

const FRONT=/^(---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*)(?=\r?\n|$)/
const NAME=/^[a-z0-9][a-z0-9-]{0,40}$/
const MODEL=/^[A-Za-z0-9][\w.:@/+-]{0,199}$/
const unq=(v:string)=>v.trim().replace(/^(["'])(.*)\1$/,'$2')

export function readFront(text:string):{model:string|null;thinking:ThinkingLevel|null}{
  const m=FRONT.exec(text);let model:string|null=null,thinking:ThinkingLevel|null=null
  if(m)for(const line of m[2].split(/\r?\n/)){
    const k=/^(model|thinking)[ \t]*:(.*)$/.exec(line);if(!k)continue
    const v=unq(k[2]);if(k[1]==='model')model=v||null;else thinking=isThinkingLevel(v)?v:null
  }
  return {model,thinking}
}

export function applyFront(text:string,model:string|null,thinking:ThinkingLevel|null):string{
  const m=FRONT.exec(text);if(!m)throw Error('No front matter')
  const eol=m[1].endsWith('\r\n')?'\r\n':'\n'
  let lines=m[2].split(/\r?\n/)
  const want:Record<string,string|null>={model:model===null?null:`model: ${model}`,thinking:thinking===null?null:`thinking: ${thinking}`}
  for(const key of ['model','thinking']){
    const re=new RegExp(`^${key}[ \\t]*:`);const i=lines.findIndex(l=>re.test(l));const v=want[key]
    if(i>=0){if(v===null)lines.splice(i,1);else lines[i]=v}
    else if(v!==null){const d=lines.findIndex(l=>/^description[ \t]*:/.test(l));lines.splice(d>=0?d+1:lines.length,0,v)}
  }
  return m[1]+lines.join(eol)+m[3]+text.slice(m[0].length)
}

export function parseModelList(stdout:string):string[]{
  const out=new Set<string>()
  for(const raw of stdout.split(/\r?\n/)){
    const c=raw.trim().split(/\s+/);if(c.length<2)continue
    if(c[0].toLowerCase()==='provider'&&c[1].toLowerCase()==='model')continue
    out.add(`${c[0]}/${c[1]}`)
  }
  return [...out].sort()
}

const agentsDir=(root:string)=>join(root,'.pi','agents')

export async function listAgents(root:string):Promise<AgentModelInfo[]>{
  const dir=agentsDir(root);const files=await readdir(dir).catch(()=>[] as string[]);const res:AgentModelInfo[]=[]
  for(const f of files.sort()){
    const name=f.endsWith('.md')?f.slice(0,-3):'';if(!NAME.test(name))continue
    const text=await readFile(join(dir,f),'utf8').catch(()=>null);if(text===null)continue
    res.push({name,...readFront(text)})
  }
  return res
}

export async function setAgent(root:string,name:unknown,model:unknown,thinking:unknown,knownModels:readonly string[]):Promise<{ok:boolean;error?:string}>{
  try{
    if(typeof name!=='string'||!NAME.test(name))return{ok:false,error:'Invalid agent'}
    if(model!==null&&(typeof model!=='string'||!MODEL.test(model)||!knownModels.includes(model)))return{ok:false,error:'Unknown model'}
    if(thinking!==null&&!isThinkingLevel(thinking))return{ok:false,error:'Invalid thinking level'}
    const dir=await realpath(agentsDir(root));const file=await realpath(join(dir,`${name}.md`))
    if(!file.startsWith(dir+sep))return{ok:false,error:'Invalid agent'}
    const next=applyFront(await readFile(file,'utf8'),model,thinking)
    const tmp=`${file}.tmp-${randomUUID()}`
    try{await writeFile(tmp,next,'utf8');await rename(tmp,file)}catch(e){await unlink(tmp).catch(()=>{});throw e}
    return{ok:true}
  }catch(e){return{ok:false,error:e instanceof Error?e.message:String(e)}}
}

let cache:string[]|null=null
export async function loadModels():Promise<{ok:boolean;models:string[];error?:string}>{
  if(cache)return{ok:true,models:cache}
  return new Promise(done=>execFile('pi',['--list-models'],{shell:true,windowsHide:true,timeout:60000,maxBuffer:4_000_000},(e,stdout,stderr)=>{
    if(e)return done({ok:false,models:[],error:String(stderr||e.message).slice(0,300)})
    const models=parseModelList(String(stdout)||String(stderr));if(!models.length)return done({ok:false,models:[],error:'No models found'})
    cache=models;done({ok:true,models})
  }))
}
