import {describe,it,expect} from 'vitest'
import {renderToString} from 'react-dom/server'
import {createElement as h} from 'react'
import type {Board} from '../../contracts'
import {t} from './i18n'
import card from './card.generated.json'
import {Brief,usageRows} from './screens/Boards'

;(globalThis as any).window=Object.assign((globalThis as any).window??{},{api:{}})
const el=(k:string)=>t('el',k)
const T=(runs:number,totalTokens:number,cost:number)=>({input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens,cost,runs})
const mk=(usage:Board['usage']):Board=>({project:{slug:'d',name:'Demo',path:'/x'},agents:{agents:{}},tasks:[],plan:null,approvals:[],mission:null,usage})
const [a,b]=[card.team[0].name,card.team[1].name]

describe('usageRows',()=>{
 it('orders by team order, unknown members last',()=>{
  const r=usageRows(mk({since:'s',updatedAt:'u',agents:{zzz:T(1,1,0),[b]:T(1,1,0),ghost:T(1,1,0),[a]:T(1,1,0)}}))
  expect(r.rows.map(x=>x.name)).toEqual([a,b,'ghost','zzz'])
 })
 it('totals sum runs, tokens and cost',()=>{
  const r=usageRows(mk({since:'s',updatedAt:'u',agents:{[a]:T(2,1500,0.5),[b]:T(3,500,0.25)}}))
  expect(r.total).toEqual({runs:5,tokens:2000,cost:0.75})
 })
 it('empty for null board, null usage, and empty agents',()=>{
  for(const bd of [null,mk(null),mk({since:'s',updatedAt:'u',agents:{}})])expect(usageRows(bd)).toEqual({rows:[],total:{runs:0,tokens:0,cost:0}})
 })
})

describe('Brief usage section',()=>{
 it('renders table with em dash for cost 0 and formatted cost otherwise',()=>{
  const html=renderToString(h(Brief,{board:mk({since:'2026-01-02T00:00:00Z',updatedAt:'u',agents:{[a]:T(2,1500,0),[b]:T(1,10,1.234)}}),onPlan:()=>{}}))
  expect(html).toContain('<table>');expect(html).toContain(`<th scope="row">${a}</th>`)
  expect(html).toContain('<td>1.5k</td><td>—</td>');expect(html).toContain('$1.23')
  expect(html).toContain(t('el','usage.since',{date:'2026-01-02'}))
 })
 it('shows empty-state text and no table when usage is null',()=>{
  const html=renderToString(h(Brief,{board:mk(null),onPlan:()=>{}}))
  expect(html).toContain(el('usage.empty'));expect(html).not.toContain('<table')
 })
})
