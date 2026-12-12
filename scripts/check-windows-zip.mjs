/** The Windows half of the opt-in export check. Drive the executable in
 * the extracted ZIP. No shell test hooks beyond its isolated player profile. */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { checkProgress, reachCheckpoint, startFromTitle } from './demo-checkpoints.mjs'

const [demo, program, output] = process.argv.slice(2)
const { _electron: electron } = createRequire(import.meta.url)(process.env.FOLIAGE_WINDOWS_E2E)
const evidence = join(output, 'relaunch')
mkdirSync(evidence)
const reports = []
const arcade = demo === 'ring-runner'

async function play(frame, keys, continuing) {
  if (arcade) {
    await frame.waitForFunction(() => window.__game.screens.data.get('score') === 0)
    if (!continuing) {
      await keys.down('KeyD')
      await frame.waitForFunction(() => window.__game.screens.data.get('score') === 1)
      await keys.up('KeyD')
    }
    return
  }
  await startFromTitle(frame, keys, continuing ? 'Continue' : 'Start')
  if (demo === 'lantern-hollow') {
    if (continuing) {
      await frame.waitForFunction(() => window.__game.world.getEntity('gem-1')?.enabled === false && window.__game.screens.data.get('gems') === 1)
    } else {
      await keys.down('KeyD')
      await frame.waitForFunction(() => window.__game.world.getEntity('player').position.x > 1.2)
      await keys.press('Space', { delay: 200 })
      await frame.waitForFunction(() => window.__game.world.getEntity('player').position.x > 4.5)
      await keys.up('KeyD')
      await frame.waitForFunction(() => window.__game.screens.data.get('gems') === 1)
    }
    return
  }
  if (continuing) await checkProgress(demo, frame)
  else await reachCheckpoint(demo, frame, keys)
  if (demo === 'honeybell-farm') {
    // Quit while a real plant is growing. Continue must restore the bed
    // and position, then let the same player harvest without watering twice.
    if (continuing) {
      await frame.waitForFunction(() => Math.abs(window.__game.world.getEntity('player').position.x + 1.5) < 0.65)
      await frame.waitForFunction(() => document.body.innerText.includes('Pick pumpkin'))
      await keys.press('KeyE', { delay: 180 })
      await frame.waitForFunction(() => !window.__game.world.getEntity('vine-1').enabled && document.body.innerText.includes('1 / 3'))
    } else {
      await keys.down('KeyD')
      await frame.waitForFunction(() => window.__game.world.getEntity('player').position.x >= -1.65)
      await keys.up('KeyD')
      await frame.waitForFunction(() => document.body.innerText.includes('Water blossom'))
      await keys.press('KeyE', { delay: 180 })
      await frame.waitForFunction(() => !document.body.innerText.includes('Water blossom'))
    }
  }
}

for (const phase of ['start', 'continue', 'fresh']) {
  // Two processes share one initially empty profile. The last launch checks
  // that the checkpoint didn't end up beside the game or in a global save.
  const profile = resolve(evidence, phase === 'fresh' ? 'second-player' : 'first-player')
  const env = { ...process.env, FOLIAGE_GAME_CHECK: profile, FOLIAGE_GAME_CHECK_MS: '120000' }
  delete env.ELECTRON_RUN_AS_NODE
  const app = await electron.launch({ executablePath: program, cwd: dirname(program), env, timeout: 30_000 })
  const child = app.process()
  const exit = once(child, 'exit')
  let page
  try {
    page = await app.firstWindow({ timeout: 20_000 })
    page.setDefaultTimeout(20_000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.location().url + ' ' + msg.text()) })
    page.on('response', response => { if (response.status() >= 400) errors.push(response.status() + ' ' + response.url()) })
    const actual = await app.evaluate(({ app, session }) => ({
      exe: app.getPath('exe'), data: app.getPath('userData'), storage: session.defaultSession.storagePath,
    }))
    assert.equal(actual.exe.toLowerCase(), resolve(program).toLowerCase())
    assert.equal(actual.data.toLowerCase(), join(profile, 'profile').toLowerCase())
    assert.equal(actual.storage?.toLowerCase(), actual.data.toLowerCase())
    const frame = page.mainFrame()
    await frame.waitForFunction(() => window.__game?.running && window.__game.totalFrames > 2)
    if (!arcade) await frame.waitForFunction(() => window.__game.world.getEntity('game')?.get('GameRules')?.state === 'title')
    assert.equal(page.url(), 'age-game://game/index.html')
    const continuing = phase === 'continue'
    const title = await frame.locator('body').innerText()
    assert.equal(title.includes('Continue'), continuing && !arcade, title)
    const saved = () => frame.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('foliage.save:id:')).length)
    assert.equal(await saved(), continuing && !arcade ? 1 : 0)
    await page.screenshot({ path: join(evidence, phase + '-title.png') })
    if (phase !== 'fresh') {
      await play(frame, page.keyboard, continuing)
      if (arcade) assert.equal(await saved(), 0)
      else if (demo !== 'lantern-hollow') await frame.waitForFunction(() => Object.keys(localStorage).some(k => k.startsWith('foliage.save:id:')))
      await page.screenshot({ path: join(evidence, phase + '-checkpoint.png') })
    }
    assert.deepEqual(errors, [])
    reports.push({ phase, pid: child.pid, title, saves: await saved(), ...(phase === 'fresh' ? {} : { progress: await frame.locator('body').innerText() }) })
  } catch (error) {
    await page?.screenshot({ path: join(evidence, phase + '-failed.png'), timeout: 3000 }).catch(() => {})
    throw error
  } finally {
    // Close through Electron's normal quit path, including pagehide and
    // storage shutdown. Never launch a successor while its predecessor lives.
    await app.close()
    const [code, signal] = await exit
    assert.equal(signal, null)
    assert.equal(code, 0)
  }
}
writeFileSync(join(evidence, 'proof.json'), JSON.stringify(reports, null, 2))
console.log('PASS', demo, arcade ? 'Windows ZIP score reset after quit' : 'Windows ZIP checkpoint, Continue after quit, second player')
