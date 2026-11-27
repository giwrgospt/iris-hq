#!/usr/bin/env node
// Submit a plan for approval: validates with the same rules as the app (actions.ts validPlan + conflictsFor),
// then writes $SATORU_DIR/projects/<active>/plan.json atomically with status "awaiting-approval".
// Usage: node scripts/plan.mjs <draft.json>   (draft: {title, scope, risks?, tasks:[{id,owner,title,files}]})
import {readFileSync,writeFileSync,renameSync,existsSync} from 'node:fs'
import {join,isAbsolute,normalize,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
const root=join(dirname(fileURLToPath(import.meta.url)),'..')
const fail=m=>{console.error('PLAN REJECTED: '+m);process.exit(1)}
const dir=process.env.SATORU_DIR;if(!dir)fail('SATORU_DIR is not set')
const src=process.argv[2];if(!src||!existsSync(src))fail('usage: node scripts/plan.mjs <draft.json>')
const team=JSON.parse(readFileSync(join(root,'app/src/renderer/src/card.generated.json'),'utf8')).team.map(t=>t.name)
const {activeProject}=JSON.parse(readFileSync(join(dir,'config.json'),'utf8'));if(!activeProject)fail('no active project')
let p;try{p=JSON.parse(readFileSync(src,'utf8'))}catch(e){fail('draft is not valid JSON: '+e.message)}
const errs=[]
if(typeof p.title!=='string'||!p.title.trim())errs.push('title missing')
if(!Array.isArray(p.tasks)||!p.tasks.length)errs.push('tasks missing')
if(p.risks!==undefined&&(!Array.isArray(p.risks)||p.risks.some(r=>typeof r!=='string')))errs.push('risks must be an array of strings')
const ids=new Set(),owners=new Map()
for(const t of p.tasks??[]){
 if(typeof t.id!=='string'||!t.id)errs.push('task without id');else if(ids.has(t.id))errs.push(`duplicate id ${t.id}`);ids.add(t.id)
 if(typeof t.title!=='string')errs.push(`${t.id}: title missing`)
 if(!team.includes(t.owner))errs.push(`${t.id}: owner "${t.owner}" not in team (${team.join(', ')})`)
 if(!Array.isArray(t.files))errs.push(`${t.id}: files must be an array`)
 for(const f of t.files??[]){
  if(typeof f!=='string'||!f)errs.push(`${t.id}: empty file path`)
  else if(isAbsolute(f)||f.split(/[\\/]/).includes('..'))errs.push(`${t.id}: "${f}" must be relative to the project, without ".." (iris-voice → voice/...)`)
  else{const k=normalize(f.replace(/\\/g,'/')).replaceAll('\\','/').toLowerCase();const o=owners.get(k)??new Set();o.add(t.id);owners.set(k,o)}
 }
}
for(const [f,o] of owners)if(o.size>1)errs.push(`"${f}" is shared by ${[...o].join(', ')} — give each file to one task`)
if(errs.length)fail('\n - '+errs.join('\n - '))
const out=join(dir,'projects',activeProject,'plan.json'),tmp=out+'.tmp-'+process.pid
const {status,note,decidedAt,...rest}=p
writeFileSync(tmp,JSON.stringify({...rest,status:'awaiting-approval'},null,2));renameSync(tmp,out)
console.log(`OK: plan "${p.title}" awaiting approval in ${activeProject}. Do NOT emit a 🔔 line for it.`)
