/** The two newest demos, opened the way a person does: play, pause and click the hero, and the Play check each ships. */
import { expect, settledShot, startFromTitle, waitForEditor } from './scenarios.mjs'

const S = 'window.__foliage'
const PLAY = '[role=group][aria-label="Play controls"] button'

const GAMES = [
  { title: 'What the Water Kept', start: 'Take her down', rules: "findByBehavior('GameRules')[0]", hero: 'dunnock', pick: 'dunnock', check: 'tests/first-keepsake.playcheck.json' },
  { title: 'A Slight Chance of Me', start: 'float in', rules: "findByBehavior('GameRules')[0]", hero: 'storm', pick: 'storm', check: 'tests/turnips.playcheck.json' },
]

export const demoGameScenarios = GAMES.map((game) => ({
  name: `${game.title}: opens from Welcome, plays with sound, its hero can be clicked in the paused game, and its Play check passes`,
  timeoutMs: 180_000,
  async run(t) {
    const { app } = t
    await app.waitFor("document.body.innerText.includes('New project')", 'the welcome screen')
    await app.click({ text: `Play the ${game.title} demo` })
    await waitForEditor(t, 60_000)
    await app.eval("localStorage.setItem('foliage.pauseEdit.seen', '3')")
    await settledShot(app, 'editor')

    const rules = `window.__game.world.${game.rules}.get('GameRules').state`
    const songs = await app.eval("Object.values(window.__foliageSound.songs.getState().songs).filter((s) => s.rendering || s.ms).length")
    expect(!songs, 'The demo does not come with its music as it is now (npm run demo-music).')
    await app.click({ text: 'Play', selector: PLAY })
    await app.waitForGame(`${rules} === 'title'`, 'the title card', 60_000)
    await startFromTitle(app, rules, game.start)
    await app.waitForGame("(() => { const s = window.__game.soundSystem.stats(); return s?.state === 'running' && s.peak > -80 })()", 'the game to be heard', 30_000)
    await settledShot(app, 'playing')

    await app.click({ text: 'Pause', selector: PLAY })
    await app.waitFor(`${S}.play.getState().status === 'paused' && ${S}.pauseEdit.store.getState().view`, 'Pause and editing to start', 10_000)
    const at = await app.gameEval(`(() => { const e = window.__game.world.getEntity('${game.hero}'); const v = e.object3D.getWorldPosition(e.position.clone()); return [v.x, v.y, v.z] })()`)
    const spot = await app.eval(`(() => { const p = ${S}.pauseEdit.screenOf(${JSON.stringify(at)}); const r = document.querySelector('[data-pause-edit=canvas]').getBoundingClientRect(); return [r.x + p.x, r.y + p.y] })()`)
    await app.call('dev:click', { x: spot[0], y: spot[1], ms: 50 })
    await app.waitFor(`${S}.scene.getState().selection.join() === '${game.pick}'`, 'the click to pick ' + game.pick)
    await settledShot(app, 'paused')
    await app.click({ text: 'Stop', selector: PLAY })
    await app.waitFor(`${S}.play.getState().status === 'stopped'`, 'Stop')
    // (Also not that its song is still being prepared: a demo comes with it.)
    const said = await app.eval(`${S}.play.getState().console.filter((l) => l.level === 'error' || l.level.startsWith('warn')).map((l) => l.text)`)
    expect(!said.length, 'The game complained: ' + JSON.stringify(said))
    // A demo shows what a person can change: nothing in it is out of reach.
    const reach = await app.eval("document.querySelector('[data-testid=reach-note]')?.innerText ?? ''")
    expect(!reach, 'Not changeable by hand: ' + reach)

    const result = await app.call('tool:play_game', { check: game.check }, 90_000)
    expect(!result.isError && result.text.includes('PASSED'), 'The Play check failed: ' + result.text)
  },
}))
