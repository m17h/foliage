/** Walk every bridge with the real keeper and check the song, a wrong note, Continue and Play again. */
import { afterEach, expect, it } from 'vitest'
import FerrySong from '../demos/tidechime/behaviors/FerrySong'
import scene from '../demos/tidechime/scenes/main.scene.json'
import hudDoc from '../demos/tidechime/ui/hud.ui.json?raw'
import bellSound from '../demos/tidechime/assets/bronze.sound.json?raw'
import west from '../demos/tidechime/tests/west.playcheck.json'
import { parseSound } from '@shared/sound/format'
import { parsePlayCheck } from '@shared/play-checks'
import { createTestGame, type TestGame } from './testing'

const models = import.meta.glob<string>('../demos/tidechime/assets/*.glb', { query: '?url&inline', import: 'default', eager: true })
const hud = 'ui/hud.ui.json'
const settle = () => new Promise(resolve => setTimeout(resolve, 0))
let active: TestGame | null = null
function close() {
  active?.dispose()
  active = null
}
afterEach(close)
async function open(save?: string | null) {
  close()
  const t = await createTestGame(scene, [{ path: 'behaviors/FerrySong.ts', exports: { default: FerrySong } }], {
    files: new Map([[hud, new TextEncoder().encode(hudDoc)]]),
    modelIO: {
      async fetchBinary(path) {
        const url = models['../demos/tidechime/' + path.split('?')[0]]
        if (!url) throw new Error('file not found')
        return Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), c => c.charCodeAt(0)).buffer
      },
    },
    save,
  })
  active = t
  await settle()
  const at = () => t.world.getEntity('player')!.position
  const goal = () => t.game.screens.node(hud, 'goal')!.text
  const notes = () => t.game.screens.node(hud, 'notes')!.text
  const rules = () => t.world.getEntity('game')!.get('GameRules')?.state
  function hold(code: string, ms: number) {
    t.input.applySynthetic([{ kind: 'key', code, down: true }])
    t.step(Math.round(ms * 60 / 1000))
    t.input.applySynthetic([{ kind: 'release-all' }])
    t.step(13)
    expect(t.errors).toEqual([])
  }
  function walk(to: number, axis: 'x' | 'z' = 'x') {
    const diff = to - at()[axis]
    hold(axis === 'x' ? diff > 0 ? 'KeyD' : 'KeyA' : diff > 0 ? 'KeyS' : 'KeyW', Math.abs(diff) * 200)
    expect(at()[axis], 'reach ' + axis + ' = ' + to).toBeCloseTo(to, 0)
    expect(at().y).toBeCloseTo(0, 1)
  }
  const ring = () => hold('KeyE', 150)
  const enter = async () => {
    hold('Enter', 150)
    await settle()
    t.step(30)
    expect(rules()).toBe('playing')
  }
  t.step(40)
  expect(t.errors).toEqual([])
  expect(rules()).toBe('title')
  await enter()
  return { t, goal, notes, hold, walk, ring, at, rules, enter }
}

it('keeps the west bell in the shipped Play check and lets the keeper echo the melody after a wrong note', async () => {
  expect(parseSound(bellSound)).toMatchObject({ ok: true, warnings: [] })
  expect(parsePlayCheck(west).ok).toBe(true)
  const first = await open()
  expect(first.t.warnings).toEqual([])
  expect(first.goal()).toContain('↑')
  first.walk(0, 'z')
  expect(first.goal()).toContain('West')
  first.walk(-15)
  first.ring()
  expect(first.notes()).toBe('Sun')
  first.ring()
  expect(first.notes()).toBe('Sun')
  expect(first.t.saved.text).toBeTruthy()
  const { t, at, goal, notes, walk, ring, rules, enter } = await open(first.t.saved.text)
  expect(at().x).toBeCloseTo(-15, 1)
  expect(t.world.getEntity('sun-star')!.enabled).toBe(true)
  expect(notes()).toBe('Sun')
  expect(goal()).toContain('east')
  walk(0)
  expect(goal()).toContain('North')
  walk(-15, 'z')
  ring()
  expect(notes()).toBe('Sun · Moon')
  expect(goal()).toContain('south')
  walk(0, 'z')
  expect(goal()).toContain('East')
  walk(15)
  ring()
  expect(notes()).toBe('Sun · Moon · Wave')
  walk(0)
  walk(3.7, 'z')
  expect(goal()).toContain('Play Sun')
  walk(-2.65)
  ring()
  expect(goal()).toContain('Play Moon')
  walk(2.65)
  ring()
  expect(goal()).toContain('Play Sun')
  for (const x of [-2.65, 0, 2.65]) {
    walk(x)
    ring()
  }
  expect(goal()).toContain('ferry')
  t.step(270)
  expect(t.world.getEntity('ferry')!.position.x).toBeCloseTo(0, 1)
  expect(rules()).toBe('won')
  await enter()
  expect(notes()).toContain('0 / 3')
  expect(t.world.getEntity('moon-star')!.enabled).toBe(false)
  expect(t.errors).toEqual([])
})

it('keeps an east-first song after falling into the sea and continuing from the last island', async () => {
  const { walk, ring, notes, t, at, hold } = await open()
  walk(0, 'z')
  walk(15)
  ring()
  expect(notes()).toBe('Wave')
  expect(t.world.getEntity('wave-star')!.enabled).toBe(true)
  expect(t.world.getEntity('sun-star')!.enabled).toBe(false)
  hold('KeyS', 1120)
  t.step(90)
  expect(at().x).toBeCloseTo(15, 1)
  expect(at().z).toBeCloseTo(0, 1)
  expect(notes()).toBe('Wave')
  walk(0)
  walk(-15, 'z')
  ring()
  walk(0, 'z')
  walk(-15)
  ring()
  const resumed = await open(t.saved.text)
  expect(resumed.notes()).toBe('Wave · Moon · Sun')
  resumed.walk(0)
  resumed.walk(3.7, 'z')
  expect(resumed.goal()).toContain('Play Wave')
  for (const x of [2.65, 0, -2.65]) {
    resumed.walk(x)
    resumed.ring()
  }
  resumed.t.step(240)
  expect(resumed.rules()).toBe('won')
})
