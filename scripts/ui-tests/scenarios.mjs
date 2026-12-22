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
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { App } from './driver.mjs'
import { tagScenarios } from './tags.mjs'

export { newProject, waitForEditor, settledShot, untilFile, startFromTitle, pressInGame }
const S = 'window.__foliage'

export function expect(ok, message) {
  if (!ok) throw new Error(message)
}

/** A PNG of one color, as base64 (art for drops). */
function solidPng(width, height, [r, g, b, a] = [120, 90, 60, 255]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (buf) => {
    let c = 0xffffffff
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length, 0)
    out.write(type, 4, 'ascii')
    data.copy(out, 8)
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const rows = Buffer.alloc(height * (1 + width * 4))
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set([r, g, b, a], y * (1 + width * 4) + 1 + x * 4)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]).toString('base64')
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
  await t.app.waitFor(`${S}.project.getState().project && ${S}.scene.getState().doc && !${S}.project.getState().busy && !document.querySelector('[data-testid=project-loading]')`, 'the project to open', timeoutMs)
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

/** Waits until a file on disk passes `test` (the editor saves a moment after a change). */
async function untilFile(path, test, what, timeoutMs = 30_000) {
  for (const until = Date.now() + timeoutMs; ; ) {
    const text = existsSync(path) ? readFileSync(path, 'utf8') : null
    if (test(text)) return text
    expect(Date.now() < until, `Timed out waiting for ${what}.`)
    await new Promise((r) => setTimeout(r, 150))
  }
}
/** A picture once whatever opens or closes has stopped moving. */
async function settledShot(app, name) {
  await app.eval('new Promise((r) => setTimeout(r, 420))')
  await app.shot(name)
}
const entityNames = (text) => (text ? JSON.parse(text).entities.map((e) => e.name) : [])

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
      for (const want of ['New project', 'Open project', 'Play the Ring Runner demo', 'Play the Lantern Hollow demo', 'Play the Honeybell Farm demo']) {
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
      expect(await app.gameEval('!!window.__game.view.scene.environment?.isTexture'), 'The 3D portal in Lantern Hollow lost its studio lighting.')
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
      // Watch a prop beyond the 200-object cap via both the initial report and a real input step.
      const lateId = await app.gameEval(`(() => {
        for (let i = 0; i < 200; i++) window.__game.spawn({ name: 'Pebble' })
        return window.__game.spawn({ name: 'Late prop' }).id
      })()`)
      const watched = await app.call('tool:play_game', { mode: 'start', restart: false, waitMs: 0, input: [{ ms: 1 }], watch: [lateId] })
      expect(!watched.isError && watched.text.split(`Late prop (${lateId})`).length === 3, `Could not watch the last prop in both snapshots: ${watched.text}`)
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
    name: 'Motion: panels and screens can be toggled mid-move, saved sizes stay, nothing is left behind',
    async run(t) {
      const { app } = t
      await newProject(t, '3d')
      const still = `!document.querySelector('[data-leaving], [data-moving]')`
      const width = (id) => `(document.querySelector('[data-panel][id="${id}"]')?.getBoundingClientRect().width ?? 0)`
      const show = (id, on) => `${S}.editor.getState().setPanelVisible('${id}', ${on})`
      // (After each frame is drawn: inside its callback the layout is newer than the canvas, which is sized later in the frame.)
      const frames = (n) => `for (let i = 0; i < ${n}; i++) await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));`
      // Sizes of our own, so anything that writes them shows.
      await app.eval(`window.__foliageLayout({ hierarchy: 250, inspector: 310, bottom: 230 })`)
      await app.waitFor(`${still} && Math.round(${width('inspector')}) === 310`, 'the panels to take their sizes')
      const saved = await app.eval(`localStorage.getItem('foliage.shell.layout.v1')`)
      const canvasFits = `(() => { const box = document.querySelector('[data-testid=viewport]'); const c = box.querySelector('canvas'); const ok = Math.abs(c.width / devicePixelRatio - Math.floor(box.getBoundingClientRect().width)) <= 1; return ok || ('canvas ' + c.width + ' dpr ' + devicePixelRatio + ' box ' + box.getBoundingClientRect().width + ' css ' + c.style.width + ' cw ' + c.clientWidth) })()`

      // Closing: the store says so at once, the panel slides (its content at full width, out of reach), then is gone.
      // (Slowed down here, so a busy machine cannot skip the middle.)
      const slow = `document.getAnimations().forEach((a) => (a.playbackRate = 0.15));`
      const mid = await app.eval(`(async () => {
        ${show('inspector', false)}; await new Promise((r) => setTimeout(r)); ${slow}
        // Every frame of the first part of the move: a viewport stretched two frames running is one anybody sees.
        let stretched = 0, worst = 0
        for (let i = 0; i < 8; i++) {
          await new Promise((r) => requestAnimationFrame(() => setTimeout(r)))
          stretched = ${canvasFits} === true ? 0 : stretched + 1
          worst = Math.max(worst, stretched)
        }
        const region = document.querySelector('[data-dock-region=inspector]')
        return { shown: ${S}.editor.getState().panels.inspector, panel: ${width('inspector')}, content: region?.getBoundingClientRect().width, inert: region?.inert, canvas: worst < 2 || ${canvasFits} }
      })()`)
      expect(mid.shown === false, 'Closing the Inspector did not change the store at once.')
      expect(mid.panel > 0 && mid.panel < 310, `The Inspector does not slide (it is ${mid.panel} px wide a few frames in).`)
      expect(Math.round(mid.content) === 310 && mid.inert, `While closing, the Inspector's content is ${mid.content} px wide${mid.inert ? '' : ' and can be used'}.`)
      expect(mid.canvas === true, `The viewport is stretched while a panel moves (${mid.canvas}).`)
      await app.waitFor(`${still} && !document.querySelector('[data-panel][id="inspector"]')`, 'the Inspector to go')

      // Open, close, open... faster than it moves, all panels at once: it ends as last asked.
      for (const last of [true, false, true]) {
        await app.eval(`(async () => { for (let i = 0; i < 7; i++) { for (const id of ['hierarchy', 'inspector', 'bottom']) ${S}.editor.getState().setPanelVisible(id, i % 2 === ${last ? 0 : 1}); ${frames(3)} } })()`)
        await app.waitFor(still, 'the panels to settle')
        const px = await app.eval(`[${width('hierarchy')}, ${width('inspector')}].map(Math.round)`)
        expect(JSON.stringify(px) === JSON.stringify(last ? [250, 310] : [0, 0]), `After quick toggling ending ${last ? 'open' : 'closed'} the panels are ${px} px wide.`)
        expect((await app.eval(canvasFits)) === true, 'The viewport does not fit its box after quick toggling.')
      }
      expect((await app.eval(`localStorage.getItem('foliage.shell.layout.v1')`)) === saved, 'Opening and closing panels changed the saved sizes.')

      // A divider is dragged right after a panel opened: the drag is exact, and only it is saved.
      await app.eval(`${show('hierarchy', false)}`)
      await app.waitFor(`${still} && ${width('hierarchy')} === 0`, 'the Objects panel to go')
      await app.eval(`${show('hierarchy', true)}`)
      await app.waitFor(still, 'the Objects panel to open')
      const y = 500
      await app.eval(`${show('inspector', false)}`)
      await app.drag([250, y], [290, y], 6)
      await app.waitFor(`${still} && Math.abs(${width('hierarchy')} - 290) <= 2`, 'the Objects panel to follow the divider')
      const sizes = await app.eval(`JSON.parse(localStorage.getItem('foliage.shell.layout.v1')).sizes`)
      expect(Math.abs(sizes.hierarchy - 290) <= 2 && sizes.inspector === 310 && sizes.bottom === 230, `After the drag the saved sizes are ${JSON.stringify(sizes)}.`)
      await app.eval(`${show('inspector', true)}`)

      // Screens: the old one is gone at once (only its picture leaves), quick switching ends on the last one.
      const screens = `[...document.querySelectorAll('[data-screen]')].map((e) => e.dataset.screen).join()`
      const set = (id) => `${S}.shell.getState().setScreen('${id}')`
      const seen = await app.eval(`(async () => { const out = []; for (const id of ['plan', 'controls', 'plan', 'world', 'plan', 'make', 'world', 'controls']) { ${S}.shell.getState().setScreen(id); ${frames(2)} out.push(${screens}) } return out.join(' ') })()`)
      expect(seen === 'plan controls plan  plan make  controls', `While switching quickly the screens were "${seen}".`)
      expect(await app.eval(`[...document.querySelectorAll('[data-leaving]')].every((e) => e.closest('[inert]') && !e.contains(document.activeElement))`), 'A leaving screen can still be used.')
      await app.waitFor(still, 'the screens to settle')
      await app.eval(set('plan'))
      await app.waitFor(`document.activeElement?.closest('[data-screen=plan]')`, 'Plan to take focus')
      await app.key('Escape')
      await app.waitFor(`${S}.shell.getState().screen === 'world' && !document.querySelector('[data-screen]')`, 'Escape to leave Plan')
      await app.waitFor(still, 'nothing to be left behind')

      // A section folds and unfolds; its content is there only while open.
      const section = `[...document.querySelectorAll('[data-dock-region=inspector] [class~="group/section"]')][0]`
      const fold = await app.eval(`(async () => { const el = ${section}; const full = el.offsetHeight; const button = el.querySelector('button'); button.click(); await new Promise((r) => requestAnimationFrame(r)); ${slow} ${frames(8)} const between = el.offsetHeight; button.click(); button.click(); button.click(); return { full, between } })()`)
      expect(fold.between < fold.full && fold.between > 30, `The section does not fold smoothly (${fold.full} px, then ${fold.between} px).`)
      await app.waitFor(`${still} && ${section}.offsetHeight === ${fold.full}`, 'the section to be open again at its full height')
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

      const added = readFileSync(sceneFile, 'utf8')
      const box = JSON.parse(added).entities.find(e => e.name === 'Claude Box')
      await app.click('[data-testid=reply-review-open]', 30_000)
      const review = '[data-testid=reply-review]'
      await app.waitFor(`document.querySelector('${review}')?.innerText.includes('Claude’s reply') &&
        document.querySelector('${review} [data-review-part]')?.innerText.includes('Claude Box')`, "Claude's 3D object in the review")
      await app.click({ text: 'Show in World', selector: review + ' [data-review-part] button' })
      await app.waitFor(`!document.querySelector('${review}') && ${S}.scene.getState().selection.includes(${JSON.stringify(box.id)})`, 'the reviewed box selected in World')
      expect(readFileSync(sceneFile, 'utf8') === added, 'Reviewing the box changed the scene on disk.')

      // Undo it the way a user does: the button under the reply, then confirm.
      await app.click({ text: 'Undo Claude’s changes', selector: 'button' }, 30_000)
      await app.waitFor(`document.querySelector('section[aria-label="Undo Claude’s changes"]')`, 'the undo confirmation')
      await app.click({ text: 'Undo changes', selector: 'section[aria-label="Undo Claude’s changes"] button' })
      await app.waitFor(`!(${hasBox})`, "the box to be gone from the editor", 30_000)
      await app.waitFor(`document.body.innerText.includes('Claude’s changes from this reply were undone')`, 'the reply to say it was undone')
      expect(readFileSync(sceneFile, 'utf8') === before, 'The scene file is not back to exactly how it was before the reply.')
      expect(await app.eval(`!document.querySelector('[data-testid=reply-review-open]')`), 'An undone reply still offers review.')
    },
  },
  {
    name: '3D tools: Claude asks once before the download, Not now holds for the conversation, Get them downloads and the call goes on, Settings in each state',
    // No Blender on this computer, and a small pretend download instead of 390 MB.
    env: { FOLIAGE_BLENDER_FAKE: 'missing', FOLIAGE_BLENDER_FAKE_DOWNLOAD: '1', FOLIAGE_BLENDER_FAKE_DOWNLOAD_MS: '7000' },
    timeoutMs: 240_000,
    async run(t) {
      const { app } = t
      const A = `${S}.agent.getState()`
      const C = 'window.__foliageConnections.getState()'
      const builtIn = `${C}.state?.programs?.find((p) => p.id === 'blender')?.builtIn`
      const idle = `!${A}.threads.some((x) => x.running || x.finishing)`
      await newProject(t, '3d')
      await app.waitFor(`${builtIn}?.state === 'absent'`, 'the 3D tools to be known as not downloaded')
      // Making 3D models just works: no Blender chip in the composer.
      expect(await app.eval(`!document.querySelector('[data-testid=connections-chip]')`), 'The composer still shows a connections chip without any service connected.')

      const crate = ['tool:run_blender', { purpose: 'Make crate.glb', script_path: 'assets/models/crate.blender.py', script: 'foliage.box("Crate", size=(1, 1, 1))\nfoliage.export_glb()' }]
      const askCard = `document.querySelector('[data-testid=three-d-tools-ask]')`
      /** A reply sent with a real Enter whose engine calls are scripted (it may wait on a card). */
      const items = `${A}.threads.find((x) => x.id === ${A}.activeThreadId).items.length`
      const send = async (text) => {
        const before = await app.eval(items)
        await app.call('dev:scriptNext', { calls: [crate] })
        await app.click(`[data-agent-panel] textarea`)
        await app.type(text)
        await app.key('Enter')
        await app.waitFor(`${items} > ${before}`, 'the message to be sent')
      }
      const results = async () => {
        await app.waitFor(idle, 'the reply to finish', 60_000)
        return app.call('dev:scriptResults')
      }

      // 1. Claude needs them: the card asks; "Not now" tells Claude plainly.
      await send('Make a wooden crate model')
      await app.waitFor(askCard, 'the card asking for the 3D tools')
      const card = await app.eval(`${askCard}.innerText`)
      expect(/Claude needs Foliage’s 3D tools to make this model/.test(card) && /about 390 MB/.test(card), `The card says: ${card}`)
      await settledShot(app, 'ask-card')
      await app.click({ text: 'Not now', selector: '[data-testid=three-d-tools-ask] button' })
      const r1 = (await results())?.[0]
      expect(r1?.denied && /chose not to download Foliage's 3D tools/.test(r1.text), `Claude was told: ${JSON.stringify(r1)}`)
      expect(await app.eval(`${builtIn}.state`) === 'absent', 'Not now started a download.')
      // 2. The same conversation doesn't ask again.
      await send('Make it anyway')
      const r2 = (await results())?.[0]
      expect(r2?.denied, `A second call in the same conversation was not refused: ${JSON.stringify(r2)}`)
      expect(await app.eval(`!${askCard}`), 'The card asked again in the same conversation.')

      // 3. Settings → 3D tools: not downloaded yet, with the license behind More.
      await app.eval(`${C}.setOpen(true, '3d-tools')`)
      const headline = `document.querySelector('[data-testid=three-d-tools-headline]')?.textContent`
      await app.waitFor(`${headline} === 'Not downloaded yet'`, 'Settings to say the 3D tools are not downloaded')
      await settledShot(app, 'settings-not-downloaded')
      await app.click(`[data-more='settings.3d-tools']`)
      await app.waitFor(`document.querySelector('[data-testid=blender-license]')?.innerText.includes('GNU GPL')`, 'the license note')
      await settledShot(app, 'settings-more')
      await app.click(`[data-more='settings.3d-tools']`)
      await app.key('Escape')
      await app.waitFor(`!${C}.open`, 'Settings to close')

      // 4. A new conversation: "Get them" downloads (a slim row shows how far) and the call goes on by itself.
      const firstThread = await app.eval(`${A}.activeThreadId`)
      await app.click(`[data-agent-panel] button[aria-label='New conversation']`)
      await app.waitFor(`${A}.activeThreadId !== ${JSON.stringify(firstThread)}`, 'a new conversation')
      await send('Make a wooden crate model')
      await app.waitFor(askCard, 'the card in the new conversation')
      await app.click({ text: 'Get them', selector: '[data-testid=three-d-tools-ask] button' })
      await app.waitFor(`document.querySelector('[data-testid=three-d-tools-download][data-kind=progress]') && ${builtIn}.receivedBytes > ${builtIn}.downloadBytes * 0.25`, 'the download row with progress', 30_000)
      const row = await app.eval(`document.querySelector('[data-testid=three-d-tools-download]').innerText`)
      expect(/Downloading Foliage’s 3D tools/.test(row) && /MB of 387 MB · \d+%/.test(row), `The download row says: ${row}`)
      expect(await app.eval(`!(${idle})`), 'The reply did not wait for the download.')
      await app.shot('download-row')
      // Settings while it downloads: the same progress, with Cancel.
      await app.eval(`${C}.setOpen(true, '3d-tools')`)
      await app.waitFor(`document.querySelector('[data-testid=three-d-tools-progress]')`, 'the progress in Settings')
      await settledShot(app, 'settings-downloading')
      await app.key('Escape')
      const r3 = (await results())?.[0]
      // The stand-in program can't really run Blender: what matters is that the call waited for the download and went on.
      expect(r3 && !r3.denied && !/not downloaded/.test(r3.text ?? ''), `The call did not wait for the download: ${JSON.stringify(r3)}`)
      expect(await app.eval(`${builtIn}.state`) === 'ready', 'The 3D tools are not ready after the call went on.')
      await app.waitFor(`document.querySelector('[data-testid=three-d-tools-download][data-kind=ready]')`, 'the row to say they are ready')
      await app.shot('download-ready')

      // 5. Settings: ready, then Remove frees the space (asks first).
      await app.eval(`${C}.setOpen(true, '3d-tools')`)
      await app.waitFor(`${headline} === 'Ready: Foliage’s 3D tools'`, 'Settings to say the 3D tools are ready')
      await settledShot(app, 'settings-ready')
      await app.click({ text: 'Remove', selector: '[data-program=blender] button' })
      await app.click({ text: 'Remove', selector: '[role=alertdialog] button' })
      await app.waitFor(`${builtIn}.state === 'absent' && ${headline} === 'Not downloaded yet'`, 'the copy to be removed')
    },
  },
  {
    name: '3D tools offline: an FBX in Assets offers the download, it fails in plain words with Try again, in Assets, Settings and the conversation',
    env: { FOLIAGE_BLENDER_FAKE: 'missing', FOLIAGE_BLENDER_FAKE_DOWNLOAD: 'offline' },
    async run(t) {
      const { app } = t
      const C = 'window.__foliageConnections.getState()'
      const builtIn = `${C}.state?.programs?.find((p) => p.id === 'blender')?.builtIn`
      const folder = await newProject(t, '3d')
      await app.waitFor(`${builtIn}?.state === 'absent'`, 'the 3D tools to be known as not downloaded')
      // An FBX dropped into the project waits for the 3D tools, and says so.
      mkdirSync(join(folder, 'assets'), { recursive: true })
      writeFileSync(join(folder, 'assets', 'hero.fbx'), 'Kaydara FBX Binary (a stand-in)')
      await app.call('editor.run', { id: 'panel.bottom' })
      await app.doubleClick(`[role=option][data-path="assets"]`, 30_000)
      await app.click(`[role=option][data-path="assets/hero.fbx"]`, 30_000)
      const status = `document.querySelector('[data-testid=model-conversion-status]')?.textContent ?? ''`
      await app.waitFor(`/Needs Foliage’s 3D tools .*about 390 MB/.test(${status})`, 'the file to say it waits for the 3D tools')
      await settledShot(app, 'assets-needs-tools')
      // Offline: the download fails in plain words, with Try again, wherever it shows.
      await app.click({ text: 'Get Foliage’s 3D tools' })
      await app.waitFor(`${builtIn}.state === 'failed'`, 'the download to fail')
      await app.waitFor(`document.querySelector('[data-testid=three-d-tools-download][data-kind=failed]')?.innerText.includes('internet connection')`, 'the conversation row to say why')
      await app.shot('download-failed')
      await app.eval(`${C}.setOpen(true, '3d-tools')`)
      await app.waitFor(`${C}.open && document.querySelector('[data-program=blender]')?.innerText.includes('internet connection')`, 'Settings to say why')
      await app.waitFor(`[...document.querySelectorAll('[data-program=blender] button')].some((b) => b.textContent === 'Try again')`, 'Try again in Settings')
      await settledShot(app, 'settings-failed')
    },
  },
  {
    name: 'AI conversations: reasoning level, a second one with its own, tabs, the queue, rename in the list, kept when the project opens again, delete',
    async run(t) {
      const { app } = t
      const A = `${S}.agent.getState()`
      const folder = await newProject(t, '3d')
      const say = (text, name) => app.call('dev:scriptedChat', { text, calls: [['scene.createEntity', { preset: 'box', name }]] }, 90_000)
      const active = `${A}.threads.find((x) => x.id === ${A}.activeThreadId)`

      // Reasoning: a click on the third bar.
      await app.click(`button[aria-label^='Model and reasoning']`)
      await app.click(`[role=slider][aria-label='Reasoning level'] button[aria-label='High']`)
      await app.waitFor(`${active}.settings.effort === 'high'`, 'the reasoning level to be High')
      await app.key('Escape')
      await app.waitFor(`document.querySelector("button[aria-label^='Model and reasoning']").textContent.includes('High')`, 'the composer to show the level')
      expect((await say('Make a red crate', 'Crate'))?.outcome === 'completed', 'The first scripted reply did not complete.')
      const first = await app.eval(`${A}.activeThreadId`)

      // A second conversation: its own settings, and tabs for both.
      await app.click(`[data-agent-panel] button[aria-label='New conversation']`)
      await app.waitFor(`${A}.activeThreadId !== ${JSON.stringify(first)}`, 'a new conversation')
      await app.waitFor(`document.querySelectorAll('[data-conversation-tab]').length === 2`, 'two tabs')
      await app.click(`button[aria-label^='Model and reasoning']`)
      await app.click(`[role=slider][aria-label='Reasoning level'] button[aria-label='Low']`)
      await app.key('Escape')
      await app.waitFor(`${active}.settings.effort === 'low' && ${A}.threads.find((x) => x.id === ${JSON.stringify(first)}).settings.effort === 'high'`, 'each conversation to keep its own level')
      expect((await say('Make a blue ball', 'Ball'))?.outcome === 'completed', 'The second scripted reply did not complete.')
      const second = await app.eval(`${A}.activeThreadId`)

      // While Claude works: Enter steers, Alt+Enter queues (the reply is only pretended here).
      await app.eval(`${S}.agent.setState((s) => ({ threads: s.threads.map((x) => (x.id === ${JSON.stringify(second)} ? { ...x, running: true, startedAt: Date.now() } : x)) }))`)
      await app.waitFor(`document.querySelector('.agent-composer')?.innerText.includes('Claude is working')`, 'the composer to say Claude is working')
      await app.click(`[data-agent-panel] textarea`)
      await app.type('Then a green cone')
      await app.waitFor(`[...document.querySelectorAll('.agent-composer button')].some((b) => b.textContent === 'Steer')`, 'the Steer button')
      await app.click({ text: 'Queue', selector: '.agent-composer button' })
      await app.waitFor(`document.querySelector('[data-testid=agent-queue]')?.innerText.includes('Then a green cone')`, 'the message to wait in the queue')
      await app.click(`[data-testid=agent-queue] button[aria-label='Edit']`)
      await app.waitFor(`document.querySelector('[data-agent-panel] textarea').value === 'Then a green cone' && !document.querySelector('[data-testid=agent-queue]')`, 'the message to come back to be edited')
      await app.eval(`${S}.agent.setState((s) => ({ threads: s.threads.map((x) => (x.id === ${JSON.stringify(second)} ? { ...x, running: false, startedAt: null } : x)) }))`)

      // The list: both are there; rename the first, go to it.
      await app.click(`button[aria-label='All conversations']`)
      const row = `[data-conversation-row='${first}']`
      await app.waitFor(`document.querySelector(${JSON.stringify(row)})`, 'the list of conversations')
      await app.eval(`document.querySelector(${JSON.stringify(`${row} button[aria-label='Rename']`)}).click()`)
      await app.waitFor(`document.activeElement?.getAttribute('aria-label') === 'Conversation name'`, 'the name field')
      await app.key('a', ['control'])
      await app.type('Crates')
      await app.key('Enter')
      await app.waitFor(`${A}.threads.find((x) => x.id === ${JSON.stringify(first)}).title === 'Crates'`, 'the new name')
      await app.click({ text: 'Crates', selector: `${row} button` })
      await app.waitFor(`${A}.activeThreadId === ${JSON.stringify(first)} && !document.querySelector("[aria-label='All conversations'][role=region]")`, 'the first conversation to show')

      // Close its tab, then the project: both conversations are there when it opens again.
      await app.eval(`document.querySelector(${JSON.stringify(`[data-conversation-tab='${first}'] button[aria-label^='Close']`)}).click()`)
      await app.waitFor(`${A}.activeThreadId === ${JSON.stringify(second)} && !${A}.threads.find((x) => x.id === ${JSON.stringify(first)}).open`, 'the tab to close')
      await app.eval(`${S}.project.getState().close()`, 30_000)
      await app.waitFor(`!${S}.project.getState().project && ${A}.threads.length === 1`, 'the project to close')
      await app.eval(`window.__foliageOpenProject(${JSON.stringify(folder)})`, 60_000)
      await waitForEditor(t)
      await app.waitFor(`${A}.activeThreadId === ${JSON.stringify(second)} && ${active}.loaded`, 'the open conversation to come back')
      const kept = await app.eval(`({ said: ${active}.items.filter((i) => i.kind === 'user').map((i) => i.text), effort: ${active}.settings.effort, titles: ${A}.threads.map((x) => x.title) })`)
      expect(kept.said.includes('Make a blue ball') && kept.effort === 'low', `The conversation came back as ${JSON.stringify(kept)}.`)
      expect(kept.titles.includes('Crates'), `The closed conversation is missing: ${JSON.stringify(kept.titles)}.`)

      // Undo still works on a reply from before.
      await app.click({ text: 'Undo Claude’s changes', selector: 'button' }, 30_000)
      await app.click({ text: 'Undo changes', selector: 'section[aria-label="Undo Claude’s changes"] button' })
      await app.waitFor(`!${S}.scene.getState().doc.entities.some((e) => e.name === 'Ball') && ${S}.scene.getState().doc.entities.some((e) => e.name === 'Crate')`, 'only the ball to be undone', 30_000)

      // Delete asks first.
      await app.click(`button[aria-label='All conversations']`)
      await app.waitFor(`document.querySelector(${JSON.stringify(row)})`, 'the list again')
      await app.eval(`document.querySelector(${JSON.stringify(`${row} button[aria-label='Delete']`)}).click()`)
      await app.click({ text: 'Delete', selector: '[role=alertdialog] button, [role=dialog] button' })
      await app.waitFor(`!${A}.threads.some((x) => x.id === ${JSON.stringify(first)})`, 'the conversation to be deleted')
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
      await app.click({ text: 'Both', selector: '#export-game-form button' })
      await app.click({ text: 'Export', selector: '[role=dialog] button[type=submit]' })
      await app.waitFor(`document.querySelector('[role=dialog]')?.textContent.includes('Web ZIP')`, 'the export to finish', 150_000)

      const exe = process.platform === 'win32' ? join(target, 'Moss Dash', 'Moss Dash.exe') : process.platform === 'darwin' ? join(target, 'Moss Dash.app') : join(target, 'Moss Dash', 'Moss Dash')
      expect(existsSync(exe), `No game program at ${exe}.`)
      expect(existsSync(join(target, 'Moss Dash (Web).zip')), 'No standalone web ZIP in the combined export.')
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
  {
    name: 'Tuning views: select the player, add a suggested control in Here, type a value, use it across the game, a second scene follows',
    async run(t) {
      const { app } = t
      await app.waitFor(`document.body.innerText.includes('New project')`, 'the welcome screen')
      await app.click({ text: 'Play the Lantern Hollow demo' })
      await waitForEditor(t, 60_000)
      const project = await app.eval(`${S}.project.getState().project.path`)
      // A second level: a copy of the first (as a user's Duplicate scene would make).
      const LEVEL2 = 'scenes/level2.scene.json'
      writeFileSync(join(project, LEVEL2), readFileSync(join(project, 'scenes', 'main.scene.json'), 'utf8'))
      await app.waitFor(`JSON.stringify(${S}.project.getState().files).includes('level2.scene.json')`, 'the editor to see the second scene', 20_000)
      // The Tuning panel, opened from the toolbar as a user does.
      if (!(await app.eval(`!!document.querySelector('[data-testid=sliders-panel]')`))) await app.click('[data-testid=tuning-toolbar]')
      await app.waitFor(`document.querySelector('[data-testid=tuning-views]')`, 'the Game | Here switch')
      // Select the player (the quickest reliable way) and look at Here.
      await app.eval(`${S}.scene.getState().select(['player'])`)
      await app.click({ text: 'Here', selector: '[data-testid=tuning-views] button' })
      await app.waitFor(`document.querySelector('[data-testid=sliders-panel]')?.dataset.view === 'here'`, 'the Here view')
      const suggestion = '[data-suggestion="behaviors.PlatformerCharacter.runSpeed"]'
      await app.waitFor(`document.querySelector('${suggestion}')`, 'a Run speed suggestion for the player')
      await app.click(`${suggestion} button`)
      const made = `${S}.sliders.getState().doc.sliders.find((s) => s.targets.some((t) => t.on === 'object:player' && t.field === 'behaviors.PlatformerCharacter.runSpeed'))`
      await app.waitFor(`${made}`, 'the suggested control to be made')
      const id = await app.eval(`${made}.id`)
      const row = `[data-testid=sliders-panel] [data-slider-id="${id}"]`
      await app.waitFor(`document.querySelector('${row}')?.dataset.view === 'here'`, 'the new control in Here')
      // Type a value: click it, type with its unit, Enter.
      await app.click(`${row} [data-testid=slider-value]`)
      await app.waitFor(`document.activeElement?.getAttribute('aria-label')?.endsWith(' value')`, 'the value field to take the keyboard')
      await app.call('dev:key', { text: '11 m/s', ms: 50 })
      await app.key('Enter')
      const playerSpeed = `${S}.scene.getState().doc.entities.find((e) => e.id === 'player').components.behaviors.PlatformerCharacter.runSpeed`
      await app.waitFor(`${playerSpeed} === 11`, 'the typed value to reach the player')
      // Its menu: Use across the game… → Everything with PlatformerCharacter.
      const options = await app.eval(`(() => { const b = document.querySelector('${row} button[aria-label$=" options"]'); const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`)
      await app.call('dev:click', { x: options[0], y: options[1], ms: 50 })
      await app.click('[data-testid=tuning-widen]')
      const choice = '[data-testid=tuning-widen-question] [data-choice="behavior:PlatformerCharacter"]'
      await app.waitFor(`document.querySelector('${choice}')`, 'the question with Everything with PlatformerCharacter')
      await app.click(choice)
      await app.waitFor(`(() => { const s = ${S}.sliders.getState().doc.sliders.find((x) => x.id === ${JSON.stringify(id)}); return s && s.value === 11 && s.targets.length === 1 && s.targets[0].on === 'behavior:PlatformerCharacter' && s.targets[0].scene === '*' })()`, 'the control to reach everything with PlatformerCharacter in every scene')
      // It is in Game now.
      await app.click({ text: 'Game', selector: '[data-testid=tuning-views] button' })
      await app.waitFor(`document.querySelector('${row}')?.dataset.view === 'game'`, 'the control in the Game view')
      // The second scene follows: its file, and the scene when opened.
      const level2Speed = () => {
        const doc = JSON.parse(readFileSync(join(project, LEVEL2), 'utf8'))
        return doc.entities.find((e) => e.id === 'player')?.components?.behaviors?.PlatformerCharacter?.runSpeed
      }
      const until = Date.now() + 15_000
      while (level2Speed() !== 11) {
        expect(Date.now() < until, `The second scene's file has run speed ${level2Speed()}, not 11.`)
        await app.eval('new Promise((r) => setTimeout(r, 100))')
      }
      await app.eval(`${S}.project.getState().openScene(${JSON.stringify(LEVEL2)})`)
      await app.waitFor(`${S}.scene.getState().path === ${JSON.stringify(LEVEL2)} && ${playerSpeed} === 11`, 'the second scene to open with the new run speed')
    },
  },
  {
    name: 'Pause and change (2D): F6 in the game pauses, click and drag a platform, undo, tint, Ask AI, kept after Stop',
    async run(t) {
      const { app } = t
      await app.waitFor(`document.body.innerText.includes('New project')`, 'the welcome screen')
      await app.click({ text: 'Play the Lantern Hollow demo' })
      await waitForEditor(t, 60_000)
      const play = `[role=group][aria-label="Play controls"] button`
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start', 60_000)
      const rules = `window.__game.world.getEntity('game').get('GameRules').state`
      await app.waitForGame(`${rules} === 'title'`, 'the title card')
      await startFromTitle(app, rules, 'Start to begin the game')
      // The hero walks over to the first platform (the camera follows).
      await app.gameEval(`(window.__game.world.getEntity('player').position.set(3, 0.2, 0), true)`)
      const walked = await app.gameEval('window.__game.totalFrames')
      await app.waitForGame(`window.__game.totalFrames > ${walked + 40}`, 'the camera to follow the hero')
      // The game has the keyboard (a click on it), and F6 still pauses: the main process forwards it.
      const view = await app.eval(`(() => { const r = document.querySelector('[data-play-layer]').getBoundingClientRect(); return [r.x, r.y, r.width, r.height] })()`)
      await app.call('dev:click', { x: view[0] + view[2] / 2, y: view[1] + view[3] * 0.85, ms: 50 })
      await settleFocus(app)
      expect(await app.eval(`document.activeElement?.tagName === 'IFRAME'`), 'Clicking the game did not give it the keyboard.')
      await app.key('F6')
      await app.waitFor(`${S}.play.getState().status === 'paused' && ${S}.pauseEdit.store.getState().view`, 'F6 in the game to pause it and editing to start', 10_000)
      // The first pause explains itself once; Got it closes it.
      await app.waitFor(`document.querySelector('[data-testid=pause-first]')`, 'the first-pause card')
      await app.click('[data-testid=pause-first-ok]')
      // A real click on a platform selects it.
      const pos = (id) => `(() => { const e = window.__game.world.getEntity(${JSON.stringify(id)}); const v = e.object3D.getWorldPosition(new e.object3D.position.constructor()); return [v.x, v.y, v.z] })()`
      // A platform the game shows now (the camera follows the hero).
      const inView = await app.eval(`(() => { const c = document.querySelector('[data-pause-edit=canvas]').getBoundingClientRect(); return [c.width, c.height] })()`)
      let platform = null
      let start = null
      let center = null
      for (const id of ['platform-1', 'platform-2', 'platform-3', 'platform-4', 'platform-5', 'platform-6', 'platform-7']) {
        const p = await app.eval(`${S}.pauseEdit.centerOf(${JSON.stringify(id)})`)
        // Not under the game's own UI (the how-to-play box shows low in the middle at the start; a click there picks it).
        const clear = p ? await app.eval(`${S}.pauseEdit.session.pick(${p.x}, ${p.y}, { max: 1, ui: true }).then((a) => !!a && !a.ui)`) : false
        if (p && clear && p.x > 40 && p.x < inView[0] - 60 && p.y > 130 && p.y < inView[1] - 60) {
          platform = id
          start = await app.gameEval(pos(id))
          center = p
          break
        }
      }
      expect(platform, 'No platform is in view of the paused game.')
      const canvasAt = await app.eval(`(() => { const c = document.querySelector('[data-pause-edit=canvas]').getBoundingClientRect(); return [c.x, c.y] })()`)
      const at = [canvasAt[0] + center.x, canvasAt[1] + center.y]
      await app.call('dev:click', { x: at[0], y: at[1], ms: 50 })
      await app.waitFor(`${S}.scene.getState().selection.join() === ${JSON.stringify(platform)}`, 'the click to select the platform')
      // A real drag moves it (2D: by its body); the scene and the paused game agree.
      const docX = `${S}.scene.getState().doc.entities.find((e) => e.id === ${JSON.stringify(platform)}).transform.position[0]`
      const savedX = await app.eval(docX)
      await app.drag(at, [at[0] + 120, at[1]], 12)
      await app.waitFor(`${docX} > ${savedX + 0.5}`, 'the drag to move the platform in the scene')
      const movedX = await app.eval(docX)
      await app.waitForGame(`Math.abs(${pos(platform)}[0] - ${movedX}) < 0.01`, 'the paused game to show the platform where the scene has it')
      expect(await app.eval(`document.querySelector('[data-testid=pause-saved]')?.textContent.includes('starts here now')`), 'No "Saved" note after the drag.')
      // Undo while paused: back in the scene and in the game.
      await app.key('z', ['control'])
      await app.waitFor(`Math.abs(${docX} - ${savedX}) < 1e-6`, 'undo to put the platform back in the scene')
      await app.waitForGame(`Math.abs(${pos(platform)}[0] - ${start[0]}) < 0.01`, 'undo to put the platform back in the game')
      await app.key('y', ['control'])
      await app.waitFor(`Math.abs(${docX} - ${movedX}) < 1e-6`, 'redo')
      // A look change (the inspector's way: one undo step on the scene) shows in the paused game at once.
      await app.eval(`${S}.scene.getState().commit('Tint Platform', (doc) => ({ ...doc, entities: doc.entities.map((e) => e.id === ${JSON.stringify(platform)} ? { ...e, components: { ...e.components, sprite: { ...e.components.sprite, color: '#ff4040' } } } : e) }))`)
      await app.waitForGame(`window.__game.world.getEntity(${JSON.stringify(platform)}).components.sprite.color === '#ff4040'`, 'the tint to reach the paused game')
      // A click on the sky goes through it, and says so and why, with one click to make it clickable (Alt+click still works).
      const sky = await app.eval(`(async () => { const v = ${S}.pauseEdit.store.getState().view.size; for (const fy of [0.08, 0.15, 0.25, 0.35]) for (const fx of [0.5, 0.3, 0.7, 0.15, 0.85]) { const a = await ${S}.pauseEdit.session.pick(v.width * fx, v.height * fy, { max: 8 }); if (a && !a.ui && a.hits.length && a.hits.every((h) => h.backdrop)) return [v.width * fx, v.height * fy, a.hits[0].id, a.hits[0].name] } return null })()`)
      expect(sky, 'No spot of the paused game shows only backdrops (the sky).')
      await app.call('dev:click', { x: canvasAt[0] + sky[0], y: canvasAt[1] + sky[1], ms: 50 })
      await app.waitFor(`document.querySelector('[data-testid=pause-backdrop]')?.textContent.includes(${JSON.stringify(`${sky[3]} is background, so clicks pass through`)})`, 'the note that the click went through the sky')
      expect(await app.eval(`${S}.scene.getState().selection.length === 0`), 'A click on the sky selected something.')
      await app.shot('backdrop-note')
      await app.click('[data-testid=pause-backdrop-change]')
      const skyFlag = `${S}.scene.getState().doc.entities.find((e) => e.id === ${JSON.stringify(sky[2])}).components.backdrop`
      await app.waitFor(`${skyFlag} === false && ${S}.scene.getState().selection.join() === ${JSON.stringify(sky[2])}`, '"Make it clickable" to keep the sky clickable and select it')
      await app.key('z', ['control'])
      await app.waitFor(`${skyFlag} === true`, 'undo to make the sky a backdrop again')
      // Art dropped into the paused game: the guess (solid or scenery) is said, with one click to change it, remembered for the file.
      await app.eval(`window.bridge.invoke('project:writeBytes', 'art/ledge.png', ${JSON.stringify(solidPng(48, 16))})`)
      const hero = await app.gameEval(pos('player'))
      const placed = await app.eval(`window.__foliageViewport.placeAssets(['art/ledge.png'], { world: [${hero[0] + 2}, ${hero[1] + 2.5}, 0] })`, 30_000)
      expect(placed?.length === 1, `The ledge was not placed (${JSON.stringify(placed)}).`)
      const ledge = `${S}.scene.getState().doc.entities.find((e) => e.id === ${JSON.stringify(placed[0])})`
      const ledgeName = await app.eval(`${ledge}.name`)
      await app.waitFor(`document.querySelector('[data-testid=pause-art-guess]')?.textContent.includes(${JSON.stringify(`${ledgeName} is solid`)})`, 'the note that the dropped ledge is solid')
      expect(await app.eval(`!!${ledge}.components.collider`), 'The dropped ledge did not get Collision.')
      await app.shot('drop-note')
      await app.click('[data-testid=art-guess-change]')
      await app.waitFor(`!${ledge}.components.collider && document.querySelector('[data-testid=pause-art-guess]')?.textContent.includes(${JSON.stringify(`${ledgeName} is scenery`)})`, '"Make it scenery" to take the collision away')
      const projectDir2d = await app.eval(`${S}.project.getState().project.path`)
      const choices = join(projectDir2d, '.foliage', 'art.json')
      for (let i = 0; i < 40 && !existsSync(choices); i++) await app.eval('new Promise((r) => setTimeout(r, 50))')
      const remembered = JSON.parse(readFileSync(choices, 'utf8')).solid
      expect(Object.values(remembered).includes(false), `The choice for the ledge's art was not remembered (${JSON.stringify(remembered)}).`)
      // The same art dropped again follows the choice.
      const again = await app.eval(`window.__foliageViewport.placeAssets(['art/ledge.png'], { world: [${hero[0] + 4}, ${hero[1] + 2.5}, 0] })`, 30_000)
      await app.waitFor(`document.querySelector('[data-testid=pause-art-guess]')?.textContent.includes(${JSON.stringify(`${ledgeName} is scenery`)}) && ${S}.pauseEdit.store.getState() && ${S}.scene.getState().selection.join() === ${JSON.stringify(again?.[0] ?? '')}`, 'the second drop to follow the remembered choice')
      expect(await app.eval(`!${S}.scene.getState().doc.entities.find((e) => e.id === ${JSON.stringify(again[0])}).components.collider`), 'The second ledge got Collision although the choice was scenery.')
      await app.eval(`${S}.scene.getState().select(${JSON.stringify(platform)}, 'replace')`)
      // Ask AI about this: the chat box gets the exact object.
      await app.click('[data-testid=pause-ask]')
      await app.waitFor(`[...document.querySelectorAll('textarea')].some((t) => t.value.includes('['))`, 'a tag in the message')
      expect(await app.eval(`${S}.agentUi.getState().tags[${S}.agent.getState().activeThreadId]?.some((t) => t.kind === 'object' && t.ref.id === ${JSON.stringify(platform)} && t.facts.id === t.ref.id)`), 'The tag does not name the platform.')
      // Stop and Play: it starts where it was put.
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play again', 60_000)
      await app.waitForGame(`Math.abs(${pos(platform)}[0] - ${movedX}) < 0.01`, 'the platform to start where it was moved while paused')
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'the last Stop')
    },
  },
  {
    name: '3D as pixel art (2.5D): the Look switch and Pixels tall, Claude sets it too, undo, drawn in Play',
    async run(t) {
      const { app } = t
      await app.waitFor(`document.body.innerText.includes('New project')`, 'the welcome screen')
      await app.click({ text: 'Play the Ring Runner demo' })
      await waitForEditor(t, 60_000)
      const env = `${S}.scene.getState().doc.environment`
      // By hand: the switch in the scene's Look.
      await app.click('#look-pixel-art')
      await app.waitFor(`${env}.pixels && ${env}.pixels.height === 270`, 'the switch to draw the world as pixel art')
      await app.waitFor(`document.querySelector('[aria-label="Pixels tall"]')`, 'the Pixels tall slider to show')
      // Claude's way: set_environment merges fields (indoor light too, which the editor used to refuse).
      const answer = await app.call('tool:set_environment', { environment: { pixels: { height: 200, shades: 4 }, indoor: {} } })
      expect(!answer.isError, `set_environment refused pixels or indoor: ${answer.text}`)
      await app.waitFor(`${env}.pixels.height === 200 && ${env}.pixels.shades === 4 && ${env}.pixels.outline > 0 && !!${env}.indoor`, 'Claude to change the pixel look')
      await app.key('z', ['control'])
      await app.waitFor(`${env}.pixels.height === 270 && !${env}.indoor`, 'undo to put the hand setting back')
      await app.shot('pixel-art-3d-editor')
      const play = `[role=group][aria-label="Play controls"] button`
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start', 60_000)
      await app.waitForGame('window.__game.running && window.__game.totalFrames > 60', 'the game to run with the pixel look')
      await app.shot('pixel-art-3d-game')
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
      // Off again by hand.
      await app.click('#look-pixel-art')
      await app.waitFor(`!${env}.pixels`, 'the switch to turn pixel art off')
    },
  },
  {
    name: 'Pause and change (3D): handles, Look around, a code change waits, objects the game made',
    async run(t) {
      const { app } = t
      await app.waitFor(`document.body.innerText.includes('New project')`, 'the welcome screen')
      await app.eval(`localStorage.setItem('foliage.pauseEdit.seen', '3')`)
      await app.click({ text: 'Play the Ring Runner demo' })
      await waitForEditor(t, 60_000)
      const play = `[role=group][aria-label="Play controls"] button`
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start', 60_000)
      await app.waitForGame('window.__game.running && window.__game.totalFrames > 30', 'the game to run')
      // Something the game makes while running.
      await app.gameEval(`(() => { const p = window.__game.world.findByName('Player'); const v = p.object3D.getWorldPosition(new p.object3D.position.constructor()); window.__game.spawn({ name: 'Spark', components: { mesh: { shape: 'sphere', color: '#ffcc33' } } }, { position: [v.x + 1.6, v.y + 1.4, v.z], scale: 0.6 }); return true })()`)
      await app.click({ text: 'Pause', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'paused' && ${S}.pauseEdit.store.getState().view`, 'Pause and editing to start', 10_000)
      const crate = await app.eval(`${S}.scene.getState().doc.entities.find((e) => e.name === 'Crate').id`)
      const pos = (id) => `(() => { const e = window.__game.world.getEntity(${JSON.stringify(id)}); const v = e.object3D.getWorldPosition(new e.object3D.position.constructor()); return [v.x, v.y, v.z] })()`
      const canvas = await app.eval(`(() => { const r = document.querySelector('[data-pause-edit=canvas]').getBoundingClientRect(); return [r.x, r.y] })()`)
      const screen = async (world) => {
        const p = await app.eval(`${S}.pauseEdit.screenOf(${JSON.stringify(world)})`)
        return [canvas[0] + p.x, canvas[1] + p.y]
      }
      await app.call('dev:click', { ...Object.fromEntries((await screen(await app.gameEval(pos(crate)))).map((v, i) => [i ? 'y' : 'x', v])), ms: 50 })
      await app.waitFor(`${S}.scene.getState().selection.join() === ${JSON.stringify(crate)}`, 'the click to select the crate')
      // The move handle's X arrow, dragged for real.
      const handles = await app.waitFor(`${S}.pauseEdit.handles()`, 'the handles on the crate')
      const docX = `${S}.scene.getState().doc.entities.find((e) => e.id === ${JSON.stringify(crate)}).transform.position[0]`
      const before = await app.eval(docX)
      const from = [canvas[0] + handles.x.x, canvas[1] + handles.x.y]
      const dir = [handles.x.x - handles.pivot.x, handles.x.y - handles.pivot.y]
      await app.drag(from, [from[0] + dir[0] * 2, from[1] + dir[1] * 2], 14)
      await app.waitFor(`${docX} > ${before + 0.2}`, 'the X arrow to move the crate')
      const after = await app.eval(docX)
      await app.waitForGame(`Math.abs(${pos(crate)}[0] - ${after}) < 0.02`, 'the crate to be there in the paused game')
      // The tools' keys act on the paused game's handles.
      await app.key('e')
      await app.waitFor(`${S}.editor.getState().tool === 'rotate'`, 'E to pick the rotate tool')
      await app.key('w')
      // Look around: C, the wheel, C back to the game's camera.
      await app.key('c')
      await app.waitFor(`${S}.pauseEdit.store.getState().lookAround && ${S}.pauseEdit.store.getState().view.free`, 'C to look around with the editor camera')
      await app.eval(`(() => { const c = document.querySelector('[data-pause-edit=canvas]'); const r = c.getBoundingClientRect(); c.dispatchEvent(new WheelEvent('wheel', { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, deltaY: 400, bubbles: true, cancelable: true })) })()`)
      await app.key('c')
      await app.waitFor(`!${S}.pauseEdit.store.getState().lookAround && !${S}.pauseEdit.store.getState().view.free`, 'C to go back to the game view')
      // A code change while paused does not restart the game: it offers Restart.
      const buildId = await app.eval(`${S}.play.getState().build?.id ?? 0`)
      const frames = await app.gameEval('window.__game.totalFrames')
      const code = "import { defineBehavior } from 'engine'\nexport default defineBehavior({ name: 'Wobble', description: 'Added while the game was paused.', params: {}, setup() {} })\n"
      await app.eval(`window.bridge.invoke('project:writeFile', 'behaviors/Wobble.ts', ${JSON.stringify(code)})`)
      await app.waitFor(`(${S}.play.getState().build?.id ?? 0) > ${buildId}`, 'the code to build again', 60_000)
      await app.waitFor(`${S}.pauseEdit.store.getState().pendingRestart && document.querySelector('[data-testid=pause-restart]')`, 'the "Game code changed" pill')
      expect((await app.eval(`${S}.play.getState().status`)) === 'paused', 'The game did not stay paused after a code change.')
      expect((await app.gameEval('window.__game.totalFrames')) >= frames, 'The game restarted after a code change while paused.')
      // An object the game made: its card says so.
      const spark = await app.gameEval(`window.__game.world.findByName('Spark').id`)
      await app.call('dev:click', { ...Object.fromEntries((await screen(await app.gameEval(pos(spark)))).map((v, i) => [i ? 'y' : 'x', v])), ms: 50 })
      await app.waitFor(`${S}.pauseEdit.store.getState().spawned?.name === 'Spark'`, 'the click to pick the spawned spark')
      await app.waitFor(`document.querySelector('[data-testid=pause-made]')?.textContent.toLowerCase().includes('made while playing')`, 'the inspector card of an object made while playing')
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
    },
  },
  {
    name: "Pause and click particles (3D): an object's own effect selects it, an effect the game spawned shows what played it",
    async run(t) {
      const { app } = t
      await app.waitFor(`document.body.innerText.includes('New project')`, 'the welcome screen')
      await app.eval(`localStorage.setItem('foliage.pauseEdit.seen', '3')`)
      await app.click({ text: 'Play the Ring Runner demo' })
      await waitForEditor(t, 60_000)
      // A torch object of the scene (its own effect component), beside the player.
      const torch = await app.eval(`(() => { const s = ${S}.scene.getState(); const p = s.doc.entities.find((e) => e.name === 'Player').transform.position; return s.createFromPreset('empty', { name: 'Wall torch', position: [p[0] - 1.6, p[1], p[2]], components: { effect: { effect: 'builtin:torch' } } }) })()`)
      expect(typeof torch === 'string', 'Could not add the torch object.')
      const play = `[role=group][aria-label="Play controls"] button`
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start', 60_000)
      await app.waitForGame('window.__game.running && window.__game.totalFrames > 30', 'the game to run')
      // An effect game code spawns (looping, so it is there when paused), on the player's other side.
      const fire = await app.gameEval(`(() => { const p = window.__game.world.findByName('Player'); const v = p.object3D.getWorldPosition(new p.object3D.position.constructor()); window.__game.effects.spawn('campfire', [v.x + 1.6, v.y, v.z], { loop: true }); return [v.x + 1.6, v.y, v.z] })()`)
      const frames = await app.gameEval('window.__game.totalFrames')
      await app.waitForGame(`window.__game.totalFrames > ${frames + 60}`, 'the effects to fill')
      await app.click({ text: 'Pause', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'paused' && ${S}.pauseEdit.store.getState().view`, 'Pause and editing to start', 10_000)
      const canvas = await app.eval(`(() => { const r = document.querySelector('[data-pause-edit=canvas]').getBoundingClientRect(); return [r.x, r.y] })()`)
      // Where particles are: the game asked at points around the effect, the first that hits its particles.
      const find = async (world, test) => {
        for (const dy of [0.35, 0.5, 0.25, 0.7, 0.15]) {
          for (const dx of [0, 0.08, -0.08]) {
            const p = await app.eval(`${S}.pauseEdit.screenOf(${JSON.stringify([world[0] + dx, world[1] + dy, world[2]])})`)
            if (!p) continue
            const hit = await app.eval(`${S}.pauseEdit.session.pick(${p.x}, ${p.y}, { max: 1, ui: false }).then((a) => a?.hits[0] ?? null)`)
            if (hit && (await app.eval(`(${test})(${JSON.stringify(hit)})`))) return { x: canvas[0] + p.x, y: canvas[1] + p.y }
          }
        }
        return null
      }
      // The spawned campfire's flames: made while playing, with what played it.
      const flame = await find(fire, `(h) => h.kind === 'Effect' && !h.inScene && h.effect === 'builtin:campfire'`)
      expect(flame, "No point of the paused game hits the spawned campfire's particles.")
      await app.call('dev:click', { ...flame, ms: 50 })
      await app.waitFor(`${S}.pauseEdit.store.getState().spawned?.effect === 'builtin:campfire'`, 'the click to pick the spawned effect')
      await app.waitFor(`document.querySelector('[data-testid=pause-made-effect]')?.textContent.includes('Campfire')`, 'the card of the effect the game played')
      await app.shot('spawned-effect')
      // One a behavior's setting chose (the card is set up through the store: what a Pickup's sparkle gives):
      // "Make my own from this" copies the built-in, points the setting at the copy and opens it in the workbench.
      const crate = await app.eval(`${S}.scene.getState().doc.entities.find((e) => e.name === 'Crate').id`)
      await app.eval(`(() => { const id = ${JSON.stringify(crate)}; ${S}.scene.getState().commit('Add Pickup', (doc) => ({ ...doc, entities: doc.entities.map((e) => (e.id === id ? { ...e, components: { ...e.components, behaviors: { ...(e.components.behaviors ?? {}), Pickup: {} } } } : e)) })); const st = ${S}.pauseEdit.store; st.setState({ spawned: { ...st.getState().spawned, name: 'Magic sparkle', effect: 'builtin:magic-sparkle', madeBy: { by: { entityId: id, entityName: 'Crate', behavior: 'Pickup' }, param: 'effect' } } }); return true })()`)
      await app.waitFor(`document.querySelector('[data-testid=pause-effect-own]')`, 'Make my own from this on the card')
      await app.shot('spawned-effect-setting')
      await app.click('[data-testid=pause-effect-own]')
      const setting = `${S}.scene.getState().doc.entities.find((e) => e.id === ${JSON.stringify(crate)}).components.behaviors.Pickup.effect`
      await app.waitFor(`${setting} === 'effects/my-magic-sparkle.effect.json'`, "the Pickup's effect setting to play the copy")
      await app.waitFor(`document.querySelector('[data-testid=pause-effect-made]')`, 'the note that the copy plays now')
      await app.waitFor(`${S}.shell.getState().screen === 'effect' && document.querySelector('[data-testid=workbench-title]')?.textContent === 'My magic sparkle'`, 'the copy to open in the workbench', 20_000)
      await app.shot('spawned-effect-own-workbench')
      await app.click('[data-testid=workbench-close]')
      await app.waitFor(`${S}.shell.getState().screen === 'world'`, 'back to the paused game')
      const projectDir = await app.eval(`${S}.project.getState().project.path`)
      expect(existsSync(join(projectDir, 'effects', 'my-magic-sparkle.effect.json')), 'The copy of the effect is not in the project.')
      // The torch's flame: selects the torch object.
      const torchAt = await app.eval(`${S}.scene.getState().doc.entities.find((e) => e.id === ${JSON.stringify(torch)}).transform.position`)
      const onTorch = await find(torchAt, `(h) => h.id === ${JSON.stringify(torch)} && h.effect === 'builtin:torch'`)
      expect(onTorch, "No point of the paused game hits the torch's particles.")
      await app.call('dev:click', { ...onTorch, ms: 50 })
      await app.waitFor(`${S}.scene.getState().selection.join() === ${JSON.stringify(torch)}`, 'the click on the flame to select the torch')
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
    },
  },
  {
    name: 'Effect workbench: open from the inspector, a built-in becomes my own copy on the first change, add a part with a burst, undo',
    async run(t) {
      const { app } = t
      const folder = await newProject(t, '3d')
      // An object playing the built-in campfire, selected (the quickest way: the store).
      const id = await app.eval(`${S}.scene.getState().createFromPreset('empty', { name: 'Fire', position: [0, 0, 0], components: { effect: { effect: 'builtin:campfire' } }, select: true })`)
      await app.waitFor(`document.querySelector('[data-testid=particles-open-workbench]')`, "the inspector's Open in workbench")
      await app.click('[data-testid=particles-open-workbench]')
      await app.waitFor(`${S}.shell.getState().screen === 'effect' && document.querySelector('[data-testid=workbench-title]')?.textContent === 'Campfire'`, 'the workbench to open on the campfire', 20_000)
      await app.waitFor(`document.querySelector('[data-testid=workbench-stage] canvas')?.width > 100`, 'the stage to draw')

      // Pick the smoke part and type its number per second.
      await app.click('[data-testid=workbench-parts] [data-part=smoke]')
      await app.waitFor(`document.querySelector('[data-testid=workbench-settings] h3')?.textContent === 'smoke'`, "the smoke part's settings")
      const rate = `[data-testid=workbench-settings] input[aria-label='Per second']`
      await app.click(rate)
      await app.key('a', ['control'])
      await app.type('12')
      await app.key('Enter')
      // The first change made the project's own copy, played by the object, with the value marked as set by hand.
      const copy = 'effects/my-campfire.effect.json'
      await app.waitFor(`${S}.scene.getState().doc.entities.find((e) => e.id === ${JSON.stringify(id)}).components.effect.effect === ${JSON.stringify(copy)}`, 'the object to play the copy')
      await app.waitFor(`document.querySelector('[data-testid=workbench-title]')?.textContent === 'My campfire'`, 'the workbench to show the copy')
      const file = join(folder, 'effects', 'my-campfire.effect.json')
      const read = () => JSON.parse(readFileSync(file, 'utf8'))
      await app.waitFor(`window.__foliageEffects.particles.effectFile(${JSON.stringify(copy)})?.raw?.emitters.find((e) => e.name === 'smoke')?.rate === 12`, 'smoke to come out 12 a second')
      await app.eval(`window.__foliageEffects.particles.flushEffectSaves()`)
      expect(read().emitters.find((e) => e.name === 'smoke').rate === 12, 'The file does not say 12 a second for smoke.')
      expect(read().hand?.smoke?.includes('rate'), 'The smoke rate is not marked as set by hand.')

      // Add a blank part, name it, give it a burst.
      await app.click('[data-testid=workbench-add-part]')
      await app.click({ text: 'Blank part', selector: '[role=menuitem]' })
      await app.waitFor(`document.activeElement?.getAttribute('aria-label') === 'Part name'`, 'the new part to take its name')
      await app.key('a', ['control'])
      await app.type('sparkles')
      await app.key('Enter')
      const parts = `window.__foliageEffects.particles.effectFile(${JSON.stringify(copy)})?.raw?.emitters.map((e) => e.name).join(',')`
      await app.waitFor(`${parts}?.includes('sparkles')`, 'the part to be called sparkles')
      await app.waitFor(`document.querySelector('[data-testid=workbench-settings] h3')?.textContent === 'sparkles'`, "the new part's settings")
      await app.click('[data-testid=workbench-add-burst]')
      const bursts = `JSON.stringify(window.__foliageEffects.particles.effectFile(${JSON.stringify(copy)})?.raw?.emitters.find((e) => e.name === 'sparkles')?.bursts ?? null)`
      await app.waitFor(`${bursts} === '[{"time":0,"count":10}]'`, 'the part to get a burst of 10 at the start')
      await app.shot('workbench-part')

      // Undo (Ctrl+Z, the world's history) takes the burst away again, then the rename.
      await app.eval(`document.activeElement?.blur()`)
      await app.key('z', ['control'])
      await app.waitFor(`${bursts} === 'null'`, 'undo to take the burst away')
      await app.key('z', ['control'])
      await app.waitFor(`!${parts}.includes('sparkles') && ${parts}.includes('part')`, 'undo to take the name back')

      // Hide and solo only change the stage, never the file.
      const before = await app.eval(`JSON.stringify(window.__foliageEffects.particles.effectFile(${JSON.stringify(copy)}).raw)`)
      await app.eval(`document.querySelector('[data-testid="part-solo-flames"]').click()`)
      await app.waitFor(`window.__foliageEffects.workbench.store.getState().solo === 'flames'`, 'flames to be shown alone')
      expect((await app.eval(`JSON.stringify(window.__foliageEffects.particles.effectFile(${JSON.stringify(copy)}).raw)`)) === before, 'Showing one part alone changed the effect.')

      await app.click('[data-testid=workbench-close]')
      await app.waitFor(`${S}.shell.getState().screen === 'world'`, 'Close to go back to the world')
    },
  },
  {
    name: 'My effects: save an effect with its picture in one project, use it from the picker in another, it plays; saving again asks',
    async run(t) {
      const { app } = t
      const one = await newProject(t, '2d', 'UI fx one')
      // An effect with its own picture (the quickest way: write the files).
      writeFileSync(join(one, 'coin.png'), Buffer.from(solidPng(6, 6, [255, 210, 63, 255]), 'base64'))
      const effect = { format: 'foliage.effect', version: 1, name: 'Gold burst', duration: 1, emitters: [{ name: 'coins', rate: 12, lifetime: 0.8, speed: [1, 2], size: 0.3, render: { shape: 'square', picture: { file: 'coin.png' } } }] }
      mkdirSync(join(one, 'effects'), { recursive: true })
      writeFileSync(join(one, 'effects', 'gold-burst.effect.json'), JSON.stringify(effect, null, 2))
      await app.eval(`${S}.project.getState().refreshFiles()`)
      await app.eval(`window.__foliageEffects.workbench.open('effects/gold-burst.effect.json')`)
      await app.waitFor(`document.querySelector('[data-testid=workbench-title]')?.textContent === 'Gold burst'`, 'the workbench to show the effect', 20_000)

      // Save to my effects from the workbench's My effects menu.
      await app.click('[data-testid=workbench-my-effects]')
      await app.click({ text: 'Save to my effects', selector: '[role=menuitem]' })
      const saved = `window.__foliageEffects.mine.myEffectsStore.getState().list`
      await app.waitFor(`${saved}.some((e) => e.name === 'Gold burst' && e.files === 1)`, 'the effect and its picture to be in my effects')

      // Another project: the picker offers it; picking it copies it in and places it, playing.
      const two = await newProject(t, '2d', 'UI fx two')
      expect(!existsSync(join(two, 'effects', 'gold-burst.effect.json')), 'The new project has the effect before it was used.')
      await app.eval(`window.__foliageEffects.openPicker()`)
      await app.waitFor(`document.querySelector('[data-effect="mine:gold-burst"] [data-effect-strip]')?.style.backgroundImage`, 'its moving picture in My effects', 20_000)
      await app.click('[data-effect="mine:gold-burst"]')
      const path = 'effects/gold-burst.effect.json'
      const id = await app.waitFor(`${S}.scene.getState().doc.entities.find((e) => e.components.effect?.effect === ${JSON.stringify(path)})?.id`, 'an object playing the copy in the project')
      const copy = JSON.parse(readFileSync(join(two, 'effects', 'gold-burst.effect.json'), 'utf8'))
      expect(copy.emitters[0].render.picture.file === 'effects/gold-burst/coin.png', `The copy's picture is ${copy.emitters[0].render.picture.file}.`)
      expect(existsSync(join(two, 'effects', 'gold-burst', 'coin.png')), 'The picture did not come into the project.')
      await app.waitFor(`(() => { const p = window.__foliageEffects.playing(${JSON.stringify(id)}); return p && p.alive > 0 && p.problems.length === 0 })()`, 'the effect to play with its picture')
      await app.shot('my-effects-used')

      // Saving it again under its name asks; Keep both saves a second one.
      await app.eval(`void window.__foliageEffects.mine.saveToMyEffects(${JSON.stringify(path)})`)
      await app.waitFor(`document.querySelector('[data-testid=my-effects-clash]')`, 'the question: replace or keep both')
      await app.click('[data-testid=my-effects-keep-both]')
      await app.waitFor(`${saved}.map((e) => e.name).sort().join() === 'Gold burst,Gold burst 2'`, 'both to be in my effects')
    },
  },
  {
    name: 'Effect takes: open the workbench, make takes, keep one (pinned, one undo step), pin a setting, undo',
    async run(t) {
      const { app } = t
      await newProject(t, '2d')
      await app.eval(`${S}.scene.getState().createFromPreset('empty', { name: 'Torch', position: [0, 0, 0], components: { effect: { effect: 'builtin:torch' } }, select: true })`)
      await app.waitFor(`document.querySelector('[data-testid=particles-open-workbench]')`, "the inspector's Open in workbench")
      await app.click('[data-testid=particles-open-workbench]')
      await app.waitFor(`document.querySelector('[data-testid=workbench-title]')?.textContent === 'Torch'`, 'the workbench to open on the torch', 20_000)

      // Takes: six live previews under the stage.
      await app.click('[data-testid=workbench-takes-button]')
      await app.waitFor(`document.querySelectorAll('[data-testid=takes-grid] [data-testid^=take-]').length === 6`, 'six takes')
      await app.waitFor(`[...document.querySelectorAll('[data-testid=takes-grid] canvas')].every((c) => c.width > 50)`, 'the takes to draw')
      const titles = `[...document.querySelectorAll('[data-testid=takes-grid] [data-testid^=take-]')].map((b) => b.getAttribute('aria-label')).join('|')`
      const first = await app.eval(titles)
      await app.click('[data-testid=takes-shuffle]')
      await app.waitFor(`${titles} !== ${JSON.stringify(first)}`, 'Shuffle to make new takes')

      // Keep the second take: the project's own copy plays it, what it changed is pinned (marked as set by hand).
      await app.click('[data-testid=take-1]')
      const copy = 'effects/my-torch.effect.json'
      const raw = `window.__foliageEffects.particles.effectFile(${JSON.stringify(copy)})?.raw`
      await app.waitFor(`!!${raw}?.hand`, 'the kept take to be pinned in the copy')
      await app.waitFor(`document.querySelector('[data-testid=takes-status]')?.textContent.includes('Kept take 2')`, 'the strip to say which take was kept')
      await app.shot('takes-kept')
      const kept = await app.eval(`JSON.stringify(${raw})`)

      // A pinned setting never changes in new takes: pin the flames' speed, then shuffle a few times.
      await app.eval(`window.__foliageEffects.workbench.store.getState().set({ part: 'flames' })`)
      await app.waitFor(`document.querySelector('[data-testid=pin-speed]')`, "the flames' speed pin")
      const pinnedBefore = await app.eval(`!!${raw}.hand?.flames?.includes('speed')`)
      if (!pinnedBefore) {
        await app.eval(`document.querySelector('[data-testid=pin-speed]').click()`)
        await app.waitFor(`${raw}.hand?.flames?.includes('speed')`, "the flames' speed to be pinned")
      }

      // Undo (the world's Ctrl+Z) takes the pin away, then the kept take.
      await app.eval(`document.activeElement?.blur()`)
      if (!pinnedBefore) {
        await app.key('z', ['control'])
        await app.waitFor(`JSON.stringify(${raw}) === ${JSON.stringify(kept)}`, 'undo to take the pin away')
      }
      await app.key('z', ['control'])
      await app.waitFor(`!${raw}?.hand`, 'undo to take the kept take back')
      expect((await app.eval(`JSON.stringify(${raw}.emitters.map((e) => e.name))`)) === JSON.stringify(['flames', 'core', 'sparks', 'smoke', 'glow']), 'Undo did not leave the torch as copied.')
    },
  },
  {
    name: "Effect impact in Play (3D and 2D): shake, flash and freeze; the player's Shaking and flashing setting turns shake and flash off",
    async run(t) {
      const { app } = t
      await app.waitFor(`document.body.innerText.includes('New project')`, 'the welcome screen')
      const hit = { format: 'foliage.effect', version: 1, name: 'Big hit', loop: false, duration: 0.4, emitters: [{ name: 'burst', rate: 0, lifetime: 0.3, bursts: [{ time: 0, count: 12 }] }], impact: { shake: 0.8, shakeTime: 0.5, flash: { color: '#ffffff', strength: 0.6 }, hitStop: 150 } }
      const play = `[role=group][aria-label="Play controls"] button`
      // In the game: spawn it where the camera looks, then a few frames later see what it did.
      const strike = (where) => `(async () => {
        const g = window.__game
        const frame = () => new Promise((r) => requestAnimationFrame(() => r()))
        const cam = g.camera.getWorldPosition(new g.camera.position.constructor())
        const at = ${where}
        const scaleBefore = g.time.scale
        const camPos = () => g.camera.getWorldPosition(new g.camera.position.constructor())
        g.effects.spawn('effects/hit.effect.json', at)
        let frozen = false, flash = 0, moved = 0
        for (let i = 0; i < 6; i++) {
          await frame()
          frozen ||= g.impact.frozen
          const el = document.querySelector('[data-impact-flash]')
          if (el && el.style.display !== 'none') flash = Math.max(flash, Number(el.style.opacity))
          const p = camPos()
          moved = Math.max(moved, p.distanceTo(cam))
        }
        // The freeze ends by itself and gives the game its speed back; the shake (0.5 s) is over too.
        await new Promise((r) => setTimeout(r, 750))
        await frame()
        await frame()
        return { frozen, flash, moved, scaleAfter: g.time.scale, scaleBefore, listeners: g.events.listenerCount('camera-shake') }
      })()`
      const strikeAndShake = async (where, what) => {
        // The view's own shake moves the camera only while drawing: look at it from inside a draw.
        await app.gameEval(`(() => { const g = window.__game; window.__drawShift = 0; const r = g.view.renderer; if (!r.__wrapped) { const base = r.render.bind(r); r.render = (scene, camera) => { if (camera === window.__game.camera) { const p = camera.getWorldPosition(new camera.position.constructor()); window.__drawAt ??= p.clone(); window.__drawShift = Math.max(window.__drawShift, p.distanceTo(window.__drawAt)) } return base(scene, camera) }; r.__wrapped = true } window.__drawAt = null; return true })()`)
        const r = await app.gameEval(strike(where))
        r.drawShift = await app.gameEval('window.__drawShift')
        void what
        return r
      }

      // 3D: Ring Runner (no follow camera listens to camera-shake: the view shakes by itself).
      await app.click({ text: 'Play the Ring Runner demo' })
      await waitForEditor(t, 60_000)
      await app.eval(`window.bridge.invoke('project:writeFile', 'effects/hit.effect.json', ${JSON.stringify(JSON.stringify(hit))})`)
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start', 60_000)
      await app.waitForGame('window.__game.running && window.__game.totalFrames > 30', 'the game to run')
      await app.gameEval(`window.__game.effects.warm(['effects/hit.effect.json']).then(() => true)`)
      const ahead = `(() => { const d = g.camera.getWorldDirection(new g.camera.position.constructor()); return cam.clone().addScaledVector(d, 6) })()`
      const full = await strikeAndShake(ahead, '3D')
      expect(full.frozen, `3D: the hit did not freeze the game: ${JSON.stringify(full)}`)
      expect(full.flash > 0.2, `3D: no flash over the game: ${JSON.stringify(full)}`)
      expect(full.listeners > 0 ? full.moved > 0.02 : full.drawShift > 0.02, `3D: the view did not shake: ${JSON.stringify(full)}`)
      expect(full.scaleAfter === full.scaleBefore, `3D: the game did not get its speed back after the freeze: ${JSON.stringify(full)}`)
      // The player turns shaking and flashing off (as the Settings screen does): the freeze stays, the rest goes.
      await app.gameEval(`window.__game.settings.set('shaking', 'off')`)
      const calm = await strikeAndShake(ahead, '3D off')
      expect(calm.frozen && calm.flash === 0 && calm.drawShift < 1e-6 && calm.moved < 1e-6, `3D, shaking off: ${JSON.stringify(calm)}`)
      await app.waitFor(`(JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('foliage.playSettings.v1:')) ?? 'x') ?? '{}').values ?? {}).shaking === 'off'`, 'the editor to keep the setting for Play')
      await app.shot('impact-3d')
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')

      // 2D: a new project whose camera follows a hero with FollowCamera2D (it listens to camera-shake and shakes itself).
      await newProject(t, '2d', 'UI impact 2d')
      await app.eval(`window.bridge.invoke('project:writeFile', 'effects/hit.effect.json', ${JSON.stringify(JSON.stringify(hit))})`)
      await app.eval(`${S}.scene.getState().commit('Follow camera', (doc) => ({ ...doc, entities: [...doc.entities.map((e) => (e.components.camera ? { ...e, components: { ...e.components, behaviors: { FollowCamera2D: { target: 'hero' } } } } : e)), { id: 'hero', name: 'Hero', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: {} }] }))`)
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start (2D)', 60_000)
      await app.waitForGame('window.__game.running && window.__game.totalFrames > 30', 'the 2D game to run')
      await app.gameEval(`window.__game.effects.warm(['effects/hit.effect.json']).then(() => true)`)
      const onScreen = `(() => { const p = cam.clone(); p.z = 0; return p })()`
      const flat = await app.gameEval(strike(onScreen))
      expect(flat.listeners > 0, `2D: FollowCamera2D does not listen to camera-shake: ${JSON.stringify(flat)}`)
      expect(flat.moved > 0.1 && flat.frozen && flat.flash > 0.2, `2D: the follow camera did not shake, freeze or flash: ${JSON.stringify(flat)}`)
      await app.gameEval(`window.__game.settings.set('shaking', 'off')`)
      const still = await app.gameEval(strike(onScreen))
      // Less than one art pixel (1/16 m): the camera's own pixel snapping, no shake.
      expect(still.moved < 0.05 && still.flash === 0, `2D, shaking off: the camera still shook or flashed: ${JSON.stringify(still)}`)
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
    },
  },
  {
    name: 'Pause and change things that move by themselves (3D): moved while paused, they go on from the new place after Continue',
    async run(t) {
      const { app } = t
      await app.waitFor(`document.body.innerText.includes('New project')`, 'the welcome screen')
      await app.eval(`localStorage.setItem('foliage.pauseEdit.seen', '3')`)
      await app.click({ text: 'Play the Ring Runner demo' })
      await waitForEditor(t, 60_000)
      // A behavior written the way Claude often writes one: it keeps where its object started and never heard of `edited`.
      const code = "import { defineBehavior } from 'engine'\nexport default defineBehavior({ name: 'Drifter', params: {}, setup({ entity, game }) { const center = entity.position.clone(); return { update() { entity.position.x = center.x + Math.sin(game.time.elapsed * 2) * 0.5 } } } })\n"
      await app.eval(`window.bridge.invoke('project:writeFile', 'behaviors/Drifter.ts', ${JSON.stringify(code)})`)
      await app.eval(`${S}.scene.getState().commit('Add Drifty', (doc) => ({ ...doc, entities: [...doc.entities, { id: 'drifty', name: 'Drifty', parent: null, enabled: true, transform: { position: [2, 1.5, -2], rotation: [0, 0, 0], scale: [0.6, 0.6, 0.6] }, components: { mesh: { shape: 'sphere', color: '#7fd0ff' }, behaviors: { Drifter: {} } } }] }))`)
      // And one that takes its start lazily, in its first update: nothing tells the engine it keeps it, so only the watch after Continue catches it.
      const lazy = "import { defineBehavior } from 'engine'\nexport default defineBehavior({ name: 'Hoverer', params: {}, setup({ entity, game }) { let home = null; return { update() { home ??= entity.position.clone(); entity.position.y = home.y + Math.sin(game.time.elapsed * 3) * 0.1 } } } })\n"
      await app.eval(`window.bridge.invoke('project:writeFile', 'behaviors/Hoverer.ts', ${JSON.stringify(lazy)})`)
      await app.eval(`${S}.scene.getState().commit('Add Lamp', (doc) => ({ ...doc, entities: [...doc.entities, { id: 'lazy-lamp', name: 'Lazy lamp', parent: null, enabled: true, transform: { position: [-2, 1.5, -2], rotation: [0, 0, 0], scale: [0.5, 0.5, 0.5] }, components: { mesh: { shape: 'sphere', color: '#ffd27f' }, behaviors: { Hoverer: {} } } }] }))`)
      await app.waitFor(`${S}.play.getState().behaviors.some((b) => b.name === 'Drifter') && ${S}.play.getState().behaviors.some((b) => b.name === 'Hoverer')`, 'the new behaviors to build', 60_000)
      const play = `[role=group][aria-label="Play controls"] button`
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start', 60_000)
      await app.waitForGame('window.__game.running && window.__game.totalFrames > 30', 'the game to run')
      await app.click({ text: 'Pause', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'paused' && ${S}.pauseEdit.store.getState().view`, 'Pause and editing to start', 10_000)
      const pos = (id) => `(() => { const e = window.__game.world.getEntity(${JSON.stringify(id)}); const v = e.object3D.getWorldPosition(new e.object3D.position.constructor()); return [v.x, v.y, v.z] })()`
      const doc = (id) => `${S}.scene.getState().doc.entities.find((e) => e.id === ${JSON.stringify(id)}).transform.position`
      // Drifty, raised with the move handle's Y arrow (a real drag).
      await app.eval(`${S}.scene.getState().select('drifty', 'replace')`)
      const canvas = await app.eval(`(() => { const r = document.querySelector('[data-pause-edit=canvas]').getBoundingClientRect(); return [r.x, r.y] })()`)
      const handles = await app.waitFor(`${S}.pauseEdit.handles()`, 'the handles on Drifty')
      const from = [canvas[0] + handles.y.x, canvas[1] + handles.y.y]
      const dir = [handles.y.x - handles.pivot.x, handles.y.y - handles.pivot.y]
      const savedY = (await app.eval(doc('drifty')))[1]
      await app.drag(from, [from[0] + dir[0] * 2.5, from[1] + dir[1] * 2.5], 14)
      await app.waitFor(`${doc('drifty')}[1] > ${savedY + 0.3}`, 'the Y arrow to raise Drifty')
      const raised = await app.eval(doc('drifty'))
      await app.waitFor(`document.querySelector('[data-testid=pause-saved]')?.textContent.includes('starts here now')`, 'the "Saved" note in the toolbar after the drag', 5000)
      // Ring 1 (the demo's own Collectible, which bobs), raised the inspector's way (one step).
      const ringY = (await app.eval(doc('ring-1')))[1]
      await app.eval(`${S}.scene.getState().commit('Move Ring', (d) => ({ ...d, entities: d.entities.map((e) => e.id === 'ring-1' ? { ...e, transform: { ...e.transform, position: [e.transform.position[0], ${ringY + 1.4}, e.transform.position[2]] } } : e) }))`)
      await app.waitForGame(`window.__game.world.getEntity('ring-1').position.y > ${ringY + 1}`, 'the paused game to show Ring 1 raised')
      // The lazy lamp, raised 2 m the same way.
      await app.eval(`${S}.scene.getState().commit('Move Lazy lamp', (d) => ({ ...d, entities: d.entities.map((e) => e.id === 'lazy-lamp' ? { ...e, transform: { ...e.transform, position: [-2, 3.5, -2] } } : e) }))`)
      await app.waitForGame(`window.__game.world.getEntity('lazy-lamp').position.y > 3`, 'the paused game to show the lazy lamp raised')
      // Continue: both go on moving from where they were put, never back to the old place.
      await app.click('[data-testid=pause-continue]')
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Continue')
      const frames = await app.gameEval('window.__game.totalFrames')
      await app.waitForGame(`window.__game.totalFrames > ${frames + 90}`, 'the game to run on')
      const drifty = await app.gameEval(pos('drifty'))
      expect(Math.abs(drifty[1] - raised[1]) < 0.02, `Drifty went back down after Continue (y ${drifty[1].toFixed(2)}, put at ${raised[1].toFixed(2)}).`)
      expect(Math.abs(drifty[0] - raised[0]) <= 0.55, `Drifty drifts around another place than where it was put (x ${drifty[0].toFixed(2)}, put at ${raised[0].toFixed(2)}).`)
      const ring = await app.gameEval(`window.__game.world.getEntity('ring-1').position.y`)
      expect(Math.abs(ring - (ringY + 1.4)) < 0.2, `Ring 1 dropped back after Continue (y ${ring.toFixed(2)}, put at ${(ringY + 1.4).toFixed(2)}).`)
      // The lazy lamp went back for a moment; the engine caught it, put it where it was put and restarted its behavior there.
      const lamp = await app.gameEval(pos('lazy-lamp'))
      expect(Math.abs(lamp[1] - 3.5) <= 0.12, `The lazy lamp went back down after Continue (y ${lamp[1].toFixed(2)}, put at 3.5).`)
      await app.waitFor(`document.querySelector('[data-testid=pause-run-note]')?.textContent.includes('Lazy lamp')`, 'the quiet note that its Hoverer was restarted where it was put')
      await app.shot('snap-back-note')
      const told = await app.eval(`${S}.pauseEdit.snapBacks()`)
      expect(told.length === 1 && told[0].includes('Hoverer') && told[0].includes('ignored a hand move') && told[0].includes('add edited()'), `Claude is not told about Hoverer (and only it): ${JSON.stringify(told)}`)
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
    },
  },
  {
    name: 'Pause and change the game\'s UI (2D): the owner\'s flow (click a button, size it, continue), retype, drag the card, one undo, kept after Stop',
    async run(t) {
      const { app } = t
      await app.waitFor(`document.body.innerText.includes('New project')`, 'the welcome screen')
      await app.eval(`localStorage.setItem('foliage.pauseEdit.seen', '3')`)
      // Made my own, every built-in card draws exactly the same (boxes of the card, title, buttons, hint; three looks, three sizes).
      const differences = await app.eval(`${S}.pauseEdit.compareOwn().then((d) => JSON.stringify(d))`, 60_000)
      expect(differences === '[]', `"Make this screen my own" changes how a card looks: ${differences}`)
      await app.click({ text: 'Play the Lantern Hollow demo' })
      await waitForEditor(t, 60_000)
      const play = `[role=group][aria-label="Play controls"] button`
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start', 60_000)
      const rules = `window.__game.world.getEntity('game').get('GameRules').state`
      await app.waitForGame(`${rules} === 'title' && !!document.querySelector('[data-ui-part=card] [data-ui-param=startText]')`, 'the title card')
      // The card rises in and rests at full size (it used to stay at 96%, 16 px low).
      const fullSize = `(() => { const e = document.querySelector('[data-ui-part=card]'); const m = getComputedStyle(e).transform; return m === 'none' || /^matrix\\(1, 0, 0, 1, 0, 0\\)$/.test(m) })()`
      await app.waitForGame(fullSize, 'the title card at full size')
      await app.waitForGame(`(() => { const e = document.querySelector('[data-ui-part=card]'); const r = e.getBoundingClientRect(); const k = r.x + ',' + r.y; const was = window.__cardAt; window.__cardAt = k; return was === k })()`, 'the title card to settle')
      await app.click({ text: 'Pause', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'paused' && ${S}.pauseEdit.store.getState().view`, 'Pause and editing to start', 10_000)
      const canvas = await app.eval(`(() => { const r = document.querySelector('[data-pause-edit=canvas]').getBoundingClientRect(); return [r.x, r.y] })()`)
      const box = (sel) => app.gameEval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x, r.y, r.width, r.height] })()`)
      const centerOf = async (sel) => {
        const b = await box(sel)
        return [canvas[0] + b[0] + b[2] / 2, canvas[1] + b[1] + b[3] / 2]
      }
      const startSel = '[data-ui-part=card] [data-ui-param=startText]'
      const ui = `${S}.pauseEdit.store.getState().ui`
      const gameRules = `${S}.scene.getState().doc.entities.find((e) => e.id === 'game').components.behaviors.GameRules`
      // One click on a button selects that button.
      let at = await centerOf(startSel)
      await app.call('dev:click', { x: at[0], y: at[1], ms: 50 })
      await app.waitFor(`${ui}?.param === 'startText' && !!document.querySelector('[data-testid=pause-ui-selected]')`, 'one click to select the Start button')
      // Retype: Esc goes back, Enter keeps; the editor stays (it used to go blank).
      await app.call('dev:click', { x: at[0], y: at[1], count: 2, ms: 50 })
      await app.waitFor(`!!document.querySelector('[data-testid=pause-ui-retype] input')`, 'a double-click to open the retype field')
      await app.key('Escape')
      await app.waitFor(`!document.querySelector('[data-testid=pause-ui-retype]') && !!document.querySelector('[data-pause-edit=canvas]') && !document.querySelector('[data-testid=overlay-error]')`, 'Esc to close the retype field, the editor still there')
      await app.call('dev:click', { x: at[0], y: at[1], count: 2, ms: 50 })
      await app.waitFor(`document.activeElement === document.querySelector('[data-testid=pause-ui-retype] input')`, 'the retype field again')
      await app.eval(`document.querySelector('[data-testid=pause-ui-retype] input').select()`)
      await app.type('Begin')
      await app.key('Return')
      await app.waitFor(`${gameRules}.startText === 'Begin' && !document.querySelector('[data-testid=pause-ui-retype]') && !!document.querySelector('[data-pause-edit=canvas]')`, 'Enter to keep the new words')
      await app.waitForGame(`document.querySelector(${JSON.stringify(startSel)}).textContent === 'Begin'`, 'the game to show the new words')
      // Words typed and left by Continue are kept too.
      await app.call('dev:click', { x: at[0], y: at[1], count: 2, ms: 50 })
      await app.waitFor(`document.activeElement === document.querySelector('[data-testid=pause-ui-retype] input')`, 'the retype field a third time')
      await app.eval(`document.querySelector('[data-testid=pause-ui-retype] input').select()`)
      await app.type('Go')
      await app.click('[data-testid=pause-continue]')
      await app.waitFor(`${S}.play.getState().status === 'playing' && ${gameRules}.startText === 'Go'`, 'Continue to keep the words typed')
      await app.click({ text: 'Pause', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'paused' && ${S}.pauseEdit.store.getState().view`, 'Pause again', 10_000)
      // Dragging the button's body moves the whole card (a button follows its card's layout); the card stays full size.
      const card = await box('[data-ui-part=card]')
      at = await centerOf(startSel)
      await app.drag(at, [at[0] + 90, at[1] - 60], 12)
      const style = `(${S}.scene.getState().doc.entities.find((e) => e.components.behaviors?.ScreenStyle)?.components.behaviors.ScreenStyle ?? {})`
      await app.waitFor(`${style}.cardX > 0 && ${style}.cardY > 0 && ${ui}?.part === 'card' && ${ui}?.choice === undefined`, 'the drag to move and select the card')
      await app.waitForGame(`document.querySelector('[data-ui-part=card]').getBoundingClientRect().x > ${card[0] + 40}`, 'the paused game to show the card where it was dragged')
      await app.waitForGame(fullSize, 'the card at full size after the drag')
      const moved = await box('[data-ui-part=card]')
      // The owner's flow: click the button, drag its corner smaller. The screen becomes the project's own on the way (one step).
      at = await centerOf(startSel)
      const builtInWidth = (await box(startSel))[2]
      await app.call('dev:click', { x: at[0], y: at[1], ms: 50 })
      await app.waitFor(`${ui}?.param === 'startText'`, 'a click to select the Start button again')
      const handle = await app.waitFor(`(() => { const e = document.querySelector('[data-testid=pause-ui-size]'); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`, 'the size handle')
      const steps = await app.eval(`${S}.scene.getState().past.length`)
      await app.drag(handle, [handle[0] - 40, handle[1] - 10], 10)
      await app.waitFor(`${ui}?.doc === 'ui/title.ui.json' && ${ui}?.node === 'start' && ${gameRules}.titleScreen === 'ui/title.ui.json'`, 'the first drag to make the title screen my own and keep the button selected')
      await app.waitForGame(`(() => { const e = document.querySelector('[data-ui-doc="ui/title.ui.json"] [data-ui-node=start]'); return !!e && e.getBoundingClientRect().width < ${builtInWidth - 8} })()`, 'the same drag to make the button smaller')
      await app.waitFor(`document.querySelector('[data-testid=pause-saved]')?.textContent.includes('your own')`, 'a note saying the screen was made my own')
      expect((await app.eval(`${S}.scene.getState().past.length`)) === steps + 1, 'Making it my own and sizing the button are not one undo step.')
      const projectDir = await app.eval(`${S}.project.getState().project.path`)
      const titleFile = join(projectDir, 'ui', 'title.ui.json')
      const startNode = () => JSON.parse(readFileSync(titleFile, 'utf8')).nodes[0].children.find((n) => n.id === 'buttons').children.find((n) => n.id === 'start')
      for (let i = 0; i < 40 && !(existsSync(titleFile) && startNode()?.style?.textSize < 1); i++) await app.eval('new Promise((r) => setTimeout(r, 50))')
      expect(startNode()?.style?.textSize < 1, `The Start button's size was not saved (${JSON.stringify(startNode())}).`)
      // Marked per key (style.textSize), so Claude can still change the button's other style keys.
      const handMarks = JSON.parse(readFileSync(titleFile, 'utf8')).hand
      expect(handMarks?.start?.includes('style.textSize'), `The size is not marked as set by hand (${JSON.stringify(handMarks)}).`)
      // One undo takes both back: the built-in card, the built-in button selected, no warning.
      const warningsBefore = await app.eval(`${S}.play.getState().console.filter((e) => /is not in the project/.test(e.text)).length`)
      await app.key('z', ['control'])
      await app.waitFor(`${gameRules}.titleScreen === undefined && ${ui}?.param === 'startText' && ${ui}?.doc === undefined`, 'one undo to take the file back and select the built-in button')
      await app.waitForGame(`!!document.querySelector(${JSON.stringify(startSel)})`, 'the built-in card back in the game')
      for (let i = 0; i < 20 && existsSync(titleFile); i++) await app.eval('new Promise((r) => setTimeout(r, 50))')
      // Redo brings the file and the size again.
      await app.key('y', ['control'])
      await app.waitFor(`${gameRules}.titleScreen === 'ui/title.ui.json' && ${ui}?.node === 'start'`, 'redo to bring the file back')
      await app.waitForGame(`(() => { const e = document.querySelector('[data-ui-doc="ui/title.ui.json"] [data-ui-node=start]'); return !!e && e.getBoundingClientRect().width < ${builtInWidth - 8} })()`, 'redo to bring the smaller button back')
      expect((await app.eval(`${S}.play.getState().console.filter((e) => /is not in the project/.test(e.text)).length`)) === warningsBefore, 'Undo of "Make this screen my own" warned in the Console.')
      // Its size eases to the new one: measured once it rests.
      const width = await app.waitForGame(`(() => { const w = document.querySelector('[data-ui-node=start]').getBoundingClientRect().width; const was = window.__startWas; window.__startWas = w; return was === w ? w : null })()`, 'the Start button to rest')
      await app.click('[data-testid=pause-continue]')
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Continue')
      // Stop and Play: the title screen is the file, its button still small, the card where it was dragged.
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play again', 60_000)
      await app.waitForGame(`!!document.querySelector('[data-ui-doc="ui/title.ui.json"] [data-ui-node=start]')`, 'the title screen file to show again')
      await app.waitForGame(`Math.abs(document.querySelector('[data-ui-node=start]').getBoundingClientRect().width - ${width}) < 3`, 'the Start button to keep its size after Stop')
      await app.waitForGame(`Math.abs(document.querySelector('[data-ui-node=card]').getBoundingClientRect().x - ${moved[0]}) < 40`, 'the card to keep its place after Stop')
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'the last Stop')
    },
  },
  {
    name: 'Pause and change a UI file in the game (3D): drag and size the HUD counter, kept after Stop',
    async run(t) {
      const { app } = t
      await app.waitFor(`document.body.innerText.includes('New project')`, 'the welcome screen')
      await app.eval(`localStorage.setItem('foliage.pauseEdit.seen', '3')`)
      await app.click({ text: 'Play the Ring Runner demo' })
      await waitForEditor(t, 60_000)
      const play = `[role=group][aria-label="Play controls"] button`
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start', 60_000)
      await app.waitForGame('window.__game.running && window.__game.totalFrames > 30 && !!document.querySelector(\'[data-ui-node=count]\')', 'the game and its HUD')
      await app.click({ text: 'Pause', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'paused' && ${S}.pauseEdit.store.getState().view`, 'Pause and editing to start', 10_000)
      const canvas = await app.eval(`(() => { const r = document.querySelector('[data-pause-edit=canvas]').getBoundingClientRect(); return [r.x, r.y] })()`)
      const box = (sel) => app.gameEval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x, r.y, r.width, r.height] })()`)
      const count = await box('[data-ui-node=count]')
      const before = await box('[data-ui-node=score]')
      const at = [canvas[0] + count[0] + count[2] / 2, canvas[1] + count[1] + count[3] / 2]
      // A click on the counter's words selects the whole counter (the file's top-level part).
      await app.call('dev:click', { x: at[0], y: at[1], ms: 50 })
      await app.waitFor(`${S}.pauseEdit.store.getState().ui?.node === 'score' && ${S}.pauseEdit.store.getState().ui?.label === 'Ring count'`, 'the click to select the ring counter')
      await app.waitFor(`document.querySelector('[data-testid=pause-ui-node]')?.textContent.includes('ui/hud.ui.json')`, 'the inspector card of the counter')
      await app.drag(at, [at[0] + 220, at[1] + 100], 14)
      await app.waitForGame(`document.querySelector('[data-ui-node=score]').getBoundingClientRect().x > ${before[0] + 150}`, 'the paused game to show the counter where it was dragged')
      const movedTo = await box('[data-ui-node=score]')
      // Its corner handle sizes it.
      const handle = await app.waitFor(`(() => { const e = document.querySelector('[data-testid=pause-ui-size]'); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`, 'the size handle')
      await app.drag(handle, [handle[0] + 80, handle[1] + 20], 10)
      await app.waitForGame(`document.querySelector('[data-ui-node=score]').getBoundingClientRect().width > ${before[2] * 1.2}`, 'the counter to grow')
      const sized = await box('[data-ui-node=score]')
      // Saved to the file, marked as set by hand (Claude keeps it).
      const projectDir = await app.eval(`${S}.project.getState().project.path`)
      const hudFile = join(projectDir, 'ui', 'hud.ui.json')
      const read = () => JSON.parse(readFileSync(hudFile, 'utf8'))
      for (let i = 0; i < 40 && !(read().nodes[0].place?.size > 1); i++) await app.eval('new Promise((r) => setTimeout(r, 50))')
      const saved = read()
      expect(saved.nodes[0].place.size > 1 && saved.nodes[0].place.at !== 'top-left', `The counter's place and size were not saved (${JSON.stringify(saved.nodes[0].place)}).`)
      expect(saved.hand?.score?.includes('place'), 'The place is not marked as set by hand.')
      // Undo takes the size back (one step), redo brings it again.
      await app.key('z', ['control'])
      await app.waitForGame(`Math.abs(document.querySelector('[data-ui-node=score]').getBoundingClientRect().width - ${movedTo[2]}) < 3`, 'undo to take the size back in the game')
      await app.key('y', ['control'])
      await app.waitForGame(`Math.abs(document.querySelector('[data-ui-node=score]').getBoundingClientRect().width - ${sized[2]}) < 3`, 'redo')
      // Drag to reorder: a key of the controls hint goes before the first one (a line shows where; Esc goes back; one undo step).
      const jump = await box('[data-ui-node=jump-key]')
      const first = await box('[data-ui-node=move-key]')
      const jumpAt = [canvas[0] + jump[0] + jump[2] / 2, canvas[1] + jump[1] + jump[3] / 2]
      const dropAt = [canvas[0] + first[0] + 3, jumpAt[1]]
      await app.call('dev:click', { x: jumpAt[0], y: jumpAt[1], ms: 50 })
      await app.waitFor(`${S}.pauseEdit.store.getState().ui?.node === 'controls'`, 'a click on the controls hint to select the whole row')
      await app.eval('new Promise((r) => setTimeout(r, 600))')
      await app.call('dev:click', { x: jumpAt[0], y: jumpAt[1], ms: 50 })
      await app.waitFor(`${S}.pauseEdit.store.getState().ui?.node === 'jump-key'`, 'a second click to select the jump key inside the row')
      const order = () => read().nodes.find((n) => n.id === 'controls').children.map((c) => c.id).join()
      const gameOrder = `[...document.querySelectorAll('[data-ui-node=controls] [data-ui-node]')].map((e) => e.dataset.uiNode).join()`
      // Esc while dragging: nothing changes.
      await app.drag(jumpAt, dropAt, 14, { release: false })
      await app.waitFor(`document.querySelector('[data-testid=ui-reorder-line]')`, 'the line where the key would land')
      await app.key('Escape')
      await app.waitFor(`!document.querySelector('[data-testid=ui-reorder-line]')`, 'Esc to end the drag')
      await app.drag(dropAt, dropAt, 1, { press: false })
      expect(order() === 'move-key,jump-key,sprint-key', `Esc did not leave the order as it was (${order()}).`)
      // The real drag, with a picture while it goes on.
      await app.drag(jumpAt, dropAt, 14, { release: false })
      await app.waitFor(`document.querySelector('[data-testid=ui-reorder-line]') && document.querySelector('[data-testid=ui-reorder-ghost]')`, 'the line and the dragged key')
      await app.shot('reorder-in-progress')
      await app.drag(dropAt, dropAt, 1, { press: false })
      for (let i = 0; i < 40 && order() !== 'jump-key,move-key,sprint-key'; i++) await app.eval('new Promise((r) => setTimeout(r, 50))')
      expect(order() === 'jump-key,move-key,sprint-key', `The jump key did not go first (${order()}).`)
      expect(read().hand?.['jump-key']?.includes('parent'), 'The new order is not marked as set by hand.')
      await app.waitForGame(`${gameOrder} === 'jump-key,move-key,sprint-key'`, 'the paused game to show the new order')
      await app.waitFor(`document.querySelector('[data-testid=pause-saved]')?.textContent.includes('here now')`, 'the Saved note for the new order')
      // One undo step takes it back.
      await app.key('z', ['control'])
      await app.waitForGame(`${gameOrder} === 'move-key,jump-key,sprint-key'`, 'undo to put the keys back in their order')
      await app.key('y', ['control'])
      await app.waitForGame(`${gameOrder} === 'jump-key,move-key,sprint-key'`, 'redo of the new order')
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play again', 60_000)
      await app.waitForGame(`(() => { const e = document.querySelector('[data-ui-node=score]'); if (!e) return false; const r = e.getBoundingClientRect(); return Math.abs(r.x - ${sized[0]}) < 4 && Math.abs(r.width - ${sized[2]}) < 4 })()`, 'the counter to keep its place and size after Stop')
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'the last Stop')
    },
  },
  {
    name: 'Live numbers: a speed written in a behavior\'s code, dragged in the inspector while playing, written back, undone',
    async run(t) {
      const { app } = t
      const folder = await newProject(t, '3d', 'UI Live numbers')
      // A behavior the way Claude often writes one: the speed is a number in its code, not a parameter.
      const code = [
        "import { defineBehavior } from 'engine'",
        '',
        '// How fast it slides, in meters per second.',
        'const SPEED = 2',
        'Object.assign(globalThis, { runnerStack: new Error("🌱").stack })',
        'export default defineBehavior({',
        "  name: 'Runner',",
        "  description: 'Slides along X at a speed written in its code.',",
        '  params: {},',
        '  setup({ entity }) {',
        '    return {',
        '      update(dt) {',
        '        entity.position.x += SPEED * dt',
        '      },',
        '    }',
        '  },',
        '})',
        '',
      ].join('\n')
      await app.eval(`window.bridge.invoke('project:writeFile', 'behaviors/Runner.ts', ${JSON.stringify(code)})`)
      await app.eval(`${S}.scene.getState().commit('Add Runner', (doc) => ({ ...doc, entities: [...doc.entities, { id: 'runner', name: 'Runner', parent: null, enabled: true, transform: { position: [0, 0.5, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { mesh: { shape: 'box', color: '#e8a33d' }, behaviors: { Runner: {} } } }] }))`)
      await app.waitFor(`${S}.play.getState().behaviors.some((b) => b.name === 'Runner')`, 'the new behavior to build', 60_000)
      await app.eval(`${S}.scene.getState().select('runner', 'replace')`)
      // The inspector's Runner card lists the number in its code, as a setting.
      const row = '[data-live-number="behaviors/Runner.ts#SPEED@n0"]'
      await app.waitFor(`document.querySelector('[data-testid=code-numbers] ${row}')`, 'the card\'s "Numbers in its code" row for Speed', 20_000)
      expect((await app.eval(`document.querySelector('${row} label')?.textContent`)) === 'Speed', 'The value in the code is not called "Speed".')
      // A narrow inspector shows numbers alone (as for settings); widened by its edge, the slider shows.
      const edge = await app.eval(`(() => { const r = document.querySelector('.dock-sep[data-reset="inspector"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`)
      await app.drag(edge, [edge[0] - 180, edge[1]], 10)
      await app.waitFor(`(() => { const el = document.querySelector('${row} [role=slider]'); return el && el.getBoundingClientRect().width > 0 })()`, 'the slider to show in the wider inspector')

      const play = `[role=group][aria-label="Play controls"] button`
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start', 60_000)
      await app.waitForGame('window.__game.running && window.__game.totalFrames > 20', 'the game to run')
      // Decode the retained map on demand. A live literal above the frame
      // was rewritten by the bundler, but the stack must use the original file.
      const stack = await app.gameEval('window.runnerStack')
      const [mapped] = await app.eval(`window.bridge.invoke('game:mapStacks', ${S}.play.getState().build.id, [${JSON.stringify(stack)}])`)
      expect(mapped.location?.file === 'behaviors/Runner.ts' && mapped.location.line === 5, 'Wrong source location: ' + mapped.stack)
      // A mark on this run of the game: a restart would lose it.
      await app.gameEval('(window.__liveRun = 1, true)')
      const x = `window.__game.world.getEntity('runner').position.x`
      const speed = async () => {
        const a = await app.gameEval(`[${x}, window.__game.clock.elapsed]`)
        const frames = await app.gameEval('window.__game.totalFrames')
        await app.waitForGame(`window.__game.totalFrames > ${frames + 40}`, '40 frames')
        const b = await app.gameEval(`[${x}, window.__game.clock.elapsed]`)
        return (b[0] - a[0]) / (b[1] - a[1])
      }
      const before = await speed()
      expect(Math.abs(before - 2) < 0.2, `The runner moves at ${before.toFixed(2)} m/s, not 2.`)

      // A real drag of the row's slider (0 to 10 for a 2), to the right.
      const track = await app.eval(`(() => { let el = document.querySelector('${row} [role=slider]'); while (el && el.getBoundingClientRect().width < 60) el = el.parentElement; const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height] })()`)
      const startX = track[0] + track[2] * 0.2
      await app.drag([startX, track[1] + track[3] / 2], [track[0] + track[2] * 0.8, track[1] + track[3] / 2], 12)
      // Released: the literal is written into the file, and nothing else changed.
      const file = join(folder, 'behaviors', 'Runner.ts')
      await app.waitFor(`${S}.live.getState().past.length === 1`, 'the change to be written (one undo step)', 10_000)
      const written = readFileSync(file, 'utf8')
      const value = Number(/const SPEED = ([\d.]+)/.exec(written)?.[1])
      expect(value > 6 && value < 9.5, `The file has SPEED ${value} after dragging to about 8.`)
      expect(written === code.replace('const SPEED = 2', `const SPEED = ${/const SPEED = ([\d.]+)/.exec(written)[1]}`), 'Writing the value changed more of the file than the number.')
      // The game took it at once, and the rebuild that follows the write did not restart it.
      const builds = await app.eval(`${S}.play.getState().build?.id`)
      await app.waitFor(`${S}.play.getState().build?.id > ${builds} && ${S}.play.getState().buildStatus === 'ok'`, 'the rebuild after the write', 20_000)
      const after = await speed()
      expect(Math.abs(after - value) < value * 0.1, `After the drag the runner moves at ${after.toFixed(2)} m/s, not ${value}.`)
      expect(await app.gameEval('window.__liveRun === 1'), 'The game restarted after the value was written.')

      // Undo (Ctrl+Z) writes the old number back and the running game goes back to it.
      await app.eval(`document.activeElement?.blur()`)
      await app.key('z', ['control'])
      await app.waitFor(`${S}.live.getState().past.length === 0 && ${S}.live.getState().future.length === 1`, 'the undo', 10_000)
      await app.waitFor(`${S}.live.getState().scans['behaviors/Runner.ts']?.numbers.find((n) => n.label === 'Speed')?.value === 2`, 'the file to have SPEED 2 again', 10_000)
      expect(readFileSync(file, 'utf8') === code, 'Undo did not put the file back exactly as it was.')
      const undone = await speed()
      expect(Math.abs(undone - 2) < 0.2, `After undo the runner moves at ${undone.toFixed(2)} m/s, not 2.`)
      expect(await app.gameEval('window.__liveRun === 1'), 'The game restarted after the undo.')
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
    },
  },
  {
    name: 'Tile map settings in the paused game: water color typed, Claude\'s settings op, living water off and undo, tiles painted, all shown at once and kept after Stop',
    async run(t) {
      const { app } = t
      const folder = await newProject(t, '2d', 'UI Pond')
      // Setup: a meadow with a pond (as Add › Tile map makes it), made the quickest way.
      const made = await app.eval(`window.__foliageTilemap.actions.createTilemap({ start: 'meadow', size: [48, 36], seed: 7, select: false }).then((r) => ({ id: r.id, file: r.file }))`, 90_000)
      const file = JSON.stringify(made.file)
      const map = `window.__foliageTilemap.store.tilemapStore.getState().maps[${file}]`
      // The meadow's plants the dressing placed sway like its plant tiles (bottom anchor); rocks stand still.
      const sprites = (name) => `${S}.scene.getState().doc.entities.filter((e) => /^${name}( [0-9]+)?$/.test(e.name)).map((e) => e.components.sprite)`
      const plants = await app.eval(`[...${sprites('Tall grass')}, ...${sprites('(Red|Blue|Yellow) flowers')}, ...${sprites('Bush')}].map((s) => s?.sway?.anchor ?? null)`)
      expect(plants.length > 3 && plants.every((a) => a === 'bottom'), `The meadow's placed plants do not all sway (${JSON.stringify(plants)}).`)
      expect(await app.eval(`${sprites('Log')}.every((s) => !s.sway)`), 'A placed log sways.')
      const gameMap = `window.__game.tilemaps.get(${file})`
      // Where the pond is (world point of its middle), to look at it.
      const pond = await app.eval(`(() => { const m = ${map}; const k = m.doc.terrains.findIndex((t) => t.id === 'water') + 1; let sx = 0, sy = 0, n = 0; for (let l = 0; l < m.doc.layers.length; l++) for (let y = 0; y < m.data.height; y++) for (let x = 0; x < m.data.width; x++) if (m.data.get(l, x, y) === k) { sx += x; sy += y; n++ } const e = ${S}.scene.getState().doc.entities.find((q) => q.id === ${JSON.stringify(made.id)}); const p = e.transform.position; return n ? { x: p[0] + sx / n + 0.5, y: p[1] - sy / n - 0.5, cx: Math.round(sx / n), cy: Math.round(sy / n), n } : null })()`)
      expect(pond, 'The meadow has no pond.')
      const play = `[role=group][aria-label="Play controls"] button`
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start', 60_000)
      await app.waitForGame(`${gameMap}?.doc.water`, 'the game to load the map with living water')
      // The hero goes to the pond's shore (the camera follows), so the pond is in the picture.
      await app.gameEval(`(() => { const w = window.__game.world; const hero = [...w.findByBehavior('TopDownCharacter'), ...w.findByBehavior('PlatformerCharacter')][0]; if (hero) hero.position.set(${pond.x}, ${pond.y - 3}, hero.position.z); const cam = w.list.find((e) => e.components?.camera); if (cam && !w.findByBehavior('FollowCamera2D').length) cam.position.set(${pond.x}, ${pond.y}, cam.position.z); return true })()`)
      const walked = await app.gameEval('window.__game.totalFrames')
      await app.waitForGame(`window.__game.totalFrames > ${walked + 30}`, 'the camera to reach the pond')
      await app.click({ text: 'Pause', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'paused'`, 'Pause', 10_000)
      const first = await app.eval(`document.querySelector('[data-testid=pause-first-ok]') ? true : false`)
      if (first) await app.click('[data-testid=pause-first-ok]')
      await app.eval(`${S}.scene.getState().select(${JSON.stringify(made.id)}, 'replace')`)
      await app.waitFor(`document.querySelector('[data-testid=tilemap-living-water]')`, 'the inspector to show the map\'s water')
      await app.shot('paused-before')
      const frames = () => app.gameEval('window.__game.view.renderer.info.render.frame')
      const time = await app.gameEval('window.__game.clock.elapsed')

      // By hand: the water's color, typed into the inspector. The paused game takes it and draws again.
      let drawn = await frames()
      await app.fill('input[aria-label="Water color hex"]', 'ff3355')
      await app.key('Enter')
      await app.waitFor(`${map}.doc.water?.color === '#ff3355'`, 'the typed color to change the map')
      await app.waitForGame(`${gameMap}.doc.water?.color === '#ff3355'`, 'the paused game to take the water color')
      await app.waitForGame(`window.__game.view.renderer.info.render.frame > ${drawn}`, 'the paused frame to be drawn again')
      await app.shot('water-color')

      // Claude's settings op while paused: merged with the hand-set color, plants sway more; tiles painted on the shore.
      drawn = await frames()
      const shore = [pond.cx - 1, pond.cy + 6]
      const r = await app.call('tool:tilemap_edit', { map: made.id, ops: [{ op: 'settings', water: { waves: 0.8 }, sway: { amount: 2 } }, { op: 'fill', terrain: 'sand', rect: [shore[0], shore[1], 3, 2] }] })
      expect(!r?.isError, `tilemap_edit failed: ${r?.text}`)
      await app.waitForGame(`${gameMap}.doc.water?.waves === 0.8 && ${gameMap}.doc.water?.color === '#ff3355' && ${gameMap}.doc.sway?.amount === 2`, 'the paused game to take Claude\'s settings with the hand-set color')
      const cell = `((m) => { const k = m.doc.terrains.findIndex((t) => t.id === 'sand') + 1; for (let l = 0; l < m.doc.layers.length; l++) if (m.data.get(l, ${shore[0] + 1}, ${shore[1]}) === k) return true; return false })`
      await app.waitFor(`${cell}(${map})`, 'the sand to be painted in the editor')
      await app.waitForGame(`${cell}(${gameMap})`, 'the paused game to show the painted sand')
      await app.waitForGame(`window.__game.view.renderer.info.render.frame > ${drawn}`, 'the paused frame to be drawn again')

      // By hand: Living water off, then undo brings it back with both values.
      drawn = await frames()
      await app.click('[data-testid=tilemap-living-water]')
      await app.waitForGame(`${gameMap}.doc.water === undefined`, 'the paused game to show plain water')
      await app.waitForGame(`window.__game.view.renderer.info.render.frame > ${drawn}`, 'the paused frame to be drawn again')
      await app.shot('plain-water')
      await app.eval(`document.activeElement?.blur()`)
      await app.key('z', ['control'])
      await app.waitForGame(`${gameMap}.doc.water?.color === '#ff3355' && ${gameMap}.doc.water?.waves === 0.8`, 'undo to bring the living water back in the paused game')
      expect((await app.gameEval('window.__game.clock.elapsed')) === time, 'Game time ran while paused.')

      // Kept after Stop: the map file has what was set.
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
      await app.waitFor(`!Object.keys(window.__foliageTilemap.store.tilemapStore.getState().unsaved).length`, 'the map to save', 30_000)
      const saved = JSON.parse(readFileSync(join(folder, made.file), 'utf8'))
      expect(saved.water?.color === '#ff3355' && saved.water?.waves === 0.8, `The map file's water is ${JSON.stringify(saved.water)}.`)
      expect(saved.sway?.amount === 2, `The map file's sway is ${JSON.stringify(saved.sway)}.`)
      const sceneText = readFileSync(join(folder, 'scenes', 'main.scene.json'), 'utf8')
      expect(sceneText.includes('"sprite.sway"'), "The placed plants' sway was not saved with the scene.")
      // Played again: the game starts with them.
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play again', 60_000)
      await app.waitForGame(`${gameMap}?.doc.water?.color === '#ff3355' && ${cell}(${gameMap})`, 'the next play to start with the changes')
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'the last Stop')
      // Dungeon rooms: the pillars, crates and barrels it places block 2D light at their base.
      await app.eval(`window.__foliageTilemap.actions.createTilemap({ start: 'dungeon', size: [48, 48], seed: 3, select: false }).then(() => true)`, 90_000)
      const props = await app.eval(`[...${sprites('Pillar')}, ...${sprites('Crate')}, ...${sprites('Barrel')}].map((s) => s?.occluder?.shape ?? null)`)
      expect(props.length > 0 && props.every((shape) => shape === 'box'), `The dungeon's placed props do not all block light (${JSON.stringify(props)}).`)
      expect(await app.eval(`${sprites('Bones')}.every((s) => !s.occluder) && ${sprites('Wall torch')}.every((s) => !s.occluder)`), 'Bones or torches block light.')
    },
  },
  {
    name: 'Duplicate and Duplicate as unique: a reusable tree both ways, each original changed, undo takes the files too',
    async run(t) {
      const { app } = t
      const folder = await newProject(t, '3d', 'UI duplicate 3d')
      const onDisk = (path) => existsSync(join(folder, ...path.split('/')))
      const until = async (check, what) => {
        for (const end = Date.now() + 15_000; !check(); await new Promise((r) => setTimeout(r, 100))) expect(Date.now() < end, `Timed out waiting for ${what}.`)
      }
      const byName = (name) => `${S}.scene.getState().doc.entities.find((e) => e.name === ${JSON.stringify(name)})`
      const color = (name) => `${byName(name)}?.components.mesh?.color`
      const tree = await app.eval(`${S}.scene.getState().createFromPreset('box', { name: 'Tree', position: [0, 0.5, 0], select: true })`)
      await app.eval(`window.__foliageWorld.actions.saveAsReusable(${JSON.stringify(tree)})`)
      await app.waitFor(`document.querySelector('[role=tree]')?.textContent.includes('Tree')`, 'the tree in the Objects panel')

      // Right click in the world: both ways are offered, each with a line saying what happens later.
      const middle = await app.eval(`(() => { const r = document.querySelector('[data-testid=viewport]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 + 10 } })()`)
      await app.call('dev:click', { ...middle, button: 'right', ms: 50 })
      const rows = await app.waitFor(`(() => { const of = (id) => document.querySelector('[data-testid="menu-' + id + '"]')?.textContent; return of('edit.duplicate') && of('edit.duplicateUnique') && [of('edit.duplicate'), of('edit.duplicateUnique')] })()`, 'both Duplicate rows in the menu')
      expect(/both change/.test(rows[0]) && /stays the same/.test(rows[1]), `The menu does not say what differs: ${rows.join(' | ')}`)
      await app.shot('menu')
      await app.click('[data-testid="menu-edit.duplicate"]')
      await app.waitFor(byName('Tree 2'), 'Duplicate to add Tree 2')
      expect((await app.eval(`${byName('Tree 2')}.components.copyOf.file`)) === 'assets/objects/tree.object.json', 'Duplicate did not stay linked to the original.')
      await settleFocus(app)
      await app.key('d', ['control', 'shift'])
      await app.waitFor(byName('Tree 3'), 'Duplicate as unique to add Tree 3')
      const own = 'assets/objects/tree-3.object.json'
      expect((await app.eval(`${byName('Tree 3')}.components.copyOf.file`)) === own && onDisk(own), 'The unique tree has no original of its own.')
      expect((await app.eval(`${S}.scene.getState().selection[0] === ${byName('Tree 3')}.id`)), 'The unique tree is not selected.')
      await app.waitFor(`document.querySelector('section[aria-label="Notifications"]')?.textContent.includes('Made “Tree 3”')`, 'the message saying what was made')
      await app.shot('made')

      // One undo takes the object and its file; redo brings both back.
      await app.key('z', ['control'])
      await app.waitFor(`!${byName('Tree 3')} && ${byName('Tree 2')}`, 'undo to take the unique tree away')
      await until(() => !onDisk(own), 'undo to take its file away')
      await app.key('z', ['control', 'shift'])
      await until(() => onDisk(own), 'redo to bring its file back')
      await app.waitFor(`${color('Tree 3')}`, 'redo to bring the unique tree back')

      // Changing the original: the linked one follows, the unique one does not. And the other way round.
      const paintOriginal = async (file, value) => {
        await app.eval(`window.__foliageWorld.actions.editOriginal(${JSON.stringify(file)})`)
        await app.waitFor(`${S}.scene.getState().path === ${JSON.stringify(file)}`, 'the original to open')
        await app.eval(`(() => { const s = ${S}.scene.getState(); const e = s.doc.entities.find((x) => x.components.mesh); s.patchEntity(e.id, { components: { mesh: { ...e.components.mesh, color: ${JSON.stringify(value)} } } }, 'Color') })()`)
        await app.eval(`window.__foliageWorld.actions.finishEditingOriginal()`)
        await app.waitFor(byName('Tree 2'), 'the scene to be back')
      }
      const plain = await app.eval(color('Tree'))
      await paintOriginal('assets/objects/tree.object.json', '#22aa33')
      await app.waitFor(`${color('Tree')} === '#22aa33' && ${color('Tree 2')} === '#22aa33'`, 'the linked trees to follow the original')
      expect((await app.eval(color('Tree 3'))) === plain, 'Changing the original changed the unique tree.')
      await paintOriginal(own, '#88ccff')
      await app.waitFor(`${color('Tree 3')} === '#88ccff'`, 'the unique tree to follow its own original')
      expect((await app.eval(`${color('Tree')} === '#22aa33' && ${color('Tree 2')} === '#22aa33'`)), 'Changing the unique tree changed the others.')

      // Something that shares nothing has one Duplicate: there is nothing to choose.
      await app.eval(`${S}.scene.getState().createFromPreset('sphere', { name: 'Ball', position: [3, 0.5, 0], select: true })`)
      await app.click({ text: 'Edit', selector: 'button' })
      await app.waitFor(`document.querySelector('[data-testid="menu-edit.duplicate"]') && !document.querySelector('[data-testid="menu-edit.duplicateUnique"]')`, 'plain Duplicate alone for a plain Shape')
      await app.key('Escape')
    },
  },
  {
    name: 'The loading box shows real progress until the world is there; the inspector says which asset an object uses and who shares it',
    async run(t) {
      const { app } = t
      // Every word the box says, from the click on.
      await app.eval(`(() => { window.__box = []; const look = () => { const b = document.querySelector('[data-testid=project-loading]'); const v = b ? Number(b.querySelector('[role=progressbar]').getAttribute('aria-valuenow')) : null; if (window.__box.at(-1) !== v) window.__box.push(v); requestAnimationFrame(look) }; look() })()`)
      await app.click({ text: 'Play the Lantern Hollow demo' })
      await waitForEditor(t, 60_000)
      const box = (await app.eval('window.__box')).filter((v) => v !== null)
      expect(box.length >= 3 && box.at(-1) === 100, `The loading box went through ${JSON.stringify(box)}.`)
      expect(box.every((v, i) => !i || v >= box[i - 1]), `The progress went back: ${JSON.stringify(box)}.`)

      await newProject(t, '3d')
      const bar = `document.querySelector('[data-testid=asset-bar]')?.innerText ?? ''`
      const pick = (...names) => app.eval(`${S}.scene.getState().select(${S}.scene.getState().doc.entities.filter((e) => ${JSON.stringify(names)}.includes(e.name)).map((e) => e.id))`)
      await app.eval(`${S}.scene.getState().createFromPreset('cone', { name: 'Pine', position: [0, 0.5, 0], select: true })`)
      await app.call('editor.run', { id: 'world.saveReusable', args: { name: 'Pine' } })
      await app.waitFor(`/Nothing else in this scene uses it/.test(${bar})`, 'the pine to be alone with its asset')
      await app.call('editor.run', { id: 'edit.duplicate' })
      await app.waitFor(`/Shared with 1 other/.test(${bar})`, 'the second pine to share it')
      await app.call('editor.run', { id: 'edit.duplicateUnique', args: { name: 'Ice pine' } }, 30_000)
      await app.waitFor(`/Ice pine/.test(${bar}) && /Nothing else in this scene uses it/.test(${bar})`, 'the unique one to have an asset of its own')
      await pick('Pine', 'Ice pine')
      await app.waitFor(`/Different assets: .*Pine.*leaves the others alone/.test(document.querySelector('[data-testid=asset-compared]')?.innerText ?? '')`, 'both together to say they differ')
      await pick('Ice pine')
      await app.click(`[data-testid=asset-bar] button[aria-label='Show in Assets']`)
      await app.waitFor(`document.querySelector('[role=option][aria-selected=true][data-path="assets/objects/ice-pine.object.json"]')`, 'the asset to be selected in Assets')
    },
  },
  {
    name: 'Duplicate in Assets (2D): pixel art with its exports, named and painted, the original untouched; undo; Claude makes a variant in one call; while paused',
    async run(t) {
      const { app } = t
      const folder = await newProject(t, '2d', 'UI duplicate 2d')
      const at = (path) => join(folder, ...path.split('/'))
      const bytes = (path) => readFileSync(at(path)).toString('base64')
      mkdirSync(at('art'), { recursive: true })
      writeFileSync(at('art/source.png'), Buffer.from(solidPng(16, 16, [90, 60, 140, 255]), 'base64'))
      const made = await app.call('tool:pixel_create', { source: 'art/source.png', path: 'art/bat.pixel.json' })
      expect(!made?.isError, `pixel_create failed: ${made?.text}`)
      await app.waitFor(`!window.__foliagePixelStudio.pixel.file('art/bat.pixel.json')?.dirty`, 'the bat to save', 30_000)
      const exports = ['art/bat.pixel.json', 'art/bat.png', 'art/bat.sprite.json']
      for (const path of exports) expect(existsSync(at(path)), `${path} was not exported.`)
      const before = exports.map(bytes)
      const sprite = await app.eval(`${S}.scene.getState().createFromPreset('sprite', { name: 'Bat', position: [0, 0, 0], components: { sprite: { image: 'art/bat.sprite.json' } }, select: true })`)

      // Ctrl+D with a file selected in Assets duplicates the file, not the object selected in the world.
      await app.eval(`${S}.editor.getState().showBottomTab('assets')`)
      // Where the folder stands once the panel has slid open.
      await app.doubleClick('[role=listbox] [data-path="art"]')
      await app.click('[data-path="art/bat.pixel.json"]')
      const objects = await app.eval(entityCount)
      await app.key('d', ['control'])
      await app.waitFor(`document.activeElement?.getAttribute('data-testid') === 'asset-name' && document.activeElement.value === 'bat-2'`, 'the copy, its name open for typing')
      await app.shot('naming')
      await app.type('ice bat')
      await app.key('Enter')
      await app.waitFor(`document.querySelector('[data-path="art/ice bat.pixel.json"][aria-selected=true]')`, 'the named copy to be selected')
      for (const path of ['art/ice bat.pixel.json', 'art/ice bat.png', 'art/ice bat.sprite.json']) expect(existsSync(at(path)), `${path} was not made.`)
      expect(!existsSync(at('art/bat-2.pixel.json')) && !existsSync(at('art/bat-2.png')), 'The copy is still there under its first name.')
      expect((await app.eval(entityCount)) === objects, 'Ctrl+D in Assets duplicated the object in the world.')

      // Painting the copy changes its files only.
      await app.call('tool:editor_command', { id: 'file.open', args: { path: 'art/ice bat.pixel.json' } })
      const file = `window.__foliagePixelStudio.pixel.file('art/ice bat.pixel.json')`
      await app.waitFor(`${S}.shell.getState().screen === 'pixel' && ${file}?.loaded && ${file}.doc`, 'the copy to open in Pixel Studio', 30_000)
      const copyBefore = bytes('art/ice bat.pixel.json')
      await app.click(`button[aria-label^='Eraser']`)
      const canvas = await app.waitFor(`(() => { const c = [...document.querySelectorAll('canvas.touch-none')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]; if (!c) return null; const r = c.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`, 'the canvas')
      await app.drag([canvas.x - 60, canvas.y], [canvas.x + 60, canvas.y + 10], 12)
      await app.waitFor(`${file}.past.length === 1 && !${file}.dirty`, 'the stroke to be saved', 30_000)
      expect(bytes('art/ice bat.pixel.json') !== copyBefore, 'The stroke did not reach the copy.')
      expect(exports.map(bytes).join() === before.join(), 'Painting the copy changed the original bat.')
      await app.eval(`document.activeElement?.blur()`)
      await app.key('z', ['control'])
      await app.waitFor(`${file}.past.length === 0`, 'undo in Pixel Studio')
      await app.eval(`${S}.shell.getState().setScreen('world')`)

      // The message's Undo takes a duplicate's files away.
      await app.click('[data-path="art/bat.pixel.json"]')
      await app.key('d', ['control'])
      await app.waitFor(`document.activeElement?.getAttribute('data-testid') === 'asset-name'`, 'another copy')
      await app.key('Escape')
      await app.click({ text: 'Undo', selector: 'section[aria-label="Notifications"] button' })
      await app.waitFor(`!document.querySelector('[data-path="art/bat-2.pixel.json"]')`, 'the copy to go from Assets')
      expect(!existsSync(at('art/bat-2.pixel.json')) && !existsSync(at('art/bat-2.png')), 'Undo left files of the copy.')

      // Claude: "a bat like this one, but icy" is one call, answered with the new object and its files.
      const answer = await app.call('tool:editor_command', { id: 'edit.duplicateUnique', args: { id: sprite, name: 'Frost bat' } })
      expect(!answer?.isError, `edit.duplicateUnique failed: ${answer?.text}`)
      expect(/Made: object \S+ "Frost bat"; files .*art\/frost-bat\.pixel\.json/.test(answer.text), `Claude is not told what was made: ${answer.text}`)
      const image = await app.eval(`${S}.scene.getState().doc.entities.find((e) => e.name === 'Frost bat')?.components.sprite.image`)
      expect(image === 'art/frost-bat.sprite.json', `The variant shows ${image}.`)
      const asset = await app.call('tool:editor_command', { id: 'assets.duplicate', args: { path: 'scenes/main.scene.json', name: 'Level 2' } })
      expect(!asset?.isError && existsSync(at('scenes/level-2.scene.json')), `assets.duplicate failed: ${asset?.text}`)
      expect(exports.map(bytes).join() === before.join(), 'A variant changed the original bat.')

      // The paused game: the unique copy appears in it at once, beside the original.
      const play = `[role=group][aria-label="Play controls"] button`
      await app.click({ text: 'Play', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start', 60_000)
      await app.key('F6')
      await app.waitFor(`${S}.play.getState().status === 'paused' && ${S}.pauseEdit.store.getState().view`, 'the game to pause', 15_000)
      await app.eval(`${S}.scene.getState().select(${JSON.stringify(sprite)}, 'replace')`)
      await app.waitFor(`${S}.pauseEdit.store.getState().poses[${JSON.stringify(sprite)}]`, 'the bat\'s place in the game')
      await app.eval(`document.activeElement?.blur()`)
      await app.key('d', ['control', 'shift'])
      const copy = await app.waitFor(`(() => { const e = ${S}.scene.getState().doc.entities.find((x) => x.name === 'Bat 2'); return e && { id: e.id, x: e.transform.position[0], image: e.components.sprite.image } })()`, 'the unique copy made while paused')
      expect(copy.image === 'art/bat-2.sprite.json' && copy.x > 0, `The copy made while paused is ${JSON.stringify(copy)}.`)
      await app.waitForGame(`window.__game.world.getEntity(${JSON.stringify(copy.id)})`, 'the paused game to have the copy')
      await app.waitFor(`${S}.pauseEdit.store.getState().poses[${JSON.stringify(copy.id)}]`, 'the editor to know where the copy is in the game')
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
    },
  },
  {
    name: 'Experiments: Claude works in a hidden copy while the game stays open, switch back and forth',
    timeoutMs: 240_000,
    async run(t) {
      const { app } = t
      const A = `${S}.agent.getState()`
      const X = `${S}.experiments`
      const folder = await newProject(t, '2d', 'Lantern test')
      const sceneFile = join(folder, 'scenes', 'main.scene.json')
      await app.waitFor(`${S}.scene.getState().doc === ${S}.scene.getState().savedDoc`, 'the scene to be saved')
      // The conversation goes into an experiment (the store call "Move to an experiment" makes).
      const made = await app.eval(`${X}.api.moveToExperiment(${A}.activeThreadId, 'Night version', []).then((e) => e && { id: e.id, dir: e.dir })`, 60_000)
      expect(made?.dir, 'No experiment was made.')
      const copyScene = join(made.dir, 'scenes', 'main.scene.json')
      expect(existsSync(copyScene), 'The copy has no main scene.')
      // A reply in the experiment: its engine call goes to a hidden editor of the copy.
      const reply = await app.call('dev:scriptedChat', { text: 'Add a moon', calls: [['scene.createEntity', { preset: 'box', name: 'Moon', transform: { position: [1, 2, 0] } }]] }, 180_000)
      expect(reply?.outcome === 'completed', `The reply in the experiment did not complete: ${JSON.stringify(reply?.results ?? reply?.error)}`)
      for (const until = Date.now() + 30_000; !readFileSync(copyScene, 'utf8').includes('Moon'); ) {
        expect(Date.now() < until, 'The moon never reached the copy.')
        await new Promise((r) => setTimeout(r, 200))
      }
      expect(!readFileSync(sceneFile, 'utf8').includes('Moon'), 'The moon reached the game itself.')
      expect(!(await app.eval(`${S}.scene.getState().doc.entities.some((e) => e.name === 'Moon')`)), 'The window shows the moon in the game.')
      const hosts = await app.eval(`window.bridge.invoke('experiments:hosts')`)
      expect(hosts.length === 1, `Expected one hidden editor, found ${JSON.stringify(hosts)}`)
      // Switch to the experiment and back.
      await app.eval(`${X}.api.viewExperiment(${JSON.stringify(made.id)})`, 60_000)
      await waitForEditor(t)
      await app.waitFor(`${S}.scene.getState().doc.entities.some((e) => e.name === 'Moon')`, 'the moon in view')
      await app.eval(`${X}.api.viewExperiment(null)`, 60_000)
      await waitForEditor(t)
      await app.waitFor(`!${S}.scene.getState().doc.entities.some((e) => e.name === 'Moon')`, 'the game without the moon')
    },
  },
  {
    name: 'Experiments: try separately from the message box, the game edited meanwhile, bring in only some parts with a clash marked, undo, kept after a restart, throw away',
    timeoutMs: 300_000,
    async run(t) {
      const { app } = t
      const A = `${S}.agent.getState()`
      const X = `${S}.experiments.getState()`
      const folder = await newProject(t, '2d', 'Night test')
      const sceneFile = join(folder, 'scenes', 'main.scene.json')
      const lamp = await app.eval(`${S}.scene.getState().createFromPreset('box', { name: 'Lamp', position: [2, 1, 0] })`)
      await untilFile(sceneFile, (text) => entityNames(text).includes('Lamp'), 'the lamp to be saved')

      // Try separately: the switch by the message box, then Send (Claude's reply is scripted).
      await app.click(`[data-agent-panel] textarea`)
      await app.type('Make a night version of the whole game')
      await app.click(`[data-testid=try-separately]`)
      await app.waitFor(`document.querySelector('[data-testid=try-separately]').getAttribute('aria-pressed') === 'true'`, 'Try separately to be on')
      await settledShot(app, '1-try-separately')
      await app.call('dev:scriptNext', { calls: [
        ['scene.createEntity', { preset: 'sphere', name: 'Moon', transform: { position: [0, 6, 0] } }],
        ['scene.updateEntity', { id: lamp, patch: { components: { mesh: { color: '#3355aa' } } } }],
        ['scene.setEnvironment', { environment: { background: '#0b1026' } }],
      ] })
      await app.click(`[data-agent-panel] button[aria-label='Send message']`)
      await app.waitFor(`${X}.list.length === 1 && ${A}.threads.some((t) => t.items.some((i) => i.kind === 'reply-end' && i.after))`, 'the reply in the experiment to finish', 120_000)
      const e = await app.eval(`({ id: ${X}.list[0].id, dir: ${X}.list[0].dir, name: ${X}.list[0].name, thread: ${X}.list[0].threads[0] })`)
      expect(e.name === 'Night version', `The experiment is called ${e.name}.`)
      const copyScene = join(e.dir, 'scenes', 'main.scene.json')
      await untilFile(copyScene, (text) => entityNames(text).includes('Moon'), 'the moon in the copy')
      expect(!entityNames(readFileSync(sceneFile, 'utf8')).includes('Moon'), 'The moon reached the game itself.')
      await app.waitFor(`document.querySelector('[data-testid=experiment-switch]') && document.querySelector('[data-testid=experiment-bar]') && document.querySelector('[data-conversation-tab] [aria-label^="Experiment:"]')`, 'the switch, the bar and the flask on the tab')

      // The user changes the game meanwhile: the same lamp (a clash) and a new tree.
      await app.eval(`${S}.scene.getState().commit('Recolor', (doc) => ({ ...doc, entities: doc.entities.map((x) => (x.name === 'Lamp' ? { ...x, components: { ...x.components, mesh: { ...x.components.mesh, color: '#ff2200' } } } : x)) }))`)
      await app.eval(`${S}.scene.getState().createFromPreset('cone', { name: 'Tree', position: [-3, 1, 0] })`)
      await untilFile(sceneFile, (text) => entityNames(text).includes('Tree'), 'the tree to be saved')
      // How it looks while Claude works in it (pretended).
      await app.eval(`${S}.agent.setState((s) => ({ threads: s.threads.map((x) => (x.id === ${JSON.stringify(e.thread)} ? { ...x, running: true, startedAt: Date.now() } : x)) }))`)
      await app.waitFor(`document.querySelector('.agent-composer')?.innerText.includes('Claude is working')`, 'the experiment to show it works')
      await settledShot(app, '2-working')
      await app.eval(`${S}.agent.setState((s) => ({ threads: s.threads.map((x) => (x.id === ${JSON.stringify(e.thread)} ? { ...x, running: false, startedAt: null } : x)) }))`)

      // One click to the experiment, one back.
      const releaseMs = await app.eval(`(async () => { const t0 = performance.now(); await window.bridge.invoke('experiments:release', ${JSON.stringify(e.dir)}); await window.bridge.invoke('experiments:shown', ${JSON.stringify(folder)}); return Math.round(performance.now() - t0) })()`)
      console.log(`    hidden editor lets go: ${releaseMs} ms`)
      const started = Date.now()
      await app.click(`[data-testid=experiment-switch] button[data-experiment]`)
      await app.waitFor(`${X}.viewing === ${JSON.stringify(e.id)} && !${X}.switching`, 'the experiment in view', 60_000)
      await waitForEditor(t)
      const toExperiment = Date.now() - started
      await app.waitFor(`${S}.scene.getState().doc.entities.some((x) => x.name === 'Moon')`, 'the moon in view')
      await settledShot(app, '3-viewing-experiment')
      const back = Date.now()
      await app.click({ text: 'My game', selector: '[data-testid=experiment-switch] button' })
      await app.waitFor(`${X}.viewing === null && !${X}.switching`, 'the game in view', 60_000)
      await waitForEditor(t)
      const backMs = Date.now() - back
      // Once more: the copy has been open in this window before.
      const again1 = Date.now()
      await app.click(`[data-testid=experiment-switch] button[data-experiment]`)
      await app.waitFor(`${X}.viewing === ${JSON.stringify(e.id)} && !${X}.switching`, 'the experiment in view again', 60_000)
      await waitForEditor(t)
      const againMs = Date.now() - again1
      await app.click({ text: 'My game', selector: '[data-testid=experiment-switch] button' })
      await app.waitFor(`${X}.viewing === null && !${X}.switching`, 'the game in view again', 60_000)
      await waitForEditor(t)
      console.log(`    switch to the experiment ${toExperiment} ms (first time), ${againMs} ms (again); back to the game ${backMs} ms`)
      await app.waitFor(`${S}.scene.getState().doc.entities.some((x) => x.name === 'Tree')`, 'the game again')

      // Bring into my game: the moon, not the night sky; the lamp is marked and keeps the user's color.
      await app.click({ text: 'Bring into my game', selector: '[data-testid=experiment-bar] button' })
      await app.waitFor(`document.querySelector('[data-testid=bring-in] [data-part]')`, 'the list of changes', 30_000)
      const rows = await app.eval(`[...document.querySelectorAll('[data-testid=bring-in] [data-part]')].map((r) => r.innerText.replace(/\\s+/g, ' '))`)
      expect(rows.some((r) => r.startsWith('Moon')) && rows.some((r) => r.includes('Lamp') && r.includes('You changed this in your game too')) && rows.some((r) => r.includes('Background color')), `The rows say: ${JSON.stringify(rows)}`)
      await settledShot(app, '4-bring-in')
      await app.click(`[data-testid=bring-in] button[aria-label='Bring in Background color']`)
      await app.waitFor(`[...document.querySelectorAll('[data-testid=bring-in] button')].some((b) => b.textContent === 'Bring in 1 change')`, 'one change chosen')
      // Claude's finishing reply is scripted too (nothing spent).
      await app.call('dev:scriptNext', { calls: [] })
      await app.click({ text: 'Bring in 1 change', selector: '[data-testid=bring-in] button' })
      await app.waitFor(`document.querySelector('[data-testid=bring-in]')?.innerText.includes('is in your game')`, 'the parts to be in', 30_000)
      await settledShot(app, '5-brought-in')
      const merged = JSON.parse(await untilFile(sceneFile, (text) => entityNames(text).includes('Moon'), 'the moon in the game'))
      expect(merged.entities.find((x) => x.name === 'Lamp').components.mesh.color === '#ff2200', 'The lamp lost the user\'s color.')
      expect(merged.entities.some((x) => x.name === 'Tree'), 'The tree the user added is gone.')
      expect(merged.environment.background !== '#0b1026', 'The night sky came in though it was left out.')
      await app.waitFor(`${A}.threads.some((x) => x.title.startsWith('Bring in: Night version') && x.outcome === 'completed')`, 'Claude to have finished it', 60_000)

      // One undo puts it all back.
      await app.click({ text: 'Undo', selector: '[data-testid=bring-in] button' })
      await untilFile(sceneFile, (text) => !entityNames(text).includes('Moon') && entityNames(text).includes('Tree'), 'the game as it was')
      await app.waitFor(`!${S}.scene.getState().doc.entities.some((x) => x.name === 'Moon')`, 'the moon to be gone from view')

      // A restart keeps the experiment and its conversation.
      await app.quit()
      const again = new App({ ...app.options, logFile: app.options.logFile.replace(/\.log$/, '-after-restart.log') })
      t.app = again
      await again.start()
      await again.eval(`window.__foliageOpenProject(${JSON.stringify(folder)})`, 60_000)
      await waitForEditor(t)
      await again.waitFor(`${X}.list.length === 1 && ${S}.agent.getState().threads.some((x) => x.id === ${JSON.stringify(e.thread)})`, 'the experiment and its conversation after a restart', 30_000)
      await again.waitFor(`document.querySelector('[data-testid=experiment-switch]')`, 'the switch after a restart')

      // Throw it away: asks first.
      await again.click(`[data-testid=experiment-switch] button[aria-label='Experiments']`)
      await again.click({ text: 'Throw away', selector: '[role=menuitem]' })
      await again.waitFor(`document.querySelector('[role=alertdialog], [role=dialog]')?.innerText.includes('Throw away')`, 'the question')
      await settledShot(again, '6-throw-away')
      await again.click({ text: 'Throw away', selector: '[role=alertdialog] button, [role=dialog] button' })
      await again.waitFor(`${X}.list.length === 0 && !document.querySelector('[data-testid=experiment-switch]') && !${S}.agent.getState().threads.some((x) => x.id === ${JSON.stringify(e.thread)})`, 'the experiment to be gone', 30_000)
      expect(!existsSync(e.dir), 'The copy is still there.')
      expect(entityNames(readFileSync(sceneFile, 'utf8')).includes('Tree'), 'The game changed when the experiment was thrown away.')
    },
  },
  {
    name: 'Experiments (3D): Claude suggests trying separately, two versions to compare, a conversation started while one is in view works in it',
    timeoutMs: 300_000,
    async run(t) {
      const { app } = t
      const A = `${S}.agent.getState()`
      const X = `${S}.experiments.getState()`
      const folder = await newProject(t, '3d', 'Compare test')
      const sceneFile = join(folder, 'scenes', 'main.scene.json')
      const first = await app.call('dev:scriptedChat', { text: 'Make it night everywhere', calls: [['scene.createEntity', { preset: 'box', name: 'Crate' }]] }, 90_000)
      expect(first?.outcome === 'completed', 'The first reply did not complete.')
      const thread = await app.eval(`${A}.activeThreadId`)
      // Claude asks before a big change (its last line); the answer is a click.
      await app.eval(`${S}.agent.setState((s) => ({ threads: s.threads.map((x) => (x.id === ${JSON.stringify(thread)} ? { ...x, items: [...x.items, { kind: 'text', id: 'suggest', text: 'Making it night touches every light and the sky.' + String.fromCharCode(10, 10) + 'Try separately? It changes the whole look.' }] } : x)) }))`)
      await app.waitFor(`document.querySelector('[data-testid=suggested-experiment]')`, 'the suggestion')
      await settledShot(app, '1-suggestion')
      await app.call('dev:scriptNext', { calls: [['scene.createEntity', { preset: 'sphere', name: 'Night sky' }]] })
      await app.click({ text: 'Try separately', selector: '[data-testid=suggested-experiment] button' })
      await app.waitFor(`${X}.list.length === 1 && ${X}.list[0].threads.includes(${JSON.stringify(thread)})`, 'the conversation to move into an experiment', 60_000)
      await app.waitFor(`${A}.threads.find((x) => x.id === ${JSON.stringify(thread)}).outcome === 'completed' && !${A}.threads.find((x) => x.id === ${JSON.stringify(thread)}).running && ${A}.threads.find((x) => x.id === ${JSON.stringify(thread)}).items.some((i) => i.kind === 'notice' && i.text.startsWith('Moved into'))`, 'the reply in the experiment', 120_000)
      const night = await app.eval(`${X}.list[0]`)
      await untilFile(join(night.dir, 'scenes', 'main.scene.json'), (text) => entityNames(text).includes('Night sky'), 'the night sky in the copy')
      expect(!entityNames(readFileSync(sceneFile, 'utf8')).includes('Night sky'), 'The night sky reached the game.')

      // Two versions of one idea, from a new conversation.
      await app.click(`[data-agent-panel] button[aria-label='New conversation']`)
      await app.waitFor(`${A}.activeThreadId !== ${JSON.stringify(thread)}`, 'a new conversation')
      await app.click(`[data-agent-panel] textarea`)
      await app.type('Redo the crate so it feels heavier')
      await app.click(`[data-testid=try-separately]`)
      await app.click(`[data-agent-panel] button[aria-label='How many versions']`)
      await app.click({ text: 'Two versions to compare', selector: '[role=menuitem]' })
      await app.waitFor(`document.querySelector('[data-testid=try-separately]').textContent.includes('Try 2 versions')`, 'two versions chosen')
      await settledShot(app, '2-two-versions')
      await app.call('dev:scriptNext', { calls: [['scene.createEntity', { preset: 'box', name: 'Heavy crate A' }]] })
      await app.call('dev:scriptNext', { calls: [['scene.createEntity', { preset: 'box', name: 'Heavy crate B' }]] })
      await app.click(`[data-agent-panel] button[aria-label='Send message']`)
      await app.waitFor(`${X}.list.length === 3 && ${A}.threads.filter((x) => x.items.some((i) => i.kind === 'reply-end' && i.after)).length >= 3 && !${A}.threads.some((x) => x.running || x.finishing)`, 'both versions to finish', 180_000)
      const versions = await app.eval(`${X}.list.slice(1).map((e) => ({ id: e.id, name: e.name, dir: e.dir }))`)
      expect(versions[0].name === 'Crate' && versions[1].name === 'Crate 2', `The versions are called ${versions.map((v) => v.name).join(', ')}.`)
      const made = versions.map((v) => entityNames(readFileSync(join(v.dir, 'scenes', 'main.scene.json'), 'utf8')).filter((n) => n.startsWith('Heavy')))
      expect(made.flat().length === 2 && made.every((m) => m.length === 1), `Each version has its own crate: ${JSON.stringify(made)}`)
      const hosts = await app.eval(`window.bridge.invoke('experiments:hosts')`)
      console.log(`    hidden editors: ${hosts.map((h) => `${h.memoryMB} MB`).join(', ')}`)
      expect(hosts.length >= 1 && hosts.length <= 3, `Hidden editors: ${JSON.stringify(hosts)}`)

      // Compare: look at each, the menu lists them all.
      await app.eval(`${X.replace('.getState()', '')}.api.viewExperiment(${JSON.stringify(versions[0].id)})`, 60_000)
      await waitForEditor(t)
      await app.click(`[data-testid=experiment-switch] button[aria-label='Experiments']`)
      await app.waitFor(`[...document.querySelectorAll('[role=menuitem]')].filter((m) => /Night everywhere|Crate/.test(m.textContent)).length === 3`, 'the three experiments in the menu')
      await settledShot(app, '3-compare-menu')
      await app.click({ text: 'Crate 2', selector: '[role=menuitem]' })
      await app.waitFor(`${X}.viewing === ${JSON.stringify(versions[1].id)} && !${X}.switching`, 'the second version in view', 60_000)
      await waitForEditor(t)
      await app.waitFor(`${S}.scene.getState().doc.entities.some((x) => x.name.startsWith('Heavy crate'))`, 'its crate in view')

      // A new conversation while it is in view works in it.
      await app.click(`[data-agent-panel] button[aria-label='New conversation']`)
      await app.waitFor(`document.querySelector('[data-agent-panel] textarea').placeholder.includes('Crate 2')`, 'the composer to say where it works')
      await settledShot(app, '4-new-in-experiment')
      await app.call('dev:scriptNext', { calls: [['scene.createEntity', { preset: 'cone', name: 'Marker' }]] })
      await app.click(`[data-agent-panel] textarea`)
      await app.type('Add a marker')
      await app.click(`[data-agent-panel] button[aria-label='Send message']`)
      await app.waitFor(`${X}.list.find((e) => e.id === ${JSON.stringify(versions[1].id)}).threads.length === 2 && !${A}.threads.some((x) => x.running || x.finishing)`, 'the new conversation to join the version', 90_000)
      await untilFile(join(versions[1].dir, 'scenes', 'main.scene.json'), (text) => entityNames(text).includes('Marker'), 'the marker in the version in view')
      expect(!entityNames(readFileSync(sceneFile, 'utf8')).includes('Marker'), 'The marker reached the game.')
    },
  },
]

// --- Game data (BUILD-PLAN 4k): the Data screen, tables, inventories ---------------------------------------

const GD = `${S}.gameData`

/** Types into one of the kit's inline texts (a name): click it, type over it, Enter. */
async function renameInline(app, label, text) {
  await app.click({ text: label, selector: 'button' })
  await app.fill(`input[aria-label="${label}"]`, text)
  await app.key('Enter')
}

scenarios.push({
  name: 'Data by hand (3D): a blank table, fields named and typed, rows in the list and the sheet, undo and redo, saved to its file',
  timeoutMs: 180_000,
  async run(t) {
    const { app } = t
    const dir = await newProject(t, '3d', 'Data by hand')
    await app.key('8', ['control'])
    await app.waitFor(`document.querySelector('[role=region][aria-label="Data"]') && !${GD}.store.getState().loading`, 'the Data screen')
    // A blank table, named by hand.
    await app.click({ text: 'Blank table', selector: 'button' })
    await app.waitFor(`${GD}.getTable('table')`, 'the new table')
    await renameInline(app, 'Table name', 'Cars')
    await app.waitFor(`${GD}.getTable('table')?.name === 'Cars'`, 'the table to be called Cars')
    // A row: added, then named in its form.
    await app.click({ text: 'Add car', selector: 'button' })
    await app.waitFor(`${GD}.getTable('table').rows.length === 1`, 'a row')
    await renameInline(app, 'Name', 'Roadster')
    await app.waitFor(`${GD}.getTable('table').rows[0].name === 'Roadster'`, 'the row to be called Roadster')
    // A number field, named: its code name follows its first name.
    await app.click({ text: 'Add field', selector: 'button' })
    await app.click({ text: 'Number', selector: '[role=menuitem]' })
    await app.waitFor(`${GD}.getTable('table').fields.some((f) => f.type === 'number')`, 'the number field')
    await renameInline(app, 'Field name', 'Top speed')
    await app.waitFor(`${GD}.getTable('table').fields.some((f) => f.key === 'topSpeed' && f.label === 'Top speed')`, 'the field to be "Top speed" (topSpeed in code)')
    await app.key('Escape')
    // A choice field, made in the sheet's "+" column.
    await app.click({ text: 'Sheet', selector: '[role=radio]' })
    await app.waitFor(`document.querySelector('[role=grid]')`, 'the sheet')
    await app.click('[role=grid] [aria-label="Add field"]')
    await app.click({ text: 'Choice', selector: '[role=menuitem]' })
    await app.waitFor(`${GD}.getTable('table').fields.some((f) => f.type === 'choice')`, 'the choice field')
    await renameInline(app, 'Field name', 'Class')
    await app.key('Escape')
    // Values typed like a spreadsheet: a cell, digits, Enter (goes down; a second row is added first).
    await app.click({ text: 'Add car', selector: 'button' })
    await app.waitFor(`${GD}.getTable('table').rows.length === 2`, 'a second row')
    await app.click('[data-cell="0:1"]')
    for (const key of '240') await app.key(key)
    await app.key('Enter')
    await app.waitFor(`${GD}.getTable('table').rows[0].topSpeed === 240`, 'the typed top speed')
    await app.waitFor(`document.querySelector('[data-cell="1:1"][aria-selected=true]')`, 'Enter to move down a row')
    for (const key of '180') await app.key(key)
    await app.key('Tab')
    await app.waitFor(`${GD}.getTable('table').rows[1].topSpeed === 180`, 'the second top speed')
    // The file holds it, one row per line.
    const file = join(dir, 'data', 'table.data.json')
    const until = Date.now() + 10_000
    while (!(existsSync(file) && readFileSync(file, 'utf8').includes('"topSpeed": 180')) && Date.now() < until) await new Promise((r) => setTimeout(r, 100))
    const text = readFileSync(file, 'utf8')
    expect(/\n {4}\{ "id": "roadster", "name": "Roadster", "topSpeed": 240/.test(text), `The table file is not one row per line:\n${text}`)
    // Undo and redo on the screen (Ctrl+Z), in the file too.
    await app.click('[role=grid]')
    await app.key('z', ['control'])
    await app.waitFor(`${GD}.getTable('table').rows[1].topSpeed === 0`, 'undo to put the second top speed back')
    await app.key('y', ['control'])
    await app.waitFor(`${GD}.getTable('table').rows[1].topSpeed === 180`, 'redo')
    // Sorted by a column (the view only; the file keeps its order): the slower car first, then back.
    const firstShown = `document.querySelector('[data-cell="0:0"]')?.textContent`
    await app.click('[role=columnheader] [aria-label^="Sort by Top speed"]')
    await app.waitFor(`${firstShown}?.includes('New car')`, 'the sort to show the slower car first')
    expect(await app.eval(`${GD}.getTable('table').rows[0].id === 'roadster'`), 'Sorting changed the table itself.')
    await app.click('[role=columnheader] [aria-label^="Sorted by Top speed, low to high"]')
    await app.click('[role=columnheader] [aria-label^="Sorted by Top speed, high to low"]')
    await app.waitFor(`${firstShown}?.includes('Roadster')`, 'the table\'s own order again')
    // Claude rewrites the file meanwhile (another row); undo of the user's step keeps Claude's row.
    const doc = JSON.parse(readFileSync(file, 'utf8'))
    doc.rows.push({ id: 'van', name: 'Van', topSpeed: 120 })
    writeFileSync(file, JSON.stringify(doc, null, 2))
    await app.waitFor(`${GD}.getTable('table').rows.some((r) => r.id === 'van')`, 'the outside write to be read')
    await app.key('z', ['control'])
    await app.waitFor(`${GD}.getTable('table').rows[1].topSpeed === 0 && ${GD}.getTable('table').rows.some((r) => r.id === 'van')`, 'undo to take back only the user\'s value')
    // Back in the world, the table's steps are in the world's history too.
    await app.key('8', ['control'])
    await app.waitFor(`${S}.shell.getState().screen === 'world'`, 'the world')
    await app.key('y', ['control'])
    await app.waitFor(`${GD}.getTable('table').rows[1].topSpeed === 180`, 'redo from the world')
  },
})

scenarios.push({
  name: 'Data while playing (2D): a Pickup gives boots that are put on and add speed, a stat changed in the Data screen reaches the paused game, undo, Continue keeps them',
  timeoutMs: 240_000,
  async run(t) {
    const { app } = t
    await app.waitFor(`document.body.innerText.includes('New project')`, 'the welcome screen')
    await app.click({ text: 'Play the Lantern Hollow demo' })
    await waitForEditor(t, 60_000)
    const project = await app.eval(`${S}.project.getState().project.path`)
    // Game data written as Claude writes it (files): armor with a speed, a bag, and gear whose speed changes the hero's run speed.
    mkdirSync(join(project, 'data'), { recursive: true })
    writeFileSync(join(project, 'data', 'armor.data.json'), JSON.stringify({
      format: 'foliage.data', version: 1, name: 'Armor', icon: 'shield', stack: 1,
      fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'part', label: 'Worn on', type: 'choice', options: ['head', 'body', 'feet'] }, { key: 'speed', label: 'Speed', type: 'number', min: 0, max: 10, step: 0.5 }],
      rows: [{ id: 'swift-boots', name: 'Swift boots', part: 'feet', speed: 3 }, { id: 'iron-helmet', name: 'Iron helmet', part: 'head', speed: 0 }],
    }, null, 2))
    writeFileSync(join(project, 'data', 'bag.inventory.json'), JSON.stringify({ format: 'foliage.inventory', version: 1, name: 'Bag', spaces: 8, holds: [], slots: [], stats: [], start: [{ item: 'armor/iron-helmet' }] }))
    writeFileSync(join(project, 'data', 'gear.inventory.json'), JSON.stringify({
      format: 'foliage.inventory', version: 1, name: 'Gear', spaces: 0, holds: [], bag: 'bag',
      slots: [{ id: 'head', name: 'Head', takes: { tables: ['armor'], field: 'part', is: ['head'] } }, { id: 'feet', name: 'Feet', takes: { tables: ['armor'], field: 'part', is: ['feet'] }, shows: 'feet' }],
      stats: [{ field: 'speed', how: 'add', changes: { behavior: 'PlatformerCharacter', param: 'runSpeed' } }], start: [],
    }))
    await app.waitFor(`${GD}.getTable('armor') && ${GD}.getInventory('gear') && ${GD}.getInventory('bag')`, 'the editor to read the game data files')
    // A Pickup that gives the boots and puts them on, in the hero's way.
    await app.eval(`${S}.scene.getState().commit('Add boots', (doc) => ({ ...doc, entities: [...doc.entities, { id: 'boots', name: 'Boots', parent: null, enabled: true, transform: { position: [0, 0.6, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { collider: { shape: 'sphere', size: [0.6, 0.6, 0.6], trigger: true }, behaviors: { Pickup: { gives: 'item', item: 'armor/swift-boots', equips: true } } } }] }))`)
    const play = `[role=group][aria-label="Play controls"] button`
    await app.click({ text: 'Play', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start', 60_000)
    const rules = `window.__game.world.getEntity('game').get('GameRules').state`
    await app.waitForGame(`${rules} === 'title'`, 'the title card')
    await startFromTitle(app, rules, 'Start to begin the game')
    const runSpeed = `window.__game.world.resolvedParams('player', 'PlatformerCharacter').runSpeed`
    expect(await app.gameEval(runSpeed) === 7, 'The hero does not start with run speed 7.')
    expect(await app.gameEval(`window.__game.inventories.get('bag').count('armor/iron-helmet')`) === 1, 'The bag does not start with the helmet.')
    await app.gameEval(`(window.__game.world.getEntity('player').position.set(0, 0.6, 0), true)`)
    await app.waitForGame(`window.__game.inventories.get('gear').slots.feet?.id === 'swift-boots'`, 'the boots to be picked up and put on')
    await app.waitForGame(`${runSpeed} === 10`, 'the boots to add 3 to the run speed')
    // Paused (F6), the Data screen changes the boots' speed: the paused game follows at once.
    await app.key('F6')
    await app.waitFor(`${S}.play.getState().status === 'paused'`, 'F6 to pause the game', 10_000)
    await app.key('8', ['control'])
    await app.waitFor(`document.querySelector('[role=region][aria-label="Data"]')`, 'the Data screen over the paused game')
    await app.click({ text: 'Armor', selector: 'nav button' })
    await app.click({ text: 'List', selector: '[role=radio]' })
    await app.click('[data-row="swift-boots"]')
    await app.fill('[data-row-form] input[aria-label="Speed"]', '5')
    await app.key('Enter')
    await app.waitFor(`${GD}.getTable('armor').rows[0].speed === 5`, 'the typed speed')
    await app.waitForGame(`${runSpeed} === 12`, 'the paused game to take the new speed (7 + 5)')
    // Undo on the screen: back to 3 in the file and in the game.
    await app.click('[role=listbox][aria-label="Armor"]')
    await app.key('z', ['control'])
    await app.waitFor(`${GD}.getTable('armor').rows[0].speed === 3`, 'undo')
    await app.waitForGame(`${runSpeed} === 10`, 'undo to reach the game')
    // Back to the game, saved, stopped, played again and continued: the bag and the gear are as they were.
    await app.key('8', ['control'])
    await app.waitFor(`${S}.shell.getState().screen === 'world'`, 'the world')
    await app.key('F6')
    await app.waitFor(`${S}.play.getState().status === 'playing'`, 'F6 to go on playing', 10_000)
    expect(await app.gameEval(`window.__game.save.write()`) === true, 'The game could not save.')
    await app.click({ text: 'Stop', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
    await app.click({ text: 'Play', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play to start again', 60_000)
    await app.waitForGame(`${rules} === 'title'`, 'the title card again')
    await startFromTitle(app, rules, 'Continue to start the game')
    await app.waitForGame(`window.__game.inventories.get('gear').slots.feet?.id === 'swift-boots' && window.__game.inventories.get('bag').count('armor/iron-helmet') === 1`, 'Continue to bring back the bag and the gear')
    await app.waitForGame(`${runSpeed} === 10`, 'the boots to add their speed again after Continue')
    await app.click({ text: 'Stop', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'the last Stop')
  },
})

/** Waits for the interface to stand still (screens slide, popovers fade) before a picture. */
async function still(app) {
  await settleFocus(app)
  await app.eval('new Promise((r) => setTimeout(r, 450))')
}

scenarios.push({
  name: 'Example: a pixel RPG\'s gear (2D, Lantern Hollow): tables and inventories from starting points, pictures, the inventory screen in the running game',
  timeoutMs: 240_000,
  async run(t) {
    const { app } = t
    await app.waitFor(`document.body.innerText.includes('New project')`, 'the welcome screen')
    await app.click({ text: 'Play the Lantern Hollow demo' })
    await waitForEditor(t, 60_000)
    await app.key('8', ['control'])
    await app.waitFor(`document.querySelector('[role=region][aria-label="Data"]') && !${GD}.store.getState().loading`, 'the Data screen')
    await still(app)
    await app.shot('starts')
    // Starting points, by clicks: Items, Weapons, Armor; then a Bag and Equipment (its slots fit the tables).
    await app.click({ text: 'Items', selector: 'button' })
    await app.waitFor(`${GD}.getTable('items')`, 'Items')
    for (const name of ['Weapons', 'Armor']) {
      await app.click({ text: 'New table', selector: 'button' })
      await app.click({ text: 'From a starting point', selector: '[role=menuitem]' })
      await app.click({ text: name, selector: '[role=menuitem]' })
      await app.waitFor(`${GD}.getTable(${JSON.stringify(name.toLowerCase())})`, name)
    }
    for (const name of ['Bag', 'Equipment']) {
      await app.click({ text: 'New inventory', selector: 'button' })
      await app.click({ text: name, selector: '[role=menuitem]' })
      await app.waitFor(`${GD}.getInventory(${JSON.stringify(name.toLowerCase())})`, name)
    }
    // The demo's own art as pictures, and a few rows of this game (set the quick way; the form does the same).
    await app.eval(`(() => {
      const g = ${GD}
      const art = 'assets/characters/hero/'
      g.changeTable('weapons', 'Pictures', (t) => ({ ...t, rows: [...t.rows.map((r) => ({ ...r, picture: art + 'sword.png' })), { id: 'lantern-blade', name: 'Lantern blade', picture: art + 'lantern.png', description: 'Burns the dark away.', kind: 'sword', attack: 9, speed: 1.2, price: 300 }] }))
      g.changeTable('armor', 'Pictures', (t) => ({ ...t, rows: [{ id: 'wanderer-hat', name: 'Wanderer hat', picture: art + 'hat.png', description: '', part: 'head', defense: 1, price: 25 }, { id: 'wool-scarf', name: 'Wool scarf', picture: art + 'scarf-wool.png', description: 'Warm, and lucky.', part: 'body', defense: 2, price: 40 }, { id: 'red-scarf', name: 'Red scarf', picture: art + 'scarf.png', description: '', part: 'body', defense: 3, price: 90 }] }))
      g.changeTable('items', 'Pictures', (t) => ({ ...t, rows: [{ ...t.rows[0], picture: 'assets/sprites/gem.png', name: 'Ember gem' }, { ...t.rows[1], picture: 'assets/sprites/wisp.png', name: 'Wisp in a jar' }] }))
      g.changeInventory('bag', 'Starts with', (i) => ({ ...i, spaces: 15, start: [{ item: 'weapons/lantern-blade' }, { item: 'armor/red-scarf' }, { item: 'items/potion', count: 5 }, { item: 'items/old-key' }] }))
      g.changeInventory('equipment', 'Starts with', (i) => ({ ...i, start: [{ item: 'weapons/wooden-sword', slot: 'main-hand' }, { item: 'armor/wanderer-hat', slot: 'head' }] }))
      return true
    })()`)
    await app.click({ text: 'Armor', selector: 'nav button' })
    await app.click({ text: 'List', selector: '[role=radio]' })
    await app.click('[data-row="wool-scarf"]')
    await still(app)
    await app.shot('list')
    await app.click({ text: 'Sheet', selector: '[role=radio]' })
    await still(app)
    await app.shot('sheet')
    await app.click({ text: 'Equipment', selector: 'nav button' })
    await still(app)
    await app.shot('equipment')
    // The ready-made inventory screen, opened with I in the running game.
    await app.click({ text: 'Make an inventory screen', selector: 'button' })
    await app.waitFor(`${S}.scene.getState().doc.entities.some((e) => e.components.behaviors?.UiScreen?.shows === 'button')`, 'the Screen object for the inventory')
    await app.key('8', ['control'])
    const play = `[role=group][aria-label="Play controls"] button`
    await app.click({ text: 'Play', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play', 60_000)
    const rules = `window.__game.world.getEntity('game').get('GameRules').state`
    await app.waitForGame(`${rules} === 'title'`, 'the title card')
    await startFromTitle(app, rules, 'Start')
    await pressInGame(app, 'KeyI')
    await app.waitForGame(`window.__game.screens.isOpen('ui/equipment.ui.json')`, 'I to open the inventory screen')
    await app.eval('new Promise((r) => setTimeout(r, 600))')
    await app.shot('in-game')
    // Its first tile (the Lantern blade) is picked: Enter puts it in the hand, the wooden sword goes back to the bag.
    await pressInGame(app, 'Enter')
    await app.waitForGame(`window.__game.inventories.get('equipment').slots['main-hand']?.id === 'lantern-blade' && window.__game.inventories.get('bag').count('weapons/wooden-sword') === 1`, 'Enter on the first tile to put the Lantern blade on')
    await app.waitForGame(`window.__game.inventories.get('equipment').stat('attack') === 9`, 'attack to add up to 9')
    await app.eval('new Promise((r) => setTimeout(r, 400))')
    await app.shot('in-game-equipped')
    await pressInGame(app, 'KeyI')
    await app.waitForGame(`!window.__game.screens.isOpen('ui/equipment.ui.json')`, 'I again to close it')
    await app.click({ text: 'Stop', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
  },
})

scenarios.push({
  name: 'Example: a racing game\'s cars and upgrades (3D): tables and inventories from starting points, game code reads them, an upgrade changed while paused reaches the code',
  timeoutMs: 240_000,
  async run(t) {
    const { app } = t
    const dir = await newProject(t, '3d', 'Racer')
    await app.key('8', ['control'])
    await app.waitFor(`document.querySelector('[role=region][aria-label="Data"]') && !${GD}.store.getState().loading`, 'the Data screen')
    await app.click({ text: 'Vehicles', selector: 'button' })
    await app.waitFor(`${GD}.getTable('vehicles')`, 'Vehicles')
    await app.click({ text: 'New table', selector: 'button' })
    await app.click({ text: 'From a starting point', selector: '[role=menuitem]' })
    await app.click({ text: 'Upgrades', selector: '[role=menuitem]' })
    await app.waitFor(`${GD}.getTable('upgrades')`, 'Upgrades')
    for (const name of ['Garage', 'Parts']) {
      await app.click({ text: 'New inventory', selector: 'button' })
      await app.click({ text: name, selector: '[role=menuitem]' })
      await app.waitFor(`${GD}.getInventory(${JSON.stringify(name.toLowerCase())})`, name)
    }
    // The Parts' slots take upgrades by their part, and add up top speed and handling.
    expect(await app.eval(`${GD}.getInventory('parts').slots.find((s) => s.id === 'engine').takes.is[0] === 'engine' && ${GD}.getInventory('parts').stats.map((s) => s.field).join() === 'topSpeed,handling'`), 'The Parts inventory does not fit the Upgrades table.')
    // Game code (as Claude writes it) reads the tables and each car's own parts, and follows changes.
    writeFileSync(join(dir, 'game.ts'), [
      "import { defineGame } from 'engine'",
      'export default defineGame((game) => {',
      "  const parts = game.inventories.get('parts', 'roadster')",
      "  parts.add('upgrades/turbo', 1, { slot: 'engine' })",
      '  const update = () => {',
      "    const car = game.data.get('vehicles', 'roadster')",
      "    game.screens.data.set('total', parts.stat('topSpeed', car.topSpeed))",
      '  }',
      '  update()',
      "  game.data.on('*', update)",
      '  parts.on(update)',
      '})',
      '',
    ].join('\n'))
    mkdirSync(join(dir, 'ui'), { recursive: true })
    writeFileSync(join(dir, 'ui', 'speed.ui.json'), JSON.stringify({ format: 'foliage.ui', version: 1, name: 'Speed', layer: 'hud', look: 'clean', nodes: [{ id: 'speed', type: 'panel', place: { at: 'top-left', x: 2, y: -2, size: 1.2 }, children: [{ id: 'car', type: 'text', role: 'title', text: '{tables.vehicles.roadster.label}' }, { id: 'top', type: 'text', text: 'Top speed {data.total} km/h (+{inventories.parts.of.roadster.stats.topSpeed} from parts)' }] }] }, null, 2))
    await app.eval(`${S}.scene.getState().commit('Add speed HUD', (doc) => ({ ...doc, entities: [...doc.entities, { id: 'speed-hud', name: 'Speed HUD', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { behaviors: { UiScreen: { file: 'ui/speed.ui.json', shows: 'always' } } } }] }))`)
    await app.click({ text: 'Vehicles', selector: 'nav button' })
    await app.click({ text: 'List', selector: '[role=radio]' })
    await app.click('[data-row="roadster"]')
    await still(app)
    await app.shot('vehicles')
    await app.click({ text: 'Parts', selector: 'nav button' })
    await still(app)
    await app.shot('parts')
    // Play: the code read 210 + 25 from the turbo.
    await app.key('8', ['control'])
    const play = `[role=group][aria-label="Play controls"] button`
    await app.click({ text: 'Play', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play', 60_000)
    await app.waitForGame(`window.__game.screens.dataMap.get('total') === 235`, 'game code to work out the roadster\'s top speed with its turbo (235)')
    await app.eval('new Promise((r) => setTimeout(r, 500))')
    await app.shot('in-game')
    // Paused, the turbo gets stronger in the sheet: the code hears it and the HUD follows.
    await app.key('F6')
    await app.waitFor(`${S}.play.getState().status === 'paused'`, 'F6 to pause', 10_000)
    await app.key('8', ['control'])
    await app.waitFor(`document.querySelector('[role=region][aria-label="Data"]')`, 'the Data screen')
    await app.click({ text: 'Upgrades', selector: 'nav button' })
    await app.click({ text: 'Sheet', selector: '[role=radio]' })
    const col = await app.eval(`[...document.querySelectorAll('[role=columnheader]')].findIndex((h) => h.textContent.includes('Top speed')) - 1`)
    const row = await app.eval(`${GD}.getTable('upgrades').rows.findIndex((r) => r.id === 'turbo')`)
    await app.click(`[data-cell="${row}:${col}"]`)
    for (const key of '40') await app.key(key)
    await app.key('Enter')
    await app.waitFor(`${GD}.getTable('upgrades').rows.find((r) => r.id === 'turbo').topSpeed === 40`, 'the typed turbo speed')
    await app.waitForGame(`window.__game.screens.dataMap.get('total') === 250`, 'the code to follow the change (210 + 40)')
    await still(app)
    await app.shot('sheet-while-paused')
    await app.key('8', ['control'])
    await app.click({ text: 'Stop', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
  },
})

// --- Gear on characters (docs/design/2026-12-10-gear.md) -------------------------------------------------

const HERO = 'assets/characters/hero.rig.json'
/** Gear art, tables and an Equipment inventory written into the open project (scripts/make-gear-demo.mjs). */
async function gearDemo(t, extra = []) {
  const dir = await t.app.eval(`${S}.project.getState().project.path`)
  execFileSync(process.execPath, [join(t.root, 'scripts', 'make-gear-demo.mjs'), dir, ...extra], { stdio: 'ignore' })
  await t.app.waitFor(`${GD}.getTable('armor')?.rows.length === 7 && ${GD}.getInventory('equipment')?.slots.length === 6`, 'the gear tables and the Equipment inventory', 30_000)
  return dir
}
const rigDoc = (path) => `${S}.rigs.getState().files[${JSON.stringify(path)}]?.doc`
const tried = (path) => `${S}.gear.getState().byPath[${JSON.stringify(path)}]`
/** The playing game's composed character of an object. */
const sheetOf = (id) => `window.__game.world.getEntity(${JSON.stringify(id)}).sprite.view.sheet?.rig`

scenarios.push({
  name: 'Gear on a side-view character (Lantern Hollow): a slot that shows, try on in the Gear view, a helmet hides the hat, nudge and undo, worn while playing in every animation, the sword follows the attack, taken off, recolored while paused',
  timeoutMs: 300_000,
  async run(t) {
    const { app } = t
    await app.waitFor(`document.body.innerText.includes('New project')`, 'the welcome screen')
    await app.click({ text: 'Play the Lantern Hollow demo' })
    await waitForEditor(t, 60_000)
    const dir = await gearDemo(t)
    // The hero wears its wanderer hat in this scene, so a helmet has something to hide.
    await app.eval(`${S}.scene.getState().commit('Hat on', (doc) => ({ ...doc, entities: doc.entities.map((e) => (e.id === 'player' ? { ...e, components: { ...e.components, sprite: { ...e.components.sprite, equip: { ...(e.components.sprite.equip ?? {}), hat: 'pointed' } } } } : e)) }))`)

    // Data: a new slot, and where things in it show on characters, by clicks.
    await app.key('8', ['control'])
    await app.waitFor(`document.querySelector('[role=region][aria-label="Data"]') && !${GD}.store.getState().loading`, 'the Data screen')
    await app.click({ text: 'Equipment', selector: 'nav button' })
    await app.click({ text: 'Add slot', selector: 'button' })
    await app.waitFor(`${GD}.getInventory('equipment').slots.length === 7`, 'Add slot')
    await app.click({ text: 'What fits in Slot 7', selector: 'button' })
    await app.click({ text: 'Shows on the character', selector: 'button' })
    await app.click({ text: 'Back (a cape)', selector: '[role=option]' })
    await app.waitFor(`${GD}.getInventory('equipment').slots[6].shows === 'back'`, 'Slot 7 to show on the back')
    await settledShot(app, 'slot-shows')
    await app.key('Escape')

    // The character screen's Gear view.
    await app.eval(`${S}.characters.getState().open(${JSON.stringify(HERO)})`)
    await app.click({ text: 'Gear', selector: '[role=radio]' })
    await app.waitFor(`document.querySelector('[data-testid=gear-view]') && document.querySelectorAll('[data-testid=gear-facings] canvas').length === 1`, 'the Gear view')
    await app.click({ text: 'Head', selector: 'nav[aria-label=Slots] button' })
    await app.click({ text: 'Iron helmet', selector: 'button' })
    await app.waitFor(`${tried(HERO)}?.worn.head === 'armor/iron-helmet'`, 'the helmet to be tried on')
    await app.click({ text: 'Hides', selector: 'button' })
    await app.click({ text: 'hat', selector: 'label' })
    await app.waitFor(`${rigDoc(HERO)}?.gear?.head?.hides?.includes('hat')`, 'the helmet to hide the hat')
    await app.key('Escape')
    await app.click({ text: 'Main hand', selector: 'nav[aria-label=Slots] button' })
    await app.click({ text: 'Iron sword', selector: 'button' })
    await app.click({ text: 'Hides', selector: 'button' })
    await app.click({ text: 'item', selector: 'label' })
    await app.waitFor(`${rigDoc(HERO)}?.gear?.['main-hand']?.hides?.includes('item')`, 'the sword to replace the lantern')
    await app.key('Escape')
    for (const [slot, name] of [['Body', 'Chain mail'], ['Feet', 'Iron boots']]) {
      await app.click({ text: slot, selector: 'nav[aria-label=Slots] button' })
      await app.click({ text: name, selector: 'button' })
    }
    await app.waitFor(`${tried(HERO)}?.worn.feet === 'armor/iron-boots'`, 'boots on')
    // A pixel up for the sword (arrow key on the facings), one undo step.
    await app.click({ text: 'Main hand', selector: 'nav[aria-label=Slots] button' })
    await app.eval(`document.querySelector('[data-testid=gear-facings]').focus()`)
    await app.key('Up')
    await app.waitFor(`${rigDoc(HERO)}?.gear?.['main-hand']?.fits?.['weapons/iron-sword']?.y === -1`, 'Up to nudge the sword')
    await settledShot(app, 'try-on')
    await app.key('z', ['control'])
    await app.waitFor(`!${rigDoc(HERO)}?.gear?.['main-hand']?.fits?.['weapons/iron-sword'] && ${rigDoc(HERO)}?.gear?.['main-hand']?.hides?.includes('item')`, 'Undo to take back only the nudge')
    await untilFile(join(dir, HERO), (text) => !!text && JSON.parse(text).gear?.head?.hides?.includes('hat'), 'the hero file to keep where its gear goes')

    // Playing: what the player equips shows at once, in every animation.
    await app.eval(`${S}.shell.getState().setScreen('world')`)
    const play = `[role=group][aria-label="Play controls"] button`
    await app.click({ text: 'Play', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play', 60_000)
    const rules = `window.__game.world.getEntity('game').get('GameRules').state`
    await app.waitForGame(`${rules} === 'title'`, 'the title card')
    await startFromTitle(app, rules, 'Start')
    await app.waitForGame(`(() => { const e = window.__game.inventories.get('equipment'); for (const i of ['armor/iron-helmet', 'weapons/iron-sword', 'armor/chain-mail', 'armor/iron-boots']) { e.add(i); e.equip(i) } return Object.keys(window.__game.world.getEntity('player').sprite.rig.worn).length === 4 })()`, 'equipping four things')
    await app.waitForGame(`['gear:head', 'gear:main-hand', 'gear:body', 'gear:feet:footBack', 'gear:feet:footFront'].every((n) => ${sheetOf('player')}?.loaded.rig.parts.some((p) => p.name === n))`, 'the hero to wear them', 30_000)
    const facts = await app.gameEval(`(() => { const r = ${sheetOf('player')}; const c = r.composed.clips; return { clips: Object.keys(c), withGear: Object.values(c).filter((k) => k.parts.every((p) => p['gear:head'] && p['gear:main-hand'])).length, total: Object.keys(c).length, swing: new Set(c.attack.parts.map((p) => Math.round(p['gear:main-hand'].angle))).size, hidden: r.overrides.hidden ?? [] } })()`)
    expect(['idle', 'run', 'jump', 'attack'].every((n) => facts.clips.includes(n)), `Animations with gear: ${facts.clips.join(', ')}`)
    expect(facts.withGear === facts.total, `Every animation should show the gear on every frame (${facts.withGear} of ${facts.total}).`)
    expect(facts.swing >= 3, `The sword should turn through the attack with the arm (${facts.swing} angles).`)
    expect(facts.hidden.includes('hat') && facts.hidden.includes('item'), `Hidden by gear: ${facts.hidden.join(', ')}`)
    await app.eval('new Promise((r) => setTimeout(r, 500))')
    await app.shot('playing')
    // Taken off: gone from the hero.
    await app.waitForGame(`window.__game.inventories.get('equipment').unequip('head')`, 'unequip')
    await app.waitForGame(`!${sheetOf('player')}.loaded.rig.parts.some((p) => p.name === 'gear:head') && !${sheetOf('player')}.overrides.hidden?.includes('hat')`, 'the helmet to come off (and the hat to show again)', 30_000)
    // Paused: a row's colors changed in the Data screen reach the game at once.
    await app.click({ text: 'Pause', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'paused'`, 'Pause', 10_000)
    await app.eval(`${GD}.changeTable('weapons', 'Gold sword look', (t) => ({ ...t, rows: t.rows.map((r) => (r.id === 'iron-sword' ? { ...r, wornColors: [{ from: '#c8d0e0', to: '#f0d060' }] } : r)) }))`)
    await app.waitForGame(`window.__game.world.getEntity('player').sprite.view.rigOverrides.gear['main-hand'].colors?.[0]?.[1] === '#f0d060'`, 'the recolor to reach the paused game')
    await app.eval('new Promise((r) => setTimeout(r, 600))')
    await app.shot('paused-recolor')
    await app.click({ text: 'Stop', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
  },
})

scenarios.push({
  name: 'Gear on a top-down character (8 facings) and a 3D model: try on in every facing, worn while playing in every facing, a 3D helmet and sword on bones',
  timeoutMs: 300_000,
  async run(t) {
    const { app } = t
    await newProject(t, '2d', 'UI gear top-down')
    await gearDemo(t, ['--ranger'])
    const RANGER = 'assets/ranger/ranger.rig.json'
    await app.waitFor(`${S}.rigs.getState().open(${JSON.stringify(RANGER)}).then((f) => !!f.doc)`, 'the Ranger', 30_000)
    await app.eval(`${S}.scene.getState().commit('Add Ranger', (doc) => ({ ...doc, entities: [...doc.entities, { id: 'ranger', name: 'Ranger', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { sprite: { image: ${JSON.stringify(RANGER)}, animation: 'walk' } } }] }))`)
    // Where held things go on this character (the hand, not the shoulder) and its own sword hidden, as the Gear view's More sets them.
    await app.eval(`${S}.rigs.getState().commit(${JSON.stringify(RANGER)}, 'Hands', (doc) => ({ ...doc, gear: { 'main-hand': { on: ['armFront'], at: [1.5, 6], hides: ['sword', 'swordLeftHand'] }, 'off-hand': { on: ['armBack'], at: [1.5, 5] } } }))`)
    await app.eval(`${S}.characters.getState().open(${JSON.stringify(RANGER)})`)
    await app.click({ text: 'Gear', selector: '[role=radio]' })
    await app.waitFor(`document.querySelectorAll('[data-testid=gear-facings] canvas').length === 8`, 'all eight facings side by side')
    for (const [slot, name] of [['Head', 'Ranger helm'], ['Body', 'Ranger mail'], ['Feet', 'Ranger boots'], ['Main hand', 'Great axe'], ['Off hand', 'Round shield']]) {
      await app.click({ text: slot, selector: 'nav[aria-label=Slots] button' })
      await app.click({ text: name, selector: 'button' })
    }
    await app.waitFor(`Object.keys(${tried(RANGER)}?.worn ?? {}).length === 5`, 'five things tried on')
    await settledShot(app, 'try-on-top-down')
    // In the game, what the Ranger's inventory holds (an owner named after the object) shows in every facing.
    await app.eval(`${S}.shell.getState().setScreen('world')`)
    const play = `[role=group][aria-label="Play controls"] button`
    await app.click({ text: 'Play', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play', 60_000)
    await app.waitForGame(`(() => { const e = window.__game.inventories.get('equipment', 'Ranger'); for (const i of ['armor/ranger-helm', 'armor/ranger-mail', 'weapons/great-axe', 'weapons/round-shield']) { e.add(i); e.equip(i) } return true })()`, 'equipping')
    await app.waitForGame(`${sheetOf('ranger')}?.loaded.rig.parts.some((p) => p.name === 'gear:off-hand')`, 'the Ranger to wear them', 30_000)
    const facings = await app.gameEval(`(() => { const c = ${sheetOf('ranger')}.composed.clips; return ['down', 'down-right', 'right', 'up-right', 'up'].map((v) => [v, !!c['walk@' + v]?.parts.every((p) => p['gear:head'] && p['gear:main-hand'])]) })()`)
    expect(facings.every(([, ok]) => ok), `Every drawn facing should wear the gear in every frame: ${JSON.stringify(facings)}`)
    await app.waitForGame(`(window.__game.world.getEntity('ranger').sprite.face(0, 1), true)`, 'facing up')
    await app.eval('new Promise((r) => setTimeout(r, 500))')
    await app.shot('playing-top-down')
    await app.click({ text: 'Stop', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')

    // 3D: the built-in hero (no sword of its own) wears a helmet and a sword on its bones.
    await newProject(t, '3d', 'UI gear 3D')
    await gearDemo(t)
    await app.eval(`${S}.scene.getState().commit('Add Knight', (doc) => ({ ...doc, entities: [...doc.entities, { id: 'knight', name: 'Knight', parent: null, enabled: true, transform: { position: [0, 0, 5], rotation: [0, 160, 0], scale: [1, 1, 1] }, components: { model: { file: 'builtin:hero?sword=0', height: 1.8, anchor: 'bottom' } } }] }))`)
    await app.click({ text: 'Play', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play', 60_000)
    await app.waitForGame(`(() => { const e = window.__game.inventories.get('equipment', 'Knight'); for (const i of ['armor/iron-helmet', 'weapons/iron-sword']) { e.add(i); e.equip(i) } return true })()`, 'equipping the Knight')
    await app.waitForGame(`(() => { const v = window.__game.world.getEntity('knight').model.view; const g = v.gear; let n = 0; v.object.traverse((o) => { if (o.name.startsWith('gear:')) n++ }); return g.head && g['main-hand'] && n >= 2 })()`, 'the helmet and sword on the Knight\'s bones', 30_000)
    const bones = await app.gameEval(`(() => { const out = {}; window.__game.world.getEntity('knight').model.view.object.traverse((o) => { if (o.name.startsWith('gear:')) out[o.name] = o.parent.name }); return out })()`)
    expect(bones['gear:head'] && bones['gear:main-hand'], `Gear on bones: ${JSON.stringify(bones)}`)
    await app.eval('new Promise((r) => setTimeout(r, 800))')
    await app.shot('playing-3d')
    await app.click({ text: 'Stop', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
  },
})
// --- gear on characters baked from 3D (docs/design/2026-12-10-baked-gear.md) ---------------------------------

const BAKE = 'window.__foliageBake'
/** Saves the data-URL pictures of a dev-hook answer as PNGs in .shots/baked-gear (frame strips to look at). */
function saveStrips(t, prefix, sheets) {
  const dir = join(t.root, '.shots', 'baked-gear')
  mkdirSync(dir, { recursive: true })
  for (const [name, url] of Object.entries(sheets)) writeFileSync(join(dir, `${prefix}-${name}.png`.replace(/[^\w.-]+/g, '_')), Buffer.from(url.split(',')[1], 'base64'))
}
/** Waits until a recipe's bake (and its gear layers) finished; returns its status. */
async function bakedWithGear(app, recipe, layers, timeoutMs = 600_000) {
  const status = `${S}.bake.getState().statuses[${JSON.stringify(recipe)}]`
  for (const until = Date.now() + timeoutMs; ; ) {
    const s = await app.eval(`(() => { const s = ${status}; return s ? { state: s.state, label: s.label, done: s.done, total: s.total, error: s.error, gear: s.gear ?? [], warnings: s.warnings } : null })()`)
    if (process.env.FOLIAGE_UI_VERBOSE) console.log(JSON.stringify(s))
    if (s && s.state === 'done' && s.gear.filter((g) => g.state === 'ready').length >= layers) return s
    expect(!s || s.state !== 'error', `${recipe} failed: ${s?.error}`)
    expect(!s || s.state !== 'done' || !s.gear.some((g) => g.state === 'error'), `${recipe}: a gear layer failed: ${JSON.stringify(s?.gear.filter((g) => g.state === 'error'))}`)
    expect(Date.now() < until, `Timed out waiting for ${recipe} with ${layers} gear layers (${JSON.stringify(s)}).`)
    await new Promise((r) => setTimeout(r, 2000))
  }
}

scenarios.push({
  name: 'Gear on characters baked from 3D: a ranger (side view, and top-down in 8 facings) wears a helmet, a sword, a shield on the far arm and a cape that swings, in every animation and facing',
  timeoutMs: 1_200_000,
  async run(t) {
    const { app } = t
    const dir = await newProject(t, '2d', 'UI baked gear')
    execFileSync(process.execPath, [join(t.root, 'scripts', 'make-baked-gear-demo.mjs'), dir], { stdio: 'ignore' })
    await app.waitFor(`${GD}.getTable('armor')?.rows.length === 2 && ${GD}.getInventory('equipment')?.slots.length === 4`, 'the gear tables', 30_000)
    const SIDE = 'assets/sprites/ranger-side.bake.json'
    const TOP = 'assets/sprites/ranger-topdown.bake.json'
    const side = await bakedWithGear(app, SIDE, 5)
    expect(side.gear.every((g) => g.state === 'ready'), `Side gear layers: ${JSON.stringify(side.gear)}`)
    const worn = { head: 'armor/iron-helmet', back: 'armor/royal-cape', 'main-hand': 'weapons/iron-sword', 'off-hand': 'weapons/round-shield' }
    const looked = await app.eval(`${BAKE}.gear(${JSON.stringify(SIDE)}, ${JSON.stringify(worn)}, { scale: 4 })`, 300_000)
    saveStrips(t, 'side', looked.sheets)
    if (process.env.FOLIAGE_UI_VERBOSE) console.log(looked.facts.join('\n'))
    const index = () => JSON.parse(readFileSync(join(dir, 'assets/sprites/ranger-side.gear.json'), 'utf8'))
    const before = index()
    expect(before.layers.length === 5 && before.layers.every((l) => existsSync(join(dir, 'assets/sprites', l.image)) && existsSync(join(dir, 'assets/sprites', l.depth))), `The gear index lists every layer and its files: ${JSON.stringify(before.layers.map((l) => l.image))}`)

    // The pixel-art screen's Gear section: try things on, every slot listed.
    await app.eval(`${BAKE}.open({ recipePath: ${JSON.stringify(SIDE)} })`)
    await app.waitFor(`document.querySelector('[role=region][aria-label="Pixel art from a 3D model"]') && document.body.innerText.includes('Main hand')`, 'the Gear section')
    await app.eval(`${S}.bake.getState().patchSession({ wearing: ${JSON.stringify(worn)}, animation: 'Attack' })`)
    await app.eval('new Promise((r) => setTimeout(r, 2500))')
    await app.shot('pixel-art-screen-gear')

    // A fit changed (the helmet a little lower, as the Move field writes it): only that layer is baked again.
    const bakedBefore = JSON.parse(readFileSync(join(dir, SIDE), 'utf8')).baked
    await app.eval(`(async () => { const t = await (await fetch('age-game://game/project/assets/models/ranger.motion.json', { cache: 'no-store' })).text(); const j = JSON.parse(t); j.gear.head.fits = { 'armor/iron-helmet': { at: [0, -0.012, 0] } }; await window.bridge.invoke('project:writeFile', 'assets/models/ranger.motion.json', JSON.stringify(j, null, 2)); return true })()`)
    await app.waitFor(`(() => { const s = ${S}.bake.getState().statuses[${JSON.stringify(SIDE)}]; return s?.state === 'baking' || s?.state === 'queued' })()`, 'the fit change to start a gear bake', 20_000).catch(() => null)
    await bakedWithGear(app, SIDE, 5)
    const after = index()
    const changed = after.layers.filter((l) => before.layers.find((b) => b.slot === l.slot && b.item === l.item)?.baked !== l.baked).map((l) => l.item)
    expect(changed.length === 1 && changed[0] === 'armor/iron-helmet', `Only the helmet should be baked again after its fit changed (changed: ${changed.join(', ') || 'none'}).`)
    expect(JSON.parse(readFileSync(join(dir, SIDE), 'utf8')).baked === bakedBefore, 'The character itself should not be baked again for a gear fit.')

    // Playing: what the ranger's inventory has in slots that show is worn at once, swapped while playing.
    await app.eval(`${S}.shell.getState().setScreen('world')`)
    await app.eval(`${S}.scene.getState().commit('Add Ranger', (doc) => ({ ...doc, entities: [...doc.entities, { id: 'ranger', name: 'Ranger', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { sprite: { image: 'assets/sprites/ranger-side.sprite.json', animation: 'Attack' } } }] }))`)
    const play = `[role=group][aria-label="Play controls"] button`
    await app.click({ text: 'Play', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play', 60_000)
    const view = `window.__game.world.getEntity('ranger').sprite.view`
    await app.waitForGame(`(() => { const e = window.__game.inventories.get('equipment', 'Ranger'); for (const i of ['armor/iron-helmet', 'armor/royal-cape', 'weapons/iron-sword', 'weapons/round-shield']) { e.add(i); e.equip(i) } return true })()`, 'equipping the ranger')
    await app.waitForGame(`${view}.asset.path.includes('#gear=') && ${view}.asset.state === 'ready' && ['head', 'back', 'main-hand', 'off-hand'].every((s) => ${view}.asset.path.includes(s))`, 'the ranger to wear four things', 30_000)
    const problems = await app.gameEval(`${view}.sheet.problems`)
    expect(!problems.length, `No problems composing the gear: ${problems.join('; ')}`)
    await app.eval('new Promise((r) => setTimeout(r, 600))')
    await app.shot('playing-baked-gear')
    await app.waitForGame(`(window.__game.inventories.get('equipment', 'Ranger').unequip('head'), true)`, 'taking the helmet off')
    await app.waitForGame(`!${view}.asset.path.includes('"head"') && ${view}.asset.state === 'ready'`, 'the helmet to come off', 20_000)
    await app.waitForGame(`(window.__game.world.getEntity('ranger').sprite.wear('main-hand', 'weapons/gold-sword'), true)`, 'a gold sword from game code')
    await app.waitForGame(`${view}.asset.path.includes('gold-sword') && ${view}.asset.path.includes('#f0c850') && ${view}.asset.state === 'ready'`, 'the gold sword (recolored) in the hand', 20_000)
    await app.eval('new Promise((r) => setTimeout(r, 600))')
    await app.shot('playing-gold-sword')
    // Saved, stopped, played again and continued: the inventory dresses the baked ranger as it was.
    expect(await app.gameEval(`window.__game.save.write()`) === true, 'The game could not save.')
    await app.click({ text: 'Stop', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
    await app.click({ text: 'Play', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'playing'`, 'Play again', 60_000)
    await app.waitForGame(`window.__game.save.continue().then(() => true)`, 'Continue')
    await app.waitForGame(`(() => { const p = ${view}.asset.path; return ${view}.asset.state === 'ready' && ['back', 'iron-sword', 'off-hand'].every((s) => p.includes(s)) && !p.includes('"head"') })()`, 'Continue to dress the ranger as saved (no helmet, cape, sword, shield)', 30_000)
    await app.click({ text: 'Stop', selector: play })
    await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')

    const top = await bakedWithGear(app, TOP, 5)
    expect(top.gear.every((g) => g.state === 'ready'), `Top-down gear layers: ${JSON.stringify(top.gear)}`)
    const lookedTop = await app.eval(`${BAKE}.gear(${JSON.stringify(TOP)}, ${JSON.stringify(worn)}, { scale: 4 })`, 300_000)
    saveStrips(t, 'top', lookedTop.sheets)
    if (process.env.FOLIAGE_UI_VERBOSE) console.log(lookedTop.facts.join('\n'))
  },
})

/** The owner's own baked hero (a Blender model with motion packs), copied into a test project; skipped elsewhere. */
const OWNER_HERO = process.env.FOLIAGE_OWNER_HERO ?? join(homedir(), 'Documents/Foliage Projects/newtest')
scenarios.push({
  name: 'Gear on a baked hero made in Blender (a copy of the owner\'s newtest hero, side view): a helmet and a shield on the far arm in every animation (skipped when that project is not on this machine)',
  timeoutMs: 1_200_000,
  async run(t) {
    const { app } = t
    if (!existsSync(join(OWNER_HERO, 'assets/models/hero.glb'))) return
    const dir = await newProject(t, '2d', 'UI baked hero gear')
    execFileSync(process.execPath, [join(t.root, 'scripts', 'make-baked-gear-demo.mjs'), dir, '--no-recipes'], { stdio: 'ignore' })
    // A copy only: the owner's project is read, never written.
    for (const rel of ['assets/models/hero.glb', ...readdirSync(join(OWNER_HERO, 'assets/motion')).map((f) => `assets/motion/${f}`)]) {
      mkdirSync(join(dir, rel, '..'), { recursive: true })
      writeFileSync(join(dir, rel), readFileSync(join(OWNER_HERO, rel)))
    }
    const sidecar = JSON.parse(readFileSync(join(OWNER_HERO, 'assets/models/hero.motion.json'), 'utf8'))
    sidecar.gear = JSON.parse(process.env.FOLIAGE_HERO_GEAR ?? JSON.stringify({ head: { bone: 'Head', at: [0, 0.18, -0.005], rot: [-8, 0, 0], scale: 1.28 }, 'off-hand': { bone: 'hand_l', at: [0, 0.06, 0], rot: [0, 0, 90] } }))
    writeFileSync(join(dir, 'assets/models/hero.motion.json'), JSON.stringify(sidecar, null, 2))
    const recipe = JSON.parse(readFileSync(join(OWNER_HERO, 'assets/sprites/hero.bake.json'), 'utf8'))
    delete recipe.outputs
    delete recipe.baked
    recipe.gear = ['head=armor/iron-helmet', 'off-hand=weapons/round-shield']
    mkdirSync(join(dir, 'assets/sprites'), { recursive: true })
    writeFileSync(join(dir, 'assets/sprites/hero.bake.json'), JSON.stringify(recipe, null, 2))
    const HERO_RECIPE = 'assets/sprites/hero.bake.json'
    await bakedWithGear(app, HERO_RECIPE, 2, 1_000_000)
    const looked = await app.eval(`${BAKE}.gear(${JSON.stringify(HERO_RECIPE)}, { head: 'armor/iron-helmet', 'off-hand': 'weapons/round-shield' }, { scale: 3 })`, 600_000)
    saveStrips(t, 'hero', looked.sheets)
    if (process.env.FOLIAGE_UI_VERBOSE) console.log(looked.facts.join('\n'))
    const plain = await app.eval(`${BAKE}.gear(${JSON.stringify(HERO_RECIPE)}, {}, { scale: 3, animations: ['idle', 'attack'] })`, 600_000)
    saveStrips(t, 'hero-plain', plain.sheets)
  },
})

// The game palette (shared/kit2d/palette.ts): built-in tiles and kit things in the game's own colors.
scenarios.push({
  name: 'Game palette (2D): a new game starts with one, the Colors button of a tile map opens it, Cancel changes nothing, a mood picked and saved repaints the map and the kit things',
  timeoutMs: 180_000,
  async run(t) {
    const { app } = t
    const folder = await newProject(t, '2d', 'UI Palette')
    const file = join(folder, 'art', 'palette.json')
    const preset = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).preset : null)
    expect(preset() === 'kit', `A new 2D game does not start with the kit palette (${preset()}).`)
    const made = await app.eval(`window.__foliageTilemap.actions.createTilemap({ start: 'village', size: [48, 36], seed: 3, select: false }).then((r) => ({ id: r.id, file: r.file }))`, 90_000)
    await app.eval(`${S}.scene.getState().select(${JSON.stringify(made.id)}, 'replace')`)
    await app.waitFor(`document.querySelector('[data-testid=palette-row]')?.textContent.includes('Bright')`, 'the Colors row of the tile map (Bright)')
    await app.click('[data-testid=palette-open]')
    await app.waitFor(`document.querySelector('[data-testid=palette-dialog]')`, 'the Game palette dialog')
    // Trying a mood and cancelling leaves the file and the saved colors as they were.
    await app.click({ text: 'Dusk', selector: '[data-testid=palette-dialog] button' })
    await app.click({ text: 'Cancel', selector: 'button' })
    await app.waitFor(`!document.querySelector('[data-testid=palette-dialog]')`, 'the dialog to close')
    expect(preset() === 'kit' && (await app.eval(`${S}.palette.getState().saved?.preset`)) === 'kit', 'Cancel changed the palette.')
    // Picked and saved: the file, the saved colors and the row say so.
    await app.click('[data-testid=palette-open]')
    await app.waitFor(`document.querySelector('[data-testid=palette-dialog]')`, 'the dialog again')
    await app.click({ text: 'Autumn', selector: '[data-testid=palette-dialog] button' })
    await app.shot('palette-dialog')
    await app.click('[data-testid=palette-save]')
    await app.waitFor(`${S}.palette.getState().saved?.preset === 'autumn' && !document.querySelector('[data-testid=palette-dialog]')`, 'the palette to be saved')
    const until = Date.now() + 10_000
    while (preset() !== 'autumn' && Date.now() < until) await new Promise((r) => setTimeout(r, 100))
    expect(preset() === 'autumn', `The palette file says ${preset()}.`)
    await app.waitFor(`document.querySelector('[data-testid=palette-row]')?.textContent.includes('Autumn')`, 'the Colors row to say Autumn')
    await app.shot('palette-saved')
  },
})

// A real Claude turn (paid; only with FOLIAGE_LIVE_AGENT=1): Claude makes a fitting baked item by itself.
scenarios.push({
  name: 'Claude makes gear for a baked character: a wizard hat modeled, fitted on the skeleton, baked and checked in every animation (live turn, only with FOLIAGE_LIVE_AGENT=1)',
  timeoutMs: 2_400_000,
  async run(t) {
    const { app } = t
    if (process.env.FOLIAGE_LIVE_AGENT !== '1') return
    const dir = await newProject(t, '2d', 'UI baked gear by Claude')
    execFileSync(process.execPath, [join(t.root, 'scripts', 'make-baked-gear-demo.mjs'), dir], { stdio: 'ignore' })
    rmSync(join(dir, 'assets/sprites/ranger-topdown.bake.json'))
    await app.waitFor(`${GD}.getTable('armor')?.rows.length === 2`, 'the gear tables', 30_000)
    const SIDE = 'assets/sprites/ranger-side.bake.json'
    await bakedWithGear(app, SIDE, 5)
    const turn = await app.call('dev:chat', { text: 'The ranger (pixel art assets/sprites/ranger-side.bake.json, made from assets/models/ranger.glb) should be able to wear a pointed wizard hat. Add a "Wizard hat" to the Armor table for the Head slot, make its 3D piece so it sits right on the ranger\'s head, and check it in every animation with pictures. Fix anything that doesn\'t line up.', timeoutMs: 2_000_000 }, 2_100_000)
    console.log(JSON.stringify({ outcome: turn?.outcome, error: turn?.error, wallMs: turn?.wallMs, usage: turn?.usage, model: turn?.model, tools: (turn?.tools ?? []).map((x) => x.name ?? x).slice(0, 60) }))
    const hat = await app.waitFor(`${GD}.getTable('armor')?.rows.find((r) => /wizard/i.test(r.name ?? r.id) && r.wornModel)`, 'a wizard hat row with a worn model', 60_000)
    expect(existsSync(join(dir, hat.wornModel)), `Its worn model ${hat.wornModel} exists`)
    await bakedWithGear(app, SIDE, 6)
    const looked = await app.eval(`${BAKE}.gear(${JSON.stringify(SIDE)}, { head: 'armor/${hat.id}' }, { scale: 4 })`, 300_000)
    saveStrips(t, 'claude-hat', looked.sheets)
    console.log(looked.facts.join('\n'))
  },
})

scenarios.push({
  name: 'AI accounts opens from chat and distinguishes setup from a working chat provider',
  env: { FOLIAGE_SCRIPTED_ONLY: '1' },
  async run(t) {
    const { app } = t
    await newProject(t, '2d', 'Accounts')
    const agent = S + '.agent'
    await app.waitFor(agent + '.getState().providers && !' + agent + '.getState().statusLoading', 'initial status')
    // Fake account changes in this disposable renderer. Never log in or send a turn.
    const status = (authenticated, problem) => app.eval(`${agent}.setState(s => ({
      providers: s.providers.map(p => p.id === 'codex' ? { ...p, installed: true,
        authenticated: ${authenticated}, problem: ${JSON.stringify(problem)} } : p)
    }))`)
    await status(false, 'Sign in with ChatGPT')
    await app.click('[data-agent-panel] button[aria-label="More"]')
    await app.click({ text: 'AI accounts', selector: '[role=menuitem]' })
    const card = `document.querySelector('[data-settings-section=ai-accounts] section[aria-label=Codex]')`
    const signIn = `Array.from(${card}?.querySelectorAll('button') ?? []).some(b => b.textContent.includes('Sign in with ChatGPT'))`
    await app.waitFor(signIn, 'the Codex sign-in button')
    expect(!(await app.eval(card + ".innerText.includes('Check editor tools')")), 'Tool check requires sign-in.')
    await status(true, null)
    await app.waitFor(card + "?.innerText.includes('Check editor tools')", 'tool check available after sign-in')
    await app.waitFor(card + "?.innerText.includes('Signed in with ChatGPT')", 'ChatGPT sign-in')
    expect(!(await app.eval(signIn)), 'The sign-in button should disappear after sign-in.')
    // Claude Code signs in from here too, with a button (no terminal command to copy).
    const claude = (authenticated) => app.eval(`${agent}.setState(s => ({
      providers: s.providers.map(p => p.id === 'claude' ? { ...p, installed: true, executablePath: p.executablePath ?? 'claude',
        authenticated: ${authenticated}, problem: ${authenticated ? 'null' : "'Claude Code is not signed in.'"} } : p)
    }))`)
    const claudeCard = `document.querySelector('[data-settings-section=ai-accounts] section[aria-label="Claude Code"]')`
    const claudeSignIn = `Array.from(${claudeCard}?.querySelectorAll('button') ?? []).some(b => b.textContent.includes('Sign in with Claude'))`
    await claude(false)
    await app.waitFor(claudeSignIn, 'the Claude Code sign-in button')
    expect(!(await app.eval(claudeCard + ".querySelector('code')")), 'No terminal command to sign in.')
    await claude(true)
    await app.waitFor(`!(${claudeSignIn})`, 'the Claude sign-in button gone after sign-in')
    await settledShot(app, 'accounts')
  },
})

scenarios.push({
  name: 'Stop asks first (Keep working, Stop), Esc in the chat box never stops, and Settings turns the question off',
  env: { FOLIAGE_SCRIPTED_ONLY: '1' },
  async run(t) {
    const { app } = t
    await newProject(t, '2d', 'Stop asks')
    const agent = S + '.agent'
    await app.waitFor(agent + '.getState().providers && !' + agent + '.getState().statusLoading', 'initial status')
    // A reply that looks like it is working (nothing is sent; Stop finds no real reply to end).
    await app.eval(`${agent}.setState(s => ({
      providers: s.providers.map(p => ({ ...p, installed: true, authenticated: true, problem: null })),
      threads: s.threads.map(x => x.id === s.activeThreadId ? { ...x, running: true, subAgents: [{ id: 'h1', title: 'Draw the katana', state: 'working' }, { id: 'h2', title: 'Write the dash', state: 'working' }] } : x),
    }))`)
    const running = agent + '.getState().threads.find(x => x.id === ' + agent + '.getState().activeThreadId).running'
    await app.waitFor(`document.querySelector('[data-agent-panel] button[aria-label="Stop"]')`, 'the Stop button')
    // Esc in the chat box does nothing to the reply.
    await app.eval(`document.querySelector('[data-agent-panel] textarea').focus()`)
    await app.key('Escape')
    await new Promise((r) => setTimeout(r, 300))
    expect(await app.eval(running), 'Esc stopped the reply.')
    expect(!(await app.eval(agent + '.getState().stopAsk')), 'Esc asked to stop.')
    // Stop asks first, and names the helpers that stop with it.
    const dialog = `[role=alertdialog]`
    await app.click('[data-agent-panel] button[aria-label="Stop"]')
    await app.waitFor(`document.querySelector('${dialog}')?.innerText.includes('Stop this reply?')`, 'the stop question')
    expect(await app.eval(`document.querySelector('${dialog}').innerText.includes('its 2 sub-agents')`), 'The question should mention the 2 working sub-agents.')
    await settledShot(app, 'stop-asks')
    await app.click({ text: 'Keep working', selector: dialog + ' button' })
    await app.waitFor(`!document.querySelector('${dialog}')`, 'the question closed')
    expect(await app.eval(running) && !(await app.eval(agent + '.getState().stopAsk')), 'Keep working should leave the reply running.')
    await app.click('[data-agent-panel] button[aria-label="Stop"]')
    await app.waitFor(`document.querySelector('${dialog}')`, 'the stop question again')
    await app.click({ text: 'Stop', selector: dialog + ' button' })
    await app.waitFor(`!document.querySelector('${dialog}')`, 'the question closed after Stop')
    // Settings › AI accounts: on by default; off means Stop stops at once.
    expect(await app.eval(agent + '.getState().confirmStop'), 'Asking should be on by default.')
    await app.click('[data-agent-panel] button[aria-label="More"]')
    await app.click({ text: 'AI accounts', selector: '[role=menuitem]' })
    const toggle = `[data-settings-section=ai-accounts] button[role=switch][aria-label="Ask before stopping a reply"]`
    await app.waitFor(`document.querySelector('${toggle}')?.getAttribute('aria-checked') === 'true'`, 'the setting, on')
    await settledShot(app, 'stop-setting')
    await app.click(toggle)
    await app.waitFor(`!${agent}.getState().confirmStop`, 'the setting turned off')
    await app.key('Escape')
    await app.waitFor(`!document.querySelector('[data-settings-section]')`, 'Settings closed')
    await app.click('[data-agent-panel] button[aria-label="Stop"]')
    await new Promise((r) => setTimeout(r, 300))
    expect(!(await app.eval(`document.querySelector('${dialog}')`)), 'With asking off, Stop should not ask.')
  },
})

scenarios.push({
  name: 'Long chat keeps earlier approvals visible and offers only the latest experiment suggestion',
  async run(t) {
    const { app } = t
    await newProject(t, '3d', 'Long chat')
    const agent = S + '.agent'
    await app.waitFor(agent + '.getState().providers && !' + agent + '.getState().statusLoading', 'initial status')
    // Simulate a pending request well above the viewport and two suggestions
    // separated by several groups. Nothing is sent or approved.
    await app.eval(`(() => {
      const items = Array.from({ length: 96 }, (_, n) => ({ kind: 'notice', id: 'info' + n, tone: 'info', text: 'Step ' + n }))
      items[0] = { kind: 'user', id: 'question', text: 'Change the lighting' }
      items[1] = { kind: 'tool', id: 'tool', name: 'Edit', title: 'Edit lighting', toolKind: 'edit',
        input: { file_path: 'lights.ts' }, status: 'running', output: '', permission: { requestId: 'lights', state: 'pending' } }
      items[2] = { kind: 'text', id: 'first', text: 'Try separately? An older idea.' }
      items[63] = { kind: 'text', id: 'latest', text: 'Try separately? The latest idea.' }
      ${agent}.setState(s => ({
        providers: s.providers.map(p => p.id === 'claude' ? { ...p, installed: true, authenticated: true, problem: null } : p),
        threads: s.threads.map(x => x.id === s.activeThreadId ? { ...x, items } : x)
      }))
    })()`)
    const cards = "document.querySelectorAll('[data-testid=suggested-experiment]')"
    await app.waitFor(cards + ".length === 1 && " + cards + "[0].parentElement.textContent.includes('latest idea')", 'one suggestion on the latest reply')
    await app.waitFor("document.querySelector('[data-agent-panel] [role=alert]')?.innerText.includes('Approval needed')", 'the offscreen approval')
    await app.click({ text: 'Review', selector: '[data-agent-panel] [role=alert] button' })
    await app.waitFor("document.querySelector('[data-pending-permission=lights]')?.contains(document.activeElement)", 'the focused approval')
    await app.eval(`${agent}.setState(s => ({ threads: s.threads.map(x => x.id === s.activeThreadId
      ? { ...x, items: x.items.concat({ kind: 'user', id: 'answer', text: 'Keep this version' }) } : x) }))`)
    await app.waitFor(cards + '.length === 0', 'the previous suggestion to disappear')
  },
})

scenarios.push({
  name: 'Codex scripted reply streams, changes the live scene, saves and undoes its own edit',
  env: { FOLIAGE_SCRIPTED_ONLY: '1' },
  async run(t) {
    const { app } = t
    const dir = await newProject(t, '3d', 'Codex edit')
    const file = join(dir, 'scenes', 'main.scene.json')
    const before = readFileSync(file, 'utf8')
    const agent = S + '.agent'
    await app.waitFor(agent + '.getState().providers && !' + agent + '.getState().statusLoading', 'initial status')
    await app.call('dev:scriptNext', { provider: 'codex', calls: [
      ['describe_scene', {}], ['create_entity', { preset: 'box', name: 'Codex crate' }],
    ] })
    // Use a synthetic account and the development reply script.
    await app.eval(`${agent}.setState(s => ({
      providers: s.providers.map(p => ({ ...p, installed: true, authenticated: true, problem: null })),
      threads: s.threads.map(x => x.id === s.activeThreadId ? { ...x, provider: 'codex' } : x)
    }))`)
    expect(await app.eval(agent + ".getState().send('Add a crate')"), 'Scripted Codex turn was refused')
    await app.waitFor(agent + '.getState().threads.every(t => !t.running && !t.finishing)', 'the reply checkpoint')
    await app.waitFor("document.body.innerText.includes('Scripted Codex reply complete.')", 'streamed Codex text')
    expect(entityNames(readFileSync(file, 'utf8')).includes('Codex crate'), 'Missing saved Codex edit')
    await app.click({ text: 'Undo Codex’s changes', selector: 'button' })
    const dialog = 'section[aria-label="Undo Codex’s changes"]'
    await app.waitFor(`document.querySelector('${dialog}')`, 'undo confirmation')
    await settledShot(app, 'codex-undo')
    await app.click({ text: 'Undo changes', selector: dialog + ' button' })
    await app.waitFor("document.body.innerText.includes('Codex’s changes from this reply were undone')", 'the restored scene')
    expect(readFileSync(file, 'utf8') === before, 'Undo did not restore the original scene exactly.')
  },
})

scenarios.push({
  name: 'Codex writes and fixes game code after asking, the game runs it, and Undo takes it all back',
  env: { FOLIAGE_SCRIPTED_ONLY: '1' },
  async run(t) {
    const { app } = t
    const dir = await newProject(t, '3d', 'Codex code')
    const scene = join(dir, 'scenes', 'main.scene.json')
    const file = join(dir, 'behaviors', 'Spinner.ts')
    const before = readFileSync(scene, 'utf8')
    const agent = S + '.agent'
    const code = "import { defineBehavior } from 'engine'\n\nexport default defineBehavior({\n  name: 'Spinner',\n  params: {},\n  setup({ entity }) {\n    return { update(dt) { entity.rotatoin.y += dt } }\n  },\n})\n"
    await app.waitFor(agent + '.getState().providers && !' + agent + '.getState().statusLoading', 'initial status')
    await app.call('dev:scriptNext', { provider: 'codex', calls: [
      ['find_files', { pattern: '*.scene.json' }],
      ['write_file', { file_path: 'behaviors/Spinner.ts', content: code }],
      ['edit_file', { file_path: 'behaviors/Spinner.ts', edits: [{ old_string: 'rotatoin', new_string: 'rotation' }] }],
      ['check_game_code', { behaviors: true }],
      ['create_entity', { preset: 'box', name: 'Spinning crate', components: { behaviors: { Spinner: {} } } }],
      ['play_game', { capture: true, stop: true }],
    ] })
    await app.eval(`${agent}.setState(s => ({
      providers: s.providers.map(p => ({ ...p, installed: true, authenticated: true, problem: null })),
      threads: s.threads.map(x => x.id === s.activeThreadId ? { ...x, provider: 'codex', settings: { ...x.settings, permissionMode: 'ask' } } : x)
    }))`)
    expect(await app.eval(agent + ".getState().send('Make a crate that spins')"), 'Scripted Codex turn was refused')
    await app.waitFor("document.body.innerText.includes('Write this file?')", 'the question about the new file')
    expect(!existsSync(file), 'The file was written before it was allowed')
    await settledShot(app, 'codex-code-write')
    await app.click({ text: 'Allow', selector: '[data-pending-permission] button' })
    await app.waitFor("document.body.innerText.includes('Apply this edit?')", 'the question about the fix')
    await settledShot(app, 'codex-code-edit')
    await app.click({ text: 'Allow', selector: '[data-pending-permission] button' })
    await app.waitFor(agent + '.getState().threads.every(t => !t.running && !t.finishing)', 'the end of the reply')
    await app.waitFor("document.body.innerText.includes('Scripted Codex reply complete.')", 'every call to succeed')
    const outputs = JSON.parse(await app.eval(`JSON.stringify(${agent}.getState().threads.flatMap(t => t.items).filter(i => i.kind === 'tool').map(i => [i.name, i.output]))`))
    const output = (name) => outputs.find(([n]) => n === name)?.[1] ?? ''
    expect(output('Glob').includes('scenes/main.scene.json'), 'The scene was not found')
    expect(output('Write').includes('rotatoin'), `The mistake was not reported with the write: ${output('Write')}`)
    expect(!output('MultiEdit').includes('error'), `The fixed file was still reported: ${output('MultiEdit')}`)
    expect(output('mcp__engine__check_game_code').includes('Spinner'), 'The new behavior was not found')
    expect(!/behavior .*(not found|missing)/i.test(output('mcp__engine__play_game')), output('mcp__engine__play_game'))
    expect(readFileSync(file, 'utf8') === code.replace('rotatoin', 'rotation'), 'The code on disk is not what was allowed')
    await settledShot(app, 'codex-code-done')
    const dialog = 'section[aria-label="Undo Codex’s changes"]'
    await app.click({ text: 'Undo Codex’s changes', selector: 'button' })
    await app.waitFor(`document.querySelector('${dialog}')`, 'undo confirmation')
    await app.click({ text: 'Undo changes', selector: dialog + ' button' })
    await app.waitFor("document.body.innerText.includes('Codex’s changes from this reply were undone')", 'the restored game')
    expect(!existsSync(file) && readFileSync(scene, 'utf8') === before, 'Undo left some of the reply’s work.')
  },
})

scenarios.push({
  name: 'Codex asks before commands and packages, Undo covers a build folder, and File › Packages lists and removes one',
  env: { FOLIAGE_SCRIPTED_ONLY: '1' },
  async run(t) {
    const { app } = t
    const dir = await newProject(t, '3d', 'Codex commands')
    // A package as npm would have put it there: this test never goes online.
    const own = join(dir, 'node_modules', 'tiny-names')
    mkdirSync(own, { recursive: true })
    writeFileSync(join(own, 'package.json'), JSON.stringify({ name: 'tiny-names', version: '1.2.0', license: 'MIT', description: 'Makes up names for places and people', main: 'index.js' }))
    writeFileSync(join(own, 'index.js'), "export const place = () => 'Honeybell'\n")
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { 'tiny-names': '^1.2.0' } }))
    writeFileSync(join(dir, 'game.ts'), "import { defineGame } from 'engine'\nimport { place } from 'tiny-names'\n\nexport default defineGame(() => { console.log('Welcome to ' + place()) })\n")
    mkdirSync(join(dir, 'build'))
    const file = join(dir, 'build', 'level.txt')
    writeFileSync(file, 'mine')
    const agent = S + '.agent'
    const command = process.platform === 'win32' ? 'Set-Content build/level.txt theirs -NoNewline' : 'printf theirs > build/level.txt'
    await app.waitFor(agent + '.getState().providers && !' + agent + '.getState().statusLoading', 'initial status')
    await app.call('dev:scriptNext', { provider: 'codex', calls: [
      ['run_command', { command, description: 'Make the level harder' }],
      ['play_game', { stop: true }],
      ['install_packages', { packages: ['simplex-noise', 'alea'] }],
    ] })
    await app.eval(`${agent}.setState(s => ({
      providers: s.providers.map(p => ({ ...p, installed: true, authenticated: true, problem: null })),
      threads: s.threads.map(x => x.id === s.activeThreadId ? { ...x, provider: 'codex', settings: { ...x.settings, permissionMode: 'accept-edits' } } : x)
    }))`)
    expect(await app.eval(agent + ".getState().send('Make it harder')"), 'Scripted Codex turn was refused')
    await app.waitFor("document.body.innerText.includes('Run this command?')", 'the question about the command')
    expect(readFileSync(file, 'utf8') === 'mine', 'The command ran before it was allowed')
    await settledShot(app, 'codex-command')
    await app.click({ text: 'Allow', selector: '[data-pending-permission] button' })
    await app.waitFor("document.body.innerText.includes('Add these packages?')", 'the question about packages')
    expect(readFileSync(file, 'utf8') === 'theirs', 'The command did not run')
    await settledShot(app, 'codex-packages')
    await app.click({ text: 'Deny', selector: '[data-pending-permission] button' })
    await app.waitFor(agent + '.getState().threads.every(t => !t.running && !t.finishing)', 'the end of the reply')
    const outputs = JSON.parse(await app.eval(`JSON.stringify(${agent}.getState().threads.flatMap(t => t.items).filter(i => i.kind === 'tool').map(i => [i.name, i.output]))`))
    const played = outputs.find(([n]) => n === 'mcp__engine__play_game')?.[1] ?? ''
    expect(played.includes('Welcome to Honeybell'), `The game did not use its package: ${played}`)
    const dialog = 'section[aria-label="Undo Codex’s changes"]'
    await app.click({ text: 'Undo Codex’s changes', selector: 'button' })
    await app.waitFor(`document.querySelector('${dialog}')`, 'undo confirmation')
    await app.click({ text: 'Undo changes', selector: dialog + ' button' })
    await app.waitFor("document.body.innerText.includes('Codex’s changes from this reply were undone')", 'the restored file')
    expect(readFileSync(file, 'utf8') === 'mine', 'Undo did not bring the file in the build folder back')

    await app.eval(S + '.shell.setState({ packagesOpen: true })')
    const packages = '[data-testid="packages"]'
    await app.waitFor(`document.querySelector('${packages}')?.innerText.includes('tiny-names')`, 'the list of packages')
    await settledShot(app, 'packages')
    await app.click(packages + ' button[aria-label="Remove tiny-names"]')
    await app.waitFor(`document.querySelector('${packages}')?.innerText.includes('No packages yet')`, 'the package to be removed', 60_000)
    expect(!existsSync(own) && !readFileSync(join(dir, 'package.json'), 'utf8').includes('tiny-names'), 'The package is still there')
    await settledShot(app, 'packages-empty')
  },
})

scenarios.push({
  name: 'Sub-agents ask to start, show how many work and are done, and stay with the reply',
  env: { FOLIAGE_SCRIPTED_ONLY: '1' },
  async run(t) {
    const { app } = t
    const file = join(await newProject(t, '3d', 'Sub-agents'), 'scenes', 'main.scene.json')
    const before = readFileSync(file, 'utf8')
    const agent = S + '.agent'
    const strip = '[data-testid="sub-agents"]'
    const says = (text) => `document.querySelector('${strip}')?.innerText.includes(${JSON.stringify(text)})`
    await app.waitFor(agent + '.getState().providers && !' + agent + '.getState().statusLoading', 'initial status')
    await app.call('dev:scriptNext', { provider: 'codex', helper: { waitMs: 3000, calls: [['create_entity', { preset: 'box', name: 'Part' }]] }, calls: [
      ['run_sub_agents', { agents: [
        { title: 'Village houses', task: 'Build four small timber houses around the square at 0, 0, 0. Warm brown walls, red roofs.' },
        { title: 'Trees and flowers', task: 'Plant a loose ring of trees 20 m from the square, with flowers by the paths.' },
        { title: 'Market stalls', task: 'Three stalls along the south side of the square, each with its own goods.' },
      ] }],
    ] })
    await app.eval(`${agent}.setState(s => ({
      providers: s.providers.map(p => ({ ...p, installed: true, authenticated: true, problem: null })),
      threads: s.threads.map(x => x.id === s.activeThreadId ? { ...x, provider: 'codex' } : x)
    }))`)
    expect(await app.eval(agent + ".getState().send('Build me a village')"), 'Scripted Codex turn was refused')
    await app.waitFor("document.body.innerText.includes('Start 3 sub-agents?')", 'the question')
    expect(!(await app.eval(`!!document.querySelector('${strip}')`)), 'Counted sub-agents before they were allowed')
    await settledShot(app, 'sub-agents-ask')
    await app.click({ text: 'Allow', selector: '[data-pending-permission] button' })
    await app.waitFor(says('3 sub-agents working'), 'all three at work')
    await app.waitFor(says('2 sub-agents working · 1 done'), 'one done')
    await app.click(strip + ' button')
    await app.waitFor(says('Market stalls'), 'their names')
    await settledShot(app, 'sub-agents-working')
    await app.waitFor(agent + '.getState().threads.every(t => !t.running && !t.finishing)', 'the end of the reply')
    await app.waitFor(`!document.querySelector('${strip}')`, 'the count to go with the reply')
    const metrics = '[data-testid="reply-metrics"]'
    expect(await app.eval(`document.querySelector('${metrics}').innerText.includes('3 sub-agents')`), 'The reply does not say it used sub-agents')
    await app.click(metrics)
    await app.waitFor("document.body.innerText.includes('3 sub-agents done')", 'how they ended')
    await settledShot(app, 'sub-agents-done')
    const parts = entityNames(readFileSync(file, 'utf8')).filter(n => n.startsWith('Part'))
    expect(parts.length === 3, `Their work is not in the saved scene (${parts.length} of 3)`)
    const dialog = 'section[aria-label="Undo Codex’s changes"]'
    await app.click({ text: 'Undo Codex’s changes', selector: 'button' })
    await app.waitFor(`document.querySelector('${dialog}')`, 'undo confirmation')
    await app.click({ text: 'Undo changes', selector: dialog + ' button' })
    await app.waitFor("document.body.innerText.includes('Codex’s changes from this reply were undone')", 'the restored scene')
    expect(readFileSync(file, 'utf8') === before, 'Undo left some of the sub-agents’ work.')
  },
})

scenarios.push({
  name: 'Codex asks before downloading 3D tools and respects Not now',
  env: { FOLIAGE_SCRIPTED_ONLY: '1', FOLIAGE_BLENDER_FAKE: 'missing', FOLIAGE_BLENDER_FAKE_DOWNLOAD: '1' },
  async run(t) {
    const { app } = t
    await newProject(t, '3d', 'Codex consent')
    const agent = S + '.agent'
    const builtIn = "window.__foliageConnections.getState().state?.programs?.find(p => p.id === 'blender')?.builtIn"
    await app.waitFor(builtIn + "?.state === 'absent'", '3D tools absent')
    await app.waitFor(agent + '.getState().providers && !' + agent + '.getState().statusLoading', 'initial status')
    await app.eval(`${agent}.setState(s => ({
      providers: s.providers.map(p => ({ ...p, installed: true, authenticated: true, problem: null })),
      threads: s.threads.map(x => x.id === s.activeThreadId ? { ...x, provider: 'codex' } : x)
    }))`)
    await app.call('dev:scriptNext', { provider: 'codex', calls: [['describe_model', { path: 'assets/hero.fbx' }]] })
    expect(await app.eval(agent + ".getState().send('Inspect the hero')"), 'Scripted Codex turn was refused')
    const card = "document.querySelector('[data-testid=three-d-tools-ask]')"
    await app.waitFor(card + "?.innerText.includes('Codex needs Foliage’s 3D tools to open hero.fbx')", 'Codex download approval')
    expect(await app.eval("document.querySelector('[data-agent-panel]').innerText.includes('Codex is working') && document.querySelector('[data-agent-panel] textarea').getAttribute('aria-label') === 'Message Codex while it works'"), 'The composer should identify the active provider')
    await settledShot(app, 'codex-approval')
    await app.click({ text: 'Not now', selector: '[data-testid=three-d-tools-ask] button' })
    await app.waitFor(agent + '.getState().threads.every(t => !t.running && !t.finishing)', 'reply ended')
    expect(await app.eval('!' + card + ' && ' + builtIn + ".state === 'absent'"), 'Declined download must stay off')
  },
})

scenarios.push({
  name: 'Switch AI providers in chat with an optional preview and separate models',
  env: { FOLIAGE_SCRIPTED_ONLY: '1' },
  async run(t) {
    const { app } = t
    await newProject(t, '3d', 'Provider switch')
    const agent = S + '.agent'
    const state = agent + '.getState()'
    const active = `${state}.threads.find(t => t.id === ${state}.activeThreadId)`
    await app.waitFor(`${state}.providers && !${state}.statusLoading`, 'initial status')
    const statuses = claude => app.eval(`${agent}.setState(s => ({ providers: s.providers.map(p => ({
      ...p, installed: p.id === 'codex' || ${claude}, authenticated: true, supported: true, problem: null,
      models: [{ id: p.id + '-model', label: p.id + ' model', description: null, efforts: ['medium'] }]
    })) }))`)
    const choose = async name => {
      await app.click('[data-agent-panel] button[aria-label^="AI provider:"]')
      await app.click({ text: name, selector: '[role=menuitemradio]' })
    }
    const send = async (provider, message) => {
      await app.call('dev:scriptNext', { provider, calls: [] })
      expect(await app.eval(`${state}.send(${JSON.stringify(message)})`), 'Scripted reply was refused')
      await app.waitFor(`!${active}.running && !${active}.finishing`, 'the reply checkpoint')
    }
    // An installation with only Codex must be able to leave the Claude setup screen.
    await statuses(false)
    await app.waitFor("document.body.innerText.includes('Connect Claude Code')", 'Claude setup')
    await choose('Codex')
    await app.waitFor(`${active}.provider === 'codex'`, 'Codex selection')
    await statuses(true)
    await app.click('[data-agent-panel] button[aria-label^="Model and reasoning"]')
    await app.click({ text: 'codex model', selector: 'button[role=radio]' })
    await app.key('Escape')
    await send('codex', 'Describe the scene')
    const before = await app.eval(`${active}.items.length`)
    await choose('Claude')
    const preview = "document.querySelector('[role=dialog]')?.innerText"
    await app.waitFor(preview + "?.includes('Scripted Codex reply complete.')", 'handoff preview')
    await settledShot(app, 'provider-preview')
    await app.click({ text: 'Include these messages', selector: '[role=dialog] button' })
    await app.waitFor(`${active}.provider === 'claude' && ${active}.pendingHandoff?.includes('Describe the scene')`, 'staged handoff')
    expect(await app.eval(`${active}.settings.model === null && ${active}.items.length === ${before}`), 'Switching must not send or reuse the Codex model')
    await send('claude', 'Keep the scene')
    await choose('Codex')
    await app.waitFor(preview + "?.includes('Keep the scene')", 'return preview')
    await app.click({ text: 'Switch without history', selector: '[role=dialog] button' })
    await app.waitFor(`${active}.provider === 'codex' && ${active}.pendingHandoff === ''`, 'return without history')
    expect(await app.eval(`${active}.settings.model === 'codex-model'`), 'Codex model was not restored')
    await send('codex', 'Continue')
    expect(await app.eval(`${active}.items.filter(i => i.kind === 'user').length === 3`), 'The conversation should retain all three requests')
  },
})

scenarios.push({
  name: 'Studio lighting waits for lit meshes in 2D and remains available to custom game code',
  async run(t) {
    const { app } = t
    await newProject(t, '2d')
    const selector = '[role=group][aria-label="Play controls"] button'
    async function play() {
      await app.click({ text: 'Play', selector })
      await app.waitFor(S + ".play.getState().status === 'playing'", 'Play', 60_000)
      await app.waitForGame('window.__game.totalFrames > 5', 'a few frames')
      expect(await app.gameEval('window.__game.view.scene.environment === null'), 'An empty 2D game built the studio map.')
    }
    await play()
    await app.gameEval("window.__game.spawn({ name: 'Lit box', components: { mesh: { shape: 'box' } } }).id")
    await app.waitForGame('window.__game.view.scene.environment?.isTexture', 'studio light for the new box')
    await app.click({ text: 'Stop', selector })
    await app.waitFor(S + ".play.getState().status === 'stopped'", 'Stop')
    await play()
    expect(await app.gameEval('window.__game.scene.environment?.isTexture'), 'Game code needs the original reflection map.')
    expect(await app.eval(S + '.play.getState().errorCount === 0'), 'Game errors during the lighting check.')
    await app.click({ text: 'Stop', selector })
  },
})

scenarios.push({
  name: 'Village plots get homes through Populate, with one undo for the group, and a farm opens by the door with imported tiles',
  timeoutMs: 150_000,
  async run(t) {
    const { app } = t
    await newProject(t, '2d')
    const map = await app.eval(`window.__foliageTilemap.actions.createTilemap({
      start: 'village', seed: 7, size: [80, 60], dress: false, select: false
    }).then(r => r.id)`, 60_000)
    const before = await app.eval(entityCount)
    const result = await app.call('tool:tilemap_edit', {
      map, ops: [{ op: 'populate', kind: ['building'], tag: 'house', seed: 7 }],
    })
    expect(!result.isError, result.text)
    const names = await app.eval(S + '.scene.getState().doc.entities.slice(' + before + ').map(e => e.name)')
    const houses = names.filter(n => /cottage|stone house|brick house|farmhouse/i.test(n)).map(n => n.replace(/ \d+$/, ''))
    expect(houses.length >= 3 && new Set(houses).size > 1, 'Expected varied homes on the village plots: ' + names.join(', '))
    expect(!names.some(n => /shop|inn|barn|tower/i.test(n)), 'A residential plot got a different building: ' + names.join(', '))
    await app.eval('document.activeElement?.blur()')
    await app.key('z', ['control'])
    await app.waitFor(entityCount + ' === ' + before, 'one undo to remove the homes and their props')
    await app.key('y', ['control'])
    await app.waitFor(entityCount + ' === ' + (before + names.length), 'redo to restore the group')
    const { checkGeneratedFarm } = await import('./generated-farm.mjs')
    await checkGeneratedFarm(t)
  },
})

scenarios.push({
  name: 'Honeybell Farm sells pumpkins and pie, continues both orders after Stop and starts fresh on replay',
  timeoutMs: 150_000,
  async run(t) {
    const { app } = t
    await app.waitFor("document.body.innerText.includes('New project')", 'the welcome screen')
    await app.click({ text: 'Play the Honeybell Farm demo' })
    await waitForEditor(t, 60_000)
    const play = '[role=group][aria-label="Play controls"] button'
    const rules = "window.__game.world.getEntity('game').get('GameRules').state"
    const x = "window.__game.world.getEntity('player').position.x"
    const y = "window.__game.world.getEntity('player').position.y"
    const cut = "window.__game.world.findByTag('wheat').filter(w => !w.enabled).length"
    const carrying = "window.__game.world.getEntity('pie').enabled"
    const roof = "window.__game.world.getEntity('home').sprite.opacity"
    const resize = async (wide) => {
      const before = await app.gameEval('innerWidth')
      await app.eval('document.activeElement?.blur()')
      await app.key('F11')
      await app.waitForGame(wide ? 'innerWidth > ' + before * 1.25 : 'innerWidth < ' + before * 0.8, wide ? 'a wide Play view' : 'a narrow Play view')
      await app.waitFor("!document.querySelector('[data-moving], [data-leaving]')", 'the panels to settle')
    }
    const compare = async (name) => {
      await settledShot(app, name + '-narrow')
      await resize(true)
      await settledShot(app, name + '-wide')
      await resize(false)
    }
    const text = (line) => app.waitForGame('document.body.innerText.includes(' + JSON.stringify(line) + ')', line)
    const start = async (resume) => {
      await app.click({ text: 'Play', selector: play })
      await app.waitForGame(rules + " === 'title'", 'the title card', 60_000)
      await text(resume ? 'Continue' : 'Start')
      await startFromTitle(app, rules, resume ? 'Continue' : 'Start')
    }
    const resume = async () => {
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor(S + ".play.getState().status === 'stopped'", 'Stop')
      await start(true)
    }
    const use = async (prompt) => {
      await text(prompt)
      await pressInGame(app, 'KeyE')
    }
    // Walk the path with actual movement input, including the stretch across the map chunk boundary.
    const walkTo = async (goal, axis = x) => {
      const delta = goal - await app.gameEval(axis)
      const key = axis === x ? (delta > 0 ? 'KeyD' : 'KeyA') : (delta > 0 ? 'KeyW' : 'KeyS')
      await app.call('game.input', { steps: [{ keys: [key], ms: Math.round(Math.abs(delta) * 250) }, { ms: 200 }] })
      await app.waitForGame('Math.abs(' + axis + ' - ' + goal + ') < 0.65', 'the farmer to reach ' + axis.slice(-1) + ' ' + goal)
    }
    const pick = async (n) => {
      await use('Water blossom')
      await app.waitForGame("window.__game.world.getEntity('vine-" + n + "').sprite.image.endsWith('/pumpkin-vine')", 'the blossom to ripen')
      await use('Pick pumpkin')
      await text(n + ' / 3')
    }

    await start(false)
    await settledShot(app, 'opening')
    await use('Fill watering can')
    await walkTo(-1.5)
    await pick(1)
    await resume()
    await text('1 / 3')
    await app.waitForGame("!window.__game.world.getEntity('vine-1').enabled && Math.abs(" + x + " + 1.5) < 0.65", 'the picked bed and checkpoint to be restored')
    await walkTo(1.5)
    await pick(2)
    await walkTo(4.5)
    await pick(3)
    await walkTo(9)
    await use('Sell harvest')
    await text('Find the wheat sign')
    await settledShot(app, 'market')
    await walkTo(-2)
    await text('Cut wheat below the gate')
    await app.waitForGame("window.__game.world.getEntity('wheat-sign').sprite.ready", 'the painted wheat sign')
    await compare('wheat-gate')
    await walkTo(-4.5, y)
    await use('Cut wheat')
    await text('1 / 3')
    await resume()
    await text('1 / 3')
    await app.waitForGame(cut + ' === 1 && Math.abs(' + y + ' + 4.5) < 0.65', 'the cut wheat and field checkpoint to be restored')
    await use('Cut wheat')
    await text('2 / 3')
    await use('Cut wheat')
    await text('Leave through the gate')
    await walkTo(-0.8, y)
    await text('Follow the path home')
    // Walk around the orchard. The roof should fade without offering the oven from behind.
    await walkTo(-12.85)
    await walkTo(5, y)
    await walkTo(-8.5)
    await text('Go around to the front door')
    await app.waitForGame(roof + ' < 0.5', 'the farmhouse to reveal the farmer')
    await compare('behind-farmhouse')
    await pressInGame(app, 'KeyE')
    expect(!await app.gameEval(carrying), 'The farmer baked through the back wall.')
    await walkTo(-12.85)
    await walkTo(-0.8, y)
    await walkTo(-8.5)
    await walkTo(0.15, y)
    await text('Bake at the farmhouse door')
    await app.waitForGame(roof + ' === 1', 'the farmhouse to come back into view')
    await use('Bake pumpkin pie')
    await app.waitForGame(carrying, 'the farmer to carry a pie')
    await resume()
    await text('Take the pie east to market')
    await app.waitForGame(carrying + ' && Math.abs(' + x + ' + 8.5) < 0.65', 'the baked pie and farmhouse checkpoint to be restored')
    await walkTo(-0.8, y)
    await walkTo(9)
    await text('Sell pumpkin pie')
    await compare('delivery')
    await use('Sell pumpkin pie')
    await app.waitForGame(rules + " === 'won'", 'the sale to win the game')
    await text('Play again')
    await startFromTitle(app, rules, 'Play again')
    await text('0 / 3')
    await text('Fill watering can')
    expect(await app.gameEval("window.__game.world.getEntity('vine-1').enabled"), 'The first blossom did not come back.')
    expect(await app.gameEval(cut + ' === 0 && !' + carrying), 'Replay kept wheat or the pie from the previous day.')
    const errors = await app.eval(S + ".play.getState().console.filter(l => l.level === 'error')")
    expect(!errors.length, 'Farm errors: ' + JSON.stringify(errors))
  },
})

async function openWebDemo(t, name) {
  const { app } = t
  await app.waitFor("document.body.innerText.includes('New project')", 'the welcome screen')
  await app.click({ text: 'Play the ' + name + ' demo' })
  await waitForEditor(t, 60_000)
  await app.click({ text: 'File', selector: 'button' })
  await app.click({ text: 'Export game', selector: '[role=menuitem]' })
  await app.click({ text: 'Web only', selector: '#export-game-form button' })
  await app.waitFor("document.querySelector('#export-game-form input.font-mono').value.endsWith(' (Web)')", 'a separate web destination')
  const folder = join(t.dir, name)
  await app.fill('#export-game-form input.font-mono', folder)
  await app.shot('form')
  await app.click({ text: 'Export', selector: '[role=dialog] button[type=submit]' })
  await app.waitFor("document.querySelector('[data-testid=export-done]')?.textContent.includes('Web ZIP')", 'the web ZIP')
  await app.shot('done')
  const files = readdirSync(folder)
  expect(files.length === 4 && files.some((f) => f.endsWith(' (Web).zip')) && existsSync(join(folder, 'web', 'index.html')), 'Unexpected files: ' + files)
  writeFileSync(join(folder, 'web', 'extra.txt'), 'not in the export')
  await app.click({ text: 'Preview web game', selector: '[role=dialog] button' })
  const preview = (action, params = {}) => app.call('dev:webPreview', { action, ...params })
  const read = async (code) => (await preview('eval', { code })).value
  const wait = async (code, what) => {
    const end = Date.now() + 30_000
    while (Date.now() < end) {
      if (await read(code).catch(() => false)) return
      await app.call('dev:wait', { ms: 100 })
    }
    throw new Error('Preview timed out waiting for ' + what + ': ' + await read('document.body.innerText').catch(() => 'no page'))
  }
  const text = (line) => wait('document.body.innerText.includes(' + JSON.stringify(line) + ')', line)
  const startPreview = async () => {
    await wait("!document.getElementById('foliage-loading') && window.__game?.world.getEntity('game')?.get('GameRules').state === 'title'", 'the title screen')
    for (let attempt = 0; attempt < 6; attempt++) {
      await preview('key', { key: 'Enter' })
      if (await read("window.__game.world.getEntity('game').get('GameRules').state === 'playing'")) return
    }
    throw new Error('Could not start from the title screen: ' + await read('[document.hasFocus(), document.body.innerText].join(" ")'))
  }
  await text('Start')
  await wait("!document.getElementById('foliage-loading')", 'the loading screen to clear')
  expect(await read("location.pathname === '/games/preview/index.html' && !window.bridge && !window.require"), 'Unexpected preview environment: ' + await read("[location.pathname, typeof window.bridge, typeof window.require].join(' ')"))
  expect(await read("fetch('extra.txt').then(r => r.status === 404)"), 'An extra file was served.')
  await startPreview()
  return { preview, read, wait, text, startPreview }
}

scenarios.push({
  name: 'Web only exports Honeybell Farm, previews the nested site, plays audio and continues after reload',
  async run(t) {
    const { app } = t
    const { preview, wait, text, startPreview } = await openWebDemo(t, 'Honeybell Farm')
    await text('Fill watering can')
    await preview('key', { key: 'E' })
    await text('Water the yellow blossoms')
    await wait("window.__game.soundSystem.stats()?.state === 'running'", 'audio playback')
    await preview('shot', { code: 'playing' })
    await preview('reload')
    await text('Continue')
    await startPreview()
    await text('Water the yellow blossoms')
    await preview('close')
    await app.click({ text: 'Done', selector: '[role=dialog] button' })
    const agent = await app.call('tool:export_game', { folder: join(t.dir, 'agent'), webOnly: true })
    expect(!agent.isError && agent.text.includes(' (Web).zip') && !agent.text.includes('Program:'), 'Agent web export failed: ' + agent.text)
  },
})

scenarios.push({
  name: 'Play checks catch a broken well, rerun after repair and preserve player saves',
  async run(t) {
    const { app } = t
    await app.waitFor("document.body.innerText.includes('New project')", 'the welcome screen')
    await app.click({ text: 'Play the Honeybell Farm demo' })
    await waitForEditor(t, 60_000)
    const path = await app.eval(S + '.project.getState().project.path')
    const key = 'foliage.playSave.v1:' + path.replaceAll('\\', '/').toLowerCase()
    const keys = [key, key + '#claude']
    const saves = () => app.eval(JSON.stringify(keys) + '.map(k => localStorage.getItem(k))')
    await app.eval(JSON.stringify(keys) + '.forEach((k,i) => localStorage.setItem(k, "keep"+i))')
    const open = async () => {
      await app.click({ text: 'Play', selector: 'button[aria-haspopup=menu]' })
      await app.click({ text: 'Play checks', selector: '[role=menuitem]' })
      await app.waitFor("document.querySelector('#play-checks input[aria-label=\"Check name\"]:enabled')", 'the Play checks editor')
    }
    const close = async () => {
      await app.click('#play-checks [aria-label="Close"]')
      await app.waitFor("!document.querySelector('#play-checks')", 'the check editor to close')
    }
    const button = (text) => app.click({ text, selector: '#play-checks button' })
    const add = async (text) => {
      await button('Add step')
      await app.click({ text, selector: '[role=menuitem]' })
    }
    const run = async (expected) => {
      await button('Run check')
      await app.waitFor("document.querySelector('#play-checks fieldset:disabled, [data-testid=check-result], #play-checks [role=alert]')", 'starting the check', 4000)
      await app.waitFor("document.querySelector('[data-testid=check-result], #play-checks [role=alert]')", 'the check to finish', 45_000)
      const result = await app.eval("document.querySelector('[data-testid=check-result]')?.dataset.outcome")
      const report = await app.eval("document.querySelector('#play-checks').innerText")
      expect(result === expected, 'Expected ' + expected + ', got ' + report)
      expect(await app.eval(S + ".play.getState().status === 'stopped'"), 'The check left Play running.')
      await app.waitFor(`document.querySelector('#play-checks .ui-collapse[data-state="open"]')?.getAttribute('data-moving') === null`, 'the report to settle')
      await app.shot(expected)
      return report
    }

    await app.fill('[data-agent-panel] textarea', 'Keep my farmhouse edits.')
    // Break the game in a disposable project. Keep the same check for the repair.
    await app.call('scene.updateEntity', { id: 'well', patch: { enabled: false } })
    await open()
    await button('New check')
    await app.fill('#play-checks input[aria-label="Check name"]', 'Morning chores')
    await add('Press keys')
    await add('Wait')
    await add('Object')
    await app.click('#play-checks [aria-label="Object"]')
    await app.click({ text: 'Well', selector: '[role=option]' })
    await app.waitFor(`!document.querySelector('[role=listbox][data-state=open]') && document.querySelector('#play-checks [aria-label="Object"]').innerText.includes('Well')`, 'the Well option to settle')
    await button('Save check')
    await app.waitFor(`document.querySelector('#play-checks [aria-label="Saved checks"]') && !document.querySelector('#play-checks fieldset').disabled`, 'the saved check')
    const failure = await run('failed')
    expect(/step 4 failed/i.test(failure) && /disabled/i.test(failure), 'Missing expected and actual state: ' + failure)
    expect(await app.eval("!!document.querySelector('[data-testid=check-fix]')"), 'No AI handoff on failure.')
    await app.click('[data-testid=check-fix]')
    await app.waitFor(`document.querySelector('[data-agent-panel] textarea')?.value.includes('tests/morning-chores.playcheck.json') && !document.querySelector('#play-checks')`, 'an editable repair request')
    const draft = () => app.eval("document.querySelector('[data-agent-panel] textarea').value")
    const firstDraft = await draft()
    expect(firstDraft.startsWith('Keep my farmhouse edits.'), 'Lost the existing draft on handoff.')
    await open()
    await run('failed')
    await app.click('[data-testid=check-fix]')
    await app.waitFor("!document.querySelector('#play-checks')", 'the second repair request')
    await app.waitFor("document.activeElement === document.querySelector('[data-agent-panel] textarea')", 'focus on the second draft')
    expect(await draft() === firstDraft, 'A repeated repair request lost or duplicated draft text.')
    const check = 'tests/morning-chores.playcheck.json'
    const source = readFileSync(join(path, check), 'utf8')
    const failed = await app.call('tool:play_game', { check })
    expect(failed.isError && /FAILED at step 4/.test(failed.text), 'Bad agent failure report: ' + failed.text)
    await app.call('scene.updateEntity', { id: 'well', patch: { enabled: true } })
    await open()
    await app.waitFor("document.querySelectorAll('[data-testid=check-step]').length === 4", 'the saved steps')
    await run('passed')
    await button('Run check')
    await button('Cancel run')
    await app.waitFor(`document.querySelector('#play-checks [role=alert]')?.textContent.includes('cancelled') && ${S}.play.getState().status === 'stopped'`, 'a cancelled run to finish')
    await close()
    const passed = await app.call('tool:play_game', { check })
    expect(!passed.isError && passed.text.includes('PASSED'), 'Bad agent pass report: ' + passed.text)
    expect(readFileSync(join(path, check), 'utf8') === source, 'The saved check changed during the repair.')
    expect(JSON.stringify(await saves()) === JSON.stringify(['keep0', 'keep1']), 'The check wrote to an existing save.')
  },
})
scenarios.push({
  name: 'Ring Runner ships a Play check that catches a missed pickup and a wrong score',
  async run(t) {
    const { app } = t
    await app.waitFor("document.body.innerText.includes('New project')", 'the welcome screen')
    await app.click({ text: 'Play the Ring Runner demo' })
    await waitForEditor(t, 60_000)
    const run = () => app.call('tool:play_game', { check: 'tests/first-ring.playcheck.json' })
    const first = await run()
    expect(!first.isError && first.text.includes('PASSED'), 'Could not collect the first ring: ' + first.text)
    const points = (points) => app.call('scene.updateEntity', { id: 'ring-3', patch: { components: { behaviors: { Collectible: { points } } } } })
    await points(2)
    const wrong = await run()
    expect(wrong.isError && /step 6/i.test(wrong.text) && /score/i.test(wrong.text) && wrong.text.includes('2'), 'Missed a scoring error: ' + wrong.text)
    await points(1)
    await app.call('scene.updateEntity', { id: 'ring-3', patch: { enabled: false } })
    const missing = await run()
    expect(missing.isError && /step 5/i.test(missing.text) && missing.text.includes('collected'), 'Missed a missing event: ' + missing.text)
    await app.call('scene.updateEntity', { id: 'ring-3', patch: { enabled: true } })
    const repaired = await run()
    expect(!repaired.isError && repaired.text.includes('PASSED'), 'The repaired game failed: ' + repaired.text)
  },
})

scenarios.push({
  name: 'Honeybell Farm reopens a private harvest save and keeps both check edits on conflict',
  async run(t) {
    const { app } = t
    await app.waitFor("document.body.innerText.includes('New project')", 'the welcome screen')
    await app.click({ text: 'Play the Honeybell Farm demo' })
    await waitForEditor(t, 60_000)
    const path = await app.eval(S + '.project.getState().project.path')
    const key = 'foliage.playSave.v1:' + path.replaceAll('\\', '/').toLowerCase()
    const keys = JSON.stringify([key, key + '#claude'])
    await app.eval(keys + '.forEach((k,i) => localStorage.setItem(k, "keep"+i))')
    const check = 'tests/first-harvest.playcheck.json'
    const run = () => app.call('tool:play_game', { check })
    const result = await run()
    expect(!result.isError && result.text.includes('PASSED'), 'Continue did not restore the harvested vine: ' + result.text)
    expect(await app.eval(keys + '.every((k,i) => localStorage.getItem(k) === "keep"+i)'), 'Reopen wrote to another save.')
    const file = join(path, check)
    const source = JSON.parse(readFileSync(file, 'utf8'))
    writeFileSync(file, JSON.stringify({ ...source, speed: 2 }))
    const faster = await run()
    expect(!faster.isError && faster.text.includes('PASSED'), 'Fast Continue failed: ' + faster.text)
    // Skip Continue. A new game cannot pass using the pre-quit snapshot.
    writeFileSync(file, JSON.stringify({ ...source, steps: source.steps.filter((_, i) => i !== 15) }))
    const broken = await run()
    expect(broken.isError && /step 17/i.test(broken.text) && /vine-1/.test(broken.text), 'Missed the lack of Continue: ' + broken.text)
    writeFileSync(file, JSON.stringify(source))
    await app.click({ text: 'Play', selector: 'button[aria-haspopup=menu]' })
    await app.click({ text: 'Play checks', selector: '[role=menuitem]' })
    const button = (text) => app.click({ text, selector: '#play-checks button' })
    await app.waitFor("document.querySelectorAll('[data-testid=check-step]').length === 18", 'the harvest test')
    await app.fill('#play-checks input[aria-label="Check name"]', 'My harvest')
    const external = JSON.stringify({ ...source, name: 'Other harvest' })
    writeFileSync(file, external)
    await button('Save check')
    await app.waitFor("document.querySelector('#play-checks [role=alert]')?.textContent.includes('separate copy') && !document.querySelector('#play-checks [data-moving]')", 'the copy choice')
    await app.shot('conflict')
    await button('Save as copy')
    const copy = join(path, 'tests/my-harvest.playcheck.json')
    await app.waitFor("document.querySelector('#play-checks [role=status]')?.textContent === 'Saved'", 'the copy to save')
    expect(JSON.parse(readFileSync(copy, 'utf8')).name === 'My harvest' && readFileSync(file, 'utf8') === external, 'Lost an edit while saving a copy.')
  },
})

scenarios.push({
  name: 'Record a held movement key, replay the pickup and check a Data item',
  async run(t) {
    const { app } = t
    await app.waitFor("document.body.innerText.includes('New project')", 'the welcome screen')
    await app.click({ text: 'Play the Ring Runner demo' })
    await waitForEditor(t, 60_000)
    const path = await app.eval(S + '.project.getState().project.path')
    mkdirSync(join(path, 'data'), { recursive: true })
    writeFileSync(join(path, 'data', 'goods.data.json'), JSON.stringify({
      format: 'foliage.data', version: 1, name: 'Goods', stack: 10,
      fields: [{ key: 'name', label: 'Name', type: 'text' }], rows: [{ id: 'pear', name: 'Pear' }],
    }))
    writeFileSync(join(path, 'data', 'bag.inventory.json'), JSON.stringify({
      format: 'foliage.inventory', version: 1, name: 'Bag', spaces: 4, holds: [], slots: [], stats: [], start: [{ item: 'goods/pear' }],
    }))
    await app.waitFor(GD + ".getTable('goods') && " + GD + ".getInventory('bag')", 'the bag and pear')
    await app.click({ text: 'Play', selector: 'button[aria-haspopup=menu]' })
    await app.click({ text: 'Play checks', selector: '[role=menuitem]' })
    const button = (text) => app.click({ text, selector: '#play-checks button' })
    await app.waitFor("document.querySelectorAll('[data-testid=check-step]').length === 6", 'the ring test')
    await button('New check')
    await app.fill('#play-checks input[aria-label="Check name"]', 'Run right')
    await app.click('#play-checks [aria-label="Playback speed"]')
    await app.click({ text: '2×', selector: '[role=option]' })
    const record = async () => {
      await button('Record keys')
      await app.waitFor("document.querySelector('[data-testid=check-recorder][data-ready=true]') === document.activeElement", 'the recorder to take focus', 30_000)
    }
    await record()
    await app.shot('recording')
    // The driver taps a key. Dispatch just the two edges of the long hold to the focused recorder.
    const move = (type) => app.eval("document.activeElement.dispatchEvent(new KeyboardEvent('" + type + "',{code:'KeyD',key:'d',bubbles:true,cancelable:true}))")
    await move('keydown')
    const x = "window.__game.world.getEntity('player').position.x"
    await app.waitForGame(x + ' > 1', 'running right')
    await app.key('Shift')
    await app.waitForGame(x + ' > 5.5', 'crossing the first ring')
    await move('keyup')
    await app.click({ text: 'Finish recording', selector: '[data-testid=check-recorder] button' })
    await app.waitFor("document.querySelectorAll('#play-checks button[aria-pressed=true]').length >= 2", 'overlapping keys')
    const add = async (text) => {
      await button('Add step')
      await app.click({ text, selector: '[role=menuitem]' })
    }
    await add('Event')
    await app.fill('#play-checks input[aria-label="Event name"]', 'collected')
    await add('Data item')
    await app.click('#play-checks [aria-label="Inventory"]')
    await app.click({ text: 'Bag', selector: '[role=option]' })
    await app.waitFor("!document.querySelector('[role=listbox][data-state=open]')", 'inventory selection')
    await app.click('#play-checks [aria-label="Data item"]')
    await app.fill('input[aria-label="Find an item"]', 'Pear')
    await app.key('Enter')
    await app.waitFor("document.querySelector('#play-checks [aria-label=\"Data item\"]').textContent.includes('Pear')", 'the selected pear')
    await button('Save check')
    await app.waitFor("document.querySelector('#play-checks [role=status]')?.textContent === 'Saved'", 'the recorded check to save')
    const file = join(path, 'tests/run-right.playcheck.json')
    const source = readFileSync(file, 'utf8')
    const steps = JSON.parse(source).steps
    expect(JSON.parse(source).speed === 2, 'The speed was not saved.')
    expect(steps.filter((s) => s.join).length === 2 && steps.some((s) => s.keys?.length === 2), 'Did not record the overlapping keys: ' + source)
    await button('Run check')
    await app.waitFor("document.querySelector('[data-testid=check-result], #play-checks [role=alert]')", 'the replay result', 30_000)
    expect(await app.eval("!!document.querySelector('[data-outcome=passed]')"), 'Replay failed: ' + await app.eval("document.querySelector('#play-checks').innerText"))
    await app.waitFor(`document.querySelector('#play-checks .ui-collapse[data-state="open"]')?.getAttribute('data-moving') === null`, 'the replay report to settle')
    await app.shot('replay')
    await record()
    await app.key('A')
    await app.key('Escape')
    await app.waitFor("document.querySelector('#play-checks') && " + S + ".play.getState().status === 'stopped'", 'cancelled recording')
    expect(await app.eval("document.querySelectorAll('[data-testid=check-step]').length") === steps.length && readFileSync(file, 'utf8') === source, 'Cancel changed the recorded check.')
  },
})

scenarios.push({
  name: 'Review a scripted Codex reply across art, code and scene changes without losing hand edits',
  env: { FOLIAGE_SCRIPTED_ONLY: '1', FOLIAGE_LIVE_AGENT: '0' },
  async run(t) {
    const { app } = t
    const dir = await newProject(t, '2d', 'Market review')
    const scene = S + '.scene.getState()'
    const agent = S + '.agent'
    const file = 'scenes/main.scene.json'
    const art = 'art/courier.png'
    const code = 'behaviors/TopDownCharacter.ts'
    const pixel = 'art/courier.pixel.json'
    const at = (path) => join(dir, path)
    const stall = await app.eval(scene + ".createFromPreset('sprite', { name: 'Old stall', position: [-2, 0, 0] })")
    const sign = await app.eval(scene + ".createFromPreset('sprite', { name: 'Temporary sign', position: [2, 0, 0] })")
    await untilFile(at(file), (text) => entityNames(text).includes('Temporary sign'), 'the starting scene')
    await app.waitFor(agent + '.getState().providers && !' + agent + '.getState().statusLoading', 'initial provider status')
    await app.call('dev:scriptNext', { provider: 'codex', calls: [
      ['pixel_create', { path: pixel, width: 16, height: 16 }],
      ['pixel_draw', { doc: pixel, ops: [
        { op: 'rect', x: 4, y: 3, w: 8, h: 12, color: 5 },
        { op: 'rect', x: 2, y: 2, w: 12, h: 3, color: 2 },
        { op: 'rect', x: 6, y: 6, w: 1, h: 2, color: 1 },
        { op: 'rect', x: 9, y: 6, w: 1, h: 2, color: 1 },
      ] }],
      ['pixel_export', { doc: pixel }],
      ['create_entity', { preset: 'sprite', id: 'courier', name: 'Courier', components: { sprite: { image: 'art/courier.sprite.json' } } }],
      ['set_up_character', { entity: 'courier', as: 'top-down', camera: false, eject: true }],
      ['delete_entities', { ids: [sign] }],
      ['update_entity', { id: stall, patch: { name: 'Market stall', transform: { position: [-3, 1, 0], rotation: [0, 0, 15] } } }],
    ] })
    await app.eval(`${agent}.setState(s => ({
      providers: s.providers.map(p => ({ ...p, installed: true, authenticated: true, problem: null })),
      threads: s.threads.map(x => x.id === s.activeThreadId ? { ...x, provider: 'codex' } : x)
    }))`)
    expect(await app.eval(agent + ".getState().send('Replace the sign with a playable courier. Rename and move the stall.')"), 'Scripted Codex turn was refused')
    await app.waitFor(agent + '.getState().threads.every(t => !t.running && !t.finishing)', 'the mixed reply checkpoint')
    await app.waitFor("document.body.innerText.includes('Scripted Codex reply complete.')", 'all scripted editor tools to finish successfully')
    await app.waitFor("document.querySelector('[data-testid=reply-metrics]')?.innerText.includes('Codex')", 'reply metrics with the original provider')
    await app.click('[data-testid=reply-metrics]')
    await app.waitFor("document.querySelector('[data-testid=reply-metrics]')?.parentElement.innerText.includes('failed calls')", 'tool and usage details')
    const names = entityNames(readFileSync(at(file), 'utf8'))
    expect(names.includes('Courier') && names.includes('Market stall') && !names.includes('Temporary sign'), 'The scripted scene changes were not saved.')
    const assets = [art, pixel, code].map((path) => [path, readFileSync(at(path))])
    const rename = async (name) => {
      await app.eval(`${scene}.renameEntity(${JSON.stringify(stall)}, ${JSON.stringify(name)})`)
      return untilFile(at(file), (text) => entityNames(text).includes(name), 'the hand edit ' + name)
    }
    // A computed read has no literal path in the game code. It must still
    // show in both review surfaces. World thumbnails alone don't count.
    const controls = '[role=group][aria-label="Play controls"] button'
    await app.click({ text: 'Play', selector: controls })
    await app.waitForGame('window.__game.totalFrames > 5', 'a playing game')
    expect(await app.gameEval("fetch(window.__game.url(['art', 'courier.pixel.json'].join('/'))).then(r => r.ok)"), 'Missing source artwork')
    await app.click({ text: 'Stop', selector: controls })
    await app.waitFor(S + ".play.getState().status === 'stopped'", 'Stop before review')
    // Bring back the removed sign without touching the new art, code or hero.
    const beforeRecovery = readFileSync(at(file), 'utf8')
    await app.click('[data-testid=reply-review-open]')
    await app.click('[data-review-file="art/courier.pixel.json"]')
    await app.waitFor("document.querySelector('[data-review-play]')", 'the computed read in reply review')
    await app.click('[data-testid=review-in-copy]')
    await app.waitFor("document.querySelector('[data-testid=bring-in] [data-part]')", 'the separate comparison')
    const incoming = '[data-testid=bring-in]'
    expect(await app.eval("document.querySelector('[data-testid=bring-in]').innerText.includes('Nothing chosen')"), 'Reply reversals should start unchecked.')
    const choosePng = incoming + " button[aria-label='Bring in courier.png']"
    await app.click(incoming + " button[aria-label='Bring in courier.pixel.json']")
    await app.waitFor("document.querySelector('[data-testid=play-removals]')?.innerText.includes('art/courier.pixel.json')", 'the removal warning for a computed path')
    await app.click({ text: 'Keep this file', selector: incoming + ' button' })
    await app.waitFor("document.querySelector('[data-testid=bring-in]').innerText.includes('Nothing chosen')", 'keeping the file')
    await app.click(choosePng)
    await app.click({ text: 'Bring in 1 change', selector: incoming + ' button' })
    await app.waitFor("document.body.innerText.includes('still refers to art/courier.png')", 'warning about the retained sprite sheet')
    expect(existsSync(at(art)), 'The linked PNG was removed')
    await app.click(choosePng)
    await app.click(incoming + " button[aria-label='Bring in Temporary sign']")
    await settledShot(app, 'partial')
    await app.click({ text: 'Bring in 1 change', selector: incoming + ' button' })
    await app.waitFor("document.querySelector('[data-testid=bring-in]')?.innerText.includes('is in your game')", 'the restored sign')
    await untilFile(at(file), text => ['Temporary sign', 'Market stall', 'Courier'].every(n => entityNames(text).includes(n)), 'the sign alongside the new courier')
    for (const [path, bytes] of assets) expect(readFileSync(at(path)).equals(bytes), 'Selective recovery touched ' + path)
    await app.click({ text: 'Undo', selector: incoming + ' button' })
    await untilFile(at(file), text => text === beforeRecovery, 'undo of one object')
    await app.waitFor(scene + ".doc.entities.every(e => e.name !== 'Temporary sign')", 'the same scene back in the editor')
    const first = await rename('Fruit stand')
    const courierBefore = JSON.parse(beforeRecovery).entities.find(e => e.id === 'courier')
    const courierAfter = JSON.parse(first).entities.find(e => e.id === 'courier')
    const { isDeepStrictEqual } = await import('node:util')
    expect(isDeepStrictEqual(courierBefore, courierAfter), 'Reloading added properties to the unchanged courier.')
    const dialog = '[data-testid=reply-review]'
    const row = (path) => dialog + ' [data-review-file="' + path + '"]'
    const part = (id) => dialog + ' [data-review-part="' + id + '"]'
    const hasDelta = (current) => `[...document.querySelectorAll('${part(stall)} [data-review-field]')].some(field =>
      field.querySelector('[data-review-before]')?.textContent.includes('Old stall') &&
      field.querySelector('[data-review-after]')?.textContent.includes('Market stall') &&
      field.querySelector('[data-review-current]')?.textContent.includes('${current}'))`
    await app.click('[data-testid=reply-review-open]')
    await app.waitFor(`document.querySelector('${row(file)}') && document.querySelector('${row(art)}') && document.querySelector('${row(code)}')`, 'scene, PNG and behavior in the same review')
    const sprite = 'art/courier.sprite.json'
    const linked = (path) => dialog + ' [data-review-link="' + path + '"]'
    await app.click(linked(sprite))
    await app.click(linked(art))
    await app.waitFor(`[...document.querySelectorAll('${dialog} img')].some(img => img.src.startsWith('data:image/png') && img.naturalWidth > 0)`, 'the courier picture')
    await settledShot(app, 'art')
    await app.click(row(file))
    await app.waitFor(hasDelta('Fruit stand'), 'original, reply and current stall names in the same field')
    await app.waitFor(`document.querySelector('${part(stall)} [data-review-later]') &&
      document.querySelector('${part('courier')}')?.innerText.includes('Courier') &&
      document.querySelector('${part('courier')}')?.innerText.includes('Added') &&
      document.querySelector('${part(sign)}')?.innerText.includes('Temporary sign') &&
      document.querySelector('${part(sign)}')?.innerText.includes('Removed')`, 'added, deleted and subsequently edited objects')
    expect(await app.eval(`!document.querySelector('${part('courier')} [data-review-later], ${part(sign)} [data-review-later]')`), 'Unchanged objects were flagged as later edits.')
    expect(readFileSync(at(file), 'utf8') === first, 'Opening review wrote to the scene.')
    const second = await rename('Orchard stand')
    await app.click('[data-testid=reply-review-refresh]')
    await app.waitFor(hasDelta('Orchard stand'), 'a refreshed comparison with both original checkpoints intact')
    await settledShot(app, 'refreshed')
    await app.click({ text: 'World views', selector: dialog + ' button' })
    await app.waitFor(`[...document.querySelectorAll('${dialog} img')].filter(img => img.naturalWidth > 0).length === 2`, 'before and after views of the scene')
    await settledShot(app, 'worlds')
    await app.click({ text: 'World views', selector: dialog + ' button' })
    await app.waitFor(`!document.querySelector('${dialog} img') && !document.querySelector('${dialog}').getAnimations({subtree:true}).some(a => a.playState === 'running')`, 'the World views to finish collapsing')
    await app.eval(`document.querySelector('${part(sign)}').scrollIntoView({block:'center',behavior:'instant'})`)
    await app.click({ text: 'Show former location', selector: part(sign) + ' button' })
    await app.waitFor(`!document.querySelector('${dialog}') && !${scene}.doc.entities.some(e => e.id === ${JSON.stringify(sign)})`, 'the old location without recreating the sign')
    await settledShot(app, 'former')
    await app.click('[data-testid=reply-review-open]')
    await app.waitFor(hasDelta('Orchard stand'), 'the current comparison on reopening')
    await app.click({ text: 'Show in World', selector: part(stall) + ' button' })
    await app.waitFor(`!document.querySelector('${dialog}') && ${scene}.selection.includes(${JSON.stringify(stall)})`, 'the stall selected in World')
    await settledShot(app, 'located')
    expect(readFileSync(at(file), 'utf8') === second, 'Review replaced a later hand edit.')
    for (const [path, bytes] of assets) expect(readFileSync(at(path)).equals(bytes), 'Review altered ' + path)
    await app.click('[data-testid=reply-review-open]')
    const preview = async () => {
      await app.click(part(stall) + ' [data-review-reject="Position"]')
      await app.click(part(stall) + ' [data-review-reject="Rotation"]')
      expect(await app.eval(`!document.querySelector('${part(stall)} [data-review-reject="Name"]')`), 'Later name edit was selectable.')
      await app.click('[data-testid=review-preview]')
      await app.waitFor("document.querySelector('[data-testid=review-apply]')", 'confirmation before rejecting changes')
    }
    await preview()
    await settledShot(app, 'choices')
    const third = await rename('Plum shop')
    await app.click('[data-testid=review-apply]')
    await app.waitFor(`document.querySelector('${dialog}')?.innerText.includes('Refresh the review')`, 'stale review refused')
    expect(readFileSync(at(file), 'utf8') === third, 'Stale choices reached disk.')
    await app.click('[data-testid=reply-review-refresh]')
    await app.waitFor(hasDelta('Plum shop'), 'an updated review after the conflict')
    await preview()
    await app.click('[data-testid=review-apply]')
    await app.waitFor(`!document.querySelector('${dialog}')`, 'the two choices applied together')
    const expected = JSON.parse(third)
    const transform = expected.entities.find(e => e.id === stall).transform
    transform.position = [-2, 0, 0]
    transform.rotation = [0, 0, 0]
    await untilFile(at(file), text => JSON.stringify(JSON.parse(text)) === JSON.stringify(expected), 'only position and rotation rejected, hand edits preserved')
    await app.eval(scene + '.undo()')
    await untilFile(at(file), text => text === third, 'one undo restoring both properties')
    for (const [path, bytes] of assets) expect(readFileSync(at(path)).equals(bytes), 'Selective review altered ' + path)
    await app.click({ text: 'Undo Codex’s changes', selector: 'button' })
    await app.waitFor(`document.querySelector('section[aria-label="Undo Codex’s changes"]')?.innerText.includes('${file}')`, 'the usual undo warning about the edited scene')
    expect(readFileSync(at(file), 'utf8') === third, 'Previewing undo altered the scene.')
  },
})

import { perfHelpScenario } from './perf-help.mjs'
scenarios.push(perfHelpScenario)

scenarios.push({
  name: 'Project history branches an older World, recovers one object and undoes without replacing newer work',
  async run(t) {
    const { app } = t
    const folder = await newProject(t, '3d', 'History')
    const file = join(folder, 'scenes', 'main.scene.json')
    const scene = S + '.scene.getState()'
    const id = await app.eval(scene + ".createFromPreset('box', { name: 'Early box' })")
    const old = await untilFile(file, text => text.includes('Early box'), 'the first box')
    const history = async () => {
      await app.click({ text: 'File', selector: 'button' })
      await app.click({ text: 'Project history', selector: '[role=menuitem]' })
      await app.waitFor("document.querySelector('[data-testid=save-version]')?.disabled === false", 'the open history')
    }
    await history()
    await app.click('[data-testid=save-version]')
    await app.waitFor("document.querySelector('[data-version] img')?.naturalWidth > 0", 'a saved World thumbnail')
    const first = await app.eval("document.querySelector('[data-version]').dataset.version")
    await app.click({ text: 'Done', selector: '[data-testid=project-history] button' })
    await app.eval(`${scene}.renameEntity(${JSON.stringify(id)}, 'Recent box')`)
    await app.eval(scene + ".createFromPreset('box', { name: 'Keep this box' })")
    const recent = await untilFile(file, text => text.includes('Recent box') && text.includes('Keep this box'), 'the later edits')
    await history()
    await app.click('[data-testid=save-version]')
    await app.waitFor("document.querySelectorAll('[data-version]').length === 2", 'two saved versions')
    await app.click('[data-version="' + first + '"]')
    await settledShot(app, 'history')
    await app.click('[data-testid=branch-version]')
    await app.waitFor(S + '.experiments.getState().viewing && !' + S + '.experiments.getState().switching', 'the earlier version in its own experiment')
    await waitForEditor(t)
    const copy = await app.eval(S + '.project.getState().project.path')
    expect(copy !== folder && readFileSync(join(copy, 'scenes', 'main.scene.json'), 'utf8') === old, 'The copy is not the older version.')
    expect(readFileSync(file, 'utf8') === recent, 'Opening history changed the home project.')
    await settledShot(app, 'older')
    await app.click('[data-testid=experiment-switch] button[aria-label=Experiments]')
    await app.click({ text: 'Bring into my game', selector: '[role=menuitem]' })
    await app.waitFor("document.querySelectorAll('[data-testid=bring-in] [data-part]').length === 2", 'a rename and a removal')
    await app.click("[data-testid=bring-in] button[aria-label='Bring in Keep this box']")
    await app.waitFor("document.querySelector('[data-testid=bring-in] footer [role=checkbox][aria-checked=false]')", 'no automatic AI call for history')
    await settledShot(app, 'recover')
    await app.click({ text: 'Bring in 1 change', selector: '[data-testid=bring-in] button' })
    await app.waitFor("document.querySelector('[data-testid=bring-in]')?.innerText.includes('is in your game')", 'the restored object')
    await untilFile(file, s => s.includes('Early box') && s.includes('Keep this box') && !s.includes('Recent box'), 'only the old name recovered')
    await app.click({ text: 'Undo', selector: '[data-testid=bring-in] button' })
    await untilFile(file, s => s === recent, 'the exact newer scene after undo')
    await waitForEditor(t)
    await app.waitFor(scene + ".doc.entities.some(e => e.name === 'Recent box')", 'the later edit back in view')
  },
})

import { artDirectionScenario } from './art-direction.mjs'
scenarios.push(artDirectionScenario)

import { musicScenario } from './music.mjs'
scenarios.push(musicScenario)
import { soundsPageScenario } from './sounds-page.mjs'
scenarios.push(soundsPageScenario)

import { platformerScenario } from './platformer.mjs'
scenarios.push(platformerScenario)

import { replayScenario } from './replay.mjs'
scenarios.push(replayScenario)

scenarios.push({
  name: 'Scene revisions shrink follow-up reads and a combined creation and edit undoes in one step',
  async run(t) {
    const { app } = t
    await newProject(t, '3d')
    const read = async (params) => {
      const result = await app.call('tool:describe_scene', params)
      expect(!result.isError, 'Scene read failed ' + result.text)
      return JSON.parse(result.text)
    }
    await app.call('scene.batch', { create: Array.from({ length: 80 }, (_,i) => ({ id: 'box-' + i, preset: 'box' })) })
    const before = await read({})
    expect(before.revision && before.entities.length >= 80, 'No first revision')
    const pair = await app.call('tool:create_entity', {
      entities: [{ id: 'roof', preset: 'box' }], updates: [{ id: 'box-1', patch: { name: 'Home' } }],
    })
    expect(!pair.isError, 'Combined batch failed ' + pair.text)
    const after = await read({ since: before.revision })
    expect(after.since === before.revision && after.entities.length === 2 &&
      after.entities.some(e => e.name === 'Home') && after.entities.some(e => e.id === 'roof'), 'Wrong scene delta')
    const fullBytes = Buffer.byteLength(JSON.stringify(await read({})))
    const deltaBytes = Buffer.byteLength(JSON.stringify(after))
    expect(deltaBytes < fullBytes / 2, 'A two-object delta was too big')
    console.log('  Scene tool bytes for 80 props plus one new box, full ' + fullBytes + ', delta ' + deltaBytes)
    await app.eval(S + '.scene.getState().undo()')
    const back = await read({ since: after.revision })
    expect(back.removed.join() === 'roof' && back.entities[0].id === 'box-1' && back.entities[0].name !== 'Home', 'Undo lost scene changes')
    expect((await read({ since: 'expired' })).refreshed, 'An expired revision must get a fresh overview')
  },
})

import { explorationScenario } from './exploration.mjs'
scenarios.push(explorationScenario)

for (const [name, objective, asset] of [
  ['Kitepost', 'Orchard', 'sunrise.png'],
  ['Tidechime', 'Sun bell', 'harbor.glb'],
]) {
  scenarios.push({
    name: 'Web only exports ' + name + ', loads its art, moves the player and restarts under a nested URL',
    async run(t) {
      const { preview, read, wait, text, startPreview } = await openWebDemo(t, name)
      await text(objective)
      const magic = await read("fetch('project/assets/" + asset + "').then(async r => r.ok && Array.from(new Uint8Array(await r.arrayBuffer()).slice(0, 4)).join())")
      expect(magic === (asset.endsWith('.png') ? '137,80,78,71' : '103,108,84,70'), 'Missing or invalid ' + asset + ' in preview')
      const x = "window.__game.world.getEntity('player').position.x"
      const initial = await read(x)
      await preview('key', { key: 'D', holdMs: 380 })
      await wait(x + ' > ' + (initial + 0.25), 'the player to move right')
      await preview('shot', { code: 'playing' })
      await preview('reload')
      await startPreview()
      await text(objective)
      expect(Math.abs(await read(x) - initial) < 0.1, 'Reload kept unsaved movement')
      await preview('close')
      await t.app.click({ text: 'Done', selector: '[role=dialog] button' })
    },
  })
}

scenarios.push({
  name: 'Recover a deleted sprite, its sheet and its art from a saved version, then undo together',
  async run(t) {
    const { app } = t
    const folder = await newProject(t, '2d', 'Recover sunrise')
    const scene = join(folder, 'scenes', 'main.scene.json')
    const art = ['sunrise.png', 'sunrise.sprite.json']
    const source = name => readFileSync(join(t.root, 'src/demos/kitepost/assets', name))
    const at = name => join(folder, 'assets', name)
    mkdirSync(join(folder, 'assets'), { recursive: true })
    for (const file of art) writeFileSync(at(file), source(file))
    const create = await app.call('tool:create_entity', { preset: 'sprite', id: 'sunrise', name: 'Sunrise', components: { sprite: { image: 'assets/sunrise.sprite.json' } } })
    expect(!create.isError, create.text)
    await untilFile(scene, s => s.includes('sunrise.sprite.json'), 'the original sprite')
    const open = async () => {
      await app.click({ text: 'File', selector: 'button' })
      await app.click({ text: 'Project history', selector: '[role=menuitem]' })
      await app.waitFor("document.querySelector('[data-testid=save-version]')?.disabled === false", 'project history')
    }
    await open()
    await app.click('[data-testid=save-version]')
    await app.waitFor("document.querySelector('[data-version]')", 'the saved game')
    await app.click({ text: 'Done', selector: '[data-testid=project-history] button' })
    const deleted = await app.call('tool:delete_entities', { ids: ['sunrise'] })
    expect(!deleted.isError, deleted.text)
    await untilFile(scene, s => !s.includes('sunrise.sprite.json'), 'the recorded removal')
    for (const file of art) rmSync(at(file))
    await open()
    await app.click('[data-testid=branch-version]')
    await app.waitFor(S + '.experiments.getState().viewing && !' + S + '.experiments.getState().switching', 'the recovered copy')
    await waitForEditor(t)
    await app.click('[data-testid=experiment-switch] button[aria-label=Experiments]')
    await app.click({ text: 'Bring into my game', selector: '[role=menuitem]' })
    await app.click("[data-testid=bring-in] button[aria-label='All of Art']")
    await app.waitFor("document.querySelector('[data-testid=include-related]')?.innerText.includes('2 related')", 'the art and sheet')
    await settledShot(app, 'dependencies')
    await app.click('[data-testid=include-related]')
    await app.click({ text: 'Bring in 3 changes', selector: '[data-testid=bring-in] button' })
    await app.waitFor("document.querySelector('[data-testid=bring-in]')?.innerText.includes('are in your game')", 'the sprite recovery')
    await untilFile(scene, s => s.includes('sunrise.sprite.json'), 'restored sprite')
    for (const file of art) expect(readFileSync(at(file)).equals(source(file)), 'Changed restored bytes for ' + file)
    await app.click({ text: 'Undo', selector: '[data-testid=bring-in] button' })
    await untilFile(scene, s => !s.includes('sunrise.sprite.json'), 'undo the object')
    for (const file of art) expect(!existsSync(at(file)), 'Undo left ' + file)
  },
})

scenarios.push({
  name: 'Updates: a toast after opening, download and install from Settings, nothing newer, offline',
  env: { FOLIAGE_FAKE_UPDATE: '0.9.0' },
  async run(t) {
    const section = `document.querySelector('[data-testid=updates]')`
    const toast = `[...document.querySelectorAll('section[aria-label=Notifications] [role=status]')].find((e) => e.dataset.state === 'open' && e.innerText.includes('Foliage 0.9.0 is available'))`
    const phase = (want) => t.app.waitFor(`${section}?.dataset.phase === '${want}'`, `Updates to be ${want}`)
    const button = (text) => t.app.click({ text, selector: '[data-testid=updates] button' })
    const says = (text) => t.app.waitFor(`${section}?.innerText.includes(${JSON.stringify(text)})`, `Updates to say "${text}"`)
    const openFromHelp = async () => {
      await t.app.click({ text: 'Help', selector: 'nav button' })
      await t.app.click({ text: 'Check for updates', selector: '[role=menuitem]' })
    }
    const restart = async (fake) => {
      await t.app.quit()
      t.app = new App({ ...t.app.options, env: { FOLIAGE_FAKE_UPDATE: fake }, logFile: t.app.options.logFile.replace(/\.log$/, `-${fake}.log`) })
      await t.app.start()
    }

    // 1. Nothing is asked of the user: the toast comes by itself, and its action leads to the section.
    await t.app.waitFor(toast, 'the toast about the new version', 10_000)
    await settledShot(t.app, 'toast')
    await t.app.click({ text: 'See update', selector: 'section[aria-label=Notifications] button' })
    await phase('available')
    await t.app.waitFor(`!(${toast})`, 'the toast to go')
    await says('178 MB')
    expect(await t.app.eval(`${section}.querySelector('a')?.href.endsWith('/releases/tag/v0.9.0')`), 'What’s new does not open the page of this version.')
    await settledShot(t.app, 'available')

    // 2. Download, cancel, download again.
    await button('Download update')
    await t.app.waitFor(`Number(${section}.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')) > 20`, 'the download to get going')
    await t.app.shot('downloading')
    await button('Cancel')
    await phase('available')
    expect(await t.app.eval(`!${section}.querySelector('[role=alert]')`), 'Cancel is shown as a problem.')
    await button('Download update')
    await phase('ready')
    await settledShot(t.app, 'ready')

    // 3. Restart and install: the stand-in installer does nothing, so Foliage stays here, saved and shut down.
    await button('Restart and install')
    await phase('installing')
    await settledShot(t.app, 'installing')

    // 4. Nothing newer: no toast; Help looks again and says so.
    await restart('none')
    await t.app.waitFor(`window.bridge.invoke('updates:getState').then((s) => s.phase === 'current')`, 'the check after opening')
    expect(!(await t.app.eval(toast)), 'A toast without a new version.')
    await openFromHelp()
    await says('Foliage is up to date')
    await settledShot(t.app, 'up-to-date')

    // 5. Offline: silent after opening; asked by hand, it says why and can be tried again.
    await restart('offline')
    await t.app.eval('new Promise((r) => setTimeout(r, 1500))')
    expect(await t.app.eval(`!document.querySelector('section[aria-label=Notifications] [role=status], section[aria-label=Notifications] [role=alert]')`), 'The check after opening did not fail silently.')
    await openFromHelp()
    await says('Check your internet connection')
    await settledShot(t.app, 'offline')
    await button('Check for updates')
    await says('Check your internet connection')

    // 6. A copy that doesn't update itself offers nothing to press.
    await restart('')
    await openFromHelp()
    await says('doesn’t update itself')
    expect(await t.app.eval(`!${section}.querySelector('button, a')`), 'A development copy offers buttons that do nothing.')
    await settledShot(t.app, 'development-copy')
  },
})

scenarios.push(...tagScenarios)

// --- What can't be changed by hand yet (docs/design/2026-12-21-editability.md) -----------------------------

const NOTE = `document.querySelector('[data-testid=reach-note]')`
/** Robots designed in code and moved by it: nothing a person can click. */
const ROBOTS = `import * as T from 'three'
import { defineBehavior } from 'engine'

const posts = [[-8, 4], [7, 6], [0, -10], [11, -3]]
export default defineBehavior({
  name: 'Robots',
  params: {},
  setup({ game }) {
    const robots = posts.map(([x, z]) => {
      const robot = new T.Group()
      for (let k = 0; k < 6; k++) {
        const part = new T.Mesh(new T.BoxGeometry(0.8, 0.3, 0.5), new T.MeshStandardMaterial({ color: '#b04030' }))
        part.position.y = 0.2 + k * 0.32
        robot.add(part)
      }
      robot.position.set(x!, 0, z!)
      game.scene.add(robot)
      return robot
    })
    let t = 0
    return { update(dt) { t += dt; robots.forEach((r, i) => r.position.set(posts[i]![0]! + Math.sin(t * 2) * 2, 0, posts[i]![1]!)) } }
  },
})
`

scenarios.push({
  name: 'Not changeable by hand yet: split a one-model level by hand and by an agent, draft code-made robots for the AI, silence when fine',
  timeoutMs: 240_000,
  async run(t) {
    const { app } = t
    const { buildYard } = await import('../test-models.mjs')
    const dir = await newProject(t, '3d')
    await app.eval('new Promise((r) => setTimeout(r, 2500))')
    expect(!(await app.eval(NOTE)), 'A fresh project already says something can’t be changed by hand.')

    // A whole level as one joined mesh.
    mkdirSync(join(dir, 'assets', 'models'), { recursive: true })
    writeFileSync(join(dir, 'assets', 'models', 'yard.glb'), buildYard({ joined: true }))
    await app.eval(`${S}.project.getState().refreshFiles()`)
    await app.eval(`${S}.scene.getState().commit('Add yard', (doc) => ({ ...doc, entities: [...doc.entities, { id: 'yard', name: 'Yard', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 90, 0], scale: [1, 1, 1] }, components: { model: { file: 'assets/models/yard.glb' }, body: { kind: 'static' }, collider: { shape: 'mesh' } } }] }))`)
    const before = await app.eval(entityCount)
    await app.waitFor(NOTE, 'the quiet line under the objects', 30_000)

    // By hand: the line opens a short list, and its button takes the level apart.
    await app.click('[data-testid=reach-note]')
    await app.waitFor(`document.body.innerText.includes('You can’t move the separate things in “Yard”')`, 'what can’t be changed')
    await settledShot(app, 'level-found')
    await app.click({ text: 'Split into pieces', selector: 'button' })
    await app.waitFor(`${entityCount} >= ${before} + 6`, 'the pieces to become objects', 30_000)
    const yard = await app.eval(`(() => { const es = ${S}.scene.getState().doc.entities; const parts = es.filter((e) => e.components.model?.part); return { files: [...new Set(parts.map((e) => e.components.model.file))], solid: parts.every((e) => e.components.collider), names: parts.map((e) => e.name), group: !es.find((e) => e.id === 'yard').components.model } })()`)
    expect(yard.group && yard.solid && yard.files.length === 1 && yard.files[0] === 'assets/models/yard-pieces.glb', `The yard was split wrong: ${JSON.stringify(yard)}`)
    // In place: the ground's slab goes 0.4 m down, and a crate stands on it.
    const heights = await app.eval(`${S}.scene.getState().doc.entities.filter((e) => e.components.model?.part).map((e) => e.transform.position[1])`)
    expect(heights.filter((y) => y === 0).length === 6 && Math.abs(Math.min(...heights) + 0.4) < 0.01, `The pieces moved: ${heights}`)
    expect(existsSync(join(dir, 'assets', 'models', 'yard-pieces.glb')), 'The pieces were not saved.')
    await app.waitFor(`!${NOTE}`, 'the line to go once it is fixed', 20_000)
    await settledShot(app, 'split')

    // One undo step takes the objects and the new file away again.
    await app.eval(`${S}.scene.getState().undo()`)
    await app.waitFor(`${entityCount} === ${before}`, 'undo')
    await untilFile(join(dir, 'assets', 'models', 'yard-pieces.glb'), (text) => text === null, 'undo to remove the pieces file')

    // An agent's way: the same split, and it reads what it got.
    const reply = await app.call('tool:place_objects', { arrange: { ids: ['yard'], do: 'split' } }, 60_000)
    expect(!reply.isError && /Piece 1/.test(reply.text ?? ''), `place_objects split said: ${JSON.stringify(reply).slice(0, 400)}`)
    expect(await app.eval(`${entityCount} >= ${before} + 6`), 'The agent’s split made no objects.')

    // Things designed and moved by code: told once to an agent, and drafted for the AI by hand.
    await app.eval(`window.bridge.invoke('project:writeFile', 'behaviors/Robots.ts', ${JSON.stringify(ROBOTS)})`)
    await app.eval(`${S}.scene.getState().commit('Add robots', (doc) => ({ ...doc, entities: [...doc.entities, { id: 'director', name: 'Director', parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { behaviors: { Robots: {} } } }] }))`)
    const code = await app.call('tool:check_game_code', { behaviors: true }, 60_000)
    expect(/Robots/.test(code.text ?? ''), `The Robots behavior is not known: ${(code.text ?? '').slice(0, 300)}`)
    const told = await app.call('tool:play_game', { mode: 'start', waitMs: 1500 }, 90_000)
    expect(/can’t select or change 4 moving things/.test(told.text ?? '') && /behaviors\/Robots\.ts:\d+/.test(told.text), `play_game did not tell about the robots: ${(told.text ?? '').slice(-900)}`)
    expect(/can’t move the 4 places/.test(told.text) && !/separate things/.test(told.text), `play_game told the wrong things: ${told.text.slice(-900)}`)
    const again = await app.call('tool:play_game', { mode: 'running', input: [{ ms: 300 }] }, 60_000)
    expect(!/out of the person/.test(again.text ?? ''), 'An agent hears the same thing twice in a row.')
    await app.waitFor(`${NOTE}?.innerText.includes('2')`, 'both findings by hand', 20_000)
    await app.click('[data-testid=reach-note]')
    await settledShot(app, 'robots-found')
    await app.click({ text: 'Fine as it is', selector: 'li:last-child button' })
    await app.waitFor(`${NOTE}?.innerText.includes('1')`, 'the one said to be fine to go')
    await app.click({ text: 'Ask AI to fix this', selector: 'button' })
    await app.waitFor(`document.querySelector('[data-agent-panel] textarea').value.includes('make them reusable objects')`, 'the request in the composer')
    await settledShot(app, 'drafted')
    await app.eval(`${S}.play.getState().status !== 'stopped' && document.querySelector('[role=group][aria-label="Play controls"] button[aria-label^="Stop"]')?.click()`)
  },
})
import { instrumentCodeScenario } from './instrument-code.mjs'
scenarios.push(instrumentCodeScenario)
import { realInstrumentsScenario } from './real-instruments.mjs'
scenarios.push(realInstrumentsScenario)

scenarios.push({
  name: 'Claude sees the game as a player does, and the panel keeps its shape',
  timeoutMs: 180_000,
  async run(t) {
    const { app } = t
    const ok = await app.eval(`${S}.project.getState().copyDemo('lantern-hollow')`, 60_000)
    expect(ok === true, 'The demo did not open.')
    await waitForEditor(t)
    const started = await app.call('tool:play_game', { mode: 'start', waitMs: 1500 }, 90_000)
    expect(!started.isError, `The game did not start: ${started.text}`)
    // The whole editor as laid out: every box that could have moved, the game's page and what it shows.
    const editor = () => app.eval(`(() => {
      const box = (e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(',') }
      const frame = document.querySelector('iframe[src^="age-game"]')
      return JSON.stringify({ window: [innerWidth, innerHeight], game: box(frame), buttons: [...document.querySelectorAll('button')].filter((b) => b.offsetParent).map(box).join(' '), styles: document.body.style.cssText + document.documentElement.style.cssText + frame.style.zIndex, cover: !!document.querySelector('[data-picture-cover]') })
    })()`)
    const view = () => app.gameEval('(() => { const c = __game.camera; const p = c.getWorldPosition(c.position.clone()); return JSON.stringify([innerWidth, innerHeight, c.left, c.right, p.x, p.y].map((n) => +n.toFixed(4))) })()')
    await app.call('game.pause', { pause: true })
    await app.eval('new Promise((r) => setTimeout(r, 400))')
    const before = [await editor(), await view()]
    const [panelWidth, panelHeight] = JSON.parse(before[1])
    expect(panelWidth < panelHeight * 1.2, `This test needs a panel that is not wide; it is ${panelWidth}x${panelHeight}.`)

    const size = async (params) => { const c = await app.call('game.capture', params); return { width: c.width, height: c.height, note: c.note ?? '' } }
    for (const [params, width, height] of [[{}, 1280, 720], [{ size: { width: 390, height: 844 } }, 390, 844], [{ colliders: true, maxSize: 640 }, 640, 360], [{ size: 'panel' }, panelWidth, panelHeight]]) {
      const got = await size(params)
      expect(Math.abs(got.width - width) <= 1 && Math.abs(got.height - height) <= 1, `A picture with ${JSON.stringify(params)} is ${got.width}x${got.height} instead of ${width}x${height}. ${got.note}`)
      expect(!/not drawing|could not be laid out/.test(got.note), `A picture with ${JSON.stringify(params)} fell back: ${got.note}`)
    }
    // Pointing goes by the last picture: a gem near the wide view's edge is outside the panel's.
    const gem = async () => (await app.call('game.pick', { x: 0.874, y: 0.11 })).objects.some((o) => /^Gem/.test(o.name))
    expect(!(await gem()), 'The panel shows a gem where only the wide picture has one.')
    await size({})
    expect(await gem(), 'No gem where the wide picture shows one.')

    await app.eval('new Promise((r) => setTimeout(r, 900))')
    const after = [await editor(), await view()]
    expect(after[0] === before[0], `The editor changed after the pictures:\n${before[0]}\n${after[0]}`)
    expect(after[1] === before[1], `The game's view changed after the pictures: ${before[1]} -> ${after[1]}`)
    await settledShot(app, 'after-pictures')

    // A window nobody sees: the game's own frame, in the same shape.
    await app.call('dev:minimize', {})
    const hidden = await size({})
    expect(hidden.width === 1280 && hidden.height === 720, `The picture of a minimized window is ${hidden.width}x${hidden.height}.`)
    await app.call('dev:restore', {})
    await app.call('game.stop', {})
  },
})
import { compareScenario } from './compare.mjs'
scenarios.push(compareScenario)
