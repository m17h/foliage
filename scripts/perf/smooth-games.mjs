/**
 * The games `npm run bench:smooth` plays, and how: `play(p)` runs inside the game's page (perf/smooth-play.mjs
 * is `p`), like a person who meets as much as possible in a minute or so. Sent as text: no outside names in it.
 */
/* global window */
import { join } from 'node:path'

const WASD = ['KeyW', 'KeyA', 'KeyS', 'KeyD']
const bench = (round, id) => join(process.env.LOCALAPPDATA ?? join(process.env.HOME ?? '.', '.local', 'share'), 'Foliage', 'benchmarks', round, 'records', id, 'project')
const roam = (ways, acts, seconds) => `
  await p.wait(1500)
  for (let i = 0; i < 6; i++) { await p.tap('Enter'); await p.wait(700) }
  await p.steadily('start')
  p.phase('play')
  await p.roam(${JSON.stringify(ways)}, ${JSON.stringify(acts)}, ${seconds})
  await p.steadily('play')
  p.phase('pause menu')
  await p.tap('Escape'); await p.wait(700); await p.tap('Escape'); await p.wait(400)
  p.press('Resume') || p.press('Continue') || p.press('Back')
  await p.wait(400)`

/** id, where it comes from (a demo, a test project or a folder outside the repo) and what to do in it. */
export const GAMES = [
  { id: 'storm', title: 'A Slight Chance of Me', demo: 'a-slight-chance-of-me', play: roam(WASD, ['Space', 'KeyE', 'KeyE', 'KeyQ'], 45) },
  { id: 'water', title: 'What the Water Kept', demo: 'what-the-water-kept', play: roam(WASD, ['Space', 'KeyQ', 'ShiftLeft'], 45) },
  { id: 'kitepost', title: 'Kitepost', demo: 'kitepost', play: roam(['KeyA', 'KeyD', 'KeyD', 'KeyD'], ['Space', 'Space'], 40) },
  { id: 'tidechime', title: 'Tidechime', demo: 'tidechime', play: roam(WASD, ['KeyE'], 40) },
  { id: 'rings', title: 'Capsule rings', test: 'capsule-rings', play: roam(WASD, ['Space'], 20) },
  { id: 'lantern', title: 'Lantern platformer', test: 'lantern-platformer', play: roam(['KeyA', 'KeyD', 'KeyD'], ['Space', 'KeyJ'], 25) },
  { id: 'map', title: 'Top-down map', test: 'top-down-map', play: roam(WASD, ['KeyE'], 20) },
  {
    id: 'shooter', title: 'Shooter (shooter-1)', folder: bench('2026-12-22-new-instructions', 'shooter-1'),
    play: `
      await p.wait(2500)
      for (let i = 0; i < 5; i++) { await p.tap('Enter'); await p.wait(900) }
      await p.steadily('start')
      p.phase('play')
      const foe = () => {
        const g = window.__game, m = g.active.matrixWorld.elements
        return [...g.world.entities.values()].filter((e) => /reaper|stalker|longshot|drum/i.test(e.name) && !e.destroyed && e.active).map((e) => {
          const q = e.object3D.matrixWorld.elements, d = [q[12] - m[12], q[13] + 1.2 - m[13], q[14] - m[14]], n = Math.hypot(...d)
          return { n, yaw: Math.atan2(-d[0], -d[2]), pitch: Math.asin(d[1] / n), mine: { yaw: Math.atan2(m[8], m[10]), pitch: Math.asin(-m[9]) } }
        }).filter((f) => f.n > 1).sort((a, b) => a.n - b.n)[0]
      }
      const aim = async () => {
        for (let i = 0; i < 5; i++) {
          const f = foe()
          if (!f) return
          const turn = Math.atan2(Math.sin(f.yaw - f.mine.yaw), Math.cos(f.yaw - f.mine.yaw))
          if (Math.abs(turn) < 0.03) return
          await p.look(-turn / 0.0022, -(f.pitch - f.mine.pitch) / 0.0022, 60)
          await p.wait(40)
        }
      }
      await p.roam(${JSON.stringify([...WASD, 'KeyW'])}, ['Mouse0', 'Mouse0', 'Mouse0', 'KeyR', 'Space', 'KeyQ', 'KeyG', 'Digit2', 'Digit1', 'Digit3', 'Mouse2'], 60, aim)
      await p.steadily('play')`,
  },
  { id: 'castle', title: 'Castle (castle-1)', folder: bench('2026-12-22-new-instructions', 'castle-1'), play: roam(WASD, ['Mouse0', 'Mouse0', 'Mouse0', 'KeyE', 'Mouse2'], 60) },
  ...['lighthouse', 'lighthouse-bare'].map((id) => ({
    id, title: id === 'lighthouse' ? 'Skerrylight (lighthouse-1)' : 'Skerrylight without its own reserve of lights and specks', folder: bench('2026-12-22-free-agents', 'lighthouse-1'),
    ...(id === 'lighthouse' ? {} : { without: 'KeptReady' }),
    play: `
      await p.wait(2500)
      p.press('Light the lamp')
      await p.wait(2500)
      await p.steadily('start')
      p.phase('play')
      const end = performance.now() + 75000
      let fired = 0
      while (performance.now() < end) {
        const a = performance.now() / 1800
        await p.mouse(0.5 + Math.cos(a) * 0.3, 0.5 + Math.sin(a) * 0.33)
        if (performance.now() - fired > 2500) { fired = performance.now(); await p.click(60) }
        if (p.random() < 0.004) await p.tap('Digit2')
        await p.wait(16)
      }
      await p.steadily('play')`,
  })),
]
