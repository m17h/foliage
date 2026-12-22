/** Plays the Lantern platformer demo headlessly: real behaviors, real sheets and physics, synthetic input. */
import { afterEach, describe, expect, it } from 'vitest'
import { OrthographicCamera } from 'three'
import { clampView, viewHalfSize } from './builtin/FollowCamera2D'
import Gem from '../test-projects/lantern-platformer/behaviors/Gem'
import GemCounter from '../test-projects/lantern-platformer/behaviors/GemCounter'
import Parallax from '../test-projects/lantern-platformer/behaviors/Parallax'
import Portal from '../test-projects/lantern-platformer/behaviors/Portal'
import Wisp from '../test-projects/lantern-platformer/behaviors/Wisp'
import scene from '../test-projects/lantern-platformer/scenes/main.scene.json'
import { buildRegistry } from './behaviors'
import type { SpriteAssetIO } from './render/sprites'
import { createTestGame, type TestGame } from './testing'
import { fitCameraToView } from './world'
import { CameraComponentSchema } from '@shared/scene'
import { decodePng } from '@shared/pixel/png'
import { checkpointOf } from './gameplay'
import { saveOnQuit } from './gameplay/progress'

// Movement and camera are the engine's (PlatformerCharacter, FollowCamera2D).
const behaviors = { Gem, GemCounter, Parallax, Portal, Wisp }
const modules = Object.entries(behaviors).map(([name, definition]) => ({ path: `behaviors/${name}.ts`, exports: { default: definition } }))

const sheets = import.meta.glob(['../test-projects/lantern-platformer/assets/**/*.sprite.json', '../test-projects/lantern-platformer/assets/**/*.rig.json'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const images = import.meta.glob('../test-projects/lantern-platformer/assets/**/*.png', { query: '?inline', import: 'default', eager: true }) as Record<string, string>
const local = (key: string) => key.replace('../test-projects/lantern-platformer/', '')
// The HUD is a UI document (shown by the Screen behavior on the Game object); its text reads what GemCounter counts.
const uiDocs = import.meta.glob('../test-projects/lantern-platformer/ui/*.ui.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const files = new Map(Object.entries(uiDocs).map(([key, text]) => [local(key), new TextEncoder().encode(text)]))
const HUD = 'ui/hud.ui.json'

/** The demo's main scene running headless, its HUD file loaded. */
async function createDemo(options: { save?: string | null } = {}): Promise<TestGame> {
  const game = await createTestGame(scene, modules, { spriteIO, files, ...options })
  await new Promise((r) => setTimeout(r, 0))
  return game
}

/** Width and height from a PNG's header (bytes 16-23). */
function pngSize(dataUrl: string): { width: number; height: number } {
  const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

const spriteIO: SpriteAssetIO = {
  async fetchText(path) {
    const text = Object.entries(sheets).find(([key]) => local(key) === path)?.[1]
    if (text === undefined) throw new Error('file not found')
    return text
  },
  async loadImage(path) {
    const url = Object.entries(images).find(([key]) => local(key) === path)?.[1]
    if (url === undefined) throw new Error('file not found')
    return pngSize(url)
  },
  // The hero is a layered character: composed from the pixels of its parts.
  async loadPixels(path) {
    const url = Object.entries(images).find(([key]) => local(key) === path)?.[1]
    if (url === undefined) throw new Error('file not found')
    return decodePng(Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0)))
  },
}

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

const tap = (code: string) => {
  t!.input.applySynthetic([{ kind: 'key', code, down: true }])
  t!.step(1)
  t!.input.applySynthetic([{ kind: 'key', code, down: false }])
  t!.step(1)
}
/** The demo opens on its title card (Game rules): Enter starts play. */
const startPlay = () => {
  t!.step(15)
  tap('Enter')
}

describe('Lantern platformer demo', () => {
  it('has valid behavior metadata with labels and ranges on every parameter', () => {
    const registry = buildRegistry(modules)
    expect(registry.problems).toEqual([])
    for (const info of registry.infos) {
      expect(info.description.length).toBeGreaterThan(10)
      for (const [key, spec] of Object.entries(info.params)) {
        expect(spec.label, `${info.name}.${key} label`).toBeTruthy()
        if (spec.type === 'number') {
          expect(spec.min, `${info.name}.${key} min`).toBeDefined()
          expect(spec.max, `${info.name}.${key} max`).toBeDefined()
        }
      }
    }
  })

  it('loads every sheet, fits colliders to the art and starts without problems', async () => {
    t = await createDemo()
    expect(t.errors).toEqual([])
    expect(t.warnings).toEqual([])
    for (const entity of t.world.list) if (entity.sprite) expect(entity.sprite.ready, entity.id).toBe(true)
    // Platforms are 3 tiles of 16 px at 16 px per unit, pivot on the top edge.
    const platform = t.world.getEntity('platform-1')!
    expect(platform.sprite!.width).toBe(3)
    t.step(1) // queries see colliders after the first physics step
    const hits = t.physics.overlapPoint(platform.position.clone().setY(2.5))
    expect(hits.map((e) => e.id)).toContain('platform-1')
    expect(t.physics.overlapPoint(platform.position.clone().setY(2.7)).map((e) => e.id)).not.toContain('platform-1')
    expect(t.game.screens.shown).toEqual([HUD])
    expect(t.game.screens.node(HUD, 'count')!.text).toBe('0 / 8')
    expect(t.warnings).toEqual([])
  })

  it('runs, jumps onto a platform and collects a gem; the camera follows', async () => {
    t = await createDemo()
    const player = t.world.getEntity('player')!
    const camera = t.world.getEntity('main-camera')!
    startPlay()
    t.step(20)
    expect(player.position.y).toBeCloseTo(0, 1)
    expect(player.sprite!.animation).toBe('idle')

    // Run right.
    t.input.applySynthetic([{ kind: 'key', code: 'KeyD', down: true }])
    let steps = 0
    while (player.position.x < 1 && steps++ < 300) t.step(1)
    expect(player.sprite!.animation).toBe('run')
    expect(player.sprite!.flipX).toBe(false)

    // Jump while running: land on platform 1 (top at y = 2.6) and pick up the gem above it.
    t.input.applySynthetic([{ kind: 'key', code: 'Space', down: true }])
    t.step(2)
    expect(player.sprite!.animation).toBe('jump')
    t.step(26)
    t.input.applySynthetic([{ kind: 'key', code: 'KeyD', down: false }])
    t.step(40)
    t.input.applySynthetic([{ kind: 'release-all' }])
    t.step(30)
    expect(player.position.y).toBeCloseTo(2.6, 1)
    expect(player.position.x).toBeGreaterThan(3.7)
    expect(player.position.x).toBeLessThan(6.3)
    expect(t.world.getEntity('gem-1')).toBeNull()
    expect(t.game.screens.node(HUD, 'count')!.text).toBe('1 / 8')
    expect(player.sprite!.animation).toBe('idle')
    // The camera keeps its view inside the level's left edge and its distance in Z.
    expect(camera.position.x - viewHalfSize(t.game.camera, 50).x).toBeGreaterThanOrEqual(-6 - 1e-6)
    expect(camera.position.z).toBe(50)
    expect(t.errors).toEqual([])
  })

  it('makes a short hop when jump is tapped (variable jump height)', async () => {
    const peak = async (holdSteps: number) => {
      t?.dispose()
      t = await createDemo()
      const player = t.world.getEntity('player')!
      startPlay()
      t.step(10)
      t.input.applySynthetic([{ kind: 'key', code: 'Space', down: true }])
      let best = 0
      for (let i = 0; i < 80; i++) {
        if (i === holdSteps) t.input.applySynthetic([{ kind: 'key', code: 'Space', down: false }])
        t.step(1)
        best = Math.max(best, player.position.y)
      }
      return best
    }
    const tap = await peak(2)
    const hold = await peak(40)
    expect(hold).toBeGreaterThan(2.9)
    expect(tap).toBeLessThan(hold * 0.6)
  })

  it('keeps the camera view inside the level edges, centering a level smaller than the view', () => {
    expect(clampView(-3, 5, -6, 64)).toBe(-1) // left edge -6
    expect(clampView(70, 5, -6, 64)).toBe(59) // right edge 64
    expect(clampView(20, 5, -6, 64)).toBe(20) // free in between
    expect(clampView(3, 10, 0, 12)).toBe(6) // level narrower than the view: centered
    expect(clampView(3, 6, 0, 12)).toBe(6) // exactly as wide
  })

  it('measures the view the window actually shows, including the pixel-perfect fit', () => {
    const component = CameraComponentSchema.parse({ projection: 'orthographic', orthoSize: 5.5, pixelPerfect: true, pixelsPerUnit: 16 })
    const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 200)
    // 720 px tall: zoom 4 (176 art px fit four times), 1 screen px = 1/64 m: a little more than 2 * 5.5 m shows.
    fitCameraToView(camera, 1280, 720, component)
    expect(viewHalfSize(camera, 50).x).toBeCloseTo(10)
    expect(viewHalfSize(camera, 50).y).toBeCloseTo(5.625)
    fitCameraToView(camera, 330, 420, component) // a narrow window's viewport: zoom 2
    expect(viewHalfSize(camera, 50).x).toBeCloseTo(330 / 64)
    expect(viewHalfSize(camera, 50).y).toBeCloseTo(420 / 64)
  })

  // Viewport sizes in device pixels: the default layout at 1600x1000, a 1100x720 window, a tall bottom dock, a wide game window.
  it.each([
    [650, 690],
    [330, 420],
    [650, 330],
    [1600, 900],
  ])('frames the hero fully the moment Play starts (%i x %i)', async (width, height) => {
    t = await createDemo()
    const component = CameraComponentSchema.parse(scene.entities.find((e) => e.id === 'main-camera')!.components.camera)
    fitCameraToView(t.game.camera, width, height, component)
    t.step(1)
    const camera = t.world.getEntity('main-camera')!
    const player = t.world.getEntity('player')!
    const half = viewHalfSize(t.game.camera, camera.position.z)
    const view = { left: camera.position.x - half.x, right: camera.position.x + half.x, bottom: camera.position.y - half.y, top: camera.position.y + half.y }
    // The hero is 1.5 m wide and tall, standing on its feet: fully inside the view with some room.
    expect(player.position.x - 0.75).toBeGreaterThanOrEqual(view.left + 0.5)
    expect(player.position.x + 0.75).toBeLessThanOrEqual(view.right - 0.5)
    expect(player.position.y).toBeGreaterThanOrEqual(view.bottom + 0.5)
    expect(player.position.y + 1.5).toBeLessThanOrEqual(view.top - 0.5)
    // Nothing past the level's edges (-6..64, -4..16) shows; a view taller than the level is centered on it.
    expect(view.left).toBeGreaterThanOrEqual(-6 - 1e-6)
    if (2 * half.y <= 20) expect(view.bottom).toBeGreaterThanOrEqual(-4 - 1e-6)
    else expect((view.bottom + view.top) / 2).toBeCloseTo(6)
    expect(t.errors).toEqual([])
  })

  it('keeps the gems taken when continuing: 3 / 8 on the HUD and those gems gone', async () => {
    t = await createDemo()
    const player = () => t!.world.getEntity('player')!
    const hud = () => t!.game.screens.node(HUD, 'count')?.text
    t.step(15)
    tap('Enter')
    for (const id of ['gem-1', 'gem-2', 'gem-3']) {
      const at = t.world.getEntity(id)!.position
      player().position.set(at.x, at.y - 0.5, 0)
      t.step(4)
      expect(t.world.getEntity(id), id).toBeNull()
    }
    expect(hud()).toBe('3 / 8')
    player().position.set(30, 0.2, 0)
    t.step(10)
    saveOnQuit(t.game)
    const saved = t.saved.text
    t.dispose()
    t = await createDemo({ save: saved })
    t.step(15)
    tap('Enter') // Continue
    await new Promise((r) => setTimeout(r, 0))
    t.step(5)
    expect(player().position.x).toBeCloseTo(30, 0)
    expect(hud()).toBe('3 / 8')
    for (const id of ['gem-1', 'gem-2', 'gem-3']) expect(t.world.getEntity(id)!.enabled, id).toBe(false)
    expect(t.world.getEntity('gem-4')!.enabled).toBe(true)
    // Walking back over a taken gem gives nothing.
    const at = t.world.getEntity('gem-1')!.position
    player().position.set(at.x, at.y - 0.5, 0)
    t.step(4)
    expect(hud()).toBe('3 / 8')
    expect(t.errors).toEqual([])
  })

  // Phase 3 "done when": title → win → restart → continue after quitting, with no code of its own
  // (Game rules on the Game object: title card, the portal's "goal-reached" wins, the resting wisp is a Checkpoint).
  it('goes title → win → play again → continue after quitting', async () => {
    t = await createDemo()
    const rules = () => t!.world.getEntity('game')!.get('GameRules') as unknown as { state: string }
    const player = () => t!.world.getEntity('player')!
    t.step(15)
    expect(rules().state).toBe('title')
    tap('Enter')
    expect(rules().state).toBe('playing')
    // The portal wins (its "goal-reached").
    t.step(5)
    t.game.events.emit('goal-reached')
    t.step(60)
    expect(rules().state).toBe('won')
    t.step(50)
    tap('Enter') // Play again
    await new Promise((r) => setTimeout(r, 0))
    t.step(5)
    expect(rules().state).toBe('playing') // no second title card
    // Halfway: the resting wisp is a checkpoint, and reaching it saves.
    player().position.set(30, 0.2, 0)
    t.step(10)
    expect(checkpointOf(t.game)?.x).toBeCloseTo(30, 1)
    player().position.set(40, 0.2, 0)
    t.step(5)
    // Quitting (the window closes) saves too.
    saveOnQuit(t.game)
    const saved = t.saved.text
    expect(saved).toContain('"checkpoint":[30,')
    t.dispose()
    // Started again: the title card offers Continue (picked), and Continue goes back to the wisp.
    t = await createDemo({ save: saved })
    t.step(15)
    expect(rules().state).toBe('title')
    tap('Enter')
    await new Promise((r) => setTimeout(r, 0))
    t.step(5)
    expect(rules().state).toBe('playing')
    expect(player().position.x).toBeCloseTo(30, 0)
    expect(t.errors).toEqual([])
  })
})
