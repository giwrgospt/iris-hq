// Tests for iris-hq/app/src/main/actions.ts — workspace boundary (within / allowedDir) and helpers.
// Place at: iris-hq/app/src/main/__tests__/actions.test.mjs
// Run:      cd iris-hq/app && npx vitest run src/main/__tests__/actions.test.mjs
//
// - "win32 semantics" tests evaluate the REAL within() source from actions.ts with node's
//   path.win32, so they run on any OS. The "native Windows" block (junctions, real UNC via the
//   filesystem) only runs on Windows.
// - "KNOWN ISSUE: ..." tests use it.fails(): they describe the desired behaviour and currently fail.

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile, realpath, readdir, symlink, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path, { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { within, createActions, conflictsFor, oneLine, slugOf } from '../actions.ts'

const here = dirname(fileURLToPath(import.meta.url))
const isWin = process.platform === 'win32'

// Build within() from the actual source text, bound to a chosen path flavour.
async function withinFor(flavour) {
  const src = await readFile(join(here, '..', 'actions.ts'), 'utf8')
  const line = src.split('\n').find(l => l.startsWith('export function within('))
  if (!line) throw new Error('within() not found in actions.ts')
  const js = line.replace('export ', '').replace(/:string/g, '')
  const mod = flavour === 'win32' ? path.win32 : path.posix
  return new Function('relative', 'isAbsolute', 'process', `${js}; return within`)(
    mod.relative, mod.isAbsolute, { platform: flavour === 'win32' ? 'win32' : 'linux' })
}

// ───────────────────────────────────────────── within(): Windows path semantics
describe('within() — win32 semantics (real source, path.win32)', () => {
  const root = 'C:\\Users\\user\\ai-workspace'
  let w
  beforeAll(async () => { w = await withinFor('win32') })

  it.each([
    ['root itself', root],
    ['child', `${root}\\iris-hq`],
    ['forward slashes', 'C:/Users/user/ai-workspace/iris-hq'],
    ['mixed slashes', 'C:\\Users/user\\ai-workspace/iris-hq\\app'],
    ['different case (NTFS is case-insensitive)', 'c:\\users\\user\\AI-WORKSPACE\\iris-hq'],
    ['trailing separator', `${root}\\iris-hq\\`],
    ['dir literally named "..foo" inside', `${root}\\..foo`],
    ['.. that stays inside', `${root}\\a\\..\\b`],
  ])('INSIDE  %s', (_, p) => { expect(w(root, p)).toBe(true) })

  it.each([
    ['parent traversal', `${root}\\..\\secret`],
    ['deep traversal', `${root}\\a\\..\\..\\..\\Windows`],
    ['forward-slash traversal', 'C:/Users/user/ai-workspace/../secret'],
    ['same-prefix sibling', 'C:\\Users\\user\\ai-workspace-evil\\x'],
    ['same-prefix sibling, other case', 'c:\\users\\user\\AI-WORKSPACE-EVIL'],
    ['parent dir', 'C:\\Users\\user'],
    ['other drive', 'D:\\ai-workspace\\x'],
    ['other drive, same tail', 'D:\\Users\\user\\ai-workspace'],
    ['UNC share', '\\\\server\\share\\ai-workspace'],
    ['UNC admin share to the same folder', '\\\\localhost\\C$\\Users\\user\\ai-workspace\\x'],
    ['device namespace path', '\\\\?\\C:\\Users\\user\\ai-workspace\\x'],
  ])('OUTSIDE %s', (_, p) => { expect(w(root, p)).toBe(false) })
})

// ───────────────────────────────────────────── within(): POSIX semantics
describe('within() — posix semantics', () => {
  const root = '/home/user/ai-workspace'
  let w
  beforeAll(async () => { w = await withinFor('posix') })
  it.each([
    [root, true], [`${root}/x`, true], [`${root}/a/../b`, true], [`${root}/..x`, true],
    [`${root}/../x`, false], [`${root}-evil`, false], ['/home/user', false], ['/etc/passwd', false],
    ['/HOME/USER/AI-WORKSPACE/x', false], // case-sensitive FS: a different folder
  ])('%s -> %s', (p, expected) => { expect(w(root, p)).toBe(expected) })
})

// ───────────────────────────────────── allowedDir() on a real filesystem, via add()/newProject()
describe('allowedDir() on the real filesystem (through createActions)', () => {
  let base, ws, outside, evil, regFile
  const tty = { status: async () => ({ piRunning: true, attached: true }), inject: async () => ({ injected: true }) }
  const makeState = registryPath => ({
    registry: async () => { try { return JSON.parse(await readFile(registryPath, 'utf8')).projects } catch { return [] } },
    path: n => join(dirname(registryPath), n),
    projectFile: (slug, n) => join(dirname(registryPath), slug, `${n}.json`),
    setActiveProject: async () => ({ ok: true }),
  })
  const actionsFor = root => createActions(makeState(regFile), tty, root)
  const link = (target, p) => symlink(target, p, 'junction') // 'junction' works on Windows without admin; ignored elsewhere

  beforeAll(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), 'actions-')))
    ws = join(base, 'ai-workspace')
    outside = join(base, 'outside')
    evil = join(base, 'ai-workspace-evil')
    for (const d of [ws, outside, evil, join(ws, 'proj'), join(ws, 'proj', 'sub'), join(ws, 'state')]) await mkdir(d, { recursive: true })
    await writeFile(join(ws, 'file.txt'), 'x')
    regFile = join(ws, 'state', 'registry.json')
    await link(outside, join(ws, 'escape-link'))
    await link(join(ws, 'proj'), join(ws, 'inner-link'))
  })
  afterAll(async () => { await rm(base, { recursive: true, force: true }) })

  it('directory inside the workspace is accepted', async () => {
    const r = await actionsFor(ws).add(join(ws, 'proj'))
    expect(r).toMatchObject({ ok: true, project: { slug: 'proj', name: 'proj', path: join(ws, 'proj') } })
  })

  it('adding the same path again is refused (already_exists)', async () => {
    expect(await actionsFor(ws).add(join(ws, 'proj'))).toEqual({ ok: false, error: 'already_exists' })
  })

  it.each([
    ['same-prefix sibling folder', () => evil],
    ['../ traversal that leaves', () => join(ws, 'proj', '..', '..', 'outside')],
    ['parent of the workspace', () => base],
    ['symlink/junction inside the workspace pointing OUTSIDE', () => join(ws, 'escape-link')],
  ])('REJECTS %s', async (_, p) => {
    await expect(actionsFor(ws).add(p())).rejects.toThrow('outside_workspace')
  })

  it('link inside the workspace pointing to another inside folder is accepted and stored as its real path', async () => {
    const r = await actionsFor(ws).add(join(ws, 'inner-link', 'sub'))
    expect(r).toMatchObject({ ok: true, project: { path: join(ws, 'proj', 'sub') } })
  })

  it('a FILE inside the workspace is rejected (error says outside_workspace, which is misleading)', async () => {
    await expect(actionsFor(ws).add(join(ws, 'file.txt'))).rejects.toThrow('outside_workspace')
  })

  it('a path that does not exist is rejected with ENOENT', async () => {
    await expect(actionsFor(ws).add(join(ws, 'missing'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('newProject() with a base outside the workspace is rejected and creates nothing', async () => {
    await expect(actionsFor(ws).newProject('demo', outside)).rejects.toThrow('outside_workspace')
    expect(await readdir(outside)).toEqual([])
  })

  it('newProject() refuses when <workspace>/projects is a link pointing outside, and creates nothing there', async () => {
    const ws2 = join(base, 'ws2'), out2 = join(base, 'out2')
    await mkdir(ws2); await mkdir(out2)
    await link(out2, join(ws2, 'projects'))
    await expect(actionsFor(ws2).newProject('demo')).rejects.toThrow('outside_workspace')
    expect(await readdir(out2)).toEqual([])
  })

  it('newProject() creates <workspace>/projects/<slug> with git and README', async () => {
    const r = await actionsFor(ws).newProject('My Demo!')
    expect(r).toMatchObject({ ok: true, project: { slug: 'my-demo', name: 'My Demo!' } })
    const dirEntries = await readdir(join(ws, 'projects', 'my-demo'))
    expect(dirEntries).toEqual(expect.arrayContaining(['.git', 'README.md']))
  }, 20000)

  it('FIXED: a Greek project name is accepted (transliterated slug); was rejected as invalid_name (slugOf keeps only a-z0-9)', async () => {
    // ("Δοκιμαστικό Showroom" works only because of the Latin word: its slug becomes just "showroom")
    expect(await actionsFor(ws).newProject('Δοκιμαστικό Κατάστημα')).toMatchObject({ ok: true })
  })

  it('FIXED: workspace root reached through a link/junction no longer rejects projects; was: if the workspace root itself is reached through a link/junction, every project is rejected', async () => {
    const alias = join(base, 'ws-alias')
    await link(ws, alias)
    // workRoot is now canonicalised like the candidate; use a fresh dir (proj/sub is registered by an earlier test)
    await mkdir(join(ws, 'via-alias'))
    await expect(actionsFor(alias).add(join(alias, 'via-alias'))).resolves.toMatchObject({ ok: true })
  })
})

// ───────────────────────────────────────────── native Windows only
describe.runIf(isWin)('native Windows', () => {
  it('real within() import uses win32 rules (case-insensitive, rejects other drive and UNC)', () => {
    const root = 'C:\\Users\\user\\ai-workspace'
    expect(within(root, 'c:/users/user/AI-WORKSPACE/x')).toBe(true)
    expect(within(root, 'C:\\Users\\user\\ai-workspace-evil')).toBe(false)
    expect(within(root, 'D:\\Users\\user\\ai-workspace')).toBe(false)
    expect(within(root, '\\\\localhost\\C$\\Users\\user\\ai-workspace')).toBe(false)
  })
})

// ───────────────────────────────────────────── helpers
describe('conflictsFor()', () => {
  const plan = files => ({ title: 't', tasks: files.map((f, i) => ({ id: `t${i}`, title: 't', owner: 'builder', files: f })) })
  it('detects the same file claimed by two tasks despite case, slashes and ./', () => {
    expect(conflictsFor(plan([['src/App.tsx'], ['./SRC\\app.tsx']]))).toHaveLength(1)
  })
  it('detects a path that normalises to the same file (a/../b)', () => {
    expect(conflictsFor(plan([['b.ts'], ['a/../b.ts']]))).toEqual(['b.ts'])
  })
  it('no conflict for different files, or the same file twice in one task', () => {
    expect(conflictsFor(plan([['a.ts', 'a.ts'], ['b.ts']]))).toEqual([])
  })
})

describe('oneLine() — text that gets typed into the Pi terminal', () => {
  it('removes newlines, CR and escape characters', () => {
    const out = oneLine('a\r\nb\x1b[31mc\u2028d')
    expect(out).not.toMatch(/[\r\n\x1b\u2028]/)
    expect(out).toBe('a b [31mc d')
  })
  it('redacts secrets', () => { expect(oneLine('use sk-abcdefgh12345 now')).toBe('use [REDACTED] now') })
  it('caps length at 1600', () => { expect(oneLine('x'.repeat(5000))).toHaveLength(1600) })
})

describe('slugOf()', () => {
  it.each([
    ['My Project!', 'my-project'], ['  --Iris  HQ--  ', 'iris-hq'], ['Café', 'cafe'], ['../../evil', 'evil'],
    ['Δοκιμαστικό', 'dokimastiko'], // Greek is transliterated to ASCII
  ])('%j -> %j', (input, slug) => { expect(slugOf(input)).toBe(slug) })
})
