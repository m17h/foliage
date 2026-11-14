/**
 * Where the pointer is over the viewport (container pixels), or null when it
 * is elsewhere. Paste puts things there, standing on what is under it.
 */
let at: { x: number; y: number } | null = null
/** Where the viewport was right-clicked: its menu's Paste puts things there. */
let menuAt: { x: number; y: number; time: number } | null = null

export function trackViewportPointer(container: HTMLElement): () => void {
  const move = (e: PointerEvent) => {
    const r = container.getBoundingClientRect()
    at = { x: e.clientX - r.left, y: e.clientY - r.top }
    menuAt = null
  }
  const menu = (e: MouseEvent) => {
    const r = container.getBoundingClientRect()
    menuAt = { x: e.clientX - r.left, y: e.clientY - r.top, time: performance.now() }
  }
  const leave = () => {
    at = null
  }
  container.addEventListener('pointermove', move)
  container.addEventListener('pointerleave', leave)
  container.addEventListener('contextmenu', menu)
  return () => {
    container.removeEventListener('contextmenu', menu)
    container.removeEventListener('pointermove', move)
    container.removeEventListener('pointerleave', leave)
    at = null
  }
}

export function viewportPointer(): { x: number; y: number } | null {
  // A right-click spot counts while its menu can still be open, not for a later Paste from elsewhere.
  return at ?? (menuAt && performance.now() - menuAt.time < 20000 ? { x: menuAt.x, y: menuAt.y } : null)
}
