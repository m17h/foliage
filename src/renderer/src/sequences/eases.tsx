/**
 * Easing curves to pick by look and in plain words: the ones offered, a small
 * picture of a curve, and the picker. Used by a sequence's keys and by curves
 * named in the game's code (`ease: 'backOut'`).
 */
import { Select } from '@/components/ui'
import { ease as easeAt, easeNameOf } from '@shared/tween/ease'

/** Eases offered by name, in plain words; any other ease a key has is shown too. */
export const EASES: readonly { value: string; label: string; hint: string }[] = [
  { value: 'smooth', label: 'Smooth', hint: 'Eases in and out' },
  { value: 'linear', label: 'Even', hint: 'The same speed all the way' },
  { value: 'easeIn', label: 'Speed up', hint: 'Starts slow, arrives fast (a fall, a slam)' },
  { value: 'easeOut', label: 'Slow down', hint: 'Starts fast, settles (a door swinging open)' },
  { value: 'cubicInOut', label: 'Strong ease', hint: 'Slow start, fast middle, slow end' },
  { value: 'backOut', label: 'Overshoot', hint: 'Goes a little past, then settles' },
  { value: 'bounceOut', label: 'Bounce', hint: 'Drops and bounces' },
  { value: 'elasticOut', label: 'Wobble', hint: 'Springs past and wobbles' },
]

/** A small picture of an ease curve, so people pick by look. */
export function EaseIcon({ name, size = 18 }: { name: string; size?: number }) {
  const pad = 2
  const w = size - pad * 2
  const points: string[] = []
  for (let i = 0; i <= 24; i++) {
    const t = i / 24
    const v = easeAt(name, t)
    points.push(`${(pad + t * w).toFixed(2)} ${(size - pad - v * w * 0.7 - w * 0.15).toFixed(2)}`)
  }
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden className="shrink-0">
      <rect x="0.5" y="0.5" width={size - 1} height={size - 1} rx="3" fill="none" stroke="currentColor" strokeOpacity="0.18" />
      <path d={`M${points.join(' L')}`} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

const canonical = (name: string | undefined): string => easeNameOf(name ?? 'smooth') ?? 'smooth'

export function easeLabel(name: string | undefined): string {
  const value = canonical(name)
  return EASES.find((e) => e.value === value)?.label ?? value
}

export interface EasePickerProps {
  /** Any spelling of an ease (`back.out`); one that is not offered is listed too. */
  value: string | undefined
  onValueChange: (ease: string) => void
  className?: string
  'aria-label': string
}

/** The curves by name, each with its picture. */
export function EasePicker({ value, onValueChange, className, 'aria-label': label }: EasePickerProps) {
  const now = canonical(value)
  const known = EASES.some((e) => e.value === now)
  return (
    <Select
      size="sm"
      value={now}
      options={[...EASES, ...(known ? [] : [{ value: now, label: now }])].map((e) => ({ value: e.value, label: e.label, icon: <EaseIcon name={e.value} size={16} /> }))}
      onValueChange={onValueChange}
      className={className}
      aria-label={label}
    />
  )
}
