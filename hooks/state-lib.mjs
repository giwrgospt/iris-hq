import { readFile, writeFile, rename, mkdir, open, stat, unlink, appendFile, utimes } from 'node:fs/promises'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

const sensitive = /(?:\b(?:sk-[\w-]{8,}|gh[pousr]_[\w-]{8,}|github_pat_[\w-]{10,}|Bearer\s+[\w.+/=-]{8,})|\b(?:password|passphrase|api[_-]?key|access[_-]?token|secret)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)|\b[A-Fa-f\d]{40,}\b|\b(?=[A-Za-z0-9+/]{44,}={0,2}\b)(?=[A-Za-z0-9+/]*\d)[A-Za-z0-9+/]{44,}={0,2})/giu
export const redact = (v) => typeof v === 'string' ? v.replace(sensitive,'[REDACTED]') : Array.isArray(v) ? v.map(redact) : v && typeof v==='object' ? Object.fromEntries(Object.entries(v).map(([k,x])=>[redact(k),/^(?:token|authorization|password|api[_-]?key|secret)$/i.test(k)?'[REDACTED]':redact(x)])) : v
export const localDay=(d=new Date())=>[d.getFullYear(),d.getMonth()+1,d.getDate()].map((x,i)=>String(x).padStart(i?2:4,'0')).join('-')

// Read JSON. A missing file returns the fallback at once: every writer here uses tmp+rename, so a file is
// never transiently absent, and waiting made each telemetry event take seconds. Only SyntaxError (a partial
// write by a non-atomic writer) is retried. Throws immediately for all other errors. With { strict: true } a file that stays corrupt
// throws instead of returning the fallback (used before writing, so corruption is never overwritten).
export async function readJson(file, fallback, { strict = false } = {}) {
  for (let n = 0; n < 5; n++) {
    try {
      return JSON.parse(await readFile(file, 'utf8'))
    } catch (error) {
      // Retry only if file doesn't exist (ENOENT) or content is incomplete (SyntaxError)
      if (error.code === 'ENOENT') return fallback
      if (error instanceof SyntaxError) {
        if (n < 4) { await delay(50 * (n + 1)); continue } // linear backoff: 50, 100, 150, 200ms
        if (strict && error instanceof SyntaxError) throw new Error(`Corrupt JSON in ${file}; refusing to overwrite it: ${error.message}`)
        continue
      }
      // For all other errors, throw immediately
      throw error
    }
  }
  return fallback
}

// Retry on file sharing violations (EPERM, EACCES, EBUSY) with exponential backoff
// Gives up after 10 seconds if the error persists
export async function retrySharingViolation(action) {
  const deadline = Date.now() + 10000
  let attempt = 0
  while (Date.now() < deadline) {
    try {
      return await action()
    } catch (e) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e
      // Exponential backoff: start at 100ms, double each attempt, jitter +15ms
      const backoff = Math.pow(2, Math.min(attempt, 5)) * 100 + Math.random() * 15
      const wait = Math.min(backoff, 2000) // cap at 2s
      await delay(wait)
      attempt++
    }
  }
  // One final attempt outside the loop
  try {
    return await action()
  } catch (e) {
    if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e
    throw new Error(`Timed out after 10s retrying sharing violation for ${action.name || action}`)
  }
}

export async function writeJson(file, data) {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${randomUUID()}`
  try {
    await writeFile(tmp, JSON.stringify(redact(data), null, 2) + '\n', { encoding: 'utf8', flag: 'wx' })
    await retrySharingViolation(() => rename(tmp, file))
  } finally {
    await unlink(tmp).catch(() => { })
  }
}

const STALE_MS = 10000 // a lock not refreshed for this long is considered abandoned
const HEARTBEAT_MS = 2000 // holders refresh the lock mtime so long critical sections stay exclusive
// On Windows a lock file that is being deleted (or briefly held by AV/indexers) reports EPERM/EACCES/EBUSY
const busy = (e) => ['EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(e?.code)
const isStale = async (path) => { try { return Date.now() - (await stat(path)).mtimeMs > STALE_MS } catch { return false } }

// Break a stale lock without racing other breakers: only the holder of `<lock>.break` may delete it,
// and it re-checks staleness after acquiring, so a fresh lock created meanwhile is never removed.
async function breakStaleLock(lockPath) {
  const breaker = `${lockPath}.break`
  let h
  try { h = await open(breaker, 'wx') } catch (e) {
    if (busy(e) && await isStale(breaker)) await unlink(breaker).catch(() => { }) // breaker crashed mid-break
    return false
  }
  try {
    if (!(await isStale(lockPath))) return false
    await unlink(lockPath)
    return true
  } catch { return false } finally {
    await h.close().catch(() => { })
    await unlink(breaker).catch(() => { })
  }
}

// Acquire an exclusive lock on a file using 'wx' create mode.
// Stale locks (not refreshed for 10s) are broken safely. Throws if not acquired within 10 seconds.
export async function withFileLock(file, fn) {
  await mkdir(dirname(file), { recursive: true })
  const lockPath = `${file}.lock`
  const maxWait = 10000 // 10 seconds max to acquire lock
  const startTime = Date.now()

  let handle
  for (;;) {
    try {
      handle = await open(lockPath, 'wx')
      break // Lock acquired successfully
    } catch (e) {
      if (!busy(e)) throw e
      if (await isStale(lockPath) && await breakStaleLock(lockPath)) continue
      if (Date.now() - startTime >= maxWait) {
        throw new Error(`Timed out acquiring lock for ${file} after ${maxWait}ms`)
      }
      await delay(20 + Math.random() * 30) // 20-50ms with jitter
    }
  }

  const heartbeat = setInterval(() => { const now = new Date(); utimes(lockPath, now, now).catch(() => { }) }, HEARTBEAT_MS)
  heartbeat.unref?.()
  try {
    return await fn()
  } finally {
    clearInterval(heartbeat)
    // Release the lock - best effort, don't disrupt the Pi session
    await handle.close().catch(() => { })
    // Clean up lock file - best effort
    await retrySharingViolation(() => unlink(lockPath)).catch(e => {
      if (e.code !== 'ENOENT') throw e
    })
  }
}

// Chained JSON updates with automatic locking
// Uses a tails map to ensure sequential updates even when called concurrently
const tails = new Map()

export function lockedUpdateJson(file, update, fallback = {}) {
  const previous = tails.get(file) || Promise.resolve()
  const next = previous.catch(() => { }).then(() => withFileLock(file, async () => {
    const old = await readJson(file, fallback, { strict: true })
    const changed = await update(old)
    if (changed !== undefined) await writeJson(file, changed)
    return changed === undefined ? old : changed
  }))
  tails.set(file, next)
  // Clean up the tails entry when the promise settles
  void next.finally(() => {
    if (tails.get(file) === next) tails.delete(file)
  }).catch(() => { }) // Prevent unhandled rejection
  return next
}

// Append an event to a per-day NDJSON file with file locking
export async function appendEvent(file, event) {
  await withFileLock(file, () => appendFile(file, JSON.stringify(redact(event)) + '\n', 'utf8'))
}