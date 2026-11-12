import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import { Pipette } from 'lucide-react'
import { cn } from '@/lib/cn'
import { DEFAULT_COLOR_PRESETS, hexToHsv, hsvToHex, normalizeHex } from './color'
import type { Hsv } from './color'
import { IconButton } from './IconButton'
import { Input } from './Input'

export interface ColorPickerProps {
  /** `#rrggbb` */
  value: string
  /** Live value while dragging (once per frame). Also receives discrete changes when `onCommit` is absent. */
  onChange?: (value: string) => void
  /** Discrete change: hex typed, preset clicked, keyboard adjustment, eyedropper. */
  onCommit?: (value: string) => void
  onChangeStart?: () => void
  onChangeEnd?: (value: string) => void
  /** Swatches shown below the picker. */
  presets?: readonly string[]
  className?: string
}

interface EyeDropperCtor {
  new (): { open: () => Promise<{ sRGBHex: string }> }
}
const EyeDropper = (globalThis as { EyeDropper?: EyeDropperCtor }).EyeDropper

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

/**
 * Drag helper for the 2D area and hue strip: pointer capture, rAF-coalesced
 * moves and start/end notifications.
 */
function useDrag(onMove: (x: number, y: number) => void, onStart: () => void, onEnd: () => void) {
  const handlers = useRef({ onMove, onStart, onEnd })
  useLayoutEffect(() => {
    handlers.current = { onMove, onStart, onEnd }
  })
  return (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    const el = event.currentTarget
    el.focus({ preventScroll: true })
    el.setPointerCapture(event.pointerId)
    const rect = el.getBoundingClientRect()
    let raf = 0
    let px = event.clientX
    let py = event.clientY
    const apply = () => {
      raf = 0
      handlers.current.onMove(clamp01((px - rect.left) / rect.width), clamp01((py - rect.top) / rect.height))
    }
    handlers.current.onStart()
    apply()
    const move = (e: PointerEvent) => {
      px = e.clientX
      py = e.clientY
      if (!raf) raf = requestAnimationFrame(apply)
    }
    const up = () => {
      if (raf) {
        cancelAnimationFrame(raf)
        apply()
      }
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      handlers.current.onEnd()
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }
}

/** Compact HSV color picker: saturation/value area, hue strip, hex input, presets. */
export function ColorPicker({
  value,
  onChange,
  onCommit,
  onChangeStart,
  onChangeEnd,
  presets = DEFAULT_COLOR_PRESETS,
  className,
}: ColorPickerProps) {
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(value))
  const [hexDraft, setHexDraft] = useState<string | null>(null)
  const skipCommit = useRef(false)
  const lastEmitted = useRef(value)

  // Follow external changes while keeping hue/saturation for grays and black.
  useEffect(() => {
    if (normalizeHex(value) === normalizeHex(hsvToHex(hsv))) return
    const next = hexToHsv(value)
    setHsv((prev) => ({
      h: next.s === 0 || next.v === 0 ? prev.h : next.h,
      s: next.v === 0 ? prev.s : next.s,
      v: next.v,
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  const emitLive = (next: Hsv) => {
    setHsv(next)
    const hex = hsvToHex(next)
    if (hex !== lastEmitted.current) {
      lastEmitted.current = hex
      onChange?.(hex)
    }
  }
  const emitDiscrete = (hex: string) => {
    lastEmitted.current = hex
    ;(onCommit ?? onChange)?.(hex)
  }
  const emitDiscreteHsv = (next: Hsv) => {
    setHsv(next)
    emitDiscrete(hsvToHex(next))
  }

  const hsvRef = useRef(hsv)
  useLayoutEffect(() => {
    hsvRef.current = hsv
  })

  const start = () => onChangeStart?.()
  const end = () => onChangeEnd?.(hsvToHex(hsvRef.current))

  const onAreaPointerDown = useDrag((x, y) => emitLive({ h: hsvRef.current.h, s: x, v: 1 - y }), start, end)
  const onHuePointerDown = useDrag((x) => emitLive({ ...hsvRef.current, h: x * 360 }), start, end)

  const onAreaKey = (event: KeyboardEvent) => {
    const d = event.shiftKey ? 0.1 : 0.01
    const { h, s, v } = hsv
    const moves: Record<string, Hsv> = {
      ArrowLeft: { h, s: clamp01(s - d), v },
      ArrowRight: { h, s: clamp01(s + d), v },
      ArrowUp: { h, s, v: clamp01(v + d) },
      ArrowDown: { h, s, v: clamp01(v - d) },
    }
    const next = moves[event.key]
    if (!next) return
    event.preventDefault()
    emitDiscreteHsv(next)
  }

  const onHueKey = (event: KeyboardEvent) => {
    const d = event.shiftKey ? 10 : 1
    const delta = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -d : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? d : 0
    if (!delta) return
    event.preventDefault()
    emitDiscreteHsv({ ...hsv, h: Math.min(360, Math.max(0, hsv.h + delta)) })
  }

  const commitHex = () => {
    if (hexDraft === null) return
    if (skipCommit.current) {
      skipCommit.current = false
      setHexDraft(null)
      return
    }
    const hex = normalizeHex(hexDraft)
    setHexDraft(null)
    if (hex && hex !== normalizeHex(value)) emitDiscrete(hex)
  }

  const pickFromScreen = async () => {
    if (!EyeDropper) return
    try {
      const result = await new EyeDropper().open()
      const hex = normalizeHex(result.sRGBHex)
      if (hex) emitDiscrete(hex)
    } catch {
      /* cancelled */
    }
  }

  const hueColor = `hsl(${hsv.h} 100% 50%)`
  const current = normalizeHex(value) ?? '#000000'

  return (
    <div className={cn('flex w-52 flex-col gap-2.5', className)}>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Saturation and brightness"
        aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
        onPointerDown={onAreaPointerDown}
        onKeyDown={onAreaKey}
        className="relative h-36 w-full cursor-crosshair touch-none rounded-md outline-offset-2"
        style={{
          backgroundColor: hueColor,
          backgroundImage: 'linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent)',
        }}
      >
        <div className="pointer-events-none absolute inset-0 rounded-md outline-1 -outline-offset-1 outline-white/10" />
        <div
          className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-popover"
          style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, backgroundColor: current }}
        />
      </div>

      <div
        role="slider"
        tabIndex={0}
        aria-label="Hue"
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsv.h)}
        onPointerDown={onHuePointerDown}
        onKeyDown={onHueKey}
        className="relative mx-1.5 h-3 cursor-pointer touch-none rounded-full outline-offset-2"
        style={{
          backgroundImage: 'linear-gradient(to right, #f00, #ff0 17%, #0f0 33%, #0ff 50%, #00f 67%, #f0f 83%, #f00)',
        }}
      >
        <div
          className="pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-popover"
          style={{ left: `${(hsv.h / 360) * 100}%`, backgroundColor: hueColor }}
        />
      </div>

      <div className="flex items-center gap-1.5">
        <Input
          aria-label="Hex color"
          data-ui-consume-escape={hexDraft !== null ? '' : undefined}
          mono
          className="flex-1"
          icon={<span className="font-mono text-xs text-fg-subtle">#</span>}
          value={hexDraft ?? current.slice(1).toUpperCase()}
          maxLength={7}
          onFocus={(event) => {
            setHexDraft(current.slice(1).toUpperCase())
            event.currentTarget.select()
          }}
          onChange={(event) => setHexDraft(event.target.value)}
          onBlur={commitHex}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              commitHex()
              event.currentTarget.select()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              skipCommit.current = true
              event.currentTarget.blur()
            }
          }}
        />
        {EyeDropper ? <IconButton label="Pick from screen" icon={Pipette} variant="subtle" onClick={pickFromScreen} /> : null}
      </div>

      {presets.length > 0 ? (
        <div className="grid grid-cols-8 gap-1.5" role="group" aria-label="Presets">
          {presets.map((preset) => {
            const selected = normalizeHex(preset) === current
            return (
              <button
                key={preset}
                type="button"
                aria-label={preset}
                aria-pressed={selected}
                onClick={() => emitDiscrete(normalizeHex(preset) ?? preset)}
                className={cn(
                  'aspect-square w-full rounded-sm outline-1 -outline-offset-1 outline-white/10 transition-transform duration-100 ease-out hover:scale-110',
                  selected && 'outline-2 outline-offset-1 outline-accent',
                )}
                style={{ backgroundColor: preset }}
              />
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
