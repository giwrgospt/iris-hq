// Local "Update" button: the installed app looks in the workspace build folder (iris-hq/release) for an
// installer with a newer version and, on request, runs it silently and restarts. No server, no download.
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
  const pick = pickUpdate(files, current)
  if (!pick) return null

  const result: { version: string; installerPath: string; patchPath?: string } = {
    version: pick.version,
    installerPath: join(releaseDir, pick.file)
  }

  // Check if patch is available and usable
  const patchZipName = `Iris HQ-${pick.version}-patch.zip`
  const patchJsonName = `Iris HQ-${pick.version}-patch.json`
  if (files.includes(patchZipName) && files.includes(patchJsonName) && resourcesPath && electronVersion) {
    try {
      const manifestPath = join(releaseDir, patchJsonName)
      const manifest: PatchManifest = JSON.parse(await readFile(manifestPath, 'utf8'))
      if (manifest.electron === electronVersion) {
        const unpackedDir = join(resourcesPath, 'app.asar.unpacked')
        const currentHash = await hashUnpacked(unpackedDir)
        if (currentHash && currentHash === manifest.unpackedHash) {
          result.patchPath = join(releaseDir, patchZipName)
        }
      }
    } catch {
      // Patch validation failed, fall back to installer
    }
  }

  return result
}
