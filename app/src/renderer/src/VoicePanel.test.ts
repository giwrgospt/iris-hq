import { it, expect, describe } from 'vitest'
import { voiceChipLabel } from './components/VoicePanel'
import type { VoiceStatus } from '../../contracts'

describe('voiceChipLabel', () => {
  it('shows loading when model not ready and no error', () => {
    const status: VoiceStatus = {
      model_ready: false,
      listening: false,
      voice_active: false,
      load_error: '',
      mode: 'accurate'
    }
    expect(voiceChipLabel(status)).toBe('Φορτώνει μοντέλο…')
  })

  it('shows memory wait when model not ready with memory error', () => {
    const status: VoiceStatus = {
      model_ready: false,
      listening: false,
      voice_active: false,
      load_error: 'Λίγη μνήμη — θα ξαναδοκιμάσω μόλις ελευθερωθεί RAM.',
      mode: 'fast'
    }
    expect(voiceChipLabel(status)).toBe('Περιμένει μνήμη…')
  })

  it('shows needs mode when model not ready with other error', () => {
    const status: VoiceStatus = {
      model_ready: false,
      listening: false,
      voice_active: false,
      load_error: 'Η γρήγορη λειτουργία απέτυχε — επίλεξε ξανά λειτουργία.',
      mode: 'fast'
    }
    expect(voiceChipLabel(status)).toBe('Χρειάζεται λειτουργία')
  })

  it('shows listening when model ready and listening', () => {
    const status: VoiceStatus = {
      model_ready: true,
      listening: true,
      voice_active: false,
      load_error: '',
      mode: 'accurate'
    }
    expect(voiceChipLabel(status)).toBe('Ακούει…')
  })

  it('shows active when model ready and voice active', () => {
    const status: VoiceStatus = {
      model_ready: true,
      listening: false,
      voice_active: true,
      load_error: '',
      mode: 'accurate'
    }
    expect(voiceChipLabel(status)).toBe('Ενεργή')
  })

  it('shows idle when model ready but not listening or active', () => {
    const status: VoiceStatus = {
      model_ready: true,
      listening: false,
      voice_active: false,
      load_error: '',
      mode: 'accurate'
    }
    expect(voiceChipLabel(status)).toBe('Σε αναμονή')
  })
})
