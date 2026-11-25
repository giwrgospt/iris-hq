import {_electron as electron} from 'playwright'
import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdir,stat} from 'node:fs/promises'
import {setTimeout as delay} from 'node:timers/promises'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {writeJson} from '../hooks/state-lib.mjs'
const root=resolve('..'),name='Iris HQ',proof=join(root,'proof'),exe=join(root,'release','win-unpacked',`${name}.exe`),state=join(root,'.satoru',`proof-package-${process.pid}`),exec=promisify(execFile)
await mkdir(state,{recursive:true});const env={...process.env,IRIS_HQ_WORKSPACE:resolve(root,'..'),IRIS_HQ_APP_DATA:state};
const app=await electron.launch({executablePath:exe,args:[],env,cwd:root,timeout:30000});let shell,appPid=app.process().pid;try{
 const p=await app.firstWindow({timeout:20000});await p.getByRole('heading',{name:'Office',exact:true}).waitFor({timeout:10000});assert.deepEqual(await p.evaluate(()=>window.api.health()),{ok:true});
 const st=await p.evaluate(()=>window.api.terminal.attach('main'));shell=st.pid;assert(shell>0);await p.evaluate(()=>window.api.terminal.data('main','Write-Output packaged-hq-check\r'));for(let i=0;i<30;i++){const r=await p.evaluate(()=>window.api.terminal.attach('main'));if(r.buffer.includes('packaged-hq-check'))break;if(i===29)throw Error('Packaged PTY output not observed');await delay(250)}
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].minimize());const second=spawn(exe,[],{cwd:root,env,windowsHide:false,stdio:'ignore'});const exit=await new Promise((ok,no)=>{second.once('error',no);second.once('exit',ok)});assert.equal(exit,0);for(let i=0;i<20;i++){const state=await app.evaluate(({BrowserWindow})=>({windows:BrowserWindow.getAllWindows().length,minimized:BrowserWindow.getAllWindows()[0].isMinimized()}));if(state.windows===1&&!state.minimized)break;if(i===19)throw Error('Second instance did not restore the first window');await delay(300)}
 await p.screenshot({path:join(proof,'part-16-standalone.png')});
}finally{await app.close()}
await delay(1100);
const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',`$hit = @(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -in @(${appPid},${shell??0}) -or $_.ParentProcessId -in @(${appPid},${shell??0}) }); $hit.Count`],{timeout:12000});assert.equal(Number(stdout.trim()),0);
const installer=join(root,'release','Iris HQ-0.1.0-x64.exe');assert((await stat(installer)).size>1000000);
const out={app:'PASS standalone executable, typed health and packaged node-pty',singleInstance:'PASS second launch restored original window; no duplicate',shutdown:'PASS no Electron or shell children after close',installer:{file:installer,bytes:(await stat(installer)).size}}
await writeJson(join(proof,'part-16-packaged-status.json'),out);console.log(out)
