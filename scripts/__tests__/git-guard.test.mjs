import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, execSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readLocalOnly, checkTree, checkBranch, checkPush } from '../git-guard.mjs'

// ========================================================================
// Fixtures
// ========================================================================

function createTestRepo() {
  const repoDir = mkdtempSync(join(tmpdir(), 'git-guard-test-'))
  
  // Initialize repo
  execSync('git init -b master', { cwd: repoDir })
  execSync('git config user.name "Test User"', { cwd: repoDir })
  execSync('git config user.email "test@example.com"', { cwd: repoDir })
  
  // Create directory structure
  mkdirSync(join(repoDir, 'app/src/renderer/src'), { recursive: true })
  mkdirSync(join(repoDir, 'characters/alice'), { recursive: true })
  mkdirSync(join(repoDir, 'assets/characters/alice'), { recursive: true })
  
  // Create clean card.generated.json (alice and bob only)
  const cleanCard = {
    team: [
      { name: 'alice', role: 'engineer' },
      { name: 'bob', role: 'designer' }
    ]
  }
  writeFileSync(
    join(repoDir, 'app/src/renderer/src/card.generated.json'),
    JSON.stringify(cleanCard, null, 2)
  )
  
  // Create clean mission.card.md
  const cleanMission = `# Mission Card

| Name | Role |
|------|------|
| alice | engineer |
| bob | designer |
`
  writeFileSync(join(repoDir, 'mission.card.md'), cleanMission)
  
  // Create clean officeAssets.ts
  const cleanOfficeAssets = `export const SPRITES = {
  "alice": {
    idle: "alice-idle.png"
  },
  "bob": {
    idle: "bob-idle.png"
  }
}
`
  writeFileSync(join(repoDir, 'app/src/renderer/src/officeAssets.ts'), cleanOfficeAssets)
  
  // Add some placeholder files
  writeFileSync(join(repoDir, 'characters/alice/profile.txt'), 'Alice profile')
  writeFileSync(join(repoDir, 'assets/characters/alice/sprite.png'), 'fake png data')
  
  // Commit clean state
  execSync('git add .', { cwd: repoDir })
  execSync('git commit -m "Clean commit"', { cwd: repoDir })
  const cleanSha = execSync('git rev-parse HEAD', { cwd: repoDir, encoding: 'utf8' }).trim()
  
  // Now add echo as local-only member
  mkdirSync(join(repoDir, 'characters/echo'), { recursive: true })
  mkdirSync(join(repoDir, 'assets/characters/echo'), { recursive: true })
  
  // Update card.generated.json to include echo
  const dirtyCard = {
    team: [
      { name: 'alice', role: 'engineer' },
      { name: 'bob', role: 'designer' },
      { name: 'echo', role: 'local-only' }
    ]
  }
  writeFileSync(
    join(repoDir, 'app/src/renderer/src/card.generated.json'),
    JSON.stringify(dirtyCard, null, 2)
  )
  
  // Update mission.card.md
  const dirtyMission = `# Mission Card

| Name | Role |
|------|------|
| alice | engineer |
| bob | designer |
| echo | local-only |
`
  writeFileSync(join(repoDir, 'mission.card.md'), dirtyMission)
  
  // Update officeAssets.ts
  const dirtyOfficeAssets = `export const SPRITES = {
  "alice": {
    idle: "alice-idle.png"
  },
  "bob": {
    idle: "bob-idle.png"
  },
  "echo": {
    idle: "echo-idle.png"
  }
}
`
  writeFileSync(join(repoDir, 'app/src/renderer/src/officeAssets.ts'), dirtyOfficeAssets)
  
  // Add echo character files
  writeFileSync(join(repoDir, 'characters/echo/x.png'), 'echo sprite')
  writeFileSync(join(repoDir, 'assets/characters/echo/idle.png'), 'echo asset')
  
  // Commit dirty state
  execSync('git add .', { cwd: repoDir })
  execSync('git commit -m "Add echo (local-only)"', { cwd: repoDir })
  const echoSha = execSync('git rev-parse HEAD', { cwd: repoDir, encoding: 'utf8' }).trim()
  
  // Create local-only list in .git/info/
  mkdirSync(join(repoDir, '.git/info'), { recursive: true })
  const localOnlyContent = `# Local-only exclusions
member: echo
# Another comment
path: characters/echo/
path: assets/characters/echo/
path: test-exact-file.txt
`
  writeFileSync(join(repoDir, '.git/info/local-only'), localOnlyContent)
  
  return { repoDir, cleanSha, echoSha }
}

function cleanupRepo(repoDir) {
  try {
    rmSync(repoDir, { recursive: true, force: true, maxRetries: 3 })
  } catch (err) {
    console.warn(`Warning: cleanup failed for ${repoDir}: ${err.message}`)
  }
}

// ========================================================================
// Tests
// ========================================================================

describe('git-guard', () => {
  let testRepo
  
  before(() => {
    testRepo = createTestRepo()
  })
  
  after(() => {
    cleanupRepo(testRepo.repoDir)
  })
  
  // ---- readLocalOnly ----
  describe('readLocalOnly', () => {
    it('parses members, paths, and comments correctly', () => {
      const { members, paths } = readLocalOnly(testRepo.repoDir)
      
      assert.deepEqual(members, ['echo'])
      assert.deepEqual(paths, [
        'characters/echo/',
        'assets/characters/echo/',
        'test-exact-file.txt'
      ])
    })
    
    it('throws when local-only file is missing', () => {
      const tmpRepo = mkdtempSync(join(tmpdir(), 'git-guard-no-list-'))
      try {
        execSync('git init -b master', { cwd: tmpRepo })
        
        assert.throws(
          () => readLocalOnly(tmpRepo),
          /local-only list missing/
        )
      } finally {
        cleanupRepo(tmpRepo)
      }
    })
  })
  
  // ---- checkTree ----
  describe('checkTree', () => {
    it('returns empty array for clean commit', () => {
      const localOnly = readLocalOnly(testRepo.repoDir)
      const findings = checkTree(testRepo.repoDir, testRepo.cleanSha, localOnly)
      
      assert.deepEqual(findings, [])
    })
    
    it('detects local member in card.generated.json', () => {
      const localOnly = readLocalOnly(testRepo.repoDir)
      const findings = checkTree(testRepo.repoDir, testRepo.echoSha, localOnly)
      
      const cardFinding = findings.find(f => f.includes('card.generated.json'))
      assert.ok(cardFinding, 'Should find echo in card.generated.json')
      assert.match(cardFinding, /echo/i)
    })
    
    it('detects local member in mission.card.md', () => {
      const localOnly = readLocalOnly(testRepo.repoDir)
      const findings = checkTree(testRepo.repoDir, testRepo.echoSha, localOnly)
      
      const missionFinding = findings.find(f => f.includes('mission.card.md'))
      assert.ok(missionFinding, 'Should find echo in mission.card.md')
      assert.match(missionFinding, /echo/i)
    })
    
    it('detects local member in officeAssets.ts', () => {
      const localOnly = readLocalOnly(testRepo.repoDir)
      const findings = checkTree(testRepo.repoDir, testRepo.echoSha, localOnly)
      
      const assetsFinding = findings.find(f => f.includes('officeAssets.ts'))
      assert.ok(assetsFinding, 'Should find echo in officeAssets.ts')
      assert.match(assetsFinding, /echo/i)
    })
    
    it('detects local member in path segments (characters/echo/)', () => {
      const localOnly = readLocalOnly(testRepo.repoDir)
      const findings = checkTree(testRepo.repoDir, testRepo.echoSha, localOnly)
      
      const pathFinding = findings.find(f => 
        f.includes('path segment') && f.includes('characters/echo')
      )
      assert.ok(pathFinding, 'Should find echo in characters/ path segment')
    })
    
    it('detects exact file path match', () => {
      // Create a commit with the exact file
      writeFileSync(join(testRepo.repoDir, 'test-exact-file.txt'), 'forbidden')
      execSync('git add test-exact-file.txt', { cwd: testRepo.repoDir })
      execSync('git commit -m "Add exact file"', { cwd: testRepo.repoDir })
      const exactSha = execSync('git rev-parse HEAD', { cwd: testRepo.repoDir, encoding: 'utf8' }).trim()
      
      const localOnly = readLocalOnly(testRepo.repoDir)
      const findings = checkTree(testRepo.repoDir, exactSha, localOnly)
      
      const exactFinding = findings.find(f => f.includes('test-exact-file.txt'))
      assert.ok(exactFinding, 'Should detect exact file match')
    })
    
    it('matches directory prefix (characters/echo/)', () => {
      const localOnly = readLocalOnly(testRepo.repoDir)
      const findings = checkTree(testRepo.repoDir, testRepo.echoSha, localOnly)
      
      // Should match both characters/echo/x.png and assets/characters/echo/idle.png as paths
      const pathFindings = findings.filter(f => f.includes('local path in tree'))
      assert.ok(pathFindings.length >= 2, `Should find at least 2 path matches, got ${pathFindings.length}`)
    })
    
    it('path matching is case-insensitive', () => {
      // Test case-insensitive matching by creating a file with different case
      // than what's in the local-only list. Use a unique name to avoid conflicts.
      const testFileName = 'FORBIDDEN-FILE.txt'  // Will test against 'forbidden-file.txt' in list
      
      // Add a new local-only entry in lowercase
      const gitInfoDir = join(testRepo.repoDir, '.git/info')
      const localOnlyFile = join(gitInfoDir, 'local-only')
      const originalContent = readFileSync(localOnlyFile, 'utf8')
      writeFileSync(localOnlyFile, originalContent + '\npath: forbidden-file.txt\n')
      
      // Create the file with UPPERCASE name
      writeFileSync(join(testRepo.repoDir, testFileName), 'test content')
      execSync(`git add "${testFileName}"`, { cwd: testRepo.repoDir })
      execSync('git commit -m "Add uppercase file"', { cwd: testRepo.repoDir })
      const caseSha = execSync('git rev-parse HEAD', { cwd: testRepo.repoDir, encoding: 'utf8' }).trim()
      
      // Read the updated local-only list
      const localOnly = readLocalOnly(testRepo.repoDir)
      const findings = checkTree(testRepo.repoDir, caseSha, localOnly)
      
      // Should match FORBIDDEN-FILE.txt against forbidden-file.txt (case-insensitive)
      const exactMatch = findings.find(f => f.includes('FORBIDDEN-FILE.txt'))
      assert.ok(exactMatch, 'Should match exact file case-insensitively')
      
      // Also verify the existing echo path matching is case-insensitive
      // (the implementation lowercases both the tree paths and local-only paths)
      const echoFindings = checkTree(testRepo.repoDir, testRepo.echoSha, localOnly)
      assert.ok(echoFindings.length > 0, 'Should detect echo files case-insensitively')
    })
  })
  
  // ---- checkBranch ----
  describe('checkBranch', () => {
    it('returns null when on expected branch (master)', () => {
      const finding = checkBranch(testRepo.repoDir, 'master')
      assert.equal(finding, null)
    })
    
    it('returns finding when on wrong branch', () => {
      execSync('git checkout -b local', { cwd: testRepo.repoDir })
      
      const finding = checkBranch(testRepo.repoDir, 'master')
      assert.ok(finding, 'Should return a finding')
      assert.match(finding, /wrong branch.*local/)
      
      execSync('git checkout master', { cwd: testRepo.repoDir })
    })
  })
  
  // ---- checkPush ----
  describe('checkPush', () => {
    it('allows github-export → main with clean sha', () => {
      const localOnly = readLocalOnly(testRepo.repoDir)
      const stdin = `refs/heads/github-export ${testRepo.cleanSha} refs/heads/main 0000000000000000000000000000000000000000`
      
      const findings = checkPush(testRepo.repoDir, stdin, localOnly)
      assert.deepEqual(findings, [])
    })
    
    it('detects local content in github-export → main with echo sha', () => {
      const localOnly = readLocalOnly(testRepo.repoDir)
      const stdin = `refs/heads/github-export ${testRepo.echoSha} refs/heads/main 0000000000000000000000000000000000000000`
      
      const findings = checkPush(testRepo.repoDir, stdin, localOnly)
      assert.ok(findings.length > 0, 'Should find local-only content')
    })
    
    it('rejects push to refs/heads/local → refs/heads/local', () => {
      const localOnly = readLocalOnly(testRepo.repoDir)
      const stdin = `refs/heads/local ${testRepo.cleanSha} refs/heads/local 0000000000000000000000000000000000000000`
      
      const findings = checkPush(testRepo.repoDir, stdin, localOnly)
      const rejected = findings.find(f => f.includes('push not allowed'))
      assert.ok(rejected, 'Should reject local → local push')
    })
    
    it('rejects push master → main', () => {
      const localOnly = readLocalOnly(testRepo.repoDir)
      const stdin = `refs/heads/master ${testRepo.cleanSha} refs/heads/main 0000000000000000000000000000000000000000`
      
      const findings = checkPush(testRepo.repoDir, stdin, localOnly)
      const rejected = findings.find(f => f.includes('push not allowed'))
      assert.ok(rejected, 'Should reject master → main push')
    })
    
    it('rejects deletion', () => {
      const localOnly = readLocalOnly(testRepo.repoDir)
      const stdin = `refs/heads/github-export 0000000000000000000000000000000000000000 refs/heads/main ${testRepo.cleanSha}`
      
      const findings = checkPush(testRepo.repoDir, stdin, localOnly)
      const rejected = findings.find(f => f.includes('deletion not allowed'))
      assert.ok(rejected, 'Should reject deletion')
    })
    
    it('allows version tags (refs/tags/v*) to same name', () => {
      const localOnly = readLocalOnly(testRepo.repoDir)
      const stdin = `refs/tags/v1.2.3 ${testRepo.cleanSha} refs/tags/v1.2.3 0000000000000000000000000000000000000000`
      
      const findings = checkPush(testRepo.repoDir, stdin, localOnly)
      assert.deepEqual(findings, [], 'Should allow version tag push')
    })
  })
  
  // ---- CLI ----
  describe('CLI', () => {
    // Note: The CLI uses process.cwd() for root resolution.
    // We must run it via shell from the temp repo directory.
    const scriptPath = join(process.cwd(), 'scripts/git-guard.mjs')
    
    it('tree command exits 0 for clean commit', () => {
      try {
        // Use shell to cd into temp repo before running the script
        const result = execSync(
          `cd "${testRepo.repoDir}" && node "${scriptPath}" tree ${testRepo.cleanSha}`,
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: true }
        )
        assert.match(result, /clean/)
      } catch (err) {
        const stdout = err.stdout?.toString() || ''
        const stderr = err.stderr?.toString() || ''
        assert.fail(`Should not throw for clean tree.\nstdout: ${stdout}\nstderr: ${stderr}`)
      }
    })
    
    it('tree command exits 1 for echo commit', () => {
      try {
        execSync(
          `cd "${testRepo.repoDir}" && node "${scriptPath}" tree ${testRepo.echoSha}`,
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: true }
        )
        assert.fail('Should have exited with code 1')
      } catch (err) {
        // Check exit status
        assert.equal(err.status, 1, `Expected exit code 1, got ${err.status}`)
        const stderr = err.stderr?.toString() || ''
        assert.match(stderr, /echo/i, 'Should mention echo in stderr')
      }
    })
  })
})
