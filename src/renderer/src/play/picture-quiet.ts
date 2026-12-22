/**
 * While the game is laid out for a picture (picture.ts) the page is bigger than the window for a moment.
 * The interface keeps its size, so nothing in it hears of a resize. Imported before anything else listens
 * for one (main.tsx).
 */
let hushed = false

const hush = (event: Event) => {
  if (hushed) event.stopImmediatePropagation()
}

export function hushResizes(on: boolean): void {
  hushed = on
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('resize', hush, true)
  window.visualViewport?.addEventListener('resize', hush, true)
}
