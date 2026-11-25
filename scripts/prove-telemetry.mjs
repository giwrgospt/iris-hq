import {spawn} from 'node:child_process'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {mkdir,readFile,mkdtemp,writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {localDay,writeJson} from '../hooks/state-lib.mjs'
const root=dirname(dirname(fileURLToPath(import.meta.url))), state=await mkdtemp(join(root,'.satoru','proof-hook-')), slug='hook-proof';const card=JSON.parse(await readFile(join(root,'app/src/renderer/src/card.generated.json'),'utf8'));const [lead,subject,excluded]=card.team;
await mkdir(join(state,'events'),{recursive:true});await writeJson(join(state,'config.json'),{activeProject:slug});await writeJson(join(state,'registry.json'),{projects:[{slug,name:'Isolated verification',path:root}]});
const ts=new Date().toISOString();async function send(event,p){await new Promise((ok,no)=>{const proc=spawn(process.execPath,[join(root,'hooks/telemetry.mjs'),event],{env:{...process.env,SATORU_DIR:state},stdio:['pipe','ignore','ignore']});proc.once('error',no);proc.stdin.once('error',no);proc.once('exit',n=>n===0?ok():no(Error(`hook returned ${n}`)));proc.stdin.end(JSON.stringify({event,ts,cwd:root,sessionId:'cli-fixture',...p}),'utf8')})}
await send('spawn',{agent:subject.name,description:'Verify tracker',runId:'test'});await send('done',{agent:'',finalMessage:'Not attributed'});await send('done',{agent:subject.name,finalMessage:'Own closing line',runId:'test'});await send('idle',{lastAssistantText:`\`\`\`\n🎬 ${excluded.name} → meeting · "Ignored"\n\`\`\`\n🎬 ${lead.name} → approval · "Real fixture directive"`});
const board=JSON.parse(await readFile(join(state,'projects',slug,'agents.json'),'utf8')),log=await readFile(join(state,'events',`${localDay()}.ndjson`),'utf8'),items=log.trim().split('\n').map(x=>JSON.parse(x));
assert.equal(board.agents[subject.name].say,'Own closing line');assert.equal(board.agents[lead.name].intendedRoom,'approval');assert(!board.agents[excluded.name]);assert(items.some(e=>e.agent===null&&e.payload.phantom===true));
await writeJson(join(root,'proof/part-10-cli-agents.json'),board);await writeFile(join(root,'proof/part-10-cli-events.ndjson'),log,'utf8');console.log('PASS actual stdin processes: spawn, phantom done, real done, and fenced directive');
