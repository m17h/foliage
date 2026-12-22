/**
 * A behavior's "Scene change" settings as a transition (GameRules' card;
 * a project's own copy of GameRules or its own behaviors can use it too).
 * Settings left out keep what every game did before: a black fade, half
 * of `transitionTime` out and half in.
 */
import type { Entity } from '../api'
import { angleOf, DEFAULT_TRANSITION, transitionLook, TRANSITION_EASES, type TransitionEase, type TransitionSpec } from '@shared/transition/format'

export interface SceneChangeParams {
  /** A kind, a picture's path, the name of one drawn by code, or "none" (a cut). */
  transition: string
  /** Seconds out and back in, together. */
  transitionTime: number
  transitionColor?: string
  /** Seconds going out / coming in, each; 0: half of `transitionTime`. */
  transitionOut?: number
  transitionIn?: number
  transitionEase?: string
  transitionEdge?: string
  transitionDirection?: string
  /** Iris: the object it closes on (null: the player). */
  transitionAt?: Entity | null
}

export function sceneChangeTransition(p: SceneChangeParams): TransitionSpec | null {
  if (p.transition === 'none') return null
  const total = Math.max(0.05, Number.isFinite(p.transitionTime) ? p.transitionTime : DEFAULT_TRANSITION.out + DEFAULT_TRANSITION.in)
  const each = (v: number | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(10, v) : total / 2)
  const at = p.transitionAt && !p.transitionAt.destroyed ? { object: p.transitionAt.id } : ('player' as const)
  return {
    ...(transitionLook(p.transition) ?? { kind: 'fade' as const }),
    color: p.transitionColor || DEFAULT_TRANSITION.color,
    out: each(p.transitionOut),
    in: each(p.transitionIn),
    ease: (TRANSITION_EASES as readonly string[]).includes(p.transitionEase ?? '') ? (p.transitionEase as TransitionEase) : 'smooth',
    edge: p.transitionEdge === 'hard' ? 'hard' : 'soft',
    angle: angleOf(p.transitionDirection) ?? 0,
    at,
  }
}
