import { describe, expect, it } from 'vitest'
import { FILTER_EXAMPLES } from '@shared/filters/format'
import { FilterRegistry } from './filters'

function registry() {
  const sent: { id: string }[][] = []
  const live: string[] = []
  const warnings: string[] = []
  const owned: (() => void)[] = []
  const renderer = {
    set: (specs: { id: string }[]) => void sent.push(specs.map((s) => ({ id: s.id }))),
    setEnabled: (id: string, on: boolean) => void live.push(`${id}=${on}`),
    setUniform: (id: string, name: string, value: unknown) => void live.push(`${id}.${name}=${String(value)}`),
  }
  const r = new FilterRegistry({ renderer: () => renderer as never, warn: (m) => warnings.push(m), own: (d) => owned.push(d), changed: () => {}, url: (p) => p })
  return { r, sent, live, warnings, owned }
}

describe('game.look screen filters', () => {
  it('the editor sends the project filter files; invalid ones are left out', () => {
    const { r, sent } = registry()
    r.fromHost([{ id: 'crt', doc: { format: 'foliage.filter', ...FILTER_EXAMPLES.crt } }, { id: 'bad', doc: { fragment: 'nope' } }, { id: 'Bad Id', doc: { format: 'foliage.filter', ...FILTER_EXAMPLES.crt } }])
    expect(sent.at(-1)).toEqual([{ id: 'crt' }])
    expect(r.filters()).toEqual([{ id: 'crt', label: 'CRT screen', enabled: true, order: 10, fromCode: false }])
  })

  it('game code adds its own (plain values become uniforms), changes them in range, and they go with their owner', () => {
    const { r, live, owned } = registry()
    const f = r.addFilter('wobble', { fragment: 'vec4 effect(vec2 uv) { return texture(tDiffuse, uv + sin(time) * amount); }', uniforms: { amount: { value: 0.1, min: 0, max: 0.5 }, tint: '#ff0000', on: true } })
    expect(r.doc('wobble')!.uniforms).toMatchObject({ amount: { type: 'number' }, tint: { type: 'color' }, on: { type: 'switch' } })
    f.set('amount', 2)
    expect(f.get('amount')).toBe(0.5)
    expect(live).toContain('wobble.amount=0.5')
    f.enabled = false
    expect(r.filter('wobble')!.enabled).toBe(false)
    expect(() => f.set('nope', 1)).toThrow(/no uniform "nope"/)
    expect(() => f.set('tint', 3)).toThrow(/not a value/)
    expect(() => r.addFilter('x', { fragment: 'void main() {}' })).toThrow(/vec4 effect\(vec2 uv\)/)
    expect(() => r.addFilter('Bad', { fragment: 'vec4 effect(vec2 uv) { return vec4(1.0); }' })).toThrow(/lowercase/)
    for (const dispose of owned) dispose()
    expect(r.filter('wobble')).toBe(null)
  })

  it("a code filter replaces a file's of the same id for the run; removing it brings nothing back from code", () => {
    const { r } = registry()
    r.fromHost([{ id: 'crt', doc: { format: 'foliage.filter', ...FILTER_EXAMPLES.crt } }])
    r.addFilter('crt', { fragment: 'vec4 effect(vec2 uv) { return vec4(1.0); }', label: 'Mine' })
    expect(r.filters()[0]).toMatchObject({ id: 'crt', label: 'Mine', fromCode: true })
    r.removeFilter('crt')
    expect(r.filters()[0]).toMatchObject({ id: 'crt', fromCode: false })
  })
})
