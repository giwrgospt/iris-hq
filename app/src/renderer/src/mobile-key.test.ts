import { describe, it, expect } from 'vitest'
import { parsePairInput } from './mobile-key'

const KEY = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde'
const URL_BASE = 'https://desktop-x.tailnet.ts.net/'

describe('parsePairInput', () => {
  it('has a 43-char fixture key', () => {
    expect(KEY).toHaveLength(43)
  })
  it('parses full URL', () => {
    expect(parsePairInput(`${URL_BASE}#k=${KEY}`)).toBe(KEY)
  })
  it('tolerates surrounding whitespace/newline', () => {
    expect(parsePairInput(`  ${URL_BASE}#k=${KEY}\n`)).toBe(KEY)
  })
  it('accepts URL-encoded key', () => {
    expect(parsePairInput(`${URL_BASE}#k=${encodeURIComponent(KEY)}`)).toBe(KEY)
  })
  it('accepts raw key', () => {
    expect(parsePairInput(KEY)).toBe(KEY)
    expect(parsePairInput(` ${KEY}\n`)).toBe(KEY)
  })
  it('stops at &', () => {
    expect(parsePairInput(`${URL_BASE}#k=${KEY}&x=1`)).toBe(KEY)
  })
  it('rejects empty/blank', () => {
    expect(parsePairInput('')).toBeNull()
    expect(parsePairInput('   ')).toBeNull()
  })
  it('rejects too short key', () => {
    expect(parsePairInput(KEY.slice(0, 31))).toBeNull()
    expect(parsePairInput(`${URL_BASE}#k=${KEY.slice(0, 31)}`)).toBeNull()
  })
  it('rejects invalid chars', () => {
    for (const bad of ['+', '/', '=', ' ']) {
      expect(parsePairInput(KEY.slice(0, 20) + bad + KEY.slice(21))).toBeNull()
      expect(parsePairInput(`${URL_BASE}#k=${KEY.slice(0, 20)}${encodeURIComponent(bad)}${KEY.slice(21)}`)).toBeNull()
    }
  })
  it('rejects URL without #k=', () => {
    expect(parsePairInput(URL_BASE)).toBeNull()
  })
  it('rejects malformed percent encoding', () => {
    expect(parsePairInput(`${URL_BASE}#k=%E0%A4%A`)).toBeNull()
  })
})
