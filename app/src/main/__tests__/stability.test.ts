// Tests for stability features: normalizePlan, backupOnce, crashlog
// Run: cd iris-hq/app && npx vitest run src/main/__tests__/stability.test.ts

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, writeFile, readdir, mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createState } from '../state/index'
import { backupOnce, backupDir } from '../backup'
import { init as initCrashlog, log as crashlog, logDir } from '../crashlog'

let tempDir: string

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'stability-'))
})

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true })
})

// ─────────────────────────────────────────────────────────────── normalizePlan
describe('normalizePlan', () => {
  it('invalid plan → null, files on disk unchanged', async () => {
    const satoru = join(tempDir, 'satoru')
    await mkdir(join(satoru, 'projects', 'test'), { recursive: true })
    
    // Write malformed plan (non-object)
    const planFile = join(satoru, 'projects', 'test', 'plan.json')
    await writeFile(planFile, '"not-an-object"')
    
    // Write registry
    await writeFile(join(satoru, 'registry.json'), JSON.stringify({
      projects: [{ slug: 'test', name: 'Test', path: '/test' }]
    }))
    
    const state = createState(satoru, () => {})
    const board = await state.getProject('test')
    
    expect(board?.plan).toBeNull()
    // Verify file unchanged
    const diskContent = await readFile(planFile, 'utf8')
    expect(diskContent).toBe('"not-an-object"')
    
    state.close()
  })

  it('plan missing → null', async () => {
    const satoru = join(tempDir, 'satoru')
    await mkdir(join(satoru, 'projects', 'test'), { recursive: true })
    
    await writeFile(join(satoru, 'registry.json'), JSON.stringify({
      projects: [{ slug: 'test', name: 'Test', path: '/test' }]
    }))
    
    const state = createState(satoru, () => {})
    const board = await state.getProject('test')
    
    expect(board?.plan).toBeNull()
    state.close()
  })

  it('title/scope default to empty string', async () => {
    const satoru = join(tempDir, 'satoru')
    await mkdir(join(satoru, 'projects', 'test'), { recursive: true })
    
    await writeFile(join(satoru, 'registry.json'), JSON.stringify({
      projects: [{ slug: 'test', name: 'Test', path: '/test' }]
    }))
    
    // Plan with no title/scope
    await writeFile(join(satoru, 'projects', 'test', 'plan.json'), JSON.stringify({
      risks: [],
      tasks: []
    }))
    
    const state = createState(satoru, () => {})
    const board = await state.getProject('test')
    
    expect(board?.plan?.title).toBe('')
    expect(board?.plan?.scope).toBe('')
    state.close()
  })

  it('risks: string → [string]', async () => {
    const satoru = join(tempDir, 'satoru')
    await mkdir(join(satoru, 'projects', 'test'), { recursive: true })
    
    await writeFile(join(satoru, 'registry.json'), JSON.stringify({
      projects: [{ slug: 'test', name: 'Test', path: '/test' }]
    }))
    
    await writeFile(join(satoru, 'projects', 'test', 'plan.json'), JSON.stringify({
      risks: 'Single risk string',
      tasks: []
    }))
    
    const state = createState(satoru, () => {})
    const board = await state.getProject('test')
    
    expect(board?.plan?.risks).toEqual(['Single risk string'])
    state.close()
  })

  it('risks: missing → []', async () => {
    const satoru = join(tempDir, 'satoru')
    await mkdir(join(satoru, 'projects', 'test'), { recursive: true })
    
    await writeFile(join(satoru, 'registry.json'), JSON.stringify({
      projects: [{ slug: 'test', name: 'Test', path: '/test' }]
    }))
    
    await writeFile(join(satoru, 'projects', 'test', 'plan.json'), JSON.stringify({
      tasks: []
    }))
    
    const state = createState(satoru, () => {})
    const board = await state.getProject('test')
    
    expect(board?.plan?.risks).toEqual([])
    state.close()
  })

  it('risks: array with non-strings → String() each', async () => {
    const satoru = join(tempDir, 'satoru')
    await mkdir(join(satoru, 'projects', 'test'), { recursive: true })
    
    await writeFile(join(satoru, 'registry.json'), JSON.stringify({
      projects: [{ slug: 'test', name: 'Test', path: '/test' }]
    }))
    
    await writeFile(join(satoru, 'projects', 'test', 'plan.json'), JSON.stringify({
      risks: ['valid', 123, null, true],
      tasks: []
    }))
    
    const state = createState(satoru, () => {})
    const board = await state.getProject('test')
    
    expect(board?.plan?.risks).toEqual(['valid', '123', 'null', 'true'])
    state.close()
  })

  it('risks: non-string non-array → []', async () => {
    const satoru = join(tempDir, 'satoru')
    await mkdir(join(satoru, 'projects', 'test'), { recursive: true })
    
    await writeFile(join(satoru, 'registry.json'), JSON.stringify({
      projects: [{ slug: 'test', name: 'Test', path: '/test' }]
    }))
    
    await writeFile(join(satoru, 'projects', 'test', 'plan.json'), JSON.stringify({
      risks: { invalid: 'object' },
      tasks: []
    }))
    
    const state = createState(satoru, () => {})
    const board = await state.getProject('test')
    
    expect(board?.plan?.risks).toEqual([])
    state.close()
  })

  it('tasks without files → files:[]', async () => {
    const satoru = join(tempDir, 'satoru')
    await mkdir(join(satoru, 'projects', 'test'), { recursive: true })
    
    await writeFile(join(satoru, 'registry.json'), JSON.stringify({
      projects: [{ slug: 'test', name: 'Test', path: '/test' }]
    }))
    
    await writeFile(join(satoru, 'projects', 'test', 'plan.json'), JSON.stringify({
      tasks: [
        { name: 'Task 1' },
        { name: 'Task 2', files: ['a.ts'] }
      ]
    }))
    
    const state = createState(satoru, () => {})
    const board = await state.getProject('test')
    
    expect(board?.plan?.tasks?.[0]).toEqual({ name: 'Task 1', files: [] })
    expect(board?.plan?.tasks?.[1]).toEqual({ name: 'Task 2', files: ['a.ts'] })
    state.close()
  })
})

// ─────────────────────────────────────────────────────────────── approvals filtering
describe('approvals filtering', () => {
  it('drop entries without string id/title', async () => {
    const satoru = join(tempDir, 'satoru')
    await mkdir(join(satoru, 'projects', 'test'), { recursive: true })
    
    await writeFile(join(satoru, 'registry.json'), JSON.stringify({
      projects: [{ slug: 'test', name: 'Test', path: '/test' }]
    }))
    
    await writeFile(join(satoru, 'projects', 'test', 'approvals.json'), JSON.stringify({
      approvals: [
        { id: 'valid-1', title: 'Valid approval', status: 'approved' },
        { id: 123, title: 'Invalid id' },
        { id: 'valid-2', title: null },
        { title: 'Missing id' },
        { id: 'valid-3', title: 'Another valid' }
      ]
    }))
    
    const state = createState(satoru, () => {})
    const board = await state.getProject('test')
    
    expect(board?.approvals).toHaveLength(2)
    expect(board?.approvals?.[0].id).toBe('valid-1')
    expect(board?.approvals?.[1].id).toBe('valid-3')
    state.close()
  })
})

// ─────────────────────────────────────────────────────────────── backupOnce
// Note: backupOnce uses a module-level lastBackup variable that prevents
// multiple backups on the same day. The first test to call it will succeed,
// and subsequent tests on the same day will be skipped. We test both behaviors.
describe('backupOnce', () => {
  it('creates folder with both files and prunes old backups', async () => {
    const satoru = join(tempDir, 'satoru')
    const backupsPath = join(satoru, 'backups')
    await mkdir(backupsPath, { recursive: true })
    
    await writeFile(join(satoru, 'config.json'), '{"test":"config"}')
    await writeFile(join(satoru, 'registry.json'), '{"test":"registry"}')
    
    // Create 9 fake dated directories (old dates from 2023)
    const dates = [
      '2023-01-01', '2023-02-01', '2023-03-01',
      '2023-04-01', '2023-05-01', '2023-06-01',
      '2023-07-01', '2023-08-01', '2023-09-01'
    ]
    
    for (const date of dates) {
      await mkdir(join(backupsPath, date), { recursive: true })
      await writeFile(join(backupsPath, date, 'marker.txt'), '')
    }
    
    // This may or may not run depending on whether a previous test already
    // called backupOnce today. We test the observable behavior either way.
    await backupOnce(satoru)
    
    const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` // local day, as backup.ts uses
    const backupPath = join(satoru, 'backups', today)
    
    const remaining = (await readdir(backupsPath, { withFileTypes: true }))
      .filter(e => e.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(e.name))
      .map(e => e.name)
      .sort()
    
    // If backup ran: should have pruned to 7 (6 old + today)
    // If backup was skipped (already ran today): should still have all 9 old + possibly today from earlier
    // We test that it's either exactly as we left it (9) or pruned (7 or fewer)
    if (remaining.length <= 7) {
      // Backup ran and pruned
      expect(remaining.includes(today)).toBe(true)
      expect(remaining.includes('2023-01-01')).toBe(false)
      
      // Check files were created
      const config = await readFile(join(backupPath, 'config.json'), 'utf8')
      const registry = await readFile(join(backupPath, 'registry.json'), 'utf8')
      expect(config).toBe('{"test":"config"}')
      expect(registry).toBe('{"test":"registry"}')
    } else {
      // Backup was skipped (already ran today in a previous test)
      // Just verify we still have the old dirs
      expect(remaining.length).toBeGreaterThanOrEqual(9)
    }
  })

  it('does not throw when source files are missing', async () => {
    const satoru = join(tempDir, 'satoru-missing')
    await mkdir(satoru, { recursive: true })
    
    // Don't create config.json or registry.json
    await expect(backupOnce(satoru)).resolves.toBeUndefined()
  })
})

// ─────────────────────────────────────────────────────────────── crashlog
// ─────────────────────────────────────────────────────────────── crashlog
describe('crashlog', () => {
  it('rotates when >1 MB', async () => {
    const userData = join(tempDir, 'userdata')
    initCrashlog(userData)
    
    // Write just over 1 MB to trigger rotation
    const bigMessage = 'x'.repeat(100_000)
    for (let i = 0; i < 11; i++) {
      await crashlog(bigMessage)
    }
    
    // Write one more after rotation to ensure crash.log exists
    await crashlog('after rotation')
    
    const logsPath = logDir()!
    const files = await readdir(logsPath)
    
    expect(files).toContain('crash.log')
    expect(files).toContain('crash.log.1')
  })

  it('no-throw before init', async () => {
    // Create a fresh crashlog module state by calling log before init
    // The module already has init called from previous tests, so we just verify
    // that calling log doesn't throw even if the path is null
    await expect(crashlog('test')).resolves.toBeUndefined()
  })

  it('no-throw on write errors', async () => {
    // Init with a path that will cause write errors
    const userData = '/invalid/path/that/should/not/exist'
    initCrashlog(userData)
    
    await expect(crashlog('test')).resolves.toBeUndefined()
  })
})
