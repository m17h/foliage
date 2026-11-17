/** Keyboard state: WASD or arrow keys to move, Space to jump, Shift and E as extra buttons. */
const down = new Set<string>()
const pressed = new Set<string>()

addEventListener('keydown', (e) => {
  if (!down.has(e.code)) pressed.add(e.code)
  down.add(e.code)
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault()
})
addEventListener('keyup', (e) => down.delete(e.code))
addEventListener('blur', () => down.clear())

export const input = {
  /** Held right now. */
  isDown: (code: string) => down.has(code),
  /** Went down since the last `endFrame()`. */
  wasPressed: (code: string) => pressed.has(code),
  /** Movement from WASD / arrows: x right, y up, each -1..1. */
  axis(): { x: number; y: number } {
    const x = (down.has('KeyD') || down.has('ArrowRight') ? 1 : 0) - (down.has('KeyA') || down.has('ArrowLeft') ? 1 : 0)
    const y = (down.has('KeyW') || down.has('ArrowUp') ? 1 : 0) - (down.has('KeyS') || down.has('ArrowDown') ? 1 : 0)
    return { x, y }
  },
  jump: () => pressed.has('Space'),
  /** Call once at the end of every frame. */
  endFrame: () => pressed.clear(),
}
