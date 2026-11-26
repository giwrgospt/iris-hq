// Local "Update" button: the installed app looks in the workspace build folder (iris-hq/release) for an
// installer or patch with a newer version and, on request, applies it and restarts. No server, no download.
import { readdir, readFile } from 'node:fs/promises'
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
