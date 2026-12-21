/**
 * Pictures of the game (the AI's `play_game` capture, and any capture the main
 * process takes of the game view) show only the game: while
 * `<html data-clean-capture>` is set, editor overlays over the game are
 * hidden: anything marked `data-editor-overlay` (the Tuning panel), the
 * play layer's frame and hints, open menus, popovers and toasts. The main
 * process sets the attribute, waits for a frame, captures and clears it
 * (src/main/game/index.ts). The viewport capture renders the canvas alone and
 * needs none of this. `data-tag-picture` (tags/picture.ts) hides only what belongs to pointing at a thing.
 */
const RULE = `
html[data-clean-capture] [data-editor-overlay],
html[data-clean-capture] [data-play-layer] > :not(:first-child),
html[data-clean-capture] [data-radix-popper-content-wrapper],
html[data-clean-capture] section[aria-label="Notifications"],
html[data-clean-capture] [data-tag-mark],
html[data-tag-picture] [data-tag-mark],
html[data-tag-picture] [data-radix-popper-content-wrapper],
html[data-tag-picture] section[aria-label="Notifications"] {
  visibility: hidden !important;
}`

let installed = false

export function installCleanCapture(): void {
  if (installed || typeof document === 'undefined') return
  installed = true
  const style = document.createElement('style')
  style.dataset.cleanCapture = ''
  style.textContent = RULE
  document.head.appendChild(style)
}
