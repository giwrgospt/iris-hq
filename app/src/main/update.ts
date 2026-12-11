// Local "Update" button: the installed app looks in the workspace build folder (iris-hq/release) for an
// installer or patch with a newer version and, on request, applies it and restarts. No server, no download.
import { readdir, readFile, writeFile, rename, unlink, stat, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const INSTALLER = /^Iris HQ-(\d+)\.(\d+)\.(\d+)-x64\.exe$/

export function compareVersions(a: string, b: string) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0)
  return 0
}

// Hash unpacked directory (sorted paths+contents) — same algorithm as package.mjs
export async function hashUnpacked(dir: string): Promise<string> {
  try {
    const files = await walkDir(dir)
    files.sort()
    const hash = createHash('sha256')
    for (const f of files) {
      hash.update(f)
      hash.update(await readFile(join(dir, f)))
    }
    return hash.digest('hex')
  } catch {
    return ''
  }
}

async function walkDir(dir: string, rel = ''): Promise<string[]> {
  const entries = await readdir(join(dir, rel), { withFileTypes: true }).catch(() => [])
  const files: string[] = []
  for (const e of entries) {
    const p = join(rel, e.name)
    if (e.isDirectory()) files.push(...(await walkDir(dir, p)))
    else if (e.isFile()) files.push(p.replace(/\\/g, '/'))
  }
  return files
}

// Newest installer strictly newer than `current`, or null.
export function pickUpdate(files: string[], current: string): { version: string; file: string } | null {
  let best: { version: string; file: string } | null = null
  for (const f of files) {
    const m = INSTALLER.exec(f)
    if (!m) continue
    const version = `${m[1]}.${m[2]}.${m[3]}`
    if (compareVersions(version, current) > 0 && (!best || compareVersions(version, best.version) > 0)) best = { version, file: f }
  }
  return best
}

interface PatchManifest {
  version: string
  electron: string
  unpackedHash: string
  sha256: string
  size: number
}

export async function findUpdate(
  releaseDir: string,
  current: string,
  resourcesPath?: string,
  electronVersion?: string
) {
  const files = await readdir(releaseDir).catch(() => [] as string[])
  
  // Collect all candidate versions from installers and patch pairs
  const versions = new Set<string>()
  for (const f of files) {
    const m = INSTALLER.exec(f)
    if (m) versions.add(`${m[1]}.${m[2]}.${m[3]}`)
  }
  for (const f of files) {
    const m = /^Iris HQ-(\d+)\.(\d+)\.(\d+)-patch\.(?:zip|json)$/.exec(f)
    if (m) versions.add(`${m[1]}.${m[2]}.${m[3]}`)
  }
  
  // Filter to versions > current, sort newest to oldest
  const candidates = Array.from(versions)
    .filter(v => compareVersions(v, current) > 0)
    .sort((a, b) => compareVersions(b, a))
  
  if (candidates.length === 0) return null
  
  // Hash unpacked dir at most once
  let currentHash: string | undefined
  if (resourcesPath && electronVersion) {
    const unpackedDir = join(resourcesPath, 'app.asar.unpacked')
    currentHash = await hashUnpacked(unpackedDir)
  }
  
  // Walk candidates newest to oldest, return first installable
  for (const version of candidates) {
    const installerName = `Iris HQ-${version}-x64.exe`
    const patchZipName = `Iris HQ-${version}-patch.zip`
    const patchJsonName = `Iris HQ-${version}-patch.json`
    
    const hasInstaller = files.includes(installerName)
    const hasPatchPair = files.includes(patchZipName) && files.includes(patchJsonName)
    
    if (!hasInstaller && !hasPatchPair) continue
    
    // Try patch first if available and validatable
    let patchPath: string | undefined
    if (hasPatchPair && currentHash && electronVersion) {
      try {
        const manifestPath = join(releaseDir, patchJsonName)
        const manifest: PatchManifest = JSON.parse(await readFile(manifestPath, 'utf8'))
        if (manifest.electron === electronVersion && currentHash === manifest.unpackedHash) {
          patchPath = join(releaseDir, patchZipName)
        }
      } catch {
        // Patch validation failed
      }
    }
    
    // Return if patch is valid or installer exists
    if (patchPath || hasInstaller) {
      return {
        version,
        installerPath: hasInstaller ? join(releaseDir, installerName) : undefined,
        patchPath
      }
    }
  }
  
  return null
}

interface GitHubRelease {
  tag_name: string
  assets: Array<{ id: number; name: string; size: number }>
  draft?: boolean
  prerelease?: boolean
}

interface SHA256Sums {
  [filename: string]: string
}

function parseSHA256Sums(content: string): SHA256Sums {
  const result: SHA256Sums = {}
  for (const line of content.split('\n')) {
    const m = /^([0-9a-f]{64})\s{2}(.+)$/i.exec(line.trim())
    if (m) result[m[2]] = m[1].toLowerCase()
  }
  return result
}

async function verifySHA256(path: string, expected: string): Promise<boolean> {
  try {
    const hash = createHash('sha256')
    const content = await readFile(path)
    hash.update(content)
    return hash.digest('hex') === expected.toLowerCase()
  } catch {
    return false
  }
}

function findAsset(release: GitHubRelease, name: string) {
  return release.assets.find(a => a.name === name || a.name === name.replace(/ /g, '.'))
}

export async function syncFromGitHub(
  repo: string,
  cacheDir: string,
  current: string,
  resourcesPath?: string,
  electronVersion?: string,
  fetchImpl: typeof fetch = fetch,
  platform: NodeJS.Platform = process.platform
): Promise<{ version: string; url?: string } | null> {
  const repoSlug = repo.trim()
  if (!repoSlug) return null
  const headers = {
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'iris-hq-updater'
  }
  
  try {
    await mkdir(cacheDir, { recursive: true })
    
    // Fetch latest release
    const latestRes = await fetchImpl(`https://api.github.com/repos/${repoSlug}/releases/latest`, { headers })
    if (!latestRes.ok) return null
    const latest: GitHubRelease = await latestRes.json()
    const version = latest.tag_name.replace(/^v/, '')
    if (compareVersions(version, current) <= 0) return null
    // macOS/Linux: no patch/installer download; just report the release page.
    if (platform !== 'win32') return { version, url: `https://github.com/${repoSlug}/releases/tag/${encodeURIComponent(latest.tag_name)}` }
    
    // Download SHA256SUMS.txt
    const sumsAsset = findAsset(latest, 'SHA256SUMS.txt')
    if (!sumsAsset) return null
    const sumsRes = await fetchImpl(`https://api.github.com/repos/${repoSlug}/releases/assets/${sumsAsset.id}`, {
      headers: { ...headers, 'Accept': 'application/octet-stream' }
    })
    if (!sumsRes.ok) return null
    const sums = parseSHA256Sums(await sumsRes.text())
    
    // Download patch manifest to decide what we need
    const patchJsonName = `Iris HQ-${version}-patch.json`
    const patchJsonAsset = findAsset(latest, patchJsonName)
    let needPatch = false
    let needInstaller = true
    
    if (patchJsonAsset && resourcesPath && electronVersion) {
      try {
        const manifestRes = await fetchImpl(`https://api.github.com/repos/${repoSlug}/releases/assets/${patchJsonAsset.id}`, {
          headers: { ...headers, 'Accept': 'application/octet-stream' }
        })
        if (manifestRes.ok) {
          const manifest: PatchManifest = await manifestRes.json()
          const unpackedDir = join(resourcesPath, 'app.asar.unpacked')
          const currentHash = await hashUnpacked(unpackedDir)
          if (manifest.electron === electronVersion && currentHash === manifest.unpackedHash) {
            needPatch = true
            needInstaller = false
          }
        }
      } catch {
        // Patch not viable, fall back to installer
      }
    }
    
    // If this release has no installer and we need one, search recent releases
    const installerName = `Iris HQ-${version}-x64.exe`
    let targetRelease = latest
    let targetVersion = version
    
    if (needInstaller && !findAsset(latest, installerName)) {
      const releasesRes = await fetchImpl(`https://api.github.com/repos/${repoSlug}/releases?per_page=20`, { headers })
      if (releasesRes.ok) {
        const releases: GitHubRelease[] = await releasesRes.json()
        const viable = releases
          .filter(r => !r.draft && !r.prerelease && compareVersions(r.tag_name.replace(/^v/, ''), current) > 0)
          .sort((a, b) => compareVersions(b.tag_name.replace(/^v/, ''), a.tag_name.replace(/^v/, '')))
        const withInstaller = viable.find(r => findAsset(r, `Iris HQ-${r.tag_name.replace(/^v/, '')}-x64.exe`))
        if (withInstaller) {
          targetRelease = withInstaller
          targetVersion = withInstaller.tag_name.replace(/^v/, '')
          // Re-fetch sums for this release
          const sumAsset = findAsset(targetRelease, 'SHA256SUMS.txt')
          if (sumAsset) {
            const sumRes = await fetchImpl(`https://api.github.com/repos/${repoSlug}/releases/assets/${sumAsset.id}`, {
              headers: { ...headers, 'Accept': 'application/octet-stream' }
            })
            if (sumRes.ok) Object.assign(sums, parseSHA256Sums(await sumRes.text()))
          }
        } else {
          return null
        }
      }
    }
    
    // Download needed files
    const downloads: string[] = []
    if (needPatch) {
      downloads.push(`Iris HQ-${version}-patch.zip`, patchJsonName)
    }
    if (needInstaller) {
      downloads.push(`Iris HQ-${targetVersion}-x64.exe`)
    }
    
    for (const fileName of downloads) {
      const finalPath = join(cacheDir, fileName)
      const expectedHash = sums[fileName]
      if (!expectedHash) return null
      
      // Skip if already valid
      if (await verifySHA256(finalPath, expectedHash)) continue
      
      // Find asset in the appropriate release
      const sourceRelease = fileName.includes(targetVersion) ? targetRelease : latest
      const asset = findAsset(sourceRelease, fileName)
      if (!asset) return null
      
      const partPath = `${finalPath}.part`
      const res = await fetchImpl(`https://api.github.com/repos/${repoSlug}/releases/assets/${asset.id}`, {
        headers: { ...headers, 'Accept': 'application/octet-stream' }
      })
      if (!res.ok) return null
      
      const buffer = Buffer.from(await res.arrayBuffer())
      await writeFile(partPath, buffer)
      
      if (!await verifySHA256(partPath, expectedHash)) {
        await unlink(partPath).catch(() => {})
        return null
      }
      
      await rename(partPath, finalPath)
    }
    
    // Clean up old versions
    const existing = await readdir(cacheDir).catch(() => [])
    for (const file of existing) {
      const m = INSTALLER.exec(file) ?? /^Iris HQ-(\d+)\.(\d+)\.(\d+)-patch\.(?:zip|json)$/.exec(file)
      if (m) {
        const fileVersion = `${m[1]}.${m[2]}.${m[3]}`
        if (compareVersions(fileVersion, current) <= 0) {
          await unlink(join(cacheDir, file)).catch(() => {})
        }
      }
    }
    
    return { version: needPatch ? version : targetVersion }
  } catch {
    return null
  }
}
