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
  className?: string
  'aria-label'?: string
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
        className="group/slider relative flex h-full min-w-0 flex-1 touch-none items-center select-none"
      >
        <SliderPrimitive.Track className="relative h-1 grow overflow-hidden rounded-full bg-active">
          <SliderPrimitive.Range className={cn('absolute h-full rounded-full', mixed ? 'bg-fg-faint' : 'bg-fg-subtle group-hover/slider:bg-fg-muted')} />
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb
          aria-label={ariaLabel}
          className={cn(
            'block size-3 rounded-full border border-line bg-fg shadow-popover',
            'transition-transform duration-100 ease-out hover:scale-110 active:scale-110',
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
