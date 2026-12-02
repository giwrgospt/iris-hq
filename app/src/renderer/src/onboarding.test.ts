// No jsdom/@testing-library in this repo: UI is NOT rendered; we check the dictionary texts Onboarding uses.
import { describe, it, expect } from 'vitest'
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
