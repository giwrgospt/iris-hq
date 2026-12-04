// Scheduled team tune: pure due-checks + a runner that injects a prompt into Pi. No Electron imports.
import { readFileSync } from 'node:fs'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Prefs } from '../contracts'

export const WEEKLY_PROMPT = 'Weekly team tune (Iris HQ schedule): follow docs/harness-tuning.md «Εβδομαδιαία ρουτίνα» for all team members.'
export const onErrorPrompt = (agent: string) => `Team tune after a failure (Iris HQ schedule): follow docs/harness-tuning.md «Εβδομαδιαία ρουτίνα» for ${agent} only.`

const HOUR = 3600_000, DAY = 86400_000
/** Most recent scheduled time <= now (local time). day = 0(Sun)..6 for weekly, null for every day. */
export function lastSlot(now: Date, day: number | null, hour: number): Date {
  const s = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, 0, 0, 0)
  const back = day === null ? 0 : (now.getDay() - day + 7) % 7
  s.setDate(s.getDate() - back)
  if (s.getTime() > now.getTime()) s.setDate(s.getDate() - (day === null ? 1 : 7))
  return s
}
// Due when the last run predates the latest slot (a closed app fires once on next opening). With no last run we fire only
// within 6 h after the slot, so a fresh install does not run immediately.
function due(now: Date, slot: Date, lastIso: string | null | undefined): boolean {
  const last = lastIso ? Date.parse(lastIso) : NaN
  if (Number.isFinite(last)) return last < slot.getTime()
  return now.getTime() - slot.getTime() <= 6 * HOUR
}
export const dueWeekly = (now: Date, tune: Prefs['tune'], lastRunIso: string | null) =>
  tune.mode === 'weekly' && due(now, lastSlot(now, tune.day, tune.hour), lastRunIso)
export function dueOnError(now: Date, tune: Prefs['tune'], failures: { agent: string; ts: string }[], lastByAgent: Record<string, string>): string[] {
  if (tune.mode !== 'on-error') return []
  const out: string[] = []
  for (const f of failures) {
    if (out.includes(f.agent)) continue
    const fail = Date.parse(f.ts), last = lastByAgent[f.agent] ? Date.parse(lastByAgent[f.agent]) : NaN
    if (!Number.isFinite(fail) || now.getTime() - fail > 7 * DAY) continue // only recent failures, not old history
    if (!Number.isFinite(last) || (fail > last && now.getTime() - last > 7 * DAY)) out.push(f.agent)
  }
  return out
}

export type ScheduleState = { weekly?: string; onError?: Record<string, string> }
export function readState(dir: string): ScheduleState {
  try { const j = JSON.parse(readFileSync(join(dir, 'schedule.json'), 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : {} } catch { return {} }
}
export async function writeState(dir: string, s: ScheduleState): Promise<void> {
  await mkdir(dir, { recursive: true })
  const file = join(dir, 'schedule.json'), tmp = `${file}.tmp-${randomUUID()}`
  try {
    await writeFile(tmp, JSON.stringify(s, null, 2), { flag: 'wx' })
    for (let i = 0; ; i++) {
      try { await rename(tmp, file); break }
      catch (e) { if (i >= 40 || !['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e; await new Promise(r => setTimeout(r, 50 + i * 10)) }
    }
  } finally { await unlink(tmp).catch(() => {}) }
}

/** Failed subagent runs from telemetry 'done' events (event.agent = team member, payload.status = failed/error). */
export function failuresFromEvents(events: { ts: string; type: string; agent?: string | null; payload?: Record<string, unknown> }[], team: string[]): { agent: string; ts: string }[] {
  const out: { agent: string; ts: string }[] = []
  for (const e of events) {
    const st = e.payload?.status
    if (e.type === 'done' && e.agent && team.includes(e.agent) && typeof st === 'string' && /fail|error/i.test(st)) out.push({ agent: e.agent, ts: e.ts })
  }
  return out
}

export type ScheduleDeps = {
  stateDir: string
  getPrefs: () => Prefs
  piBusy: () => Promise<boolean>
  piRunning: () => Promise<boolean>
  inject: (text: string) => Promise<{ injected: boolean }>
  recentFailures: () => Promise<{ agent: string; ts: string }[]>
}
export function createSchedule(d: ScheduleDeps) {
  let timer: ReturnType<typeof setInterval> | null = null, first: ReturnType<typeof setTimeout> | null = null, running = false
  async function tick(now = new Date()) {
    if (running) return
    running = true
    try {
      const p = d.getPrefs()
      if (p.tune.mode === 'manual') return
      if (!(await d.piRunning()) || (await d.piBusy())) return
      const st = readState(d.stateDir), iso = now.toISOString()
      const agents = dueOnError(now, p.tune, await d.recentFailures(), st.onError ?? {})
      if (agents.length) {
        if ((await d.inject(onErrorPrompt(agents[0]))).injected) await writeState(d.stateDir, { ...st, onError: { ...st.onError, [agents[0]]: iso } })
      } else if (dueWeekly(now, p.tune, st.weekly ?? null)) {
        if ((await d.inject(WEEKLY_PROMPT)).injected) await writeState(d.stateDir, { ...st, weekly: iso })
      }
    } catch { /* retry next tick */ } finally { running = false }
  }
  return {
    tick,
    start() { if (timer) return; first = setTimeout(() => void tick(), 30_000); timer = setInterval(() => void tick(), 60_000) },
    stop() { if (timer) clearInterval(timer); if (first) clearTimeout(first); timer = first = null },
  }
}
