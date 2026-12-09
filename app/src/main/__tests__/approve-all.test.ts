import {afterEach, describe, expect, it, vi} from 'vitest'
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {request} from 'node:http'
import {createActions} from '../actions'
import {createMobile} from '../mobile'

const dirs: string[] = []
const mobiles: any[] = []
const TOKEN = 'a'.repeat(40)

async function actionsSetup(approvals: any[], plan?: any, wrapped = false) {
  const root = await mkdtemp(join(tmpdir(), 'approve-all-'))
  dirs.push(root)
  const stateDir = join(root, 'state')
  await mkdir(join(stateDir, 'proj'), {recursive: true})
  await writeFile(join(stateDir, 'registry.json'), JSON.stringify({projects: [{slug: 'proj', name: 'Proj', path: root}]}))
  const apFile = join(stateDir, 'proj', 'approvals.json')
  await writeFile(apFile, JSON.stringify(wrapped ? {approvals} : approvals))
  const planFile = join(stateDir, 'proj', 'plan.json')
  if (plan) await writeFile(planFile, JSON.stringify(plan))
  const inject = vi.fn(async (_t: string) => ({injected: true}))
  const tty = {status: async () => ({piRunning: true, attached: true}), inject}
  const state = {
    registry: async () => JSON.parse(await readFile(join(stateDir, 'registry.json'), 'utf8')).projects,
    path: (n: string) => join(stateDir, n),
    projectFile: (slug: string, n: string) => join(stateDir, slug, `${n}.json`),
    setActiveProject: async () => ({ok: true}),
  }
  const actions = createActions(state as any, tty as any, root)
  const read = async (f: string) => JSON.parse(await readFile(f, 'utf8'))
  return {actions, inject, apFile, planFile, stateDir, read}
}

const ap = (id: string, title: string, status: string) => ({id, title, risk: 'low', status})

describe('approveAllApprovals', () => {
  it('approves only pending rows; others unchanged; count 2; one inject', async () => {
    const rejected = {...ap('r1', 'REJECTED-ITEM', 'rejected'), decidedAt: 'old-r'}
    const approved = {...ap('a1', 'APPROVED-ITEM', 'approved'), decidedAt: 'old-a'}
    const h = await actionsSetup([ap('p1', 'Pending One', 'pending'), rejected, ap('p2', 'Pending Two', 'pending'), approved])
    const r: any = await h.actions.approveAllApprovals('proj', 'go')
    expect(r.ok).toBe(true)
    expect(r.count).toBe(2)
    const rows = await h.read(h.apFile)
    expect(rows.map((x: any) => x.status)).toEqual(['approved', 'rejected', 'approved', 'approved'])
    expect(rows[0].decidedAt).toEqual(expect.any(String))
    expect(rows[2].decidedAt).toEqual(expect.any(String))
    expect(rows[1]).toEqual(rejected)
    expect(rows[3]).toEqual(approved)
    expect(h.inject).toHaveBeenCalledTimes(1)
    const text: string = h.inject.mock.calls[0][0]
    expect(text).toContain('Pending One')
    expect(text).toContain('Pending Two')
    expect(text).toContain('approvals approve (2)')
    expect(text).not.toContain('REJECTED-ITEM')
    expect(text).not.toContain('APPROVED-ITEM')
  })

  it('handles the {approvals:[...]} file shape', async () => {
    const h = await actionsSetup([ap('p1', 'W', 'pending')], undefined, true)
    expect(((await h.actions.approveAllApprovals('proj', 'n')) as any).count).toBe(1)
    const f = await h.read(h.apFile)
    expect(f.approvals[0].status).toBe('approved')
  })

  it('leaves plan.json awaiting-approval untouched', async () => {
    const plan = {title: 'P', status: 'awaiting-approval', tasks: [{id: 't1', title: 'T', owner: 'dev', files: []}]}
    const h = await actionsSetup([ap('p1', 'X', 'pending')], plan)
    await h.actions.approveAllApprovals('proj', 'n')
    expect(await h.read(h.planFile)).toEqual(plan)
  })

  it('no pending → no_pending_approval, count 0, no inject, file unchanged', async () => {
    const rows = [ap('a1', 'A', 'approved'), ap('r1', 'R', 'rejected')]
    const h = await actionsSetup(rows)
    expect(await h.actions.approveAllApprovals('proj', 'n')).toEqual({ok: false, error: 'no_pending_approval', count: 0})
    expect(h.inject).not.toHaveBeenCalled()
    expect(await h.read(h.apFile)).toEqual(rows)
  })

  it('unknown slug → unknown_project, no write, no inject', async () => {
    const rows = [ap('p1', 'X', 'pending')]
    const h = await actionsSetup(rows)
    expect(await h.actions.approveAllApprovals('nope', 'n')).toEqual({ok: false, error: 'unknown_project', count: 0})
    expect(h.inject).not.toHaveBeenCalled()
    expect(await h.read(h.apFile)).toEqual(rows)
  })

  it('many long titles → bounded message ending with "+K more"', async () => {
    const rows = Array.from({length: 40}, (_, i) => ap(`p${i}`, `T${i}-` + 'x'.repeat(300), 'pending'))
    const h = await actionsSetup(rows)
    const r: any = await h.actions.approveAllApprovals('proj', '')
    expect(r.count).toBe(40)
    expect(h.inject).toHaveBeenCalledTimes(1)
    const text: string = h.inject.mock.calls[0][0]
    expect(text.length).toBeLessThan(1700)
    expect(text).toMatch(/\| \+\d+ more\.\s*$/)
    const k = Number(/\+(\d+) more/.exec(text)![1])
    expect(k).toBeGreaterThan(0)
    expect(text).toContain('approvals approve (40)')
    expect(text).not.toContain('T39-')
  })
})

describe('mobile POST /api/decide all-approvals', () => {
  const http = (port: number, body: unknown) => new Promise<{status: number; json: any}>((resolve, reject) => {
    const r = request({host: '127.0.0.1', port, method: 'POST', path: '/api/decide', headers: {Host: `127.0.0.1:${port}`, Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json'}}, res => {
      const ch: Buffer[] = []
      res.on('data', c => ch.push(c))
      res.on('end', () => { const t = Buffer.concat(ch).toString('utf8'); let json: any = null; try { json = JSON.parse(t) } catch { /* */ } resolve({status: res.statusCode!, json}) })
    })
    r.on('error', reject)
    r.end(JSON.stringify(body))
  })
  async function mobileSetup() {
    const root = await mkdtemp(join(tmpdir(), 'approve-all-mobile-'))
    dirs.push(root)
    const stateDir = join(root, 'state'), staticDir = join(root, 'static')
    await mkdir(stateDir, {recursive: true})
    await mkdir(staticDir, {recursive: true})
    await writeFile(join(staticDir, 'mobile.html'), '<html></html>')
    await writeFile(join(stateDir, 'mobile.json'), JSON.stringify({enabled: false, port: 0, token: TOKEN}))
    const actions = {
      decidePlan: vi.fn(async () => ({ok: true})),
      decideApproval: vi.fn(async () => ({ok: true})),
      approveAllApprovals: vi.fn(async (_p: string, _n: string) => ({ok: true, count: 3})),
    }
    const state = {get: async () => ({activeProject: 'proj', projects: [{slug: 'proj', name: 'Proj'}]}), getProject: async () => ({}), getRecentEvents: async () => []}
    const exec = vi.fn(async () => ({stdout: JSON.stringify({Self: {DNSName: 'pc.tail1.ts.net.'}})}))
    const mobile = createMobile({stateDir, staticDir, state: state as any, actions: actions as any, inject: async () => ({injected: true}), exec, now: () => 1_000_000} as any)
    mobiles.push(mobile)
    await mobile.set(true)
    return {actions, port: mobile.port() as number}
  }

  it('valid request calls approveAllApprovals and returns {ok,count}', async () => {
    const h = await mobileSetup()
    const r = await http(h.port, {kind: 'all-approvals', decision: 'approve', note: 'ok'})
    expect(r.status).toBe(200)
    expect(r.json).toEqual({ok: true, count: 3})
    expect(h.actions.approveAllApprovals).toHaveBeenCalledTimes(1)
    expect(h.actions.approveAllApprovals.mock.calls[0][0]).toBe('proj')
    expect(h.actions.decideApproval).not.toHaveBeenCalled()
  })

  it.each([
    ['with an id', {kind: 'all-approvals', decision: 'approve', id: 'ap1'}],
    ['decision reject', {kind: 'all-approvals', decision: 'reject'}],
    ['decision changes', {kind: 'all-approvals', decision: 'changes'}],
    ['note too long', {kind: 'all-approvals', decision: 'approve', note: 'x'.repeat(501)}],
    ['non-string note', {kind: 'all-approvals', decision: 'approve', note: 5}],
  ])('rejects %s with 400 and does not call', async (_n, body) => {
    const h = await mobileSetup()
    const r = await http(h.port, body)
    expect(r.status).toBe(400)
    expect(h.actions.approveAllApprovals).not.toHaveBeenCalled()
  })
})

afterEach(async () => {
  await Promise.all(mobiles.splice(0).map(m => m.stop()))
  await Promise.all(dirs.splice(0).map(d => rm(d, {recursive: true, force: true})))
})
