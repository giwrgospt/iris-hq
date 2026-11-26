import {useEffect,useRef,useState} from 'react'
import {Terminal as XTerm} from '@xterm/xterm'
import {FitAddon} from '@xterm/addon-fit'
import {WebLinksAddon} from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import card from './card.generated.json'
import type {TerminalStatus} from '../../contracts'
const storage='hq-terminal-tabs', base={tabs:['main'],active:'main'}
function stored():typeof base{try{const x=JSON.parse(localStorage.getItem(storage)||'null');if(Array.isArray(x?.tabs)&&x.tabs.length>0&&x.tabs.length<15&&x.tabs.every((i:unknown)=>typeof i==='string'&&/^[\w-]{1,64}$/.test(i))&&x.tabs.includes(x.active))return x}catch{}return base}
export const emptyTerminal={attached:false,piRunning:false}
export default function Terminal({onStatus}:{onStatus:(value:TerminalStatus)=>void}){
 const [{tabs,active},setTabs]=useState(stored),[open,setOpen]=useState(localStorage.getItem('hq-terminal-open')==='1'),[status,setStatus]=useState<TerminalStatus>(emptyTerminal),[message,setMessage]=useState(''),[big,setBig]=useState(localStorage.getItem('hq-terminal-big')==='1')
 const node=useRef<HTMLDivElement>(null),xterm=useRef<XTerm|null>(null), pending=useRef<Promise<unknown>>(Promise.resolve()), opened=useRef(open)
 useEffect(()=>{localStorage.setItem(storage,JSON.stringify({tabs,active}));},[tabs,active]);useEffect(()=>{opened.current=open;localStorage.setItem('hq-terminal-open',open?'1':'0')},[open]);useEffect(()=>{localStorage.setItem('hq-terminal-big',big?'1':'0')},[big])
 useEffect(()=>{let disposed=false,ready=false;const queued:string[]=[];const term=new XTerm({fontFamily:'Cascadia Mono, Consolas, monospace',fontSize:12,scrollback:10000,convertEol:false,allowProposedApi:true,theme:{background:'#090a10',foreground:'#e7dfed',cursor:'#b896ff',selectionBackground:'#503d77'}});const fitter=new FitAddon();term.loadAddon(fitter);term.loadAddon(new WebLinksAddon((_e,url)=>void window.api.terminal.openLink(url).catch(()=>{})));term.registerLinkProvider({provideLinks(line,callback){const text=term.buffer.active.getLine(line-1)?.translateToString(true)??'';const matches=[...text.matchAll(/(["'`])([A-Za-z]:[\\/][^"'`\n]+?)\1|(?:^|[\s(])([A-Za-z]:[\\/][^\s<>|"'`()]+)/gu)];callback(matches.map(m=>{const path=m[2]??m[3],x=(m.index??0)+m[0].indexOf(path)+1;return {text:path,range:{start:{x,y:line},end:{x:x+path.length-1,y:line}},activate:()=>void window.api.terminal.openLink(path).catch(()=>{})}}))}});xterm.current=term;term.open(node.current!);
  // Shift+PageUp/PageDown scroll the history like Windows Terminal (Pi does not use the mouse or an alternate screen).
  term.attachCustomKeyEventHandler(e=>{if(e.type==='keydown'&&e.shiftKey&&(e.key==='PageUp'||e.key==='PageDown')){term.scrollPages(e.key==='PageUp'?-1:1);return false}return true})
  // Pi asks the terminal for its colours (OSC 4 palette, 10/11/12 fg/bg/cursor). Through Windows ConPTY the
  // replies reach Pi as typed text, so numbers appeared in its input box. Swallow the queries only;
  // Pi falls back to its default theme, as with any terminal that does not answer.
  for(const id of [4,10,11,12])term.parser.registerOscHandler(id,data=>data.includes('?'))
  let sent='';
  // Resize the PTY only when the grid really changes: every resize makes Pi redraw and clear the scrollback.
  const fit=()=>{if(disposed||!node.current?.clientHeight)return;fitter.fit();const size=`${term.cols}x${term.rows}`;if(ready&&size!==sent){sent=size;void window.api.terminal.resize(active,term.cols,term.rows).catch(()=>{})}};const resize=new ResizeObserver(fit);resize.observe(node.current!)
  const off=window.api.terminal.onData(({sid,data})=>{if(sid!==active)return;if(ready)term.write(data);else queued.push(data)});
  const input=term.onData(data=>{if(ready)void window.api.terminal.data(active,data).catch(()=>{})});
  const poll=async()=>{const s=await window.api.terminal.status(active);if(!disposed){setStatus(s);onStatus(s)}}
  const attach=window.api.terminal.attach(active).then(({buffer})=>new Promise<void>(resolve=>{if(disposed){resolve();return}term.write(buffer,()=>{if(!disposed){const future=queued.join('');queued.length=0;ready=true;if(future&&!buffer.endsWith(future))term.write(future);fit();void poll()}resolve()})})).catch(e=>{if(!disposed)setMessage(String(e.message??e))});pending.current=attach
  const timer=setInterval(()=>{if(ready)void poll().catch(()=>{})},2000)
  return()=>{disposed=true;off();resize.disconnect();clearInterval(timer);input.dispose();term.dispose();xterm.current=null}
 },[active,onStatus])
 const write=async(value:string)=>{setOpen(true);await pending.current;await window.api.terminal.data(active,value);xterm.current?.focus()}
 const launch=async()=>{setOpen(true);await pending.current;await window.api.terminal.launchPi(active);xterm.current?.focus()}
 const wake=async()=>{setOpen(true);let s=await window.api.terminal.status(active);if(!s.piRunning){setMessage('Starting Pi…');await launch();for(let i=0;i<20&&!s.piRunning;i++){await new Promise(r=>setTimeout(r,750));s=await window.api.terminal.status(active)}if(!s.piRunning){setMessage('Pi did not become ready. Check the terminal.');return}}const r=await window.api.terminal.inject(`Hello ${card.team[0].name}.`);setMessage(r.injected?'Greeting sent.':r.reason??'')}
 return <section className={'terminal '+(open?'expanded ':'')+(big?'big':'')}><header className="dock"><button className="dock-toggle" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'▾':'▸'} TERMINAL</button><span className={'signal '+(status.piRunning?'live':'')}>{status.piRunning?'Pi running':status.attached?'Shell ready':'Not attached'}</span><div className="grow"/>{message&&<small>{message}</small>}<button onClick={()=>void launch()} disabled={status.piRunning}>Launch pi</button><button onClick={()=>void wake()}>Wake {card.team[0].name}</button></header>
 <div className="terminal-body" hidden={!open}><div className="tabbar">{tabs.map((id,i)=><button className={id===active?'selected':''} key={id} onClick={()=>setTabs({tabs,active:id})}>Shell {i+1}</button>)}<button aria-label="New shell tab" onClick={()=>{if(tabs.length>=12)return;const id=crypto.randomUUID();setTabs({tabs:[...tabs,id],active:id})}}>＋</button><div className="grow"/><small className="hint">Shift+PgUp/PgDn · scroll</small><button aria-pressed={big} title={big?'Smaller terminal':'Bigger terminal'} onClick={()=>setBig(!big)}>{big?'⤡':'⤢'}</button><button onClick={()=>{void window.api.terminal.clear(active);xterm.current?.clear()}}>Clear</button><button onClick={()=>{void window.api.terminal.kill(active).then(()=>{const next=tabs.filter(id=>id!==active);if(!next.length)next.push(crypto.randomUUID());setTabs({tabs:next,active:next[0]})})}}>Kill</button></div><div className="xterm-wrap" ref={node}/></div></section>
}
