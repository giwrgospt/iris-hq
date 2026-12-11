import {app,BrowserWindow,dialog,ipcMain,Menu,nativeImage,shell,Tray, type IpcMainInvokeEvent} from 'electron'
import {copyFile,mkdir,readFile,realpath,writeFile,unlink,stat} from 'node:fs/promises'
import {createReadStream,createWriteStream,existsSync,readdirSync,readFileSync,watch} from 'node:fs'
import {basename,dirname,join,resolve} from 'node:path'
import {homedir} from 'node:os'
import {createConnection} from 'node:net'
import {setTimeout as sleep} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import card from '../renderer/src/card.generated.json'
import {validateCoordinates} from '../renderer/src/office-model'
import {createState,isSlug,readJson} from './state'
import {createTerminals} from './terminal'
import {createActions,within,oneLine,speakable,voiceKey,modelCommand,thinkCommand,slashCommand} from './actions'
type FeedbackMod={readFeedback:(d:string)=>Promise<unknown[]>,decideFeedback:(d:string,x:any)=>Promise<unknown>,isFeedbackDecision:(x:unknown)=>boolean,addFeedback:(d:string,x:any)=>Promise<unknown>,isFeedbackPaste:(x:unknown)=>boolean}
const feedbackMod:Promise<FeedbackMod|null>=(()=>{const m=(import.meta as unknown as {glob:(p:string)=>Record<string,()=>Promise<FeedbackMod>>}).glob('./feedback.ts');const l=Object.values(m)[0];return l?l().catch(()=>null):Promise.resolve(null)})() // optional module: absent on public branch
const NO_FB={ok:false,error:'Feedback is not available'}
import {createVoiceManager,type VoiceManager} from './voice'
import {summarizeForSpeech} from './summary'
import {findUpdate, syncFromGitHub, compareVersions} from './update'
import {checkSetup,resolveVoiceDir} from './setup'
import {readPrefs,writePrefs} from './prefs'
import {t,type Key} from './i18n'
import {showToast} from './toast'
import {spawn} from 'node:child_process'
import {writeJson} from '../../../hooks/state-lib.mjs'
import {AGENTS,INSTALL_COMMANDS,cleanPrefsPatch,DEFAULT_TUNE,LANGS,type Decision,type Lang,type LogQuery,type Prefs,type VoiceEvent} from '../contracts'
import {listAgents,setAgent,loadModels} from './agent-models'
import * as crashlog from './crashlog'
import {createRemote} from './remote'
import {createMobile} from './mobile'
import {createSchedule,failuresFromEvents} from './schedule'
import {backupOnce,backupDir as getBackupDir} from './backup'

const here=dirname(fileURLToPath(import.meta.url)),repo=resolve(here,'../../..'),workRoot=dirname(repo)
const support=app.isPackaged?join(process.resourcesPath,'hq'):repo
const location=process.env.IRIS_HQ_WORKSPACE ? resolve(process.env.IRIS_HQ_WORKSPACE) : app.isPackaged?join(homedir(),'ai-workspace'):workRoot
// HQ repo root: the source checkout in dev; the workspace's iris-hq folder for the installed app.
const hqRoot=app.isPackaged?join(location,'iris-hq'):repo
const devState=join(repo,'.satoru');const requestedTestState=process.env.IRIS_HQ_TEST_STATE?resolve(process.env.IRIS_HQ_TEST_STATE):null
// The installed app shares the workspace state with "Start Iris HQ.cmd" (same projects, kept inside the
// workspace); Electron's per-user AppData folder is used only when that folder does not exist.
const portableData=process.env.IRIS_HQ_APP_DATA?resolve(process.env.IRIS_HQ_APP_DATA):join(location,'iris-hq','.satoru','desktop')
if(app.isPackaged&&portableData&&within(location,portableData)&&existsSync(portableData))app.setPath('userData',portableData)
const stateDir=app.isPackaged?join(app.getPath('userData'),'.satoru'):requestedTestState&&within(devState,requestedTestState)?requestedTestState:devState
if(!app.isPackaged)app.setPath('userData',join(stateDir,'chromium'))
const logs=new Map<number,BrowserWindow>();let main:BrowserWindow|null=null, picker:BrowserWindow|null=null, lastNotice='',shutting=false
app.setName(card.appName)
// Windows groups taskbar buttons by AppUserModelID. Without one the window joined electron.exe's group and
// showed the Electron icon; the packaged id matches the installer shortcut (appId in scripts/package.mjs).
if(process.platform==='win32')app.setAppUserModelId(app.isPackaged?'local.iris.hq':'local.iris.hq.dev')
// Discord-style: closing the window hides it; the app keeps running (tray icon) until "Έξοδος".
let quitting=false,tray:Tray|null=null,updateVersion:string|null=null,prefs:Prefs={lang:'el',agent:null,onboarded:false,tune:DEFAULT_TUNE}
const L=(k:Key,v?:Record<string,string|number>)=>t(prefs.lang,k,v)
app.on('before-quit',()=>{quitting=true})
function showMain(){if(!main)return;if(main.isMinimized())main.restore();main.show();main.focus()}
if(!app.requestSingleInstanceLock()||process.argv.includes('--quit')){app.quit()}else{
 app.on('second-instance',(_e,argv)=>{if(argv.includes('--quit')){quitting=true;app.quit();return}showMain()})
 void app.whenReady().then(start).catch(e=>{console.error(e);app.exit(1)})
}
function windowSend(channel:string,value:unknown){for(const w of logs.values())if(!w.isDestroyed())w.webContents.send(channel,value)}
// ---- Update splash (Discord-style): logo + status + progress, shown only while updating -------------
let splash:BrowserWindow|null=null,splashState:{text:string;percent:number|null}={text:'',percent:null}
function splashStatus(text:string,percent:number|null=null){splashState={text,percent};if(splash&&!splash.isDestroyed())splash.webContents.send('splash:status',splashState)}
function openSplash(text:string,percent:number|null=null){
 splashState={text,percent};if(splash&&!splash.isDestroyed()){splashStatus(text,percent);return}
 const icon=process.platform==='win32'&&!app.isPackaged?join(repo,'app','build','icon.ico'):''
 const s=new BrowserWindow({width:300,height:340,frame:false,resizable:false,maximizable:false,fullscreenable:false,show:false,center:true,backgroundColor:'#0d0d12',title:card.appName,icon:icon&&existsSync(icon)?icon:undefined,
  webPreferences:{preload:join(here,'../preload/index.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,devTools:false}})
 splash=s;s.webContents.on('did-finish-load',()=>{if(!s.isDestroyed())s.webContents.send('splash:status',splashState)});s.once('ready-to-show',()=>s.show());s.on('closed',()=>{if(splash===s)splash=null})
 s.webContents.on('will-navigate',e=>e.preventDefault());s.webContents.setWindowOpenHandler(()=>({action:'deny'}))
 const url=process.env.ELECTRON_RENDERER_URL;if(!app.isPackaged&&url)void s.loadURL(new URL('splash.html',url).href);else void s.loadFile(join(here,'../renderer','splash.html'))
}
function confirmUpdate(version:string):Promise<boolean>{
 let logo='<div class="logo">I</div>';try{logo=`<img class="logo" style="width:96px;height:96px;border-radius:14px;image-rendering:pixelated;background:none" src="data:image/png;base64,${readFileSync(join(here,'../renderer','logo.png')).toString('base64')}" alt="">`}catch{/* letter fallback */}
 return new Promise<boolean>(resolve=>{const esc=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  const html=`<!DOCTYPE html><html><head><meta charset="utf-8">` +
    `<style>*{margin:0;padding:0;box-sizing:border-box}` +
    `body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#0d0d12;color:rgb(230,222,237);display:flex;align-items:center;justify-content:center;height:100vh;padding:24px}` +
    `.box{text-align:center;max-width:320px}` +
    `.logo{width:48px;height:48px;margin:0 auto 20px;border-radius:12px;background:linear-gradient(135deg,#8b5cf6,#6366f1);display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:700;color:#fff}` +
    `h1{font-size:18px;font-weight:600;margin-bottom:12px}` +
    `p{font-size:14px;color:rgb(161,149,176);line-height:1.5;margin-bottom:28px}` +
    `.btns{display:flex;gap:12px;flex-direction:column}` +
    `button{font-family:inherit;font-size:14px;padding:10px 20px;border-radius:8px;border:1px solid;cursor:pointer;font-weight:500;transition:all .15s}` +
    `button:focus{outline:2px solid #8b5cf6;outline-offset:2px}` +
    `.primary{background:#8b5cf6;border-color:#8b5cf6;color:#fff}.primary:hover{background:#7c3aed}` +
    `.secondary{background:transparent;border-color:rgb(48,40,59);color:rgb(230,222,237)}.secondary:hover{background:rgba(139,92,246,.1)}` +
    `</style></head>` +
    `<body>` +
    `<div class="box">${logo}` +
    `<h1>${esc(L('updateTitle',{version}))}</h1>` +
    `<p>${esc(L('updateBody'))}</p>` +
    `<div class="btns"><button class="primary" onclick="document.title='iris:ok'">${esc(L('updateOk'))}</button>` +
    `<button class="secondary" onclick="document.title='iris:cancel'">${esc(L('updateCancel'))}</button>` +
    `</div></div>` +
    `<script>document.addEventListener('keydown',e=>{if(e.key==='Enter')document.title='iris:ok';else if(e.key==='Escape')document.title='iris:cancel'})</script></body></html>`
  const w=new BrowserWindow({width:360,height:450,frame:false,resizable:false,maximizable:false,fullscreenable:false,show:false,center:true,modal:!!main,parent:main??undefined,backgroundColor:'#0d0d12',title:card.appName,
   webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true,devTools:false}})
  let done=false;const finish=(ok:boolean)=>{if(done)return;done=true;if(!w.isDestroyed())w.close();resolve(ok)}
  w.webContents.on('page-title-updated',(e,title)=>{e.preventDefault();if(title==='iris:ok')finish(true);else if(title==='iris:cancel')finish(false)})
  w.on('closed',()=>finish(false));w.once('ready-to-show',()=>w.show());void w.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html))})
}
// ---- background mode: tray icon, taskbar jump list, one-time hint ---------------------------------
function backgroundHint(){const flag=join(stateDir,'background-hint');if(existsSync(flag))return
 void writeFile(flag,'shown').catch(()=>{});showToast({title:card.appName,line:L('bgHint'),onClick:showMain})}
let voiceToggle:{get:()=>boolean;set:(on:boolean)=>Promise<unknown>}|null=null
async function setPrefs(patch:unknown):Promise<Prefs>{prefs=await writePrefs(stateDir,cleanPrefsPatch(patch),app.getLocale());windowSend('prefs:changed',prefs);tray?.setContextMenu(trayMenu());if(process.platform==='win32'&&app.isPackaged)setQuitTask();return prefs}
function trayMenu(){return Menu.buildFromTemplate([{label:L('trayOpen'),click:showMain},
 ...(voiceToggle?[{label:L('trayVoice'),type:'checkbox' as const,checked:voiceToggle.get(),click:()=>void voiceToggle?.set(!voiceToggle.get())}]:[]),
 ...(updateVersion?[{label:L('trayUpdate',{version:updateVersion}),click:()=>{showMain();windowSend('update:request',{})}}]:[]),
 {label:L('trayLanguage'),submenu:LANGS.map(l=>({label:l==='el'?'Ελληνικά':'English',type:'radio' as const,checked:prefs.lang===l,click:()=>void setPrefs({lang:l as Lang}).catch(()=>{})}))},
 {type:'separator'},{label:L('trayQuit'),click:()=>{quitting=true;app.quit()}}])}
function setQuitTask(){app.setUserTasks([{program:process.execPath,arguments:'--quit',iconPath:process.execPath,iconIndex:0,title:L('taskQuitTitle'),description:L('taskQuitDesc')}])}
function setupBackground(){
 // Small-size logo (just the "Iris HQ" letters, readable at 16 px); tray@2x.png is picked on high-DPI screens.
 const png=app.isPackaged?join(support,'raw','tray.png'):join(repo,'app','build','tray.png')
 tray=new Tray(existsSync(png)?nativeImage.createFromPath(png):nativeImage.createEmpty())
 tray.setToolTip(card.appName);tray.setContextMenu(trayMenu());tray.on('click',showMain);tray.on('double-click',showMain)
 // right-click on the taskbar button -> "Έξοδος από το Iris HQ" (starts a second instance with --quit)
 if(process.platform==='win32'&&app.isPackaged)setQuitTask()
}
function closeSplash(){if(splash&&!splash.isDestroyed())splash.close();splash=null}
const updateDir=()=>{
 const wsPath=join(location,'iris-hq','.cache','update')
 if(existsSync(dirname(dirname(wsPath))))return wsPath
 return join(app.getPath('userData'),'update')
}
function makeWindow(isPicker=false){
 // Windows needs a multi-size .ico for crisp taskbar/title icons; the packaged exe already embeds it.
 const icon=process.platform==='win32'?(app.isPackaged?'':join(repo,'app','build','icon.ico')):app.isPackaged?join(support,'raw/icon.png'):join(repo,'raw/icon.png')
 const win=new BrowserWindow({width:isPicker?1180:1450,height:920,minWidth:850,minHeight:620,title:card.appName,frame:isPicker,backgroundColor:'#0d0d12',show:false,icon:existsSync(icon)?icon:undefined,
  webPreferences:{preload:join(here,'../preload/index.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,devTools:!app.isPackaged}})
 const id=win.webContents.id;logs.set(id,win);win.on('closed',()=>{logs.delete(id);if(isPicker)picker=null;else main=null})
 win.on('ready-to-show',()=>{if(!isPicker&&splash){setTimeout(()=>{closeSplash();win.show()},900)}else win.show()})
 if(!isPicker)win.on('close',e=>{if(quitting)return;e.preventDefault();win.hide();backgroundHint()});win.webContents.on('will-navigate',e=>e.preventDefault());win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.session.setPermissionRequestHandler((_wc,_permission,cb)=>cb(false))
 if(!app.isPackaged)win.webContents.on('before-input-event',(event,input)=>{if(input.type==='keyDown'&&input.control&&input.shift&&input.key.toLowerCase()==='p'){event.preventDefault();openPicker()}})
 const page=isPicker?'picker.html':'index.html';const url=process.env.ELECTRON_RENDERER_URL
 if(!app.isPackaged&&url)void win.loadURL(new URL(page,url).href);else void win.loadFile(join(here,'../renderer',page),{query:!app.isPackaged?{devtools:'1'}:undefined})
 return win
}
function openPicker(){if(app.isPackaged)return;if(picker){picker.focus();return}picker=makeWindow(true)}
const str=(x:unknown,n=200):string=>{if(typeof x!=='string'||x.length>n||x.includes('\0'))throw Error('Invalid text');return x}
const slug=(x:unknown)=>{if(!isSlug(x))throw Error('Invalid slug');return x}
const sid=(x:unknown)=>{const s=str(x,64);if(!/^[a-zA-Z0-9_-]+$/.test(s))throw Error('Invalid terminal tab');return s}
const int=(x:unknown,lo:number,hi:number):number=>{if(typeof x!=='number'||!Number.isInteger(x)||x<lo||x>hi)throw Error('Invalid number');return x}
const dec=(x:unknown):Decision=>{if(x!=='approve'&&x!=='changes'&&x!=='reject'&&x!=='discuss')throw Error('Invalid decision');return x}
function logQuery(x:unknown):LogQuery{if(!x||typeof x!=='object'||Array.isArray(x))throw Error('Invalid filter');const q=x as Record<string,unknown>,o:LogQuery={};if(q.limit!==undefined)o.limit=int(q.limit,1,200);for(const k of ['project','agent','type'] as const)if(q[k]!==undefined)o[k]=str(q[k],80);if(q.after!==undefined){const a=q.after as Record<string,unknown>;if(!a||typeof a!=='object')throw Error('Invalid cursor');const ts=str(a.ts,60),file=str(a.file,20);if(!Number.isFinite(Date.parse(ts))||!/^\d{4}-\d{2}-\d{2}\.ndjson$/.test(file))throw Error('Invalid cursor');o.after={ts,file,line:int(a.line,1,1_000_000)}}return o}
const handler=(name:string,fn:(e:IpcMainInvokeEvent,...args:unknown[])=>unknown)=>ipcMain.handle(name,async(e,...args)=>{const w=logs.get(e.sender.id);if(!w||e.senderFrame!==w.webContents.mainFrame)throw Error('Invalid sender');if(w===picker&&!name.startsWith('coordinates:')&&name!=='app:health')throw Error('Picker cannot invoke this action');return fn(e,...args)})

function setupErrorHandlers(){
 crashlog.init(app.getPath('userData'))
 let reloadCount=0,reloadWindow=0
 
 process.on('uncaughtException',(err)=>{
 const msg=`Uncaught exception: ${err.stack??err.message??String(err)}`
 console.error(msg)
 void crashlog.log(msg)
 })
 
 process.on('unhandledRejection',(reason)=>{
 const msg=`Unhandled rejection: ${reason instanceof Error?reason.stack??reason.message:String(reason)}`
 console.error(msg)
 void crashlog.log(msg)
 })
 
 if(main){
 main.webContents.on('render-process-gone',(_e,details)=>{
 const msg=`Render process gone: ${details.reason} (exit code ${details.exitCode})`
 console.error(msg)
 void crashlog.log(msg)
 
 const now=Date.now()
 if(now-reloadWindow>60000){reloadCount=0;reloadWindow=now}
 if(++reloadCount<=3&&!main!.isDestroyed())main!.reload()
 else if(!main!.isDestroyed())void dialog.showMessageBox(main!,{type:'error',title:card.appName,message:L('renderGone'),detail:L('renderGoneDetail')})
 })
 
 // Log only: a temporary freeze under load must not wipe the UI state with a reload.
 main.webContents.on('unresponsive',()=>{console.error('Renderer unresponsive');void crashlog.log('Renderer unresponsive')})
 main.webContents.on('responsive',()=>void crashlog.log('Renderer responsive again'))
 }
}

async function start(){
 prefs=readPrefs(stateDir,app.getLocale());if(!existsSync(join(stateDir,'prefs.json')))await writePrefs(stateDir,prefs,app.getLocale()).catch(()=>{})
 await Promise.all(['events','projects'].map(d=>mkdir(join(stateDir,d),{recursive:true})));for(const [f,v] of Object.entries({'config.json':{activeProject:null},'registry.json':{projects:[]}}))if(!existsSync(join(stateDir,f)))await writeJson(join(stateDir,f),v)
 void backupOnce(stateDir)
 const counts=new Map<string,number>();let voice:VoiceManager|null=null,announceOn=true,chatOn=true,voiceAsked=0,ringing=false,summaryOn=process.env.IRIS_VOICE_SUMMARY!=='0'
 const announce=(text:string)=>{if(announceOn&&voice?.isReady())void voice.speak(text).catch(()=>{})}
 const state=createState(stateDir,change=>{windowSend('state:changed',change);if(change.kind==='events')void noteIdle().catch(()=>{});else if(['config','tasks','plan','approvals'].includes(change.kind))void notifyNeeds().catch(()=>{})})
 const terminalRoot=app.isPackaged?support:repo;const piTemp=join(location,'.cache','pi-runtime');await mkdir(piTemp,{recursive:true}).catch(()=>{})
 // Same temp location as start-pi-workspace.cmd so Pi spill files stay inside the workspace.
 const adapter=join(terminalRoot,'.pi','extensions','iris-hq.ts')
 // With no active project the terminal opens in the workspace HQ folder (not the install folder), so Pi loads the HQ and workspace rules.
 const homeCwd=app.isPackaged&&existsSync(join(location,'iris-hq','AGENTS.md'))?join(location,'iris-hq'):terminalRoot
 // FreeLLMAPI is the default provider but starts OFF; a voice-started Pi needs it to answer.
 const portOpen=(port:number)=>new Promise<boolean>(resolve=>{const s=createConnection({host:'127.0.0.1',port});s.once('connect',()=>{s.destroy();resolve(true)});s.once('error',()=>resolve(false));s.setTimeout(800,()=>{s.destroy();resolve(false)})})
 async function ensureGateway(){try{const dir=process.env.PI_CODING_AGENT_DIR??join(homedir(),'.pi','agent');const cfg=JSON.parse(await readFile(join(dir,'settings.json'),'utf8'));if(cfg.defaultProvider!=='freellmapi'||await portOpen(3091))return;await tty.inject('/freellmapi on');for(let i=0;i<40&&!await portOpen(3091);i++)await sleep(500)}catch{/* optional */}}
 // Pi is busy between its 'prompt' and 'idle' telemetry events. Slash, /model and /think commands are sent only when Pi
 // has finished (dictation is not gated: Pi queues it as steering); a stale 'prompt' (Pi closed or stuck for 30 min) does not block forever.
 async function piBusy(){const last=(await state.getRecentEvents(60)).find(e=>['prompt','idle','session_start','session_end'].includes(e.type))
  return last?.type==='prompt'&&Date.now()-Date.parse(last.ts)<1800000&&(await tty.status()).piRunning}
 let piStarting:Promise<boolean>|null=null
 async function ensurePi():Promise<boolean>{
  if((await tty.status()).piRunning)return true
  piStarting??=(async()=>{const since=Date.now();if(!tty.launchRecent(adapter).ok)return false
   if(voice?.isReady())void voice.speak('Ανοίγω το Pi.').catch(()=>{})
   for(let i=0;i<60&&!(await tty.status()).piRunning;i++)await sleep(500)
   // The adapter's session_start means the Pi editor is ready to accept typed text.
   for(let i=0;i<40;i++){if((await state.getRecentEvents(20)).some(e=>e.type==='session_start'&&Date.parse(e.ts)>=since-1000))break;await sleep(500)}
   // Anything that leaked into a fresh Pi input box must not be sent with the first command.
   await sleep(1200);tty.clearInput();await sleep(150);await ensureGateway();return (await tty.status()).piRunning})().finally(()=>{piStarting=null})
  return piStarting
 }
 const tty=createTerminals(terminalRoot,stateDir,data=>windowSend('terminal:output',data),()=>windowSend('state:changed',{kind:'events',project:null,file:'terminal-process'}),{TEMP:piTemp,TMP:piTemp,TMPDIR:piTemp});const actions=createActions(state,tty,location)
 let mobile:ReturnType<typeof createMobile>|null=null
 // Voice on/off (saves RAM), persisted in voice.json; default on. Reads `voice` lazily: the manager is created further down.
 const voiceFile=join(stateDir,'voice.json');let voiceEnabled=true
 try{const j=JSON.parse(readFileSync(voiceFile,'utf8'));if(typeof j?.enabled==='boolean')voiceEnabled=j.enabled}catch{/* missing/invalid -> on */}
 async function setVoiceEnabled(on:boolean){voiceEnabled=on;await writeJson(voiceFile,{enabled:on}).catch(()=>{});if(on)voice?.start();else voice?.stop();tray?.setContextMenu(trayMenu());const st={enabled:voiceEnabled,running:!!voice?.isRunning()};windowSend('voice:enabled',st);return st}
 voiceToggle={get:()=>voiceEnabled,set:setVoiceEnabled}
 const remote=createRemote({getLang:()=>prefs.lang,stateDir,openUrl:async()=>{const u=(await mobile?.status())?.pairUrl;return u?u.split('#')[0]:null}});void remote.init().catch(()=>{});
 const mobileInst=mobile=createMobile({getLang:()=>prefs.lang,update:{check:async()=>{const r=await checkUpdate();return{current:r.current,available:r.available}},install:()=>installUpdate({skipConfirm:true}),piBusy:()=>piBusy()},stateDir,staticDir:join(here,'../renderer'),state,actions:actions as never,inject:t=>tty.inject(t),
  startPi:async()=>{const ok=await ensurePi();return ok?{ok:true}:{ok:false,error:(await tty.status()).attached?L('piNotStarted'):L('noTerminal')}},
  piStatus:async()=>{const s=await tty.status();return{attached:s.attached,running:s.piRunning}},
  voice:{get:()=>({enabled:voiceEnabled,running:!!voice?.isRunning()}),set:on=>setVoiceEnabled(on)}});app.on('before-quit',()=>void mobileInst.stop());void mobileInst.init().catch(()=>{});handler('mobile:get',()=>mobileInst.status());handler('mobile:set',(_e,v)=>{if(typeof v!=='boolean')throw Error('Invalid mobile setting');return mobileInst.set(v)});handler('mobile:rotateKey',()=>mobileInst.rotateKey());
 const schedule=createSchedule({stateDir,getPrefs:()=>prefs,piBusy,piRunning:async()=>(await tty.status()).piRunning,inject:t=>tty.inject(t),recentFailures:async()=>failuresFromEvents(await state.getRecentEvents(500),card.team.filter(m=>m.role!=='lead').map(m=>m.name))});schedule.start();app.on('before-quit',()=>schedule.stop())
 const notified=new Set<string>()
 async function notifyNeeds(){
  const {activeProject}=await state.get();
  if(!activeProject)return;
  const board=await state.getProject(activeProject);
  if(!board)return;
  const total=Number(board.plan?.status==='awaiting-approval')+board.approvals.filter(a=>a.status==='pending').length+board.tasks.filter(t=>t.status==='blocked'||(t.status==='in-progress'&&Date.now()-Date.parse(t.since??'')>1200000)).length;
  const old=counts.get(activeProject)??0;
  counts.set(activeProject,total);
  if(total>old){{const items:{kind:'plan'|'approval';
  id:string;
  title:string}[]=[];
  if(board.plan?.status==='awaiting-approval')items.push({kind:'plan',id:'plan',title:board.plan.title});
  for(const a of board.approvals)if(a.status==='pending')items.push({kind:'approval',id:a.id,title:a.title});
  for(const it of items){const key=`${activeProject}:${it.kind}:${it.id}:${it.title}`;
  if(notified.has(key))continue;
  notified.add(key);
  void remote.notify({...it,project:activeProject}).catch(()=>{});
  }}announce(total===1?'Ένα θέμα χρειάζεται την έγκρισή σου.':`${total} θέματα χρειάζονται την έγκρισή σου.`);
  if(main&&(!main.isFocused()||main.isMinimized())){const projects=(await state.get()).projects,projectName=projects.find(p=>p.slug===activeProject)?.name??card.appName;
  const bodyText=total===1?L('needsOne'):L('needsMany',{n:total});
  showToast({title:L('needsTitle'),project:projectName,line:bodyText,onClick:()=>{if(main?.isMinimized())main.restore();
  main?.show();
  main?.focus()}})}}}
 async function noteIdle(){const latest=(await state.getRecentEvents(1))[0];if(!latest||latest.type!=='idle'||latest.ts===lastNotice)return;lastNotice=latest.ts
  // Voice conversation: Iris speaks a short AI summary of Pi's answer (IRIS_VOICE_SUMMARY=0 -> first sentences); a newer spoken question drops a stale summary.
  const raw=typeof latest.payload?.reply==='string'?latest.payload.reply:'',reply=raw&&speakable(raw,220);
  if(voiceAsked&&Date.parse(latest.ts)>=voiceAsked-1000&&reply&&voice?.isReady()){voiceAsked=0;void(summaryOn?summarizeForSpeech(raw):Promise.resolve(reply)).then(s=>{if(!voiceAsked&&voice?.isReady())return voice.speak(s)}).catch(()=>{})}
  if(main&&(!main.isFocused()||main.isMinimized())){const projects=(await state.get()).projects,activeSlug=(await state.get()).activeProject,projectName=activeSlug?projects.find(p=>p.slug===activeSlug)?.name??card.appName:card.appName;const firstLine=raw.split(/\r?\n/).find(l=>l.trim())?raw.split(/\r?\n/).find(l=>l.trim())!.replace(/[*_`~#>\[\]]/g,'').trim():'';showToast({title:L('piDone'),project:projectName,line:firstLine.length>120?firstLine.slice(0,117)+'…':firstLine,onClick:()=>{if(main?.isMinimized())main.restore();main?.show();main?.focus()}})}}
 handler('remote:get',()=>remote.status());handler('remote:set',(_e,v)=>{if(typeof v!=='boolean')throw Error('Invalid remote setting');return remote.set(v)});handler('remote:test',()=>remote.test())
 handler('app:health',()=>({ok:true}));handler('app:checkSetup',()=>checkSetup(location,hqRoot,prefs.lang));handler('prefs:get',()=>prefs);handler('prefs:set',(_e,v)=>setPrefs(v));
 handler('about:info',()=>({version:app.getVersion(),license:'MIT',logDir:crashlog.logDir()??'',backupDir:getBackupDir(stateDir)}));
 handler('about:openLogs',async()=>{const dir=crashlog.logDir();if(dir)await shell.openPath(dir)});
 // Update: check both local releaseDir and GitHub cacheDir
 const releaseDir=join(location,'iris-hq','release'),cacheDir=join(app.getPath('userData'),'update-cache')
 const pickBoth=async()=>{const[localU,cacheU]=await Promise.all([findUpdate(releaseDir,app.getVersion(),process.resourcesPath,process.versions.electron).catch(()=>null),findUpdate(cacheDir,app.getVersion(),process.resourcesPath,process.versions.electron).catch(()=>null)]);const u=!localU?cacheU:!cacheU?localU:compareVersions(localU.version,cacheU.version)>0?localU:cacheU;return{u,cacheU}}
 const announceUpdate=async()=>{if(!app.isPackaged||process.platform!=='win32')return;const{u,cacheU}=await pickBoth();const v=u?.version??null;const ready=u===cacheU&&!!cacheU
  if(v!==updateVersion){updateVersion=v;tray?.setContextMenu(trayMenu());if(v){windowSend('update:available',{version:v});if(ready)windowSend('update:ready',{version:v})}}}
 let updateTimer:ReturnType<typeof setTimeout>|null=null,syncRunning=false,updateUrl:string|null=null
 const runGitHubSync=async()=>{if(syncRunning||!app.isPackaged||!__UPDATE_REPO__)return;syncRunning=true;try{const r=await syncFromGitHub(__UPDATE_REPO__,cacheDir,app.getVersion(),process.resourcesPath,process.versions.electron);if(r){updateVersion=r.version;updateUrl=r.url??null;tray?.setContextMenu(trayMenu());windowSend('update:available',{version:r.version});windowSend('update:ready',{version:r.version})}}catch{}finally{syncRunning=false}}
 try{watch(releaseDir,()=>{if(updateTimer)clearTimeout(updateTimer);updateTimer=setTimeout(()=>void announceUpdate(),2500)})}catch{/* no build folder */}
 // Delete old token file on startup (packaged only)
 if(app.isPackaged)void unlink(join(app.getPath('userData'),'update-token.bin')).catch(()=>{})
 void announceUpdate();if(app.isPackaged)setTimeout(()=>void runGitHubSync(),20000);if(app.isPackaged)setInterval(()=>void runGitHubSync(),14400000)
 async function checkUpdate(){if(!app.isPackaged)return{current:app.getVersion(),available:null,ready:false};if(process.platform!=='win32')return{current:app.getVersion(),available:updateVersion,ready:false};const{u,cacheU}=await pickBoth();return{current:app.getVersion(),available:u?.version??null,ready:u===cacheU&&!!cacheU}}
 handler('app:checkUpdate',()=>checkUpdate())
 async function installUpdate(opts?:{skipConfirm?:boolean}):Promise<{ok:boolean;error?:string}>{if(!app.isPackaged)return {ok:false,error:'not_installed'}
  // macOS/Linux: no patches or .exe installers; open the GitHub release page instead.
  if(process.platform!=='win32'){const url=updateUrl;if(!url||!__UPDATE_REPO__||!url.startsWith(`https://github.com/${__UPDATE_REPO__.trim()}/releases/`))return {ok:false,error:'no_update'};await shell.openExternal(url);return {ok:true}}
  const{u}=await pickBoth();if(!u)return {ok:false,error:'no_update'}
  if(!opts?.skipConfirm&&!await confirmUpdate(u.version))return {ok:false,error:'cancelled'}
  // 1) "Κατεβάζω την ενημέρωση" with real progress: copy the update artifact (patch or installer) into the workspace update folder.
  const dir=updateDir();await mkdir(dir,{recursive:true})
  const srcPath=u.patchPath??u.installerPath;if(!srcPath)return {ok:false,error:'no_artifact'}
  const dest=join(dir,basename(srcPath)),isPatch=!!u.patchPath
  main?.hide();openSplash(L('downloading',{version:u.version}),0)
  try{const total=(await stat(srcPath)).size,t0=Date.now();let done=0
   await new Promise<void>((ok,fail)=>{const rs=createReadStream(srcPath),ws=createWriteStream(dest);rs.on('data',c=>{done+=c.length;splashStatus(L('downloading',{version:u.version}),Math.round(done/total*100))});rs.on('error',fail);ws.on('error',fail);ws.on('finish',()=>ok());rs.pipe(ws)})
   if((await stat(dest)).size!==total)throw Error('incomplete copy')
   // Verify sha256 for patch
   if(isPatch){const {createHash}=await import('node:crypto');const hash=createHash('sha256');const manifestPath=srcPath.replace('.zip','.json');const manifest=JSON.parse(await readFile(manifestPath,'utf8'));await new Promise<void>((ok,fail)=>{const rs=createReadStream(dest);rs.on('data',c=>hash.update(c));rs.on('error',fail);rs.on('end',()=>ok());});if(hash.digest('hex')!==manifest.sha256)throw Error('patch hash mismatch')}
   const shown=Date.now()-t0;if(shown<1400)await sleep(1400-shown)  // long enough to be seen
  }catch(e){closeSplash();main?.show();await dialog.showMessageBox(main!,{type:'error',title:card.appName,message:L('updateFailed'),detail:String((e as Error).message??e)});return {ok:false,error:'copy_failed'}}
  // 2) "Εγκατάσταση…": the helper keeps the same splash while this app is closed and applies the update;
  // installer mode runs the full installer; patch mode extracts only app.asar+hq with rollback.
  splashStatus(L('installing'),null)
  await writeFile(join(dir,'pending.json'),JSON.stringify({version:u.version,at:Date.now()}))
  // Run the helper from copies in the update folder (also its cwd): nothing inside the install folder may stay
  // open, or patch mode cannot replace app.asar.
  const helper=join(dir,'update-splash.ps1'),logo=join(dir,'icon.png')
  await copyFile(join(support,'scripts','update-splash.ps1'),helper).catch(()=>{});await copyFile(join(support,'raw','icon.png'),logo).catch(()=>{})
  // Through "cmd /c start": the new process gets its own hidden console and lives outside this app's
  // process job. (detached PowerShell never ran its script; a non-detached child is killed when the app quits.)
  const outside=(cmd:string[])=>spawn('cmd.exe',['/d','/s','/c','start','"IrisHQUpdate"','/min',...cmd],{cwd:dir,detached:true,windowsHide:true,stdio:'ignore'}).unref()
  if(existsSync(helper)){
   if(isPatch)outside(['powershell.exe','-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',helper,'-Patch',dest,'-Resources',process.resourcesPath,'-Logo',logo,'-Version',u.version,'-WaitPid',String(process.pid),'-AppExe',process.execPath])
   else outside(['powershell.exe','-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',helper,'-Installer',dest,'-Logo',logo,'-Version',u.version,'-WaitPid',String(process.pid),'-AppExe',process.execPath])
  }else outside([dest,'/S','--force-run'])
  setTimeout(()=>app.quit(),1500);return {ok:true}}
 handler('app:installUpdate',()=>installUpdate());handler('app:window',(e,action)=>{const w=logs.get(e.sender.id)!;if(action==='minimize')w.minimize();else if(action==='maximize')w.isMaximized()?w.unmaximize():w.maximize();else if(action==='close')w.close();else throw Error('Invalid window action')})
 handler('terminal:attach',async(_e,id)=>{const s=sid(id);const p=await state.get();const candidate=p.projects.find(x=>x.slug===p.activeProject)?.path;let cwd=homeCwd;if(candidate){const real=await realpath(candidate).catch(()=>null);if(real&&within(location,real))cwd=real}return tty.attach(s,cwd)})
 handler('terminal:data',(_e,id,value)=>tty.data(sid(id),str(value,65536)));handler('terminal:resize',(_e,id,c,r)=>tty.resize(sid(id),int(c,2,400),int(r,2,200)))
 handler('terminal:kill',(_e,id)=>tty.kill(sid(id)));handler('terminal:clear',(_e,id)=>tty.clear(sid(id)));handler('terminal:status',(_e,id)=>tty.status(id===undefined?undefined:sid(id)))
 handler('terminal:inject',(_e,text)=>{const v=str(text,1600);if(v!==oneLine(v)||!v)throw Error('Expected one safe, nonempty line');return tty.inject(v)})
  handler('agent:install',async(_e,choice)=>{const c=(AGENTS as readonly string[]).includes(choice as string)?choice as keyof typeof INSTALL_COMMANDS:null;const cmd=c&&INSTALL_COMMANDS[c];if(!cmd)return{ok:false,error:L('agentNoInstall')};const st=await tty.status();if(!st.attached)return{ok:false,error:L('noTerminal')};if(st.piRunning)return{ok:false,error:L('agentInstallPiRunning')};return tty.run(cmd)})
 handler('terminal:launchPi',(_e,id)=>tty.launchPi(sid(id),join(terminalRoot,'.pi','extensions','iris-hq.ts')));handler('terminal:openLink',async(_e,value)=>{const href=str(value,4000);if(/^https?:\/\//i.test(href)){const u=new URL(href);if(!['https:','http:'].includes(u.protocol)||u.username||u.password)throw Error('Invalid URL');await shell.openExternal(u.href);return}
   const file=href.startsWith('file:')?fileURLToPath(href):href;const actual=await realpath(file);if(!within(location,actual)||/\.(exe|cmd|bat|ps1|vbs|msi|lnk|url|js|hta|scr)$/i.test(actual))throw Error('Cannot open this path');await shell.openPath(actual)})
 handler('state:get',()=>state.get());handler('state:getProject',(_e,s)=>state.getProject(slug(s)));handler('state:getRecentEvents',(_e,l)=>state.getRecentEvents(l===undefined?200:int(l,1,500)));handler('state:getTelemetryStatus',()=>state.getTelemetryStatus());handler('state:setActiveProject',(_e,s)=>state.setActiveProject(slug(s)))
 handler('timeline:query',(_e,q)=>state.query(logQuery(q)))
 handler('decisions:decidePlan',(_e,s,d,n)=>actions.decidePlan(slug(s),dec(d),str(n,800)));handler('decisions:decideApproval',(_e,s,id,d,n)=>actions.decideApproval(slug(s),str(id,100),dec(d),str(n,800)));handler('decisions:approveAll',(_e,s,n)=>actions.approveAllApprovals(slug(s),str(n,800)))
 const feedbackDir=async()=>{const {activeProject}=await state.get();return activeProject&&isSlug(activeProject)?join(stateDir,'projects',activeProject):null} // HQ data dir (same place as plan.json and scripts/feedback.mjs), not the project's code folder
 handler('feedback:list',async()=>{const f=await feedbackMod;if(!f)return [];const d=await feedbackDir();return d?f.readFeedback(d):[]})
 handler('feedback:add',async(_e,p)=>{const f=await feedbackMod;if(!f)return NO_FB;if(!f.isFeedbackPaste(p))return {ok:false,error:'Invalid input'};const dir=await feedbackDir();return dir?f.addFeedback(dir,p):{ok:false,error:'No active project'}})
 handler('feedback:decide',async(_e,d)=>{const f=await feedbackMod;if(!f)return NO_FB;if(!f.isFeedbackDecision(d))return {ok:false,error:'Invalid decision'};const dir=await feedbackDir();return dir?f.decideFeedback(dir,d):{ok:false,error:'No active project'}})
 handler('projects:list',()=>actions.list());handler('projects:load',(_e,s)=>actions.load(slug(s)));handler('projects:add',async(e,value)=>{try{const p=value===undefined?(await dialog.showOpenDialog(logs.get(e.sender.id)!,{defaultPath:location,properties:['openDirectory']})).filePaths[0]:str(value,1000);return p?await actions.add(p):{ok:false,error:'cancelled'}}catch{return {ok:false,error:'outside_workspace_or_missing'}}});handler('projects:new',async(_e,n,b)=>{try{return await actions.newProject(str(n,100),b===undefined?undefined:str(b,1000))}catch{return {ok:false,error:'cannot_create_project'}}})
 const pickerPath=join(repo,'app/src/renderer/src/office-coordinates.json');handler('coordinates:open',async(e)=>{if(app.isPackaged)throw Error('Dev only');const p=(await dialog.showOpenDialog(logs.get(e.sender.id)!,{defaultPath:pickerPath,filters:[{name:'Coordinates',extensions:['json']}],properties:['openFile']})).filePaths[0];if(!p)return null;const real=await realpath(p);if(!within(location,real)||(await stat(real)).size>120000)throw Error('Invalid coordinate file');const d=await readJson<unknown>(real,null);if(!validateCoordinates(d))throw Error('Invalid coordinates');return d})
 handler('coordinates:save',async(e,d)=>{if(app.isPackaged||!validateCoordinates(d))throw Error('Invalid coordinates');const p=(await dialog.showSaveDialog(logs.get(e.sender.id)!,{defaultPath:pickerPath,filters:[{name:'Coordinates',extensions:['json']}]})).filePath;if(!p)return null;const parent=await realpath(dirname(p));if(!within(location,parent)||!p.endsWith('.json'))throw Error('Save inside the workspace');await writeJson(p,d);return p})
 const extensionPath=join(process.env.PI_CODING_AGENT_DIR||join(homedir(),'.pi','agent'),'extensions','iris-hq.ts'), tag='// Managed by Iris HQ desktop: do not edit\n'
 const extensionSource=async()=>tag+(await readFile(join(support,'.pi/extensions/iris-hq.ts'),'utf8')).replace('const HOOK_OVERRIDE: string | undefined = undefined',`const HOOK_OVERRIDE: string | undefined = ${JSON.stringify(join(support,'hooks/telemetry.mjs'))}`)
 const agentRoot=async()=>{const p=await state.get();const c=p.projects.find(x=>x.slug===p.activeProject)?.path;if(!c)return null;const real=await realpath(c).catch(()=>null);return real&&within(location,real)?real:null}
 handler('agentModels:list',async()=>{const r=await agentRoot();return r?{ok:true,agents:await listAgents(r)}:{ok:false,agents:[],error:'No active project'}})
 handler('agentModels:models',()=>loadModels())
 handler('agentModels:set',async(_e,n,m,th)=>{const r=await agentRoot();if(!r)return{ok:false,error:'No active project'};if(typeof n!=='string'||n.length>41||(m!==null&&(typeof m!=='string'||m.length>200))||(th!==null&&typeof th!=='string'))return{ok:false,error:'Invalid input'};const k=await loadModels();return setAgent(r,n,m,th,k.models)})
 handler('extension:status',async()=>{const prev=await readFile(extensionPath,'utf8').catch(()=>null);return {path:extensionPath,installed:!!prev?.startsWith(tag),source:await extensionSource()}})
 handler('extension:set',async(e,enabled)=>{if(typeof enabled!=='boolean')throw Error('Invalid extension action');const old=await readFile(extensionPath,'utf8').catch(()=>null);if(old&&!old.startsWith(tag))return {ok:false,error:'Existing unmanaged extension preserved'};if(!!old===enabled)return {ok:true};const target=await realpath(dirname(extensionPath)).catch(()=>null);if(!target||!within(location,target))return {ok:false,error:'Global extension location is outside the allowed workspace'};
  const confirm=await dialog.showMessageBox(logs.get(e.sender.id)!,{type:'warning',buttons:[L('extCancel'),enabled?L('extInstall'):L('extRemove')],defaultId:0,cancelId:0,message:enabled?L('extInstallQ'):L('extRemoveQ'),detail:extensionPath});if(confirm.response!==1)return {ok:false,error:'cancelled'};if(enabled)await writeFile(extensionPath,await extensionSource(),{flag:'wx'});else await unlink(extensionPath);return {ok:true}})
 handler('globalExtension:status',async()=>{const prev=await readFile(extensionPath,'utf8').catch(()=>null);return {path:extensionPath,installed:!!prev?.startsWith(tag),source:await extensionSource()}})
 handler('globalExtension:set',async(e,enabled)=>{if(typeof enabled!=='boolean')throw Error('Invalid extension action');const old=await readFile(extensionPath,'utf8').catch(()=>null);if(old&&!old.startsWith(tag))return {ok:false,error:'Existing unmanaged extension preserved'};if(!!old===enabled)return {ok:true};const target=await realpath(dirname(extensionPath)).catch(()=>null);if(!target||!within(location,target))return {ok:false,error:'Global extension location is outside the allowed workspace'};
  const confirm=await dialog.showMessageBox(logs.get(e.sender.id)!,{type:'warning',buttons:[L('extCancel'),enabled?L('extInstall'):L('extRemove')],defaultId:0,cancelId:0,message:enabled?L('extInstallQ'):L('extRemoveQ'),detail:extensionPath});if(confirm.response!==1)return {ok:false,error:'cancelled'};if(enabled)await writeFile(extensionPath,await extensionSource(),{flag:'wx'});else await unlink(extensionPath);return {ok:true}})

 // Iris Voice: Python subprocess; main routes its intents so they work whatever tab is open.
 async function voiceDecision(decision:'approve'|'reject'|'changes'){
  const label={approve:'εγκρίθηκε',reject:'απορρίφθηκε',changes:'στάλθηκε για αλλαγές'}[decision]
  const {activeProject}=await state.get();if(!activeProject)return {ok:false,text:'Δεν υπάρχει ενεργό project.'}
  const board=await state.getProject(activeProject);const note='Φωνητική απόφαση μέσω Iris'
  if(board?.plan?.status==='awaiting-approval'){const r=await actions.decidePlan(activeProject,decision,note);return {ok:r.ok,text:r.ok?`Το πλάνο ${label}.`:'Δεν μπόρεσα να καταγράψω την απόφαση.'}}
  const pending=board?.approvals.find(x=>x.status==='pending');if(!pending)return {ok:false,text:'Δεν υπάρχει κάτι που περιμένει έγκριση.'}
  const r=await actions.decideApproval(activeProject,pending.id,decision==='changes'?'discuss':decision,note)
  return {ok:r.ok,text:r.ok?`Το αίτημα «${pending.title}» ${decision==='changes'?'σημειώθηκε για συζήτηση':label}.`:'Δεν μπόρεσα να καταγράψω την απόφαση.'}
 }
 function onVoiceEvent(event:VoiceEvent){
  if(event.type==='ready')windowSend('voice:enabled',{enabled:voiceEnabled,running:!!voice?.isRunning()})
  windowSend('voice:event',event)
  if(event.type!=='intent')return
  const intent=event.payload
  // Conversation on: send the phrase to Pi (Enter) and read the reply aloud; while Pi works, Pi queues it as steering. Off: type only, the user reviews.
  // If Pi is not running it is started first (no error message); a running Pi is left as it is.
  // While the alarm rings, speech never reaches Pi (the alarm sound itself must not become a command);
  // "σταμάτα" / "stop" / "εντάξει" stops the alarm.
  if(intent.action==='terminal'&&ringing){if(/^(?:\s*(?:ίρις|iris)[,\s]*)?(?:σταμάτα|σταματα|stop|σκασμός|αρκετά|εντάξει|οκ|ok|ξύπνησα)/iu.test(String(intent.text??'')))windowSend('alarm:stop',{});return}
  if(intent.action==='terminal'){const key=voiceKey(String(intent.text??''));if(key){tty.sendKeys(key);return}
   // "Σλας μόντελ" -> Pi's "/model" (picker), "σλας μόντελ σόνετ" -> "/model sonnet"; any spoken slash command is sent as a command, not as chat.
   const slash=slashCommand(String(intent.text??''))
   if(slash){void piBusy().then(busy=>{if(busy){windowSend('voice:event',{type:'status',payload:{message:L('piBusyCmd',{cmd:slash})}});throw 'busy'}}).then(()=>ensurePi()).then(()=>tty.inject(slash)).catch(()=>{});return}
   // "Άλλαξε το μοντέλο σε …" -> Pi's /model command (started if needed, not while Pi is working).
   const model=modelCommand(String(intent.text??''))
   if(model){void piBusy().then(busy=>{if(busy){windowSend('voice:event',{type:'status',payload:{message:L('piBusyModel')}});throw 'busy'}}).then(()=>ensurePi()).then(()=>tty.inject(`/model ${model}`)).then(r=>{if(r.injected&&voice?.isReady())void voice.speak(`Αλλάζω το μοντέλο σε ${model.replace(/[-/]/g,' ')}.`).catch(()=>{})}).catch(()=>{});return}
   // "Θίνκινγκ χάι" / "σκέψη μέτρια" / "χωρίς σκέψη" -> Pi's /think command (iris-hq extension), same path as /model.
   const level=thinkCommand(String(intent.text??''))
   if(level){void piBusy().then(busy=>{if(busy){windowSend('voice:event',{type:'status',payload:{message:L('piBusyThink')}});throw 'busy'}}).then(()=>ensurePi()).then(()=>tty.inject(`/think ${level}`)).then(r=>{if(r.injected&&voice?.isReady())void voice.speak(`Βάζω σκέψη ${level}.`).catch(()=>{})}).catch(()=>{});return}
   const text=oneLine(intent.text);if(text)void piBusy().then(async busy=>{await ensurePi();const r=await(chatOn?tty.inject(text):tty.type(text));if(r.injected&&chatOn){voiceAsked=Date.now();if(busy)windowSend('voice:event',{type:'status',payload:{message:L('piQueued')}})}if(!r.injected)console.warn('[voice] Pi did not accept the text:',r.reason)}).catch(()=>{})}
  else if(intent.action==='hq_decision')void voiceDecision(intent.decision).catch(()=>({ok:false,text:'Σφάλμα στην απόφαση.'})).then(r=>{windowSend('voice:event',{type:'intent',payload:{action:'hq_result',...r}});void voice?.speak(r.text).catch(()=>{})})
 }
 const irisVoicePath=resolveVoiceDir(location,hqRoot)
 voice=createVoiceManager(irisVoicePath,onVoiceEvent,()=>prefs.lang)
 if(voiceEnabled)voice.start()
 const vm=voice
 handler('voice:getEnabled',()=>({enabled:voiceEnabled,running:!!vm.isRunning()}))
 handler('voice:setEnabled',(_e,on)=>{if(typeof on!=='boolean')throw Error('Invalid voice setting');return setVoiceEnabled(on)})
 handler('voice:startListening',()=>vm.startListening())
 handler('voice:stopListening',()=>vm.stopListening())
 handler('voice:setMode',(_e,mode)=>{if(mode!=='accurate'&&mode!=='fast')throw Error('Invalid mode');return vm.setMode(mode)})
 handler('voice:setConfig',(_e,cfg)=>{if(!cfg||typeof cfg!=='object'||Array.isArray(cfg))throw Error('Invalid config');return vm.setConfig(cfg as never)})
 handler('voice:injectText',(_e,text)=>vm.injectText(str(text,4000)))
 handler('voice:speak',(_e,text)=>vm.speak(str(text,4000)))
 handler('voice:stopSpeaking',()=>vm.stopSpeaking())
 handler('voice:getStatus',()=>vm.getStatus())
 handler('voice:getState',()=>vm.getState())
 handler('voice:getAnnounce',()=>announceOn)
 handler('voice:setAnnounce',(_e,on)=>{if(typeof on!=='boolean')throw Error('Invalid value');announceOn=on;return announceOn})
 handler('voice:listTimers',()=>vm.listTimers());handler('voice:cancelTimer',(_e,id)=>vm.cancelTimer(int(id,1,1_000_000)));
 handler('voice:listDevices',()=>vm.listDevices())
 handler('alarm:setRinging',(_e,on)=>{if(typeof on!=='boolean')throw Error('Invalid value');ringing=on;if(on)showMain()});
 handler('voice:getChat',()=>chatOn);handler('voice:setChat',(_e,on)=>{if(typeof on!=='boolean')throw Error('Invalid value');chatOn=on;if(!on)voiceAsked=0;return chatOn})

 try{const pending=join(updateDir(),'pending.json'),p=JSON.parse(await readFile(pending,'utf8'));await unlink(pending)
  if(app.isPackaged&&p.version===app.getVersion()&&Date.now()-p.at<600000){openSplash(L('updateDone',{version:p.version}),100)
   // Health signal: once the main window is ready-to-show, write ok.json so the patch helper knows the app started successfully.
   const writeOk=()=>writeFile(join(updateDir(),'ok.json'),JSON.stringify({version:app.getVersion()})).catch(()=>{})
   if(main&&!main.isDestroyed())main.once('ready-to-show',writeOk);else if(!main)app.once('browser-window-created',(_,w)=>w.once('ready-to-show',writeOk))
   for(const f of readdirSync(updateDir()))if(/\.(exe|zip)$/i.test(f))void unlink(join(updateDir(),f)).catch(()=>{})}}catch{/* no pending update */}
 if(process.argv.includes('--picker')&&!app.isPackaged)openPicker();else{main=makeWindow();setupBackground();setupErrorHandlers()}
 app.on('activate',()=>{if(!main&&!picker)main=makeWindow()});app.on('window-all-closed',()=>app.quit());app.on('will-quit',event=>{if(shutting)return;event.preventDefault();shutting=true;vm.stop();void Promise.allSettled([state.close(),tty.close()]).then(()=>app.quit())})
}
