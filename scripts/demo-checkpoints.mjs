/** Real keyboard input and read-only progress checks for exported games: the demos, and src/test-projects/top-down-map. */
import { setTimeout as delay } from 'node:timers/promises'

/** What a game's title card says on its first and its Continue choice. The rest say Start and Continue. */
const TITLE_CHOICES = {
  'what-the-water-kept': ['Take her down', 'Go on with the night'],
  'a-slight-chance-of-me': ['float in', 'float on'],
}
export const titleChoice = (demo, continuing) => (TITLE_CHOICES[demo] ?? ['Start', 'Continue'])[continuing ? 1 : 0]
const says = (text, label) => text.toLowerCase().includes(label.toLowerCase())
/** Whether the title card offers to go on from a save. */
export const offersContinue = (demo, text) => says(text, titleChoice(demo, true))

/** Waits until the predicate holds in the game. An exported page's security policy refuses the eval that
 * Playwright's waitForFunction polls with, so this asks again from outside the page. */
export async function waitUntil(frame, predicate, arg, timeout = 20_000) {
  const end = Date.now() + timeout
  while (!(await frame.evaluate(predicate, arg))) {
    if (Date.now() > end) throw new Error('Still not true after ' + timeout / 1000 + ' s: ' + predicate)
    await delay(30)
  }
}

export async function startFromTitle(frame, keys, demo, continuing) {
  await waitUntil(frame, label => document.body.innerText.toLowerCase().includes(label.toLowerCase()), titleChoice(demo, continuing))
  await frame.locator('body').click({ position: { x: 20, y: 20 } })
  // GameRules intentionally ignores input during the first title frames.
  await delay(650)
  await keys.press('Enter', { delay: 180 })
  await waitUntil(frame, () => window.__game.world.findByBehavior('GameRules')[0]?.get('GameRules')?.state === 'playing')
}

// Drive the actual keyboard. Use position and contact instead of a fixed
// sleep to time jumps and turns on browsers with different frame rates.
export async function reachCheckpoint(demo, frame, keys) {
  const wait = predicate => waitUntil(frame, predicate)
  if (demo === 'top-down-map') {
    await keys.down('KeyD')
    await wait(() => window.__game.world.getEntity('player').position.x > -2)
    await keys.up('KeyD')
    await wait(() => document.body.innerText.includes('Take crate'))
    await keys.press('KeyE', { delay: 180 })
  } else if (demo === 'kitepost') {
    await keys.down('KeyD')
    await wait(() => window.__game.world.getEntity('player').position.x > 3.5)
    await keys.press('Space', { delay: 180 })
    await wait(() => {
      const hero = window.__game.world.getEntity('player')
      return hero.position.x > 9.3 && hero.get('PlatformerCharacter').state === 'ground'
    })
    await keys.press('Space', { delay: 180 })
    await wait(() => window.__game.world.getEntity('player').position.x > 15.7)
    await keys.up('KeyD')
  } else if (demo === 'what-the-water-kept') {
    // Down to the gramophone in the shallow street, grip it, and bring it up under the crane.
    const hold = async (held, ms) => {
      for (const key of held) await keys.down(key)
      await delay(ms)
      for (const key of held) await keys.up(key)
    }
    await delay(900)
    await hold(['KeyA', 'KeyS'], 2700)
    await hold(['KeyA'], 3300)
    await delay(1300)
    await keys.press('Space', { delay: 150 })
    await wait(() => window.__game.world.getEntity('arm').get('MechanicalArm').holding()?.get('Keepsake'))
    await hold(['KeyD', 'KeyW'], 4200)
    await hold(['KeyD'], 3000)
  } else if (demo === 'a-slight-chance-of-me') {
    // Over to the turnips, and rain until they have had enough.
    await delay(3200)
    await keys.down('KeyA')
    await keys.down('KeyW')
    await delay(420)
    await keys.up('KeyA')
    await keys.up('KeyW')
    await delay(700)
    await keys.down('Space')
    await wait(() => window.__game.world.findByBehavior('Wish').some(wish => wish.get('Wish').done))
    await keys.up('Space')
  } else {
    await keys.down('KeyW')
    await wait(() => window.__game.world.getEntity('player').position.z < 0.4)
    await keys.up('KeyW')
    await keys.down('KeyA')
    await wait(() => window.__game.world.getEntity('player').position.x < -14.5)
    await keys.up('KeyA')
    await keys.press('KeyE', { delay: 180 })
  }
  await checkProgress(demo, frame)
}

export async function checkProgress(demo, frame) {
  if (demo === 'top-down-map') {
    await waitUntil(frame, () => !window.__game.world.getEntity('crate-1').enabled && document.body.innerText.includes('Crates 1 / 3'))
  } else if (demo === 'kitepost') {
    await waitUntil(frame, () => !window.__game.world.getEntity('stamp-1').enabled && document.body.innerText.includes('Windmill'))
  } else if (demo === 'what-the-water-kept') {
    await waitUntil(frame, () => window.__game.world.findByBehavior('Keepsake').filter(k => k.get('Keepsake').aboard()).length === 1)
  } else if (demo === 'a-slight-chance-of-me') {
    await waitUntil(frame, () => window.__game.world.findByBehavior('Wish').filter(wish => wish.get('Wish').done).length === 1)
  } else {
    await waitUntil(frame, () => window.__game.world.getEntity('sun-star').enabled)
  }
}
