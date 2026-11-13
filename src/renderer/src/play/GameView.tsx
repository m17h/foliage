/**
 * The running game. Fills its parent (which must be positioned); renders
 * nothing while stopped. The game's frame is owned by the play controller,
 * so re-rendering this component never reloads the game.
 */
import { useLayoutEffect, useRef } from 'react'
import { usePlayStore } from '@/store/play'
import { attachGameHost, focusPlayFrame } from './frames'

export function GameView() {
  const active = usePlayStore((state) => state.status !== 'stopped')
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const element = ref.current
    if (!active || !element) return
    return attachGameHost(element)
  }, [active])

  if (!active) return null
  return (
    <div
      ref={ref}
      data-testid="game-view"
      style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: '#000' }}
      onPointerDown={focusPlayFrame}
    />
  )
}
