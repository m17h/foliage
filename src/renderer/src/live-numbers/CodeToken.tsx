/**
 * A live number in the code view: highlighted where it is written, dragged
 * left or right to change it (Shift: faster, Alt: finer), clicked to type a
 * value, pick a color, flip a switch or retype a text, with "Make a slider for
 * this". The game follows while dragging; the file is written on release.
 */
import { useRef, useState } from 'react'
import { create } from 'zustand'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { Button, Popover, PopoverAnchor, PopoverContent } from '@/components/ui'
import { cn } from '@/lib/cn'
import { makeSliderFor } from '@/sliders/actions'
import { literalText, type LiveNumber } from '@shared/live-numbers/format'
import { CodeContext, LiveControl, LiveNote, liveAddress, precisionOf } from './LiveControls'
import { beginLive, cancelLive, endLive, previewLive, rangeOf, useLiveNumbers } from './store'

const DRAG_THRESHOLD = 3

/**
 * The value whose editor is open, by id: a line the code view draws again (its "just changed" light
 * replays by mounting it anew) opens it again on the new element.
 */
export const useOpenToken = create<{ id: string | null }>(() => ({ id: null }))

/** Closes the code view's value editor (another file, the view closed). */
export function closeTokenEditor(): void {
  if (useOpenToken.getState().id !== null) useOpenToken.setState({ id: null })
}

function roundTo(value: number, step: number): number {
  const decimals = Math.min(6, Math.max(0, -Math.floor(Math.log10(step)) + 1))
  return Number((Math.round(value / step) * step).toFixed(decimals))
}

export function LiveToken({ n: shownAs, children }: { n: LiveNumber; children: ReactNode }) {
  const pending = useLiveNumbers((s) => s.pending[shownAs.id])
  // The value as the file has it now (the text on screen may be a moment behind a write).
  const n = useLiveNumbers((s) => s.scans[shownAs.file]?.numbers.find((x) => x.id === shownAs.id)) ?? shownAs
  const open = useOpenToken((s) => s.id === shownAs.id)
  const setOpen = (next: boolean) => useOpenToken.setState({ id: next ? shownAs.id : useOpenToken.getState().id === shownAs.id ? null : useOpenToken.getState().id })
  const [scrubbing, setScrubbing] = useState(false)
  const drag = useRef<{ x: number; start: number; moved: boolean; pointer: number } | null>(null)
  const number = n.kind === 'number'
  const shownText = pending === undefined ? (n.raw !== shownAs.raw ? n.raw : null) : number ? literalText({ ...n, step: undefined }, Number((pending as number).toFixed(precisionOf(n, pending as number)))) : literalText(n, pending)
  const color = n.kind === 'color' ? ((pending as string | undefined) ?? (n.value as string)) : null

  const onPointerDown = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    window.getSelection()?.removeAllRanges()
    drag.current = { x: event.clientX, start: (pending as number | undefined) ?? (n.value as number), moved: false, pointer: event.pointerId }
    if (number) {
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // No capture (a pointer that is already gone): the drag still works while over the value.
      }
    }
  }
  const onPointerMove = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const d = drag.current
    if (!d || !number || d.pointer !== event.pointerId) return
    const dx = event.clientX - d.x
    if (!d.moved && Math.abs(dx) < DRAG_THRESHOLD) return
    if (!d.moved) {
      d.moved = true
      setScrubbing(true)
      beginLive(n)
    }
    const range = rangeOf(useLiveNumbers.getState(), n)
    const speed = event.shiftKey ? 10 : event.altKey ? 0.1 : 1
    previewLive(n, roundTo(d.start + dx * (range.step / 2) * speed, range.step * (event.altKey ? 0.1 : 1)))
  }
  const onPointerUp = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const d = drag.current
    drag.current = null
    if (!d || d.pointer !== event.pointerId) return
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    if (d.moved) {
      setScrubbing(false)
      endLive()
    } else setOpen(true)
  }
  const onPointerCancel = () => {
    if (drag.current?.moved) cancelLive()
    drag.current = null
    setScrubbing(false)
  }
  const address = liveAddress(n)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <span
          role="button"
          tabIndex={0}
          data-live-token={n.id}
          aria-label={`${n.label}: ${String(pending ?? n.value)}. ${number ? 'Drag left or right to change it, or click to type a value.' : 'Click to change it.'}`}
          title={number ? `${n.label} · drag to change, click to type` : `${n.label} · click to change`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              setOpen(true)
            }
          }}
          className={cn(
            'live-token rounded-[3px] outline-none select-none',
            number ? 'cursor-ew-resize' : 'cursor-pointer',
            (scrubbing || open) && 'live-token-active',
            pending !== undefined && 'live-token-changed',
          )}
        >
          {color ? <span aria-hidden className="live-swatch" style={{ background: color }} /> : null}
          {shownText !== null ? <span className={n.kind === 'number' ? 'tk-class' : n.kind === 'boolean' ? 'tk-identifier' : 'tk-string'}>{shownText}</span> : children}
        </span>
      </PopoverAnchor>
      <PopoverContent side="top" align="start" padded={false} className="w-72" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="flex flex-col gap-2 p-2.5" data-testid="live-token-editor">
          <div className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg">{n.label}</span>
            <span className="shrink-0 text-2xs text-fg-subtle tabular">line {n.line}</span>
          </div>
          <CodeContext n={n} />
          <div className="flex min-w-0 items-center">
            <LiveControl n={n} autoFocus={n.kind === 'number' || n.kind === 'text'} />
          </div>
          <LiveNote n={n} />
          {address ? (
            <div className="flex justify-end pt-0.5">
              <Button
                size="sm"
                variant="ghost"
                icon={SlidersHorizontal}
                onClick={() => {
                  setOpen(false)
                  void makeSliderFor(address, n.kind === 'color' ? { hue: false } : {})
                }}
              >
                Make a slider for this
              </Button>
            </div>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  )
}
