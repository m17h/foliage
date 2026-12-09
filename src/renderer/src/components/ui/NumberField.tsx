import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode, Ref } from 'react'
import { cn } from '@/lib/cn'
import { clamp, decimalsOf, formatNumber, numberFieldText, parseNumberInput, roundTo } from './number'
import { fieldClass } from './styles'

export interface NumberFieldProps {
  value: number
  /**
   * Live value while scrubbing (pointer drag or mouse wheel), at most once per
   * animation frame. Also receives typed/stepped commits when `onCommit` is
   * not provided, so simple callers only need this one callback.
   */
  onChange?: (value: number) => void
  /** Discrete commits: typed value (Enter/blur) and ArrowUp/Down steps. One undo step each. */
  onCommit?: (value: number) => void
  /** A scrub gesture (drag or wheel burst) began. Open an undo group here. */
  onScrubStart?: () => void
  /** The scrub gesture ended with this value (the start value if cancelled with Escape). */
  onScrubEnd?: (value: number) => void
  min?: number
  max?: number
  /** Keyboard/wheel step. Shift ×10, Alt ×0.1. Default 0.1. */
  step?: number
  /** Value change per dragged pixel. Shift ×0.1 (fine), Ctrl/Cmd ×10 (coarse). Default `step`. */
  scrubStep?: number
  /** Max decimals kept and shown. Default 3 (or more if `step` needs it). */
  precision?: number
  /** Short prefix (e.g. "X") inside the field. Acts as a drag-to-scrub handle. */
  label?: ReactNode
  /** Classes for the label, e.g. `text-axis-x`. */
  labelClassName?: string
  /** Suffix shown after the value when not editing, e.g. "°", " m", "%". */
  unit?: string
  /** Multi-selection with differing values: shows "—". */
  mixed?: boolean
  /** `sm` 24px (default) or `md` 28px. */
  size?: 'sm' | 'md'
  disabled?: boolean
  /** Displays the value but blocks editing and scrubbing. */
  readOnly?: boolean
  className?: string
  id?: string
  'aria-label'?: string
  inputRef?: Ref<HTMLInputElement>
}

interface Gesture {
  pointerId: number
  startX: number
  startValue: number
  raw: number
  scrubbing: boolean
  last: number
  pending: number
  raf: number
}

const DRAG_THRESHOLD = 3

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') ref(value)
  else if (ref) ref.current = value
}

function NumberFieldImpl(props: NumberFieldProps) {
  const {
    value,
    min,
    max,
    step = 0.1,
    label,
    labelClassName,
    unit,
    mixed,
    size = 'sm',
    disabled,
    readOnly,
    className,
    id,
    inputRef: externalInputRef,
  } = props
  const precision = props.precision ?? Math.max(3, decimalsOf(step))

  const [draft, setDraft] = useState<string | null>(null)
  /**
   * Whether the text being edited was typed since the field last showed its value (focus, Enter,
   * a step, the wheel). Until it is, the field shows the current value, so a value changed from
   * outside (another object selected, undo) is never hidden behind old text, and leaving the field
   * commits nothing.
   */
  const [typed, setTypedState] = useState(false)
  const [scrubValue, setScrubValue] = useState<number | null>(null)

  const rootRef = useRef<HTMLDivElement>(null)
  const labelRef = useRef<HTMLSpanElement>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const propsRef = useRef(props)
  const draftRef = useRef(draft)
  const typedRef = useRef(typed)
  const selectOnRender = useRef(false)
  const skipBlurCommit = useRef(false)
  const gestureCleanup = useRef<(() => void) | null>(null)
  const wheel = useRef<{ active: boolean; timer: number; value: number }>({ active: false, timer: 0, value: 0 })

  useLayoutEffect(() => {
    propsRef.current = props
    draftRef.current = draft
    typedRef.current = typed
  })

  const setTyped = (on: boolean) => {
    typedRef.current = on
    setTypedState(on)
  }

  const editing = draft !== null
  const scrubbing = scrubValue !== null

  // Select the whole text when editing starts (click, Tab, Enter).
  useLayoutEffect(() => {
    if (draft !== null && selectOnRender.current) {
      selectOnRender.current = false
      inputRef.current?.select()
    }
  }, [draft])

  // --- helpers (read latest props through the ref so listeners stay stable) ---

  const settings = () => {
    const p = propsRef.current
    const stepValue = p.step ?? 0.1
    return {
      p,
      step: stepValue,
      precision: p.precision ?? Math.max(3, decimalsOf(stepValue)),
      normalize: (v: number) => roundTo(clamp(v, p.min, p.max), p.precision ?? Math.max(3, decimalsOf(stepValue))),
    }
  }

  const emitCommit = (next: number) => {
    const p = propsRef.current
    ;(p.onCommit ?? p.onChange)?.(next)
  }

  /** Parses and commits text. Returns the committed (or unchanged) value, or null if invalid. */
  const commitText = (text: string): number | null => {
    const { p, normalize } = settings()
    const parsed = parseNumberInput(text, p.unit)
    if (Number.isNaN(parsed)) return null
    const next = normalize(parsed)
    if (p.mixed || next !== p.value) emitCommit(next)
    return next
  }

  const endWheel = () => {
    const w = wheel.current
    if (!w.active) return
    window.clearTimeout(w.timer)
    w.active = false
    propsRef.current.onScrubEnd?.(w.value)
  }

  // --- mouse wheel (only while focused; needs a non-passive listener) ---

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      if (document.activeElement !== el) return
      const p = propsRef.current
      if (p.readOnly || p.disabled) return
      const delta = event.deltaY || event.deltaX
      if (!delta) return
      event.preventDefault()
      const { step: s, precision: prec, normalize } = settings()
      const mult = event.shiftKey ? 10 : event.altKey ? 0.1 : 1
      const w = wheel.current
      let base = w.active ? w.value : typedRef.current ? parseNumberInput(draftRef.current ?? '', p.unit) : p.value
      if (Number.isNaN(base)) base = p.value
      const next = normalize(base + (delta < 0 ? 1 : -1) * s * mult)
      if (!w.active) {
        w.active = true
        p.onScrubStart?.()
      }
      w.value = next
      window.clearTimeout(w.timer)
      w.timer = window.setTimeout(endWheel, 450)
      p.onChange?.(next)
      selectOnRender.current = true
      setTyped(false)
      setDraft(formatNumber(next, prec))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Clean up an in-flight gesture or wheel burst on unmount.
  useEffect(
    () => () => {
      gestureCleanup.current?.()
      window.clearTimeout(wheel.current.timer)
    },
    [],
  )

  // --- scrubbing ---

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const p = propsRef.current
    if (event.button !== 0 || p.disabled || p.readOnly) return
    const input = inputRef.current
    const onLabel = !!labelRef.current?.contains(event.target as Node)
    if (draftRef.current !== null) {
      if (!onLabel) return // editing: let the input handle text selection
      input?.blur()
    }
    event.preventDefault()
    // preventDefault keeps focus where it is; commit any other field being edited.
    const active = document.activeElement
    if (active instanceof HTMLElement && active !== input && active !== document.body) active.blur()

    const root = rootRef.current
    if (!root) return
    const g: Gesture = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startValue: p.value,
      raw: p.value,
      scrubbing: false,
      last: p.value,
      pending: p.value,
      raf: 0,
    }

    const flush = () => {
      g.raf = 0
      if (g.pending === g.last) return
      g.last = g.pending
      setScrubValue(g.pending)
      propsRef.current.onChange?.(g.pending)
    }

    const finish = (final: number) => {
      cleanup()
      if (!g.scrubbing) return
      if (document.pointerLockElement === root) document.exitPointerLock()
      setScrubValue(null)
      propsRef.current.onScrubEnd?.(final)
    }

    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== g.pointerId) return
      if (!g.scrubbing) {
        if (Math.abs(e.clientX - g.startX) < DRAG_THRESHOLD) return
        g.scrubbing = true
        propsRef.current.onScrubStart?.()
        setScrubValue(g.startValue)
        try {
          root.setPointerCapture(e.pointerId)
        } catch {
          /* pointer already released */
        }
        try {
          const lock = root.requestPointerLock() as unknown as Promise<void> | undefined
          lock?.catch?.(() => {})
        } catch {
          /* pointer lock unavailable: capture still works */
        }
        return
      }
      const { p: latest, precision: prec } = settings()
      const scrubStep = latest.scrubStep ?? latest.step ?? 0.1
      const mult = e.shiftKey ? 0.1 : e.ctrlKey || e.metaKey ? 10 : 1
      g.raw = clamp(g.raw + e.movementX * scrubStep * mult, latest.min, latest.max)
      g.pending = roundTo(g.raw, prec)
      if (!g.raf) g.raf = requestAnimationFrame(flush)
    }

    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== g.pointerId) return
      if (!g.scrubbing) {
        cleanup()
        // A click without drag starts editing.
        input?.focus()
        return
      }
      if (g.raf) cancelAnimationFrame(g.raf)
      flush()
      finish(g.last)
    }

    /** Revert to the start value and end the gesture. */
    const cancel = () => {
      if (g.raf) cancelAnimationFrame(g.raf)
      g.raf = 0
      if (g.last !== g.startValue) propsRef.current.onChange?.(g.startValue)
      finish(g.startValue)
    }

    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || !g.scrubbing) return
      e.preventDefault()
      e.stopPropagation()
      cancel()
    }

    // Under pointer lock the browser consumes Escape to release the lock: treat losing it as cancel.
    let locked = false
    const onLockChange = () => {
      if (document.pointerLockElement === root) locked = true
      else if (locked && g.scrubbing) cancel()
    }

    const cleanup = () => {
      if (g.raf) cancelAnimationFrame(g.raf)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerlockchange', onLockChange)
      gestureCleanup.current = null
    }

    gestureCleanup.current?.()
    gestureCleanup.current = () => {
      cleanup()
      if (document.pointerLockElement === root) document.exitPointerLock()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerlockchange', onLockChange)
  }

  // --- editing ---

  const onFocus = () => {
    if (propsRef.current.readOnly) return
    selectOnRender.current = true
    const p = propsRef.current
    setTyped(false)
    setDraft(p.mixed ? '' : formatNumber(p.value, precision))
  }

  const onBlur = () => {
    endWheel()
    // Only what was typed is committed: text that shows the value as it was (an object since
    // deselected, a value undone) is never written back.
    if (!skipBlurCommit.current && draftRef.current !== null && typedRef.current) commitText(draftRef.current)
    skipBlurCommit.current = false
    setTyped(false)
    setDraft(null)
  }

  const stepBy = (direction: 1 | -1, event: KeyboardEvent<HTMLInputElement>) => {
    const { p, step: s, precision: prec, normalize } = settings()
    const mult = event.shiftKey ? 10 : event.altKey ? 0.1 : 1
    let base = typedRef.current ? parseNumberInput(draftRef.current ?? '', p.unit) : p.value
    if (Number.isNaN(base)) base = p.value
    const next = normalize(base + direction * s * mult)
    if (p.mixed || next !== p.value) emitCommit(next)
    selectOnRender.current = true
    setTyped(false)
    setDraft(formatNumber(next, prec))
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (propsRef.current.readOnly) return
    switch (event.key) {
      case 'Enter': {
        event.preventDefault()
        const next = typedRef.current ? commitText(draftRef.current ?? '') : null
        selectOnRender.current = true
        setTyped(false)
        setDraft(formatNumber(next ?? propsRef.current.value, precision))
        break
      }
      case 'Escape':
        event.preventDefault()
        event.stopPropagation()
        skipBlurCommit.current = true
        event.currentTarget.blur()
        break
      case 'ArrowUp':
        event.preventDefault()
        stepBy(1, event)
        break
      case 'ArrowDown':
        event.preventDefault()
        stepBy(-1, event)
        break
    }
  }

  // --- render ---

  const text = numberFieldText({ draft, typed, scrubValue, value, mixed: !!mixed, precision, unit })

  const ariaLabel = props['aria-label'] ?? (typeof label === 'string' ? label : undefined)

  return (
    <div
      ref={rootRef}
      onPointerDown={onPointerDown}
      data-scrubbing={scrubbing || undefined}
      className={cn(
        'group/num flex min-w-0 touch-none items-center overflow-hidden select-none',
        size === 'sm' ? 'h-6' : 'h-7',
        fieldClass(scrubbing ? 'active' : 'default'),
        editing ? 'cursor-text' : readOnly ? 'cursor-default' : 'cursor-ew-resize',
        disabled && 'pointer-events-none opacity-40',
        className,
      )}
    >
      {label != null ? (
        <span
          ref={labelRef}
          aria-hidden
          className={cn(
            'flex h-full w-4 shrink-0 cursor-ew-resize items-center justify-center text-xs font-medium @max-[64px]/num:w-3.5',
            labelClassName ?? 'text-fg-subtle',
          )}
        >
          {label}
        </span>
      ) : null}
      <input
        ref={(node) => {
          inputRef.current = node
          assignRef(externalInputRef, node)
        }}
        id={id}
        type="text"
        inputMode="decimal"
        role="spinbutton"
        data-ui-consume-escape={editing ? '' : undefined}
        aria-label={ariaLabel}
        aria-valuenow={mixed ? undefined : value}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuetext={mixed ? 'Mixed' : undefined}
        aria-readonly={readOnly || undefined}
        disabled={disabled}
        readOnly={readOnly}
        spellCheck={false}
        autoComplete="off"
        value={text}
        onChange={(event) => {
          setTyped(true)
          setDraft(event.target.value)
        }}
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
        className={cn(
          // In a narrow field of a VectorField (`@container/num`): smaller numbers, so "−0.94" is never cut to "−0.9".
          'h-full w-full min-w-0 flex-1 bg-transparent pr-1 text-sm text-fg tabular outline-none @max-[64px]/num:pr-0.5 @max-[64px]/num:text-xs',
          label != null ? 'pl-0.5' : 'pl-2',
          !editing && 'pointer-events-none',
          !editing && mixed && 'text-fg-subtle',
        )}
      />
    </div>
  )
}

/**
 * Compact numeric input for the inspector. Drag anywhere on the field (or its
 * label) to scrub, click to type. Typed input accepts simple math ("1+0.5").
 * Memoized: pass stable callbacks to skip re-renders of unchanged fields.
 */
export const NumberField = memo(NumberFieldImpl)
