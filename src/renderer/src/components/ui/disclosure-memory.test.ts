import { describe, expect, it } from 'vitest'
import { createDisclosureMemory } from './disclosure-memory'

function memoryStorage() {
  const data = new Map<string, string>()
  return { data, storage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) } }
}

describe('disclosure memory', () => {
  it('starts closed (or at the fallback) and remembers per section kind', () => {
    const { data, storage } = memoryStorage()
    const memory = createDisclosureMemory(() => storage)
    expect(memory.read('inspector.sprite')).toBe(false)
    expect(memory.read('inspector.sprite', true)).toBe(true)
    memory.write('inspector.sprite', true)
    expect(memory.read('inspector.sprite')).toBe(true)
    expect(memory.read('inspector.mesh')).toBe(false)
    expect(data.get('ui.more.inspector.sprite')).toBe('1')
  })

  it('survives a restart through storage', () => {
    const { storage } = memoryStorage()
    createDisclosureMemory(() => storage).write('behavior.Jump', true)
    expect(createDisclosureMemory(() => storage).read('behavior.Jump')).toBe(true)
  })

  it('tells every open disclosure of the same kind, and only those', () => {
    const memory = createDisclosureMemory(() => memoryStorage().storage)
    const seen: string[] = []
    const off = memory.subscribe('a', (open) => seen.push(`a:${open}`))
    memory.subscribe('b', (open) => seen.push(`b:${open}`))
    memory.write('a', true)
    off()
    memory.write('a', false)
    expect(seen).toEqual(['a:true'])
  })

  it('works without storage (remembered for the session)', () => {
    const memory = createDisclosureMemory(() => null)
    memory.write('x', true)
    expect(memory.read('x')).toBe(true)
    const throwing = createDisclosureMemory(() => ({ getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } }))
    expect(throwing.read('y', true)).toBe(true)
    throwing.write('y', false)
    expect(throwing.read('y', true)).toBe(false)
  })
})
