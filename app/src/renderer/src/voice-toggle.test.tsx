// @vitest-environment node
import {describe, expect, it, vi} from 'vitest'
import {renderToString} from 'react-dom/server'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

let LANG: 'el' | 'en' = 'el'
vi.mock('react-dom/client', () => ({createRoot: () => ({render: () => {}})}))
vi.mock('@xterm/xterm', () => ({Terminal: class {}}))
vi.mock('@xterm/addon-fit', () => ({FitAddon: class {}}))
vi.mock('@xterm/addon-web-links', () => ({WebLinksAddon: class {}}))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))
vi.mock('./i18n', async orig => {
  const m: any = await orig()
  return {...m, useLang: () => ({lang: LANG, t: (k: string, v?: any) => m.t(LANG, k, v), prefs: null, setPrefs: async () => {}})}
})
const store = {getItem: () => null, setItem: () => {}}
vi.stubGlobal('localStorage', store)
vi.stubGlobal('window', {innerWidth: 1400, localStorage: store, addEventListener() {}, removeEventListener() {}, api: {}})
vi.stubGlobal('document', {getElementById: () => ({})})

const {dictionaries, t} = await import('./i18n')
const {VoiceToggle} = await import('./index')
const Terminal = (await import('./Terminal')).default
const css = readFileSync(join(__dirname, 'style.css'), 'utf8')

describe('VoiceToggle SSR (initial enabled=true)', () => {
  for (const lang of ['el', 'en'] as const)
    it(`renders ON label, aria-pressed and tipOn in ${lang}`, () => {
      LANG = lang
      const h = renderToString(<VoiceToggle />)
      expect(h).toContain('aria-pressed="true"')
      expect(h).toContain(t(lang, 'voice.on').replace(/&/g, '&amp;'))
      expect(h).toContain('title="' + t(lang, 'voice.tipOn') + '"')
      expect(h).not.toMatch(/class="[^"]*\boff\b/)
      expect(h).not.toContain(t(lang, 'voice.off'))
    })
  it('i18n has all 4 keys in both languages, ON differs from OFF', () => {
    for (const lang of ['el', 'en'] as const) {
      for (const k of ['voice.on', 'voice.off', 'voice.tipOn', 'voice.tipOff']) expect(dictionaries[lang][k], lang + k).toBeTruthy()
      expect(dictionaries[lang]['voice.on']).not.toBe(dictionaries[lang]['voice.off'])
    }
  })
})

describe('VoiceToggle switch redesign', () => {
  const src = readFileSync(join(__dirname, 'index.tsx'), 'utf8')
  it('SSR renders iris-switch class and voice.name', () => {
    for (const lang of ['el', 'en'] as const) {
      LANG = lang
      const h = renderToString(<VoiceToggle />)
      expect(h).toContain('class="iris-switch')
      expect(h).toContain(t(lang, 'voice.name'))
      expect(h).not.toMatch(/class="[^"]*\boff\b/)
    }
  })
  it('css: .iris-switch no-drag, old .voice-toggle.off removed, VoicePanel .voice-toggle kept', () => {
    expect(css).toContain('.iris-switch')
    expect(css).toContain('-webkit-app-region:no-drag')
    expect(css).not.toContain('.voice-toggle.off')
    expect(css).toMatch(/\.voice-toggle\b/)
  })
  it('index.tsx places <VoiceToggle/> after brand, before grow, not next to minimize', () => {
    const b = src.indexOf('className="brand"'), v = src.indexOf('<VoiceToggle/>'), g = src.indexOf('className="grow"')
    expect(b).toBeGreaterThan(-1)
    expect(v).toBeGreaterThan(b)
    expect(g).toBeGreaterThan(v)
    expect(src.slice(b, v)).not.toMatch(/minimi[sz]e/i)
    expect(src.slice(v, g)).toBe('<VoiceToggle/><div ')
  })
  it('i18n has voice.name in el and en', () => {
    for (const lang of ['el', 'en'] as const) expect(dictionaries[lang]['voice.name'], lang).toBeTruthy()
  })
})

describe('Terminal collapsed SSR', () => {
  it('section collapsed, toggle aria-expanded=false, extras present', () => {
    LANG = 'el'
    const s = renderToString(<Terminal onStatus={() => {}} />)
    expect(s).toMatch(/<section class="terminal collapsed/)
    expect(s).not.toContain('expanded ')
    expect(s).toContain('aria-expanded="false"')
    expect(s).toContain('class="dock-extra"')
    expect(s).toContain('class="dock-arrow"')
    expect(s).toContain('class="dock-caret"')
    expect(s).toContain('▸')
  })
})

describe('style.css dock rules', () => {
  it('side-collapsed strip rules exist', () => {
    expect(css).toContain('.stage.side .terminal.collapsed .dock-extra')
    expect(css).toContain('.stage.side .terminal.collapsed .dock-caret{display:none}')
    expect(css).toContain('writing-mode:vertical-rl')
    expect(css).toContain('.stage.side .terminal.collapsed{width:30px')
  })
  it('no .terminal.collapsed rule outside .stage.side (bottom dock unchanged)', () => {
    const sels = css.split('}').map(r => r.split('{')[0]).flatMap(s => s.split(','))
    const bad = sels.filter(s => s.includes('.terminal.collapsed') && !s.includes('.stage.side'))
    expect(bad).toEqual([])
    expect(css.match(/writing-mode:vertical-rl/g)!.length).toBe(1)
  })
})
