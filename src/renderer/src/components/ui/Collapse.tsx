import { useEffect, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { useHeld } from './held'
import { motionMs } from './motion'
import './ui.css'

export interface CollapseProps {
  open: boolean
  /** `y` (default) opens downward, `x` sideways (a panel beside something; its content keeps its width). */
  axis?: 'x' | 'y'
  /** The edge the content sticks to while it opens: `end` slides it in from the start side (a panel on the left). Default `start`. */
  anchor?: 'start' | 'end'
  /** The parent's `gap` in px along the axis: folded away with it, so nothing jumps when this comes or goes. */
  gap?: number
  /** Opens when it mounts, instead of being open already (rows added to a list). */
  appear?: boolean
  className?: string
  /** Classes of the box around the content. */
  contentClassName?: string
  children?: ReactNode
}

/**
 * Shows and hides something that takes room: it opens to its content's size
 * while what is next to it moves over, and closes the same way. Children are
 * mounted while open and until they have closed (what they last showed stays
 * as it was); closing ones are inert. Open from the start shows at once.
 */
export function Collapse({ open, axis = 'y', anchor = 'start', gap = 0, appear = false, className, contentClassName, children }: CollapseProps) {
  const [was, setWas] = useState(open)
  // `rest`: not moving. The content is clipped only while it moves, so focus rings and shadows are whole at rest.
  const [phase, setPhase] = useState<'rest' | 'moving'>(appear && open ? 'moving' : 'rest')
  if (was !== open) {
    setWas(open)
    setPhase('moving')
  }
  const moving = phase === 'moving' || was !== open
  const shown = useHeld(children, open)
  useEffect(() => {
    if (phase !== 'moving') return
    // A timer, not `transitionend`: it also comes when the transition never ran (a hidden panel, no change in size).
    const timer = setTimeout(() => setPhase('rest'), motionMs(open ? '--motion-open' : '--motion-close') + 20)
    return () => clearTimeout(timer)
  }, [phase, open])
  if (!open && !moving) return null
  return (
    <div
      className={cn('ui-collapse', className)}
      data-axis={axis}
      data-anchor={anchor}
      data-state={open ? 'open' : 'closed'}
      data-moving={moving ? '' : undefined}
      inert={!open}
      style={gap ? ({ '--collapse-gap': `${gap}px` } as CSSProperties) : undefined}
    >
      <div className={contentClassName}>{shown}</div>
    </div>
  )
}
