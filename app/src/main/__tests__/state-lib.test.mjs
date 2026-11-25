// Tests for iris-hq/hooks/state-lib.mjs
// Place at: iris-hq/app/src/main/__tests__/state-lib.test.mjs
// Run:      cd iris-hq/app && npx vitest run src/main/__tests__/state-lib.test.mjs
//
// Convention: tests named "KNOWN ISSUE: ..." use it.fails(). They describe the
// DESIRED behaviour and currently fail, so they show as passing (expected fail).
// When the issue is fixed they start failing: then change it.fails -> it.
// Some tests are deliberately slow (lock timeout 10s, sharing-violation deadline 10s).

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, writeFile, readFile, readdir, mkdir, utimes, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execFile, execFileSync } from 'node:child_process'
import { writeFileSync, rmSync } from 'node:fs'
import { promisify } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  readJson, writeJson, withFileLock, lockedUpdateJson, retrySharingViolation, appendEvent, redact,
} from '../../../../hooks/state-lib.mjs'

const run = promisify(execFile)

// Can we make a file undeletable (unlink -> EPERM)? Only on Linux as root with chattr.
const canMakeUndeletable = (() => {
  if (process.platform !== 'linux') return false
  try {
    const p = join(tmpdir(), `chattr-probe-${process.pid}`)
    writeFileSync(p, '')
    execFileSync('chattr', ['+i', p]); execFileSync('chattr', ['-i', p]); rmSync(p)
    return true
  } catch { return false }
})()
const here = dirname(fileURLToPath(import.meta.url))
const stateLibPath = resolve(here, '../../../../hooks/state-lib.mjs')

let dir
beforeEach(async () => { dir = await realpath(await mkdtemp(join(tmpdir(), 'statelib-'))) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

const sharing = (code = 'EBUSY') => Object.assign(new Error(code), { code })
const leftovers = async d => (await readdir(d)).filter(n => n.includes('.tmp-') || n.endsWith('.lock'))

// ─────────────────────────────────────────────────────────────── readJson
describe('readJson', () => {
  it('returns parsed content of a valid file immediately', async () => {
    const f = join(dir, 'a.json')
    await writeFile(f, '{"x":1}')
    const t = performance.now()
    expect(await readJson(f, null)).toEqual({ x: 1 })
    expect(performance.now() - t).toBeLessThan(50)
  })

  it('missing file: returns the fallback immediately (no ENOENT retries; writers are atomic)', async () => {
    const t = performance.now()
    expect(await readJson(join(dir, 'nope.json'), { fb: true })).toEqual({ fb: true })
    const ms = performance.now() - t
    console.log(`readJson(missing) total wait: ${ms.toFixed(0)}ms`)
    expect(ms).toBeLessThan(100)
  })

  it('corrupt JSON: retries, then returns fallback (~500ms)', async () => {
    const f = join(dir, 'bad.json')
    await writeFile(f, '{"x":')
    const t = performance.now()
    expect(await readJson(f, 'FALLBACK')).toBe('FALLBACK')
    expect(performance.now() - t).toBeGreaterThanOrEqual(480)
  })

  it('file being written during read: a retry picks up the completed content', async () => {
    const f = join(dir, 'partial.json')
    await writeFile(f, '{"x":')
    setTimeout(() => { writeFile(f, '{"x":42}') }, 120)
    const t = performance.now()
    expect(await readJson(f, null)).toEqual({ x: 42 })
    const ms = performance.now() - t
    console.log(`readJson(partial->complete) resolved after ${ms.toFixed(0)}ms`)
    expect(ms).toBeGreaterThanOrEqual(120)
    expect(ms).toBeLessThan(480)
  })

  it('non-retryable error (path is a directory) is thrown immediately', async () => {
    const t = performance.now()
    await expect(readJson(dir, null)).rejects.toMatchObject({ code: 'EISDIR' })
    expect(performance.now() - t).toBeLessThan(100)
  })
})

// ───────────────────────────────────────────────── retrySharingViolation
describe('retrySharingViolation', () => {
  it('returns at once when the action succeeds', async () => {
    let calls = 0
    expect(await retrySharingViolation(async () => { calls++; return 'ok' })).toBe('ok')
    expect(calls).toBe(1)
  })

  it('non-sharing errors are thrown immediately, without retry', async () => {
    let calls = 0
    await expect(retrySharingViolation(async () => { calls++; throw sharing('ENOENT') })).rejects.toMatchObject({ code: 'ENOENT' })
    expect(calls).toBe(1)
  })

  it.each(['EPERM', 'EACCES', 'EBUSY'])('%s is retried', async code => {
    let calls = 0
    expect(await retrySharingViolation(async () => { if (++calls < 2) throw sharing(code); return calls })).toBe(2)
  })

  it('delays double from 100ms and cap at 2000ms (measured)', async () => {
    const stamps = []
    const fails = 6
    await retrySharingViolation(async () => {
      stamps.push(performance.now())
      if (stamps.length <= fails) throw sharing('EBUSY')
      return 'done'
    })
    const gaps = stamps.slice(1).map((s, i) => Math.round(s - stamps[i]))
    console.log('retrySharingViolation measured gaps (ms):', gaps.join(', '))
    const expected = [100, 200, 400, 800, 1600, 2000]
    gaps.forEach((g, i) => {
      expect(g).toBeGreaterThanOrEqual(expected[i] - 5)
      expect(g).toBeLessThan(expected[i] + 120)
    })
  }, 15000)

  it('persistent sharing violation gives up after the 10s deadline (+ at most one last wait)', async () => {
    let calls = 0
    const t = performance.now()
    await expect(retrySharingViolation(async function persistentBusy() { calls++; throw sharing('EBUSY') }))
      .rejects.toThrow(/Timed out after 10s retrying sharing violation for persistentBusy/)
    const ms = performance.now() - t
    console.log(`gave up after ${ms.toFixed(0)}ms and ${calls} attempts`)
    expect(ms).toBeGreaterThanOrEqual(10000)
    expect(ms).toBeLessThan(12500)
  }, 20000)
})

// ─────────────────────────────────────────────────────────────── writeJson
describe('writeJson', () => {
  it('creates parent dirs, writes pretty JSON with trailing newline, leaves no tmp files', async () => {
    const f = join(dir, 'deep', 'er', 'x.json')
    await writeJson(f, { a: 1 })
    expect(await readFile(f, 'utf8')).toBe('{\n  "a": 1\n}\n')
    expect(await leftovers(dirname(f))).toEqual([])
  })

  it('redacts secrets before writing', async () => {
    const f = join(dir, 's.json')
    await writeJson(f, { token: 'abc', note: 'key is sk-abcdefgh12345', nested: { password: 'p' } })
    const out = JSON.parse(await readFile(f, 'utf8'))
    expect(out).toEqual({ token: '[REDACTED]', note: 'key is [REDACTED]', nested: { password: '[REDACTED]' } })
  })

  it('failure AFTER the tmp file is created (rename onto a directory) leaves no tmp file behind', async () => {
    const target = join(dir, 'target.json')
    await mkdir(target) // rename(tmp, target) fails: EISDIR on Linux, EPERM on Windows (EPERM is retried ~10s first)
    await expect(writeJson(target, { a: 1 })).rejects.toThrow()
    expect(await leftovers(dir)).toEqual([])
  }, 30000)

  it('failure BEFORE the tmp file (unserialisable data) rejects and writes nothing', async () => {
    const f = join(dir, 'big.json')
    await expect(writeJson(f, { n: 10n })).rejects.toThrow(TypeError)
    expect(await readdir(dir)).toEqual([])
  })

  it.fails('KNOWN ISSUE: redact() also blanks 40-hex strings such as git commit SHAs', () => {
    const sha = 'c314e68a3935a5bb8e398681790ff13efb99432f'
    expect(redact(`commit ${sha}`)).toBe(`commit ${sha}`)
  })
})

// ─────────────────────────────────────────────────────────── withFileLock
describe('withFileLock', () => {
  it('mutual exclusion: 20 concurrent callers in one process never overlap', async () => {
    const f = join(dir, 'm.json')
    let inside = 0, max = 0
    await Promise.all(Array.from({ length: 20 }, () => withFileLock(f, async () => {
      inside++; max = Math.max(max, inside); await sleep(5); inside--
    })))
    expect(max).toBe(1)
    expect(await leftovers(dir)).toEqual([])
  }, 20000)

  it('releases the lock when fn throws, and propagates the error', async () => {
    const f = join(dir, 'e.json')
    await expect(withFileLock(f, async () => { throw new Error('boom') })).rejects.toThrow('boom')
    expect(await leftovers(dir)).toEqual([])
    expect(await withFileLock(f, async () => 'again')).toBe('again')
  })

  it('stale lock (mtime older than 10s) is broken and acquired quickly', async () => {
    const f = join(dir, 's.json')
    const lock = `${f}.lock`
    await writeFile(lock, '')
    const old = new Date(Date.now() - 11000)
    await utimes(lock, old, old)
    const t = performance.now()
    expect(await withFileLock(f, async () => 'got it')).toBe('got it')
    expect(performance.now() - t).toBeLessThan(500)
    expect(await leftovers(dir)).toEqual([])
  })

  it('fresh lock held by someone else: waits, then times out after ~10s and leaves the foreign lock alone', async () => {
    const f = join(dir, 'f.json')
    const lock = `${f}.lock`
    await writeFile(lock, 'held-by-other')
    // keep it "fresh" while we wait, the way a live holder would look
    const keepFresh = setInterval(() => { const n = new Date(); utimes(lock, n, n).catch(() => {}) }, 2000)
    const t = performance.now()
    try {
      await expect(withFileLock(f, async () => 'never')).rejects.toThrow(/Timed out acquiring lock .* after 10000ms/)
    } finally { clearInterval(keepFresh) }
    const ms = performance.now() - t
    console.log(`fresh lock: timed out after ${ms.toFixed(0)}ms`)
    expect(ms).toBeGreaterThanOrEqual(9900)
    expect(ms).toBeLessThan(11500)
    expect(await readFile(lock, 'utf8')).toBe('held-by-other')
  }, 25000)

  it('DESIGN LIMIT: a lock whose mtime is older than 10s (holder hung, no heartbeat) is treated as stale', async () => {
    const f = join(dir, 'long.json')
    const lock = `${f}.lock`
    let inside = 0, max = 0
    const slow = withFileLock(f, async () => {
      inside++; max = Math.max(max, inside)
      const old = new Date(Date.now() - 11000)
      await utimes(lock, old, old) // simulate: this holder has been running for 11s
      await sleep(300)
      inside--
    })
    await sleep(50)
    const fast = withFileLock(f, async () => { inside++; max = Math.max(max, inside); await sleep(10); inside-- })
    await Promise.allSettled([slow, fast])
    console.log(`max concurrent holders when a holder exceeds 10s: ${max}`)
    expect(max).toBe(2) // backdated mtime simulates a dead holder; live holders refresh it (next test)
  })

  it('FIXED: a live holder running longer than 10s keeps exclusivity (heartbeat refreshes the lock)', async () => {
    const f = join(dir, 'really-long.json')
    let inside = 0, max = 0
    const slow = withFileLock(f, async () => { inside++; max = Math.max(max, inside); await sleep(12000); inside-- })
    await sleep(50)
    const fast = withFileLock(f, async () => { inside++; max = Math.max(max, inside); await sleep(10); inside-- })
    const results = await Promise.allSettled([slow, fast])
    expect(max).toBe(1)
    expect(results[0].status).toBe('fulfilled')
    expect(results[1].status).toBe('rejected') // waited 10s for a live lock, then timed out
  }, 30000)

  it('FIXED: several PROCESSES waiting on one stale lock can all break it and hold it at the same time', async () => {
    // Race: A stats the stale lock, B stats it too; A unlinks + creates a fresh lock;
    // B then unlinks A's FRESH lock and creates its own -> A and B both "hold" it.
    const holder = join(dir, 'holder.mjs')
    await writeFile(holder, `
      import { withFileLock } from ${JSON.stringify(pathToFileURL(stateLibPath).href)}
      import { appendFileSync } from 'node:fs'
      import { setTimeout as sleep } from 'node:timers/promises'
      const [file, log, startAt] = process.argv.slice(2)
      while (Date.now() < Number(startAt)) await sleep(1)
      await withFileLock(file, async () => {
        appendFileSync(log, 'in ' + (performance.timeOrigin + performance.now()) + '\\n')
        await sleep(150)
        appendFileSync(log, 'out ' + (performance.timeOrigin + performance.now()) + '\\n')
      })
    `)
    let worst = 0
    for (let round = 0; round < 8 && worst < 2; round++) {
      const f = join(dir, `race-${round}.json`), lock = `${f}.lock`, log = join(dir, `race-${round}.log`)
      await writeFile(lock, '')
      const old = new Date(Date.now() - 11000)
      await utimes(lock, old, old)
      await writeFile(log, '')
      const startAt = Date.now() + 500 // all processes start at the same moment
      await Promise.allSettled(Array.from({ length: 8 }, () => run(process.execPath, [holder, f, log, String(startAt)], { timeout: 30000 })))
      const events = (await readFile(log, 'utf8')).trim().split('\n').map(l => l.split(' ')).map(([k, t]) => ({ k, t: Number(t) })).sort((a, b) => a.t - b.t)
      let inside = 0
      for (const e of events) { inside += e.k === 'in' ? 1 : -1; worst = Math.max(worst, inside) }
    }
    console.log(`stale-lock race across 8 processes: worst concurrent holders = ${worst}`)
    expect(worst).toBe(1)
  }, 90000)
})

describe.runIf(canMakeUndeletable)('withFileLock with an undeletable stale lock (Linux + root only)', () => {
  it('FIXED: if a stale lock cannot be deleted (EPERM), withFileLock spins forever instead of timing out', async () => {
    // The stale branch swallows EPERM and `continue`s without any delay or timeout check.
    const f = join(dir, 'stuck.json'), lock = `${f}.lock`
    await writeFile(lock, '')
    const old = new Date(Date.now() - 11000)
    await utimes(lock, old, old)
    execFileSync('chattr', ['+i', lock])
    const cpu0 = process.cpuUsage()
    try {
      const outcome = await Promise.race([
        withFileLock(f, async () => 'acquired').then(() => 'resolved', () => 'rejected'),
        sleep(12000).then(() => 'still spinning after 12s'),
      ])
      const cpu = process.cpuUsage(cpu0)
      console.log(`undeletable stale lock: ${outcome}; CPU used ${((cpu.user + cpu.system) / 1e6).toFixed(1)}s`)
      expect(outcome).toBe('rejected') // desired: a timeout error, like the fresh-lock case
    } finally {
      execFileSync('chattr', ['-i', lock]) // lets the spinning call finish
    }
  }, 30000)
})

// ─────────────────────────────────────────────────────── lockedUpdateJson
describe('lockedUpdateJson', () => {
  it('100 concurrent in-process increments: none lost, valid JSON, no tmp/lock leftovers', async () => {
    const f = join(dir, 'count.json')
    await writeJson(f, { n: 0 })
    await Promise.all(Array.from({ length: 100 }, () => lockedUpdateJson(f, o => ({ n: o.n + 1 }))))
    expect(JSON.parse(await readFile(f, 'utf8'))).toEqual({ n: 100 })
    expect(await leftovers(dir)).toEqual([])
  }, 30000)

  it('3 separate processes x 20 increments on the same file: none lost (real cross-process file lock)', async () => {
    const f = join(dir, 'xproc.json')
    await writeJson(f, { n: 0 })
    const worker = join(dir, 'worker.mjs')
    await writeFile(worker, `
      import { lockedUpdateJson } from ${JSON.stringify(pathToFileURL(stateLibPath).href)}
      const [file, times] = process.argv.slice(2)
      for (let i = 0; i < Number(times); i++) await lockedUpdateJson(file, o => ({ n: o.n + 1 }))
    `)
    const t = performance.now()
    await Promise.all([1, 2, 3].map(() => run(process.execPath, [worker, f, '20'], { timeout: 60000 })))
    console.log(`cross-process: 60 updates in ${(performance.now() - t).toFixed(0)}ms`)
    expect(JSON.parse(await readFile(f, 'utf8'))).toEqual({ n: 60 })
    expect(await leftovers(dir)).toEqual([])
  }, 90000)

  it('update returning undefined does not write', async () => {
    const f = join(dir, 'u.json')
    await writeFile(f, '{"keep":true}')
    const result = await lockedUpdateJson(f, () => undefined)
    expect(result).toEqual({ keep: true })
    expect(await readFile(f, 'utf8')).toBe('{"keep":true}')
  })

  it('missing file: update is applied to the fallback', async () => {
    const f = join(dir, 'new.json')
    const t = performance.now()
    await lockedUpdateJson(f, o => ({ ...o, added: 1 }), { base: true })
    console.log(`first write to a missing file took ${(performance.now() - t).toFixed(0)}ms`)
    expect(JSON.parse(await readFile(f, 'utf8'))).toEqual({ base: true, added: 1 })
  })

  it('a throwing update rejects, releases the lock, causes no unhandled rejection, and the next update works', async () => {
    const f = join(dir, 't.json')
    await writeJson(f, { n: 0 })
    const unhandled = []
    const onUnhandled = r => unhandled.push(r)
    process.on('unhandledRejection', onUnhandled)
    try {
      await expect(lockedUpdateJson(f, () => { throw new Error('bad update') })).rejects.toThrow('bad update')
      await lockedUpdateJson(f, o => ({ n: o.n + 1 }))
      await sleep(50)
    } finally { process.off('unhandledRejection', onUnhandled) }
    expect(unhandled).toEqual([])
    expect(JSON.parse(await readFile(f, 'utf8'))).toEqual({ n: 1 })
    expect(await leftovers(dir)).toEqual([])
  })

  it('FIXED: a corrupt state file is silently replaced (data loss) instead of raising an error', async () => {
    const f = join(dir, 'corrupt.json')
    await writeFile(f, '{"projects":[{"slug":"example-project"}],"trunc') // e.g. after a crash / disk full
    await expect(lockedUpdateJson(f, o => ({ ...o, touched: true }), { projects: [] })).rejects.toThrow()
  })
})

// ───────────────────────────────────────────────────────────── appendEvent
describe('appendEvent', () => {
  it('50 concurrent appends produce 50 valid NDJSON lines, redacted', async () => {
    const f = join(dir, 'events', '2026-11-22.ndjson')
    await Promise.all(Array.from({ length: 50 }, (_, i) => appendEvent(f, { i, password: 'x' })))
    const lines = (await readFile(f, 'utf8')).trim().split('\n')
    expect(lines).toHaveLength(50)
    const rows = lines.map(l => JSON.parse(l))
    expect(new Set(rows.map(r => r.i)).size).toBe(50)
    expect(rows.every(r => r.password === '[REDACTED]')).toBe(true)
  }, 20000)
})
