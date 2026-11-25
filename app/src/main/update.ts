// Local "Update" button: the installed app looks in the workspace build folder (iris-hq/release) for an
// installer with a newer version and, on request, runs it silently and restarts. No server, no download.
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

const INSTALLER = /^Iris HQ-(\d+)\.(\d+)\.(\d+)-x64\.exe$/

export function compareVersions(a: string, b: string) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0)
  return 0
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

export async function findUpdate(releaseDir: string, current: string) {
  const files = await readdir(releaseDir).catch(() => [] as string[])
  const pick = pickUpdate(files, current)
  return pick ? { version: pick.version, path: join(releaseDir, pick.file) } : null
}
