import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'
import { spawn, type IPty } from 'node-pty'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
const exec = promisify(execFile)
// Output kept per tab to refill a new xterm after a tab switch or reload (see pushReplay).
const cap = 1024 * 1024
const windows = process.platform === 'win32'
const psScript = '$ErrorActionPreference="Stop"; Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress'
type ProcessRow = { pid: number; parent: number; name: string; line: string }
type PtySession = { pty: IPty; cwd: string; cols: number; rows: number; lastActive: number; chunks: Buffer[]; bytes: number; piRunning: boolean; checked: number; probe?: Promise<boolean> }

// Throws on failure. The caller decides what to do, so a transient error
// is not mistaken for "no processes running".
async function processes(): Promise<ProcessRow[]> {
  if (windows) {
    // maxBuffer is only an upper limit, not an allocation, so keep it generous.
    const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 15000 })
    const parsed = JSON.parse(stdout)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(p => p.ProcessId != null)
      .map(p => ({ pid: p.ProcessId, parent: p.ParentProcessId || 0, name: p.Name || '', line: p.CommandLine || '' }))
  }
  const { stdout } = await exec('ps', ['-eo', 'pid=,ppid=,comm=,args='], { timeout: 10000, maxBuffer: 8 * 1024 * 1024 })
  if (!stdout) return []
  return stdout
    .split('\n')
    .filter(l => l.trim())
    .flatMap(l => {
      const p = l.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/)
      return p ? [{ pid: Number(p[1]), parent: Number(p[2]), name: p[3], line: p[4] }] : []
    })
}

const piBinary = /(?:^|[\\/])pi(?:\.exe)?$/i
const nodeRuntime = /^(?:node|bun)(?:\.exe)?$/i
const piScript = /[\\/]pi-coding-agent[\\/](?:dist[\\/](?:bundle[\\/])?)?(?:cli|main|index)\.(?:m?js|ts)\b/i

function isPiProcess(p: ProcessRow) {
  return piBinary.test(p.name) || piBinary.test(p.line) || (nodeRuntime.test(p.name) && piScript.test(p.line))
}

export function detectPi(tree: ProcessRow[], root: number) {
  const seen = new Set([root])
  let changed = true
  while (changed) {
    changed = false
    for (const p of tree)
      if (seen.has(p.parent) && !seen.has(p.pid)) {
        seen.add(p.pid)
        changed = true
      }
  }
  return tree.some(p => p.pid !== root && seen.has(p.pid) && isPiProcess(p))
}

// Variables that must not leak into the user's shell/Pi: npm/npx launch context (npm_config_prefix makes Pi
// install/load its packages from the global npm folder) and the parent Pi session (session file/id/model).
const leaked = /^(?:npm_.*|INIT_CWD|ELECTRON_RUN_AS_NODE|PI_SESSION_.*|PI_CODING_AGENT|PI_PROVIDER|PI_MODEL|PI_REASONING_LEVEL|PI_SUBAGENT_.*)$/i
// npm/npx also prepend every ancestor node_modules\.bin (jiti, tsc, vite, electron…) and node-gyp-bin to PATH;
// with those first, Pi in the HQ terminal failed to load its extensions.
const npmPathEntry = /[\\/]node_modules[\\/]\.bin[\\/]?$|[\\/]node-gyp-bin[\\/]?$/i
export function shellEnv(base: NodeJS.ProcessEnv, extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined || leaked.test(k)) continue
    env[k] = /^path$/i.test(k) ? v.split(windows ? ';' : ':').filter(d => d && !npmPathEntry.test(d)).join(windows ? ';' : ':') : v
  }
  return { ...env, ...extra, TERM: 'xterm-256color' }
}

export type Replay = { chunks: Buffer[]; bytes: number }
const clearScrollback = Buffer.from('\x1b[3J')

// Adds one PTY output chunk to the replay buffer, in place.
// Pi clears the scrollback (ESC[3J) before a full redraw: keep only the output from the last one, also when
// a chunk boundary splits the sequence, so the replay holds one copy of the conversation, not one per redraw.
// Over `cap`, the oldest output goes in one step down to 31/32 of cap, chunk by chunk (no big copy), and the
// replay then starts right after a \n: never mid-line, mid-escape or mid-UTF-8 character. With no \n left,
// it at least does not start inside a UTF-8 character.
export function pushReplay(r: Replay, data: Buffer, cap: number): void {
  let head = Buffer.alloc(0) // the last 3 bytes kept so far
  for (let i = r.chunks.length - 1; i >= 0 && head.length < 3; i--) head = Buffer.concat([r.chunks[i].subarray(-3), head])
  const joined = Buffer.concat([head.subarray(-3), data])
  const at = joined.lastIndexOf(clearScrollback)
  if (at >= 0) {
    r.chunks = [joined.subarray(at)]
    r.bytes = joined.length - at
  } else {
    r.chunks.push(data)
    r.bytes += data.length
  }
  if (r.bytes <= cap) return
  // Chunk j, offset c: the byte just before the shortest allowed cut.
  let j = 0, c = r.bytes - (cap - (cap >> 5)) - 1
  while (c >= r.chunks[j].length) c -= r.chunks[j++].length
  for (let k = j, from = c; k < r.chunks.length; k++, from = 0) {
    const nl = r.chunks[k].indexOf(0x0a, from)
    if (nl >= 0) return dropFront(r, k, nl + 1)
  }
  // No \n: cut at the shortest allowed point, moved past UTF-8 continuation bytes.
  c++
  while (j < r.chunks.length && (c >= r.chunks[j].length || (r.chunks[j][c] & 0xc0) === 0x80)) {
    if (c >= r.chunks[j].length) c -= r.chunks[j++].length
    else c++
  }
  dropFront(r, j, c)
}
// Removes the chunks before chunk j and the first c bytes of chunk j.
function dropFront(r: Replay, j: number, c: number) {
  for (const gone of r.chunks.splice(0, j)) r.bytes -= gone.length
  if (r.chunks.length) {
    r.chunks[0] = r.chunks[0].subarray(c)
    r.bytes -= c
  }
}

// node-pty's bundled ConPTY (conpty.dll + OpenConsole.exe) passes ESC[3J through. The Windows 10 inbox ConPTY
// swallows it, so every full Pi redraw appended another copy of the conversation. After a failure of the
// bundled one, the inbox ConPTY is used for the rest of the run.
let bundledConpty = windows
function spawnShell(cwd: string, env: Record<string, string>, cols: number, rows: number) {
  const file = windows ? 'powershell.exe' : process.env.SHELL || '/bin/bash'
  const args = windows ? ['-NoLogo'] : []
  const options = { name: 'xterm-256color', cols, rows, cwd, env }
  if (bundledConpty) {
    try {
      return { pty: spawn(file, args, { ...options, useConptyDll: true }), dll: true }
    } catch (err) {
      // A missing or unloadable conpty.dll, or an OpenConsole.exe that cannot start, throws right here.
      console.warn('[terminal] bundled ConPTY failed, falling back to the Windows one:', err instanceof Error ? err.message : err)
      const pty = spawn(file, args, options)
      bundledConpty = false // the shell itself starts, so the bundled ConPTY was at fault
      return { pty, dll: false }
    }
  }
  return { pty: spawn(file, args, options), dll: false }
}

export function createTerminals(root: string, stateDir: string, send: (value: { sid: string; data: string }) => void, onPiChanged: () => void, extraEnv: Record<string, string> = {}) {
  const sessions = new Map<string, PtySession>()
  function attach(sid: string, cwd = root): { pid: number; buffer: string } {
    let s = sessions.get(sid)
    if (!s) {
      const env = shellEnv(process.env, { ...extraEnv, SATORU_DIR: stateDir })
      const first = spawnShell(cwd, env, 100, 17)
      const session: PtySession = { pty: first.pty, cwd, cols: 100, rows: 17, lastActive: Date.now(), chunks: [], bytes: 0, piRunning: false, checked: 0 }
      sessions.set(sid, session)
      s = session
      const wire = (pty: IPty, dll: boolean): void => {
        let output = false
        pty.onExit(() => {
          // The bundled ConPTY can also fail after spawn() returned: if OpenConsole.exe dies at once, the tab ends
          // without a single byte (a working one sends its start-up sequences within ~0.1 s, even for a silent
          // shell). Restart the tab on the inbox ConPTY, at the size last asked for.
          if (dll && !output && sessions.get(sid) === session) {
            bundledConpty = false
            console.warn('[terminal] bundled ConPTY ended without output, restarting the shell on the Windows one')
            try {
              const next = spawnShell(cwd, env, session.cols, session.rows)
              session.pty = next.pty
              return wire(next.pty, next.dll)
            } catch (err) {
              console.warn('[terminal] shell restart failed:', err instanceof Error ? err.message : err)
            }
          }
          if (sessions.get(sid) === session) sessions.delete(sid)
          send({ sid, data: '\r\n[Shell exited]\r\n' })
        })
        pty.onData(data => {
          output = true
          pushReplay(session, Buffer.from(data), cap)
          // Forward every chunk to the renderer, once, after updating the replay.
          send({ sid, data })
        })
      }
      wire(first.pty, first.dll)
    }
    s.lastActive = Date.now()
    return { pid: s.pty.pid, buffer: Buffer.concat(s.chunks).toString('utf8') }
  }
  function recent() {
    return [...sessions.values()].sort((a, b) => b.lastActive - a.lastActive)[0]
  }
  async function check(s: PtySession, force = false) {
    if (s.probe) return s.probe
    if (!force && Date.now() - s.checked < 1600) return s.piRunning
    const node = s.pty.pid
    s.probe = processes()
      .then(t => detectPi(t, node))
      .catch(err => {
        // On a failed probe keep the previous state instead of reporting "pi stopped".
        console.warn('[terminal] pi detection failed:', err instanceof Error ? err.message : err)
        return s.piRunning
      })
      .then(result => {
        const changed = s.piRunning !== result
        s.piRunning = result
        s.checked = Date.now()
        s.probe = undefined
        if (changed) onPiChanged()
        return result
      })
    return s.probe
  }
  async function killSession(sid: string) {
    const s = sessions.get(sid)
    if (!s) return
    sessions.delete(sid)
    try {
      if (windows) await exec('taskkill.exe', ['/PID', String(s.pty.pid), '/T', '/F'], { windowsHide: true, timeout: 4500 })
      else process.kill(-s.pty.pid, 'SIGTERM')
    } catch { /* may already be gone */ }
    try { s.pty.kill() } catch { /* already killed */ }
  }
  let injectionsQueue = Promise.resolve()
  function inject(text: string) {
    const run = injectionsQueue.then(async () => {
      const s = recent()
      if (!s || !await check(s, true)) return { injected: false, reason: 'pi is not running' }
      try {
        s.pty.write(text)
        await sleep(150)
        s.pty.write('\r')
        return { injected: true }
      } catch {
        return { injected: false, reason: 'pi is not running' }
      }
    })
    injectionsQueue = run.then(() => {}, () => {})
    return run
  }
  // Voice dictation: type into Pi but never press Enter; the user reviews and submits.
  function type(text: string) {
    const run = injectionsQueue.then(async () => {
      const s = recent()
      if (!s || !await check(s, true)) return { injected: false, reason: 'pi is not running' }
      try { s.pty.write(text); return { injected: true } } catch { return { injected: false, reason: 'pi is not running' } }
    })
    injectionsQueue = run.then(() => {}, () => {})
    return run
  }
  // Start Pi in this tab. Outside the HQ folder the project-local telemetry adapter is not discovered,
  // so load it explicitly; otherwise subagents in other projects never reach the office.
  function launchPi(sid: string, adapter: string) {
    const s = sessions.get(sid)
    if (!s) return { ok: false, error: 'not_attached' }
    const same = (a: string, b: string) => windows ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b)
    const explicit = !same(s.cwd, root) && existsSync(adapter) && !adapter.includes('"')
    s.lastActive = Date.now()
    s.pty.write(explicit ? `pi -e "${adapter}"\r` : 'pi\r')
    return { ok: true, adapter: explicit }
  }
  // Voice: start Pi in the most recently used tab (the one the user sees).
  function launchRecent(adapter: string) {
    const s = recent()
    const sid = s && [...sessions.entries()].find(([, v]) => v === s)?.[0]
    return sid ? launchPi(sid, adapter) : { ok: false, error: 'not_attached' }
  }
  // Clear Pi's input line (Ctrl+U) in the recent tab; used only right after Pi was auto-started.
  function clearInput() {
    const s = recent()
    if (s) s.pty.write('\u0015')
  }
  // Voice key names (Enter, Escape, Tab...) press the key in the tab the user sees.
  function sendKeys(seq: string) {
    const s = recent()
    if (!s) return false
    s.lastActive = Date.now()
    s.pty.write(seq)
    return true
  }
  // Run a fixed command line in the recent tab (agent install).
  function run(cmd: string) {
    const s = recent()
    if (!s) return { ok: false, error: 'not_attached' }
    s.lastActive = Date.now()
    s.pty.write(cmd + '\r')
    return { ok: true }
  }
  return { attach, kill: killSession, inject, type, launchPi, launchRecent, run, clearInput, sendKeys, async status(sid?: string) {
    const s = sid ? sessions.get(sid) : recent()
    return s ? { attached: true, piRunning: await check(s), pid: s.pty.pid } : { attached: false, piRunning: false }
  },
    data(sid: string, data: string) {
      const s = sessions.get(sid)
      if (s) { s.lastActive = Date.now(); s.pty.write(data) }
    },
    resize(sid: string, cols: number, rows: number) {
      const s = sessions.get(sid)
      if (s) { s.cols = cols; s.rows = rows; s.pty.resize(cols, rows) }
    },
    clear(sid: string) {
      const s = sessions.get(sid)
      if (s) { s.chunks = []; s.bytes = 0 }
    },
    close: () => Promise.all([...sessions.keys()].map(killSession)) }
}
export type Terminals = ReturnType<typeof createTerminals>
