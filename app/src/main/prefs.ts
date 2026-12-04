// User preferences ($SATORU_DIR/prefs.json): language + which coding agent; pure helpers so tests need no Electron.
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { cleanPrefsPatch, DEFAULT_TUNE, type Lang, type Prefs, type PrefsPatch } from '../contracts'

export function defaultPrefs(dir: string, locale: string, exists: (p: string) => boolean = existsSync): Prefs {
  const existing = exists(join(dir, 'config.json')) || exists(join(dir, 'voice.json'))
  const lang: Lang = existing ? 'el' : locale.toLowerCase().startsWith('el') ? 'el' : 'en'
  return { lang, agent: null, onboarded: false, tune: DEFAULT_TUNE }
}

function merge(cur: Prefs, patch: PrefsPatch): Prefs {
  return { ...cur, ...patch, tune: { ...DEFAULT_TUNE, ...cur.tune, ...patch.tune } } as Prefs
}

export function readPrefs(dir: string, locale: string, exists: (p: string) => boolean = existsSync): Prefs {
  const def = defaultPrefs(dir, locale, exists)
  try {
    const raw = JSON.parse(readFileSync(join(dir, 'prefs.json'), 'utf8'))
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return def
    return merge(def, cleanPrefsPatch(raw))
  } catch { return def }
}

export async function writePrefs(dir: string, patch: unknown, locale: string): Promise<Prefs> {
  const next = merge(readPrefs(dir, locale), cleanPrefsPatch(patch))
  await mkdir(dir, { recursive: true })
  const file = join(dir, 'prefs.json'), tmp = `${file}.tmp-${randomUUID()}`
  try {
    await writeFile(tmp, JSON.stringify(next, null, 2), { flag: 'wx' })
    for (let i = 0; ; i++) {
      try { await rename(tmp, file); break }
      catch (e) { if (i >= 40 || !['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e; await new Promise(r => setTimeout(r, 50 + i * 10)) }
    }
  } finally { await unlink(tmp).catch(() => {}) }
  return next
}
