// Spoken key names press the key; anything else is typed as text.
import { describe, it, expect } from 'vitest'
import { voiceKey } from '../actions.ts'

describe('voiceKey', () => {
  it('maps key names (English, with punctuation or "press/πάτα") to key sequences', () => {
    expect(voiceKey('Enter.')).toBe('\r')
    expect(voiceKey('Escape')).toBe('\u001b')
    expect(voiceKey('Tab')).toBe('\t')
    expect(voiceKey('Backspace')).toBe('\u007f')
    expect(voiceKey('πάτα enter')).toBe('\r')
    expect(voiceKey('Πάτησε το Escape!')).toBe('\u001b')
    expect(voiceKey('press tab')).toBe('\t')
    expect(voiceKey('Πάνω')).toBe('\u001b[A')
    expect(voiceKey('κάτω.')).toBe('\u001b[B')
  })
  it('leaves sentences that merely contain a key word as text', () => {
    expect(voiceKey('Open the terminal and press enter')).toBeNull()
    expect(voiceKey('Πάτα enter δύο φορές')).toBeNull()
    expect(voiceKey('Ανέβα πάνω στη σκάλα')).toBeNull()
    expect(voiceKey('')).toBeNull()
  })
})
