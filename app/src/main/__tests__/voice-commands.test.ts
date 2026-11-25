// Spoken model / thinking commands (Parakeet writes English names in Greek letters) and speakable() length.
import { describe, it, expect } from 'vitest'
import { ALIASES, modelCommand, slashCommand, speakable, thinkCommand } from '../actions'

describe('modelCommand: Greek-spelled names', () => {
  it('maps Greek spelling to the Latin model id', () => {
    expect(modelCommand('Βάλε μοντέλο σόνετ')).toBe('sonnet')
    expect(modelCommand('άλλαξε το μοντέλο σε κλόουντ όπους')).toBe('claude-opus')
  })
  it('handles provider as "από X" tail and as leading word', () => {
    expect(modelCommand('βάλε μοντέλο σόνετ από όπεν ράουτερ')).toBe('openrouter/sonnet')
    expect(modelCommand('βάλε μοντέλο όπεν ράουτερ τζέμα')).toBe('openrouter/gemma')
  })
  it('bare "auto" goes to freellmapi', () => {
    expect(modelCommand('βάλε μοντέλο ώτο')).toBe('freellmapi/auto')
  })
  it('aliases resolve to exact ids', () => {
    expect(ALIASES['το γρήγορο']).toBe('freellmapi/auto')
    expect(modelCommand('Ίρις, βάλε το γρήγορο')).toBe('freellmapi/auto')
  })
  it('English still works', () => {
    expect(modelCommand('switch the model to GPT 5')).toBe('gpt-5')
  })
  it('non-model sentences are ignored', () => {
    expect(modelCommand('βάλε μουσική')).toBeNull()
    expect(modelCommand('άλλαξε μοντέλο σε κάτι καλό')).toBeNull()
  })
})

describe('thinkCommand', () => {
  it('maps spoken levels', () => {
    expect(thinkCommand('θίνκινγ χάι')).toBe('high')
    expect(thinkCommand('σκέψη υψηλή')).toBe('high')
    expect(thinkCommand('σκέψη μέτρια')).toBe('medium')
    expect(thinkCommand('θίνκινγ λόου')).toBe('low')
  })
  it('turns thinking off', () => {
    expect(thinkCommand('χωρίς σκέψη')).toBe('off')
    expect(thinkCommand('Ίρις, κλείσε τη σκέψη')).toBe('off')
  })
  it('ignores unrelated text', () => {
    expect(thinkCommand('τι ώρα είναι;')).toBeNull()
    expect(thinkCommand('βάλε μουσική')).toBeNull()
  })
  it('maps natural requests to change the level', () => {
    expect(thinkCommand('Μπορείς να αλλάξεις το thinking σε μετριό.')).toBe('medium')
    expect(thinkCommand('Ίρις, θέλω να βάλεις τη σκέψη σε υψηλό')).toBe('high')
    expect(thinkCommand('Άλλαξε το thinking σε χαμηλό παρακαλώ')).toBe('low')
    expect(thinkCommand('θα ήθελα να αλλάξεις τη σκέψη σε μέτρια')).toBe('medium')
  })
  it('does not turn normal chat about thinking into a command', () => {
    expect(thinkCommand('Μπορείς να μου πεις τι είναι το thinking;')).toBeNull()
    expect(thinkCommand('Θέλω να αλλάξεις το thinking σε κάτι άλλο')).toBeNull()
  })
})

describe('speakable', () => {
  it('reads a short multi-sentence reply in full', () => {
    const reply = 'Έγινε. Το έλεγξα. Όλα περνάνε. Δεν άλλαξα τίποτα άλλο. Θες commit; Περιμένω!'
    expect(speakable(reply)).toBe(reply)
  })
  it('cuts a long reply at a sentence boundary within 1500 chars', () => {
    const sentence = 'Αυτή είναι μια πρόταση με αρκετές λέξεις για να γεμίσει χώρο.'
    const reply = Array.from({ length: 60 }, () => sentence).join(' ')
    expect(reply.length).toBeGreaterThan(3000)
    const out = speakable(reply)
    expect(out.length).toBeLessThanOrEqual(1500)
    expect(out.length).toBeGreaterThan(1400)
    expect(out.endsWith('.')).toBe(true)
    expect(reply.startsWith(out)).toBe(true)
  })
  it('drops code fences and says there is code on screen', () => {
    const out = speakable('Δες εδώ.\n```ts\nconst x = 1\n```\nΤέλος.')
    expect(out).not.toContain('const x')
    expect(out).not.toContain('```')
    expect(out).toBe('Δες εδώ. Τέλος. Υπάρχει κώδικας στην οθόνη.')
  })
})

describe('slashCommand: spoken "σλας <command>"', () => {
  it('bare "σλας μόντελ" opens the model picker', () => {
    expect(slashCommand('Σλας μόντελ.')).toBe('/model')
    expect(slashCommand('σελας μοντέλο')).toBe('/model')
    expect(slashCommand('Ίρις, slash model')).toBe('/model')
  })
  it('passes a spoken model name and thinking level through', () => {
    expect(slashCommand('σλας μόντελ σόνετ')).toBe('/model sonnet')
    expect(slashCommand('σλας θινκ χάι')).toBe('/think high')
  })
  it('ignores ordinary speech and unknown Greek commands', () => {
    expect(slashCommand('άλλαξε μοντέλο σε σόνετ')).toBeNull()
    expect(slashCommand('σλας καλημέρα')).toBeNull()
  })
})
