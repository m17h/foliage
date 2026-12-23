/** A running game never waits for a shader: lamps, shadows, new things and changed materials come while it plays. */
import { expect, newProject, settledShot } from './scenarios.mjs'

const PLAY = '[role=group][aria-label="Play controls"] button'

export const smoothPlayScenario = {
  name: 'New lamps, shadows, materials and objects never stop a running game to build shaders',
  timeoutMs: 120_000,
  async run(t) {
    const { app } = t
    await newProject(t, '3d')
    // Many kinds of material, each with a shader of its own, so that building them all again would take a while.
    await app.eval(`window.__foliage.scene.getState().commit('Many materials', d => ({ ...d, entities: [...d.entities,
      ...Array.from({ length: 12 }, (_, i) => ({
        id: 'thing' + i, name: 'Thing ' + i, parent: null, enabled: true,
        transform: { position: [(i % 4) * 1.5 - 2.25, 0.5 + Math.floor(i / 4) * 1.3, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        components: { mesh: { shape: ['box', 'sphere', 'cylinder'][i % 3], color: '#c8a070', castShadow: true, receiveShadow: i % 2 === 0 } },
      }))] }))`)
    await app.click({ text: 'Play', selector: PLAY })
    await app.waitForGame('window.__game?.totalFrames > 60', 'the game to run', 60_000)
    // What the materials of games differ in.
    await app.gameEval(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms))
      const game = window.__game, gate = game.view.gate, programs = game.view.renderer.info.programs
      const lit = []
      game.view.scene.traverse((o) => { if (o.isMesh && o.material?.isMeshStandardMaterial) lit.push(o) })
      const out = (window.__smooth = { steps: [], before: programs.length, lit: lit.length, done: false })
      const step = async (name, act, ms = 700) => {
        const waits = gate.waits, made = programs.length
        await act()
        await wait(ms)
        out.steps.push({ name, waits: gate.waits - waits, made: programs.length - made })
      }
      const lamp = (x, more = {}) => game.spawn({ name: 'Lamp', components: { light: { kind: 'point', color: '#ffd9a0', intensity: 8, range: 9, castShadow: false, ...more } } }, { position: [x, 2, 3] })
      const lamps = []
      for (let i = 0; i < 6; i++) await step('lamp ' + (i + 1), () => { lamps.push(lamp(i - 3)) })
      await step('a lamp with shadows', () => { lamps.push(lamp(0, { castShadow: true })) }, 2500)
      await step('a spot light', () => { lamps.push(lamp(1, { kind: 'spot', angle: 40 })) }, 1500)
      await step('changed materials', () => { for (const m of lit.slice(0, 4)) { m.material = m.material.clone(); m.material.flatShading = true; m.material.needsUpdate = true } }, 1500)
      await step('something new', () => { game.spawn({ name: 'Newcomer', components: { mesh: { shape: 'torus', color: '#40a0ff' } } }, { position: [0, 3, 1] }) }, 1000)
      out.shining = lamps.filter((l) => l.object3D.visible).length
      out.room = game.view.lights.room
      out.waiting = game.view.lights.waiting
      await step('they all go', () => { for (const l of lamps) l.destroy() }, 1500)
      out.stops = window.__foliageStalls.list.filter((s) => !s.loading && s.causes.some((c) => c.kind === 'program' && c.ms > 100))
      out.done = true
    })().catch((e) => { window.__smooth = { done: true, error: String(e?.stack ?? e) } }), true`)
    await app.waitForGame('window.__smooth?.done', 'the lights and things to come and go', 60_000)
    const got = await app.gameEval('window.__smooth')
    await settledShot(app, 'after')
    expect(!got.error, got.error)
    expect(got.lit >= 12, 'The things are not in the game: ' + got.lit)
    // The test means nothing when no shader was needed at all.
    expect(got.steps.some((s) => s.made > 0), 'No shader was made while playing: ' + JSON.stringify(got))
    const waited = got.steps.filter((s) => s.waits > 0)
    expect(!waited.length, 'The game stood still for shaders: ' + JSON.stringify(waited))
    // Told, not judged: a graphics driver can take its time over a shader that is ready (docs/research/2026-12-22-smooth-play.md).
    if (got.stops.length) console.log('The driver held up:', JSON.stringify(got.stops))
    expect(got.waiting === 0 && got.room.point >= 6 && got.room.pointShadow >= 1 && got.room.spot >= 1, 'A lamp got no place: ' + JSON.stringify(got))
    await app.click({ text: 'Stop', selector: PLAY })
    await app.waitFor("window.__foliage.play.getState().status === 'stopped'", 'Stop')
  },
}
