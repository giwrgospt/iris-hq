// "Άλλαξε το μοντέλο σε …" becomes Pi's /model command with a Pi-style model id.
import { describe, it, expect } from 'vitest'
import { modelCommand } from '../actions.ts'

describe('modelCommand', () => {
  it('explicit model changes, Greek and English', () => {
    expect(modelCommand('Άλλαξε το μοντέλο σε Claude Opus 5-5.')).toBe('claude-opus-5-5')
    expect(modelCommand('Ίρις, άλλαξε μοντέλο σε Claude Sonnet 4')).toBe('claude-sonnet-4')
    expect(modelCommand('Βάλε το model GPT 5')).toBe('gpt-5')
    expect(modelCommand('Switch the model to Gemini 2.5 Pro')).toBe('gemini-2.5-pro')
    expect(modelCommand('Change model to openrouter nemotron 3.5 lightning')).toBe('openrouter/nemotron-3.5-lightning')
  })
  it('model families without the word "model"', () => {
    expect(modelCommand('Βάλε το Claude Opus 5-5')).toBe('claude-opus-5-5')
    expect(modelCommand('Switch to GPT 5')).toBe('gpt-5')
    expect(modelCommand('Άλλαξε σε Nemotron')).toBe('nemotron')
  })
  it('leaves other requests alone', () => {
    expect(modelCommand('Ποιο είναι το καλύτερο model;')).toBeNull()
    expect(modelCommand('Βάλε μουσική')).toBeNull()
    expect(modelCommand('Άλλαξε το μοντέλο της σελίδας σε πιο μοντέρνο')).toBeNull()
    expect(modelCommand('Βάλε τάιμερ 25 λεπτά')).toBeNull()
    expect(modelCommand('Γράψε ένα script σε Python')).toBeNull()
  })
})
