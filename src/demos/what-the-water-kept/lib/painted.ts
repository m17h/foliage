import type { Game } from 'engine'

/** Plays a one-shot effect with smooth edges (a 2D scene would draw it as pixel art) and clears it away after. */
export function paint(game: Game, effect: string, at: { x: number; y: number }, size = 1, seconds = 4) {
  if (!effect) return
  const spray = game.spawn({ name: 'Effect', components: { effect: { effect, style: 'smooth', size, loop: false } } }, {
    position: [at.x, at.y, 3],
  })
  game.after(seconds, () => {
    if (!spray.destroyed) spray.destroy()
  })
}
