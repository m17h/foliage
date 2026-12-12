import { expect, pressInGame, settledShot, startFromTitle, waitForEditor } from './scenarios.mjs'

export const explorationScenario = {
  name: 'Tidechime walks the three bridges, continues a song, retries a wrong note and calls the ferry',
  timeoutMs: 150_000,
  async run(t) {
    const { app } = t
    await app.waitFor("document.body.innerText.includes('New project')", 'the welcome screen')
    await settledShot(app, 'demos')
    await app.click({ text: 'Play the Tidechime demo' })
    await waitForEditor(t, 60_000)
    await app.eval('document.activeElement?.blur()')
    await app.key('F11')
    await app.waitFor("Object.values(window.__foliage.editor.getState().panels).every(v => !v)", 'the wide view')
    const play = '[role=group][aria-label="Play controls"] button'
    const rules = "window.__game.world.getEntity('game').get('GameRules').state"
    const player = "window.__game.world.getEntity('player').position"
    const text = line => app.waitForGame('document.body.innerText.includes(' + JSON.stringify(line) + ')', line)
    const start = async button => {
      await app.click({ text: 'Play', selector: play })
      await app.waitForGame(rules + " === 'title'", 'the title card', 60_000)
      await text(button)
      await startFromTitle(app, rules, button)
    }
    const stop = async () => {
      await app.click({ text: 'Stop', selector: play })
      await app.waitFor("window.__foliage.play.getState().status === 'stopped'", 'Stop')
    }
    // Measure after each crossing. A cold 3D render can drop simulation frames
    // while the wall-clock key timer runs, so finish the distance if needed.
    const walk = async (goal, axis = 'x') => {
      const path = [await app.gameEval(player + '.' + axis)]
      for (let i = 0; i < 4; i++) {
        const delta = goal - path.at(-1)
        if (Math.abs(delta) < 0.24) return
        const key = axis === 'x' ? delta > 0 ? 'KeyD' : 'KeyA' : delta > 0 ? 'KeyS' : 'KeyW'
        await app.call('game.input', { steps: [{ keys: [key], ms: Math.round(Math.abs(delta) * 200) }, { ms: 245 }] })
        path.push(await app.gameEval(player + '.' + axis))
      }
      expect(Math.abs(path.at(-1) - goal) < 0.45, 'Expected the keeper near ' + axis + ' = ' + goal + ', path: ' + path)
    }
    const ring = async name => {
      await text(name)
      await pressInGame(app, 'KeyE')
    }
    await start('Start')
    await text('Sun bell')
    await settledShot(app, 'harbor')
    await walk(0, 'z')
    await walk(-15)
    await ring('Ring Sun bell')
    await app.waitForGame("window.__game.world.getEntity('sun-star').enabled", 'Sun light')
    await settledShot(app, 'sun')
    await stop()
    await start('Continue')
    await app.waitForGame("window.__game.world.getEntity('sun-star').enabled && Math.abs(" + player + ".x + 15) < 0.5", 'the saved bell and island')
    await walk(0)
    await walk(-15, 'z')
    await ring('Ring Moon bell')
    await text('Sun · Moon')
    await walk(0, 'z')
    await walk(15)
    await ring('Ring Wave bell')
    await text('Sun · Moon · Wave')
    await walk(0)
    await walk(3.7, 'z')
    await walk(-2.65)
    await ring('Play Sun drum')
    await text('Play Moon')
    await walk(2.65)
    await ring('Play Wave drum')
    await text('Try the song again')
    await walk(-2.65)
    await ring('Play Sun drum')
    await walk(0)
    await ring('Play Moon drum')
    await walk(2.65)
    await ring('Play Wave drum')
    await text('The ferry is coming!')
    await app.waitForGame(rules + " === 'won'", 'the ferry to arrive')
    await app.shot('arrival')
    await text('Play again')
    await startFromTitle(app, rules, 'Play again')
    await text('0 / 3')
    await app.waitForGame("!window.__game.world.getEntity('sun-star').enabled", 'a fresh song')
    const errors = await app.eval("window.__foliage.play.getState().console.filter(l => l.level === 'error')")
    expect(!errors.length, 'Tidechime errors: ' + JSON.stringify(errors))
    await stop()
    const result = await app.call('tool:play_game', { check: 'tests/west.playcheck.json' }, 45_000)
    expect(!result.isError && result.text.includes('PASSED'), 'West bridge check failed: ' + result.text)
  },
}
