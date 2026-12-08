/**
 * The UI test scenarios (run by run.mjs). Each gets `t`:
 *   t.app          the driver (driver.mjs): click, key, type, drag, eval, waitFor, call, shot
 *   t.projectsDir  where this app creates projects and demo copies (empty at the start)
 *   t.dir          this scenario's temp folder
 *
 * Rules: act like a user (real clicks and keys) for the thing under test;
 * set up the rest the quickest reliable way (the stores). Check state, not
 * pixels, and wait for it (`waitFor`), never sleep.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const S = 'window.__foliage'

export function expect(ok, message) {
  if (!ok) throw new Error(message)
}

/** Opens a new bare project the quickest way (the same store call the New project dialog makes). */
async function newProject(t, template, name = `UI ${template}`) {
  const ok = await t.app.eval(`${S}.project.getState().create({ name: ${JSON.stringify(name)}, parentDir: ${JSON.stringify(t.projectsDir)}, template: ${JSON.stringify(template)} })`, 60_000)
  expect(ok === true, `Could not create the ${template} project: ${await t.app.eval(`${S}.project.getState().error`)}`)
  await waitForEditor(t)
  return join(t.projectsDir, name)
}

/** The editor shows an open project with its scene loaded. */
async function waitForEditor(t, timeoutMs = 30_000) {
  await t.app.waitFor(`${S}.project.getState().project && ${S}.scene.getState().doc && !${S}.project.getState().busy`, 'the project to open', timeoutMs)
}

/**
 * Presses a key in the playing game through the engine's play-test input (`game.input`, what
 * Claude's play tests use): the game's menus read keys, and real key events sent by automation
 * don't reach the game's page.
 */
async function pressInGame(app, code) {
  await app.call('game.input', { steps: [{ keys: [code], ms: 150 }, { ms: 50 }] })
}

/** Presses Enter on the title card until the game starts (a card still fading in can miss the first press, as for a player). */
async function startFromTitle(app, rules, what) {
  for (let attempt = 1; ; attempt++) {
    await pressInGame(app, 'Enter')
    try {
      await app.waitForGame(`${rules} === 'playing'`, what, 1500)
      return
    } catch (error) {
      if (attempt >= 6) throw error
    }
  }
}

/** Lets pending focus moves land (a closing menu hands focus back a moment after it goes). */
async function settleFocus(app) {
  await app.eval('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 50))))')
}

const entityCount = `${S}.scene.getState().doc.entities.length`

export const scenarios = [
  {
    name: 'Opens to the welcome screen',
    async run({ app }) {
      await app.waitFor(`document.querySelector('h1') && document.body.innerText.includes('New project')`, 'the welcome screen')
      const state = await app.eval(`({
        project: ${S}.project.getState().project,
        buttons: [...document.querySelectorAll('button')].map((b) => (b.getAttribute('aria-label') || b.textContent).trim()),
        version: document.body.innerText.match(/Version \\S+/)?.[0] ?? null,
      })`)
      expect(state.project === null, 'A project is open on a fresh start.')
      for (const want of ['New project', 'Open project', 'Play the Ring Runner demo', 'Play the Lantern Hollow demo']) {
        expect(state.buttons.some((b) => b.startsWith(want)), `The welcome screen has no "${want}" button.`)
      }
      expect(state.version, 'The welcome screen does not show the version.')
      // One way to each thing (B24): the Lantern Hollow demo is offered once, with no extra "Play a demo".
      expect(state.buttons.filter((b) => /Lantern Hollow/.test(b)).length === 1, 'The Lantern Hollow demo is offered more than once.')
      expect(!state.buttons.some((b) => /^Play a demo/i.test(b)), 'Welcome has a separate "Play a demo" button again.')
    },
  },
  {
    name: 'Creates a 2D project from the template',
    async run(t) {
      const { app } = t
      await app.click({ text: 'New project' })
      await app.waitFor(`document.querySelector('[role=dialog]')?.innerText.includes('New project')`, 'the New project dialog')
      // The name field starts focused with its text selected: typing replaces it.
      await app.waitFor(`document.activeElement?.tagName === 'INPUT'`, 'the name field to have focus')
      await app.key('a', ['control'])
      await app.type('Moss Cave')
      const location = await app.eval(`document.querySelector('[role=dialog] input.font-mono, [role=dialog] input[placeholder="Choose a folder"]')?.value`)
      expect(location === t.projectsDir, `The location starts as "${location}", not the projects folder.`)
      await app.click({ text: '2D game', selector: '[role=radio]' })
      await app.waitFor(`[...document.querySelectorAll('[role=radio]')].find((r) => r.textContent.includes('2D game'))?.getAttribute('aria-checked') === 'true'`, 'the 2D card to be selected')
      await app.click({ text: 'Create project', selector: '[role=dialog] button' })
      await waitForEditor(t)
      await app.waitFor(`!document.querySelector('[role=dialog]')`, 'the dialog to close')
      const state = await app.eval(`({ name: ${S}.project.getState().project.name, mode: ${S}.scene.getState().doc.mode })`)
      expect(state.name === 'Moss Cave', `The open project is "${state.name}".`)
      expect(state.mode === '2d', `The scene is "${state.mode}", not 2D.`)
      const folder = join(t.projectsDir, 'Moss Cave')
      expect(existsSync(join(folder, 'scenes', 'main.scene.json')), 'No scenes/main.scene.json on disk.')
      const scene = JSON.parse(readFileSync(join(folder, 'scenes', 'main.scene.json'), 'utf8'))
      expect(scene.mode === '2d', 'The saved scene is not 2D.')
      expect(readdirSync(folder).some((f) => /\.project\.json$/.test(f)), 'No project file on disk.')
    },
  },
  {
    name: 'Opens Lantern Hollow, plays, stops, and Continue resumes at the checkpoint',
    async run(t) {
      const { app } = t
      await app.waitFor(`document.body.innerText.includes('New project')`, 'the welcome screen')
      await app.click({ text: 'Play the Lantern Hollow demo' })
      await waitForEditor(t, 60_000)
      const project = await app.eval(`${S}.project.getState().project`)
      expect(project.name === 'Lantern Hollow', `Opened "${project.name}".`)
      expect(existsSync(join(project.path, 'scenes', 'main.scene.json')), 'The demo copy has no main scene on disk.')
      const play = `[role=group][aria-label="Play controls"] button`
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start', 60_000)
      // The game really runs: frames go by, the hero exists, and nothing was logged as an error.
      const first = await app.waitForGame(`window.__game.running && window.__game.totalFrames > 0 && window.__game.totalFrames`, 'the game to run frames')
      await app.waitForGame(`window.__game.totalFrames > ${first + 30}`, '30 more frames')
      const errors = await app.eval(`${S}.play.getState().console.filter((l) => l.level === 'error').map((l) => l.text ?? l.message ?? JSON.stringify(l)).slice(0, 3)`)
      expect(!errors?.length, `The game logged errors:\n${(errors ?? []).join('\n')}`)
      // Start from the title card and reach the checkpoint (the resting wisp at x 30), which saves.
      const rules = `window.__game.world.getEntity('game').get('GameRules').state`
      const heroX = `window.__game.world.getEntity('player').position.x`
      await app.waitForGame(`${rules} === 'title'`, 'the title card')
      await startFromTitle(app, rules, 'Start to begin the game')
      await app.gameEval(`(window.__game.world.getEntity('player').position.set(30, 0.2, 0), true)`)
      const reached = await app.gameEval('window.__game.totalFrames')
      await app.waitForGame(`window.__game.totalFrames > ${reached + 20}`, 'the hero to rest at the checkpoint')
      await app.gameEval(`(window.__game.world.getEntity('player').position.set(40, 0.2, 0), true)`)
      const moved = await app.gameEval('window.__game.totalFrames')
      await app.waitForGame(`window.__game.totalFrames > ${moved + 5}`, 'a few frames past the checkpoint')

      // Stop is instant: the game freezes at once (it saves first, out of sight).
      await app.click({ text: 'Stop', selector: play })
      const stopped = Date.now()
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
      for (;;) {
        const running = await app.gameEval('Boolean(window.__game?.running)').catch(() => false)
        if (running !== true) break
        expect(Date.now() - stopped < 250, `The game still runs ${Date.now() - stopped} ms after Stop.`)
      }

      // Play again: the title card offers Continue, and it goes back to the checkpoint.
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start again', 60_000)
      await app.waitForGame(`${rules} === 'title'`, 'the title card again')
      // Continue is picked first when there is a save.
      expect(await app.gameEval(`document.body.textContent.includes('Continue')`), 'The title card does not offer Continue after Stop.')
      await startFromTitle(app, rules, 'Continue to start the game')
      const x = await app.waitForGame(`(() => { const x = ${heroX}; return Math.abs(x - 30) < 2 && x })()`, 'Continue to put the hero back at the checkpoint (x 30)')
      expect(Math.abs(x - 30) < 2, `The hero continued at x ${x}.`)
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'the second Stop')
    },
  },
  {
    name: 'Adds an object, moves it, undo and redo',
    async run(t) {
      const { app } = t
      await newProject(t, '3d')
      const before = await app.eval(entityCount)
      await app.click(`button[aria-label='Add object']`)
      await app.click({ text: 'Shape', selector: '[role=menuitem]' })
      await app.click({ text: 'Cube', selector: '[role=menuitem]' })
      await app.waitFor(`${entityCount} === ${before + 1}`, 'the cube to appear')
      await app.waitFor(`!document.querySelector('[role=menu]')`, 'the Add menu to close')
      const cube = await app.eval(`(() => { const s = ${S}.scene.getState(); return s.doc.entities.find((e) => e.id === s.selection[0]) })()`)
      expect(cube?.name === 'Cube', 'The new cube is not selected.')
      const position = `${S}.scene.getState().doc.entities.find((e) => e.id === ${JSON.stringify(cube.id)})?.transform.position`
      const start = cube.transform.position

      // Move it by hand: drag the move handle in the viewport. A new object lands where the view
      // looks (the middle of the viewport), so the handle's center square is there.
      const view = await app.eval(`(() => { const c = [...document.querySelectorAll('canvas')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]; const r = c.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      await app.drag([view.x, view.y], [view.x + 90, view.y - 30], 20)
      const dragged = await app.waitFor(`(() => { const p = ${position}; return Math.hypot(p[0] - ${start[0]}, p[1] - ${start[1]}, p[2] - ${start[2]}) > 0.2 && p })()`, 'dragging the move handle to move the cube')
      // ...then type an exact X in the inspector.
      await app.click(`input[aria-label='Position X']`)
      await app.waitFor(`document.activeElement?.getAttribute('aria-label') === 'Position X'`, 'the X field to take the typing')
      await app.key('a', ['control'])
      await app.type('3')
      await app.key('Enter')
      await app.waitFor(`${position}[0] === 3`, 'X to become 3')

      // Undo and redo with the keyboard, once nothing has typing focus.
      const at = (p) => `(() => { const q = ${position}; return [0, 1, 2].every((i) => Math.abs(q[i] - ${JSON.stringify(p)}[i]) < 1e-6) })()`
      await app.eval(`document.activeElement?.blur()`)
      await app.key('z', ['control'])
      await app.waitFor(at(dragged), 'the first undo to undo the typed X')
      await app.key('z', ['control'])
      await app.waitFor(at(start), 'the second undo to undo the drag')
      await app.key('y', ['control'])
      await app.waitFor(at(dragged), 'Ctrl+Y to redo the drag')
      await app.key('z', ['control', 'shift'])
      await app.waitFor(`${position}[0] === 3`, 'Ctrl+Shift+Z to redo the typed X')
      // Undo everything: the cube goes away again.
      for (let i = 0; i < 3; i++) await app.key('z', ['control'])
      await app.waitFor(`${entityCount} === ${before}`, 'undoing the add to remove the cube')
    },
  },
  {
    name: 'Hides all panels and brings them back (F11, Ctrl+Shift+F)',
    async run(t) {
      const { app } = t
      await newProject(t, '2d')
      const panels = `JSON.stringify(${S}.editor.getState().panels)`
      // Share of the window the viewport gets (its largest canvas).
      const share = `(() => { const c = [...document.querySelectorAll('canvas')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]; return (c.clientWidth * c.clientHeight) / (innerWidth * innerHeight) })()`
      const normal = await app.eval(panels)
      expect(Object.values(JSON.parse(normal)).some(Boolean), 'No panels are showing to begin with.')
      const normalShare = await app.eval(share)
      // The View menu lists the AI panel once (B24) and has Hide all panels.
      await app.click({ text: 'View', selector: 'button' })
      const items = await app.waitFor(`(() => { const i = [...document.querySelectorAll('[role=menu] [role^=menuitem]')].map((e) => e.textContent.trim()); return i.length && i })()`, 'the View menu')
      expect(items.filter((i) => /^(AI|Ask the AI)(Ctrl|Cmd|⌘|$)/.test(i)).length === 1, `The View menu lists the AI panel ${items.filter((i) => /^(AI|Ask the AI)(Ctrl|Cmd|⌘|$)/.test(i)).length} times.`)
      expect(items.some((i) => i.startsWith('Hide all panels')), 'The View menu has no "Hide all panels".')
      await app.key('Escape')
      await app.waitFor(`!document.querySelector('[role=menu]')`, 'the View menu to close')
      for (const [key, modifiers, name] of [['F11', [], 'F11'], ['f', ['control', 'shift'], 'Ctrl+Shift+F']]) {
        await app.eval(`document.activeElement?.blur()`)
        await app.key(key, modifiers)
        await app.waitFor(`Object.values(${S}.editor.getState().panels).every((v) => !v)`, `${name} to hide every panel`)
        const hidden = await app.waitFor(`(() => { const s = ${share}; return s > 0.85 && s })()`, `the viewport to fill the window after ${name}`)
        expect(hidden > normalShare, `${name}: the viewport did not grow.`)
        await app.key(key, modifiers)
        await app.waitFor(`${panels} === ${JSON.stringify(normal)}`, `${name} again to bring the same panels back`)
        await app.waitFor(`Math.abs(${share} - ${normalShare}) < 0.02`, `the viewport to return to its size after ${name}`)
      }
    },
  },
  {
    name: 'Paints tiles on a tile map',
    async run(t) {
      const { app } = t
      const folder = await newProject(t, '2d')
      // Setup: an empty map, selected and framed, with the paint brush on (as Add › Tile map does).
      const made = await app.eval(`window.__foliageTilemap.actions.createTilemap({ start: 'blank', size: [24, 16], dress: false }).then((r) => ({ id: r.id, file: r.file }))`, 60_000)
      const map = `${S}.scene && window.__foliageTilemap.store.tilemapStore.getState().maps[${JSON.stringify(made.file)}]`
      // What the map holds: tile counts per layer and value.
      const tiles = `(() => { const m = ${map}; const out = []; for (let l = 0; l < m.doc.layers.length; l++) out.push([...m.data.counts(l)].sort((a, b) => a[0] - b[0]).join(';')); return out.join('|') })()`
      await app.waitFor(`${map} && window.__foliageTilemap.tools.getState().tool === 'paint'`, 'the map to open with the paint brush')
      // Paint stone over the starting ground, so every painted cell changes.
      await app.eval(`window.__foliageTilemap.tools.getState().setTerrain('stone-wall')`)
      const blank = await app.eval(tiles)
      await app.waitFor(`document.body.innerText.includes('Stop painting')`, 'the inspector to show the painting button')

      // Paint a stroke across the middle of the map with the mouse.
      const view = await app.eval(`(() => { const c = [...document.querySelectorAll('canvas')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]; const r = c.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      await app.drag([view.x - 160, view.y - 80], [view.x + 160, view.y - 80], 24)
      const stroke = await app.waitFor(`(() => { const s = ${tiles}; return s !== ${JSON.stringify(blank)} && s })()`, 'the stroke to paint tiles')

      // Undo and redo the stroke.
      await app.eval(`document.activeElement?.blur()`)
      await app.key('z', ['control'])
      await app.waitFor(`${tiles} === ${JSON.stringify(blank)}`, 'undo to clear the stroke')
      await app.key('y', ['control'])
      await app.waitFor(`${tiles} === ${JSON.stringify(stroke)}`, 'redo to bring the stroke back')

      // E means the eraser while a brush is out, never Rotate (B25).
      const toolBefore = await app.eval(`${S}.editor.getState().tool`)
      await app.key('e')
      await app.waitFor(`window.__foliageTilemap.tools.getState().erase === true`, 'E to pick the eraser')
      expect((await app.eval(`${S}.editor.getState().tool`)) === toolBefore, 'E also switched the editor tool (to Rotate).')
      await app.key('e')
      await app.waitFor(`window.__foliageTilemap.tools.getState().erase === false`, 'E again to put the eraser away')

      // The tiles are saved to the project's files.
      await app.waitFor(`!Object.keys(window.__foliageTilemap.store.tilemapStore.getState().unsaved).length`, 'the map to save', 30_000)
      const files = readdirSync(join(folder, 'tilemaps'), { recursive: true }).map(String)
      expect(files.some((f) => f.endsWith('.chunk')), `No tile chunk files were saved (found: ${files.join(', ')}).`)
    },
  },
  {
    name: 'Opens Pixel Studio, draws and undoes',
    async run(t) {
      const { app } = t
      const folder = await newProject(t, '2d')
      await app.click(`button[aria-label='Add object']`)
      await app.click({ text: 'New pixel art', selector: '[role=menuitem]' })
      await app.waitFor(`document.querySelector('[role=dialog]')?.innerText.includes('New pixel art')`, 'the New pixel art dialog')
      await app.click(`[role=dialog] input`)
      await app.type('Moss sprite')
      await app.click({ text: 'Create and open', selector: '[role=dialog] button' })
      await app.waitFor(`${S}.shell.getState().screen === 'pixel' && !document.querySelector('[role=dialog]')`, 'Pixel Studio to open', 30_000)
      const path = await app.waitFor(`window.__foliagePixelStudio.studio.getState().target?.path`, 'the new picture to load')
      const file = `window.__foliagePixelStudio.pixel.file(${JSON.stringify(path)})`
      // The picture's pixels, summed per layer and frame (empty: all zero).
      const pixels = `JSON.stringify(Object.values(${file}.doc.cels).flatMap((frames) => frames.map((c) => (c ? c.reduce((a, v) => a + v, 0) : 0))))`
      await app.waitFor(`${file}?.loaded && ${file}.doc`, 'the picture to load')
      const empty = await app.eval(pixels)

      // Draw a line with the pencil across the middle of the canvas.
      await app.click(`button[aria-label^='Pencil']`)
      await app.waitFor(`window.__foliagePixelStudio.studio.getState().tool === 'pencil'`, 'the pencil to be picked')
      const canvas = await app.eval(`(() => { const c = [...document.querySelectorAll('canvas.touch-none')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]; const r = c.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      await app.drag([canvas.x - 70, canvas.y + 30], [canvas.x + 70, canvas.y + 50], 16)
      const drawn = await app.waitFor(`(() => { const p = ${pixels}; return p !== ${JSON.stringify(empty)} && p })()`, 'the pencil to draw pixels')
      expect((await app.eval(`${file}.past.length`)) === 1, 'The stroke is not exactly one undo step.')

      await app.eval(`document.activeElement?.blur()`)
      await app.key('z', ['control'])
      await app.waitFor(`${pixels} === ${JSON.stringify(empty)}`, 'undo to erase the stroke')
      await app.key('z', ['control', 'shift'])
      await app.waitFor(`${pixels} === ${JSON.stringify(drawn)}`, 'redo to bring the stroke back')
      await app.waitFor(`!${file}.dirty`, 'the picture to save', 30_000)
      expect(existsSync(join(folder, ...path.split('/'))), `${path} was not saved to the project.`)
    },
  },
  {
    name: "Undoes a scripted Claude reply with “Undo Claude’s changes”",
    async run(t) {
      const { app } = t
      const folder = await newProject(t, '3d')
      const sceneFile = join(folder, 'scenes', 'main.scene.json')
      await app.waitFor(`${S}.scene.getState().doc === ${S}.scene.getState().savedDoc`, 'the scene to be saved')
      const before = readFileSync(sceneFile, 'utf8')

      // "Ask first" says what really asks: files and commands, not Foliage's own tools (B21).
      await app.click(`button[aria-label^='Permission mode']`)
      const ask = await app.waitFor(`[...document.querySelectorAll('[role=menu] [role^=menuitem]')].map((e) => e.textContent).find((t) => t.startsWith('Ask first'))`, 'the permission menu')
      expect(/Foliage's own tools/.test(ask) && /don't ask/.test(ask) && !/every file edit and command/.test(ask), `"Ask first" says: ${ask}`)
      await app.key('Escape')
      await app.waitFor(`!document.querySelector('[role=menu]')`, 'the permission menu to close')

      // A reply sent from the chat panel whose engine calls are scripted (no Claude Code, nothing spent).
      const reply = await app.call('dev:scriptedChat', {
        text: 'Add a box called Claude Box',
        calls: [['scene.createEntity', { preset: 'box', name: 'Claude Box', transform: { position: [2, 0.5, 0] } }]],
      }, 90_000)
      expect(reply?.outcome !== 'refused', `The chat panel refused the scripted reply: ${reply?.error ?? ''}`)
      const hasBox = `${S}.scene.getState().doc.entities.some((e) => e.name === 'Claude Box')`
      await app.waitFor(hasBox, "Claude's box to appear")
      const savedWithBox = () => readFileSync(sceneFile, 'utf8').includes('Claude Box')
      for (const until = Date.now() + 20_000; !savedWithBox(); ) {
        expect(Date.now() < until, "Claude's box was never saved to the scene file.")
        await new Promise((r) => setTimeout(r, 100))
      }

      // Undo it the way a user does: the button under the reply, then confirm.
      await app.click({ text: 'Undo Claude’s changes', selector: 'button' }, 30_000)
      await app.waitFor(`document.querySelector('section[aria-label="Undo Claude’s changes"]')`, 'the undo confirmation')
      await app.click({ text: 'Undo changes', selector: 'section[aria-label="Undo Claude’s changes"] button' })
      await app.waitFor(`!(${hasBox})`, "the box to be gone from the editor", 30_000)
      await app.waitFor(`document.body.innerText.includes('Claude’s changes from this reply were undone')`, 'the reply to say it was undone')
      expect(readFileSync(sceneFile, 'utf8') === before, 'The scene file is not back to exactly how it was before the reply.')
    },
  },
  {
    name: 'Exports a game with a web version',
    timeoutMs: 180_000,
    async run(t) {
      const { app } = t
      await newProject(t, '2d', 'Moss Run')
      await app.click({ text: 'File', selector: 'button' })
      await app.click({ text: 'Export game', selector: '[role=menuitem]' })
      await app.waitFor(`document.querySelector('#export-game-form')`, 'the Export game dialog')
      // The game name field has the keyboard as the dialog opens (not the File menu behind it):
      // typing replaces the suggested name without clicking anything.
      const nameField = `document.querySelector('#export-game-form input:not(.font-mono)')`
      await app.waitFor(`!document.querySelector('[role=menu]') && document.activeElement === ${nameField}`, 'the game name field to have the keyboard')
      await settleFocus(app)
      expect(await app.eval(`document.activeElement === ${nameField}`), 'Focus left the game name field once the File menu closed.')
      await app.type('Moss Dash')
      await app.waitFor(`${nameField}.value === 'Moss Dash'`, 'typing to replace the game name')
      // Save into this test's folder, never the real Documents.
      const target = join(t.dir, 'exports', 'Moss Dash')
      await app.fill(`#export-game-form input.font-mono`, target)
      await app.click({ text: 'Also make a web version', selector: '#export-game-form [role=checkbox], #export-game-form label, #export-game-form button' })
      await app.waitFor(`document.querySelector('#export-game-form [role=checkbox]')?.getAttribute('aria-checked') === 'true' || document.querySelector('#export-game-form [role=checkbox][data-state=checked]')`, 'the web version box to be ticked')
      await app.click({ text: 'Export', selector: '[role=dialog] button[type=submit]' })
      await app.waitFor(`document.querySelector('[role=dialog]')?.textContent.includes('Web version (upload')`, 'the export to finish', 150_000)

      const exe = process.platform === 'win32' ? join(target, 'Moss Dash', 'Moss Dash.exe') : process.platform === 'darwin' ? join(target, 'Moss Dash.app') : join(target, 'Moss Dash', 'Moss Dash')
      expect(existsSync(exe), `No game program at ${exe}.`)
      const web = join(target, 'web')
      expect(existsSync(join(web, 'index.html')), 'The web version has no index.html.')
      const webFiles = readdirSync(web, { recursive: true }).map(String)
      expect(webFiles.some((f) => /game\.js$/.test(f.replaceAll('\\', '/'))), `The web version has no game.js (found: ${webFiles.slice(0, 10).join(', ')}).`)
    },
  },
  {
    name: 'Dialogs opened from menus take the keyboard',
    async run(t) {
      const { app } = t
      await newProject(t, '2d')
      const dialog = `document.querySelector('[role=dialog][data-state=open]')`
      // [menu, item, what should have focus: 'field' (first text field) or 'inside' (somewhere in the dialog)]
      const cases = [
        ['File', 'New project', 'field'],
        ['File', 'New pixel art', 'field'],
        ['File', 'Settings', 'inside'],
        ['Help', 'Keyboard shortcuts', 'inside'],
        ['Help', 'About Foliage', 'inside'],
      ]
      for (const [menu, item, want] of cases) {
        await app.click({ text: menu, selector: 'button' })
        await app.click({ text: item, selector: '[role=menuitem]' })
        await app.waitFor(`${dialog} && !document.querySelector('[role=menu]')`, `${menu} › ${item} to open its dialog`)
        await settleFocus(app)
        const focus = await app.eval(`(() => { const d = ${dialog}; const a = document.activeElement; return { inside: Boolean(d && a && d.contains(a)), field: a?.tagName === 'INPUT' || a?.tagName === 'TEXTAREA', what: a ? a.tagName + ' ' + (a.getAttribute('aria-label') || a.textContent || '').trim().slice(0, 40) : 'nothing' } })()`)
        expect(focus.inside, `${menu} › ${item}: the keyboard is outside the dialog (on ${focus.what}).`)
        if (want === 'field') {
          expect(focus.field, `${menu} › ${item}: the first field does not have the keyboard (${focus.what} does).`)
          await app.type('Typed')
          await app.waitFor(`document.activeElement.value === 'Typed'`, `typing in ${item}'s first field`)
        }
        await app.key('Escape')
        await app.waitFor(`!document.querySelector('[role=dialog]')`, `the ${item} dialog to close`)
      }
    },
  },
  {
    name: 'Tuning: a control made the way Claude makes it, dragged in Play, the paused frame redrawn',
    async run(t) {
      const { app } = t
      await newProject(t, '3d', 'UI Tuning')
      // Made through the agent's tool (as Claude makes it): a slider on the scene's exposure.
      await app.call('tool:sliders', { make: [{ id: 'bright', label: 'Brightness', group: 'Look', min: 0.25, max: 3, step: 0.05, targets: [{ on: 'environment', field: 'look.exposure' }] }] })
      const row = '[data-testid=sliders-panel] [data-slider-id="bright"]'
      await app.waitFor(`document.querySelector('${row}')`, 'the Tuning panel to show the new control')
      const play = `[role=group][aria-label="Play controls"] button`
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start', 60_000)
      await app.waitForGame('window.__game.running && window.__game.totalFrames > 10', 'the game to run')
      const exposure = 'window.__game.environment?.look?.exposure'
      // A real drag along the track, as the user does it, while the game plays.
      const track = await app.eval(`(() => { let el = document.querySelector('${row} [role=slider]'); while (el && el.getBoundingClientRect().width < 100) el = el.parentElement; const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height] })()`)
      await app.drag([track[0] + track[2] * 0.3, track[1] + track[3] / 2], [track[0] + track[2] - 2, track[1] + track[3] / 2], 12)
      await app.waitFor(`${S}.sliders.getState().doc.sliders[0].value > 2.5`, 'the slider to follow the drag')
      await app.waitForGame(`(${exposure}) > 2.5`, 'the game to take the new brightness')
      // The drag hands the keyboard back to the game: arrow keys move the player, not the slider.
      await settleFocus(app)
      expect(await app.eval(`document.activeElement?.tagName === 'IFRAME'`), 'After the drag the keyboard stays in the Tuning panel instead of the game.')
      // Paused: moving it again redraws the paused frame, while game time stands still.
      await app.click({ text: 'Pause', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'paused'`, 'Pause', 10_000)
      const time = await app.gameEval('window.__game.clock.elapsed')
      const renders = await app.gameEval('window.__game.view.renderer.info.render.frame')
      await app.call('tool:sliders', { values: { bright: 0.5 } })
      await app.waitForGame(`(${exposure}) < 0.6`, 'the paused game to take the new brightness')
      await app.waitForGame(`window.__game.view.renderer.info.render.frame > ${renders}`, 'the paused frame to be drawn again')
      expect((await app.gameEval('window.__game.clock.elapsed')) === time, 'Game time ran while paused.')
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
    },
  },
]
