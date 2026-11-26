// Telemetry approval directive filtering: skip directives matching awaiting-approval plan titles
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { receive } from '../../../../hooks/telemetry.mjs'

const card = {
  team: ['nova', 'pip'].map((name) => ({ name, role: 'x', worksIn: 'workspace' })),
  rooms: { workspace: 'Workspace' },
}
let dir

const readApprovals = async () => {
  try {
    const content = await readFile(join(dir, 'projects', 'test-proj', 'approvals.json'), 'utf8')
    return JSON.parse(content)
  } catch {
    return []
  }
}

const readPlan = async () => {
  try {
    const content = await readFile(join(dir, 'projects', 'test-proj', 'plan.json'), 'utf8')
    return JSON.parse(content)
  } catch {
    return null
  }
}

const send = (kind, data) =>
  receive(
    kind,
    { ts: new Date().toISOString(), sessionId: 's1', cwd: 'C:/elsewhere', ...data },
    { overrideDir: dir, cardOverride: card }
  )

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'telemetry-approval-'))
  await mkdir(join(dir, 'projects', 'test-proj'), { recursive: true })
  await mkdir(join(dir, 'events'), { recursive: true })
  await writeFile(
    join(dir, 'registry.json'),
    JSON.stringify({ projects: [{ slug: 'test-proj', path: 'C:/test' }] })
  )
  await writeFile(join(dir, 'config.json'), JSON.stringify({ activeProject: 'test-proj' }))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('telemetry approval directive filtering', () => {
  it('skips approval when title matches awaiting-approval plan title (case-insensitive, trimmed)', async () => {
    // Create an awaiting-approval plan
    await writeFile(
      join(dir, 'projects', 'test-proj', 'plan.json'),
      JSON.stringify({
        title: 'Add login feature',
        status: 'awaiting-approval',
        tasks: []
      })
    )

    // Send idle with approval directive matching plan title
    await send('idle', {
      lastAssistantText: `Here is the plan.

🔔 approval: Add login feature | risk:low | Requires user authentication`
    })

    const approvals = await readApprovals()
    expect(approvals).toEqual([])
  })

  it('skips approval with different casing and whitespace', async () => {
    await writeFile(
      join(dir, 'projects', 'test-proj', 'plan.json'),
      JSON.stringify({
        title: '  Add Login Feature  ',
        status: 'awaiting-approval',
        tasks: []
      })
    )

    await send('idle', {
      lastAssistantText: '🔔 approval: add login feature | risk:low | Test case sensitivity'
    })

    const approvals = await readApprovals()
    expect(approvals).toEqual([])
  })

  it('adds approval when plan status is not awaiting-approval', async () => {
    await writeFile(
      join(dir, 'projects', 'test-proj', 'plan.json'),
      JSON.stringify({
        title: 'Add login feature',
        status: 'approved',
        tasks: []
      })
    )

    await send('idle', {
      lastAssistantText: '🔔 approval: Add login feature | risk:low | Different status'
    })

    const approvals = await readApprovals()
    expect(approvals).toHaveLength(1)
    expect(approvals[0]).toMatchObject({
      title: 'Add login feature',
      risk: 'low',
      reason: 'Different status',
      status: 'pending'
    })
  })

  it('adds approval when title does not match plan title', async () => {
    await writeFile(
      join(dir, 'projects', 'test-proj', 'plan.json'),
      JSON.stringify({
        title: 'Add login feature',
        status: 'awaiting-approval',
        tasks: []
      })
    )

    await send('idle', {
      lastAssistantText: '🔔 approval: Add logout feature | risk:med | Different feature'
    })

    const approvals = await readApprovals()
    expect(approvals).toHaveLength(1)
    expect(approvals[0]).toMatchObject({
      title: 'Add logout feature',
      risk: 'med',
      reason: 'Different feature'
    })
  })

  it('adds approval when no plan.json exists', async () => {
    await send('idle', {
      lastAssistantText: '🔔 approval: Some approval | risk:high | No plan exists'
    })

    const approvals = await readApprovals()
    expect(approvals).toHaveLength(1)
    expect(approvals[0]).toMatchObject({
      title: 'Some approval',
      risk: 'high',
      reason: 'No plan exists'
    })
  })

  it('handles multiple approval directives with mixed matching', async () => {
    await writeFile(
      join(dir, 'projects', 'test-proj', 'plan.json'),
      JSON.stringify({
        title: 'Refactor auth',
        status: 'awaiting-approval',
        tasks: []
      })
    )

    await send('idle', {
      lastAssistantText: `Analysis complete.

🔔 approval: Refactor auth | risk:low | Matches plan - should skip
🔔 approval: Update tests | risk:low | Does not match - should add
🔔 approval: REFACTOR AUTH | risk:med | Matches case-insensitive - should skip`
    })

    const approvals = await readApprovals()
    expect(approvals).toHaveLength(1)
    expect(approvals[0].title).toBe('Update tests')
  })

  it('preserves existing approvals when adding new ones', async () => {
    // Pre-populate with an approval
    await writeFile(
      join(dir, 'projects', 'test-proj', 'approvals.json'),
      JSON.stringify([
        {
          id: 'A-existing',
          title: 'Existing approval',
          risk: 'low',
          reason: 'Already here',
          ts: '2024-01-01T10:00:00Z',
          status: 'pending'
        }
      ])
    )

    await send('idle', {
      lastAssistantText: '🔔 approval: New approval | risk:med | Additional approval'
    })

    const approvals = await readApprovals()
    expect(approvals).toHaveLength(2)
    expect(approvals[0].title).toBe('Existing approval')
    expect(approvals[1].title).toBe('New approval')
  })

  it('does not duplicate approval with same title on same day', async () => {
    await send('idle', {
      lastAssistantText: '🔔 approval: Deploy to staging | risk:low | First time'
    })

    await send('idle', {
      lastAssistantText: '🔔 approval: Deploy to staging | risk:low | Second time (same day)'
    })

    const approvals = await readApprovals()
    expect(approvals).toHaveLength(1)
    expect(approvals[0].title).toBe('Deploy to staging')
  })
})
