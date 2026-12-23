/**
 * What an agent needs to try its own game: a mouse that aims and clicks, looks from anywhere at a running or
 * paused game, and scene changes and weather with the project's own pictures, which the person can then
 * choose on the card.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, newProject, settledShot, untilFile } from './scenarios.mjs'

const behavior = (name, body) => `import { defineBehavior, THREE } from 'engine'
export default defineBehavior({ name: '${name}', params: {}, setup({ game, entity }) {
${body}
} })
`

export const agentPlayScenario = {
  name: 'An agent plays with the mouse and looks from anywhere; its own picture changes scenes and is chosen by hand',
  async run(t) {
    const { app } = t
    const folder = await newProject(t, '3d')
    const write = (path, text) => {
      mkdirSync(dirname(join(folder, path)), { recursive: true })
      writeFileSync(join(folder, path), typeof text === 'string' ? text : JSON.stringify(text))
    }
    const tool = async (name, args) => {
      const r = await app.call(`tool:${name}`, args, 120_000)
      expect(!r.isError, `${name} failed: ${r.text}`)
      return r
    }
    const play = (args) => tool('play_game', args)
    write('behaviors/Dig.ts', behavior('Dig', `
      const size = 8, cubes = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: '#88aa55' }), size * size)
      const m = new THREE.Matrix4(), ray = new THREE.Raycaster(), state = { dug: 0 }
      for (let i = 0; i < size * size; i++) cubes.setMatrixAt(i, m.makeTranslation((i % size) - size / 2, 0, Math.floor(i / size) - size / 2))
      entity.object3D.add(cubes)
      ;(globalThis as any).dig = state
      return { update() {
        if (!game.input.pressed('MouseLeft')) return
        ray.setFromCamera(game.input.pointerNdc, game.camera)
        const hit = ray.intersectObject(cubes)[0]
        if (hit) { cubes.setMatrixAt(hit.instanceId!, m.makeScale(0, 0, 0)); cubes.instanceMatrix.needsUpdate = true; state.dug++ }
      } }`))
    // A gray sweep: dark at the left, so the left is covered first.
    await tool('paint_pictures', { script_path: 'art/sweep.draw.js', script: `export default async function (paint) {
      const c = paint.canvas(64, 36), g = c.getContext('2d'), sweep = g.createLinearGradient(0, 0, 64, 0)
      sweep.addColorStop(0, '#000'); sweep.addColorStop(1, '#fff'); g.fillStyle = sweep; g.fillRect(0, 0, 64, 36); await paint.save('art/sweep.png', c)
    }` })
    // Parts given beside components are put in them.
    await tool('create_entity', { entities: [
      { id: 'field', name: 'Field', behaviors: { Dig: {} } },
      { id: 'tower', name: 'Tower', preset: 'box', transform: { position: [3, 2, -3], scale: [1, 4, 1] }, mesh: { color: '#d06040' } },
      { id: 'rules', name: 'Rules', components: { behaviors: { GameRules: { goal: 'none', help: false, transition: 'fade', transitionTime: 1, transitionColor: '#ff00ff' } } } },
    ] })
    await tool('update_entity', { id: await app.eval("window.__foliage.scene.getState().doc.entities.find(e => e.components.camera).id"), transform: { position: [0, 6, 8], rotation: [-40, 0, 0] } })

    await play({ mode: 'start', waitMs: 800 })
    await play({ input: [{ mouse: { at: [0.5, 0.55], button: 'left' }, ms: 150 }, { mouse: { at: [0.42, 0.5], button: 'left' }, ms: 150 }] })
    expect(await app.gameEval('window.dig.dug') === 2, `Two clicks dug ${await app.gameEval('window.dig.dug')} cubes.`)

    // Looking at a running game from anywhere, at an object by name; the game goes on and its camera is its own.
    const seen = await play({ view: { at: 'Tower', from: [9, 4, 3] }, capture: true })
    expect(seen.images?.length, 'Looking at the running game gave no picture.')
    await app.waitFor("window.__foliage.play.getState().status === 'playing'", 'the game to go on after the look')
    await play({ pause: true })
    for (const from of [[0, 20, 0.1], [-9, 3, -9]]) expect((await play({ view: { at: 'tower', from }, capture: true })).images?.length, `Looking at the paused game from ${from} gave no picture.`)
    await play({ pause: false })

    // The project's own picture as the scene change, chosen by hand on the card.
    await play({ mode: 'stop' })
    await app.eval("window.__foliage.scene.getState().select(['rules'])")
    await app.waitFor("document.querySelector('[data-transition=picture]')", 'the scene change tiles')
    await app.eval("document.querySelector('[data-testid=transition-picker]').scrollIntoView({ block: 'center' })")
    await app.click('[data-transition=picture]')
    await app.click({ text: 'sweep.png', selector: '[role=option]' })
    await untilFile(join(folder, 'scenes', 'main.scene.json'), (s) => s?.includes('"art/sweep.png"'), 'the chosen picture')
    await app.waitFor("document.querySelector('[data-transition=picture]').getAttribute('aria-checked') === 'true'", 'the picture tile to be the chosen one')
    await settledShot(app, 'own-transition')
    await play({ mode: 'start', waitMs: 500 })
    await app.gameEval("void window.__game.transition.out({ kind: 'art/sweep.png', seconds: 4, ease: 'linear', color: '#ff00ff' })")
    await app.waitForGame("(() => { const c = document.querySelector('[data-scene-transition]'); if (!c || !c.width) return false; const a = (x) => c.getContext('2d').getImageData(Math.floor(c.width * x), Math.floor(c.height / 2), 1, 1).data[3]; return a(0.1) === 255 && a(0.9) === 0 })()", 'the picture to cover its dark side first', 10_000)
    await play({ mode: 'stop' })
  },
}
