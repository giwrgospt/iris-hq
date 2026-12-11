import {readFile,mkdir,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
const base=new URL('../',import.meta.url)
const card=JSON.parse(await readFile(new URL('app/src/renderer/src/card.generated.json',base),'utf8'))
const ownership={
 'co-lead':['Co-lead and second-in-command: coordinate the team and check agents\' work for the lead.','Read-only inspection plus coordination notes. Never approve plans, never write production code.','read, grep, find, ls'],
 product:['Define scope and acceptance criteria; maintain the project brief and proposed plan.','Project brief and planning artifacts only. No production code, approvals, or task execution.','read, grep, find, ls, edit, write'],
 architect:['Design typed contracts and audit boundaries before implementation.','Own app/src/preload/** and app/src/contracts.ts. Inspect but never edit PTY, renderer screens, telemetry or state implementation.','read, grep, find, ls, edit, write, bash'],
 backend:['Implement state, PTY, telemetry and IPC handlers within approved scope.','Own app/src/main/** and hooks/**. Do not edit preload contracts or renderer screens.','read, grep, find, ls, edit, write, bash'],
 frontend:['Implement accessible renderer interactions and visual workflows.','Own app/src/renderer/**. Do not change preload contracts, main process, PTY or telemetry.','read, grep, find, ls, edit, write, bash'],
 qa:['Verify approved behavior, capture evidence and report regressions.','Own proof/** and test files only; never edit product code.','read, grep, find, ls, edit, write, bash'],
 release:['Bump the version and ship releases: build:patch or build:app, confirm the artifacts, commit the release.','Own app/package.json version, app/package-lock.json and release/**. Never edit product code.','read, grep, find, ls, edit, write, bash'],
 docs:['Document behavior and limitations from evidence, not speculation.','Own user-facing Markdown documentation except the Mission Card, context instructions and plan. Never touch production code.','read, grep, find, ls, edit, write'],
}
const dir=new URL('.pi/agents/',base);await mkdir(dir,{recursive:true});
for(const a of card.team.filter(m=>m.role!=='lead')){const [purpose,scope,tools]=ownership[a.role]??[`Advise on approved ${a.role} tasks.`,`Write only the files explicitly assigned by the approved plan; never expand your scope.`,`read, grep, find, ls, edit, write`];const text=`---\ndescription: ${JSON.stringify(purpose+' '+scope)}\ntools: ${tools}\n---\n\nYou are ${a.name}, the ${a.role} on this team: ${a.character}. Keep the personality light; the work comes first.\n\n${scope} Work only in approved files. Stay in the workspace.\n\nReport what changed and show the exact typecheck, Vitest or Playwright verification. State what you could not verify. Never commit unless told.\n`;const old=await readFile(new URL(`${a.name}.md`,dir),'utf8').catch(()=>'');const keep=['model','thinking'].map(k=>old.match(new RegExp(`^${k}:.*$`,'m'))?.[0]).filter(Boolean);await writeFile(new URL(`${a.name}.md`,dir),keep.length?text.replace(/^(description:.*)$/m,(l)=>l+'\n'+keep.join('\n')):text,'utf8');console.log(`${a.name}.md`)}
