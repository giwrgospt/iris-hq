import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFront, applyFront, parseModelList, listAgents, setAgent } from '../agent-models.ts'

const doc = '---\nname: pip\ndescription: Does "things": well\ntools: read, grep\nmodel: old/m\nthinking: low\n---\nBody line\nmodel: not front\n'

describe('applyFront', () => {
  it('replaces existing values, rest byte-identical', () => {
    const out = applyFront(doc, 'a/b', 'high')
    expect(out).toBe(doc.replace('model: old/m', 'model: a/b').replace('thinking: low', 'thinking: high'))
  })
  it('null removes the lines but not body lines', () => {
    const out = applyFront(doc, null, null)
    expect(out).toBe('---\nname: pip\ndescription: Does "things": well\ntools: read, grep\n---\nBody line\nmodel: not front\n')
  })
  it('inserts missing lines after description', () => {
    const src = '---\nname: x\ndescription: d\ntools: read\n---\nbody'
    expect(applyFront(src, 'a/b', 'low')).toBe('---\nname: x\ndescription: d\nthinking: low\nmodel: a/b\ntools: read\n---\nbody')
  })
  it('keeps CRLF', () => {
    const src = '---\r\nname: x\r\ndescription: d\r\n---\r\nbody\r\n'
    const out = applyFront(src, 'a/b', 'low')
    expect(out).toBe('---\r\nname: x\r\ndescription: d\r\nthinking: low\r\nmodel: a/b\r\n---\r\nbody\r\n')
    expect(out.replace(/\r\n/g, '')).not.toContain('\n')
  })
  it('throws without front matter', () => {
    expect(() => applyFront('just text\n', 'a/b', null)).toThrow('No front matter')
  })
})

describe('readFront', () => {
  it('reads values', () => expect(readFront(doc)).toEqual({ model: 'old/m', thinking: 'low' }))
  it('unknown thinking -> null', () => expect(readFront('---\nmodel: a/b\nthinking: huge\n---\n').thinking).toBeNull())
  it('unquotes model', () => {
    expect(readFront('---\nmodel: "a/b"\n---\n').model).toBe('a/b')
    expect(readFront("---\nmodel: 'a/b'\n---\n").model).toBe('a/b')
  })
  it('no model -> nulls; no front matter -> nulls', () => {
    expect(readFront('---\nname: x\n---\n')).toEqual({ model: null, thinking: null })
    expect(readFront('model: a/b')).toEqual({ model: null, thinking: null })
  })
})

describe('parseModelList', () => {
  const out = [
    'provider      model     context  max-out  thinking  images',
    'openai        gpt-5     400K  128K  yes  yes',
    'anthropic     claude-haiku-4-5   200K  64K  yes  yes',
    'anthropic     claude-haiku-4-5   200K  64K  yes  yes',
    '',
    'lonely',
  ].join('\r\n')
  it('skips header, dedups, sorts, ignores junk', () => {
    expect(parseModelList(out)).toEqual(['anthropic/claude-haiku-4-5', 'openai/gpt-5'])
  })
  it('empty input', () => expect(parseModelList('')).toEqual([]))
})

describe('setAgent / listAgents', () => {
  let root
  const known = ['a/b', 'c/d']
  const pip = '---\nname: pip\ndescription: p\nmodel: c/d\nthinking: low\n---\nbody\n'
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'agm-'))
    await mkdir(join(root, '.pi', 'agents'), { recursive: true })
    await writeFile(join(root, '.pi', 'agents', 'pip.md'), pip)
    await writeFile(join(root, '.pi', 'agents', 'iris.md'), '---\nname: iris\ndescription: i\n---\nx\n')
  })
  afterEach(() => rm(root, { recursive: true, force: true }))
  const pipFile = () => readFile(join(root, '.pi', 'agents', 'pip.md'), 'utf8')

  it('success writes and listAgents reflects', async () => {
    expect(await listAgents(root)).toEqual([
      { name: 'iris', model: null, thinking: null },
      { name: 'pip', model: 'c/d', thinking: 'low' },
    ])
    expect(await setAgent(root, 'pip', 'a/b', 'high', known)).toEqual({ ok: true })
    expect(await pipFile()).toBe(pip.replace('c/d', 'a/b').replace('low', 'high'))
    expect((await listAgents(root)).find(a => a.name === 'pip')).toEqual({ name: 'pip', model: 'a/b', thinking: 'high' })
  })
  it('rejects unknown agent (missing file)', async () => {
    expect((await setAgent(root, 'ghost', 'a/b', null, known)).ok).toBe(false)
  })
  it.each(['../x', 'Pip', 'a/b', '', 5])('rejects bad name %j', async n => {
    const r = await setAgent(root, n, 'a/b', null, known)
    expect(r).toEqual({ ok: false, error: 'Invalid agent' })
    expect(await pipFile()).toBe(pip)
  })
  it('rejects model not in knownModels', async () => {
    expect(await setAgent(root, 'pip', 'x/y', null, known)).toEqual({ ok: false, error: 'Unknown model' })
    expect(await pipFile()).toBe(pip)
  })
  it('rejects thinking huge', async () => {
    expect(await setAgent(root, 'pip', 'a/b', 'huge', known)).toEqual({ ok: false, error: 'Invalid thinking level' })
    expect(await pipFile()).toBe(pip)
  })
  it('null/null removes both lines', async () => {
    expect((await setAgent(root, 'pip', null, null, known)).ok).toBe(true)
    expect(await pipFile()).toBe('---\nname: pip\ndescription: p\n---\nbody\n')
  })
})
