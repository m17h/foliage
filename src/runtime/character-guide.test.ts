/**
 * The "characters" reference section's example, run as written: compiled
 * from the guide text and played on a character with the procedural
 * animation library, with synthetic input (like guide-examples.test.ts).
 */
import * as THREE from 'three'
import { transformSync } from 'esbuild'
import { afterEach, describe, expect, it } from 'vitest'
import { CHARACTERS_GUIDE } from '@shared/animator/guide'
import { buildMotionLibrary, buildStocky } from '../../scripts/test-models.mjs'
import { defineBehavior } from './behaviors'
import { createTestGame, type TestGame } from './testing'

function load(source: string): unknown {
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs' })
  const module = { exports: {} as Record<string, unknown> }
  const require = (name: string) => {
    if (name === 'three') return THREE
    if (name === 'engine') return { defineBehavior }
    throw new Error(`unexpected import ${name}`)
  }
  new Function('module', 'exports', 'require', code)(module, module.exports, require)
  return module.exports.default
}

const enc = (text: string) => new TextEncoder().encode(text)
const files: Record<string, Uint8Array | string> = {
  'assets/hero.glb': buildStocky(),
  'assets/hero.motion.json': JSON.stringify({ libraries: ['assets/motion/basic.glb'] }),
  'assets/motion/basic.glb': buildMotionLibrary(),
}
const modelIO = {
  async fetchBinary(url: string) {
    const data = files[url.split('?')[0]!]
    if (data === undefined) throw new Error('file not found')
    const bytes = typeof data === 'string' ? enc(data) : data
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  },
}

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

describe('characters guide example', () => {
  it('the Brawler walks, runs and attacks over its upper body', async () => {
    const block = [...CHARACTERS_GUIDE.matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1]!).find((c) => c.includes("name: 'Brawler'"))!
    const Brawler = load(block)
    const scene = {
      format: 'foliage.scene',
      version: 1,
      name: 'T',
      mode: '3d',
      entities: [
        { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [50, 1, 50] }, components: { mesh: { shape: 'box' }, body: { kind: 'static' }, collider: {} } },
        { id: 'hero', name: 'Hero', transform: { position: [0, 0.05, 0] }, components: { model: { file: 'assets/hero.glb', anchor: 'bottom', height: 1.8 }, body: { kind: 'kinematic' }, collider: {}, behaviors: { Brawler: {} } } },
      ],
    }
    t = await createTestGame(scene, [{ path: 'behaviors/Brawler.ts', exports: { default: Brawler } }], { modelIO })
    const hero = t.world.getEntity('hero')!
    t.step(20)
    expect(hero.model!.animator.state).toBe('idle')
    t.input.applySynthetic([{ kind: 'action', id: 'move', value: [0, 1] }])
    t.step(60)
    expect(hero.position.z).toBeLessThan(-2)
    expect(['walk', 'run']).toContain(hero.model!.animator.state)
    t.input.applySynthetic([{ kind: 'action', id: 'primary', value: true }])
    t.step(3)
    expect(hero.model!.animator.action).toBe('attack')
    expect(hero.model!.layer('action').lowerBody).toBeLessThan(0.5)
    expect(t.errors).toEqual([])
  })
})
