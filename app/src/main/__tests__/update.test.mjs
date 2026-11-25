// Update button: picks the newest installer in the build folder that is newer than the running app.
import { describe, it, expect } from 'vitest'
import { pickUpdate, compareVersions } from '../update.ts'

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
  it('compares versions numerically', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
  })
})
