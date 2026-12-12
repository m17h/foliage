import { expect, settledShot, startFromTitle, waitForEditor } from './scenarios.mjs'

/** Use the player controls for every crossing, including the fall and the win. */
export const platformerScenario = {
  name: 'Kitepost delivers three letters, returns from a fall, continues from the mill and replays',
  timeoutMs: 150_000,
  async run(t) {
    const { app } = t
    await app.waitFor("document.body.innerText.includes('New project')", 'the welcome screen')
    await settledShot(app, 'welcome')
    await app.click({ text: 'Play the Kitepost demo' })
    await waitForEditor(t, 60_000)
    const play = '[role=group][aria-label="Play controls"] button'
    const rules = "window.__game.world.getEntity('game').get('GameRules').state"
    const player = "window.__game.world.getEntity('player')"
    const x = player + '.position.x'
    const grounded = player + ".get('PlatformerCharacter').state === 'ground'"
    const text = line => app.waitForGame('document.body.innerText.includes(' + JSON.stringify(line) + ')', line)
    const start = async (button) => {
      await app.click({ text: 'Play', selector: play })
      await app.waitForGame(rules + " === 'title'", 'the title card', 60_000)
      await text(button)
      await startFromTitle(app, rules, button)
      await app.waitForGame(grounded, 'Pip to land')
    }
    const right = ['KeyD']
    const jump = ['KeyD', 'Space']
    const input = steps => app.call('game.input', { steps })
    const travelTime = async goal => Math.round((goal - await app.gameEval(x)) * 1000 / 7)
    const here = async goal => {
      const actual = await app.gameEval(x)
      expect(Math.abs(actual - goal) < 0.65, 'Expected Pip near ' + goal + ', reached ' + actual)
    }
    const runTo = async goal => {
      const ms = await travelTime(goal)
      if (ms > 50) await input([{ keys: right, ms }, { ms: 200 }])
      await here(goal)
    }
    const cross = async (edge, goal) => {
      await runTo(edge - 0.8)
      const ms = await travelTime(goal)
      const hops = edge < 12 ? [{ keys: jump, ms }] : [
        { keys: jump, ms: 360 }, { keys: right, ms: 80 }, { keys: jump, ms: ms - 440 },
      ]
      await input([...hops, { ms: 800 }])
      await here(goal)
      await app.waitForGame(grounded, 'a safe landing at ' + goal)
    }

    await start('Start')
    await text('Orchard')
    await settledShot(app, 'post-office')
    await cross(5, 9)
    await cross(11, 16.5)
    await text('Windmill')
    await input([{ keys: right, ms: 900 }, { ms: 1600 }])
    await here(16.5)
    await cross(21, 25.5)
    await cross(27, 33)
    await cross(35, 41.5)
    await runTo(44.5)
    await text('Lighthouse')
    await settledShot(app, 'mill')
    await app.click({ text: 'Stop', selector: play })
    await app.waitFor("window.__foliage.play.getState().status === 'stopped'", 'Stop')
    await start('Continue')
    await text('Lighthouse')
    await here(44.5)
    await app.waitForGame("!window.__game.world.getEntity('stamp-1').enabled", 'the stamp to stay collected')
    await cross(48, 52.5)
    await cross(54, 58.5)
    await cross(60, 65.5)
    await cross(67, 73.5)
    await cross(75, 81.5)
    await settledShot(app, 'lighthouse')
    // Delivery freezes Pip at the edge of the letter's reach.
    await input([{ keys: right, ms: 500 }])
    await app.waitForGame(rules + " === 'won'", 'the last delivery')
    await text('Play again')
    await startFromTitle(app, rules, 'Play again')
    await text('Orchard')
    await app.waitForGame("window.__game.world.getEntity('stamp-1').enabled", 'a fresh set of stamps')
    const errors = await app.eval("window.__foliage.play.getState().console.filter(l => l.level === 'error')")
    expect(!errors.length, 'Kitepost errors: ' + JSON.stringify(errors))
    await app.click({ text: 'Stop', selector: play })
    await app.waitFor("window.__foliage.play.getState().status === 'stopped'", 'Stop')
    const result = await app.call('tool:play_game', { check: 'tests/orchard.playcheck.json' }, 45_000)
    expect(!result.isError && result.text.includes('PASSED'), 'Orchard check failed: ' + result.text)
  },
}
