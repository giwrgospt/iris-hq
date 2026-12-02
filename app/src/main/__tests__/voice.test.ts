import {describe, expect, it, vi} from 'vitest'
import {EventEmitter} from 'node:events'

const children: any[] = []
vi.mock('node:child_process', () => ({
  spawn: vi.fn(() => {
    const c: any = new EventEmitter()
    c.stdout = new EventEmitter()
    c.stderr = new EventEmitter()
    c.stdin = {writable: true, write: vi.fn()}
    c.killed = false
    c.kill = vi.fn(() => { c.killed = true })
    children.push(c)
    return c
  }),
}))
vi.mock('node:fs', async orig => ({...(await orig<typeof import('node:fs')>()), existsSync: () => true}))

import {createVoiceManager} from '../voice'

describe('voice manager', () => {
  it('English error message when getLang is en', async () => {
    const v = createVoiceManager('/fake', () => {}, () => 'en')
    await expect(v.speak('x')).rejects.toThrow(/not running/)
  })

  it('isRunning tracks start; start() resets stopping after stop()', () => {
    vi.useFakeTimers()
    const events: any[] = []
    const v = createVoiceManager('/fake', e => events.push(e))
    expect(v.isRunning()).toBe(false)
    v.start()
    expect(v.isRunning()).toBe(true)
    v.stop()
    children[0].emit('exit', 1, null)
    expect(v.isRunning()).toBe(false)
    expect(events.some(e => e.type === 'error')).toBe(false) // intentional stop: no error
    v.start()
    expect(v.isRunning()).toBe(true)
    children[1].emit('exit', 1, null)
    expect(events.some(e => e.type === 'error')).toBe(true) // stopping was reset
    vi.useRealTimers()
  })
})
