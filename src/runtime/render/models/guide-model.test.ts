/**
 * The agent guide's 3D model example, run as written: the guide's
 * PlayerController with its model `update`, on the procedural hero.
 */
import * as THREE from 'three'
import { transformSync } from 'esbuild'
import { describe, expect, it } from 'vitest'
import { GAME_CODE_GUIDE } from '@shared/agent-guide'
import { buildHero } from '../../../../scripts/test-models.mjs'
import scene3d from '../../../templates/3d/scenes/main.scene.json'
import { defineBehavior } from '../../behaviors'
import { createTestGame } from '../../testing'

const blocks = [...GAME_CODE_GUIDE.matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1]!)
const player = blocks.find((b) => b.includes("name: 'PlayerController'"))!
const modelUpdate = blocks.find((b) => b.includes('const model = entity.model!'))!

function load(source: string): unknown {
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs' })
  const module = { exports: {} as Record<string, unknown> }
  const require = (name: string) => (name === 'three' ? THREE : name === 'engine' ? { defineBehavior } : null)
  new Function('module', 'exports', 'require', code)(module, module.exports, require)
  return module.exports.default
}

const hero = buildHero()
const io = {
  async fetchBinary(url: string) {
    if (!url.startsWith('assets/hero.glb')) throw new Error('file not found')
    return hero.buffer.slice(hero.byteOffset, hero.byteOffset + hero.byteLength) as ArrayBuffer
  },
}

describe('agent guide: 3D models', () => {
  it('the model PlayerController idles, runs facing its way and jumps', async () => {
    const end = '      },\n    }\n  },\n})'
    expect(player.includes(end)).toBe(true)
    const indented = modelUpdate.trimEnd().split('\n').map((line) => `      ${line}`).join('\n')
    const source = player.replace(end, `      },\n${indented}\n    }\n  },\n})`)
    const scene = {
      ...scene3d,
      entities: [
        ...scene3d.entities,
        { id: 'player', name: 'Player', components: { model: { file: 'assets/hero.glb', anchor: 'bottom' }, body: { kind: 'kinematic' }, collider: {}, behaviors: { PlayerController: {} } } },
        { id: 'ground', name: 'Ground', transform: { scale: [30, 1, 30] }, components: { mesh: { shape: 'plane' }, collider: {} } },
      ],
    }
    const t = await createTestGame(scene, [{ path: 'behaviors/PlayerController.ts', exports: { default: load(source) } }], { modelIO: io })
    const entity = t.world.getEntity('player')!
    expect(entity.collider!.shape).toBe('capsule')
    t.step(20)
    expect(t.errors).toEqual([])
    expect(entity.model!.animation).toBe('Idle')
    t.input.applySynthetic([{ kind: 'action', id: 'move', value: [1, 0] }])
    t.step(30)
    expect(entity.model!.animation).toBe('Run')
    expect(entity.position.x).toBeGreaterThan(1)
    // Running toward +X: the entity's forward (-Z) turned to +X.
    expect(entity.getForward(new THREE.Vector3()).x).toBeCloseTo(1, 3)
    t.input.applySynthetic([{ kind: 'action', id: 'jump', value: true }])
    t.step(3)
    expect(entity.model!.animation).toBe('Jump')
    expect(t.errors).toEqual([])
    t.dispose()
  })
})
