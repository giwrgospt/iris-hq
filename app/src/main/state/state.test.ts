import {describe,it,expect} from 'vitest'
import {mkdtemp,readFile,rm,mkdir} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {appendEvent,localDay,lockedUpdateJson,redact,writeJson} from './lib'
import {createState} from './index'
import {detectPi} from '../terminal'
const begin=async()=>{const temp=resolve('../.satoru');await mkdir(temp,{recursive:true});return mkdtemp(join(temp,'proof-test-'))}
describe('Mission state and PTY guard',()=>{
 it('keeps JSON parseable across 200 concurrent increments',async()=>{const dir=await begin(),f=join(dir,'counter.json');try{await writeJson(f,{count:0});let completed=false,reads=0;const reader=(async()=>{while(!completed){const value=JSON.parse(await readFile(f,'utf8'));expect(value.count).toBeGreaterThanOrEqual(0);expect(value.count).toBeLessThanOrEqual(200);reads++;await delay(14+Math.random()*21)}})();try{const outcomes=await Promise.allSettled(Array.from({length:200},()=>lockedUpdateJson(f,s=>({count:s.count+1}),{count:0})));for(const r of outcomes)if(r.status==='rejected')throw r.reason}finally{completed=true;await reader}expect(JSON.parse(await readFile(f,'utf8'))).toEqual({count:200});expect(reads).toBeGreaterThan(5);console.log(`Final count: 200; ${reads} concurrent valid reads`)}finally{await rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:25})}},70000)
 it('redacts secrets without leaking known credentials',()=>{expect(redact({authorization:'token',text:'hello password="two words" and Bearer example-token-12345'})).toEqual({authorization:'[REDACTED]',text:'hello [REDACTED] and [REDACTED]'})})
 it('walks process descendants and ignores Pi in another terminal',()=>{const cli='C:/Users/user/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js';const t=[{pid:8,parent:1,name:'powershell.exe',line:''},{pid:10,parent:8,name:'node.exe',line:cli}];expect(detectPi(t,8)).toBe(true);expect(detectPi(t,21)).toBe(false)})
 it('never drops or repeats same-time events across pages',async()=>{const dir=await begin();const state=createState(dir,()=>{});try{const d=new Date(),ts=d.toISOString(),date=localDay(d),old=new Date(d.getTime()-86400000);
  for(let i=0;i<7;i++){const time=i===0?old.toISOString():ts;await appendEvent(join(dir,'events',`${i===0?localDay(old):date}.ndjson`),{ts:time,agent:null,type:'note',project:null,payload:{i}})}
  const ids=[];let p=await state.query({limit:2});for(;;){ids.push(...p.events.map(x=>x.payload.i));if(!p.next)break;p=await state.query({limit:2,after:p.next})}expect(ids).toEqual([6,5,4,3,2,1,0]);
 }finally{await state.close();await rm(dir,{recursive:true,force:true})}})
})
