/**
 * Changing what an agent built, by hand in the paused game (docs/design/2026-12-22-deep-edits.md):
 * the whole thing and its parts, words and colors the code draws, values of its helper files, what
 * the game made while playing, and Compare.
 */
import { join } from 'node:path'
import { expect, newProject, settledShot, untilFile } from './scenarios.mjs'

const S = 'window.__foliage'
const PLAY = '[role=group][aria-label="Play controls"] button'

const FILES = {
  'lib/waves.ts': `// How high the waves lift things, in meters.
export const LIFT = 0.15
export const lift = (t: number) => Math.sin(t) * LIFT
`,
  'behaviors/Boat.ts': `import { defineBehavior } from 'engine'
import { lift } from '../lib/waves'

const STYLE = \`
.bubble { position: absolute; left: 40%; top: 12%; padding: 12px 18px; border-radius: 12px; background: #fbf3e1; color: #2b2342 }
.bubble.loud { background: #2b2342 }\`

// Lamps in a row behind the boat.
const LAMPS = 3

export default defineBehavior({
  name: 'Boat',
  description: 'A boat that rides the waves.',
  params: {
    speed: { type: 'number', default: 0, min: 0, max: 10, label: 'Speed' },
    lines: { type: 'list', item: { type: 'string', default: '' }, default: ['Mind the rocks tonight'], label: 'Says' },
  },
  setup({ entity, game, params }) {
    const css = document.createElement('style')
    css.textContent = STYLE
    const root = game.addUI('<div><div class="bubble"></div><p class="said" style="position:absolute;left:40%;top:30%;color:white"></p></div>')
    root.appendChild(css)
    root.querySelector('.bubble')!.textContent = \`Ahoy, \${LAMPS} lamps are lit\`
    root.querySelector('.said')!.textContent = String(params.lines[0])
    for (let i = 0; i < LAMPS; i++) game.spawn('assets/objects/lamp', { position: [2 + i * 1.4, 1.6, 0] })
    let t = 0
    return {
      update(dt) {
        t += dt
        entity.position.x += params.speed * dt
        entity.position.y = 0.5 + lift(t)
      },
    }
  },
})
`,
  'assets/objects/lamp.object.json': `${JSON.stringify({
    format: 'foliage.object', version: 1, id: 'obj_lamp', name: 'Lamp',
    entities: [{ id: 'root', name: 'Lamp', parent: null, components: { mesh: { shape: 'sphere', color: '#ffcc33' } } }],
  }, null, 2)}\n`,
}

/** The middle of an object on the page, in the paused game. */
const spotOf = async (app, find) => {
  const at = await app.gameEval(`(() => { const e = ${find}; const v = e.object3D.getWorldPosition(new e.object3D.position.constructor()); return [v.x, v.y, v.z] })()`)
  return app.eval(`(() => { const p = ${S}.pauseEdit.screenOf(${JSON.stringify(at)}); const r = document.querySelector('[data-pause-edit=canvas]').getBoundingClientRect(); return [r.x + p.x, r.y + p.y] })()`)
}
/** The middle of something the game draws on its screen, on the page. */
const uiSpot = async (app, selector) => {
  const [x, y] = await app.gameEval(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return [(r.x + r.width / 2) / innerWidth, (r.y + r.height / 2) / innerHeight] })()`)
  return app.eval(`(() => { const r = document.querySelector('[data-pause-edit=canvas]').getBoundingClientRect(); return [r.x + ${x} * r.width, r.y + ${y} * r.height] })()`)
}
const clickAt = (app, [x, y]) => app.call('dev:click', { x, y, ms: 60 })
/** Types over a field and keeps it (Enter). */
async function retype(app, selector, text) {
  await app.click(selector)
  await app.eval(`document.activeElement.select()`)
  await app.type(text)
  await app.key('Enter')
}
const pause = async (app) => {
  await app.click({ text: 'Pause', selector: PLAY })
  await app.waitFor(`${S}.play.getState().status === 'paused' && ${S}.pauseEdit.store.getState().view`, 'Pause and editing to start', 10_000)
}
const play = async (app) => {
  await app.click({ text: 'Play', selector: PLAY })
  await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start', 60_000)
  await app.waitForGame("window.__game.running && window.__game.totalFrames > 20 && document.querySelector('.bubble')", 'the game to run')
}

export const deepEditScenario = {
  name: 'Deep edits (3D): the whole thing then its part, words and colors the code draws, values of a helper file, what the game made, Compare, undo, kept after Stop',
  timeoutMs: 240_000,
  async run(t) {
    const { app } = t
    const folder = await newProject(t, '3d', 'UI Deep edits')
    for (const [path, text] of Object.entries(FILES)) await app.eval(`window.bridge.invoke('project:writeFile', ${JSON.stringify(path)}, ${JSON.stringify(text)})`)
    await app.eval("localStorage.setItem('foliage.pauseEdit.seen', '3')")
    const entity = (id, name, parent, position, components) => ({ id, name, parent, enabled: true, transform: { position, rotation: [0, 0, 0], scale: [1, 1, 1] }, components })
    const added = [
      entity('boat', 'The boat', null, [-1, 0.5, 0], { behaviors: { Boat: {} } }),
      entity('hull', 'Hull', 'boat', [0, 0, 0], { mesh: { shape: 'box', color: '#e8a33d' } }),
      entity('mast', 'Mast', 'boat', [0, 1.1, 0], { mesh: { shape: 'cylinder', color: '#775533' } }),
    ]
    await app.eval(`${S}.scene.getState().commit('Add the boat', (doc) => ({ ...doc, entities: [...doc.entities, ...${JSON.stringify(added)}] }))`)
    await app.waitFor(`${S}.play.getState().behaviors.some((b) => b.name === 'Boat')`, 'the new behavior to build', 60_000)
    await play(app)
    await pause(app)

    // The first click means the whole boat (where its settings are), the next one the part under the pointer; the path goes back up.
    const hull = await spotOf(app, "window.__game.world.getEntity('hull')")
    const selected = (id) => app.waitFor(`${S}.scene.getState().selection.join() === '${id}'`, `the click to pick ${id}`)
    await clickAt(app, hull)
    await selected('boat')
    await app.waitFor("document.querySelector('[data-testid=object-path]')?.innerText.includes('2 parts')", 'its parts to be offered')
    await settledShot(app, 'whole')
    // Not a double-click.
    await new Promise((r) => setTimeout(r, 700))
    await clickAt(app, hull)
    await selected('hull')
    await app.click({ text: 'The boat', selector: '[data-testid=object-path] button' })
    await selected('boat')

    // Values of the code it uses: found by name, also in a helper file, with what the author wrote about them.
    const card = '[data-testid=code-values]'
    if (!(await app.eval(`!!document.querySelector('${card}')`))) await app.click({ text: 'More', selector: '[aria-label=Inspector] button[aria-expanded=false]' })
    await app.waitFor(`document.querySelector('${card}')?.innerText.includes('lib/waves.ts') || document.querySelector('${card}')?.innerText.includes('LIB/WAVES.TS')`, 'the values of the file it uses')
    const lift = '[data-live-number="lib/waves.ts#LIFT@n0"]'
    if (!(await app.eval(`!!document.querySelector('${lift} input')?.getClientRects().length`))) await app.click({ text: 'Named values', selector: `${card} [aria-label="From lib/waves.ts"] button` })
    await app.waitFor(`document.querySelector('${lift} input')`, 'the height of the waves')
    await settledShot(app, 'values')
    await retype(app, `${lift} input`, '0.4')
    await untilFile(join(folder, 'lib/waves.ts'), (text) => !!text && text.includes('LIFT = 0.4'), 'the height of the waves in its file')

    // Words the code writes: click the bubble and type; what the game fills in stays.
    await clickAt(app, await uiSpot(app, '.bubble'))
    await app.waitFor("document.querySelector('[data-testid=code-words] textarea')?.value === 'Ahoy, {lamps} lamps are lit'", 'the words of the bubble')
    await retype(app, '[data-testid=code-words] textarea', 'Hello, {lamps} lights')
    await app.waitForGame("document.querySelector('.bubble').textContent === 'Hello, 3 lights'", 'the bubble to say the new words')
    await untilFile(join(folder, 'behaviors/Boat.ts'), (text) => !!text && text.includes('`Hello, ${LAMPS} lights`'), 'the words in the code')

    // Its colors, from the CSS in the code: only the rules that are about it.
    const names = await app.eval("[...document.querySelectorAll('[data-testid=code-colors] label')].map((l) => l.textContent)")
    expect(names.join() === 'Background,Text color', 'The colors of the bubble: ' + names)
    await retype(app, '[data-testid=code-colors] [data-live-number] input', 'FFC24D')
    await app.waitForGame("getComputedStyle(document.querySelector('.bubble')).backgroundColor === 'rgb(255, 194, 77)'", 'the bubble to change color')
    await settledShot(app, 'bubble')

    // Words that are a setting of an object: the same card.
    await clickAt(app, await uiSpot(app, '.said'))
    await app.waitFor("document.querySelector('[data-testid=setting-words] textarea')?.value === 'Mind the rocks tonight'", 'the words of the setting')
    await retype(app, '[data-testid=setting-words] textarea', 'All clear')
    await app.waitForGame("document.querySelector('.said').textContent === 'All clear'", 'the new words on the screen')

    // Held: as it was at Play. Let go: as it is.
    await app.eval("document.querySelector('[data-testid=pause-compare]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))")
    await app.waitForGame("document.querySelector('.bubble').textContent === 'Ahoy, 3 lamps are lit' && document.querySelector('.said').textContent === 'Mind the rocks tonight'", 'the words from before')
    await settledShot(app, 'before')
    await app.eval("window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))")
    await app.waitForGame("document.querySelector('.bubble').textContent === 'Hello, 3 lights' && document.querySelector('.said').textContent === 'All clear'", 'the words as they are now')

    // Something the game made: the settings of what it is made from, for every one of them.
    await clickAt(app, await spotOf(app, "window.__game.world.findByName('Lamp')"))
    await app.waitFor("document.querySelector('[data-testid=original-settings]')", 'the settings of the lamp')
    await retype(app, '[data-testid=original-settings] input[aria-label$=" hex"]', '33AAFF')
    await untilFile(join(folder, 'assets/objects/lamp.object.json'), (text) => !!text && /#33aaff/i.test(text), 'the color in the original')
    const lamps = "window.__game.world.list.filter((e) => e.name === 'Lamp')"
    const blue = "((e) => { let found = false; e.object3D.traverse((m) => { found ||= m.material?.color?.getHexString?.() === '33aaff' }); return found })"
    await app.waitForGame(`${lamps}.length === 3 && ${lamps}.every(${blue})`, 'every lamp in the game to change color')
    await settledShot(app, 'made')

    // One Ctrl+Z after another: the lamp, the setting, then the color.
    const undo = () => app.eval(`${S}.live.worldUndo()`)
    await undo()
    await untilFile(join(folder, 'assets/objects/lamp.object.json'), (text) => !!text && /#ffcc33/i.test(text), 'undo in the original')
    await undo()
    await app.waitForGame("document.querySelector('.said').textContent === 'Mind the rocks tonight'", 'undo of the setting')
    await undo()
    await untilFile(join(folder, 'behaviors/Boat.ts'), (text) => !!text && text.includes('background: #fbf3e1') && text.includes('`Hello, ${LAMPS} lights`'), 'undo of the color, and only that')

    await app.click({ text: 'Stop', selector: PLAY })
    await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
    await play(app)
    await app.waitForGame("document.querySelector('.bubble').textContent === 'Hello, 3 lights'", 'the words to be kept')
    await app.click({ text: 'Stop', selector: PLAY })
  },
}
