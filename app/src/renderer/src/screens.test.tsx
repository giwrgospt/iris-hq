import {describe,it,expect} from 'vitest'
import {renderToString} from 'react-dom/server'
import {createElement as h} from 'react'
import type {Board,LogEvent} from '../../contracts'
import {t} from './i18n'
import card from './card.generated.json'
import Office from './screens/Office'
import {Tasks,Brief,Decisions,Timeline,Projects,Empty,Head,phase,needs} from './screens/Boards'

// SSR in node: effects never run, so window.api is only a safety stub.
;(globalThis as any).window=Object.assign((globalThis as any).window??{},{api:{}})
const el=(k:string,v?:Record<string,string|number>)=>t('el',k,v)
const esc=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#x27;')
const lead=card.team[0].name
const now=new Date().toISOString()
const board:Board={project:{slug:'demo',name:'Demo Proj',path:'/x'},agents:{agents:{[lead]:{state:'working',task:'Build it',since:now}}},
 tasks:[{id:'t1',title:'Task One',owner:lead,status:'in-progress'},{id:'t2',title:'Task Done',owner:lead,status:'done',verified:true},{id:'t3',title:'Task Blocked',owner:lead,status:'blocked'}],
 plan:{status:'awaiting-approval',title:'Plan X',scope:'s',risks:[],tasks:[]},
 approvals:[{id:'a1',title:'Approve A',risk:'high',reason:'because',status:'pending',ts:now},{id:'a2',title:'Approve B',risk:'low',reason:'r',status:'pending',ts:now}],
 mission:{title:'Mission T',summary:'Mission S',objectives:['Obj1']}}
const ev:LogEvent[]=[{ts:now,agent:lead,type:'spawn',project:'demo',payload:{description:'doing thing',subagentType:'dev'}}]

describe('Office',()=>{
 it('renders empty (no project, no session) with live banner, title and every team member',()=>{
  const html=renderToString(h(Office,{project:null,liveSession:false,events:[],sweep:false}))
  expect(html).toContain(esc(el('office.title')));expect(html).toContain(esc(el('office.live')))
  for(const m of card.team)expect(html).toContain(esc(m.name))
  expect(html).not.toContain('class="walker')
 })
 it('renders populated live session with walkers and no live banner for a real project',()=>{
  const html=renderToString(h(Office,{project:board,liveSession:true,events:ev,sweep:false}))
  expect(html).toContain('class="walker');expect(html).not.toContain(esc(el('office.live')))
  expect(html).toContain('data-lights="on"')
 })
 it('sweep turns the lights off even with a live session',()=>{
  expect(renderToString(h(Office,{project:board,liveSession:true,events:[],sweep:true}))).toContain('data-lights="off"')
 })
})

describe('Boards',()=>{
 it('every view shows the no-project empty state when board is null',()=>{
  const e=esc(el('b.noProject'))
  for(const v of [h(Tasks,{board:null}),h(Brief,{board:null,onPlan(){}}),h(Decisions,{board:null,onPlan(){},onApproval(){},notice(){}}),h(Empty)])expect(renderToString(v)).toContain(e)
 })
 it('Tasks renders populated columns, titles and verified chip',()=>{
  const html=renderToString(h(Tasks,{board}))
  for(const s of ['Task One','Task Done','Task Blocked',el('tasks.verified')])expect(html).toContain(esc(s))
  expect(html).not.toContain(esc(el('b.noProject')))
 })
 it('Brief shows mission, plan, phase chip; falls back when mission is missing',()=>{
  const html=renderToString(h(Brief,{board,onPlan(){}}))
  expect(html).toContain('Mission T');expect(html).toContain('Obj1');expect(html).toContain('Plan X');expect(html).toContain(esc(el('phase.executing')))
  const bare=renderToString(h(Brief,{board:{...board,mission:null,plan:null,tasks:[]},onPlan(){}}))
  expect(bare).toContain('Demo Proj');expect(bare).toContain(esc(el('brief.none')))
 })
 it('Decisions lists approvals + approve-all with 2 pending; shows none-state when empty',()=>{
  const html=renderToString(h(Decisions,{board,onPlan(){},onApproval(){},notice(){}}))
  expect(html).toContain('Approve A');expect(html).toContain('Plan X');expect(html).toContain(esc(el('dec.approveAll',{n:2})))
  const none=renderToString(h(Decisions,{board:{...board,plan:null,approvals:[]},onPlan(){},onApproval(){},notice(){}}))
  expect(none).toContain(esc(el('dec.none')));expect(none).not.toContain(esc(el('dec.approveAll',{n:0})))
 })
 it('Timeline and Projects render their empty states with a stubbed api',()=>{
  expect(renderToString(h(Timeline,{projects:[board.project]}))).toContain(esc(el('tl.none')))
  const p=renderToString(h(Projects,{status:{attached:false,piRunning:false},active:null,onNotice(){}}))
  expect(p).toContain(esc(el('proj.empty')));expect(p).toContain('disabled')
 })
 it('phase/needs helpers: empty, blocked, ready',()=>{
  expect(phase(null)).toBe('');expect(phase(board)).toBe('executing')
  expect(phase({...board,tasks:[{id:'x',title:'x',owner:lead,status:'done',verified:true}]})).toBe('ready')
  expect(needs(null).count).toBe(0);expect(needs(board).count).toBe(4)
 })
 it('Head renders eyebrow and title',()=>{expect(renderToString(h(Head,{eyebrow:'EYE',title:'TTL'}))).toMatch(/EYE.*TTL/)})
})
