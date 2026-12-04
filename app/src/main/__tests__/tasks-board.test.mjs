// Task board: decidePlan('approve') seeds tasks.json; hooks/telemetry.mjs moves tasks on spawn/done.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { createActions } from '../actions.ts'
import { receive } from '../../../../hooks/telemetry.mjs'

let dir, regFile
const SLUG = 'proj'
const tasksFile = () => join(dir, 'projects', SLUG, 'tasks.json')
const readTasks = async () => JSON.parse(await readFile(tasksFile(), 'utf8'))
const exists = async () => readFile(tasksFile(), 'utf8').then(() => true, () => false)

const tty = { status: async () => ({ piRunning: true, attached: true }), inject: async () => ({ injected: true }) }
const state = {
  registry: async () => JSON.parse(await readFile(regFile, 'utf8')).projects,
  path: n => join(dirname(regFile), n),
  projectFile: (slug, n) => join(dirname(regFile), 'projects', slug, `${n}.json`),
  setActiveProject: async () => ({ ok: true }),
}
const plan = tasks => ({ title: 'P', status: 'awaiting-approval', tasks })
const writePlan = p => writeFile(join(dir, 'projects', SLUG, 'plan.json'), JSON.stringify(p))
const T1 = [
  { id: 'a', title: 'A', owner: 'grim', files: ['src/a.ts'] },
  { id: 'b', title: 'B', owner: 'bug', files: ['test/b.mjs'] },
]
let actions

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tasks-board-'))
  await mkdir(join(dir, 'projects', SLUG), { recursive: true })
  await mkdir(join(dir, 'events'), { recursive: true })
  regFile = join(dir, 'registry.json')
  await writeFile(regFile, JSON.stringify({ projects: [{ slug: SLUG, name: SLUG, path: join(dir, 'work') }] }))
  await writeFile(join(dir, 'config.json'), JSON.stringify({ activeProject: SLUG }))
  actions = createActions(state, tty, dir)
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('decidePlan board seeding', () => {
  it('approve writes all plan tasks as planned', async () => {
    await writePlan(plan(T1))
    expect(await actions.decidePlan(SLUG, 'approve', '')).toMatchObject({ ok: true })
    const board = await readTasks()
    expect(board.map(({ since, ...t }) => t)).toEqual(T1.map(t => ({ ...t, status: 'planned' })))
    for (const t of board) expect(typeof t.since).toBe('string')
  })

  it('reject and changes create no tasks.json', async () => {
    for (const d of ['reject', 'changes']) {
      await writePlan(plan(T1))
      await actions.decidePlan(SLUG, d, 'n')
      expect(await exists()).toBe(false)
    }
  })

  it('reject leaves an existing tasks.json unchanged', async () => {
    const old = JSON.stringify([{ id: 'x', title: 'X', owner: 'grim', files: [], status: 'done', since: 't' }])
    await writeFile(tasksFile(), old)
    await writePlan(plan(T1))
    await actions.decidePlan(SLUG, 'reject', 'no')
    expect(await readFile(tasksFile(), 'utf8')).toBe(old)
  })

  it('second approve with a new plan replaces the board', async () => {
    await writePlan(plan(T1))
    await actions.decidePlan(SLUG, 'approve', '')
    const T2 = [{ id: 'z', title: 'Z', owner: 'bug', files: ['other/z.ts'] }]
    await writePlan(plan(T2))
    await actions.decidePlan(SLUG, 'approve', '')
    expect((await readTasks()).map(t => t.id)).toEqual(['z'])
  })
})

describe('telemetry board transitions', () => {
  const card = { team: ['iris', 'grim', 'bug'].map(name => ({ name, role: 'x', worksIn: 'workspace' })), rooms: { workspace: 'W' } }
  const send = (kind, data) =>
    receive(kind, { ts: new Date().toISOString(), sessionId: 's1', cwd: 'C:/elsewhere', ...data }, { overrideDir: dir, cardOverride: card })
  const seed = tasks => writeFile(tasksFile(), JSON.stringify(tasks))
  const row = (id, owner, status = 'planned') => ({ id, title: id, owner, files: [], status, since: '2020-01-01T00:00:00.000Z' })
  const byId = async id => (await readTasks()).find(t => t.id === id)

  it('spawn starts the owner\'s first planned task only; done completes it', async () => {
    await seed([row('a', 'grim'), row('b', 'bug')])
    await send('spawn', { agent: 'grim', runId: 'r1' })
    expect(await byId('a')).toMatchObject({ status: 'in-progress', runId: 'r1' })
    expect(await byId('b')).toMatchObject({ status: 'planned' })
    await send('done', { agent: 'grim', runId: 'r1' })
    expect(await byId('a')).toMatchObject({ status: 'done' })
    expect(await byId('b')).toMatchObject({ status: 'planned' })
  })

  it('two spawns with different runIds; done for the second completes only the second', async () => {
    await seed([row('a1', 'grim'), row('a2', 'grim')])
    await send('spawn', { agent: 'grim', runId: 'r1' })
    await send('spawn', { agent: 'grim', runId: 'r2' })
    expect((await readTasks()).map(t => t.status)).toEqual(['in-progress', 'in-progress'])
    await send('done', { agent: 'grim', runId: 'r2' })
    expect((await readTasks()).map(t => t.status)).toEqual(['in-progress', 'done'])
  })

  it('spawn for an agent with no task leaves tasks.json byte-identical', async () => {
    await seed([row('a', 'grim')])
    const before = await readFile(tasksFile(), 'utf8')
    await send('spawn', { agent: 'bug', runId: 'r9' })
    expect(await readFile(tasksFile(), 'utf8')).toBe(before)
  })

  it('spawn when tasks.json is missing does not create it', async () => {
    await send('spawn', { agent: 'grim', runId: 'r1' })
    expect(await exists()).toBe(false)
  })
})
