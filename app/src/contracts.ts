export type Project = {slug:string;name:string;path:string}
export type AppInfo = {version:string;license:string;logDir:string;backupDir:string}
// Board for live Pi activity when no registered project matches (written by hooks/telemetry.mjs LIVE).
export const LIVE_PROJECT='live-session'
export type Lang='el'|'en'
export type AgentChoice='pi'|'claude-code'|'hermes'|'other'
export type TuneMode='weekly'|'on-error'|'manual'
// tune: weekly = tune-agent for all members; on-error = only after a member fails (max once/7 days each); manual = on command. day 0=Sunday..6 (JS getDay), hour 0..23.
export type Prefs={lang:Lang;agent:AgentChoice|null;onboarded:boolean;tune:{mode:TuneMode;day:number;hour:number}}
export type PrefsPatch=Partial<Omit<Prefs,'tune'>>&{tune?:Partial<Prefs['tune']>}
export const TUNE_MODES:readonly TuneMode[]=['weekly','on-error','manual']
export const DEFAULT_TUNE:Prefs['tune']={mode:'weekly',day:1,hour:10}
export const LANGS:readonly Lang[]=['el','en']
export const AGENTS:readonly AgentChoice[]=['pi','claude-code','hermes','other']
export const THINKING_LEVELS=['off','minimal','low','medium','high','xhigh'] as const
export type ThinkingLevel=typeof THINKING_LEVELS[number]
export const isThinkingLevel=(x:unknown):x is ThinkingLevel=>typeof x==='string'&&(THINKING_LEVELS as readonly string[]).includes(x)
export type AgentModelInfo={name:string;model:string|null;thinking:ThinkingLevel|null}
// Official install command per agent; the main process picks from this map, the renderer only sends the choice.
export const INSTALL_COMMANDS:Readonly<Record<AgentChoice,string|null>>={pi:'npm install -g @earendil-works/pi-coding-agent','claude-code':'npm install -g @anthropic-ai/claude-code',hermes:null,other:null}
export function cleanPrefsPatch(v:unknown):PrefsPatch{
 const o=(v&&typeof v==='object'?v:{}) as Record<string,unknown>,r:PrefsPatch={}
 if(LANGS.includes(o.lang as Lang))r.lang=o.lang as Lang
 if(o.agent===null||AGENTS.includes(o.agent as AgentChoice))r.agent=o.agent as AgentChoice|null
 if(typeof o.onboarded==='boolean')r.onboarded=o.onboarded
 const obj=(x:unknown)=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:null,int=(x:unknown,a:number,b:number)=>typeof x==='number'&&Number.isInteger(x)&&x>=a&&x<=b
 const t=obj(o.tune)
 if(t){const c:Partial<Prefs['tune']>={};if(TUNE_MODES.includes(t.mode as TuneMode))c.mode=t.mode as TuneMode;if(int(t.day,0,6))c.day=t.day as number;if(int(t.hour,0,23))c.hour=t.hour as number;r.tune=c}
 return r
}
export type RemoteStatus = { enabled: boolean; server: string; notifyTopic: string; subscribeUrl: string; connected: boolean; lastError: string | null }
export type MobileStatus = { enabled: boolean; port: number; tailscale: 'missing' | 'stopped' | 'serving'; pairUrl: string | null; lastError: string | null }
export type AgentState = {state:'idle'|'working'|'completed'|'briefing'|'meeting'|'approval'|'blocked';task?:string;say?:string;since:string;heartbeat?:string;intendedRoom?:string;voice?:string;pinTs?:string}
export type Task = {id:string;title:string;owner:string;status:'planned'|'in-progress'|'in-review'|'review'|'blocked'|'done';files?:string[];verified?:boolean;since?:string}
export type Decision = 'approve'|'changes'|'reject'|'discuss'
export type Plan = {status:'awaiting-approval'|'approved'|'changes-requested'|'rejected';title:string;scope:string;risks:string[];tasks:Pick<Task,'id'|'title'|'owner'|'files'>[];decidedAt?:string;note?:string}
export type Approval = {id:string;title:string;risk:'low'|'med'|'high';reason:string;status:'pending'|'approved'|'rejected'|'discussed';ts:string;decidedAt?:string;note?:string}
export type Mission = {title?:string;summary?:string;scope?:string;objectives?:string[]}
// cost = USD as reported by Pi (usage.cost.total); runs = completed runs counted.
export type UsageTotals = {input:number;output:number;cacheRead:number;cacheWrite:number;totalTokens:number;cost:number;runs:number}
export type ProjectUsage = {since:string;updatedAt:string;agents:Record<string,UsageTotals>}
export type Board = {project:Project;agents:{agents:Record<string,AgentState>};tasks:Task[];plan:Plan|null;approvals:Approval[];mission:Mission|null;usage?:ProjectUsage|null}
export type LogEvent = {ts:string;agent:string|null;type:string;project:string|null;payload:Record<string,unknown>}
export type Changed = {kind:string;project:string|null;file:string}
export type LogCursor = {ts:string;file:string;line:number}
export type LogQuery = {limit?:number;after?:LogCursor;project?:string;agent?:string;type?:string}
export type TerminalStatus={attached:boolean;piRunning:boolean;pid?:number}
export type ActionResult={ok:boolean;error?:string;injected?:boolean;conflicts?:string[];project?:Project}
export type VoiceEnabled = {enabled:boolean;running:boolean}
export type VoiceMode = 'accurate' | 'fast'

export type VoiceDevice = { selector: string; name: string; hostapi: string; default: boolean }

export type VoiceStatus = {
  listening: boolean
  mode: VoiceMode | 'meta'
  voice_active: boolean
  model_ready?: boolean
  // Non-empty when the recognizer failed and needs a mode re-select or is auto-recovering; empty/absent otherwise.
  load_error?: string
  exited?: boolean
  message?: string
}

// Snapshot kept by the main process so late-opening windows never miss `ready`.
export type VoiceState = { ready: boolean; status: VoiceStatus; config: VoiceConfig | null; error: string | null }

export type VoiceTranscript = {
  text: string
  raw: string
  confidence: number
  is_final: boolean
  detected_language: string
  test_mode?: boolean
}

export type VoiceIntent =
  | { action: 'terminal'; text: string }
  | { action: 'speak'; text: string }
  | { action: 'windows'; command: string }
  | { action: 'web'; page: string }
  | { action: 'timer'; seconds: number }
  | { action: 'timer_cancel'; count: number }
  | { action: 'timer_status'; timers: string }
  | { action: 'reminder'; text: string; when: string }
  | { action: 'note'; text: string }
  | { action: 'note_show'; text: string }
  | { action: 'volume'; direction: 'up' | 'down' }
  | { action: 'clarify'; text: string }
  | { action: 'hq_decision'; decision: 'approve' | 'reject' | 'changes'; text: string }
  | { action: 'hq_result'; text: string; ok: boolean }

export type VoiceTTS = { text: string }

export type VoiceMetrics = {
  asr_s: number
  queue_s: number
  routing_s: number
  endpoint_audio_s: number
  mode: VoiceMode
}

export type VoiceConfig = {
  auto_paste: boolean
  focus_window_title: string
  press_enter: boolean
  restore_clipboard: boolean
  paste_delay_ms: number
  tts_enabled: boolean
  tts_provider: string
  tts_voice: string
  tts_echo_transcription: boolean
  ai_enabled: boolean
  intent_parser_enabled: boolean
  wake_toggle_enabled: boolean
  always_on_wake_word: boolean
  wake_ack_enabled: boolean
  auto_stop_after_silence: boolean
  auto_stop_silence_seconds: number
  language: string
  stt_provider: string
  model: string
  device: string
  compute_type: string
  input_device?: string | null
}

export type VoiceEvent =
  | { type: 'ready'; payload: { version: string; capabilities: string[]; config: VoiceConfig } }
  | { type: 'transcript'; payload: VoiceTranscript }
  | { type: 'intent'; payload: VoiceIntent }
  | { type: 'tts_start'; payload: VoiceTTS }
  | { type: 'tts_end'; payload: {} }
  | { type: 'status'; payload: VoiceStatus }
  | { type: 'metrics'; payload: VoiceMetrics }
  | { type: 'config'; payload: VoiceConfig }
  | { type: 'error'; payload: { message: string } }
  | { type: 'timer'; payload: TimerEvent }

// Iris timers -> floating timer bar. 'alarm' = an alarm-clock reminder that rings like a finished timer.
export type TimerEvent = { event: 'started' | 'done' | 'cancelled' | 'alarm'; id: number | null; seconds?: number; endsAt?: number }
export type TimerInfo = { id: number; seconds: number; endsAt: number }

export type VoiceAction =
  | { type: 'start_listening'; payload: {}; requestId?: number }
  | { type: 'stop_listening'; payload: {}; requestId?: number }
  | { type: 'set_mode'; payload: { mode: VoiceMode }; requestId?: number }
  | { type: 'set_config'; payload: Partial<VoiceConfig>; requestId?: number }
  | { type: 'inject_text'; payload: { text: string }; requestId?: number }
  | { type: 'speak'; payload: { text: string }; requestId?: number }
  | { type: 'stop_speaking'; payload: {}; requestId?: number }
  | { type: 'get_status'; payload: {}; requestId?: number }
  | { type: 'get_config'; payload: {}; requestId?: number }
  | { type: 'shutdown'; payload: {}; requestId?: number }
  | { type: 'timer_list'; payload: {}; requestId?: number }
  | { type: 'list_devices'; payload: {}; requestId?: number }
  | { type: 'timer_cancel'; payload: { id: number }; requestId?: number }

// Response from voice process for requests with requestId
export type VoiceResponse =
  | { type: 'response'; payload: { requestId: number; data?: any; error?: string } }

export type SetupItem={id:string;label:string;ok:boolean;required:boolean;fix:string}

// Feedback contract
export type FeedbackSource = 'reddit' | 'hn' | 'github' | 'devto' | 'x' | 'linkedin' | 'insomnia' | 'other'
export type FeedbackKind = 'bug' | 'idea' | 'noise' | 'unclassified'
export type FeedbackStatus = 'new' | 'triaged' | 'approved' | 'rejected'
export type Recommendation = 'worth' | 'maybe' | 'no'
export interface FeedbackVerdict { agent: string; verdict: 'reproduced' | 'not-reproduced' | 'worth' | 'maybe' | 'no' | 'info'; note: string; evidence?: string; at: string }
export interface FeedbackItem { id: string; source: FeedbackSource; url: string; author: string; text: string; createdAt: string; postRef: string; kind: FeedbackKind; groupId?: string; verdicts: FeedbackVerdict[]; recommendation?: Recommendation; recommendationNote?: string; status: FeedbackStatus; decidedAt?: string; draftPath?: string }
export interface FeedbackFile { version: 1; items: FeedbackItem[] }
export interface FeedbackDecision { id: string; decision: 'approve' | 'reject'; target?: 'plan' | 'issue' }
export interface FeedbackDecideResult { ok: boolean; item?: FeedbackItem; draftPath?: string; error?: string }
export type FeedbackPastePlatform = 'linkedin' | 'x' | 'insomnia' | 'other'
export interface FeedbackPaste { platform: FeedbackPastePlatform; url: string; author?: string; text: string }
export interface FeedbackAddResult { ok: boolean; item?: FeedbackItem; error?: string }

export interface API {
 health():Promise<{ok:true}>
 checkSetup():Promise<SetupItem[]>
 checkUpdate():Promise<{current:string;available:string|null;ready:boolean}>
 alarm:{setRinging(on:boolean):Promise<void>;onStop(fn:()=>void):()=>void}
 splash:{onStatus(fn:(status:{text:string;percent:number|null})=>void):()=>void}
 update:{onAvailable(fn:(u:{version:string})=>void):()=>void;onRequest(fn:()=>void):()=>void;onReady(fn:(u:{version:string})=>void):()=>void}
 about:{info():Promise<AppInfo>;openLogs():Promise<void>}
 installUpdate():Promise<{ok:boolean;error?:string}>
 window(action:'minimize'|'maximize'|'close'):Promise<void>
 state:{get():Promise<{activeProject:string|null;projects:Project[]}>;getProject(slug:string):Promise<Board|null>;getRecentEvents(limit?:number):Promise<LogEvent[]>;getTelemetryStatus():Promise<{lastEventTs:string|null;liveSession:boolean}>;setActiveProject(slug:string):Promise<ActionResult>}
 onStateChanged(fn:(change:Changed)=>void):()=>void
 terminal:{attach(sid:string):Promise<{pid:number;buffer:string}>;data(sid:string,data:string):Promise<void>;resize(sid:string,cols:number,rows:number):Promise<void>;kill(sid:string):Promise<void>;clear(sid:string):Promise<void>;status(sid?:string):Promise<TerminalStatus>;launchPi(sid:string):Promise<{ok:boolean;adapter?:boolean;error?:string}>;inject(text:string):Promise<{injected:boolean;reason?:string}>;onData(fn:(p:{sid:string;data:string})=>void):()=>void;openLink(url:string):Promise<void>}
 coordinates:{open():Promise<unknown>;save(data:unknown):Promise<string|null>}
 projects:{list():Promise<(Project&{branch:string|null;dirty:boolean|null})[]>;load(slug:string):Promise<ActionResult>;add(path?:string):Promise<ActionResult>;'new'(name:string,base?:string):Promise<ActionResult>}
 decisions:{decidePlan(slug:string,decision:Decision,note:string):Promise<ActionResult>;decideApproval(slug:string,id:string,decision:Decision,note:string):Promise<ActionResult>;
  /** Approves every approval still `pending` for the project (the plan is NOT included) in one locked write; sends ONE message to Pi listing the titles. Resolves {ok:true,count,injected} or {ok:false,error:'unknown_project'|'no_pending_approval',count:0}. Per the plan contract; handler (grim) not yet visible in code: not verified. */
  approveAll(slug:string,note:string):Promise<ActionResult&{count:number}>}
 remote:{get():Promise<RemoteStatus>;set(enabled:boolean):Promise<RemoteStatus>;test():Promise<{ok:boolean;error?:string}>}
 mobile:{get():Promise<MobileStatus>;set(enabled:boolean):Promise<MobileStatus>;rotateKey():Promise<MobileStatus>}
 timeline:{query(filter:LogQuery):Promise<{events:LogEvent[];next:LogCursor|null}>}
 globalExtension:{status():Promise<{path:string;installed:boolean;source:string|null}>;set(enabled:boolean):Promise<ActionResult>}
  agentModels:{list():Promise<{ok:boolean;agents:AgentModelInfo[];error?:string}>;models():Promise<{ok:boolean;models:string[];error?:string}>;set(name:string,model:string|null,thinking:ThinkingLevel|null):Promise<ActionResult>}
 voice:{getEnabled():Promise<VoiceEnabled>;setEnabled(on:boolean):Promise<VoiceEnabled>;onEnabled(fn:(s:VoiceEnabled)=>void):()=>void;onEvent(fn:(event:VoiceEvent)=>void):()=>void;startListening():Promise<void>;stopListening():Promise<void>;setMode(mode:VoiceMode):Promise<void>;setConfig(config:Partial<VoiceConfig>):Promise<VoiceConfig>;injectText(text:string):Promise<void>;speak(text:string):Promise<void>;stopSpeaking():Promise<void>;getStatus():Promise<VoiceStatus>;getState():Promise<VoiceState>;getAnnounce():Promise<boolean>;setAnnounce(on:boolean):Promise<boolean>;getChat():Promise<boolean>;setChat(on:boolean):Promise<boolean>;listTimers():Promise<{timers:TimerInfo[]}>;cancelTimer(id:number):Promise<{ok:boolean}>;listDevices():Promise<VoiceDevice[]>}
 agent:{install(choice:AgentChoice):Promise<{ok:boolean;error?:string}>}
 prefs:{get():Promise<Prefs>;set(patch:Partial<Prefs>):Promise<Prefs>;onChange(fn:(p:Prefs)=>void):()=>void}
 feedback:{list():Promise<FeedbackItem[]>;decide(decision:FeedbackDecision):Promise<FeedbackDecideResult>;add(paste:FeedbackPaste):Promise<FeedbackAddResult>}
}
declare global {interface Window {api:API}}
