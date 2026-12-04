import {beforeEach, describe, expect, it, vi} from 'vitest'
import {spawn} from 'node:child_process'

vi.mock('node:child_process', () => ({spawn: vi.fn()}))

const KEY = Symbol.for('iris-hq.extension')
const g = globalThis as Record<symbol, unknown>
const fakePi = () => ({on: vi.fn(), registerCommand: vi.fn(), events: {on: vi.fn()}, getThinkingLevel: vi.fn(), setThinkingLevel: vi.fn()})
// @ts-ignore import.meta.glob is a vite feature; avoids tsc following the extension (needs @earendil-works types)
const mods = import.meta.glob('../../../../.pi/extensions/iris-hq.ts') as Record<string, () => Promise<{default: unknown}>>
const load = async (pi: ReturnType<typeof fakePi>) => ((await Object.values(mods)[0]()).default as (p: unknown) => void)(pi)
const names = (pi: ReturnType<typeof fakePi>) => pi.on.mock.calls.map(c => c[0])

describe('iris-hq extension process-wide guard', () => {
  beforeEach(() => { delete g[KEY]; vi.mocked(spawn).mockClear() })

  it('registers only on the first load', async () => {
    const a = fakePi(), b = fakePi()
    await load(a); await load(b)
    expect(names(a)).toEqual(expect.arrayContaining(['session_start', 'session_shutdown', 'before_agent_start', 'agent_end', 'agent_settled', 'tool_result']))
    expect(a.registerCommand.mock.calls.filter(c => c[0] === 'think')).toHaveLength(1)
    expect(b.on).not.toHaveBeenCalled()
    expect(b.registerCommand).not.toHaveBeenCalled()
    expect(b.events.on).not.toHaveBeenCalled()
    expect(spawn).not.toHaveBeenCalled()
  })

  it('registers again after session_shutdown (reload)', async () => {
    const a = fakePi(), c = fakePi()
    await load(a)
    for (const [e, fn] of a.on.mock.calls) if (e === 'session_shutdown') await fn({}, undefined)
    expect(g[KEY]).toBe(false)
    await load(c)
    expect(names(c)).toContain('tool_result')
    expect(c.registerCommand).toHaveBeenCalledWith('think', expect.anything())
    expect(spawn).not.toHaveBeenCalled()
  })
})
