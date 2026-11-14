/** Easing curves drawn small, so people pick by look rather than by name. */
import { ease as easeFn } from '@shared/rig/evaluate'
import { RIG_EASES, type RigEase } from '@shared/rig/format'

export const EASE_INFO: Record<RigEase, { label: string; hint: string }> = {
  smooth: { label: 'Smooth', hint: 'Eases in and out' },
  linear: { label: 'Even', hint: 'Constant speed' },
  in: { label: 'Speed up', hint: 'Starts slow, ends fast (falling, a strike)' },
  out: { label: 'Slow down', hint: 'Starts fast, ends slow (landing, settling)' },
  inOut: { label: 'Strong ease', hint: 'Slow start, fast middle, slow end' },
  back: { label: 'Overshoot', hint: 'Goes a little past, then settles' },
  step: { label: 'Hold', hint: 'Holds, then jumps at the next key (classic pixel animation)' },
}

export const EASE_ORDER: readonly RigEase[] = ['step', 'smooth', 'linear', 'in', 'out', 'inOut', 'back'].filter((e) => (RIG_EASES as readonly string[]).includes(e)) as RigEase[]

export function EaseIcon({ ease, size = 18 }: { ease: RigEase; size?: number }) {
  const pad = 2
  const w = size - pad * 2
  let d = ''
  if (ease === 'step') d = `M${pad} ${size - pad} H${pad + w * 0.8} V${pad} H${size - pad}`
  else {
    const points: string[] = []
    for (let i = 0; i <= 20; i++) {
      const t = i / 20
      const v = easeFn(ease, t)
      points.push(`${(pad + t * w).toFixed(2)} ${(size - pad - v * w * 0.82 - w * 0.09).toFixed(2)}`)
    }
    d = `M${points.join(' L')}`
  }
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden className="shrink-0">
      <rect x="0.5" y="0.5" width={size - 1} height={size - 1} rx="3" fill="none" stroke="currentColor" strokeOpacity="0.18" />
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
