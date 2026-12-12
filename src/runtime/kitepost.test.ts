/** Play the shipped mail route with real controls, sprites and physics. */
import { afterEach, expect, it } from 'vitest'
import PostRoute from '../demos/kitepost/behaviors/PostRoute'
import scene from '../demos/kitepost/scenes/main.scene.json'
import check from '../demos/kitepost/tests/orchard.playcheck.json'
import hudDoc from '../demos/kitepost/ui/hud.ui.json?raw'
import { parsePlayCheck } from '@shared/play-checks'
import { checkpointOf } from './gameplay'
import { createTestGame, type TestGame } from './testing'

let t: TestGame
let active: TestGame | null = null
function close() {
  active?.dispose()
  active = null
}
afterEach(close)
const sheets = import.meta.glob<string>('../demos/kitepost/assets/*.sprite.json', { query: '?raw', import: 'default', eager: true })
const pictures = import.meta.glob<string>('../demos/kitepost/assets/*.png', { query: '?url&inline', import: 'default', eager: true })
const hud = 'ui/hud.ui.json'
async function open(save?: string | null) {
  t = await createTestGame(scene, [{ path: 'behaviors/PostRoute.ts', exports: { default: PostRoute } }], {
    files: new Map([[hud, new TextEncoder().encode(hudDoc)]]),
    save,
    spriteIO: {
      async fetchText(path) { return sheets['../demos/kitepost/' + path]! },
      async loadImage(path) {
        const url = pictures['../demos/kitepost/' + path]!
        const png = new DataView(Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), c => c.charCodeAt(0)).buffer)
        return { width: png.getUint32(16), height: png.getUint32(20) }
      },
    },
  })
  active = t
  // No renderer in the physics harness. Ignore the dust and sparkle visuals.
  Object.defineProperty(t.game, 'effects', { value: { spawn() {} } })
  await new Promise(resolve => setTimeout(resolve, 0))
}
const at = () => t.world.getEntity('player')!.position
const route = () => t.game.screens.node(hud, 'next')!.text
const rules = () => t.world.getEntity('game')!.get('GameRules')?.state

function hold(ms: number, ...keys: string[]) {
  for (const code of keys) t.input.applySynthetic([{ kind: 'key', code, down: true }])
  t.step(Math.round(ms * 60 / 1000))
  t.input.applySynthetic([{ kind: 'release-all' }])
}

async function enter(save?: string | null) {
  await open(save)
  hold(700)
  expect(rules()).toBe('title')
  hold(150, 'Enter')
  hold(800)
  expect(rules()).toBe('playing')
  expect(t.errors).toEqual([])
}

function cross(edge: number, landing: number, height: number) {
  const run = (edge - 0.8 - at().x) * 1000 / 7
  if (run > 50) hold(run, 'KeyD')
  hold(200)
  const fly = (landing - at().x) * 1000 / 7
  if (edge < 12) hold(fly, 'KeyD', 'Space')
  else {
    hold(360, 'KeyD', 'Space')
    hold(80, 'KeyD')
    hold(fly - 440, 'KeyD', 'Space')
  }
  hold(800)
  expect(t.errors).toEqual([])
  expect(at().x, 'jump from ' + edge).toBeCloseTo(landing, 0)
  expect(at().y, 'landing at ' + landing).toBeCloseTo(height, 1)
}

it('delivers three letters, respawns at the last delivery, and can start over', async () => {
  await enter()
  for (const e of t.world.list) if (e.sprite) expect(e.sprite.ready, e.id).toBe(true)
  expect(t.warnings).toEqual([])
  expect(route()).toContain('Orchard')
  cross(5, 9, 1)
  cross(11, 16.5, 2)
  expect(route()).toContain('Windmill')
  expect(t.world.getEntity('orchard')!.sprite?.animation).toBe('delivered')
  expect(checkpointOf(t.game)?.x).toBe(16.5)
  hold(900, 'KeyD')
  hold(1600)
  expect(at().x).toBeCloseTo(16.5)
  cross(21, 25.5, 3)
  cross(27, 33, 1)
  cross(35, 41.5, 2)
  hold(430, 'KeyD')
  hold(200)
  expect(route()).toContain('Lighthouse')
  expect(checkpointOf(t.game)?.x).toBe(44.5)
  cross(48, 52.5, 3.5)
  cross(54, 58.5, 5.5)
  cross(60, 65.5, 3.5)
  cross(67, 73.5, 1)
  cross(75, 81.5, 2)
  hold(500, 'KeyD')
  hold(1400)
  expect(rules()).toBe('won')
  expect(t.world.getEntity('letter')!.enabled).toBe(false)
  hold(150, 'Enter')
  await new Promise(resolve => setTimeout(resolve, 0))
  hold(900)
  expect(rules()).toBe('playing')
  expect(route()).toContain('Orchard')
  expect(t.world.getEntity('stamp-1')!.enabled).toBe(true)
  expect(t.errors).toEqual([])
})

it('the example check keeps the first stamp and the next delivery across Continue', async () => {
  const parsed = parsePlayCheck(check)
  if (!parsed.ok) throw new Error(parsed.error)
  await open()
  for (const step of parsed.check.steps) {
    if (step.kind === 'reopen') {
      const save = t.saved.text
      expect(save).toBeTruthy()
      close()
      await open(save)
    } else if (step.kind === 'keys') {
      hold(step.ms, ...step.keys)
      if (step.keys.includes('Enter')) await new Promise(resolve => setTimeout(resolve, 0))
    }
    else if (step.kind === 'wait') hold(step.ms)
    else if (step.kind === 'object') expect(t.world.getEntity(step.id)?.enabled).toBe(step.enabled)
    expect(t.errors).toEqual([])
  }
  expect(at().x).toBeCloseTo(16.5)
  expect(route()).toContain('Windmill')
  expect(t.world.getEntity('orchard')!.sprite?.animation).toBe('delivered')
})
