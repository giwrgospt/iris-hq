import {spawn} from 'node:child_process'
import {chromium} from 'playwright'
import {join,resolve} from 'node:path'
import {mkdir} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {setTimeout as sleep} from 'node:timers/promises'
import {writeJson} from '../hooks/state-lib.mjs'
const root=resolve('..'),state=join(root,'.satoru',`proof-dev-${process.pid}`);await mkdir(state,{recursive:true});
const port=9400+process.pid%450, child=spawn(process.execPath,['node_modules/electron-vite/bin/electron-vite.js','dev','--remoteDebuggingPort',String(port)],{cwd:process.cwd(),env:{...process.env,IRIS_HQ_TEST_STATE:state},stdio:['ignore','pipe','pipe']});let log='';for(const s of [child.stdout,child.stderr])s.on('data',x=>log+=String(x));let browser,page;
try{
 for(let i=0;i<75;i++){try{if((await fetch(`http://127.0.0.1:${port}/json/version`)).ok){browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);break}}catch{}if(child.exitCode!==null)break;await sleep(300)}assert(browser,log);const context=browser.contexts()[0];page=context.pages()[0]??await context.waitForEvent('page',{timeout:10000});page.on('console',m=>{if(m.type()==='error')console.error(m.text())});await page.getByRole('heading',{name:'Office',exact:true}).waitFor({timeout:12000});assert.deepEqual(await page.evaluate(()=>window.api.health()),{ok:true});await page.screenshot({path:join(root,'proof/part-02-dev.png')});await writeJson(join(root,'proof/part-02-dev.json'),{title:await page.title(),health:true});console.log('PASS electron-vite dev mode and health bridge');await page.getByRole('button',{name:'Close window'}).click();
}finally{if(browser)await browser.close().catch(()=>{});if(child.exitCode===null)child.kill();}
