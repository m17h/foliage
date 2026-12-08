import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link2, Link2Off } from 'lucide-react'
import { cn } from '@/lib/cn'
import { IconButton } from './IconButton'
import { decimalsOf, roundTo } from './number'
import { NumberField } from './NumberField'

export type Vec3Tuple = [number, number, number]

export interface VectorFieldProps {
  value: readonly [number, number, number]
  /** Live tuple while scrubbing one component (and typed commits when `onCommit` is absent). */
  onChange?: (value: Vec3Tuple) => void
  /** Discrete commit of the whole tuple after typing or stepping one component. */
  onCommit?: (value: Vec3Tuple) => void
  onScrubStart?: () => void
  onScrubEnd?: (value: Vec3Tuple) => void
  /** `true` for all components, or per component for multi-selection. */
  mixed?: boolean | readonly [boolean, boolean, boolean]
  min?: number
  max?: number
  step?: number
  scrubStep?: number
  precision?: number
  /** Suffix for every component, e.g. "°". */
  unit?: string
  /** Component labels. Default X / Y / Z. */
  labels?: readonly [string, string, string]
  /** Spoken names of the components when the labels are symbols. Default: the labels. */
  axisNames?: readonly [string, string, string]
  /**
   * Components shown, e.g. [0, 1] for X and Y in a 2D scene. Hidden ones keep
   * their value (callbacks still get the full tuple) and the lock ignores them.
   */
  axes?: readonly (0 | 1 | 2)[]
  /** Show a toggle that keeps proportions when one component changes (uniform scale). */
  lockable?: boolean
  /** Controlled lock state. */
  locked?: boolean
  defaultLocked?: boolean
  onLockedChange?: (locked: boolean) => void
  /** Reserve the lock toggle's space without showing it, so rows align with a lockable sibling. */
  reserveLockSpace?: boolean
  size?: 'sm' | 'md'
  disabled?: boolean
  readOnly?: boolean
  className?: string
  /** Prefix for the per-component aria-labels, e.g. "Position" -> "Position X". */
  'aria-label'?: string
}

const AXIS_CLASS = ['text-axis-x', 'text-axis-y', 'text-axis-z'] as const
const DEFAULT_LABELS = ['X', 'Y', 'Z'] as const

/** Three NumberFields labeled X/Y/Z with axis colors. Callbacks always receive the full tuple. */
export function VectorField(props: VectorFieldProps) {
  const {
    value,
    mixed,
    min,
    max,
    step = 0.1,
    scrubStep,
    unit,
    labels = DEFAULT_LABELS,
    lockable,
    reserveLockSpace,
    size = 'sm',
    disabled,
    readOnly,
    className,
  } = props
  const precision = props.precision ?? Math.max(3, decimalsOf(step))

  const [lockedState, setLockedState] = useState(props.defaultLocked ?? false)
  const locked = props.locked ?? lockedState

  const latest = useRef({ props, locked, precision })
  useLayoutEffect(() => {
    latest.current = { props, locked, precision }
  })
  /** Value when the current scrub started; proportional scaling is computed from it to avoid drift. */
  const scrubBase = useRef<Vec3Tuple | null>(null)

  const compute = useCallback((axis: 0 | 1 | 2, next: number, from: readonly number[]): Vec3Tuple => {
    const { locked: isLocked, precision: prec } = latest.current
    const out: Vec3Tuple = [from[0] ?? 0, from[1] ?? 0, from[2] ?? 0]
    if (isLocked) {
      const ref = out[axis]
      for (const i of latest.current.props.axes ?? ([0, 1, 2] as const)) {
        if (i === axis) continue
        out[i] = roundTo(ref !== 0 ? out[i] * (next / ref) : out[i] + (next - ref), prec)
      }
    }
    out[axis] = next
    return out
  }, [])

  // Stable per-axis callbacks so the memoized NumberFields of untouched axes don't re-render.
  const handlers = useMemo(
    () =>
      ([0, 1, 2] as const).map((axis) => ({
        onScrubStart: () => {
          scrubBase.current = [...latest.current.props.value] as Vec3Tuple
          latest.current.props.onScrubStart?.()
        },
        onChange: (v: number) => {
          const from = scrubBase.current ?? latest.current.props.value
          latest.current.props.onChange?.(compute(axis, v, from))
        },
        onScrubEnd: (v: number) => {
          const from = scrubBase.current ?? latest.current.props.value
          scrubBase.current = null
          latest.current.props.onScrubEnd?.(compute(axis, v, from))
        },
        onCommit: (v: number) => {
          const p = latest.current.props
          ;(p.onCommit ?? p.onChange)?.(compute(axis, v, p.value))
        },
      })),
    [compute],
  )

  const toggleLock = () => {
    const next = !locked
    if (props.locked === undefined) setLockedState(next)
    props.onLockedChange?.(next)
  }

  const prefix = props['aria-label']

  return (
    <div className={cn('flex min-w-0 flex-1 items-center gap-1', className)}>
      {(props.axes ?? ([0, 1, 2] as const)).map((axis) => {
        const h = handlers[axis]!
        const isMixed = Array.isArray(mixed) ? !!mixed[axis] : !!mixed
        return (
          <NumberField
            key={axis}
            value={value[axis]}
            mixed={isMixed}
            label={labels[axis]}
            labelClassName={AXIS_CLASS[axis]}
            aria-label={prefix ? `${prefix} ${(props.axisNames ?? labels)[axis]}` : (props.axisNames ?? labels)[axis]}
            min={min}
            max={max}
            step={step}
            scrubStep={scrubStep}
            precision={precision}
            unit={unit}
            size={size}
            disabled={disabled}
            readOnly={readOnly}
            // A container: narrow fields (three in a slim inspector with its scrollbar) draw their numbers a little smaller instead of cutting them.
            className="@container/num flex-1"
            onChange={h.onChange}
            onCommit={h.onCommit}
            onScrubStart={h.onScrubStart}
            onScrubEnd={h.onScrubEnd}
          />
        )
      })}
      {lockable ? (
        <IconButton
          label={locked ? 'Unlock proportions' : 'Lock proportions'}
          icon={locked ? Link2 : Link2Off}
          pressed={locked}
          size={size}
          disabled={disabled || readOnly}
          onClick={toggleLock}
        />
      ) : reserveLockSpace ? (
        <span aria-hidden className={cn('shrink-0', size === 'sm' ? 'w-6' : 'w-7')} />
      ) : null}
    </div>
  )
}

export interface VectorLockToggleProps {
  locked: boolean
  onLockedChange: (locked: boolean) => void
  disabled?: boolean
}

/**
 * Proportion lock as a standalone toggle, for placing in a Field's label column
 * (`<Field label="Scale" accessory={<VectorLockToggle .../>}>`) so the row keeps
 * the same field widths as its siblings. Pass the same state to `VectorField locked`.
 */
export function VectorLockToggle({ locked, onLockedChange, disabled }: VectorLockToggleProps) {
  return (
    <IconButton
      label={locked ? 'Unlock proportions' : 'Lock proportions'}
      icon={locked ? Link2 : Link2Off}
      pressed={locked}
      disabled={disabled}
      onClick={() => onLockedChange(!locked)}
      className="-mr-1"
    />
  )
}
