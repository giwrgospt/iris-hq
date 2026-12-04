// No jsdom/@testing-library in this repo: UI is NOT rendered; we check the dictionary texts Onboarding uses.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dictionaries } from './i18n'

describe('onboarding texts', () => {
  for (const lang of ['el', 'en'] as const) {
    const d = dictionaries[lang] as Record<string, string>
    it(`${lang}: ob.* keys exist; non-Pi explanation links pi.dev and mentions Claude`, () => {
      const keys = Object.keys(d).filter(k => k.startsWith('ob.'))
      for (const k of ['ob.title', 'ob.langQ', 'ob.agentQ', 'ob.exTitle', 'ob.exBody', 'ob.exLink', 'ob.exInstall', 'ob.finish']) expect(keys).toContain(k)
      expect(d['ob.exLink']).toContain('pi.dev')
      expect(d['ob.exBody']).toContain('Claude')
      expect(d['ob.agent.claude-code']).toContain('Claude')
    })
  }
})

describe('install / agent panel texts', () => {
  for (const lang of ['el', 'en'] as const) {
    it(`${lang}: install and agent keys exist`, () => {
      const d = dictionaries[lang] as Record<string, string>
      for (const k of ['ob.install', 'ob.installPi', 'ob.installOk', 'ob.exOther', 'ob.exPiCmd', 'agent.title', 'agent.none', 'agent.current', 'agent.note']) expect(d[k], k).toBeTruthy()
    })
  }
})

describe('onboarding regressions', () => {
  for (const lang of ['el', 'en'] as const) {
    it(`${lang}: ob.exBody does not repeat ob.exTitle`, () => {
      const d = dictionaries[lang] as Record<string, string>
      expect(d['ob.exTitle']).toBeTruthy()
      expect(d['ob.exBody'].startsWith(d['ob.exTitle'])).toBe(false)
      expect(d['ob.exBody']).not.toContain(d['ob.exTitle'])
    })

    it(`${lang}: ob.exOther keeps {name} and does not restate the title's claim`, () => {
      const d = dictionaries[lang] as Record<string, string>
      expect(d['ob.exOther']).toContain('{name}')
      expect(d['ob.exOther']).not.toContain(lang === 'en' ? 'with Pi' : 'με το Pi')
    })
  }

  it('initial focus ref is on the checked radio, not index 0 (source-level; no DOM available)', () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'components', 'Onboarding.tsx'), 'utf8')
    expect(src).not.toContain('i===0?first')
    expect(src).toContain('ref={value===it.id?first')
    expect(src).toContain('ref={lang===l?first')
  })
})
