/**
 * One family for every brush in the viewport (terrain sculpt, paint and
 * scatter, the place brush, painting a layer onto an object):
 *
 *   - a rail on the left: what you paint with, then the eraser
 *   - an options bar on top: "<Doing> <what>", Size, the brush's one other
 *     setting, More (the rest), Done
 *
 * Same keys everywhere: [ and ] size, Shift+[ and ] strength, Shift held
 * inverts or erases, E switches the eraser, Esc puts the brush away. Where
 * they sit comes from the viewport's zones (overlay-zones.ts): the bar moves
 * to the bottom when the top has no room and turns compact when it is tight.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { Button, Popover, PopoverContent, PopoverTrigger, Slider, Tooltip, floatingSurface, motionRef, useMotionRef } from '@/components/ui'
import { cn } from '@/lib/cn'
import { EDGE, RAIL_WIDTH } from './overlay-zones'
import { useOccupyBar, useOccupyTopLeft, useZones } from './use-zones'

/** The rail: top left, 36 px wide. */
export function BrushRail({ label, testId, children }: { label: string; testId: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  const [height, setHeight] = useState(200)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver(() => setHeight(Math.round(el.offsetHeight)))
    observer.observe(el)
    setHeight(Math.round(el.offsetHeight))
    return () => observer.disconnect()
  }, [])
  useOccupyTopLeft(testId, true, RAIL_WIDTH, height)
  return (
    <nav
      ref={useMotionRef(ref)}
      data-motion="left"
      aria-label={label}
      data-testid={testId}
      className={cn(floatingSurface, 'pointer-events-auto absolute z-20 flex w-9 flex-col items-center gap-1 py-1.5 backdrop-blur-sm')}
      style={{ top: EDGE, left: EDGE }}
    >
      {children}
    </nav>
  )
}

/** A thin line between rail groups. */
export const RailDivider = () => <span aria-hidden className="my-0.5 h-px w-5 shrink-0 bg-line" />

/**
 * The options bar. `children` gets `compact` (true when the bar is tight or
 * moved to the bottom): show only Size there and put the rest in More.
 */
export function BrushBar({ title, testId, label = 'Brush settings', children }: { title: ReactNode; testId: string; label?: string; children: (compact: boolean) => ReactNode }) {
  const zones = useZones()
  useOccupyBar(testId, true)
  const { bar } = zones
  const place = bar.side === 'top' ? { top: EDGE } : { bottom: zones.stack.bar ?? EDGE }
  return (
    <div className="pointer-events-none absolute z-20 flex justify-center" style={{ left: bar.left, right: bar.right, ...place }}>
      <div
        ref={motionRef}
        data-motion={bar.side === 'top' ? 'drop' : 'rise'}
        role="toolbar"
        aria-label={label}
        data-testid={testId}
        data-compact={bar.compact ? '' : undefined}
        className={cn(floatingSurface, 'pointer-events-auto flex h-9 max-w-full min-w-0 items-center gap-2 px-2.5 backdrop-blur-sm')}
      >
        <span className="max-w-36 shrink-0 truncate text-xs font-medium whitespace-nowrap text-fg">{title}</span>
        <span aria-hidden className="h-4 w-px shrink-0 bg-line" />
        {children(bar.compact)}
      </div>
    </div>
  )
}

/** Size (and Strength, Spacing...) as a labelled slider with its value, the same in every bar. */
export function BarSlider({
  label,
  hint,
  shortcut,
  value,
  onChange,
  min = 0,
  max = 1,
  step = 0.002,
  text,
  width = 'w-20',
  compact,
}: {
  label: string
  hint: string
  shortcut?: string
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  step?: number
  text?: string
  width?: string
  compact?: boolean
}) {
  return (
    <Tooltip content={hint} shortcut={shortcut}>
      <label className="flex shrink-0 items-center gap-1.5 text-xs text-fg-muted">
        {compact ? null : label}
        <Slider aria-label={`Brush ${label.toLowerCase()}`} className={compact ? 'w-16' : width} min={min} max={max} step={step} value={value} onChange={onChange} />
        {text !== undefined ? <span className="w-10 text-right font-mono text-[11px] text-fg-subtle tabular-nums">{text}</span> : null}
      </label>
    </Tooltip>
  )
}

/** "More ▾": the brush's other settings, in a popover under the bar. */
export function BarMore({ testId, children, width = 'w-64' }: { testId: string; children: ReactNode; width?: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost" trailingIcon={ChevronDown} data-testid={testId} className="shrink-0">
          More
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className={width}>
        <div className="flex flex-col gap-2.5 text-xs text-fg-muted [--field-label-width:84px]">{children}</div>
      </PopoverContent>
    </Popover>
  )
}

/** Done: puts the brush away (Esc does the same). */
export function BarDone({ onDone, testId }: { onDone: () => void; testId?: string }) {
  return (
    <Tooltip content="Put the brush away" shortcut="Escape">
      <Button size="sm" variant="secondary" onClick={onDone} data-testid={testId} className="shrink-0">
        Done
      </Button>
    </Tooltip>
  )
}

/** The keys every brush shares, said once at the bottom of its More. */
export function BrushKeysNote({ strength = true, erase = true }: { strength?: boolean; erase?: boolean }) {
  return (
    <p className="leading-4 text-fg-subtle">
      [ and ] change the size{strength ? ', Shift+[ and Shift+] the strength' : ''}. {erase ? 'E switches the eraser; holding Shift erases (or lowers) while you paint. ' : 'Holding Shift inverts while you paint. '}Esc puts the brush away.
    </p>
  )
}
