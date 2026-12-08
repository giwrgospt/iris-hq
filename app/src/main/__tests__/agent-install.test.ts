// Agent install: INSTALL_COMMANDS map, terminal run() with a fake pty, main i18n keys, static check of the agent:install handler.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AGENTS, INSTALL_COMMANDS } from '../../contracts'
import { el, en } from '../i18n'

const h = vi.hoisted(() => ({ writes: [] as string[] }))
vi.mock('node-pty', () => ({
  spawn: () => ({
    pid: 4242, cols: 100, rows: 17, process: 'powershell.exe',
    onData: () => ({ dispose() {} }), onExit: () => ({ dispose() {} }),
    write: (d: string) => { h.writes.push(d) }, resize() {}, kill() {}, pause() {}, resume() {},
  }),
}))

describe('INSTALL_COMMANDS', () => {
  it('has exactly the AGENTS keys; other is null; the rest are fixed non-empty strings', () => {
    expect(Object.keys(INSTALL_COMMANDS).sort()).toEqual([...AGENTS].sort())
    expect(INSTALL_COMMANDS.other).toBeNull()
    expect(INSTALL_COMMANDS.hermes).toBeNull()
    for (const a of AGENTS.filter(x => x !== 'other' && x !== 'hermes')) {
      const c = INSTALL_COMMANDS[a]
      expect(typeof c).toBe('string')
      expect(c!.length).toBeGreaterThan(0)
      expect(c).not.toMatch(/[\r\n;&|`<>]|\$\{/)
    }
    expect(INSTALL_COMMANDS['claude-code']).toContain('npm install -g')
    for (const c of Object.values(INSTALL_COMMANDS)) if (c) expect(c).not.toMatch(/\biex\b|\birm /i)
  })
})

describe('terminal run()', () => {
  it('returns not_attached with no tab, then writes cmd + CR to the recent tab', async () => {
    vi.resetModules()
    h.writes.length = 0
    const { createTerminals } = await import('../terminal')
    const t = createTerminals('C:/fake/root', 'C:/fake/state', () => {}, () => {})
    expect(t.run('echo hi')).toEqual({ ok: false, error: 'not_attached' })
    t.attach('a')
    h.writes.length = 0
    expect(t.run('echo hi')).toEqual({ ok: true })
    expect(h.writes).toEqual(['echo hi\r'])
  })
})

describe('main i18n + handler wiring', () => {
  it('agentNoInstall / agentInstallPiRunning / noTerminal exist in el and en', () => {
    for (const d of [el, en] as Record<string, string>[])
      for (const k of ['agentNoInstall', 'agentInstallPiRunning', 'noTerminal']) expect(d[k]).toBeTruthy()
  })
  it('agent:install handler validates AGENTS, uses INSTALL_COMMANDS and checks piRunning', () => {
    const src = readFileSync(join(__dirname, '..', 'index.ts'), 'utf8')
    const line = src.split('\n').find(l => l.includes("'agent:install'")) ?? ''
    for (const s of ['AGENTS', 'INSTALL_COMMANDS', 'piRunning', 'tty.run(']) expect(line).toContain(s)
  })
})
