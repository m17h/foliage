/**
 * Small controls for how particles change over their life, used by the
 * Particles section: a curve (size, fade) and a color gradient. Both follow
 * the UI kit's undo model: `onChangeStart` / `onChange` (live) /
 * `onChangeEnd` bracket a drag, `onCommit` is a single change (a point
 * added or removed, a key pressed).
 *
 * Curve: drag a point; click empty space to add one; double-click a point
 * (or Delete when it has focus) to remove it; arrow keys nudge it.
 * Gradient: click the bar to add a color; drag a mark to move it; the
 * selected mark's color is changed with the color field below; remove it
 * with the button beside that field.
 */
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Trash2 } from 'lucide-react'
import { addKey, addStop, curveToKeys, gradientToStops, keysToCurve, sampleGradient, sampleKeys, stopsToGradient, tidy, type ColorStop, type CurveKey } from '@shared/effects/edit'
import type { Curve, Gradient } from '@shared/effects/format'
import { ColorField, IconButton } from '@/components/ui'
import { cn } from '@/lib/cn'

interface LiveProps<V> {
  value: V
  onChangeStart?: () => void
  onChange?: (value: V) => void
  onChangeEnd?: (value: V) => void
  onCommit?: (value: V) => void
  'aria-label': string
  className?: string
}

const W = 200
const H = 52
const PAD = 5

// --- curve ---------------------------------------------------------------------------------

export function CurveField({ value, max, onChangeStart, onChange, onChangeEnd, onCommit, 'aria-label': label, className }: LiveProps<Curve> & { max: number }) {
  const keys = useMemo(() => curveToKeys(value), [value])
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<{ index: number; keys: CurveKey[]; moved: boolean; top: number } | null>(null)
  // The height of the box stays put while a point is dragged (it would run away from the pointer).
  const top = drag.current?.top ?? Math.max(max, ...keys.map((k) => k.v * 1.15))
  const [shown, setShown] = useState<CurveKey[] | null>(null)
  const current = shown ?? keys

  const x = (t: number) => PAD + t * (W - PAD * 2)
  const y = (v: number) => H - PAD - (v / top) * (H - PAD * 2)
  const at = (event: { clientX: number; clientY: number }) => {
    const rect = svg.current!.getBoundingClientRect()
    const vx = ((event.clientX - rect.left) / Math.max(1, rect.width)) * W
    const vy = ((event.clientY - rect.top) / Math.max(1, rect.height)) * H
    const t = Math.min(1, Math.max(0, (vx - PAD) / (W - PAD * 2)))
    const v = Math.min(top, Math.max(0, ((H - PAD - vy) / (H - PAD * 2)) * top))
    return { t, v }
  }
  const line = useMemo(() => {
    const parts: string[] = []
    for (let i = 0; i <= 40; i++) {
      const t = i / 40
      parts.push(`${i ? 'L' : 'M'}${x(t).toFixed(1)},${y(sampleKeys(current, t)).toFixed(1)}`)
    }
    return parts.join(' ')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, top])

  const move = (index: number, list: CurveKey[], t: number, v: number): CurveKey[] => {
    const next = list.map((k) => ({ ...k }))
    const lo = index > 0 ? next[index - 1]!.t + 0.01 : 0
    const hi = index < next.length - 1 ? next[index + 1]!.t - 0.01 : 1
    next[index] = { t: tidy(Math.min(hi, Math.max(lo, t))), v: tidy(v, 3) }
    return next
  }

  const startDrag = (event: ReactPointerEvent, index: number) => {
    event.stopPropagation()
    if (event.button !== 0) return
    ;(event.currentTarget as Element).setPointerCapture?.(event.pointerId)
    drag.current = { index, keys, moved: false, top }
  }
  const onMove = (event: ReactPointerEvent) => {
    const d = drag.current
    if (!d) return
    if (!d.moved) {
      d.moved = true
      onChangeStart?.()
    }
    const { t, v } = at(event)
    const next = move(d.index, d.keys, t, v)
    setShown(next)
    onChange?.(keysToCurve(next))
  }
  const onUp = (event: ReactPointerEvent) => {
    const d = drag.current
    drag.current = null
    if (!d || !d.moved) return
    const { t, v } = at(event)
    const next = move(d.index, d.keys, t, v)
    setShown(null)
    onChangeEnd?.(keysToCurve(next))
  }
  const addAt = (event: ReactPointerEvent) => {
    if (event.button !== 0 || keys.length >= 16) return
    const { t } = at(event)
    onCommit?.(keysToCurve(addKey(keys, t)))
  }
  const remove = (index: number) => {
    if (keys.length <= 1) return
    onCommit?.(keysToCurve(keys.filter((_, i) => i !== index)))
  }
  const nudge = (index: number, dv: number, dt: number) => onCommit?.(keysToCurve(move(index, keys, keys[index]!.t + dt, Math.min(top, Math.max(0, keys[index]!.v + dv)))))

  return (
    <div className={cn('relative min-w-0', className)}>
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="group"
        aria-label={label}
        className="block h-[52px] w-full cursor-copy touch-none rounded-md border border-line bg-raised"
        onPointerDown={addAt}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => {
          drag.current = null
          setShown(null)
        }}
      >
        <line x1={PAD} x2={W - PAD} y1={y(top > 1 ? 1 : top)} y2={y(top > 1 ? 1 : top)} className="stroke-line" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
        <path d={line} fill="none" className="stroke-accent" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </svg>
      {/* Points are HTML so they stay round however wide the inspector is. */}
      {current.map((k, i) => (
        <button
          key={i}
          type="button"
          aria-label={`${label}: point ${i + 1}, ${Math.round(k.t * 100)}% of life, ${tidy(k.v, 2)}`}
          className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border border-bg bg-fg shadow focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          style={{ left: `${(x(k.t) / W) * 100}%`, top: `${(y(k.v) / H) * 100}%` }}
          onPointerDown={(e) => startDrag(e, i)}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onDoubleClick={() => remove(i)}
          onKeyDown={(e) => {
            const step = top / 20
            if (e.key === 'ArrowUp') nudge(i, step, 0)
            else if (e.key === 'ArrowDown') nudge(i, -step, 0)
            else if (e.key === 'ArrowLeft') nudge(i, 0, -0.05)
            else if (e.key === 'ArrowRight') nudge(i, 0, 0.05)
            else if (e.key === 'Delete' || e.key === 'Backspace') remove(i)
            else return
            e.preventDefault()
          }}
        />
      ))}
      <span className="pointer-events-none absolute left-1.5 top-0.5 text-[10px] text-fg-subtle">{tidy(top, 2)}</span>
    </div>
  )
}

// --- gradient ------------------------------------------------------------------------------

export function GradientField({ value, onChangeStart, onChange, onChangeEnd, onCommit, 'aria-label': label, className }: LiveProps<Gradient>) {
  const stops = useMemo(() => gradientToStops(value), [value])
  const [selected, setSelected] = useState(0)
  const [shown, setShown] = useState<ColorStop[] | null>(null)
  const current = shown ?? stops
  const index = Math.min(selected, current.length - 1)
  const bar = useRef<HTMLDivElement>(null)
  const drag = useRef<{ index: number; stops: ColorStop[]; moved: boolean } | null>(null)
  const css = useMemo(() => `linear-gradient(to right, ${Array.from({ length: 9 }, (_, i) => `${sampleGradient(current, i / 8)} ${i * 12.5}%`).join(', ')})`, [current])

  const tAt = (clientX: number) => {
    const rect = bar.current!.getBoundingClientRect()
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
  }
  const move = (i: number, list: ColorStop[], t: number): ColorStop[] => {
    const next = list.map((s) => ({ ...s }))
    const lo = i > 0 ? next[i - 1]!.t + 0.01 : 0
    const hi = i < next.length - 1 ? next[i + 1]!.t - 0.01 : 1
    next[i] = { ...next[i]!, t: tidy(Math.min(hi, Math.max(lo, t))) }
    return next
  }
  const recolor = (color: string) => current.map((s, i) => (i === index ? { ...s, color } : s))

  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <div className="relative">
        <div
          ref={bar}
          role="button"
          tabIndex={-1}
          aria-label={`${label}: add a color`}
          className="h-4 w-full cursor-copy rounded-sm border border-line"
          style={{ background: css }}
          onPointerDown={(e) => {
            if (e.button !== 0 || stops.length >= 16) return
            const next = addStop(stops, tAt(e.clientX))
            setSelected(next.findIndex((s) => s.t === tidy(tAt(e.clientX))))
            onCommit?.(stopsToGradient(next))
          }}
        />
        <div className="relative h-3">
          {current.map((s, i) => (
            <button
              key={i}
              type="button"
              aria-label={`${label}: color ${i + 1} at ${Math.round(s.t * 100)}% of life`}
              aria-pressed={i === index}
              className={cn(
                'absolute top-0 h-3 w-2.5 -translate-x-1/2 cursor-grab rounded-[2px] border shadow',
                i === index ? 'border-accent ring-1 ring-accent' : 'border-line-strong',
              )}
              style={{ left: `${s.t * 100}%`, background: s.color }}
              onPointerDown={(e) => {
                if (e.button !== 0) return
                e.currentTarget.setPointerCapture?.(e.pointerId)
                setSelected(i)
                drag.current = { index: i, stops, moved: false }
              }}
              onPointerMove={(e) => {
                const d = drag.current
                if (!d) return
                if (!d.moved) {
                  d.moved = true
                  onChangeStart?.()
                }
                const next = move(d.index, d.stops, tAt(e.clientX))
                setShown(next)
                onChange?.(stopsToGradient(next))
              }}
              onPointerUp={(e) => {
                const d = drag.current
                drag.current = null
                if (!d?.moved) return
                setShown(null)
                onChangeEnd?.(stopsToGradient(move(d.index, d.stops, tAt(e.clientX))))
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  onCommit?.(stopsToGradient(move(i, stops, stops[i]!.t + (e.key === 'ArrowLeft' ? -0.05 : 0.05))))
                  e.preventDefault()
                }
              }}
            />
          ))}
        </div>
      </div>
      <div className="flex min-w-0 items-center gap-1">
        <ColorField
          value={current[index]?.color ?? '#ffffff'}
          aria-label={`${label}: color ${index + 1}`}
          className="flex-1"
          onChangeStart={onChangeStart}
          onChange={(c) => {
            const next = recolor(c)
            setShown(next)
            onChange?.(stopsToGradient(next))
          }}
          onChangeEnd={(c) => {
            setShown(null)
            onChangeEnd?.(stopsToGradient(recolor(c)))
          }}
          onCommit={(c) => {
            setShown(null)
            onCommit?.(stopsToGradient(recolor(c)))
          }}
        />
        {current.length > 1 ? (
          <IconButton
            label="Remove this color"
            icon={Trash2}
            onClick={() => {
              setSelected(Math.max(0, index - 1))
              onCommit?.(stopsToGradient(stops.filter((_, i) => i !== index)))
            }}
          />
        ) : null}
      </div>
    </div>
  )
}
