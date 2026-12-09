/**
 * The viewport's layer for scene transitions ("Try it" on a Scene change
 * card, a sequence's styled screen cover): over the world, under the editor's
 * handles and overlays.
 */
import { useEffect, useRef } from 'react'
import { usePreviewInfo } from '@/sequences/controller'
import { registerTransitionLayer, showSequenceCover } from './editor-view'

export function TransitionLayer() {
  const ref = useRef<HTMLDivElement>(null)
  const cover = usePreviewInfo((s) => s.fade)
  useEffect(() => (ref.current ? registerTransitionLayer(ref.current) : undefined), [])
  useEffect(() => {
    if (cover?.style) showSequenceCover(cover)
    return () => showSequenceCover(null)
  }, [cover])
  return <div ref={ref} aria-hidden data-transition-layer className="pointer-events-none absolute inset-0 z-[5] overflow-hidden" />
}
