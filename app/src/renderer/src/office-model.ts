import coords from './office-coordinates.json'
import card from './card.generated.json'
export type Point=[number,number]
export type Rect=[number,number,number,number]
export type Room=keyof typeof card.rooms
export type Coordinates={rooms:Partial<Record<Room,Rect>>;seats:Partial<Record<Room,Point[]>>;doors:Partial<Record<Room,Point>>;nodes:Record<string,Point>;edges:[string,string][]}
export const roomKeys=Object.keys(card.rooms) as Room[]
export const ROOM_REGIONS=coords.rooms as Record<Room,Rect>, ROOM_SEATS=coords.seats as Record<Room,Point[]>, ROOM_DOORS=coords.doors as Record<Room,Point>
export const NODES:Record<string,Point>={...ROOM_DOORS,...Object.fromEntries(Object.entries(coords.nodes).map(([id,p])=>[id,[p[0],p[1]] as Point]))}, EDGES=coords.edges as [string,string][]
export const ROOM_NODE=Object.fromEntries(roomKeys.map(r=>[r,r])) as Record<Room,string>
const used:Partial<Record<Room,number>>={}
export const WORK_HOME=Object.fromEntries(card.team.map(a=>{const r=a.worksIn as Room, i=used[r]??0;used[r]=i+1;const point=ROOM_SEATS[r]?.[i];if(!point)throw Error(`Not enough work seats in ${r}`);return [a.name,point]}))
export function shortest(from:string,to:string,edges=EDGES):string[]{
 const q=[[from]],seen=new Set([from]);for(const path of q){const p=path.at(-1)!;if(p===to)return path;for(const [a,b] of edges){const next=p===a?b:p===b?a:null;if(next&&!seen.has(next)){seen.add(next);q.push([...path,next])}}}return []
}
export function contains([x,y,w,h]:Rect,[px,py]:Point){return px>=x&&py>=y&&px<=x+w&&py<=y+h}
export function validateCoordinates(value:unknown):value is Coordinates {
 if(!value||typeof value!=='object')return false
 const c=value as Coordinates;const record=(v:unknown)=>v&&typeof v==='object'&&!Array.isArray(v);if(!record(c.rooms)||!record(c.seats)||!record(c.doors)||!record(c.nodes)||!Array.isArray(c.edges))return false
 const numbers=(v:unknown,n:number)=>Array.isArray(v)&&v.length===n&&v.every(x=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=100)
 for(const [r,v] of Object.entries(c.rooms))if(!roomKeys.includes(r as Room)||!numbers(v,4)||v[0]+v[2]>100||v[1]+v[3]>100||!v[2]||!v[3])return false
 for(const [r,v] of Object.entries(c.seats))if(!roomKeys.includes(r as Room)||!Array.isArray(v)||v.length>40||!v.every(p=>numbers(p,2)))return false
 for(const [r,v] of Object.entries(c.doors))if(!roomKeys.includes(r as Room)||!numbers(v,2))return false
 if(Object.keys(c.nodes).length>150 || Object.entries(c.nodes).some(([k,v])=>!/^j?[a-z][a-z0-9_-]{0,29}$/.test(k)||roomKeys.includes(k as Room)||!numbers(v,2)))return false
 const ids=new Set([...Object.keys(c.nodes),...Object.keys(c.doors)])
 return c.edges.length<=400&&c.edges.every(e=>Array.isArray(e)&&e.length===2&&e[0]!==e[1]&&e.every(x=>typeof x==='string'&&ids.has(x)))
}
