import { it, expect, describe } from 'vitest'
import { DEFAULT_WIDTH, clampWidth, loadWidth, saveWidth, MIN_TERMINAL, MIN_MAP } from './terminal-width'

function fakeStorage(initial: Record<string, string> = {}): Pick<Storage, 'getItem' | 'setItem'> {
  const store = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) }
  }
}

describe('DEFAULT_WIDTH', () => {
  it('returns default for 800px viewport', () => {
    expect(DEFAULT_WIDTH(800)).toBe(380)
  })

  it('returns clamped 38% for 1280px viewport', () => {
    expect(DEFAULT_WIDTH(1280)).toBe(0.38 * 1280) // 486.4
  })

  it('returns clamped 38% for 2560px viewport', () => {
    expect(DEFAULT_WIDTH(2560)).toBe(760) // capped at max
  })

  it('returns minimum 380 for small viewport', () => {
    expect(DEFAULT_WIDTH(500)).toBe(380)
  })
})

describe('clampWidth', () => {
  it('clamps to minimum 320', () => {
    expect(clampWidth(100, 1280)).toBe(MIN_TERMINAL)
  })

  it('clamps to viewport - MIN_MAP when wider', () => {
    const vp = 1000
    expect(clampWidth(800, vp)).toBe(vp - MIN_MAP) // 640
  })

  it('allows value in valid range', () => {
    expect(clampWidth(500, 1280)).toBe(500)
  })

  it('handles tiny viewport', () => {
    expect(clampWidth(400, 500)).toBe(MIN_TERMINAL) // max is 500-360=140, but floor is 320
  })
})

describe('loadWidth', () => {
  it('loads default for 800px viewport with no saved value', () => {
    const storage = fakeStorage()
    expect(loadWidth(800, storage)).toBe(clampWidth(DEFAULT_WIDTH(800), 800))
  })

  it('loads default for 1280px viewport with no saved value', () => {
    const storage = fakeStorage()
    expect(loadWidth(1280, storage)).toBe(clampWidth(DEFAULT_WIDTH(1280), 1280))
  })

  it('loads default for 2560px viewport with no saved value', () => {
    const storage = fakeStorage()
    expect(loadWidth(2560, storage)).toBe(clampWidth(DEFAULT_WIDTH(2560), 2560))
  })

  it('returns saved value when present', () => {
    const storage = fakeStorage({ 'hq-terminal-width': '450' })
    expect(loadWidth(1280, storage)).toBe(450)
  })

  it('clamps saved value to valid range', () => {
    const storage = fakeStorage({ 'hq-terminal-width': '100' })
    expect(loadWidth(1280, storage)).toBe(MIN_TERMINAL)
  })

  it('falls back to default when saved value is invalid', () => {
    const storage = fakeStorage({ 'hq-terminal-width': 'abc' })
    expect(loadWidth(800, storage)).toBe(clampWidth(DEFAULT_WIDTH(800), 800))
  })

  it('migrates legacy big=1 to 62% of viewport', () => {
    const storage = fakeStorage({ 'hq-terminal-big': '1' })
    const vp = 1280
    expect(loadWidth(vp, storage)).toBe(clampWidth(0.62 * vp, vp))
  })

  it('ignores legacy big when not "1"', () => {
    const storage = fakeStorage({ 'hq-terminal-big': '0' })
    expect(loadWidth(800, storage)).toBe(clampWidth(DEFAULT_WIDTH(800), 800))
  })

  it('prefers saved value over legacy big', () => {
    const storage = fakeStorage({ 'hq-terminal-width': '500', 'hq-terminal-big': '1' })
    expect(loadWidth(1280, storage)).toBe(500)
  })

  it('handles tiny viewport with no saved value', () => {
    const storage = fakeStorage()
    expect(loadWidth(500, storage)).toBe(MIN_TERMINAL)
  })
})

describe('saveWidth', () => {
  it('saves width to storage', () => {
    const storage = fakeStorage()
    saveWidth(450, storage)
    expect(storage.getItem('hq-terminal-width')).toBe('450')
  })

  it('roundtrips save and load', () => {
    const storage = fakeStorage()
    const vp = 1280
    const width = 600
    saveWidth(width, storage)
    expect(loadWidth(vp, storage)).toBe(width)
  })
})
