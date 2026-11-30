import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// ========================================================================
// git-guard: prevent local-only content from leaking into public branches
// ========================================================================

/**
 * Read the local-only exclusion list from .git/info/local-only
 * @param {string} root - repository root
 * @returns {{members: string[], paths: string[]}}
 * @throws if the file doesn't exist (fail closed)
 */
export function readLocalOnly(root) {
  const gitdir = execFileSync('git', ['rev-parse', '--git-dir'], {
    cwd: root,
    encoding: 'utf8',
  }).trim()
  
  // Allow override for testing
  const localOnlyPath = process.env.IRIS_LOCAL_ONLY || join(root, gitdir, 'info', 'local-only')
  
  let content
  try {
    content = readFileSync(localOnlyPath, 'utf8')
  } catch (err) {
    throw new Error(`local-only list missing: ${localOnlyPath} (create it, it may be empty)`)
  }
  
  const members = []
  const paths = []
  
  for (let line of content.split('\n')) {
    line = line.trim()
    if (!line || line.startsWith('#')) continue
    
    if (line.startsWith('member:')) {
      members.push(line.slice(7).trim())
    } else if (line.startsWith('path:')) {
      paths.push(line.slice(5).trim())
    }
  }
  
  return { members, paths }
}

/**
 * Check if a path matches a local-only path entry
 * @param {string} path - repo-relative path with forward slashes
 * @param {string[]} localPaths - paths from local-only list
 * @returns {boolean}
 */
function matchesLocalPath(path, localPaths) {
  const pathLower = path.toLowerCase()
  
  for (const localPath of localPaths) {
    const localLower = localPath.toLowerCase()
    
    if (localLower.endsWith('/')) {
      // Directory prefix match
      if (pathLower.startsWith(localLower) || pathLower === localLower.slice(0, -1)) {
        return true
      }
    } else {
      // Exact file match
      if (pathLower === localLower) {
        return true
      }
    }
  }
  
  return false
}

/**
 * Check if a tree/commit contains local-only content
 * @param {string} root - repository root
 * @param {string} treeish - tree/commit to check
 * @param {{members: string[], paths: string[]}} localOnly - exclusion list
 * @returns {string[]} - array of finding strings (empty = clean)
 */
export function checkTree(root, treeish, localOnly) {
  const findings = []
  
  // Get all files in the tree
  const files = execFileSync('git', ['ls-tree', '-r', '--name-only', treeish], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 1 << 30,
  })
    .trim()
    .split('\n')
    .filter(Boolean)
  
  // Check each file against local-only paths
  for (const file of files) {
    if (matchesLocalPath(file, localOnly.paths)) {
      findings.push(`local path in tree: ${file}`)
    }
  }
  
  // For local members, check specific files
  if (localOnly.members.length > 0) {
    const memberSet = new Set(localOnly.members.map(m => m.toLowerCase()))
    
    // Check card.generated.json
    try {
      const cardJson = execFileSync(
        'git',
        ['show', `${treeish}:app/src/renderer/src/card.generated.json`],
        { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      )
      const card = JSON.parse(cardJson)
      if (card.team && Array.isArray(card.team)) {
        for (const member of card.team) {
          if (member.name && memberSet.has(member.name.toLowerCase())) {
            findings.push(`local member in card.generated.json: ${member.name}`)
          }
        }
      }
    } catch {}
    
    // Check mission.card.md
    try {
      const missionMd = execFileSync(
        'git',
        ['show', `${treeish}:mission.card.md`],
        { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      )
      // Parse team table rows (look for | name | ...)
      for (const line of missionMd.split('\n')) {
        if (!line.startsWith('|') || line.startsWith('|---')) continue
        const cols = line.split('|').map(c => c.trim()).filter(Boolean)
        if (cols.length > 0 && memberSet.has(cols[0].toLowerCase())) {
          findings.push(`local member in mission.card.md: ${cols[0]}`)
        }
      }
    } catch {}
    
    // Check officeAssets.ts
    try {
      const officeAssets = execFileSync(
        'git',
        ['show', `${treeish}:app/src/renderer/src/officeAssets.ts`],
        { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      )
      // Look for "memberName": { in SPRITES
      for (const member of localOnly.members) {
        const pattern = new RegExp(`["']${member}["']\\s*:\\s*\\{`, 'i')
        if (pattern.test(officeAssets)) {
          findings.push(`local member in officeAssets.ts: ${member}`)
        }
      }
    } catch {}
    
    // Check path segments: characters/<member>/ or assets/characters/<member>/
    for (const file of files) {
      const segments = file.toLowerCase().split('/')
      for (const member of localOnly.members) {
        const memberLower = member.toLowerCase()
        // Look for characters/<member>/ or assets/characters/<member>/
        for (let i = 0; i < segments.length - 1; i++) {
          if (segments[i] === 'characters' && segments[i + 1] === memberLower) {
            findings.push(`local member path segment in tree: ${file}`)
            break
          }
        }
      }
    }
  }
  
  return findings
}

/**
 * Check the current branch
 * @param {string} root - repository root
 * @param {string} expected - expected branch name (default: 'master')
 * @returns {string | null} - finding string or null if correct
 */
export function checkBranch(root, expected = 'master') {
  const current = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  }).trim()
  
  if (current !== expected) {
    return `wrong branch: ${current} (expected ${expected})`
  }
  
  return null
}

/**
 * Check a pre-push hook stdin
 * @param {string} root - repository root
 * @param {string} stdinText - git pre-push stdin lines
 * @param {{members: string[], paths: string[]}} localOnly - exclusion list
 * @returns {string[]} - array of finding strings (empty = clean)
 */
export function checkPush(root, stdinText, localOnly) {
  const findings = []
  const lines = stdinText.trim().split('\n').filter(Boolean)
  
  for (const line of lines) {
    const parts = line.split(/\s+/)
    if (parts.length < 4) continue
    
    const [localRef, localSha, remoteRef, remoteSha] = parts
    
    // Deletion check (local sha is all zeros)
    if (/^0+$/.test(localSha)) {
      findings.push(`deletion not allowed: ${localRef} -> ${remoteRef}`)
      continue
    }
    
    // Check allowed refs
    const isAllowedBranch =
      localRef === 'refs/heads/github-export' && remoteRef === 'refs/heads/main'
    
    const isAllowedTag =
      /^refs\/tags\/v/.test(localRef) && localRef === remoteRef
    
    if (!isAllowedBranch && !isAllowedTag) {
      findings.push(`push not allowed: ${localRef} -> ${remoteRef}`)
      continue
    }
    
    // For allowed branch pushes, check the tree
    if (isAllowedBranch && !/^0+$/.test(localSha)) {
      const treeFindings = checkTree(root, localSha, localOnly)
      findings.push(...treeFindings)
    }
  }
  
  return findings
}

// ---- CLI ----
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.cwd()
  const cmd = process.argv[2]
  
  try {
    if (cmd === 'tree') {
      const treeish = process.argv[3]
      if (!treeish) {
        console.error('usage: node scripts/git-guard.mjs tree <treeish>')
        process.exit(2)
      }
      
      const localOnly = readLocalOnly(root)
      const findings = checkTree(root, treeish, localOnly)
      
      if (findings.length) {
        for (const f of findings) {
          console.error(f)
        }
        process.exit(1)
      }
      
      console.log('git-guard: clean')
    } else if (cmd === 'pre-push') {
      // Read stdin
      const stdinText = readFileSync(0, 'utf8')
      
      const localOnly = readLocalOnly(root)
      const findings = checkPush(root, stdinText, localOnly)
      
      if (findings.length) {
        for (const f of findings) {
          console.error(f)
        }
        process.exit(1)
      }
      
      console.log('git-guard: clean')
    } else {
      console.error('usage: node scripts/git-guard.mjs tree <treeish>')
      console.error('       node scripts/git-guard.mjs pre-push')
      process.exit(2)
    }
  } catch (err) {
    console.error(`git-guard error: ${err.message}`)
    process.exit(1)
  }
}
