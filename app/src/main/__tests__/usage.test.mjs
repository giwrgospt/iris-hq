// Usage accounting: telemetry cleanUsage/receive, Board.usage loading, adapter payloads
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { receive, cleanUsage } from '../../../../hooks/telemetry.mjs'
import { createState } from '../state/index.ts'

const card = { team: ['nova', 'pip'].map((name) => ({ name, role: 'x', worksIn: 'workspace' })), rooms: { workspace: 'Workspace' } }
let dir
const pdir = () => join(dir, 'projects', 'test-proj')
const readUsage = async () => JSON.parse(await readFile(join(pdir(), 'usage.json'), 'utf8'))
const send = (kind, data) => receive(kind, { ts: new Date().toISOString(), sessionId: 's1', cwd: 'C:/elsewhere', ...data }, { overrideDir: dir, cardOverride: card })
const U = { input: 10, output: 5, cacheRead: 2, cacheWrite: 1, totalTokens: 18, cost: 0.5 }

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'usage-'))
  await mkdir(pdir(), { recursive: true })
  await mkdir(join(dir, 'events'), { recursive: true })
  await writeFile(join(dir, 'registry.json'), JSON.stringify({ projects: [{ slug: 'test-proj', name: 'T', path: 'C:/test' }] }))
  await writeFile(join(dir, 'config.json'), JSON.stringify({ activeProject: 'test-proj' }))
})
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

describe('cleanUsage', () => {
  it('keeps valid numbers', () => expect(cleanUsage(U)).toEqual(U))
  it('drops NaN, negatives, strings, Infinity, huge values and unknown keys', () => {
    expect(cleanUsage({ input: NaN, output: -1, cacheRead: '5', cacheWrite: Infinity, totalTokens: 1e13, cost: 2e6, evil: 1 })).toBeNull()
    expect(cleanUsage({ input: 3, output: -1, extra: 9, cost: 1e6 })).toEqual({ input: 3, cost: 1e6 })
  })
  it('returns null for non-objects', () => { for (const v of [null, undefined, 5, 'x']) expect(cleanUsage(v)).toBeNull() })
})

describe('telemetry usage accumulation', () => {
  it('spawn+done accumulates for the mapped member', async () => {
    await send('spawn', { agent: 'pip', runId: 'r1' })
    await send('done', { agent: 'pip', runId: 'r1', usage: U })
    const u = await readUsage()
    expect(u.agents.pip).toEqual({ ...U, runs: 1 })
    expect(typeof u.since).toBe('string'); expect(typeof u.updatedAt).toBe('string')
  })
  it('second done with same runId is not double counted', async () => {
    await send('spawn', { agent: 'pip', runId: 'r1' })
    await send('done', { agent: 'pip', runId: 'r1', usage: U })
    await send('done', { agent: 'pip', runId: 'r1', usage: U })
    expect((await readUsage()).agents.pip.runs).toBe(1)
    expect((await readUsage()).agents.pip.input).toBe(10)
  })
  it('two different runs sum', async () => {
    for (const r of ['r1', 'r2']) { await send('spawn', { agent: 'pip', runId: r }); await send('done', { agent: 'pip', runId: r, usage: U }) }
    expect((await readUsage()).agents.pip).toEqual({ input: 20, output: 10, cacheRead: 4, cacheWrite: 2, totalTokens: 36, cost: 1, runs: 2 })
  })
  it('idle usage goes to the lead', async () => {
    await send('idle', { usage: U, lastAssistantText: 'hi' })
    expect((await readUsage()).agents).toEqual({ nova: { ...U, runs: 1 } })
  })
  it('done without usage (or only junk usage) writes nothing', async () => {
    await send('done', { agent: 'pip', runId: 'r9' })
    await send('done', { agent: 'pip', runId: 'r8', usage: { input: -4, cost: 'x' } })
    await expect(readFile(join(pdir(), 'usage.json'), 'utf8')).rejects.toThrow()
  })
  it('event payload carries only whitelisted usage keys', async () => {
    await send('idle', { usage: { ...U, secret: 'tok', nested: { a: 1 } } })
    const files = (await import('node:fs')).readdirSync(join(dir, 'events'))
    const ev = (await readFile(join(dir, 'events', files[0]), 'utf8')).trim().split('\n').map((l) => JSON.parse(l)).find((e) => e.type === 'idle')
    expect(ev.payload.usage).toEqual(U)
    expect(JSON.stringify(ev)).not.toContain('tok')
  })
})

describe('Board.usage', () => {
  const load = async () => { const s = createState(dir, () => {}); try { return await s.getProject('test-proj') } finally { await s.close() } }
  it('loads a valid usage.json', async () => {
    const data = { since: 'a', updatedAt: 'b', agents: { pip: { ...U, runs: 1 } } }
    await writeFile(join(pdir(), 'usage.json'), JSON.stringify(data))
    expect((await load()).usage).toEqual(data)
  })
  it('null when missing or invalid', async () => {
    expect((await load()).usage).toBeNull()
    for (const bad of ['{"since":1}', '{"since":"a","updatedAt":"b","agents":[]}', 'not json']) {
      await writeFile(join(pdir(), 'usage.json'), bad)
      expect((await load()).usage).toBeNull()
    }
  })
})

describe('adapter usage', () => {
  const KEY = Symbol.for('iris-hq.extension')
  it('done/idle carry cleaned usage and nothing else from messages', async () => {
    const sent = []
    vi.resetModules()
    vi.doMock('node:child_process', () => ({ spawn: vi.fn(() => ({ once() {}, unref() {}, stdin: { on() {}, end: (s) => sent.push(JSON.parse(s)) } })) }))
    delete globalThis[KEY]; process.env.SATORU_DIR = dir
    const handlers = {}, ev = {}
    const pi = { on: (e, f) => { handlers[e] = f }, registerCommand() {}, events: { on: (e, f) => { ev[e] = f } }, getThinkingLevel() {}, setThinkingLevel() {} }
    const mod = await import('../../../../.pi/extensions/iris-hq.ts')
    mod.default(pi)
    const ctx = { cwd: 'C:/x', sessionManager: { getSessionId: () => 's' } }
    handlers.before_agent_start({}, ctx)
    ev['subagents:completed']({ id: 'r1', type: 'pip', result: 'ok', usage: { input: 4, output: -2, cost: { total: 0.25, secret: 1 }, junk: 'x' } })
    handlers.agent_end({ messages: [
      { role: 'assistant', content: [], usage: { input: 1, output: 2, totalTokens: 3, cost: { total: 0.1 }, prompt: 'SECRET' } },
      { role: 'user', content: 'u', usage: { input: 999 } },
      { role: 'assistant', content: [], usage: { input: 2, output: NaN, cost: { total: 0.2 } } }] })
    handlers.agent_settled({}, ctx)
    const done = sent.find((s) => s.event === 'done'), idle = sent.find((s) => s.event === 'idle')
    expect(done.usage).toEqual({ input: 4, cost: 0.25 })
    expect(idle.usage.input).toBe(3); expect(idle.usage.output).toBe(2); expect(idle.usage.totalTokens).toBe(3)
    expect(idle.usage.cost).toBeCloseTo(0.3)
    expect(Object.keys(idle.usage).sort()).toEqual(['cost', 'input', 'output', 'totalTokens'])
    expect(JSON.stringify(sent)).not.toContain('SECRET')
    vi.doUnmock('node:child_process'); delete process.env.SATORU_DIR
  })
})
