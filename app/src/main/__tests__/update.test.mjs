// Update button: picks the newest installer in the build folder that is newer than the running app.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { pickUpdate, compareVersions, findUpdate, hashUnpacked } from '../update.ts'
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

describe('compareVersions', () => {
  it('compares versions numerically', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    expect(compareVersions('0.1.0', '0.2.0')).toBeLessThan(0)
  })
})

describe('pickUpdate', () => {
  const files = ['Iris HQ-0.1.0-x64.exe', 'Iris HQ-0.2.0-x64.exe', 'Iris HQ-0.10.0-x64.exe', 'Iris HQ-0.2.0-x64.exe.blockmap', 'win-unpacked', 'evil.exe']
  it('returns the newest strictly newer installer (numeric, not alphabetical: 0.10 > 0.2)', () => {
    expect(pickUpdate(files, '0.1.0')).toEqual({ version: '0.10.0', file: 'Iris HQ-0.10.0-x64.exe' })
  })
  it('returns null when the running version is current or newer', () => {
    expect(pickUpdate(files, '0.10.0')).toBeNull()
    expect(pickUpdate(['Iris HQ-0.1.0-x64.exe'], '0.2.0')).toBeNull()
  })
  it('ignores anything that is not an Iris HQ installer', () => {
    expect(pickUpdate(['evil.exe', 'Iris HQ-1.0.0-x64.exe.blockmap', 'Iris HQ-1.0-x64.exe'], '0.1.0')).toBeNull()
  })
})

describe('findUpdate (patch mode)', () => {
  let tempDir
  let releaseDir
  let resourcesDir
  let unpackedDir

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'iris-update-test-'))
    releaseDir = join(tempDir, 'release')
    resourcesDir = join(tempDir, 'resources')
    unpackedDir = join(resourcesDir, 'app.asar.unpacked')
    await mkdir(releaseDir, { recursive: true })
    await mkdir(unpackedDir, { recursive: true })
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it('chooses patch when manifest is compatible', async () => {
    // Create unpacked directory with a file
    await writeFile(join(unpackedDir, 'test.txt'), 'content')
    const hash = await hashUnpacked(unpackedDir)

    // Create installer and patch files
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-x64.exe'), 'fake installer')
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.zip'), 'fake patch')
    const manifest = {
      version: '0.2.0',
      electron: '28.0.0',
      unpackedHash: hash,
      sha256: 'abc123',
      size: 1024
    }
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.json'), JSON.stringify(manifest))

    const result = await findUpdate(releaseDir, '0.1.0', resourcesDir, '28.0.0')
    expect(result).not.toBeNull()
    expect(result?.version).toBe('0.2.0')
    expect(result?.patchPath).toBe(join(releaseDir, 'Iris HQ-0.2.0-patch.zip'))
    expect(result?.installerPath).toBe(join(releaseDir, 'Iris HQ-0.2.0-x64.exe'))
  })

  it('falls back to installer when electron version differs', async () => {
    await writeFile(join(unpackedDir, 'test.txt'), 'content')
    const hash = await hashUnpacked(unpackedDir)

    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-x64.exe'), 'fake installer')
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.zip'), 'fake patch')
    const manifest = {
      version: '0.2.0',
      electron: '28.0.0',
      unpackedHash: hash,
      sha256: 'abc123',
      size: 1024
    }
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.json'), JSON.stringify(manifest))

    const result = await findUpdate(releaseDir, '0.1.0', resourcesDir, '29.0.0')
    expect(result).not.toBeNull()
    expect(result?.version).toBe('0.2.0')
    expect(result?.patchPath).toBeUndefined()
    expect(result?.installerPath).toBe(join(releaseDir, 'Iris HQ-0.2.0-x64.exe'))
  })

  it('falls back to installer when unpackedHash differs', async () => {
    await writeFile(join(unpackedDir, 'test.txt'), 'content')

    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-x64.exe'), 'fake installer')
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.zip'), 'fake patch')
    const manifest = {
      version: '0.2.0',
      electron: '28.0.0',
      unpackedHash: 'wrong-hash',
      sha256: 'abc123',
      size: 1024
    }
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.json'), JSON.stringify(manifest))

    const result = await findUpdate(releaseDir, '0.1.0', resourcesDir, '28.0.0')
    expect(result).not.toBeNull()
    expect(result?.version).toBe('0.2.0')
    expect(result?.patchPath).toBeUndefined()
    expect(result?.installerPath).toBe(join(releaseDir, 'Iris HQ-0.2.0-x64.exe'))
  })

  it('falls back to installer when manifest is missing', async () => {
    await writeFile(join(unpackedDir, 'test.txt'), 'content')

    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-x64.exe'), 'fake installer')
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.zip'), 'fake patch')
    // No manifest JSON file

    const result = await findUpdate(releaseDir, '0.1.0', resourcesDir, '28.0.0')
    expect(result).not.toBeNull()
    expect(result?.version).toBe('0.2.0')
    expect(result?.patchPath).toBeUndefined()
  })

  it('falls back to installer when manifest is corrupt', async () => {
    await writeFile(join(unpackedDir, 'test.txt'), 'content')

    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-x64.exe'), 'fake installer')
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.zip'), 'fake patch')
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.json'), 'not valid json {')

    const result = await findUpdate(releaseDir, '0.1.0', resourcesDir, '28.0.0')
    expect(result).not.toBeNull()
    expect(result?.version).toBe('0.2.0')
    expect(result?.patchPath).toBeUndefined()
  })

  it('falls back to installer when patch exists only for an older version', async () => {
    await writeFile(join(unpackedDir, 'test.txt'), 'content')
    const hash = await hashUnpacked(unpackedDir)

    // Newest version is 0.3.0 (installer only)
    await writeFile(join(releaseDir, 'Iris HQ-0.3.0-x64.exe'), 'fake installer')
    // Patch exists only for older 0.2.0
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-x64.exe'), 'fake installer 2')
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.zip'), 'fake patch')
    const manifest = {
      version: '0.2.0',
      electron: '28.0.0',
      unpackedHash: hash,
      sha256: 'abc123',
      size: 1024
    }
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.json'), JSON.stringify(manifest))

    const result = await findUpdate(releaseDir, '0.1.0', resourcesDir, '28.0.0')
    expect(result).not.toBeNull()
    expect(result?.version).toBe('0.3.0')
    expect(result?.patchPath).toBeUndefined()
    expect(result?.installerPath).toBe(join(releaseDir, 'Iris HQ-0.3.0-x64.exe'))
  })

  it('returns patch-only update when no installer exists but patch is valid', async () => {
    await writeFile(join(unpackedDir, 'test.txt'), 'content')
    const hash = await hashUnpacked(unpackedDir)

    // Patch pair only, no installer
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.zip'), 'fake patch')
    const manifest = {
      version: '0.2.0',
      electron: '28.0.0',
      unpackedHash: hash,
      sha256: 'abc123',
      size: 1024
    }
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.json'), JSON.stringify(manifest))

    const result = await findUpdate(releaseDir, '0.1.0', resourcesDir, '28.0.0')
    expect(result).not.toBeNull()
    expect(result?.version).toBe('0.2.0')
    expect(result?.patchPath).toBe(join(releaseDir, 'Iris HQ-0.2.0-patch.zip'))
    expect(result?.installerPath).toBeUndefined()
  })

  it('returns null when patch-only exists but electron version differs', async () => {
    await writeFile(join(unpackedDir, 'test.txt'), 'content')
    const hash = await hashUnpacked(unpackedDir)

    // Patch pair only, no installer
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.zip'), 'fake patch')
    const manifest = {
      version: '0.2.0',
      electron: '28.0.0',
      unpackedHash: hash,
      sha256: 'abc123',
      size: 1024
    }
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.json'), JSON.stringify(manifest))

    const result = await findUpdate(releaseDir, '0.1.0', resourcesDir, '29.0.0')
    expect(result).toBeNull()
  })

  it('skips invalid patch-only and falls back to older installer', async () => {
    await writeFile(join(unpackedDir, 'test.txt'), 'content')
    const hash = await hashUnpacked(unpackedDir)

    // Newer patch-only with wrong electron version
    await writeFile(join(releaseDir, 'Iris HQ-0.3.0-patch.zip'), 'fake patch')
    const manifest030 = {
      version: '0.3.0',
      electron: '29.0.0', // Different from running electron
      unpackedHash: hash,
      sha256: 'abc123',
      size: 1024
    }
    await writeFile(join(releaseDir, 'Iris HQ-0.3.0-patch.json'), JSON.stringify(manifest030))

    // Older installer
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-x64.exe'), 'fake installer')

    const result = await findUpdate(releaseDir, '0.1.0', resourcesDir, '28.0.0')
    expect(result).not.toBeNull()
    expect(result?.version).toBe('0.2.0')
    expect(result?.patchPath).toBeUndefined()
    expect(result?.installerPath).toBe(join(releaseDir, 'Iris HQ-0.2.0-x64.exe'))
  })

  it('prefers newer valid patch-only over older installer', async () => {
    await writeFile(join(unpackedDir, 'test.txt'), 'content')
    const hash = await hashUnpacked(unpackedDir)

    // Newer patch-only with valid manifest
    await writeFile(join(releaseDir, 'Iris HQ-0.3.0-patch.zip'), 'fake patch')
    const manifest030 = {
      version: '0.3.0',
      electron: '28.0.0',
      unpackedHash: hash,
      sha256: 'abc123',
      size: 1024
    }
    await writeFile(join(releaseDir, 'Iris HQ-0.3.0-patch.json'), JSON.stringify(manifest030))

    // Older installer
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-x64.exe'), 'fake installer')

    const result = await findUpdate(releaseDir, '0.1.0', resourcesDir, '28.0.0')
    expect(result).not.toBeNull()
    expect(result?.version).toBe('0.3.0')
    expect(result?.patchPath).toBe(join(releaseDir, 'Iris HQ-0.3.0-patch.zip'))
    expect(result?.installerPath).toBeUndefined()
  })

  it('returns null when patch pair version is not newer than current', async () => {
    await writeFile(join(unpackedDir, 'test.txt'), 'content')
    const hash = await hashUnpacked(unpackedDir)

    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.zip'), 'fake patch')
    const manifest = {
      version: '0.2.0',
      electron: '28.0.0',
      unpackedHash: hash,
      sha256: 'abc123',
      size: 1024
    }
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.json'), JSON.stringify(manifest))

    const result = await findUpdate(releaseDir, '0.2.0', resourcesDir, '28.0.0')
    expect(result).toBeNull()
  })

  it('returns null when only .zip without .json exists (not a candidate)', async () => {
    await writeFile(join(unpackedDir, 'test.txt'), 'content')

    // Only zip without manifest
    await writeFile(join(releaseDir, 'Iris HQ-0.2.0-patch.zip'), 'fake patch')
    // No JSON manifest

    const result = await findUpdate(releaseDir, '0.1.0', resourcesDir, '28.0.0')
    expect(result).toBeNull()
  })
})

describe('hashUnpacked', () => {
  let tempDir
  let unpackedDir

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'iris-hash-test-'))
    unpackedDir = join(tempDir, 'unpacked')
    await mkdir(unpackedDir, { recursive: true })
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it('returns consistent hash for same content', async () => {
    await writeFile(join(unpackedDir, 'file1.txt'), 'content1')
    await writeFile(join(unpackedDir, 'file2.txt'), 'content2')
    await mkdir(join(unpackedDir, 'subdir'))
    await writeFile(join(unpackedDir, 'subdir', 'file3.txt'), 'content3')

    const hash1 = await hashUnpacked(unpackedDir)
    const hash2 = await hashUnpacked(unpackedDir)
    expect(hash1).toBe(hash2)
    expect(hash1).toMatch(/^[0-9a-f]{64}$/)
  })

  it('includes files in nested folders (node_modules/node-pty/...)', async () => {
    await mkdir(join(unpackedDir, 'a', 'b'), { recursive: true })
    await writeFile(join(unpackedDir, 'a', 'b', 'pty.node'), 'v1')
    const hash1 = await hashUnpacked(unpackedDir)
    await writeFile(join(unpackedDir, 'a', 'b', 'pty.node'), 'v2')
    expect(await hashUnpacked(unpackedDir)).not.toBe(hash1)
  })

  it('returns different hash when file content changes', async () => {
    await writeFile(join(unpackedDir, 'file1.txt'), 'content1')
    const hash1 = await hashUnpacked(unpackedDir)

    await writeFile(join(unpackedDir, 'file1.txt'), 'different content')
    const hash2 = await hashUnpacked(unpackedDir)

    expect(hash1).not.toBe(hash2)
  })

  it('returns different hash when a file is added', async () => {
    await writeFile(join(unpackedDir, 'file1.txt'), 'content1')
    const hash1 = await hashUnpacked(unpackedDir)

    await writeFile(join(unpackedDir, 'file2.txt'), 'content2')
    const hash2 = await hashUnpacked(unpackedDir)

    expect(hash1).not.toBe(hash2)
  })

  it('returns hash of empty set for non-existent directory', async () => {
    // walkDir catches errors and returns [], so hash of empty set is returned
    const hash = await hashUnpacked(join(tempDir, 'does-not-exist'))
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    // Should be the SHA-256 hash of empty input
    expect(hash).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  })
})
