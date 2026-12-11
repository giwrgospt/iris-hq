import {afterEach, describe, expect, it} from 'vitest'
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRemote, type RemoteOpts} from '../remote'

const dirs: string[] = []

async function setup(extra: Partial<RemoteOpts> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'remote-'))
  dirs.push(dir)
  const calls: {url: string; method?: string; body: any}[] = []
  const state = {ok: true}
  const fetchFn = (async (url: string, init?: any) => {
    calls.push({url: String(url), method: init?.method, body: init?.body ? JSON.parse(init.body) : undefined})
    return new Response('', {status: state.ok ? 200 : 500})
  }) as any
  const remote = createRemote({stateDir: dir, fetch: fetchFn, ...extra})
  const cfg = async () => JSON.parse(await readFile(join(dir, 'remote.json'), 'utf8'))
  return {dir, calls, state, remote, cfg}
}
const item = {kind: 'approval' as const, id: 'a1', title: 'Τίτλος', project: 'proj'}

afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, {recursive: true, force: true}))) })

describe('remote config', () => {
  it('creates default config with https://ntfy.sh, distinct topics, hides replyTopic', async () => {
    const h = await setup()
    const s = await h.remote.status()
    const cfg = await h.cfg()
    expect(cfg.enabled).toBe(false)
    expect(cfg.server).toBe('https://ntfy.sh')
    expect(cfg.notifyTopic.length).toBeGreaterThanOrEqual(24)
    expect(cfg.replyTopic.length).toBeGreaterThanOrEqual(24)
    expect(cfg.notifyTopic).not.toBe(cfg.replyTopic)
    expect(JSON.stringify(s)).not.toContain(cfg.replyTopic)
  })

  it('replaces an invalid remote.json', async () => {
    const h = await setup()
    await writeFile(join(h.dir, 'remote.json'), '{"enabled":true,"server":"http://insecure","notifyTopic":"x","replyTopic":"y"}')
    await h.remote.init()
    const cfg = await h.cfg()
    expect(cfg.server).toBe('https://ntfy.sh')
    expect(cfg.enabled).toBe(false)
  })

  it('set() persists enabled', async () => {
    const h = await setup()
    expect((await h.remote.set(true)).enabled).toBe(true)
    expect((await h.cfg()).enabled).toBe(true)
    expect((await h.remote.set(false)).enabled).toBe(false)
    expect((await h.cfg()).enabled).toBe(false)
  })

  it('init() and set(true) never fetch the replyTopic', async () => {
    const h = await setup()
    await h.remote.init()
    await h.remote.set(true)
    const cfg = await h.cfg()
    expect(h.calls.some(c => c.url.includes(cfg.replyTopic))).toBe(false)
    expect(h.calls.some(c => c.url.includes('/json'))).toBe(false)
    expect(h.calls).toHaveLength(0)
  })
})

describe('remote notify', () => {
  it('is a no-op when disabled', async () => {
    const h = await setup()
    await h.remote.notify(item)
    expect(h.calls).toHaveLength(0)
  })

  it('posts once with no http action, nonce or replyTopic', async () => {
    const h = await setup({openUrl: async () => null})
    await h.remote.set(true)
    const cfg = await h.cfg()
    await h.remote.notify({...item, title: 'line1\nline2 ' + 'x'.repeat(300)})
    expect(h.calls).toHaveLength(1)
    const c = h.calls[0]
    expect(c.method).toBe('POST')
    expect(c.url).toBe(cfg.server)
    expect(c.body.topic).toBe(cfg.notifyTopic)
    expect(c.body.title).toBeTruthy()
    expect(c.body.message.startsWith('proj: line1 line2')).toBe(true)
    expect(c.body.message).not.toContain('\n')
    expect(c.body.message.length).toBeLessThanOrEqual('proj: '.length + 120)
    expect(c.body.actions.some((a: any) => a.action === 'http')).toBe(false)
    const json = JSON.stringify(c.body)
    expect(json).not.toContain('nonce')
    expect(json).not.toContain(cfg.replyTopic)
  })

  it('adds a localized view action when openUrl returns a URL', async () => {
    for (const [lang, label] of [['el', 'Άνοιγμα'], ['en', 'Open']] as const) {
      const h = await setup({getLang: () => lang, openUrl: async () => 'https://x.test/open'})
      await h.remote.set(true)
      await h.remote.notify(item)
      expect(h.calls[0].body.actions).toEqual([{action: 'view', label, url: 'https://x.test/open'}])
    }
  })

  it('has empty actions when openUrl returns null', async () => {
    const h = await setup({openUrl: async () => null})
    await h.remote.set(true)
    await h.remote.notify(item)
    expect(h.calls[0].body.actions).toEqual([])
  })
})

describe('remote status', () => {
  it('connected after enable; false + lastError after HTTP 500; true after successful test()', async () => {
    const h = await setup()
    const s1 = await h.remote.set(true)
    expect(s1.connected).toBe(true)
    expect(s1.lastError).toBeNull()
    h.state.ok = false
    await h.remote.notify(item)
    const s2 = await h.remote.status()
    expect(s2.connected).toBe(false)
    expect(s2.lastError).toContain('500')
    h.state.ok = true
    expect((await h.remote.test()).ok).toBe(true)
    const s3 = await h.remote.status()
    expect(s3.connected).toBe(true)
    expect(s3.lastError).toBeNull()
  })

  it('disabled is never connected', async () => {
    const h = await setup()
    expect((await h.remote.status()).connected).toBe(false)
  })
})
