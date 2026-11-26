import { describe, it, expect, vi, beforeEach } from 'vitest'
import { firstLine, newIdle, playQuestChime } from './components/PiDone'
import type { LogEvent } from '../../contracts'

describe('firstLine', () => {
  it('extracts first non-empty line from string', () => {
    expect(firstLine('Hello world')).toBe('Hello world')
    expect(firstLine('  \n\nActual line')).toBe('Actual line')
    expect(firstLine('\n\nFirst\nSecond')).toBe('First')
  })

  it('strips leading markdown markers (#, *, `, >, -)', () => {
    expect(firstLine('# Heading')).toBe('Heading')
    expect(firstLine('## Sub heading')).toBe('Sub heading')
    expect(firstLine('* Bullet point')).toBe('Bullet point')
    expect(firstLine('` code block')).toBe('code block')
    expect(firstLine('> Quote text')).toBe('Quote text')
    expect(firstLine('- List item')).toBe('List item')
    expect(firstLine('### Multiple markers')).toBe('Multiple markers')
    expect(firstLine('*> Mixed markers')).toBe('Mixed markers')
  })

  it('truncates to 120 chars with ellipsis', () => {
    const long = 'a'.repeat(150)
    const result = firstLine(long)
    expect(result).toHaveLength(121) // 120 chars + '…'
    expect(result).toBe('a'.repeat(120) + '…')
  })

  it('does not truncate strings under 120 chars', () => {
    const short = 'a'.repeat(100)
    expect(firstLine(short)).toBe(short)
    const exact = 'a'.repeat(120)
    expect(firstLine(exact)).toBe(exact)
  })

  it('returns empty string for non-string input', () => {
    expect(firstLine(null)).toBe('')
    expect(firstLine(undefined)).toBe('')
    expect(firstLine(42)).toBe('')
    expect(firstLine({})).toBe('')
    expect(firstLine([])).toBe('')
  })

  it('handles empty lines correctly', () => {
    expect(firstLine('')).toBe('')
    expect(firstLine('   ')).toBe('')
    expect(firstLine('\n\n\n')).toBe('')
  })

  it('combines markdown stripping and truncation', () => {
    const longWithMarkdown = '# ' + 'b'.repeat(140)
    const result = firstLine(longWithMarkdown)
    expect(result).toHaveLength(121)
    expect(result).toBe('b'.repeat(120) + '…')
  })
})

describe('newIdle', () => {
  const makeEvent = (type: string, ts: string): LogEvent => ({
    ts,
    agent: 'test',
    type,
    project: 'proj',
    payload: {}
  })

  it('returns newest idle event after lastSeen', () => {
    const events: LogEvent[] = [
      makeEvent('idle', '2024-01-01T10:00:00Z'),
      makeEvent('idle', '2024-01-01T12:00:00Z'),
      makeEvent('idle', '2024-01-01T11:00:00Z')
    ]
    const lastSeen = Date.parse('2024-01-01T09:00:00Z')
    const result = newIdle(events, lastSeen)
    expect(result?.ts).toBe('2024-01-01T12:00:00Z')
  })

  it('returns null when no idle events exist', () => {
    const events: LogEvent[] = [
      makeEvent('spawn', '2024-01-01T10:00:00Z'),
      makeEvent('done', '2024-01-01T11:00:00Z')
    ]
    expect(newIdle(events, 0)).toBeNull()
  })

  it('ignores non-idle events', () => {
    const events: LogEvent[] = [
      makeEvent('spawn', '2024-01-01T12:00:00Z'),
      makeEvent('idle', '2024-01-01T10:00:00Z'),
      makeEvent('done', '2024-01-01T13:00:00Z')
    ]
    const result = newIdle(events, 0)
    expect(result?.ts).toBe('2024-01-01T10:00:00Z')
  })

  it('returns null when all idle events are before or equal to lastSeen', () => {
    const events: LogEvent[] = [
      makeEvent('idle', '2024-01-01T10:00:00Z'),
      makeEvent('idle', '2024-01-01T11:00:00Z')
    ]
    const lastSeen = Date.parse('2024-01-01T12:00:00Z')
    expect(newIdle(events, lastSeen)).toBeNull()
  })

  it('equal timestamp is not newer (must be strictly greater)', () => {
    const events: LogEvent[] = [
      makeEvent('idle', '2024-01-01T10:00:00Z')
    ]
    const lastSeen = Date.parse('2024-01-01T10:00:00Z')
    expect(newIdle(events, lastSeen)).toBeNull()
  })

  it('handles empty events array', () => {
    expect(newIdle([], 0)).toBeNull()
  })

  it('is ordering-independent (finds newest regardless of order)', () => {
    const events1: LogEvent[] = [
      makeEvent('idle', '2024-01-01T10:00:00Z'),
      makeEvent('idle', '2024-01-01T12:00:00Z'),
      makeEvent('idle', '2024-01-01T11:00:00Z')
    ]
    const events2: LogEvent[] = [
      makeEvent('idle', '2024-01-01T11:00:00Z'),
      makeEvent('idle', '2024-01-01T10:00:00Z'),
      makeEvent('idle', '2024-01-01T12:00:00Z')
    ]
    expect(newIdle(events1, 0)?.ts).toBe('2024-01-01T12:00:00Z')
    expect(newIdle(events2, 0)?.ts).toBe('2024-01-01T12:00:00Z')
  })

  it('returns newest among multiple idle events after lastSeen', () => {
    const events: LogEvent[] = [
      makeEvent('idle', '2024-01-01T09:00:00Z'),
      makeEvent('idle', '2024-01-01T11:00:00Z'),
      makeEvent('idle', '2024-01-01T10:00:00Z'),
      makeEvent('idle', '2024-01-01T12:00:00Z')
    ]
    const lastSeen = Date.parse('2024-01-01T09:30:00Z')
    const result = newIdle(events, lastSeen)
    expect(result?.ts).toBe('2024-01-01T12:00:00Z')
  })
})

describe('playQuestChime', () => {
  it('does not throw when AudioContext is undefined', () => {
    const originalAudioContext = globalThis.AudioContext
    // @ts-expect-error - testing without AudioContext
    delete globalThis.AudioContext
    
    expect(() => playQuestChime()).not.toThrow()
    
    globalThis.AudioContext = originalAudioContext
  })

  it('does not throw when AudioContext throws during construction', () => {
    const originalAudioContext = globalThis.AudioContext
    globalThis.AudioContext = vi.fn(() => {
      throw new Error('No audio device')
    }) as any
    
    expect(() => playQuestChime()).not.toThrow()
    
    globalThis.AudioContext = originalAudioContext
  })

  it('completes without error in vitest environment', () => {
    // vitest likely has no AudioContext, but test runs in real browser too
    expect(() => playQuestChime()).not.toThrow()
  })
})
