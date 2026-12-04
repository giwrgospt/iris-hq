import { describe, it, expect, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, readdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  lastSlot, dueWeekly, dueOnError, failuresFromEvents, readState, writeState, createSchedule,
  WEEKLY_PROMPT, onErrorPrompt,
} from '../schedule'
import { DEFAULT_TUNE, type Prefs } from '../../contracts'

const dirs: string[] = []
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'sched-')); dirs.push(d); return d }
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

// Local-time helper. 2026-01-05 is a Monday, 2026-01-04 a Sunday.
const at = (m: number, d: number, h = 0, min = 0, y = 2026) => new Date(y, m - 1, d, h, min, 0, 0)
const HOUR = 3600_000, DAY = 86400_000
const tune = (o: Partial<Prefs['tune']> = {}): Prefs['tune'] => ({ ...DEFAULT_TUNE, ...o })

describe('lastSlot', () => {
  it('weekly: slot exactly now counts; one minute before goes back a week', () => {
    expect(lastSlot(at(1, 5, 10, 0), 1, 10)).toEqual(at(1, 5, 10))
    expect(lastSlot(at(1, 5, 9, 59), 1, 10)).toEqual(at(12, 29, 10, 0, 2025))
    expect(lastSlot(at(1, 5, 10, 1), 1, 10)).toEqual(at(1, 5, 10))
  })
  it('week boundary: Sunday still belongs to the previous Monday slot', () => {
    expect(lastSlot(at(1, 4, 23, 59), 1, 10)).toEqual(at(12, 29, 10, 0, 2025))
    expect(lastSlot(at(1, 6, 0, 0), 1, 10)).toEqual(at(1, 5, 10))
    // Sunday slot (day 0) on a Sunday
    expect(lastSlot(at(1, 4, 12), 0, 10)).toEqual(at(1, 4, 10))
  })
})

describe('dueWeekly', () => {
  const t = tune()
  it('not due when mode is not weekly', () => {
    expect(dueWeekly(at(1, 5, 10, 30), tune({ mode: 'manual' }), null)).toBe(false)
    expect(dueWeekly(at(1, 5, 10, 30), tune({ mode: 'on-error' }), null)).toBe(false)
  })
  it('just after the slot with a run last week → due; just before → not due', () => {
    const last = at(12, 29, 10, 5, 2025).toISOString()
    expect(dueWeekly(at(1, 5, 10, 1), t, last)).toBe(true)
    expect(dueWeekly(at(1, 5, 9, 59), t, last)).toBe(false)
  })
  it('already ran after this slot → not due', () => {
    expect(dueWeekly(at(1, 7, 12), t, at(1, 5, 10, 2).toISOString())).toBe(false)
  })
  it('app closed during the slot: fires once when reopened days later', () => {
    const last = at(12, 29, 10, 1, 2025).toISOString()
    expect(dueWeekly(at(1, 8, 15), t, last)).toBe(true)
    expect(dueWeekly(at(1, 8, 15), t, at(1, 8, 15).toISOString())).toBe(false)
  })
  it('first install: only within 6 h after the slot', () => {
    expect(dueWeekly(at(1, 5, 15, 59), t, null)).toBe(true)
    expect(dueWeekly(at(1, 5, 16, 0), t, null)).toBe(true)
    expect(dueWeekly(at(1, 5, 16, 1), t, null)).toBe(false)
    expect(dueWeekly(at(1, 7, 12), t, null)).toBe(false)
  })
  it('garbage last-run string is treated as no last run', () => {
    expect(dueWeekly(at(1, 7, 12), t, 'not-a-date')).toBe(false)
    expect(dueWeekly(at(1, 5, 11), t, 'not-a-date')).toBe(true)
  })
})

describe('dueOnError', () => {
  const t = tune({ mode: 'on-error' })
  const now = at(1, 20, 12)
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString()
  it('other modes → none', () => {
    expect(dueOnError(now, tune({ mode: 'weekly' }), [{ agent: 'rook', ts: ago(HOUR) }], {})).toEqual([])
    expect(dueOnError(now, tune({ mode: 'manual' }), [{ agent: 'rook', ts: ago(HOUR) }], {})).toEqual([])
  })
  it('recent failure of an agent never tuned → due', () => {
    expect(dueOnError(now, t, [{ agent: 'rook', ts: ago(HOUR) }], {})).toEqual(['rook'])
  })
  it('old failures (>7 days) are ignored even when never tuned', () => {
    expect(dueOnError(now, t, [{ agent: 'rook', ts: ago(7 * DAY + 1000) }], {})).toEqual([])
    expect(dueOnError(now, t, [{ agent: 'rook', ts: ago(6 * DAY) }], {})).toEqual(['rook'])
  })
  it('failure newer than last run AND last run older than 7 days → due', () => {
    expect(dueOnError(now, t, [{ agent: 'pip', ts: ago(DAY) }], { pip: ago(8 * DAY) })).toEqual(['pip'])
  })
  it('last run within 7 days → rate limited (not due)', () => {
    expect(dueOnError(now, t, [{ agent: 'pip', ts: ago(HOUR) }], { pip: ago(3 * DAY) })).toEqual([])
  })
  it('failure older than last run → not due', () => {
    expect(dueOnError(now, t, [{ agent: 'pip', ts: ago(6 * DAY) }], { pip: ago(5 * DAY) })).toEqual([])
    expect(dueOnError(now, t, [{ agent: 'pip', ts: ago(5 * DAY) }], { pip: ago(4 * DAY) })).toEqual([])
  })
  it('dedupes per agent and tolerates bad timestamps', () => {
    const f = [{ agent: 'a', ts: 'garbage' }, { agent: 'a', ts: ago(HOUR) }, { agent: 'a', ts: ago(2 * HOUR) }, { agent: 'b', ts: ago(HOUR) }]
    expect(dueOnError(now, t, f, {})).toEqual(['a', 'b'])
  })
})

describe('failuresFromEvents', () => {
  const team = ['rook', 'pip']
  const ev = (type: string, agent: string | null | undefined, status: unknown, ts = '2026-01-01T00:00:00Z') =>
    ({ ts, type, agent, payload: status === undefined ? undefined : { status } })
  it('keeps only done events of team members with failure-like status', () => {
    const out = failuresFromEvents([
      ev('done', 'rook', 'failed', 't1'),
      ev('done', 'pip', 'Error', 't2'),
      ev('done', 'pip', 'completed'),
      ev('start', 'rook', 'failed'),
      ev('done', 'stranger', 'failed'),
      ev('done', null, 'failed'),
      ev('done', 'rook', undefined),
      ev('done', 'rook', 42),
    ], team)
    expect(out).toEqual([{ agent: 'rook', ts: 't1' }, { agent: 'pip', ts: 't2' }])
  })
})

describe('state file', () => {
  it('missing / corrupt / array → {}', () => {
    const d = tmp()
    expect(readState(d)).toEqual({})
    for (const s of ['{nope', '[1]', 'null']) { writeFileSync(join(d, 'schedule.json'), s); expect(readState(d)).toEqual({}) }
  })
  it('write is atomic: round-trips, creates dir, leaves no tmp files', async () => {
    const d = join(tmp(), 'a', 'b')
    await writeState(d, { weekly: 'W', onError: { rook: 'X' } })
    expect(readState(d)).toEqual({ weekly: 'W', onError: { rook: 'X' } })
    await writeState(d, { weekly: 'W2' })
    expect(readState(d)).toEqual({ weekly: 'W2' })
    expect(readdirSync(d)).toEqual(['schedule.json'])
  })
})

describe('createSchedule.tick', () => {
  function setup(over: { prefs?: Partial<Prefs>; busy?: boolean; running?: boolean; failures?: { agent: string; ts: string }[]; inject?: (t: string) => Promise<{ injected: boolean }> } = {}) {
    const stateDir = tmp()
    const prefs: Prefs = { lang: 'en', agent: null, onboarded: true, tune: DEFAULT_TUNE, ...over.prefs }
    const inject = vi.fn(over.inject ?? (async () => ({ injected: true })))
    const s = createSchedule({
      stateDir, getPrefs: () => prefs, piBusy: async () => over.busy ?? false, piRunning: async () => over.running ?? true,
      inject, recentFailures: async () => over.failures ?? [],
    })
    return { s, inject, stateDir }
  }
  const dueNow = at(1, 5, 10, 30) // Monday, 30 min after the default weekly slot

  it('weekly due → injects weekly prompt and records state', async () => {
    const { s, inject, stateDir } = setup()
    await s.tick(dueNow)
    expect(inject).toHaveBeenCalledTimes(1)
    expect(inject).toHaveBeenCalledWith(WEEKLY_PROMPT)
    expect(readState(stateDir).weekly).toBe(dueNow.toISOString())
    await s.tick(new Date(dueNow.getTime() + 60_000)) // same slot → no second run
    expect(inject).toHaveBeenCalledTimes(1)
  })
  it('manual mode → nothing, state untouched', async () => {
    const { s, inject, stateDir } = setup({ prefs: { tune: tune({ mode: 'manual' }) } })
    await s.tick(dueNow)
    expect(inject).not.toHaveBeenCalled()
    expect(readdirSync(stateDir)).toEqual([])
  })
  it('Pi busy → skipped; Pi not running → skipped; later tick still fires', async () => {
    const busy = setup({ busy: true }); await busy.s.tick(dueNow)
    expect(busy.inject).not.toHaveBeenCalled(); expect(readdirSync(busy.stateDir)).toEqual([])
    const off = setup({ running: false }); await off.s.tick(dueNow)
    expect(off.inject).not.toHaveBeenCalled()
  })
  it('inject returning injected:false does not record state, so next tick retries', async () => {
    let ok = false
    const { s, inject, stateDir } = setup({ inject: async () => ({ injected: ok }) })
    await s.tick(dueNow)
    expect(inject).toHaveBeenCalledTimes(1)
    expect(readdirSync(stateDir)).toEqual([])
    ok = true
    await s.tick(new Date(dueNow.getTime() + 60_000))
    expect(inject).toHaveBeenCalledTimes(2)
    expect(readState(stateDir).weekly).toBeTruthy()
  })
  it('inject throwing is swallowed (no state, no crash)', async () => {
    const { s, stateDir } = setup({ inject: async () => { throw new Error('boom') } })
    await expect(s.tick(dueNow)).resolves.toBeUndefined()
    expect(readdirSync(stateDir)).toEqual([])
  })
  it('on-error: injects for the failing agent only, records per-agent, rate-limits', async () => {
    const now = at(1, 20, 12)
    const failures = [{ agent: 'rook', ts: new Date(now.getTime() - HOUR).toISOString() }]
    const { s, inject, stateDir } = setup({ prefs: { tune: tune({ mode: 'on-error' }) }, failures })
    await s.tick(now)
    expect(inject).toHaveBeenCalledWith(onErrorPrompt('rook'))
    expect(readState(stateDir).onError).toEqual({ rook: now.toISOString() })
    expect(readState(stateDir).weekly).toBeUndefined()
    await s.tick(new Date(now.getTime() + 60_000))
    expect(inject).toHaveBeenCalledTimes(1)
  })
  it('on-error mode with no failures never injects weekly', async () => {
    const { s, inject } = setup({ prefs: { tune: tune({ mode: 'on-error' }) } })
    await s.tick(dueNow)
    expect(inject).not.toHaveBeenCalled()
  })
  it('priority: on-error mode injects the failing agent and never the weekly prompt', async () => {
    const now = at(1, 5, 11, 20)
    const failures = [{ agent: 'pip', ts: new Date(now.getTime() - HOUR).toISOString() }]
    const { s, inject } = setup({ prefs: { tune: tune({ mode: 'on-error' }) }, failures })
    await s.tick(now)
    expect(inject).toHaveBeenCalledTimes(1)
    expect(inject).toHaveBeenCalledWith(onErrorPrompt('pip'))
    await s.tick(new Date(now.getTime() + 60_000))
    expect(inject).toHaveBeenCalledTimes(1)
    expect(inject).not.toHaveBeenCalledWith(WEEKLY_PROMPT)
  })
  it('old failures are ignored in on-error mode', async () => {
    const now = at(1, 20, 12)
    const { s, inject } = setup({ prefs: { tune: tune({ mode: 'on-error' }) }, failures: [{ agent: 'rook', ts: new Date(now.getTime() - 9 * DAY).toISOString() }] })
    await s.tick(now)
    expect(inject).not.toHaveBeenCalled()
  })
  it('first-install weekly outside the 6 h window does not fire', async () => {
    const { s, inject } = setup()
    await s.tick(at(1, 7, 12))
    expect(inject).not.toHaveBeenCalled()
  })
  it('state file content is plain JSON on disk', async () => {
    const { s, stateDir } = setup()
    await s.tick(dueNow)
    expect(JSON.parse(readFileSync(join(stateDir, 'schedule.json'), 'utf8'))).toEqual({ weekly: dueNow.toISOString() })
  })
})
