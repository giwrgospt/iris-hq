import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, readdirSync, statSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { platform } from 'node:process'
import { readLocalOnly, checkBranch, checkTree } from './git-guard.mjs'

// Publishes the built artifacts of the current version as a GitHub Release
// of the private repo (derived from git remote) for auto-update.
const root = dirname(dirname(fileURLToPath(import.meta.url)))
const check = process.argv.includes('--check')
const git = (args, opts = {}) => execFileSync('git', args, { cwd: root, maxBuffer: 1 << 30, ...opts })
const gitText = (args, opts) => git(args, opts).toString('utf8').trim()

// ---- derive owner/repo from git remote ----
const remoteUrl = gitText(['remote', 'get-url', 'origin'])
const match = remoteUrl.match(/github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?$/i)
if (!match) {
  console.error(`cannot parse GitHub owner/repo from remote: ${remoteUrl}`)
  process.exit(2)
}
const OWNER = match[1]
const REPO = match[2]

const API_BASE = 'https://api.github.com'
const UPLOAD_BASE = 'https://uploads.github.com'

// ---- personal-data gate patterns (same as publish-github.mjs) ----
const USER_PATH = /(?:[a-z]:|\/c)(\\+|\/+)Users\1GP(?!\w)/gi
const LEFT_USER = /Users[\\/]+GP\b/gi
// Greek name pattern with Unicode escapes (no literal name in source)
const GREEK_NAME = /(?<![\p{L}\p{N}_])(?:\u0393\u03b9\u03ce\u03c1\u03b3|\u0393\u03b9\u03c9\u03c1\u03b3)(\u03bf\u03c2|\u03bf\u03c5|\u03bf|\u03b5)(?![\p{L}\p{N}_])/gu

// ---- git-guard: verify branch and HEAD before any network call ----
const localOnly = readLocalOnly(root)
const branchFinding = checkBranch(root)
if (branchFinding) {
  console.error(`git-guard: ${branchFinding}`)
  process.exit(1)
}
const headFindings = checkTree(root, 'HEAD', localOnly)
if (headFindings.length) {
  console.error('git-guard findings in HEAD:')
  for (const f of headFindings) console.error(`  ${f}`)
  process.exit(1)
}
console.log('git-guard: HEAD clean')

const clip = s => s.length > 40 ? s.slice(0, 40) + '…' : s
const findings = []
const gate = (path, text) => {
  const lineOf = i => text.slice(0, i).split('\n').length
  for (const m of text.matchAll(USER_PATH)) findings.push([`${path}:${lineOf(m.index)}`, `user path (${clip(m[0])})`])
  for (const m of text.matchAll(LEFT_USER)) findings.push([`${path}:${lineOf(m.index)}`, `user path (${clip(m[0])})`])
  for (const m of text.matchAll(GREEK_NAME)) findings.push([`${path}:${lineOf(m.index)}`, `owner name (${clip(m[0])})`])
}

// ---- scan app/out/** for personal data ----
const scanDir = dir => {
  const entries = readdirSync(dir, { withFileTypes: true })
  for (const e of entries) {
    const path = join(dir, e.name)
    if (e.isDirectory()) { scanDir(path); continue }
    if (!e.isFile()) continue
    // Skip binary files and large data files
    if (/\.(node|png|jpe?g|gif|webp|ico|woff2?|ttf|eot|svg)$/i.test(e.name)) continue
    const stat = statSync(path)
    if (stat.size > 10 << 20) continue // skip files > 10MB
    const buf = readFileSync(path)
    if (buf.subarray(0, 8192).includes(0)) continue // skip binary
    const text = buf.toString('utf8')
    const rel = path.slice(root.length + 1).replace(/\\/g, '/')
    gate(rel, text)
  }
}

// ---- scan extraResources files (keep in sync with package.mjs) ----
const scanExtra = path => {
  try {
    const stat = statSync(path)
    if (!stat.isFile()) return
    const buf = readFileSync(path)
    if (buf.subarray(0, 8192).includes(0)) return // skip binary
    const text = buf.toString('utf8')
    const rel = path.slice(root.length + 1).replace(/\\/g, '/')
    gate(rel, text)
  } catch {}
}

const scanExtraResources = () => {
  // Mirrors the extraResources list from scripts/package.mjs
  scanExtra(join(root, 'LICENSE'))
  scanExtra(join(root, 'app', 'build', 'THIRD_PARTY_NOTICES.txt'))
  scanExtra(join(root, 'AGENTS.md'))
  scanExtra(join(root, 'HQ.md'))
  scanExtra(join(root, 'scripts', 'update-splash.ps1'))
  scanExtra(join(root, 'app', 'src', 'renderer', 'src', 'card.generated.json'))
  scanExtra(join(root, '.pi', 'extensions', 'iris-hq.ts'))
  
  // hooks/*.mjs
  try {
    const hooksDir = join(root, 'hooks')
    for (const f of readdirSync(hooksDir)) {
      if (f.endsWith('.mjs')) scanExtra(join(hooksDir, f))
    }
  } catch {}
  
  // .pi/agents/*.md except local-only echo.md (same filter as package.mjs)
  try {
    const agentsDir = join(root, '.pi', 'agents')
    for (const f of readdirSync(agentsDir)) {
      if (f.endsWith('.md') && f !== 'echo.md') scanExtra(join(agentsDir, f))
    }
  } catch {}
}

// ---- version and artifacts ----
const pkgPath = join(root, 'app', 'package.json')
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
const version = pkg.version
const releaseDir = join(root, 'release')

console.log(`version ${version}`)

const patchZip = `Iris HQ-${version}-patch.zip`
const patchJson = `Iris HQ-${version}-patch.json`
const installer = `Iris HQ-${version}-x64.exe`

const artifacts = []
for (const name of [patchZip, patchJson, installer]) {
  const path = join(releaseDir, name)
  try {
    statSync(path)
    artifacts.push({ name, path })
  } catch {}
}

if (!artifacts.length) {
  console.error(`no artifacts found in release/ for version ${version}`)
  console.error(`expected: ${patchZip}, ${patchJson}, or ${installer}`)
  process.exit(1)
}

console.log(`artifacts: ${artifacts.map(a => a.name).join(', ')}`)

// ---- personal-data gate ----
const outDir = join(root, 'app', 'out')
try {
  statSync(outDir)
  console.log('scanning app/out/** for personal data...')
  scanDir(outDir)
} catch {
  console.log('app/out/ not found, skipping built source scan')
}

console.log('scanning extraResources for personal data...')
scanExtraResources()

if (findings.length) {
  console.error(`personal-data findings:\n${findings.map(([p, r]) => `  ${p}  ${r}`).join('\n')}`)
  process.exit(1)
}

console.log('personal-data gate: clean')

// ---- git-guard: check patch zip for local members ----
/**
 * Check a patch zip for local members in card.generated.json
 * @param {string} zipPath - path to patch zip
 * @param {{members: string[], paths: string[]}} localOnly - local-only config
 * @returns {string | null} - error message or null if clean
 */
function checkPatchZip(zipPath, localOnly) {
  if (!localOnly.members.length) return null
  
  const tempDir = mkdtempSync(join(tmpdir(), 'iris-patch-check-'))
  let error = null
  
  try {
    // Use Windows bsdtar on win32, fallback to 'tar' elsewhere
    const tarCmd = platform === 'win32'
      ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
      : 'tar'
    
    execFileSync(tarCmd, ['-xf', zipPath, '-C', tempDir], {
      stdio: 'ignore'
    })
    
    // Read card.generated.json from extracted files
    const cardPath = join(tempDir, 'hq', 'app', 'src', 'renderer', 'src', 'card.generated.json')
    const cardJson = readFileSync(cardPath, 'utf8')
    const card = JSON.parse(cardJson)
    
    if (card.team && Array.isArray(card.team)) {
      const memberSet = new Set(localOnly.members.map(m => m.toLowerCase()))
      for (const member of card.team) {
        if (member.name && memberSet.has(member.name.toLowerCase())) {
          error = `git-guard: local member in patch zip card.generated.json: ${member.name}`
          break
        }
      }
    }
  } catch (err) {
    error = `cannot verify patch zip card.generated.json: ${err.message}`
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
  
  return error
}

const patchZipArtifact = artifacts.find(a => a.name === patchZip)
if (patchZipArtifact) {
  console.log('checking patch zip for local members...')
  const patchError = checkPatchZip(patchZipArtifact.path, localOnly)
  if (patchError) {
    console.error(patchError)
    process.exit(1)
  }
  console.log('patch zip: clean')
}

// ---- verify updater repo was injected ----
const mainJs = join(root, 'app', 'out', 'main', 'index.js')
try {
  const mainSrc = readFileSync(mainJs, 'utf8')
  if (!mainSrc.includes(`/${REPO}`)) {
    console.error('updater repo not injected in app/out/main/index.js')
    process.exit(1)
  }
  console.log('repo injected: yes')
} catch (err) {
  console.error(`cannot verify repo injection: ${err.message}`)
  process.exit(1)
}

if (check) { console.log('check clean'); process.exit(0) }

// ---- compute SHA256SUMS.txt ----
const sha256 = path => {
  const hash = createHash('sha256')
  return new Promise((resolve, reject) => {
    createReadStream(path)
      .on('data', chunk => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')))
      .on('error', reject)
  })
}

const sums = []
for (const a of artifacts) {
  const hex = await sha256(a.path)
  sums.push(`${hex}  ${a.name}`)
}

const sumsPath = join(releaseDir, 'SHA256SUMS.txt')
writeFileSync(sumsPath, sums.join('\n') + '\n', 'utf8')
artifacts.push({ name: 'SHA256SUMS.txt', path: sumsPath })
console.log('SHA256SUMS.txt written')

// ---- get token from git credential ----
const cred = execFileSync('git', ['credential', 'fill'], {
  cwd: root,
  input: Buffer.from('protocol=https\nhost=github.com\n\n', 'utf8')
}).toString('utf8')

const token = cred.match(/^password=(.+)$/m)?.[1]
if (!token) {
  console.error('no GitHub token found in git credentials')
  console.error('configure with: git credential approve < ...')
  process.exit(2)
}

// ---- API helpers ----
const api = async (method, path, body) => {
  const url = `${API_BASE}${path}`
  const headers = {
    'Authorization': `Bearer ${token}`,
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'iris-hq-release',
  }
  if (body) {
    headers['Content-Type'] = 'application/json'
  }
  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  if (!res.ok) {
    console.error(`${method} ${path} failed: ${res.status} ${res.statusText}`)
    console.error(text)
    throw new Error(`API request failed: ${res.status}`)
  }
  return text ? JSON.parse(text) : null
}

const upload = async (releaseId, name, path) => {
  const url = `${UPLOAD_BASE}/repos/${OWNER}/${REPO}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`
  const headers = {
    'Authorization': `Bearer ${token}`,
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'iris-hq-release',
    'Content-Type': 'application/octet-stream',
  }
  const body = readFileSync(path)
  const res = await fetch(url, { method: 'POST', headers, body })
  const text = await res.text()
  if (!res.ok) {
    console.error(`upload ${name} failed: ${res.status} ${res.statusText}`)
    console.error(text)
    throw new Error(`upload failed: ${res.status}`)
  }
  return JSON.parse(text)
}

// ---- asset name matching (GitHub may rename spaces to dots) ----
const findAsset = (assets, name) => {
  // Matches the updater's rule: a.name === name || a.name === name.replace(/ /g,'.')
  return assets.find(a => a.name === name || a.name === name.replace(/ /g, '.'))
}

// ---- get or create release ----
const tag = `v${version}`
let release
try {
  release = await api('GET', `/repos/${OWNER}/${REPO}/releases/tags/${tag}`)
  console.log(`release ${tag} exists: ${release.html_url}`)
} catch (err) {
  if (err.message.includes('404')) {
    console.log(`creating release ${tag}...`)
    release = await api('POST', `/repos/${OWNER}/${REPO}/releases`, {
      tag_name: tag,
      target_commitish: 'main',
      name: `Iris HQ ${version}`,
      body: `Automated release of Iris HQ ${version}.\n\nBuilt from sanitized source commit.`,
      draft: false,
      prerelease: false,
      make_latest: 'true',
    })
    console.log(`release created: ${release.html_url}`)
  } else {
    throw err
  }
}

// ---- upload assets (delete existing, then upload) ----
for (const a of artifacts) {
  // Check if asset exists (using updater's matching rule)
  const existing = findAsset(release.assets, a.name)
  if (existing) {
    console.log(`deleting existing asset: ${existing.name}`)
    await api('DELETE', `/repos/${OWNER}/${REPO}/releases/assets/${existing.id}`)
  }
  
  const stat = statSync(a.path)
  console.log(`uploading ${a.name} (${(stat.size / 1024).toFixed(1)} KB)...`)
  await upload(release.id, a.name, a.path)
}

// ---- verify uploaded assets are findable ----
const updatedRelease = await api('GET', `/repos/${OWNER}/${REPO}/releases/tags/${tag}`)
const missing = []
for (const a of artifacts) {
  if (!findAsset(updatedRelease.assets, a.name)) {
    missing.push(a.name)
  }
}
if (missing.length) {
  console.error(`uploaded assets not findable with updater's rule: ${missing.join(', ')}`)
  console.error('actual asset names:', updatedRelease.assets.map(a => a.name).join(', '))
  process.exit(1)
}
console.log('asset name verification: all uploaded assets findable')

// ---- verify latest ----
const latest = await api('GET', `/repos/${OWNER}/${REPO}/releases/latest`)
if (latest.tag_name !== tag) {
  console.warn(`warning: /releases/latest is ${latest.tag_name}, not ${tag}`)
}

console.log(`\nrelease complete: ${release.html_url}`)
console.log(`assets uploaded (names as stored by GitHub):`)
for (const a of artifacts) {
  const stored = findAsset(updatedRelease.assets, a.name)
  const stat = statSync(a.path)
  const displayName = stored.name !== a.name ? `${a.name} → ${stored.name}` : a.name
  console.log(`  ${displayName}  ${(stat.size / 1024).toFixed(1)} KB`)
}
