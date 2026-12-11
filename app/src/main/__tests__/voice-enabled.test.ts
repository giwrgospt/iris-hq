// index.ts (Electron entry: setVoiceEnabled, voice:getEnabled/setEnabled IPC) is not importable under vitest.
// What is testable: the phone path in mobile.ts that shares the same get/set contract.
import {afterEach, describe, expect, it, vi} from 'vitest'
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {request} from 'node:http'
import {createMobile} from '../mobile'

const TOKEN = 'b'.repeat(40)
const dirs: string[] = []
const mobiles: any[] = []

async function setup(voice: any) {
  const root = await mkdtemp(join(tmpdir(), 'voice-'))
  dirs.push(root)
  const stateDir = join(root, 'state'), staticDir = join(root, 'static')
  await mkdir(stateDir, {recursive: true}); await mkdir(staticDir, {recursive: true})
  await writeFile(join(stateDir, 'mobile.json'), JSON.stringify({enabled: false, port: 0, token: TOKEN}))
  const m = createMobile({
    stateDir, staticDir, state: {get: async () => ({activeProject: 'p', projects: []}), getProject: async () => ({}), getRecentEvents: async () => []} as any,
    actions: {} as any, inject: async () => ({injected: true}),
    exec: async (_c: string, a: string[]) => a[0] === 'status' ? {stdout: JSON.stringify({Self: {DNSName: 'pc.ts.net.'}})} : {stdout: ''},
    voice,
  } as any)
  mobiles.push(m)
  await m.set(true)
  return m.port() as number
}
const call = (port: number, method: string, path: string, body?: unknown) => new Promise<{status: number; json: any}>((res, rej) => {
  const r = request({host: '127.0.0.1', port, method, path, headers: {Host: `127.0.0.1:${port}`, Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json'}}, s => {
    let t = ''; s.on('data', c => (t += c)); s.on('end', () => { let json: any = null; try { json = JSON.parse(t) } catch {} res({status: s.statusCode!, json}) })
  })
  r.on('error', rej); if (body !== undefined) r.write(JSON.stringify(body)); r.end()
})

afterEach(async () => {
  await Promise.all(mobiles.splice(0).map(m => m.stop()))
  await Promise.all(dirs.splice(0).map(d => rm(d, {recursive: true, force: true})))
})

describe('voice enabled via phone path (shared get/set)', () => {
  it('toggle off then on round-trips through status', async () => {
    let state = {enabled: true, running: true}
    const set = vi.fn(async (on: boolean) => (state = {enabled: on, running: on}))
    const p = await setup({get: () => state, set})
    expect((await call(p, 'GET', '/api/status')).json.voice).toEqual({enabled: true, running: true})
    expect((await call(p, 'POST', '/api/voice', {enabled: false})).json).toEqual({ok: true, voice: {enabled: false, running: false}})
    expect((await call(p, 'GET', '/api/status')).json.voice).toEqual({enabled: false, running: false})
    await call(p, 'POST', '/api/voice', {enabled: true})
    expect(set.mock.calls).toEqual([[false], [true]])
    expect((await call(p, 'GET', '/api/status')).json.voice.enabled).toBe(true)
  })
  it.each([['yes'], [1], [null], [undefined]])('rejects non-boolean %s with 400 and does not call set', async v => {
    const set = vi.fn()
    const p = await setup({get: () => ({enabled: true, running: false}), set})
    expect((await call(p, 'POST', '/api/voice', {enabled: v})).status).toBe(400)
    expect(set).not.toHaveBeenCalled()
  })
  it('without a voice backend: status defaults to enabled, set reports Not available', async () => {
    const p = await setup(undefined)
    expect((await call(p, 'GET', '/api/status')).json.voice).toEqual({enabled: true, running: false})
    expect((await call(p, 'POST', '/api/voice', {enabled: false})).json).toMatchObject({ok: false, error: 'Not available'})
  })
})
