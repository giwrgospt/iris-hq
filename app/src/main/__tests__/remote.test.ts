import {afterEach, describe, expect, it, vi} from 'vitest'
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRemote, type RemoteOpts} from '../remote'

const dirs: string[] = []
const tick = () => new Promise<void>(r => setTimeout(r, 5))
async function until(f: () => boolean) { for (let i = 0; i < 200 && !f(); i++) await tick(); if (!f()) throw Error('timeout') }

async function setup(extra: Partial<RemoteOpts> = {}, listenFail = false, pubOk = true) {
  const dir = await mkdtemp(join(tmpdir(), 'remote-'))
  dirs.push(dir)
  const pubs: any[] = []
  let ctrl: ReadableStreamDefaultController<Uint8Array> | null = null
  let t = 1_000_000
  const actions = {decidePlan: vi.fn(), decideApproval: vi.fn()}
  const enc = new TextEncoder()
  const fetchFn = (async (url: string, init?: any) => {
    if (init?.method === 'POST') { pubs.push(JSON.parse(init.body)); return new Response('', {status: pubOk ? 200 : 500}) }
    if (listenFail) throw Error('boom')
    return new Response(new ReadableStream({start(c) { ctrl = c }}))
  }) as any
  const remote = createRemote({stateDir: dir, actions, fetch: fetchFn, now: () => t, sleep: () => new Promise(() => {}), ...extra})
  const send = (o: unknown) => ctrl!.enqueue(enc.encode((typeof o === 'string' ? o : JSON.stringify(o)) + '\n'))
  const reply = (nonce: string, decision: string) => send({event: 'message', message: JSON.stringify({nonce, decision})})
  const start = async () => { await remote.set(true); await until(() => !!ctrl) }
  const nonceOf = (i = 0) => JSON.parse(pubs[i].actions[0].body).nonce as string
  return {dir, pubs, actions, remote, send, reply, start, nonceOf, advance: (ms: number) => { t += ms }}
}
const item = {kind: 'approval' as const, id: 'a1', title: 'Τίτλος', project: 'proj'}

afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, {recursive: true, force: true}))) })

describe('remote', () => {
  it('creates config with distinct random topics and hides replyTopic', async () => {
    const h = await setup()
    const s = await h.remote.status()
    const cfg = JSON.parse(await readFile(join(h.dir, 'remote.json'), 'utf8'))
    expect(cfg.enabled).toBe(false)
    expect(cfg.server).toMatch(/^https:\/\//)
    expect(cfg.notifyTopic.length).toBeGreaterThanOrEqual(24)
    expect(cfg.replyTopic.length).toBeGreaterThanOrEqual(24)
    expect(cfg.notifyTopic).not.toBe(cfg.replyTopic)
    expect(JSON.stringify(s)).not.toContain(cfg.replyTopic)
    expect(s).not.toHaveProperty('replyTopic')
  })

  it('notify is a no-op when disabled', async () => {
    const h = await setup()
    await h.remote.notify(item)
    expect(h.pubs).toHaveLength(0)
  })

  it('getLang en gives an English notification title and labels', async () => {
    const h = await setup({getLang: () => 'en'})
    await h.start()
    await h.remote.notify(item)
    h.remote.stop()
    expect(h.pubs[0].title).toBe('🔔 Your approval is needed')
    expect(h.pubs[0].actions[0].label).toBe('Approve')
  })

  it('notify publishes truncated message and two action buttons', async () => {
    const h = await setup()
    await h.start()
    const long = 'x'.repeat(300)
    await h.remote.notify({...item, title: long})
    h.remote.stop()
    const cfg = JSON.parse(await readFile(join(h.dir, 'remote.json'), 'utf8'))
    const p = h.pubs[0]
    expect(p.topic).toBe(cfg.notifyTopic)
    expect(p.title).toBeTruthy()
    expect(p.message).toBe('proj: ' + 'x'.repeat(120))
    expect(p.actions.map((a: any) => [a.action, a.label])).toEqual([['http', 'Έγκριση'], ['http', 'Απόρριψη']])
    for (const a of p.actions) expect(a.url).toBe(`${cfg.server}/${cfg.replyTopic}`)
    expect(JSON.parse(p.actions[0].body).decision).toBe('approve')
    expect(JSON.parse(p.actions[1].body).decision).toBe('reject')
  })

  it('applies a valid approval reply once; replay ignored', async () => {
    const h = await setup()
    await h.start()
    await h.remote.notify(item)
    const n = h.nonceOf()
    h.reply(n, 'approve'); h.reply(n, 'approve')
    await until(() => h.actions.decideApproval.mock.calls.length > 0)
    await tick(); await tick()
    h.remote.stop()
    expect(h.actions.decideApproval).toHaveBeenCalledTimes(1)
    expect(h.actions.decideApproval).toHaveBeenCalledWith('proj', 'a1', 'approve', 'από κινητό')
  })

  it('ignores unknown, expired, bad-decision and malformed input', async () => {
    const h = await setup()
    await h.start()
    await h.remote.notify(item); await h.remote.notify({...item, id: 'a2'})
    const [n1, n2] = [h.nonceOf(0), h.nonceOf(1)]
    h.reply('nope', 'approve')
    h.reply(n1, 'maybe')
    h.send('not json'); h.send({event: 'message', message: 'not json'}); h.send({event: 'open'}); h.send({event: 'message', message: '{"nonce":5,"decision":"approve"}'})
    h.advance(24 * 3600 * 1000 + 1)
    h.reply(n2, 'approve')
    h.reply(n1, 'approve')
    await tick(); await tick(); await tick()
    h.remote.stop()
    expect(h.actions.decideApproval).not.toHaveBeenCalled()
  })

  describe('plan stale protection', () => {
    const plan = {kind: 'plan' as const, id: 'p', title: 'Plan A', project: 'proj'}
    const run = async (extra: Partial<RemoteOpts>) => {
      const h = await setup(extra)
      await h.start()
      await h.remote.notify(plan)
      h.reply(h.nonceOf(), 'approve')
      await tick(); await tick(); await tick()
      h.remote.stop()
      return h
    }
    it('decides when plan unchanged', async () => {
      const h = await run({currentPlanKey: async () => 'Plan A'})
      expect(h.actions.decidePlan).toHaveBeenCalledWith('proj', 'approve', 'από κινητό')
    })
    it('skips when plan changed', async () => {
      expect((await run({currentPlanKey: async () => 'Plan B'})).actions.decidePlan).not.toHaveBeenCalled()
    })
    it('skips when no current plan', async () => {
      expect((await run({currentPlanKey: async () => null})).actions.decidePlan).not.toHaveBeenCalled()
    })
    it('skips without currentPlanKey', async () => {
      expect((await run({})).actions.decidePlan).not.toHaveBeenCalled()
    })
  })

  it('listen failure sets lastError without throwing; set(false) stops', async () => {
    const h = await setup({}, true)
    await expect(h.remote.set(true)).resolves.toBeTruthy()
    await until(() => true)
    for (let i = 0; i < 100 && !(await h.remote.status()).lastError; i++) await tick()
    const s = await h.remote.status()
    expect(s.connected).toBe(false)
    expect(s.lastError).toContain('boom')
    const off = await h.remote.set(false)
    expect(off.enabled).toBe(false)
    expect(off.connected).toBe(false)
  })

  it('set(false) disconnects an active listener', async () => {
    const h = await setup()
    await h.start()
    await until(() => true)
    for (let i = 0; i < 100 && !(await h.remote.status()).connected; i++) await tick()
    expect((await h.remote.status()).connected).toBe(true)
    expect((await h.remote.set(false)).connected).toBe(false)
  })

  it('test() reports failure on non-ok response', async () => {
    const h = await setup({}, false, false)
    const r = await h.remote.test()
    expect(r.ok).toBe(false)
    expect((r as any).error).toContain('500')
  })
})
