import { contextBridge, ipcRenderer } from 'electron'
import type {API, AgentChoice, VoiceMode, VoiceConfig, FeedbackDecision, FeedbackPaste, ThinkingLevel} from '../contracts'
const call=(name:string)=>(...args:unknown[])=>ipcRenderer.invoke(name,...args)
const listen=<T>(name:string)=>(fn:(v:T)=>void)=>{const listener=(_event:unknown,value:T)=>fn(value);ipcRenderer.on(name,listener);return ()=>{ipcRenderer.removeListener(name,listener)}}
const api:API={
 health:call('app:health'),checkSetup:call('app:checkSetup'),splash:{onStatus:listen('splash:status')},update:{onAvailable:listen('update:available'),onRequest:listen('update:request'),onReady:listen('update:ready')},alarm:{setRinging:(on:boolean)=>call('alarm:setRinging')(on),onStop:listen('alarm:stop')},checkUpdate:call('app:checkUpdate'),installUpdate:call('app:installUpdate'),window:call('app:window'),onStateChanged:listen('state:changed'),
 terminal:{attach:call('terminal:attach'),data:call('terminal:data'),resize:call('terminal:resize'),kill:call('terminal:kill'),clear:call('terminal:clear'),status:call('terminal:status'),inject:call('terminal:inject'),launchPi:call('terminal:launchPi'),openLink:call('terminal:openLink'),onData:listen('terminal:output')},
 state:{get:call('state:get'),getProject:call('state:getProject'),getRecentEvents:call('state:getRecentEvents'),getTelemetryStatus:call('state:getTelemetryStatus'),setActiveProject:call('state:setActiveProject')},
 coordinates:{open:call('coordinates:open'),save:call('coordinates:save')},
 projects:{list:call('projects:list'),load:call('projects:load'),add:call('projects:add'),new:call('projects:new')},
 decisions:{decidePlan:call('decisions:decidePlan'),decideApproval:call('decisions:decideApproval'),approveAll:call('decisions:approveAll')},
 timeline:{query:call('timeline:query')},globalExtension:{status:call('extension:status'),set:call('extension:set')},
 agentModels:{list:call('agentModels:list'),models:call('agentModels:models'),set:(name:string,model:string|null,thinking:ThinkingLevel|null)=>call('agentModels:set')(name,model,thinking)},
 remote:{get:call('remote:get'),set:(enabled:boolean)=>call('remote:set')(enabled),test:call('remote:test')},
 mobile:{get:call('mobile:get'),set:(enabled:boolean)=>call('mobile:set')(enabled),rotateKey:call('mobile:rotateKey')},
 voice:{
  onEvent:listen('voice:event'),
  getEnabled:call('voice:getEnabled'),
  setEnabled:(on:boolean)=>call('voice:setEnabled')(on),
  onEnabled:listen('voice:enabled'),
  startListening:call('voice:startListening'),
  stopListening:call('voice:stopListening'),
  setMode:(mode:VoiceMode)=>call('voice:setMode')(mode),
  setConfig:(config:Partial<VoiceConfig>)=>call('voice:setConfig')(config),
  injectText:(text:string)=>call('voice:injectText')(text),
  speak:(text:string)=>call('voice:speak')(text),
  stopSpeaking:()=>call('voice:stopSpeaking')(),
  getStatus:call('voice:getStatus'),
  getState:call('voice:getState'),
  getAnnounce:call('voice:getAnnounce'),
  setAnnounce:(on:boolean)=>call('voice:setAnnounce')(on),
  getChat:call('voice:getChat'),
  setChat:(on:boolean)=>call('voice:setChat')(on),
  listTimers:call('voice:listTimers'),
  cancelTimer:(id:number)=>call('voice:cancelTimer')(id),
  listDevices:call('voice:listDevices'),
 },
 about:{info:call('about:info'),openLogs:call('about:openLogs')},
 agent:{install:(choice:AgentChoice)=>call('agent:install')(choice)},
 prefs:{get:call('prefs:get'),set:(patch)=>call('prefs:set')(patch),onChange:listen('prefs:changed')},
 feedback:{list:call('feedback:list'),decide:(decision:FeedbackDecision)=>call('feedback:decide')(decision),add:(paste:FeedbackPaste)=>call('feedback:add')(paste)}
}
contextBridge.exposeInMainWorld('api',api)
