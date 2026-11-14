/**
 * The agent guide's complete examples, run as written: new projects have no
 * example code, so an agent's first player, platformer and pickup come from
 * these. Code blocks are taken from the guide text, compiled and played on the
 * bare templates with synthetic input.
 */
import * as THREE from 'three'
import { transformSync } from 'esbuild'
import { afterEach, describe, expect, it } from 'vitest'
import { GAME_CODE_GUIDE } from '@shared/agent-guide'
import scene3d from '../templates/3d/scenes/main.scene.json'
import scene2d from '../templates/2d/scenes/main.scene.json'
import { defineBehavior } from './behaviors'
import { createTestGame, type TestGame } from './testing'

const blocks = (lang: string) => [...GAME_CODE_GUIDE.matchAll(new RegExp('```' + lang + '\\n([\\s\\S]*?)```', 'g'))].map((m) => m[1]!)
const block = (lang: string, includes: string) => {
  const found = blocks(lang).find((code) => code.includes(includes))
  if (!found) throw new Error(`No ${lang} block with ${includes} in the guide`)
  return found
}

/** Compiles one behavior file of the guide and returns its default export. */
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
const asModule = (name: string, definition: unknown) => ({ path: `behaviors/${name}.ts`, exports: { default: definition } })

/** The guide's scene snippets are comma-separated entities. */
const entities = (includes: string) => JSON.parse(`[${block('json', includes)}]`) as { id: string; components: Record<string, unknown> }[]
const withEntities = <S extends { entities: unknown[] }>(scene: S, extra: unknown[]): S => ({ ...scene, entities: [...scene.entities, ...extra] })

const PLAYER = block('ts', "name: 'PlayerController'")
const COINS = block('ts', "name: 'Coin'")

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

describe('agent guide examples', () => {
  it('3D: the PlayerController runs forward and jumps on the ground from the guide', async () => {
    const scene = withEntities(scene3d, entities('"shape": "capsule"'))
    t = await createTestGame(scene, [asModule('PlayerController', load(PLAYER))])
    const player = t.world.getEntity('player')!
    t.step(30)
    const groundY = player.position.y
    expect(groundY).toBeCloseTo(0.8, 1)
    t.input.applySynthetic([{ kind: 'action', id: 'move', value: [0, 1] }])
    t.step(60)
    expect(player.position.z).toBeLessThan(-4) // forward is -Z at 5 m/s
    t.input.applySynthetic([{ kind: 'release-all' }, { kind: 'action', id: 'jump', value: true }])
    let peak = groundY
    for (let i = 0; i < 40; i++) {
      t.step(1)
      peak = Math.max(peak, player.position.y)
    }
    expect(peak - groundY).toBeCloseTo(1.2, 0) // jumpHeight
    t.input.applySynthetic([{ kind: 'release-all' }])
    t.step(60)
    expect(player.position.y).toBeCloseTo(groundY, 1)
    expect(t.errors).toEqual([])
    expect(t.warnings).toEqual([])
  })

  it('2D: the same controller, changed as the guide says, walks and jumps on the guide’s ground', async () => {
    // "addCharacter(entity, { snapToGround: 0.2 }) and velocity.z left at 0", plus the animation update.
    const update = block('ts', "sprite.play(velocity.y > 0 ? 'jump' : 'fall')")
    const source = PLAYER.replace('game.physics.addCharacter(entity)', 'game.physics.addCharacter(entity, { snapToGround: 0.2 })')
      .replace(/\n.*velocity\.z = .*\n/, '\n')
      .replace('fixedUpdate(dt) {', `${update.trim()}\n      fixedUpdate(dt) {`)
    const scene = withEntities(scene2d, entities('"shape": "box"'))
    t = await createTestGame(scene, [asModule('PlayerController', load(source))])
    const player = t.world.getEntity('player')!
    t.step(30)
    expect(player.position.y).toBeCloseTo(0, 1)
    t.input.applySynthetic([{ kind: 'action', id: 'move', value: [1, 0] }])
    t.step(60)
    expect(player.position.x).toBeGreaterThan(4)
    expect(player.position.z).toBe(0)
    expect(player.sprite!.flipX).toBe(false)
    t.input.applySynthetic([{ kind: 'release-all' }, { kind: 'action', id: 'jump', value: true }])
    t.step(15)
    expect(player.position.y).toBeGreaterThan(0.8)
    t.input.applySynthetic([{ kind: 'release-all' }])
    t.step(60)
    expect(player.position.y).toBeCloseTo(0, 1)
    expect(t.errors).toEqual([])
    // The guide's sheet does not exist in a bare project; nothing else may complain.
    expect(t.warnings.filter((w) => !w.includes('hero.sprite.json'))).toEqual([])
  })

  it('2D top-down: the Walker walks where move points, facing that way, at its speed', async () => {
    const walkerEntity = { id: 'walker', name: 'Walker', parent: null, enabled: true,
      transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      components: { sprite: { image: '' }, behaviors: { Walker: {} } } }
    const scene = { ...withEntities(scene2d, [walkerEntity]), gravity: [0, 0, 0] }
    t = await createTestGame(scene, [asModule('Walker', load(block('ts', "name: 'Walker'")))])
    const walker = t.world.getEntity('walker')!
    t.input.applySynthetic([{ kind: 'action', id: 'move', value: [0, 1] }])
    t.step(60)
    // No art here: speedOf is 0, so the Speed parameter (1.5 m/s) is used.
    expect(walker.position.y).toBeCloseTo(1.5, 1)
    expect(walker.position.x).toBeCloseTo(0, 5)
    t.input.applySynthetic([{ kind: 'release-all' }])
    t.step(10)
    expect(walker.position.y).toBeCloseTo(1.5, 1)
    expect(t.errors).toEqual([])
  })

  it('a coin from the guide is collected by the player and counted', async () => {
    const [coinSource, counterSource] = COINS.split(/\n(?=\/\/ behaviors\/CoinCounter)/) as [string, string]
    const header = "import { defineBehavior } from 'engine'\n"
    const coin = JSON.parse(GAME_CODE_GUIDE.match(/A coin in the scene: `([^`]+)`/)![1]!.replace(/\n/g, ' '))
    const game = JSON.parse(counterSource.match(/\{ "id": "game".*\} \} \}/)![0])
    const scene = withEntities(scene3d, [...entities('"shape": "capsule"'), coin, game])
    t = await createTestGame(scene, [
      asModule('PlayerController', load(PLAYER)),
      asModule('Coin', load(coinSource)),
      asModule('CoinCounter', load(header + counterSource)),
    ])
    t.step(20)
    expect(t.world.getEntity('coin-1')).not.toBeNull()
    // The coin is 2 m to the right of the player.
    t.input.applySynthetic([{ kind: 'action', id: 'move', value: [1, 0] }])
    t.step(40)
    expect(t.world.getEntity('coin-1')).toBeNull()
    expect(t.ui[0]!.textContent).toBe('Coins: 1')
    expect(t.errors).toEqual([])
  })
})
