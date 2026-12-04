// Voice conversation: Pi's reply is stored on the idle event and cleaned for Greek TTS.
import { describe, it, expect } from 'vitest'
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { speakable } from '../actions.ts'
import { receive } from '../../../../hooks/telemetry.mjs'

describe('speakable', () => {
  it('drops code, links and markdown, keeps the words', () => {
    expect(speakable('## Έτοιμο\n**Όλα** καλά με το `state-lib`.\n```js\nconst x=1\n```\nΔες https://example.com')).toBe('Έτοιμο Όλα καλά με το state-lib. Δες Υπάρχει σύνδεσμος. Υπάρχει κώδικας στην οθόνη.')
  })
  it('reads markdown links as their text and adds the link notice', () => {
    expect(speakable('Δες το [README](https://x.io/r) για λεπτομέρειες.')).toBe('Δες το README για λεπτομέρειες. Υπάρχει σύνδεσμος.')
  })
  it('url-only input says only the link notice', () => {
    expect(speakable('https://a.b')).toBe('Υπάρχει σύνδεσμος.')
  })
  it('a url inside a code block does not trigger the link notice', () => {
    expect(speakable('```\ncurl https://a.b\n```')).toBe('Υπάρχει κώδικας στην οθόνη.')
  })
  it('plain text without a url gets no link notice', () => {
    expect(speakable('Όλα πήγαν καλά.')).toBe('Όλα πήγαν καλά.')
    expect(speakable('Όλα πήγαν καλά.')).not.toContain('σύνδεσμος')
  })
  it('link notice does not count toward max', () => {
    expect(speakable('Αβγ. Δεζ. https://a.b', 9)).toBe('Αβγ. Δεζ. Υπάρχει σύνδεσμος.')
  })
  it('cuts long answers at a sentence end', () => {
    const s = speakable('Πρώτη πρόταση εδώ. Η δεύτερη πρόταση είναι κάπως μεγαλύτερη. ' + 'Λέξη '.repeat(200), 120)
    expect(s).toBe('Πρώτη πρόταση εδώ. Η δεύτερη πρόταση είναι κάπως μεγαλύτερη.')
  })
  it('keeps two short sentences', () => {
    expect(speakable('Έγινε. Όλα πέρασαν!')).toBe('Έγινε. Όλα πέρασαν!')
  })
  it('reads every sentence that fits', () => {
    expect(speakable('Ένα. Δύο? Τρία… Τέσσερα.')).toBe('Ένα. Δύο? Τρία… Τέσσερα.')
    expect(speakable('Ένα. Δύο? Τρία… Τέσσερα.', 12)).toBe('Ένα. Δύο?')
  })
  it('drops the second sentence when it would exceed max', () => {
    const first = 'Η πρώτη πρόταση είναι εδώ.'
    expect(speakable(first + ' ' + 'Πολύ μεγάλη δεύτερη πρόταση '.repeat(5) + 'τέλος.', 60)).toBe(first)
    // exactly at max is kept
    expect(speakable('Αβγ. Δεζ.', 9)).toBe('Αβγ. Δεζ.')
    expect(speakable('Αβγ. Δεζ.', 8)).toBe('Αβγ.')
  })
  it('cuts a long single sentence at a word boundary with …', () => {
    const s = speakable('λέξη '.repeat(100).trim() + '.', 50)
    expect(s.endsWith('…')).toBe(true)
    expect(s.length).toBeLessThanOrEqual(51)
    expect(s).toBe(('λέξη '.repeat(10).trim()) + '…')
    expect(speakable('x'.repeat(1600)).length).toBeLessThanOrEqual(1501)
    expect(speakable('x'.repeat(1600))).toBe('x'.repeat(1500) + '…')
    expect(speakable('λέξη '.repeat(400)).length).toBeLessThanOrEqual(1501)
  })
  it('adds the code suffix only when a fenced block exists', () => {
    expect(speakable('Τρέξε το `npm test` τώρα.')).toBe('Τρέξε το npm test τώρα.')
    expect(speakable('Δες εδώ.\n```\nlet a=1\n```')).toBe('Δες εδώ. Υπάρχει κώδικας στην οθόνη.')
    expect(speakable('Δες εδώ.\n```ts\nunterminated code')).toBe('Δες εδώ. Υπάρχει κώδικας στην οθόνη.')
    // suffix does not count toward max
    expect(speakable('Αβγ. Δεζ.\n```\nx\n```', 9)).toBe('Αβγ. Δεζ. Υπάρχει κώδικας στην οθόνη.')
  })
  it('code-only input says only the code notice', () => {
    expect(speakable('```js\nconst x=1\n```')).toBe('Υπάρχει κώδικας στην οθόνη.')
    expect(speakable('```\nonly code, unterminated')).toBe('Υπάρχει κώδικας στην οθόνη.')
  })
  it('empty or whitespace input gives empty text', () => {
    expect(speakable('')).toBe('')
    expect(speakable('  \n\t ')).toBe('')
  })
  it('treats Greek ; as a sentence end', () => {
    expect(speakable('Τι κάνεις; Καλά. Ευχαριστώ.', 16)).toBe('Τι κάνεις; Καλά.')
  })
})

describe('telemetry idle reply', () => {
  it('stores a redacted, bounded reply on the idle event', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'voice-chat-'))
    try {
      const card = { team: [{ name: 'nova', worksIn: 'command' }], rooms: { command: 'C' } }
      await receive('idle', { ts: new Date().toISOString(), sessionId: 's', cwd: 'C:/x', lastAssistantText: 'Καλά είμαι! token: sk-abcdefghijklmnop' + 'x'.repeat(3000) }, { overrideDir: dir, cardOverride: card })
      const [file] = await readdir(join(dir, 'events'))
      const e = JSON.parse((await readFile(join(dir, 'events', file), 'utf8')).trim())
      expect(e.payload.reply.startsWith('Καλά είμαι!')).toBe(true)
      expect(e.payload.reply).not.toContain('sk-abcdefghijklmnop')
      expect(e.payload.reply.length).toBeLessThanOrEqual(4001)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
  const idleReply = async (text) => {
    const dir = await mkdtemp(join(tmpdir(), 'voice-chat-'))
    try {
      const card = { team: [{ name: 'nova', worksIn: 'command' }], rooms: { command: 'C' } }
      await receive('idle', { ts: new Date().toISOString(), sessionId: 's', cwd: 'C:/x', lastAssistantText: text }, { overrideDir: dir, cardOverride: card })
      const [file] = await readdir(join(dir, 'events'))
      return JSON.parse((await readFile(join(dir, 'events', file), 'utf8')).trim()).payload.reply
    } finally { await rm(dir, { recursive: true, force: true }) }
  }
  it('stores a 3000-char reply whole', async () => {
    const r = await idleReply('y'.repeat(3000))
    expect(r.length).toBe(3000)
    expect(r).not.toContain('…')
  })
  it('caps a 5000-char reply at 4000 chars plus ellipsis', async () => {
    const r = await idleReply('y'.repeat(5000))
    expect(r).toBe('y'.repeat(4000) + '…')
    expect(r.length).toBe(4001)
  })
  it('redacts a secret deep (~3500) in a long reply', async () => {
    const r = await idleReply('y'.repeat(3500) + ' sk-abcdefghijklmnop ' + 'y'.repeat(1500))
    expect(r).not.toContain('sk-abcdefghijklmnop')
    expect(r.length).toBeLessThanOrEqual(4001)
  })
})
