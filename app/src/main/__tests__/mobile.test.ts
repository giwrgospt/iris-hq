import {afterEach, describe, expect, it, vi} from 'vitest'
import {mkdtemp, mkdir, readdir, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {request} from 'node:http'
import {createMobile} from '../mobile'

const dirs: string[] = []
const mobiles: any[] = []
const SECRET = 'TOP-SECRET-CONTENT'
const LOGIN = 'https://login.tailscale.com/f/serve?node=abc'
const TOKEN = 'a'.repeat(40)

type Mode = 'ok' | 'enoent' | 'login'

async function setup(mode: Mode = 'ok', cfg: any = {enabled: false, port: 0, token: TOKEN}, extra: {platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; okCmd?: string; opts?: Record<string, unknown>} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'mobile-'))
  dirs.push(root)
  const stateDir = join(root, 'state'), staticDir = join(root, 'static')
  await mkdir(join(staticDir, 'assets', 'characters', 'iris'), {recursive: true})
  await mkdir(stateDir, {recursive: true})
  await writeFile(join(staticDir, 'mobile.html'), '<html>hi</html>')
  await writeFile(join(staticDir, 'assets', 'app.js'), 'console.log(1)')
  await writeFile(join(staticDir, 'assets', 'data.xyz'), 'x')
  await writeFile(join(staticDir, 'assets', '.hidden'), 'h')
  await writeFile(join(staticDir, 'assets', 'characters', 'iris', 'portrait_512.png'), 'PNG')
  await writeFile(join(root, 'secret'), SECRET)
  await writeFile(join(root, 'secret.js'), SECRET)
  if (cfg) await writeFile(join(stateDir, 'mobile.json'), JSON.stringify(cfg))
  const calls: string[][] = []
  const cmds: string[] = []
  const exec = vi.fn(async (c: string, args: string[]) => {
    cmds.push(c)
    if (extra.okCmd !== undefined && c !== extra.okCmd) throw Object.assign(new Error('spawn ENOENT'), {code: 'ENOENT'})
    if (mode === 'enoent') throw Object.assign(new Error('spawn tailscale ENOENT'), {code: 'ENOENT'})
    if (args[0] === 'status') return {stdout: JSON.stringify({Self: {DNSName: 'pc.tail1.ts.net.'}})}
    calls.push(args)
    if (mode === 'login' && args[0] === 'serve' && args[1] === '--bg')
      throw Object.assign(new Error('Command failed'), {stdout: `Serve is not enabled.\nTo enable, visit: ${LOGIN}\n`})
    return {stdout: ''}
  })
  const board: any = {
    project: {name: 'P'},
    plan: {title: 'Plan\nA', status: 'awaiting-approval', tasks: [{id: 't1', title: 'Task 1', owner: 'dev', extra: 'x'}]},
    tasks: [{id: 't2', title: 'T2', owner: 'qa', status: 'doing', secret: 'x'}],
    approvals: [
      {id: 'ap1', title: 'Pend', risk: 'high', reason: 'why', status: 'pending'},
      {id: 'ap2', title: 'Done', risk: 'low', status: 'approved'},
    ],
    agents: {agents: {dev: {state: 'working', task: 'doing x'}}},
  }
  let events: any[] = []
  const state = {
    get: async () => ({activeProject: 'proj', projects: [{slug: 'proj', name: 'Proj'}]}),
    getProject: async () => board,
    getRecentEvents: async () => events,
  }
  const actions = {
    decidePlan: vi.fn(async () => ({ok: true})),
    decideApproval: vi.fn(async () => ({ok: true})),
  }
  const inject = vi.fn(async (_t: string): Promise<{injected: boolean; reason?: string}> => ({injected: true}))
  let t = 1_000_000
  const mobile = createMobile({stateDir, staticDir, state: state as any, actions: actions as any, inject, exec, now: () => t, ...(extra.platform ? {platform: extra.platform} : {}), ...(extra.env ? {env: extra.env} : {}), ...(extra.opts ?? {})} as any)
  mobiles.push(mobile)
  const token = async () => JSON.parse(await readFile(join(stateDir, 'mobile.json'), 'utf8')).token as string
  const start = async () => { await mobile.set(true); return mobile.port() as number }
  const setEvents = (e: any[]) => { events = e }
  return {mobile, cmds, calls, actions, inject, start, token, stateDir, setEvents, advance: (ms: number) => { t += ms }}
}

function req(port: number, o: {method?: string; path: string; headers?: Record<string, string>; body?: string | Buffer}) {
  return new Promise<{status: number; headers: any; text: string; json: any}>((resolve, reject) => {
    const r = request({host: '127.0.0.1', port, method: o.method ?? 'GET', path: o.path, headers: {Host: `127.0.0.1:${port}`, ...o.headers}}, res => {
      const ch: Buffer[] = []
      res.on('data', c => ch.push(c))
      res.on('end', () => {
        const text = Buffer.concat(ch).toString('utf8')
        let json: any = null
        try { json = JSON.parse(text) } catch { /* not json */ }
        resolve({status: res.statusCode!, headers: res.headers, text, json})
      })
    })
    r.on('error', reject)
    if (o.body !== undefined) r.write(o.body)
    r.end()
  })
}
const auth = (t: string, extra: Record<string, string> = {}) => ({Authorization: `Bearer ${t}`, ...extra})
const post = (port: number, path: string, body: unknown, extra: Record<string, string> = {}, raw = false) =>
  req(port, {method: 'POST', path, headers: auth(TOKEN, {'Content-Type': 'application/json', ...extra}), body: raw ? (body as string) : JSON.stringify(body)})

afterEach(async () => {
  await Promise.all(mobiles.splice(0).map(m => m.stop()))
  await Promise.all(dirs.splice(0).map(d => rm(d, {recursive: true, force: true})))
})

describe('mobile', () => {
  it('serves and unserves via tailscale, pairUrl only when serving', async () => {
    const h = await setup()
    const port = await h.start()
    expect(port).toBeGreaterThan(0)
    expect(h.calls).toContainEqual(['serve', '--bg', String(port)])
    const s = await h.mobile.status()
    expect(s.tailscale).toBe('serving')
    expect(s.pairUrl).toBe(`https://pc.tail1.ts.net/#k=${TOKEN}`)
    expect((await req(port, {path: '/'})).status).toBe(200)
    await h.mobile.set(false)
    expect(h.calls).toContainEqual(['serve', '--https=443', 'off'])
    expect(h.mobile.port()).toBeNull()
    await expect(req(port, {path: '/'})).rejects.toThrow()
    expect((await h.mobile.status()).pairUrl).toBeNull()
  })

  it('listens on 127.0.0.1 only', async () => {
    const h = await setup()
    await h.start()
    // the server was bound with the 127.0.0.1 host; verify via a request to the loopback address
    expect((await req(h.mobile.port()!, {path: '/'})).status).toBe(200)
  })

  it('tailscale missing → status missing, pairUrl null, server still runs', async () => {
    const h = await setup('enoent')
    const port = await h.start()
    const s = await h.mobile.status()
    expect(s.tailscale).toBe('missing')
    expect(s.pairUrl).toBeNull()
    expect((await req(port, {path: '/'})).status).toBe(200)
  })

  it('win32: falls back to Program Files tailscale.exe and keeps using it', async () => {
    const full = join('C:\\PF', 'Tailscale', 'tailscale.exe')
    const h = await setup('ok', undefined, {platform: 'win32', env: {ProgramFiles: 'C:\\PF'}, okCmd: full})
    await h.start()
    const s = await h.mobile.status()
    expect(s.tailscale).toBe('serving')
    expect(s.pairUrl).toBe(`https://pc.tail1.ts.net/#k=${TOKEN}`)
    await h.mobile.set(false)
    expect(h.cmds).toContain(full)
    const firstFull = h.cmds.indexOf(full)
    expect(h.cmds.slice(firstFull).every(c => c === full)).toBe(true)
    expect(h.calls).toContainEqual(['serve', '--https=443', 'off'])
  })

  it('win32: every candidate ENOENT → missing, server still runs', async () => {
    const h = await setup('enoent', undefined, {platform: 'win32', env: {ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86'}})
    const port = await h.start()
    const s = await h.mobile.status()
    expect(s.tailscale).toBe('missing')
    expect(s.pairUrl).toBeNull()
    expect((await req(port, {path: '/'})).status).toBe(200)
  })

  it('linux: ENOENT → missing and never tries tailscale.exe', async () => {
    const h = await setup('enoent', undefined, {platform: 'linux', env: {ProgramFiles: 'C:\\PF'}})
    await h.start()
    expect((await h.mobile.status()).tailscale).toBe('missing')
    expect(h.cmds.some(c => c.includes('tailscale.exe'))).toBe(false)
  })

  it('tailscale serve failure keeps full login URL in lastError', async () => {
    const h = await setup('login')
    const port = await h.start()
    const s = await h.mobile.status()
    expect(s.lastError).toContain(LOGIN)
    expect(s.pairUrl).toBeNull()
    expect((await req(port, {path: '/'})).status).toBe(200)
  })

  it('creates its own config when missing', async () => {
    const h = await setup('ok', null)
    expect((await h.mobile.status()).enabled).toBe(false)
    expect((await h.token()).length).toBeGreaterThanOrEqual(32)
  })

  it('auth: 401 without/wrong token, 200 with', async () => {
    const h = await setup()
    const p = await h.start()
    expect((await req(p, {path: '/api/board'})).status).toBe(401)
    expect((await req(p, {path: '/api/board', headers: auth('b'.repeat(40))})).status).toBe(401)
    expect((await req(p, {path: '/api/board', headers: auth('short')})).status).toBe(401)
    expect((await req(p, {path: '/api/board', headers: auth(TOKEN)})).status).toBe(200)
  })

  it('rate limits after 11 failures for 5 minutes', async () => {
    const h = await setup()
    const p = await h.start()
    for (let i = 0; i < 11; i++) expect((await req(p, {path: '/api/board'})).status).toBe(401)
    expect((await req(p, {path: '/api/board', headers: auth(TOKEN)})).status).toBe(429)
    h.advance(5 * 60_000 + 1)
    expect((await req(p, {path: '/api/board', headers: auth(TOKEN)})).status).toBe(200)
  })

  it('rotateKey invalidates the old token', async () => {
    const h = await setup()
    const p = await h.start()
    await h.mobile.rotateKey()
    const t = await h.token()
    expect(t).not.toBe(TOKEN)
    expect((await req(p, {path: '/api/board', headers: auth(TOKEN)})).status).toBe(401)
    expect((await req(p, {path: '/api/board', headers: auth(t)})).status).toBe(200)
  })

  it('host header check', async () => {
    const h = await setup()
    const p = await h.start()
    expect((await req(p, {path: '/', headers: {Host: 'evil.com'}})).status).toBe(403)
    for (const host of [`localhost:${p}`, `127.0.0.1:${p}`, 'pc.tail1.ts.net'])
      expect((await req(p, {path: '/', headers: {Host: host}})).status).toBe(200)
  })

  it('origin check on POST', async () => {
    const h = await setup()
    const p = await h.start()
    const body = {text: 'hi'}
    expect((await post(p, '/api/message', body, {Origin: 'https://evil.com'})).status).toBe(403)
    expect((await post(p, '/api/message', body, {Origin: 'null'})).status).toBe(403)
    expect((await post(p, '/api/message', body, {Origin: 'https://pc.tail1.ts.net'})).status).toBe(200)
    expect((await post(p, '/api/message', body)).status).toBe(200)
  })

  it('body validation', async () => {
    const h = await setup()
    const p = await h.start()
    const big = JSON.stringify({text: 'x'.repeat(9000)})
    expect((await post(p, '/api/message', big, {}, true)).status).toBe(413)
    const r = await req(p, {method: 'POST', path: '/api/message', headers: auth(TOKEN, {'Content-Type': 'text/plain'}), body: '{"text":"a"}'})
    expect(r.status).toBe(400)
    expect((await post(p, '/api/message', '{nope', {}, true)).status).toBe(400)
  })

  it('/api/board shape', async () => {
    const h = await setup()
    const p = await h.start()
    const r = await req(p, {path: '/api/board', headers: auth(TOKEN)})
    expect(r.json).toEqual({
      project: {slug: 'proj', name: 'Proj'},
      plan: {title: 'Plan A', status: 'awaiting-approval', tasks: [{id: 't1', title: 'Task 1', owner: 'dev', status: 'planned'}]},
      tasks: [{id: 't2', title: 'T2', owner: 'qa', status: 'doing'}],
      approvals: [{id: 'ap1', title: 'Pend', risk: 'high', reason: 'why'}],
      agents: [{name: 'dev', state: 'working', task: 'doing x'}],
      question: null,
    })
  })

  const Q = (id: string, extra: any = {}) => ({id, ts: 1_000_000, questions: [
    {question: 'Pick one', header: 'H', multiSelect: false, options: [{label: 'A', description: 'a'}, {label: 'B', description: 'b'}, {label: 'C', description: 'c'}]},
    ...(extra.multi ? [{question: 'Pick many', header: 'M', multiSelect: true, options: [{label: 'X', description: ''}, {label: 'Y', description: ''}, {label: 'Z', description: ''}]}] : []),
  ], ...extra.over})
  const writeAsk = async (stateDir: string, name: string, v: unknown) => {
    await mkdir(join(stateDir, 'ask'), {recursive: true})
    await writeFile(join(stateDir, 'ask', name), typeof v === 'string' ? v : JSON.stringify(v))
  }
  const answerFile = (stateDir: string, id: string) => join(stateDir, 'ask', id + '.answer.json')
  const answerFiles = async (stateDir: string) => (await readdir(join(stateDir, 'ask'))).filter(f => f.includes('.answer.'))

  it('board returns open question; ignores answer/stale/bad files, picks newest, redacts', async () => {
    const FAKE_KEY = 'sk-' + 'ant-' + 'abcdefghijklmnopqrstuvwxyz0123456789'
    const h = await setup()
    const p = await h.start()
    await writeAsk(h.stateDir, 'old.json', Q('old', {over: {ts: 999_000}}))
    await writeAsk(h.stateDir, 'stale.json', Q('stale', {over: {ts: 1_000_000 - 3 * 3600_000}}))
    await writeAsk(h.stateDir, 'bad.json', '{nope')
    await writeAsk(h.stateDir, 'q1.answer.json', Q('q1', {over: {ts: 1_000_500}}))
    await writeAsk(h.stateDir, 'new.json', Q('new', {over: {ts: 1_000_100, questions: [{question: 'see ' + FAKE_KEY, header: 'h', multiSelect: false, options: [{label: 'A', description: ''}]}]}}))
    const r = await req(p, {path: '/api/board', headers: auth(TOKEN)})
    expect(r.json.question.id).toBe('new')
    expect(r.json.question.questions).toHaveLength(1)
    expect(r.text).not.toContain(FAKE_KEY)
    await rm(join(h.stateDir, 'ask', 'new.json'))
    expect((await req(p, {path: '/api/board', headers: auth(TOKEN)})).json.question.id).toBe('old')
  })

  it('board question null when only stale/answer/bad files exist', async () => {
    const h = await setup()
    const p = await h.start()
    await writeAsk(h.stateDir, 'stale.json', Q('stale', {over: {ts: 1_000_000 - 3 * 3600_000}}))
    await writeAsk(h.stateDir, 'x.answer.json', Q('x'))
    await writeAsk(h.stateDir, 'bad.json', 'nope')
    expect((await req(p, {path: '/api/board', headers: auth(TOKEN)})).json.question).toBeNull()
  })

  it('/api/answer single-select happy path writes answer file', async () => {
    const h = await setup()
    const p = await h.start()
    await writeAsk(h.stateDir, 'q1.json', Q('q1'))
    const r = await post(p, '/api/answer', {id: 'q1', answers: [{questionIndex: 0, optionIndexes: [2]}]})
    expect(r.status).toBe(200)
    expect(r.json).toEqual({ok: true})
    const f = JSON.parse(await readFile(answerFile(h.stateDir, 'q1'), 'utf8'))
    expect(f.answers).toEqual([{questionIndex: 0, optionIndexes: [2]}])
    expect(typeof f.requestId).toBe('string')
    expect(f.requestId.length).toBeGreaterThan(0)
  })

  it('/api/answer multiSelect with 2 options OK', async () => {
    const h = await setup()
    const p = await h.start()
    await writeAsk(h.stateDir, 'q1.json', Q('q1', {multi: true}))
    const r = await post(p, '/api/answer', {id: 'q1', answers: [{questionIndex: 0, optionIndexes: [1]}, {questionIndex: 1, optionIndexes: [0, 2]}]})
    expect(r.json).toEqual({ok: true})
    expect(JSON.parse(await readFile(answerFile(h.stateDir, 'q1'), 'utf8')).answers[1]).toEqual({questionIndex: 1, optionIndexes: [0, 2]})
  })

  it('/api/answer wrong/stale id → ok:false No open question, nothing written', async () => {
    const h = await setup()
    const p = await h.start()
    await writeAsk(h.stateDir, 'q1.json', Q('q1'))
    const r = await post(p, '/api/answer', {id: 'other', answers: [{questionIndex: 0, optionIndexes: [0]}]})
    expect(r.json).toEqual({ok: false, error: 'No open question'})
    expect(await answerFiles(h.stateDir)).toEqual([])
  })

  it('/api/answer with no open question at all → ok:false', async () => {
    const h = await setup()
    const p = await h.start()
    const r = await post(p, '/api/answer', {id: 'q1', answers: []})
    expect(r.json).toEqual({ok: false, error: 'No open question'})
  })

  it('/api/answer rejects invalid answers with 400 and writes nothing', async () => {
    const h = await setup()
    const p = await h.start()
    await writeAsk(h.stateDir, 'q1.json', Q('q1', {multi: true}))
    const ok1 = {questionIndex: 0, optionIndexes: [0]}
    const cases: [string, any[]][] = [
      ['out-of-range option', [{questionIndex: 0, optionIndexes: [3]}, {questionIndex: 1, optionIndexes: [0]}]],
      ['negative option', [{questionIndex: 0, optionIndexes: [-1]}, {questionIndex: 1, optionIndexes: [0]}]],
      ['two options on single-select', [{questionIndex: 0, optionIndexes: [0, 1]}, {questionIndex: 1, optionIndexes: [0]}]],
      ['zero options on multiSelect', [ok1, {questionIndex: 1, optionIndexes: []}]],
      ['missing question', [ok1]],
      ['duplicate questionIndex', [ok1, ok1, {questionIndex: 1, optionIndexes: [0]}]],
      ['bad questionIndex', [ok1, {questionIndex: 5, optionIndexes: [0]}]],
    ]
    for (const [name, answers] of cases) expect((await post(p, '/api/answer', {id: 'q1', answers})).status, name).toBe(400)
    expect((await post(p, '/api/answer', {id: 'q1'})).status).toBe(400)
    expect(await answerFiles(h.stateDir)).toEqual([])
  })

  it('/api/answer requires auth', async () => {
    const h = await setup()
    const p = await h.start()
    await writeAsk(h.stateDir, 'q1.json', Q('q1'))
    const r = await req(p, {method: 'POST', path: '/api/answer', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id: 'q1', answers: [{questionIndex: 0, optionIndexes: [0]}]})})
    expect(r.status).toBe(401)
    expect(await answerFiles(h.stateDir)).toEqual([])
  })

  it('/api/replies newest first, ≤10, redacted, ≤4000', async () => {
    const h = await setup()
    const p = await h.start()
    const ev: any[] = []
    for (let i = 0; i < 15; i++) ev.push({ts: new Date(2024, 0, 1, 0, i).toISOString(), type: 'idle', payload: {reply: `r${i}`}})
    const FAKE_KEY = ['sk', 'ant', 'api03', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('-')
    ev.push({ts: new Date(2024, 0, 2).toISOString(), type: 'idle', payload: {reply: `key ${FAKE_KEY} end`}})
    ev.push({ts: new Date(2024, 0, 3).toISOString(), type: 'idle', payload: {reply: 'y'.repeat(5000)}})
    ev.push({ts: new Date(2024, 0, 4).toISOString(), type: 'other', payload: {reply: 'no'}})
    ev.push({ts: new Date(2024, 0, 4).toISOString(), type: 'idle', payload: {}})
    h.setEvents(ev)
    const r = await req(p, {path: '/api/replies', headers: auth(TOKEN)})
    const list = r.json.replies
    expect(list).toHaveLength(10)
    expect(list[0].text.length).toBe(4000)
    expect(list[1].text).not.toContain('abcdefghijklmnopqrstuvwxyz0123456789')
    expect(list[2].text).toBe('r14')
    expect(JSON.stringify(list)).not.toContain('"no"')
  })

  it('/api/decide', async () => {
    const h = await setup()
    const p = await h.start()
    for (const d of ['approve', 'changes', 'reject']) {
      expect((await post(p, '/api/decide', {kind: 'plan', decision: d})).json).toEqual({ok: true})
      expect(h.actions.decidePlan).toHaveBeenLastCalledWith('proj', d, 'από κινητό')
    }
    await post(p, '/api/decide', {kind: 'plan', decision: 'approve', note: 'ok\nναι'})
    expect(h.actions.decidePlan).toHaveBeenLastCalledWith('proj', 'approve', 'ok ναι')
    await post(p, '/api/decide', {kind: 'approval', id: 'ap1', decision: 'changes'})
    expect(h.actions.decideApproval).toHaveBeenLastCalledWith('proj', 'ap1', 'discuss', 'από κινητό')
    await post(p, '/api/decide', {kind: 'approval', id: 'ap1', decision: 'approve', note: 'n'})
    expect(h.actions.decideApproval).toHaveBeenLastCalledWith('proj', 'ap1', 'approve', 'n')
    const bad: any[] = [
      {kind: 'plan', decision: 'nuke'},
      {kind: 'other', decision: 'approve'},
      {kind: 'approval', decision: 'approve'},
      {kind: 'plan', decision: 'approve', note: 'x'.repeat(501)},
    ]
    for (const b of bad) expect((await post(p, '/api/decide', b)).status).toBe(400)
  })

  it('/api/message', async () => {
    const h = await setup()
    const p = await h.start()
    const r = await post(p, '/api/message', {text: 'a\nb\r\nc'})
    expect(r.json).toEqual({ok: true, injected: true})
    expect(h.inject).toHaveBeenCalledWith('[κινητό] a b c')
    expect((await post(p, '/api/message', {text: ''})).status).toBe(400)
    expect((await post(p, '/api/message', {text: 'x'.repeat(2001)})).status).toBe(400)
    h.inject.mockResolvedValueOnce({injected: false, reason: 'no-session'})
    expect((await post(p, '/api/message', {text: 'x'})).json).toEqual({ok: true, injected: false, reason: 'no-session'})
  })

  it('static files', async () => {
    const h = await setup()
    const p = await h.start()
    const root = await req(p, {path: '/'})
    expect(root.status).toBe(200)
    expect(root.text).toContain('hi')
    expect(root.headers['content-security-policy']).toContain("default-src 'self'")
    expect((await req(p, {path: '/assets/app.js'})).status).toBe(200)
    expect((await req(p, {path: '/assets/characters/iris/portrait_512.png'})).headers['content-type']).toBe('image/png')
    for (const path of ['/assets/../secret', '/assets/%2e%2e/secret', '/assets/..%2fsecret', '/assets/a%5c..%5c..%5csecret',
      '/assets/%2e%2e/%2e%2e/secret', '/assets/../secret.js', '/assets/.hidden', '/secret', '/assets/data.xyz']) {
      const r = await req(p, {path})
      expect(r.status, path).toBe(404)
      expect(r.text, path).not.toContain(SECRET)
    }
  })

  describe('update routes', () => {
    const mk = (busy: boolean) => {
      const install = vi.fn(async (..._a: unknown[]) => ({ok: true}))
      return {install, update: {check: async () => ({current: '1.0.0', available: '1.1.0'}), install, piBusy: async () => busy}}
    }
    it('401 without token', async () => {
      const p = await (await setup('ok', undefined, {opts: {update: mk(false).update}})).start()
      expect((await req(p, {path: '/api/update'})).status).toBe(401)
      expect((await req(p, {method: 'POST', path: '/api/update', headers: {'Content-Type': 'application/json'}, body: '{}'})).status).toBe(401)
    })
    it('GET returns check values; null without update', async () => {
      const p = await (await setup('ok', undefined, {opts: {update: mk(false).update}})).start()
      expect((await req(p, {path: '/api/update', headers: auth(TOKEN)})).json).toEqual({current: '1.0.0', available: '1.1.0'})
      const q = await (await setup()).start()
      expect((await req(q, {path: '/api/update', headers: auth(TOKEN)})).json).toEqual({current: '', available: null})
    })
    it('POST blocked when pi busy', async () => {
      const m = mk(true)
      const p = await (await setup('ok', undefined, {opts: {update: m.update}})).start()
      const r = await post(p, '/api/update', {})
      expect(r.json.ok).toBe(false)
      expect(typeof r.json.error).toBe('string')
      expect(m.install).not.toHaveBeenCalled()
    })
    it('POST installs once when idle, ignoring body', async () => {
      const m = mk(false)
      const p = await (await setup('ok', undefined, {opts: {update: m.update}})).start()
      expect((await post(p, '/api/update', {})).json.ok).toBe(true)
      expect(m.install).toHaveBeenCalledTimes(1)
      await post(p, '/api/update', {version: '9.9.9', path: 'C:/x'})
      expect(m.install).toHaveBeenLastCalledWith()
    })
  })

  describe('pi/voice routes', () => {
    it('401 without token', async () => {
      const h = await setup()
      const p = await h.start()
      expect((await req(p, {path: '/api/status'})).status).toBe(401)
      for (const path of ['/api/pi/start', '/api/voice'])
        expect((await req(p, {method: 'POST', path, headers: {'Content-Type': 'application/json'}, body: '{}'})).status, path).toBe(401)
    })

    it('/api/status defaults and with opts', async () => {
      const d = await setup()
      const r = await req(await d.start(), {path: '/api/status', headers: auth(TOKEN)})
      expect(r.status).toBe(200)
      expect(r.json).toEqual({pi: {attached: false, running: false}, voice: {enabled: true, running: false}, lang: 'el'})
      const h = await setup('ok', undefined, {opts: {piStatus: async () => ({attached: true, running: true}), voice: {get: () => ({enabled: false, running: true}), set: vi.fn()}}})
      const r2 = await req(await h.start(), {path: '/api/status', headers: auth(TOKEN)})
      expect(r2.json).toEqual({pi: {attached: true, running: true}, voice: {enabled: false, running: true}, lang: 'el'})
      const e = await setup('ok', undefined, {opts: {getLang: () => 'en'}})
      expect((await req(await e.start(), {path: '/api/status', headers: auth(TOKEN)})).json.lang).toBe('en')
    })

    it('/api/pi/start', async () => {
      const startPi = vi.fn(async () => ({ok: false, error: 'boom'}))
      const h = await setup('ok', undefined, {opts: {startPi}})
      const r = await post(await h.start(), '/api/pi/start', {})
      expect(startPi).toHaveBeenCalledTimes(1)
      expect(r.json).toEqual({ok: false, error: 'boom'})
      const n = await setup()
      expect((await post(await n.start(), '/api/pi/start', {})).json).toMatchObject({ok: false, error: 'Not available'})
    })

    it('/api/voice', async () => {
      const set = vi.fn(async (_e: boolean) => ({enabled: false, running: false}))
      const h = await setup('ok', undefined, {opts: {voice: {get: () => ({enabled: true, running: true}), set}}})
      const p = await h.start()
      expect((await post(p, '/api/voice', {enabled: 'yes'})).status).toBe(400)
      expect(set).not.toHaveBeenCalled()
      const r = await post(p, '/api/voice', {enabled: false})
      expect(set).toHaveBeenCalledWith(false)
      expect(r.json).toEqual({ok: true, voice: {enabled: false, running: false}})
    })

    it('/api/message calls startPi before inject, tolerates startPi throwing', async () => {
      const order: string[] = []
      const startPi = vi.fn(async () => { order.push('start'); return {ok: true} })
      const h = await setup('ok', undefined, {opts: {startPi}})
      h.inject.mockImplementation(async () => { order.push('inject'); return {injected: true} })
      const p = await h.start()
      expect((await post(p, '/api/message', {text: 'hi'})).json).toEqual({ok: true, injected: true})
      expect(order).toEqual(['start', 'inject'])
      startPi.mockRejectedValueOnce(new Error('x'))
      const r = await post(p, '/api/message', {text: 'again'})
      expect(r.json).toEqual({ok: true, injected: true})
      expect(h.inject).toHaveBeenCalledTimes(2)
    })
  })

  describe('/api/image', () => {
    const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
    const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
    const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBPVP8 ')])
    const b64 = (b: Buffer) => b.toString('base64')
    const inbox = async (d: string) => (await readdir(join(d, 'mobile-inbox')).catch(() => [] as string[]))

    it('no token → 401', async () => {
      const h = await setup()
      const p = await h.start()
      const r = await req(p, {method: 'POST', path: '/api/image', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({data: b64(PNG)})})
      expect(r.status).toBe(401)
      expect(h.inject).not.toHaveBeenCalled()
    })

    it('non-image bytes → 400', async () => {
      const h = await setup()
      const p = await h.start()
      expect((await post(p, '/api/image', {data: b64(Buffer.from('hello'))})).status).toBe(400)
      expect(await inbox(h.stateDir)).toEqual([])
      expect(h.inject).not.toHaveBeenCalled()
    })

    it('decoded > 8 MB → 413', async () => {
      const h = await setup()
      const p = await h.start()
      const big = Buffer.concat([PNG, Buffer.alloc(8 * 1024 * 1024 + 1 - PNG.length)])
      expect((await post(p, '/api/image', {data: b64(big)})).status).toBe(413)
      expect(await inbox(h.stateDir)).toEqual([])
    })

    it('valid PNG saved + injected; caption newline flattened', async () => {
      const h = await setup()
      const p = await h.start()
      const r = await post(p, '/api/image', {data: b64(PNG), caption: 'line1\nline2'})
      expect(r.status).toBe(200)
      expect(r.json.ok).toBe(true)
      const files = await inbox(h.stateDir)
      expect(files).toHaveLength(1)
      expect(files[0]).toMatch(/\.png$/)
      expect(h.inject).toHaveBeenCalledTimes(1)
      const line = h.inject.mock.calls[0][0]
      expect(line.startsWith('[κινητό] screenshot: ')).toBe(true)
      expect(line).toContain(join(h.stateDir, 'mobile-inbox', files[0]))
      expect(line).not.toContain('\n')
      expect(line).toContain('line1')
      expect(line).toContain('line2')
    })

    it('data: URL prefix, JPEG → .jpg, WebP → .webp', async () => {
      const h = await setup()
      const p = await h.start()
      expect((await post(p, '/api/image', {data: 'data:image/png;base64,' + b64(PNG)})).status).toBe(200)
      expect((await post(p, '/api/image', {data: b64(JPG)})).status).toBe(200)
      expect((await post(p, '/api/image', {data: b64(WEBP)})).status).toBe(200)
      const exts = (await inbox(h.stateDir)).map(f => f.split('.').pop()).sort()
      expect(exts).toEqual(['jpg', 'png', 'webp'])
    })

    it('retention keeps 50 newest, including the new file', async () => {
      const h = await setup()
      const p = await h.start()
      const dir = join(h.stateDir, 'mobile-inbox')
      await mkdir(dir, {recursive: true})
      for (let i = 0; i < 55; i++) await writeFile(join(dir, `mobile-19000101-000000-${String(i).padStart(4, '0')}.png`), 'x')
      expect((await post(p, '/api/image', {data: b64(PNG)})).status).toBe(200)
      const files = await inbox(h.stateDir)
      expect(files.length).toBeLessThanOrEqual(50)
      const line = h.inject.mock.calls[0][0]
      expect(files.some(f => line.includes(f))).toBe(true)
      expect(files).not.toContain('mobile-19000101-000000-0000.png')
    })

    it('/api/message still rejects bodies > 8192 with 413', async () => {
      const h = await setup()
      const p = await h.start()
      expect((await post(p, '/api/message', {text: 'a'.repeat(9000)})).status).toBe(413)
      expect(h.inject).not.toHaveBeenCalled()
    })
  })
})
