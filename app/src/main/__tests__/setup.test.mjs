// Startup check: missing pieces are reported with a fix; voice is optional.
import { describe, it, expect } from 'vitest'
import { join } from 'node:path'
import { setupItems, resolveVoiceDir } from '../setup.ts'

const ws = join('C:', 'Users', 'someone', 'ai-workspace')

describe('setupItems', () => {
  it('lang en gives English labels and pi fix mentions pi.dev; default is Greek', () => {
    const en = setupItems(ws, false, () => false, undefined, 'en')
    const el = setupItems(ws, false, () => false)
    expect(en.find(i => i.id === 'pi').fix).toContain('pi.dev')
    expect(en.every((i, n) => i.label !== el[n].label)).toBe(true)
    expect(en.every(i => !/[Ͱ-Ͽ]/.test(i.label))).toBe(true)
    expect(el.some(i => /[Ͱ-Ͽ]/.test(i.label))).toBe(true)
  })

  it('a bare computer: everything missing, workspace and Pi are required', () => {
    const items = setupItems(ws, false, () => false)
    expect(items.map(i => [i.id, i.ok, i.required])).toEqual([
      ['workspace', false, true], ['pi', false, true], ['voice', false, false], ['voice-model', false, false]])
    expect(items.every(i => i.fix.length > 10)).toBe(true)
    expect(items[0].fix).toContain(ws)
  })
  it('a full setup: everything ok', () => {
    expect(setupItems(ws, true, () => true).every(i => i.ok)).toBe(true)
  })
  it('voice needs both its Python and the bridge script', () => {
    const only = p => p.endsWith('python.exe')
    expect(setupItems(ws, true, only).find(i => i.id === 'voice').ok).toBe(false)
  })
})

describe('resolveVoiceDir', () => {
  const hq = join(ws, 'iris-hq')
  it('prefers <hq>/voice when the bridge script is there', () => {
    const dir = resolveVoiceDir(ws, hq, p => p === join(hq, 'voice', 'iris_ipc_bridge.py'))
    expect(dir).toBe(join(hq, 'voice'))
    expect(setupItems(ws, true, p => p.startsWith(join(hq, 'voice')), hq).find(i => i.id === 'voice').fix).toContain(join(hq, 'voice'))
  })
  it('falls back to <workspace>/iris-voice until the move is done', () => {
    expect(resolveVoiceDir(ws, hq, () => false)).toBe(join(ws, 'iris-voice'))
    expect(setupItems(ws, true, () => false, hq).find(i => i.id === 'voice').fix).toContain(join(ws, 'iris-voice'))
  })
})
