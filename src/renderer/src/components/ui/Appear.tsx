import { useCallback } from 'react'
import type { ComponentProps, Ref, RefCallback } from 'react'
import { withMotion, type Motion } from './motion'
import './ui.css'

/** `motionRef` joined with a ref of your own (motion.ts). */
export function useMotionRef<T extends HTMLElement>(ref: Ref<T> | undefined): RefCallback<T> {
  return useCallback((node: T | null) => withMotion(ref)(node), [ref])
}

export interface AppearProps extends ComponentProps<'div'> {
  /** How it comes and goes (motion.ts). Default `rise`: up from a few pixels below. */
  motion?: Motion
}

/**
 * A div that comes in with motion when it mounts and goes out with motion when
 * it is removed: `{shown ? <Appear motion="drop" className="…">…</Appear> : null}`.
 * For anything floating (absolute, fixed); things in the flow use `Collapse`.
 */
export function Appear({ motion = 'rise', ref, ...rest }: AppearProps) {
  return <div {...rest} ref={useMotionRef(ref)} data-motion={motion} />
}
