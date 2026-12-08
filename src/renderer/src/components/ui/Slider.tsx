import { useRef } from 'react'
import { Slider as SliderPrimitive } from 'radix-ui'
import { cn } from '@/lib/cn'
import { NumberField } from './NumberField'

export interface SliderProps {
  value: number
  /** Live value while dragging. Also receives keyboard changes when `onCommit` is absent. */
  onChange?: (value: number) => void
  /** Discrete change (keyboard, typed into the paired input). */
  onCommit?: (value: number) => void
  /** A drag (or scrub in the paired input) began. Open an undo group here. */
  onChangeStart?: () => void
  /** The drag ended with this value. */
  onChangeEnd?: (value: number) => void
  /** Default 0. */
  min?: number
  /** Default 1. */
  max?: number
  /** Default 0.01. */
  step?: number
  /** Show a NumberField to the right of the track. */
  withInput?: boolean
  /** Classes for the paired NumberField (default `w-14`), e.g. wider for long units. */
  inputClassName?: string
  /** Precision of the paired input. */
  precision?: number
  unit?: string
  mixed?: boolean
  disabled?: boolean
  /** Shown faded but still usable (a control whose switch is off). */
  dimmed?: boolean
  /** Faint ticks on the track at these values (where Reset goes). */
  marks?: readonly number[]
  /** Paints the track (a CSS background, e.g. the hues a hue slider moves through) instead of the filled range. */
  trackBackground?: string
  /** Double-click on the track (e.g. back to the default). */
  onReset?: () => void
  className?: string
  'aria-label'?: string
}

/** Half the thumb's width: Radix keeps the thumb inside the track, so a value's spot moves in by this much at the ends. */
const THUMB_HALF = 6

/** Where a value sits on the track, matching the thumb's center. */
function markLeft(value: number, min: number, max: number): string {
  const p = max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0
  return `calc(${p}% + ${THUMB_HALF * (1 - p / 50)}px)`
}

/** Horizontal slider (24px row), optionally paired with a NumberField. */
export function Slider({
  value,
  onChange,
  onCommit,
  onChangeStart,
  onChangeEnd,
  min = 0,
  max = 1,
  step = 0.01,
  withInput,
  inputClassName,
  precision,
  unit,
  mixed,
  disabled,
  dimmed,
  marks,
  trackBackground,
  onReset,
  className,
  'aria-label': ariaLabel,
}: SliderProps) {
  const dragging = useRef(false)

  const onValueChange = ([next = value]: number[]) => {
    if (dragging.current) onChange?.(next)
    else (onCommit ?? onChange)?.(next)
  }
  const onValueCommit = ([next = value]: number[]) => {
    if (!dragging.current) return
    dragging.current = false
    onChangeEnd?.(next)
  }

  return (
    <div className={cn('flex h-6 min-w-0 flex-1 items-center gap-2', disabled && 'pointer-events-none opacity-40', className)}>
      <SliderPrimitive.Root
        onDoubleClick={onReset ? (event) => {
          event.preventDefault()
          onReset()
        } : undefined}
        value={[value]}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        aria-label={ariaLabel}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          dragging.current = true
          onChangeStart?.()
        }}
        onValueChange={onValueChange}
        onValueCommit={onValueCommit}
        className={cn('group/slider relative flex h-full min-w-0 flex-1 touch-none items-center select-none transition-opacity duration-150', dimmed && 'opacity-45 hover:opacity-70')}
      >
        <SliderPrimitive.Track
          className={cn('relative grow overflow-hidden rounded-full', trackBackground ? 'h-1.5' : 'h-1 bg-active')}
          style={trackBackground ? { background: trackBackground } : undefined}
        >
          {trackBackground ? null : <SliderPrimitive.Range className={cn('absolute h-full rounded-full', mixed ? 'bg-fg-faint' : 'bg-fg-subtle group-hover/slider:bg-fg-muted')} />}
        </SliderPrimitive.Track>
        {marks?.map((mark) => (
          <span
            key={mark}
            aria-hidden
            className="pointer-events-none absolute top-1/2 h-2 w-px -translate-x-1/2 -translate-y-1/2 rounded-full bg-fg-faint"
            style={{ left: markLeft(mark, min, max) }}
          />
        ))}
        <SliderPrimitive.Thumb
          aria-label={ariaLabel}
          className={cn(
            'relative block size-3 rounded-full border border-line bg-fg shadow-popover',
            'transition-transform duration-100 ease-out hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent active:scale-110',
          )}
        />
      </SliderPrimitive.Root>
      {withInput ? (
        <NumberField
          value={value}
          min={min}
          max={max}
          step={step}
          precision={precision}
          unit={unit}
          mixed={mixed}
          disabled={disabled}
          aria-label={ariaLabel}
          className={cn(inputClassName ?? 'w-14', 'shrink-0')}
          onChange={onChange}
          onCommit={onCommit ?? onChange}
          onScrubStart={onChangeStart}
          onScrubEnd={onChangeEnd}
        />
      ) : null}
    </div>
  )
}
