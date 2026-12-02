import { describe, it, expect } from 'vitest'
import { dictionaries as rd, t as rt } from './i18n'
import { dictionaries as md, t as mt } from '../../main/i18n'

describe('dictionaries', () => {
  for (const [name, d] of [['main', md], ['renderer', rd]] as const) {
    it(`${name}: el/en same keys, no empty strings`, () => {
      expect(Object.keys(d.en).sort()).toEqual(Object.keys(d.el).sort())
      for (const lang of ['el', 'en'] as const)
        for (const [k, v] of Object.entries(d[lang] as Record<string, string>)) expect(v.trim(), `${lang}.${k}`).not.toBe('')
    })
  }
  it('renderer has no local-only (phone/mobile/feedback/ntfy) keys', () => {
    const bad = Object.keys(rd.el).filter(k => /phone|mobile|feedback|ntfy/i.test(k))
    expect(bad).toEqual([])
  })
  it('t() substitutes vars and falls back', () => {
    expect(mt('en', 'setupWorkspaceFix', { location: 'C:/x' })).toContain('C:/x')
    expect(mt('en', 'setupWorkspaceFix', { location: 'C:/x' })).not.toContain('{location}')
    expect(rt('en', 'no.such.key')).toBe('no.such.key')
    expect(rt('en', 'x {a}', { a: 1 })).toBe('x 1')
  })
})
