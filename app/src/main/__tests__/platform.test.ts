// Cross-platform behaviour: GitHub sync on mac/linux, venv python path, voice on non-Windows
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mkdtemp, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { syncFromGitHub } from '../update'
import { setupItems } from '../setup'
import { createVoiceManager } from '../voice'

const REPO = 'o/iris-hq'
const mk = (tag = 'v9.9.9') => { const calls: string[] = []; const f = (async (u: string) => { calls.push(u); return u.endsWith('/releases/latest') ? { ok: true, status: 200, json: async () => ({ tag_name: tag, assets: [] }) } : { ok: false, status: 404, json: async () => ({}) } }) as unknown as typeof fetch; return { f, calls } }
const setPlatform = (p: string) => Object.defineProperty(process, 'platform', { value: p, configurable: true })
const real = process.platform
afterEach(() => { setPlatform(real) })

describe('syncFromGitHub platforms', () => {
  for (const plat of ['darwin', 'linux'] as const) it(`${plat}: returns release page url, downloads nothing`, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'plat-')); const { f, calls } = mk()
    try {
      expect(await syncFromGitHub(REPO, dir, '1.0.0', undefined, undefined, f, plat)).toEqual({ version: '9.9.9', url: `https://github.com/${REPO}/releases/tag/v9.9.9` })
      expect(calls).toEqual([`https://api.github.com/repos/${REPO}/releases/latest`])
      expect(await readdir(dir)).toEqual([])
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
  it('non-newer release returns null on darwin (edge)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'plat-')); try { expect(await syncFromGitHub(REPO, dir, '9.9.9', undefined, undefined, mk().f, 'darwin')).toBeNull() } finally { await rm(dir, { recursive: true, force: true }) }
  })
  it('win32 regression: still looks for SHA256SUMS.txt (missing -> null), no url shortcut', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'plat-')); try { expect(await syncFromGitHub(REPO, dir, '1.0.0', undefined, undefined, mk().f, 'win32')).toBeNull() } finally { await rm(dir, { recursive: true, force: true }) }
  })
})

describe('venv python path', () => {
  const seen = (plat: string) => { setPlatform(plat); const paths: string[] = []; setupItems('/w', true, p => { paths.push(p.replaceAll('\\', '/')); return false }, '/w/iris-hq'); return paths }
  it('non-win uses venv/bin/python3', () => { const p = seen('linux'); expect(p.some(x => x.endsWith('venv/bin/python3'))).toBe(true); expect(p.some(x => x.includes('Scripts/python.exe'))).toBe(false) })
  it('win32 uses venv/Scripts/python.exe', () => { const p = seen('win32'); expect(p.some(x => x.endsWith('venv/Scripts/python.exe'))).toBe(true); expect(p.some(x => x.includes('bin/python3'))).toBe(false) })
})

describe('voice start on non-win', () => {
  it('emits an error and creates no child', () => {
    setPlatform('darwin'); const ev: any[] = []; const v = createVoiceManager('/nonexistent', e => ev.push(e), () => 'en')
    v.start()
    expect(ev).toHaveLength(1); expect(ev[0].type).toBe('error'); expect(ev[0].payload.message).toMatch(/only supported on Windows/)
  })
})
