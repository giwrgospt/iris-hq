// Tests for GitHub release sync (syncFromGitHub)
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { syncFromGitHub, findUpdate, hashUnpacked } from '../update.ts'
import { mkdtemp, rm, writeFile, mkdir, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const TEST_REPO = 'example-owner/iris-hq'

// Helper to compute sha256 of a buffer
function sha256(data) {
  return createHash('sha256').update(data).digest('hex')
}

// Fake fetch implementation
class FakeFetch {
  constructor() {
    this.calls = []
    this.responses = new Map()
  }

  reset() {
    this.calls = []
    this.responses.clear()
  }

  setResponse(url, response) {
    this.responses.set(url, response)
  }

  fetch = async (url, options) => {
    this.calls.push({ url, options })
    
    const handler = this.responses.get(url)
    if (!handler) {
      return {
        ok: false,
        status: 404,
        json: async () => ({ message: 'Not found' }),
        text: async () => 'Not found'
      }
    }

    if (typeof handler === 'function') {
      return handler(url, options)
    }

    return handler
  }

  hasAuthHeader(token) {
    return this.calls.every(call => 
      call.options?.headers?.Authorization === `Bearer ${token}`
    )
  }

  getCall(url) {
    return this.calls.find(c => c.url.includes(url))
  }
}

describe('syncFromGitHub', () => {
  let tempDir
  let cacheDir
  let resourcesDir
  let unpackedDir
  let fakeFetch

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'iris-sync-test-'))
    cacheDir = join(tempDir, 'cache')
    resourcesDir = join(tempDir, 'resources')
    unpackedDir = join(resourcesDir, 'app.asar.unpacked')
    await mkdir(cacheDir, { recursive: true })
    await mkdir(unpackedDir, { recursive: true })
    
    fakeFetch = new FakeFetch()
    
    // Spy on console to verify token never leaks
    vi.spyOn(console, 'log')
    vi.spyOn(console, 'error')
    vi.spyOn(console, 'warn')
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('1. returns null when latest is not newer than current, downloads nothing', async () => {
    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/latest`, {
      ok: true,
      json: async () => ({
        tag_name: 'v0.5.0',
        assets: []
      })
    })

    const result = await syncFromGitHub(TEST_REPO, cacheDir, '0.5.0', 'test-token', resourcesDir, '28.0.0', fakeFetch.fetch)
    
    expect(result).toBeNull()
    expect(fakeFetch.calls).toHaveLength(1)
    expect(fakeFetch.hasAuthHeader('test-token')).toBe(true)
    
    const files = await readdir(cacheDir)
    expect(files).toHaveLength(0)
  })

  it('2. downloads patch when it fits (dotted asset names), files saved with space names, findUpdate finds them', async () => {
    // Create unpacked dir with known content
    await writeFile(join(unpackedDir, 'test.txt'), 'test content')
    const unpackedHash = await hashUnpacked(unpackedDir)

    const patchZipData = Buffer.from('fake patch zip')
    const patchJsonData = JSON.stringify({
      version: '0.6.0',
      electron: '28.0.0',
      unpackedHash,
      sha256: sha256(patchZipData),
      size: patchZipData.length
    })
    // SHA256SUMS.txt has space names (canonical)
    const sumsData = `${sha256(patchZipData)}  Iris HQ-0.6.0-patch.zip\n${sha256(patchJsonData)}  Iris HQ-0.6.0-patch.json\n`

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/latest`, {
      ok: true,
      json: async () => ({
        tag_name: 'v0.6.0',
        assets: [
          { id: 1, name: 'SHA256SUMS.txt', size: sumsData.length },
          // GitHub renames assets: spaces → dots
          { id: 2, name: 'Iris.HQ-0.6.0-patch.json', size: patchJsonData.length },
          { id: 3, name: 'Iris.HQ-0.6.0-patch.zip', size: patchZipData.length }
        ]
      })
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/1`, {
      ok: true,
      text: async () => sumsData
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/2`, {
      ok: true,
      json: async () => JSON.parse(patchJsonData),
      arrayBuffer: async () => Buffer.from(patchJsonData)
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/3`, {
      ok: true,
      arrayBuffer: async () => patchZipData
    })

    const result = await syncFromGitHub(TEST_REPO, cacheDir, '0.5.0', 'my-token', resourcesDir, '28.0.0', fakeFetch.fetch)
    
    expect(result).toEqual({ version: '0.6.0' })
    expect(fakeFetch.hasAuthHeader('my-token')).toBe(true)
    
    // Files saved with canonical space names
    const files = await readdir(cacheDir)
    expect(files).toContain('Iris HQ-0.6.0-patch.zip')
    expect(files).toContain('Iris HQ-0.6.0-patch.json')
    expect(files).not.toContain('Iris HQ-0.6.0-x64.exe')
    expect(files).not.toContain('Iris.HQ-0.6.0-patch.zip')
    expect(files).not.toContain('Iris.HQ-0.6.0-patch.json')
    
    // findUpdate finds patch files with space names
    const update = await findUpdate(cacheDir, '0.5.0', resourcesDir, '28.0.0')
    expect(update?.version).toBe('0.6.0')
    expect(update?.patchPath).toBe(join(cacheDir, 'Iris HQ-0.6.0-patch.zip'))
  })

  it('3. downloads installer when patch does not fit (different electron version), dotted assets', async () => {
    await writeFile(join(unpackedDir, 'test.txt'), 'test content')
    const unpackedHash = await hashUnpacked(unpackedDir)

    const installerData = Buffer.from('fake installer exe')
    const patchJsonData = JSON.stringify({
      version: '0.6.0',
      electron: '28.0.0',
      unpackedHash,
      sha256: 'abc',
      size: 100
    })
    const sumsData = `${sha256(installerData)}  Iris HQ-0.6.0-x64.exe\n${sha256(patchJsonData)}  Iris HQ-0.6.0-patch.json\n`

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/latest`, {
      ok: true,
      json: async () => ({
        tag_name: 'v0.6.0',
        assets: [
          { id: 1, name: 'SHA256SUMS.txt', size: sumsData.length },
          { id: 2, name: 'Iris.HQ-0.6.0-patch.json', size: patchJsonData.length },
          { id: 4, name: 'Iris.HQ-0.6.0-x64.exe', size: installerData.length }
        ]
      })
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/1`, {
      ok: true,
      text: async () => sumsData
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/2`, {
      ok: true,
      json: async () => JSON.parse(patchJsonData)
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/4`, {
      ok: true,
      arrayBuffer: async () => installerData
    })

    // Different electron version (29.0.0 vs 28.0.0 in manifest)
    const result = await syncFromGitHub(TEST_REPO, cacheDir, '0.5.0', 'test-token', resourcesDir, '29.0.0', fakeFetch.fetch)
    
    expect(result).toEqual({ version: '0.6.0' })
    
    const files = await readdir(cacheDir)
    expect(files).toContain('Iris HQ-0.6.0-x64.exe')
    expect(files).not.toContain('Iris HQ-0.6.0-patch.zip')
    expect(files).not.toContain('Iris.HQ-0.6.0-x64.exe')
  })

  it('4. falls back to older release with installer when latest is patch-only and does not fit, dotted assets', async () => {
    await writeFile(join(unpackedDir, 'test.txt'), 'different content')
    const wrongHash = await hashUnpacked(unpackedDir)

    // Latest release (0.7.0) has only patch, incompatible
    const patchJsonData = JSON.stringify({
      version: '0.7.0',
      electron: '28.0.0',
      unpackedHash: 'wrong-hash-not-matching',
      sha256: 'abc',
      size: 100
    })
    const latestSums = `${sha256(patchJsonData)}  Iris HQ-0.7.0-patch.json\n`

    // Older release (0.6.0) has installer
    const installerData = Buffer.from('installer 0.6.0')
    const olderSums = `${sha256(installerData)}  Iris HQ-0.6.0-x64.exe\n`

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/latest`, {
      ok: true,
      json: async () => ({
        tag_name: 'v0.7.0',
        assets: [
          { id: 1, name: 'SHA256SUMS.txt', size: latestSums.length },
          { id: 2, name: 'Iris.HQ-0.7.0-patch.json', size: patchJsonData.length }
        ]
      })
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/1`, {
      ok: true,
      text: async () => latestSums
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/2`, {
      ok: true,
      json: async () => JSON.parse(patchJsonData)
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases?per_page=20`, {
      ok: true,
      json: async () => [
        {
          tag_name: 'v0.7.0',
          draft: false,
          prerelease: false,
          assets: [
            { id: 2, name: 'Iris.HQ-0.7.0-patch.json', size: patchJsonData.length }
          ]
        },
        {
          tag_name: 'v0.6.0',
          draft: false,
          prerelease: false,
          assets: [
            { id: 10, name: 'SHA256SUMS.txt', size: olderSums.length },
            { id: 11, name: 'Iris.HQ-0.6.0-x64.exe', size: installerData.length }
          ]
        }
      ]
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/10`, {
      ok: true,
      text: async () => olderSums
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/11`, {
      ok: true,
      arrayBuffer: async () => installerData
    })

    const result = await syncFromGitHub(TEST_REPO, cacheDir, '0.5.0', 'test-token', resourcesDir, '29.0.0', fakeFetch.fetch)
    
    // Should return the older release version that has the installer
    expect(result).toEqual({ version: '0.6.0' })
    
    const files = await readdir(cacheDir)
    expect(files).toContain('Iris HQ-0.6.0-x64.exe')
    expect(files).not.toContain('Iris.HQ-0.6.0-x64.exe')
  })

  it('5. returns null on sha256 mismatch, no final file and no leftover .part', async () => {
    const installerData = Buffer.from('fake installer')
    const wrongHash = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    const sumsData = `${wrongHash}  Iris HQ-0.6.0-x64.exe\n`

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/latest`, {
      ok: true,
      json: async () => ({
        tag_name: 'v0.6.0',
        assets: [
          { id: 1, name: 'SHA256SUMS.txt', size: sumsData.length },
          { id: 2, name: 'Iris.HQ-0.6.0-x64.exe', size: installerData.length }
        ]
      })
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/1`, {
      ok: true,
      text: async () => sumsData
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/2`, {
      ok: true,
      arrayBuffer: async () => installerData
    })

    const result = await syncFromGitHub(TEST_REPO, cacheDir, '0.5.0', 'test-token', resourcesDir, '28.0.0', fakeFetch.fetch)
    
    expect(result).toBeNull()
    
    const files = await readdir(cacheDir)
    expect(files).not.toContain('Iris HQ-0.6.0-x64.exe')
    expect(files).not.toContain('Iris HQ-0.6.0-x64.exe.part')
  })

  it('6. returns null when SHA256SUMS is missing or file is missing from it', async () => {
    // Test 6a: SHA256SUMS.txt asset missing
    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/latest`, {
      ok: true,
      json: async () => ({
        tag_name: 'v0.6.0',
        assets: [
          { id: 2, name: 'Iris.HQ-0.6.0-x64.exe', size: 100 }
        ]
      })
    })

    let result = await syncFromGitHub(TEST_REPO, cacheDir, '0.5.0', 'test-token', resourcesDir, '28.0.0', fakeFetch.fetch)
    expect(result).toBeNull()

    fakeFetch.reset()

    // Test 6b: SHA256SUMS exists but doesn't contain the needed file
    const sumsData = `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  SomeOtherFile.exe\n`
    
    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/latest`, {
      ok: true,
      json: async () => ({
        tag_name: 'v0.6.0',
        assets: [
          { id: 1, name: 'SHA256SUMS.txt', size: sumsData.length },
          { id: 2, name: 'Iris.HQ-0.6.0-x64.exe', size: 100 }
        ]
      })
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/1`, {
      ok: true,
      text: async () => sumsData
    })

    result = await syncFromGitHub(TEST_REPO, cacheDir, '0.5.0', 'test-token', resourcesDir, '28.0.0', fakeFetch.fetch)
    expect(result).toBeNull()
  })

  it('7. returns null on HTTP errors (401, 404) and network failures, does not throw', async () => {
    // Test 7a: 401 Unauthorized
    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/latest`, {
      ok: false,
      status: 401
    })

    let result = await syncFromGitHub(TEST_REPO, cacheDir, '0.5.0', 'test-token', resourcesDir, '28.0.0', fakeFetch.fetch)
    expect(result).toBeNull()

    fakeFetch.reset()

    // Test 7b: 404 Not Found
    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/latest`, {
      ok: false,
      status: 404
    })

    result = await syncFromGitHub(TEST_REPO, cacheDir, '0.5.0', 'test-token', resourcesDir, '28.0.0', fakeFetch.fetch)
    expect(result).toBeNull()

    fakeFetch.reset()

    // Test 7c: Network error (fetch throws)
    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/latest`, () => {
      throw new Error('Network error: ECONNREFUSED')
    })

    result = await syncFromGitHub(TEST_REPO, cacheDir, '0.5.0', 'test-token', resourcesDir, '28.0.0', fakeFetch.fetch)
    expect(result).toBeNull()
  })

  it('8. every request carries Authorization header and token never appears in errors or logs', async () => {
    const SECRET_TOKEN = 'fake-token-SENTINEL-7f3a1234567890abcdefghijklmnopqrstuvwxyz'
    
    const installerData = Buffer.from('fake installer')
    const sumsData = `${sha256(installerData)}  Iris HQ-0.6.0-x64.exe\n`

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/latest`, {
      ok: true,
      json: async () => ({
        tag_name: 'v0.6.0',
        assets: [
          { id: 1, name: 'SHA256SUMS.txt', size: sumsData.length },
          { id: 2, name: 'Iris.HQ-0.6.0-x64.exe', size: installerData.length }
        ]
      })
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/1`, {
      ok: true,
      text: async () => sumsData
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/2`, {
      ok: true,
      arrayBuffer: async () => installerData
    })

    await syncFromGitHub(TEST_REPO, cacheDir, '0.5.0', SECRET_TOKEN, resourcesDir, '28.0.0', fakeFetch.fetch)
    
    // Verify all requests have auth header
    expect(fakeFetch.hasAuthHeader(SECRET_TOKEN)).toBe(true)
    
    // Verify token never appears in console logs
    const allLogs = [
      ...console.log.mock.calls.flat(),
      ...console.error.mock.calls.flat(),
      ...console.warn.mock.calls.flat()
    ].join(' ')
    
    expect(allLogs).not.toContain(SECRET_TOKEN)
    expect(allLogs).not.toContain('SENTINEL-7f3a')

    // Test that token doesn't leak in error scenario either
    fakeFetch.reset()
    vi.clearAllMocks()

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/latest`, () => {
      throw new Error('Network failure')
    })

    await syncFromGitHub(TEST_REPO, cacheDir, '0.5.0', SECRET_TOKEN, resourcesDir, '28.0.0', fakeFetch.fetch)
    
    const errorLogs = [
      ...console.log.mock.calls.flat(),
      ...console.error.mock.calls.flat(),
      ...console.warn.mock.calls.flat()
    ].join(' ')
    
    expect(errorLogs).not.toContain(SECRET_TOKEN)
  })

  it('9. already-downloaded valid file is not downloaded again', async () => {
    const installerData = Buffer.from('fake installer')
    const sumsData = `${sha256(installerData)}  Iris HQ-0.6.0-x64.exe\n`

    // Pre-populate cache with valid file (space name)
    await writeFile(join(cacheDir, 'Iris HQ-0.6.0-x64.exe'), installerData)

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/latest`, {
      ok: true,
      json: async () => ({
        tag_name: 'v0.6.0',
        assets: [
          { id: 1, name: 'SHA256SUMS.txt', size: sumsData.length },
          { id: 2, name: 'Iris.HQ-0.6.0-x64.exe', size: installerData.length }
        ]
      })
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/1`, {
      ok: true,
      text: async () => sumsData
    })

    // Should NOT call asset 2 since file already exists and is valid
    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/2`, {
      ok: true,
      arrayBuffer: async () => {
        throw new Error('Should not download already-valid file')
      }
    })

    const result = await syncFromGitHub(TEST_REPO, cacheDir, '0.5.0', 'test-token', resourcesDir, '28.0.0', fakeFetch.fetch)
    
    expect(result).toEqual({ version: '0.6.0' })
    
    // Verify installer was not re-downloaded
    const installerCall = fakeFetch.getCall('releases/assets/2')
    expect(installerCall).toBeUndefined()
  })

  it('10. old version files (<= current) in cacheDir are removed', async () => {
    // Pre-populate cache with old versions (space names)
    await writeFile(join(cacheDir, 'Iris HQ-0.3.0-x64.exe'), 'old installer')
    await writeFile(join(cacheDir, 'Iris HQ-0.4.0-x64.exe'), 'old installer')
    await writeFile(join(cacheDir, 'Iris HQ-0.5.0-x64.exe'), 'current installer')
    await writeFile(join(cacheDir, 'Iris HQ-0.4.0-patch.zip'), 'old patch')
    await writeFile(join(cacheDir, 'Iris HQ-0.4.0-patch.json'), '{}')

    const installerData = Buffer.from('new installer 0.6.0')
    const sumsData = `${sha256(installerData)}  Iris HQ-0.6.0-x64.exe\n`

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/latest`, {
      ok: true,
      json: async () => ({
        tag_name: 'v0.6.0',
        assets: [
          { id: 1, name: 'SHA256SUMS.txt', size: sumsData.length },
          { id: 2, name: 'Iris.HQ-0.6.0-x64.exe', size: installerData.length }
        ]
      })
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/1`, {
      ok: true,
      text: async () => sumsData
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/2`, {
      ok: true,
      arrayBuffer: async () => installerData
    })

    const result = await syncFromGitHub(TEST_REPO, cacheDir, '0.5.0', 'test-token', resourcesDir, '28.0.0', fakeFetch.fetch)
    
    expect(result).toEqual({ version: '0.6.0' })
    
    const files = await readdir(cacheDir)
    
    // Old versions should be removed
    expect(files).not.toContain('Iris HQ-0.3.0-x64.exe')
    expect(files).not.toContain('Iris HQ-0.4.0-x64.exe')
    expect(files).not.toContain('Iris HQ-0.5.0-x64.exe')
    expect(files).not.toContain('Iris HQ-0.4.0-patch.zip')
    expect(files).not.toContain('Iris HQ-0.4.0-patch.json')
    
    // New version should be present (space name)
    expect(files).toContain('Iris HQ-0.6.0-x64.exe')
  })

  it('11. returns null immediately when repo is empty, fetchImpl never called', async () => {
    // Empty string repo
    let result = await syncFromGitHub('', cacheDir, '0.5.0', 'test-token', resourcesDir, '28.0.0', fakeFetch.fetch)
    expect(result).toBeNull()
    expect(fakeFetch.calls).toHaveLength(0)

    fakeFetch.reset()

    // Whitespace-only repo
    result = await syncFromGitHub('   ', cacheDir, '0.5.0', 'test-token', resourcesDir, '28.0.0', fakeFetch.fetch)
    expect(result).toBeNull()
    expect(fakeFetch.calls).toHaveLength(0)
  })

  it('12. legacy backward compatibility: space-named assets still work', async () => {
    // Test that old releases with space-named assets still work
    const installerData = Buffer.from('legacy installer')
    const sumsData = `${sha256(installerData)}  Iris HQ-0.6.0-x64.exe\n`

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/latest`, {
      ok: true,
      json: async () => ({
        tag_name: 'v0.6.0',
        assets: [
          { id: 1, name: 'SHA256SUMS.txt', size: sumsData.length },
          // Legacy: space-named assets (pre-GitHub renaming)
          { id: 2, name: 'Iris HQ-0.6.0-x64.exe', size: installerData.length }
        ]
      })
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/1`, {
      ok: true,
      text: async () => sumsData
    })

    fakeFetch.setResponse(`https://api.github.com/repos/${TEST_REPO}/releases/assets/2`, {
      ok: true,
      arrayBuffer: async () => installerData
    })

    const result = await syncFromGitHub(TEST_REPO, cacheDir, '0.5.0', 'test-token', resourcesDir, '28.0.0', fakeFetch.fetch)
    
    expect(result).toEqual({ version: '0.6.0' })
    
    const files = await readdir(cacheDir)
    expect(files).toContain('Iris HQ-0.6.0-x64.exe')
  })
})
