import { describe, expect, it } from 'vitest'
import { effectRpcSchemas } from './rpc'

const view = effectRpcSchemas['effect.view']

describe('view_effect parameters', () => {
  it('take a motion path with a speed (4 m/s when not given)', () => {
    expect(view.parse({ effect: 'builtin:sparks', motion: { path: 'circle' } }).motion).toEqual({ path: 'circle', speed: 4 })
    expect(view.parse({ effect: 'builtin:sparks', motion: { path: 'line', speed: 12 } }).motion).toEqual({ path: 'line', speed: 12 })
    expect(view.safeParse({ effect: 'builtin:sparks', motion: { path: 'zigzag' } }).success).toBe(false)
    expect(view.safeParse({ effect: 'builtin:sparks', motion: { path: 'line', speed: 0 } }).success).toBe(false)
    expect(view.safeParse({ effect: 'builtin:sparks', motion: { path: 'line', wobble: 1 } }).success).toBe(false)
  })

  it('still take what they took before', () => {
    expect(view.safeParse({ effect: 'effects/my.effect.json', times: [0.1, 0.5], pixel: true, color: '#ff8800', size: 2, set: { loop: false }, force: true }).success).toBe(true)
    expect(view.safeParse({ entity: 'abc' }).success).toBe(true)
  })
})
