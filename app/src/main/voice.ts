import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import type { Lang } from '../contracts'
import type { VoiceEvent, VoiceAction, VoiceConfig, VoiceState, VoiceStatus } from '../contracts'

export type VoiceManager = ReturnType<typeof createVoiceManager>

type Pending = { resolve: (value: any) => void; reject: (reason: Error) => void; timeout: NodeJS.Timeout }

// Spawns iris-voice/iris_ipc_bridge.py and speaks newline-delimited JSON with it.
// stdout = protocol only; stderr = Python logs (console only, never shown as UI errors).
export function createVoiceManager(irisVoicePath: string, sendEvent: (event: VoiceEvent) => void, getLang: () => Lang = () => 'el') {
  const en = () => getLang() === 'en'
  let child: ChildProcessWithoutNullStreams | null = null
  let buffer = ''
  let requestId = 0
  const pending = new Map<number, Pending>()
  // Cached so a window that opens after the one-shot `ready` event still sees the truth.
  const state: VoiceState = { ready: false, status: { listening: false, mode: 'accurate', voice_active: false }, config: null, error: null }

  // Dictation is always on from the start: once the model is ready, listening starts unless the user paused it.
  let userPaused = false, autoStarted = false, sync: NodeJS.Timeout | null = null
  const same = (a: VoiceStatus, b: Partial<VoiceStatus>) => Object.entries(b).every(([k, v]) => (a as any)[k] === v)
  async function syncStatus() {
    if (!child) return
    try {
      const s = await send({ type: 'get_status', payload: {} }) as VoiceStatus
      // Poll so the HQ button always shows the truth (a missed event made it act opposite to what it showed).
      if (!same(state.status, s)) emit({ type: 'status', payload: s })
      if (s.model_ready && !s.listening && !userPaused && !autoStarted) { autoStarted = true; await send({ type: 'start_listening', payload: {} }) }
    } catch { /* bridge busy or restarting; next tick retries */ }
  }
  const emit = (event: VoiceEvent) => {
    if (event.type === 'ready') { state.ready = true; state.config = event.payload.config; state.error = null; if (!sync) { sync = setInterval(() => void syncStatus(), 3000); sync.unref?.() } }
    else if (event.type === 'status') state.status = { ...state.status, ...event.payload }
    else if (event.type === 'config') state.config = event.payload
    else if (event.type === 'error') state.error = event.payload.message
    sendEvent(event)
  }

  function start() {
    if (child) return
    stopping = false
    if (process.platform !== 'win32') { emit({ type: 'error', payload: { message: en() ? 'Voice is only supported on Windows for now. HQ works normally without voice.' : 'Η φωνή υποστηρίζεται προς το παρόν μόνο στα Windows. Το HQ δουλεύει κανονικά χωρίς φωνή.' } }); return }
    const pythonExe = resolve(irisVoicePath, 'venv/Scripts/python.exe')
    const bridgeScript = resolve(irisVoicePath, 'iris_ipc_bridge.py')
    for (const [what, path] of [['Python', pythonExe], ['Bridge script', bridgeScript]] as const)
      if (!existsSync(path)) { emit({ type: 'error', payload: { message: en() ? `Voice is not installed on this computer (missing ${what === 'Python' ? 'the voice Python' : 'iris_ipc_bridge.py'}: ${path}). HQ works normally without voice; see Settings.` : `Η φωνή δεν είναι εγκατεστημένη σε αυτόν τον υπολογιστή (λείπει ${what === 'Python' ? 'το Python της φωνής' : 'το iris_ipc_bridge.py'}: ${path}). Το HQ δουλεύει κανονικά χωρίς φωνή· οδηγίες στο Settings.` } }); return }

    const proc = spawn(pythonExe, [bridgeScript], {
      cwd: irisVoicePath,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    child = proc
    proc.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''
      for (const line of lines) if (line.trim()) handleLine(line.trim())
    })
    proc.stderr.on('data', (chunk: Buffer) => { const msg = chunk.toString('utf8').trim(); if (msg) console.log('[Iris Voice]', msg) })
    proc.on('exit', (code, signal) => {
      child = null
      if (sync) { clearInterval(sync); sync = null }
      autoStarted = false
      state.ready = false
      for (const [, p] of pending) { clearTimeout(p.timeout); p.reject(new Error('Iris Voice stopped')) }
      pending.clear()
      emit({ type: 'status', payload: { listening: false, voice_active: false, exited: true } as VoiceStatus })
      if (code !== 0 && !stopping) emit({ type: 'error', payload: { message: en() ? `Iris Voice stopped (code=${code}, signal=${signal}). Check the iris-voice log.` : `Iris Voice σταμάτησε (code=${code}, signal=${signal}). Δες iris-voice log.` } })
    })
    proc.on('error', err => emit({ type: 'error', payload: { message: `Iris Voice process error: ${err.message}` } }))
  }

  function handleLine(line: string) {
    let msg: any
    try { msg = JSON.parse(line) } catch { console.log('[Iris Voice stdout]', line); return }
    const { type, payload } = msg ?? {}
    if (type === 'response') {
      const p = pending.get(payload?.requestId)
      if (!p) return
      clearTimeout(p.timeout); pending.delete(payload.requestId)
      if (payload.error) p.reject(new Error(payload.error)); else p.resolve(payload.data)
      return
    }
    if (['ready', 'transcript', 'intent', 'tts_start', 'tts_end', 'status', 'metrics', 'config', 'error', 'timer'].includes(type)) emit({ type, payload } as VoiceEvent)
  }

  function send(action: VoiceAction): Promise<any> {
    const proc = child
    if (!proc?.stdin.writable) return Promise.reject(new Error(en() ? 'Iris Voice is not running' : 'Η Iris Voice δεν τρέχει'))
    return new Promise((resolve, reject) => {
      const id = ++requestId
      const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`Timeout: ${action.type}`)) }, 15000)
      pending.set(id, { resolve, reject, timeout })
      proc.stdin.write(JSON.stringify({ ...action, requestId: id }) + '\n')
    })
  }

  let stopping = false
  return {
    start,
    stop: () => {
      if (!child) return
      stopping = true
      if (sync) { clearInterval(sync); sync = null }
      const proc = child
      send({ type: 'shutdown', payload: {} }).catch(() => {})
      setTimeout(() => { if (!proc.killed) proc.kill() }, 1500)
    },
    isRunning: () => !!child,
    isReady: () => state.ready,
    getState: (): VoiceState => ({ ...state, status: { ...state.status } }),
    startListening: () => { userPaused = false; return send({ type: 'start_listening', payload: {} }) },
    stopListening: () => { userPaused = true; return send({ type: 'stop_listening', payload: {} }) },
    setMode: (mode: 'accurate' | 'fast') => send({ type: 'set_mode', payload: { mode } }),
    setConfig: (config: Partial<VoiceConfig>) => send({ type: 'set_config', payload: config }).then((cfg: VoiceConfig) => { state.config = cfg; return cfg }),
    injectText: (text: string) => send({ type: 'inject_text', payload: { text } }),
    speak: (text: string) => send({ type: 'speak', payload: { text } }),
    stopSpeaking: () => send({ type: 'stop_speaking', payload: {} }),
    getStatus: () => send({ type: 'get_status', payload: {} }),
    listTimers: () => send({ type: 'timer_list', payload: {} }),
    cancelTimer: (id: number) => send({ type: 'timer_cancel', payload: { id } }),
    listDevices: () => send({ type: 'list_devices', payload: {} }).then((r: any) => r.devices),
  }
}
