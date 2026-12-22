/**
 * LOOK_DEV=1 npx vitest run src/main/look-dev/look-dev.test.ts
 *
 * Writes scratch projects for checking the world look in the real app
 * (scripts/shot.mjs --project .shots/look-...): the Capsule rings demo with
 * each mood applied, and a heavier test world (hundreds of meshes, several
 * lights, a big ground for cascaded shadows). Skipped in normal test runs.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, it } from 'vitest'
import { parseScene, serializeScene, type Entity, type SceneDoc } from '../../shared/scene'
import { applyMood, MOODS } from '../../shared/look/moods'

const root = resolve(__dirname, '../../..')
const shots = join(root, '.shots')

function copyDemo(name: string): string {
  const dir = join(shots, name)
  if (!existsSync(dir)) {
    cpSync(join(root, 'src/test-projects/capsule-rings'), dir, { recursive: true })
    writeFileSync(join(dir, 'foliage.project.json'), JSON.stringify({ format: 'foliage.project', version: 1, name, mainScene: 'scenes/main.scene.json' }, null, 2))
  }
  return dir
}

function readMain(dir: string): SceneDoc {
  const parsed = parseScene(readFileSync(join(dir, 'scenes/main.scene.json'), 'utf8'))
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.doc
}

let n = 0
const entity = (name: string, transform: Partial<Entity['transform']>, components: Entity['components'], parent: string | null = null): Entity => ({
  id: `t${n++}`,
  name,
  parent,
  enabled: true,
  transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], ...transform },
  components,
})

/** A heavier world: a 400 m ground, ~400 meshes spread over it, several point lights. */
export function heavyWorld(): SceneDoc {
  n = 0
  const entities: Entity[] = [
    entity('Main Camera', { position: [0, 7, 8], rotation: [-10, 0, 0] }, { camera: { projection: 'perspective', fov: 50, orthoSize: 5, near: 0.1, far: 800, pixelPerfect: false, pixelsPerUnit: 16 } }),
    entity('Sun', { position: [0, 20, 0], rotation: [-50, 30, 0] }, { light: { kind: 'directional', color: '#ffffff', intensity: 2.5, range: 10, angle: 45, castShadow: true } }),
    entity('Ground', { scale: [400, 1, 400] }, { mesh: { shape: 'plane', color: '#6d7a5a', metalness: 0, roughness: 0.95, castShadow: false, receiveShadow: true } }),
  ]
  let seed = 7
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const shapes = ['box', 'cylinder', 'sphere', 'cone', 'capsule'] as const
  const colors = ['#b9a27a', '#8f9aa6', '#7d6b55', '#a4553f', '#6f8f5a', '#c9c2b0']
  for (let i = 0; i < 400; i++) {
    const shape = shapes[i % shapes.length]!
    const r = 22 + rand() * 160
    const a = rand() * Math.PI * 2
    const s = 0.6 + rand() * 3.5
    const h = shape === 'box' ? s * (0.5 + rand() * 3) : s
    entities.push(entity(`Prop ${i}`, { position: [Math.cos(a) * r, h / 2, Math.sin(a) * r], rotation: [0, rand() * 360, 0], scale: [s, h, s] }, {
      mesh: { shape, color: colors[i % colors.length]!, metalness: 0, roughness: 0.8, castShadow: true, receiveShadow: true },
    }))
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2
    entities.push(entity(`Lamp ${i}`, { position: [Math.cos(a) * 12, 2.5, Math.sin(a) * 12] }, { light: { kind: 'point', color: '#ffc27a', intensity: 12, range: 14, angle: 45, castShadow: false } }))
  }
  return { format: 'foliage.scene', version: 1, name: 'Heavy', mode: '3d', gravity: [0, -9.81, 0], environment: { background: '#15171c', ambientColor: '#ffffff', ambientIntensity: 0.35 }, entities }
}

/** Every built-in material on blocks, a pool of water and glass panes, under a clear sky. */
export function materialsWorld(): SceneDoc {
  n = 0
  const mesh = (shape: string, material: string, cast = true) => ({ mesh: { shape, color: '#ffffff', metalness: 0, roughness: 0.65, castShadow: cast, receiveShadow: true, material } }) as Entity['components']
  const entities: Entity[] = [
    entity('Main Camera', { position: [0, 4.5, 12], rotation: [-16, 0, 0] }, { camera: { projection: 'perspective', fov: 50, orthoSize: 5, near: 0.1, far: 500, pixelPerfect: false, pixelsPerUnit: 16 } }),
    entity('Sun', { position: [0, 20, 0], rotation: [-50, 30, 0] }, { light: { kind: 'directional', color: '#ffffff', intensity: 2.5, range: 10, angle: 45, castShadow: true } }),
    entity('Ground', { scale: [60, 1, 60] }, mesh('plane', 'builtin:grass', false)),
    entity('Path', { position: [0, 0.01, 2], scale: [3, 1, 14] }, mesh('plane', 'builtin:stone', false)),
    entity('Pool', { position: [-5.5, 0.02, 2], scale: [5, 1, 5] }, mesh('plane', 'builtin:water', false)),
    entity('Pool rim', { position: [-5.5, 0.1, -0.6], scale: [5.4, 0.2, 0.3] }, mesh('box', 'builtin:rock')),
    entity('Wall', { position: [0, 1.5, -5], scale: [10, 3, 0.4] }, mesh('box', 'builtin:brick')),
    entity('Deck', { position: [5.5, 0.1, 2], scale: [4, 0.2, 5] }, mesh('box', 'builtin:planks')),
    entity('Glass', { position: [5.5, 1.2, -0.5], scale: [3, 2, 0.08] }, mesh('box', 'builtin:glass')),
  ]
  const names = ['ground', 'stone', 'rock', 'wood', 'metal', 'brick', 'sand', 'snow', 'plaster']
  names.forEach((name, i) => entities.push(entity(name, { position: [-4 + i, 0.4, -2.6], scale: [0.8, 0.8, 0.8] }, mesh(i % 3 === 1 ? 'sphere' : 'box', `builtin:${name}`))))
  return { format: 'foliage.scene', version: 1, name: 'Materials', mode: '3d', gravity: [0, -9.81, 0], environment: { background: '#15171c', ambientColor: '#ffffff', ambientIntensity: 0.35 }, entities }
}

describe.skipIf(!process.env.LOOK_DEV)('look dev projects', () => {
  it('writes them', () => {
    mkdirSync(shots, { recursive: true })
    copyDemo('look-rr-before')
    for (const mood of MOODS) {
      const dir = copyDemo(`look-rr-${mood.id}`)
      const doc = applyMood(readMain(join(root, 'src/test-projects/capsule-rings')), mood.id)
      writeFileSync(join(dir, 'scenes/main.scene.json'), serializeScene(doc))
    }
    for (const variant of ['plain', 'clear-day', 'golden-hour']) {
      const dir = join(shots, `look-materials-${variant}`)
      mkdirSync(join(dir, 'scenes'), { recursive: true })
      writeFileSync(join(dir, 'foliage.project.json'), JSON.stringify({ format: 'foliage.project', version: 1, name: `Materials ${variant}`, mainScene: 'scenes/main.scene.json' }, null, 2))
      writeFileSync(join(dir, 'scenes/main.scene.json'), serializeScene(variant === 'plain' ? materialsWorld() : applyMood(materialsWorld(), variant)))
    }
    for (const variant of ['plain', ...MOODS.map((m) => m.id)]) {
      const dir = join(shots, `look-heavy-${variant}`)
      mkdirSync(join(dir, 'scenes'), { recursive: true })
      writeFileSync(join(dir, 'foliage.project.json'), JSON.stringify({ format: 'foliage.project', version: 1, name: `Heavy ${variant}`, mainScene: 'scenes/main.scene.json' }, null, 2))
      const doc = variant === 'plain' ? heavyWorld() : applyMood(heavyWorld(), variant)
      writeFileSync(join(dir, 'scenes/main.scene.json'), serializeScene(doc))
    }
  })
})
