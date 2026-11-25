// pushReplay: the per-tab replay buffer that refills the terminal after a tab switch or reload.
// ESC[3J (clear scrollback, sent by Pi on a full redraw) keeps only the latest copy; size trims start at a line start.
// createTerminals wiring, with a fake node-pty: bundled ConPTY (useConptyDll) with fallback, ~1 MB replay.
import { describe, it, expect, vi } from 'vitest'
import { pushReplay, type Replay } from '../terminal'

const h = vi.hoisted(() => ({
  calls: [] as { file: string; opts: Record<string, unknown> }[],
  ptys: [] as { emit: (data: string) => void }[],
  failDll: false,
}))

vi.mock('node-pty', () => ({
  spawn: (file: string, _args: string[], opts: Record<string, unknown>) => {
    h.calls.push({ file, opts })
    if (h.failDll && opts.useConptyDll) throw new Error('Cannot find conpty.dll (test)')
    const listeners: ((data: string) => void)[] = []
    h.ptys.push({ emit: data => listeners.forEach(cb => cb(data)) })
    // Never kill/close these sessions in tests: on Windows that would run taskkill on the fake pid.
    return {
      pid: 4242, cols: 100, rows: 17, process: 'powershell.exe',
      onData: (cb: (data: string) => void) => { listeners.push(cb); return { dispose() {} } },
      onExit: () => ({ dispose() {} }),
      write() {}, resize() {}, kill() {}, pause() {}, resume() {},
    }
  },
}))

const CLEAR = '\x1b[3J'
const CAP = 4096
const fresh = (): Replay => ({ chunks: [], bytes: 0 })
const kept = (r: Replay) => Buffer.concat(r.chunks)
const push = (r: Replay, data: string, cap = CAP) => pushReplay(r, Buffer.from(data), cap)

// Small deterministic PRNG so a failure always reproduces.
function random(seed: number) {
  let x = seed
  return () => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5
    return (x >>> 0) / 2 ** 32
  }
}
// 1-, 2-, 3- and 4-byte UTF-8 characters.
const words = ['Καλημέρα', 'κόσμε', 'χρήστης', 'συνομιλία', 'απάντηση', 'ιστορικό', 'τερματικό', 'ΆΈΉΊΌΎΏ', 'ϊΐϋΰ', 'ώρα', '€', '🙂', '✓', 'Pi', 'ok']
const sentence = (rnd: () => number, n: number) => Array.from({ length: n }, () => words[Math.floor(rnd() * words.length)]).join(' ')
// One Pi-like coloured line, ending in \r\n like real ConPTY output; now and then a Greek window title (OSC).
function line(i: number, rnd: () => number) {
  const title = i % 50 === 0 ? `\x1b]0;Pi — ${sentence(rnd, 2)}\x07` : ''
  return `${title}\x1b[38;5;${i % 256}m${String(i).padStart(5, '0')}\x1b[0m ${sentence(rnd, 2 + Math.floor(rnd() * 12))}\x1b[K\r\n`
}
// Split text into PTY-sized string chunks of whole characters (node-pty hands over utf8 strings).
function chunks(text: string, rnd: () => number, max = 300) {
  const chars = Array.from(text)
  const out: string[] = []
  for (let i = 0; i < chars.length;) {
    const n = 1 + Math.floor(rnd() * max)
    out.push(chars.slice(i, i + n).join(''))
    i += n
  }
  return out
}
type Check = (k: Buffer, total: number, before: number | undefined, at: string) => void
// Pushes the chunks one by one and checks the replay after every push against the full stream.
function feed(parts: string[], cap: number, check: Check) {
  const r = fresh()
  let tail = Buffer.alloc(0) // the last cap + 1 bytes of the full stream
  let total = 0
  parts.forEach((part, i) => {
    const data = Buffer.from(part)
    pushReplay(r, data, cap)
    total += data.length
    tail = Buffer.concat([tail, data])
    if (tail.length > cap + 1) tail = tail.subarray(tail.length - cap - 1)
    const k = kept(r)
    const at = `push #${i}`
    expect(r.bytes, `${at}: bytes matches the chunks`).toBe(k.length)
    expect(r.bytes, `${at}: within the cap`).toBeLessThanOrEqual(cap)
    expect(tail.subarray(tail.length - k.length).equals(k), `${at}: kept is the end of the stream`).toBe(true)
    check(k, total, k.length < total ? tail[tail.length - k.length - 1] : undefined, at)
  })
  return r
}
const brokenUtf8 = (k: Buffer) => k.toString('utf8').includes('\uFFFD')

describe('pushReplay: below the cap', () => {
  it('keeps every byte while the stream fits (up to exactly the cap)', () => {
    const rnd = random(1)
    let text = ''
    for (let i = 1; ; i++) {
      const next = line(i, rnd)
      if (Buffer.byteLength(text + next) > CAP) break
      text += next
    }
    text += 'x'.repeat(CAP - Buffer.byteLength(text))
    const r = feed(chunks(text, rnd, 40), CAP, (k, total, _before, at) => expect(k.length, at).toBe(total))
    expect(kept(r).equals(Buffer.from(text))).toBe(true)
    expect(r.bytes).toBe(CAP)
  })
})

describe('pushReplay: ESC[3J keeps only the latest redraw', () => {
  it('drops everything before ESC[3J and keeps the sequence itself', () => {
    const r = fresh()
    push(r, 'Παλιά γραμμή 1\r\nΠαλιά γραμμή 2\r\n')
    push(r, `τέλος${CLEAR}\x1b[2J\x1b[HC00001 Γειά σου\r\n`)
    expect(kept(r).toString()).toBe(`${CLEAR}\x1b[2J\x1b[HC00001 Γειά σου\r\n`)
    push(r, 'C00002 κόσμε\r\n')
    expect(kept(r).toString()).toBe(`${CLEAR}\x1b[2J\x1b[HC00001 Γειά σου\r\nC00002 κόσμε\r\n`)
    expect(r.bytes).toBe(kept(r).length)
  })

  it('keeps only from the last of several ESC[3J (same chunk, later chunks, chunk end)', () => {
    const r = fresh()
    push(r, `α${CLEAR}β${CLEAR}γ`)
    expect(kept(r).toString()).toBe(`${CLEAR}γ`)
    push(r, `δ${CLEAR}ε`)
    push(r, 'ζ\r\n')
    expect(kept(r).toString()).toBe(`${CLEAR}εζ\r\n`)
    push(r, `η${CLEAR}`)
    expect(kept(r).toString()).toBe(CLEAR)
    push(r, 'θ')
    expect(kept(r).toString()).toBe(`${CLEAR}θ`)
    expect(r.bytes).toBe(kept(r).length)
  })

  it.each([1, 2, 3])('finds ESC[3J split across two chunks (%i byte(s) in the first)', k => {
    const r = fresh()
    push(r, 'Παλιά συνομιλία\r\n'.repeat(20))
    push(r, `τέλος ${CLEAR.slice(0, k)}`)
    push(r, `${CLEAR.slice(k)}C00001 νέα αρχή\r\n`)
    expect(kept(r).toString()).toBe(`${CLEAR}C00001 νέα αρχή\r\n`)
    expect(r.bytes).toBe(kept(r).length)
  })

  it('finds a split ESC[3J when the first chunk is only "ESC[" and after an earlier ESC[3J', () => {
    const r = fresh()
    push(r, 'Παλιά\r\n')
    push(r, '\x1b[')
    push(r, '3JC00001\r\n')
    expect(kept(r).toString()).toBe(`${CLEAR}C00001\r\n`)
    push(r, `ένα${CLEAR}δύο\x1b[`)
    push(r, '3Jτρία\r\n')
    expect(kept(r).toString()).toBe(`${CLEAR}τρία\r\n`)
    expect(r.bytes).toBe(kept(r).length)
  })

  it('does not drop anything for look-alikes split across chunks (ESC[2J, ESC[31m)', () => {
    const r = fresh()
    const parts = ['Κράτα\r\n', 'x\x1b[', '2Jy', 'z\x1b[3', '1mκόκκινο\x1b[0m\r\n', '3J χωρίς ESC\r\n']
    for (const p of parts) push(r, p)
    expect(kept(r).toString()).toBe(parts.join(''))
    expect(r.bytes).toBe(kept(r).length)
  })
})

describe('pushReplay: size cap', () => {
  it('stays within the cap after every push and trims at a line start (4000 Greek ANSI lines)', () => {
    const rnd = random(7)
    let text = ''
    for (let i = 1; i <= 4000; i++) text += line(i, rnd)
    let trimmed = 0
    feed(chunks(text, rnd), CAP, (k, total, before, at) => {
      if (total <= CAP) return expect(k.length, at).toBe(total)
      trimmed++
      expect(before, `${at}: kept starts right after a \\n`).toBe(0x0a)
      expect(brokenUtf8(k), `${at}: Greek text is not split`).toBe(false)
      expect(k.length, `${at}: keeps a useful part of the cap`).toBeGreaterThanOrEqual(CAP / 4)
    })
    expect(trimmed).toBeGreaterThan(1000)
  })

  it('trims one oversized push at a line start too', () => {
    const rnd = random(11)
    let text = ''
    for (let i = 1; i <= 300; i++) text += line(i, rnd)
    const full = Buffer.from(text)
    expect(full.length).toBeGreaterThan(4 * CAP)
    const r = fresh()
    pushReplay(r, full, CAP)
    const k = kept(r)
    expect(r.bytes).toBe(k.length)
    expect(k.length).toBeLessThanOrEqual(CAP)
    expect(k.length).toBeGreaterThanOrEqual(CAP / 4)
    expect(full.subarray(full.length - k.length).equals(k)).toBe(true)
    expect(full[full.length - k.length - 1]).toBe(0x0a)
    expect(brokenUtf8(k)).toBe(false)
  })

  it('one huge line with no \\n: never starts inside a UTF-8 character', () => {
    const rnd = random(5)
    const text = sentence(rnd, 20000)
    expect(text.includes('\n')).toBe(false)
    feed(chunks(text, rnd), CAP, (k, total, _before, at) => {
      if (total <= CAP) return expect(k.length, at).toBe(total)
      expect(k.length, `${at}: keeps a useful part of the cap`).toBeGreaterThanOrEqual(CAP / 4)
      expect(k[0] >= 0x80 && k[0] <= 0xbf, `${at}: first byte 0x${k[0]?.toString(16)} is a UTF-8 continuation byte`).toBe(false)
      expect(brokenUtf8(k), at).toBe(false)
    })
    for (const shift of ['', 'x', 'xy', 'xyz']) {
      const full = Buffer.from(shift + text)
      const r = fresh()
      pushReplay(r, full, CAP)
      const k = kept(r)
      expect(r.bytes).toBe(k.length)
      expect(k.length).toBeLessThanOrEqual(CAP)
      expect(k.length).toBeGreaterThanOrEqual(CAP / 4)
      expect(full.subarray(full.length - k.length).equals(k)).toBe(true)
      expect(k[0] >= 0x80 && k[0] <= 0xbf, `shift "${shift}": starts inside a character`).toBe(false)
      expect(brokenUtf8(k)).toBe(false)
    }
  })
})

describe('createTerminals wiring (fake node-pty)', () => {
  // A fresh terminal.ts per test, so a remembered "bundled ConPTY failed" cannot leak between tests.
  async function terminals(send: (value: { sid: string; data: string }) => void = () => {}) {
    vi.resetModules()
    h.calls.length = 0
    const { createTerminals } = await import('../terminal')
    return createTerminals('C:/fake/root', 'C:/fake/state', send, () => {})
  }
  const lastPty = () => h.ptys[h.ptys.length - 1]

  it.runIf(process.platform === 'win32')('spawns the shell with the bundled ConPTY (useConptyDll) on Windows', async () => {
    const t = await terminals()
    expect(t.attach('a').pid).toBe(4242)
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0].opts.useConptyDll).toBe(true)
  })

  it.runIf(process.platform === 'win32')('falls back to the inbox ConPTY when the bundled one fails to start', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.failDll = true
    try {
      const t = await terminals()
      expect(t.attach('a').pid).toBe(4242)
      expect(h.calls.map(c => c.opts.useConptyDll === true)).toEqual([true, false])
    } finally {
      h.failDll = false
      warn.mockRestore()
      error.mockRestore()
    }
  })

  it('keeps about 1 MB of output for replay, starting at a line start (production cap)', async () => {
    const t = await terminals()
    t.attach('a')
    const pty = lastPty()
    const rnd = random(3)
    let total = 0
    for (let i = 1; total < 3 * 1024 * 1024;) {
      let s = ''
      for (let j = 0; j < 40; j++) s += line(i++, rnd)
      pty.emit(s)
      total += Buffer.byteLength(s)
    }
    const buffer = t.attach('a').buffer
    const bytes = Buffer.byteLength(buffer)
    expect(bytes).toBeLessThanOrEqual(1024 * 1024)
    expect(bytes).toBeGreaterThan(960 * 1024)
    expect(buffer.includes('\uFFFD')).toBe(false)
    expect(/^(?:\x1b\]0;[^\x07]*\x07)?\x1b\[38;5;\d+m\d{5,}\x1b\[0m /.test(buffer)).toBe(true)
  })

  it('a clear-scrollback (ESC[3J) from the shell resets the replay; live data is forwarded unchanged', async () => {
    const sent: string[] = []
    const t = await terminals(v => sent.push(v.data))
    t.attach('a')
    const pty = lastPty()
    const rnd = random(9)
    const parts = [line(1, rnd).repeat(50), `τέλος${CLEAR}\x1b[2J\x1b[H`, 'C00001 Γειά σου\r\n']
    for (const p of parts) pty.emit(p)
    expect(sent).toEqual(parts)
    expect(t.attach('a').buffer).toBe(`${CLEAR}\x1b[2J\x1b[HC00001 Γειά σου\r\n`)
  })

  it('clear() empties the replay and it keeps working afterwards', async () => {
    const t = await terminals()
    t.attach('a')
    const pty = lastPty()
    pty.emit('Παλιά γραμμή\r\n')
    t.clear('a')
    expect(t.attach('a').buffer).toBe('')
    pty.emit('Νέα γραμμή\r\n')
    expect(t.attach('a').buffer).toBe('Νέα γραμμή\r\n')
  })
})
