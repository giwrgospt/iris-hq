// Live subagent visualisation: any subagent type is mapped to a team member and recorded on a board,
// even when no project is registered; the HQ terminal does not inherit npm/parent-Pi variables.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { receive, pickMember, LIVE } from '../../../../hooks/telemetry.mjs'
import { shellEnv } from '../terminal.ts'

const card = {
  team: ['nova', 'pip', 'rook', 'grim', 'lumi', 'bug', 'quill'].map((name, i) => ({ name, role: 'x', worksIn: i ? 'workspace' : 'command' })),
  rooms: { command: 'Command Center', workspace: 'Workspace', meeting: 'Meeting Room' },
}
let dir
const agents = async () => JSON.parse(await readFile(join(dir, 'projects', LIVE, 'agents.json'), 'utf8')).agents
const events = async () => {
  const [file] = await readdir(join(dir, 'events'))
  return (await readFile(join(dir, 'events', file), 'utf8')).trim().split('\n').map(l => JSON.parse(l))
}
const send = (kind, data) => receive(kind, { ts: new Date().toISOString(), sessionId: 's1', cwd: 'C:/elsewhere', ...data }, { overrideDir: dir, cardOverride: card })

beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'live-subagents-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

describe('pickMember', () => {
  const none = new Set()
  it('uses an exact team name, then a role hint, never the lead for unknown types', () => {
    expect(pickMember('grim', card.team, none)).toBe('grim')
    expect(pickMember('web-search-researcher', card.team, none)).toBe('pip')
    expect(pickMember('codebase-locator', card.team, none)).toBe('pip')
    expect(pickMember('test-runner', card.team, none)).toBe('bug')
    expect(pickMember('docs-writer', card.team, none)).toBe('quill')
    expect(pickMember('general-purpose', card.team, none)).not.toBe('nova')
  })
  it('uses the task description for generic subagent types', () => {
    expect(pickMember('general-purpose', card.team, none, 'r', 'Review the lock code')).toBe('bug')
    expect(pickMember('general-purpose', card.team, none, 'r', 'Write the README')).toBe('quill')
  })
  it('moves to a free member when the hinted one is busy', () => {
    expect(pickMember('researcher', card.team, new Set(['pip']))).not.toBe('pip')
  })
})

describe('live subagents without a registered project', () => {
  it('records spawn → working with the reason, and done → completed on the same member', async () => {
    await send('spawn', { agent: 'general-purpose', runId: 'r1', description: 'Find the login bug' })
    await send('spawn', { agent: 'web-search-researcher', runId: 'r2', description: 'Look up Tauri' })
    let a = await agents()
    const working = Object.entries(a).filter(([, v]) => v.state === 'working')
    expect(working).toHaveLength(2)
    expect(a.pip).toMatchObject({ state: 'working', task: 'web-search-researcher · Look up Tauri' })
    const first = working.find(([, v]) => v.task.startsWith('general-purpose'))[0]
    expect(first).not.toBe('pip')
    expect(first).not.toBe('nova')

    await send('done', { agent: 'general-purpose', runId: 'r1', description: 'Find the login bug', status: 'completed', finalMessage: 'Fixed in auth.ts' })
    a = await agents()
    expect(a[first]).toMatchObject({ state: 'completed' })
    expect(a.pip.state).toBe('working')

    const ev = await events()
    expect(ev.find(e => e.type === 'spawn' && e.payload.runId === 'r1')).toMatchObject({ agent: first, project: LIVE, payload: { subagentType: 'general-purpose' } })
    expect(ev.find(e => e.type === 'done')).toMatchObject({ agent: first })
  })

  it('drops a spawn older than 6h whose done never arrived, so the member is not pinned to it', async () => {
    await writeFile(join(dir, 'spawn-queue.json'), JSON.stringify([{ agent: 'grim', description: 't8 old task', subagentType: 'grim', ts: new Date(Date.now() - 7 * 3600000).toISOString(), project: LIVE, runId: 'old' }]))
    await send('spawn', { agent: 'grim', runId: 'new', description: 'New task' })
    await send('done', { agent: 'grim', runId: 'new', description: 'New task', status: 'completed' })
    expect((await agents()).grim).toMatchObject({ state: 'completed', task: '' })
    expect(JSON.parse(await readFile(join(dir, 'spawn-queue.json'), 'utf8'))).toEqual([])
  })
})

describe('shellEnv', () => {
  it('drops npm/npx and parent-Pi session variables but keeps the rest', () => {
    const env = shellEnv({
      PATH: 'p', PI_CODING_AGENT_DIR: 'keep', npm_config_prefix: 'x', NPM_CONFIG_CACHE: 'x', INIT_CWD: 'x',
      PI_SESSION_FILE: 'x', PI_SESSION_ID: 'x', PI_CODING_AGENT: 'true', PI_MODEL: 'x', ELECTRON_RUN_AS_NODE: '1',
    }, { SATORU_DIR: 's' })
    expect(env).toEqual({ PATH: 'p', PI_CODING_AGENT_DIR: 'keep', SATORU_DIR: 's', TERM: 'xterm-256color' })
  })
  it('removes npm-injected node_modules\\.bin and node-gyp-bin PATH entries', () => {
    const sep = process.platform === 'win32' ? ';' : ':'
    const dirs = process.platform === 'win32'
      ? ['C:\\ws\\app\\node_modules\\.bin', 'C:\\Program Files\\nodejs', 'C:\\npm\\node_modules\\@npmcli\\run-script\\lib\\node-gyp-bin', 'C:\\Windows']
      : ['/ws/app/node_modules/.bin', '/usr/bin', '/npm/lib/node-gyp-bin', '/bin']
    expect(shellEnv({ Path: dirs.join(sep) }, {}).Path).toBe([dirs[1], dirs[3]].join(sep))
  })
})
