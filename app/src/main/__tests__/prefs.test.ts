import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultPrefs, readPrefs, writePrefs } from '../prefs'
import { cleanPrefsPatch, DEFAULT_TUNE } from '../../contracts'

const dirs: string[] = []
const T = { tune: DEFAULT_TUNE }
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'prefs-')); dirs.push(d); return d }
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

describe('defaultPrefs', () => {
  it('new install follows locale', () => {
    const d = tmp()
    expect(defaultPrefs(d, 'el-GR')).toEqual({ lang: 'el', agent: null, onboarded: false, ...T })
    expect(defaultPrefs(d, 'en-US').lang).toBe('en')
  })
  it('existing install (config.json or voice.json) stays Greek', () => {
    for (const f of ['config.json', 'voice.json']) {
      const d = tmp(); writeFileSync(join(d, f), '{}')
      expect(defaultPrefs(d, 'en-US').lang).toBe('el')
    }
  })
})

describe('readPrefs', () => {
  const put = (d: string, s: string) => writeFileSync(join(d, 'prefs.json'), s)
  it('missing/corrupt/array/null → defaults', () => {
    const d = tmp(), def = { lang: 'en', agent: null, onboarded: false, ...T }
    expect(readPrefs(d, 'en-US')).toEqual(def)
    for (const s of ['{nope', '[1,2]', 'null', '"x"']) { put(d, s); expect(readPrefs(d, 'en-US')).toEqual(def) }
  })
  it('invalid values are ignored; valid partial merges', () => {
    const d = tmp()
    put(d, JSON.stringify({ lang: 'fr', agent: 'vim', onboarded: 'yes' }))
    expect(readPrefs(d, 'en-US')).toEqual({ lang: 'en', agent: null, onboarded: false, ...T })
    put(d, JSON.stringify({ agent: 'hermes' }))
    expect(readPrefs(d, 'en-US')).toEqual({ lang: 'en', agent: 'hermes', onboarded: false, ...T })
  })
})

describe('writePrefs', () => {
  it('merges, drops invalid keys, leaves no tmp files', async () => {
    const d = join(tmp(), 'nested'); mkdirSync(d, { recursive: true })
    const a = await writePrefs(d, { lang: 'el', bogus: 1, agent: 'nope' }, 'en-US')
    expect(a).toEqual({ lang: 'el', agent: null, onboarded: false, ...T })
    const b = await writePrefs(d, { agent: 'claude-code', onboarded: true }, 'en-US')
    expect(b).toEqual({ lang: 'el', agent: 'claude-code', onboarded: true, ...T })
    expect(JSON.parse(readFileSync(join(d, 'prefs.json'), 'utf8'))).toEqual(b)
    expect(readdirSync(d)).toEqual(['prefs.json'])
  })
  it('creates missing directory', async () => {
    const d = join(tmp(), 'a', 'b')
    await writePrefs(d, { lang: 'en' }, 'el-GR')
    expect(readdirSync(d)).toEqual(['prefs.json'])
  })
})

describe('tune prefs', () => {
  const put = (d: string, o: unknown) => writeFileSync(join(d, 'prefs.json'), JSON.stringify(o))
  it('defaults: weekly Mon 10:00', () => {
    expect(DEFAULT_TUNE).toEqual({ mode: 'weekly', day: 1, hour: 10 })
  })
  it('write: nested partial {tune:{hour:9}} keeps mode/day, persists', async () => {
    const d = tmp()
    const a = await writePrefs(d, { tune: { mode: 'on-error', day: 3 } }, 'en-US')
    expect(a.tune).toEqual({ mode: 'on-error', day: 3, hour: 10 })
    const b = await writePrefs(d, { tune: { hour: 9 } }, 'en-US')
    expect(b.tune).toEqual({ mode: 'on-error', day: 3, hour: 9 })
    expect(readPrefs(d, 'en-US')).toEqual(b)
  })
  it('write: invalid nested values dropped, valid siblings kept', async () => {
    const d = tmp()
    const r = await writePrefs(d, { tune: { mode: 'hourly', day: 7, hour: 24 } }, 'en-US')
    expect(r.tune).toEqual(DEFAULT_TUNE)
    const r2 = await writePrefs(d, { tune: { mode: 'manual', day: -1, hour: 23 } }, 'en-US')
    expect(r2.tune).toEqual({ mode: 'manual', day: 1, hour: 23 })
  })
  it('read: partial/garbage nested on disk merges with defaults', () => {
    const d = tmp()
    put(d, { tune: { hour: 7 } })
    expect(readPrefs(d, 'en-US')).toMatchObject({ tune: { mode: 'weekly', day: 1, hour: 7 } })
    put(d, { tune: 'x' })
    expect(readPrefs(d, 'en-US')).toMatchObject(T)
  })
  it('cleanPrefsPatch: nested validation, arrays/non-objects rejected, boundaries', () => {
    expect(cleanPrefsPatch({ tune: { mode: 'manual', day: 0, hour: 0 } })).toEqual({ tune: { mode: 'manual', day: 0, hour: 0 } })
    expect(cleanPrefsPatch({ tune: { day: 6, hour: 23 } })).toEqual({ tune: { day: 6, hour: 23 } })
    expect(cleanPrefsPatch({ tune: { mode: 'x', day: 7, hour: -1 } })).toEqual({ tune: {} })
    expect(cleanPrefsPatch({ tune: { day: 1.5, hour: '3' } })).toEqual({ tune: {} })
    for (const v of [[1], 'x', 5, null]) expect(cleanPrefsPatch({ tune: v })).toEqual({})
  })
})

describe('cleanPrefsPatch', () => {
  it('accepts valid, rejects invalid, tolerates junk input', () => {
    expect(cleanPrefsPatch({ lang: 'en', agent: 'pi', onboarded: true })).toEqual({ lang: 'en', agent: 'pi', onboarded: true })
    expect(cleanPrefsPatch({ agent: null })).toEqual({ agent: null })
    expect(cleanPrefsPatch({ lang: 'de', agent: 'x', onboarded: 1, extra: 1 })).toEqual({})
    for (const v of [null, undefined, 5, 'x']) expect(cleanPrefsPatch(v)).toEqual({})
  })
})
