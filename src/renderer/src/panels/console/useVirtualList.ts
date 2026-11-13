/**
 * Windowed rendering for lists of rows with different (and changing)
 * heights: rows are measured once rendered, unmeasured rows use an estimate,
 * and only rows near the visible range are mounted. Sticks to the bottom
 * while the user is there (new rows keep scrolling into view) and stops as
 * soon as they scroll up.
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'

const OVERSCAN_PX = 320
const BOTTOM_SLACK = 6

export interface VirtualRow<T> {
  item: T
  index: number
  top: number
}

export function useVirtualList<T>(options: {
  scrollRef: RefObject<HTMLDivElement | null>
  items: readonly T[]
  keyOf: (item: T) => number
  estimate: (item: T) => number
  /** Changing this jumps back to the bottom (e.g. the filter changed). */
  resetKey: string
}) {
  const { scrollRef, items, keyOf, estimate, resetKey } = options
  const heights = useRef(new Map<number, number>())
  const [version, setVersion] = useState(0)
  const [viewport, setViewport] = useState({ top: 0, height: 0 })
  const stick = useRef(true)
  const [stuck, setStuck] = useState(true)
  const pendingBump = useRef(0)

  const layout = useMemo(() => {
    const tops = new Array<number>(items.length)
    let y = 0
    for (let i = 0; i < items.length; i++) {
      tops[i] = y
      const item = items[i]!
      y += heights.current.get(keyOf(item)) ?? estimate(item)
    }
    return { tops, total: y }
    // `version` invalidates the layout when a measured height changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, version, keyOf, estimate])

  const rows = useMemo((): VirtualRow<T>[] => {
    const { tops } = layout
    const start = viewport.top - OVERSCAN_PX
    const end = viewport.top + viewport.height + OVERSCAN_PX
    // Binary search for the first row ending after `start`.
    let lo = 0
    let hi = items.length - 1
    let first = items.length
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const bottom = mid + 1 < items.length ? tops[mid + 1]! : layout.total
      if (bottom > start) {
        first = mid
        hi = mid - 1
      } else lo = mid + 1
    }
    const out: VirtualRow<T>[] = []
    for (let i = first; i < items.length && tops[i]! < end; i++) out.push({ item: items[i]!, index: i, top: tops[i]! })
    return out
  }, [layout, viewport, items])

  const syncViewport = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    setViewport((v) => (v.top === el.scrollTop && v.height === el.clientHeight ? v : { top: el.scrollTop, height: el.clientHeight }))
  }, [scrollRef])

  // Scrolling up (wheel, keys, scrollbar) stops following; reaching the bottom resumes it.
  // Content growing below never counts as the user leaving the bottom.
  const lastTop = useRef(0)
  const onScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - BOTTOM_SLACK
    if (atBottom) stick.current = true
    else if (el.scrollTop < lastTop.current - 1) stick.current = false
    lastTop.current = el.scrollTop
    setStuck(stick.current)
    syncViewport()
  }, [scrollRef, syncViewport])

  // Track the viewport size.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    syncViewport()
    const observer = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight
      syncViewport()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [scrollRef, syncViewport])

  // Follow new content while stuck to the bottom.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || !stick.current) return
    el.scrollTop = el.scrollHeight
    syncViewport()
  }, [layout.total, scrollRef, syncViewport])

  useLayoutEffect(() => {
    stick.current = true
    setStuck(true)
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [resetKey, scrollRef])

  // One shared observer measures every mounted row.
  const observer = useMemo(() => {
    if (typeof ResizeObserver === 'undefined') return null
    return new ResizeObserver((records) => {
      let changed = false
      for (const record of records) {
        const el = record.target as HTMLElement
        const key = Number(el.dataset.virtualKey)
        const height = Math.round(el.getBoundingClientRect().height)
        if (!Number.isFinite(key) || height <= 0) continue
        if (heights.current.get(key) !== height) {
          heights.current.set(key, height)
          changed = true
        }
      }
      if (changed && !pendingBump.current) {
        pendingBump.current = requestAnimationFrame(() => {
          pendingBump.current = 0
          setVersion((v) => v + 1)
        })
      }
    })
  }, [])

  useLayoutEffect(
    () => () => {
      observer?.disconnect()
      if (pendingBump.current) cancelAnimationFrame(pendingBump.current)
    },
    [observer],
  )

  /** Ref callback for a row element (needs `data-virtual-key`). */
  const measure = useCallback(
    (el: HTMLElement | null) => {
      if (!el || !observer) return
      observer.observe(el)
      return () => observer.unobserve(el)
    },
    [observer],
  )

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    stick.current = true
    setStuck(true)
    el.scrollTop = el.scrollHeight
  }, [scrollRef])

  /** Drops measurements of rows that no longer exist (call after clearing). */
  const forget = useCallback((keep: (key: number) => boolean) => {
    for (const key of heights.current.keys()) if (!keep(key)) heights.current.delete(key)
  }, [])

  return { rows, total: layout.total, onScroll, measure, stuck, scrollToBottom, forget }
}
