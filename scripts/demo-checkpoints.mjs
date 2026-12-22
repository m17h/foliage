/** Real keyboard input and read-only progress checks for exported games: the demos, and src/test-projects/top-down-map. */
import { setTimeout as delay } from 'node:timers/promises'

export async function startFromTitle(frame, keys, text) {
  await frame.waitForFunction(label => document.body.innerText.includes(label), text)
  await frame.locator('body').click({ position: { x: 20, y: 20 } })
  // GameRules intentionally ignores input during the first title frames.
  await delay(650)
  await keys.press('Enter', { delay: 180 })
  await frame.waitForFunction(() => window.__game.world.getEntity('game')?.get('GameRules')?.state === 'playing')
}

// Drive the actual keyboard. Use position and contact instead of a fixed
// sleep to time jumps and turns on browsers with different frame rates.
export async function reachCheckpoint(demo, frame, keys) {
  const wait = predicate => frame.waitForFunction(predicate)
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
    await frame.waitForFunction(() => !window.__game.world.getEntity('crate-1').enabled && document.body.innerText.includes('Crates 1 / 3'))
  } else if (demo === 'kitepost') {
    await frame.waitForFunction(() => !window.__game.world.getEntity('stamp-1').enabled && document.body.innerText.includes('Windmill'))
  } else {
    await frame.waitForFunction(() => window.__game.world.getEntity('sun-star').enabled)
  }
}
