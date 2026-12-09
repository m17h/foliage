/**
 * A sequence's screen fade over the editor's view while it is previewed
 * (sequences/controller.ts); the game draws its own while playing.
 */
import { usePreviewInfo } from './controller'

export function SequenceFadeOverlay() {
  const fade = usePreviewInfo((s) => s.fade)
  // A cover drawn as a transition (`style`) is drawn by the transition layer (transitions/TransitionLayer.tsx).
  if (!fade || fade.amount <= 0 || fade.style) return null
  return <div aria-hidden data-sequence-fade className="pointer-events-none absolute inset-0 z-[5]" style={{ background: fade.color, opacity: Math.min(1, fade.amount) }} />
}
