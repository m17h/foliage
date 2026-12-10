/**
 * "Show me": points at controls in turn with a ring and one sentence, never
 * covering the screen (only the bubble takes the pointer; everything else
 * still works under it). Esc or Done ends it; a step whose control is not on
 * screen is skipped. Also used to point once at where something lives
 * ("Show me where").
 */
import { useEffect, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { Button, motionRef } from '@/components/ui'
import type { TourStep } from './howto'

interface TourState {
  title: string
  steps: readonly TourStep[]
  index: number
  start(steps: readonly TourStep[], title?: string): void
  next(): void
  end(): void
}

export const useTour = create<TourState>((set, get) => ({
  title: '',
  steps: [],
  index: 0,
  start: (steps, title = '') => set({ steps, index: 0, title }),
  next: () => {
    const { index, steps } = get()
    if (index + 1 >= steps.length) set({ steps: [], index: 0 })
    else set({ index: index + 1 })
  },
  end: () => set({ steps: [], index: 0 }),
}))

/** Points at controls in turn. */
export function startTour(steps: readonly TourStep[], title?: string): void {
  useTour.getState().start(steps, title)
}

/** Points once at one control. */
export function pointAt(target: string, say: string): void {
  startTour([{ target, say }])
}

const visible = (el: Element) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'

/** The element a step points at: a CSS selector, or "text:Label" for the button or row showing that label. */
export function findTarget(target: string): HTMLElement | null {
  if (target.startsWith('text:')) {
    const label = target.slice(5).trim()
    const candidates = Array.from(document.querySelectorAll<HTMLElement>('button,[role=menuitem],[role=tab],[role=option],a,label,[role=radio]')).filter(visible)
    return candidates.find((el) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim() === label) ?? candidates.find((el) => (el.textContent ?? '').trim().startsWith(label)) ?? null
  }
  try {
    return Array.from(document.querySelectorAll<HTMLElement>(target)).find(visible) ?? null
  } catch {
    return null
  }
}

interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** The ring and bubble, mounted once by the shell. */
export function TourLayer() {
  const { steps, index, title, next, end } = useTour()
  const step = steps[index]
  const [box, setBox] = useState<Box | null>(null)
  const [missing, setMissing] = useState(false)

  useLayoutEffect(() => {
    if (!step) {
      setBox(null)
      return
    }
    let frame = 0
    let tries = 0
    let scrolled = false
    const track = () => {
      const el = findTarget(step.target)
      if (!el) {
        // Controls that appear a moment later (a section opening, a menu) get a little time.
        if (++tries > 40) {
          setMissing(true)
          return
        }
      } else {
        if (!scrolled) {
          el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
          scrolled = true
        }
        const r = el.getBoundingClientRect()
        setMissing(false)
        setBox((b) => (b && b.left === r.left && b.top === r.top && b.width === r.width && b.height === r.height ? b : { left: r.left, top: r.top, width: r.width, height: r.height }))
      }
      frame = requestAnimationFrame(track)
    }
    setBox(null)
    setMissing(false)
    track()
    return () => cancelAnimationFrame(frame)
  }, [step])

  // A step whose control is not on screen is skipped.
  useEffect(() => {
    if (missing && step) next()
  }, [missing, step, next])

  useEffect(() => {
    if (!step) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      end()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [step, end])

  if (!step || !box) return null
  const pad = 4
  const below = box.top + box.height + 120 < window.innerHeight
  const bubbleTop = below ? box.top + box.height + pad + 8 : Math.max(8, box.top - pad - 8 - 96)
  const bubbleLeft = Math.min(Math.max(8, box.left + box.width / 2 - 140), window.innerWidth - 288)
  return createPortal(
    <div ref={motionRef} data-motion="fade" className="pointer-events-none fixed inset-0 z-[80]" data-testid="tour">
      <div
        className="learn-ring absolute rounded-md border-2 border-accent"
        style={{ left: box.left - pad, top: box.top - pad, width: box.width + pad * 2, height: box.height + pad * 2 }}
      />
      <div
        data-motion={below ? 'drop' : 'rise'}
        role="dialog"
        aria-label={title || 'Show me'}
        className="pointer-events-auto absolute flex w-[280px] flex-col gap-2 rounded-lg border border-line-strong bg-overlay p-3 shadow-popover"
        style={{ left: bubbleLeft, top: bubbleTop }}
      >
        <p className="text-sm text-fg">{step.say}</p>
        <div className="flex items-center gap-2">
          {steps.length > 1 ? (
            <span className="text-2xs text-fg-subtle tabular">
              {index + 1} of {steps.length}
            </span>
          ) : null}
          <span className="flex-1" />
          {index + 1 < steps.length ? (
            <>
              <Button size="sm" variant="ghost" onClick={end}>
                Done
              </Button>
              <Button size="sm" variant="secondary" onClick={next} autoFocus>
                Next
              </Button>
            </>
          ) : (
            <Button size="sm" variant="secondary" onClick={end} autoFocus>
              Got it
            </Button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
