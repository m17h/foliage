/**
 * Sticky-to-bottom scrolling for a streaming transcript.
 *
 * - Follows new content while the user is at the bottom.
 * - Stops as soon as the user scrolls up (wheel, keys, scrollbar), and resumes
 *   when they return to the bottom.
 * - Never moves while the user is pressing the mouse in the transcript or has
 *   text selected in it.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'

const THRESHOLD = 12

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function useStickToBottom(
  scrollRef: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null>,
  resetKey: string,
) {
  const stick = useRef(true)
  const pointerDown = useRef(false)
  const lastTop = useRef(0)
  const [atBottom, setAtBottom] = useState(true)

  const isPaused = useCallback(() => {
    if (pointerDown.current) return true
    const selection = document.getSelection()
    const content = contentRef.current
    return !!(selection && !selection.isCollapsed && content && selection.anchorNode && content.contains(selection.anchorNode))
  }, [contentRef])

  const pin = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    lastTop.current = el.scrollTop
  }, [scrollRef])

  const scrollToBottom = useCallback(
    (smooth = true) => {
      const el = scrollRef.current
      if (!el) return
      stick.current = true
      setAtBottom(true)
      el.scrollTo({ top: el.scrollHeight, behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto' })
    },
    [scrollRef],
  )

  // New conversation shown: start at the bottom.
  useLayoutEffect(() => {
    stick.current = true
    setAtBottom(true)
    pin()
  }, [resetKey, pin])

  useEffect(() => {
    const el = scrollRef.current
    const content = contentRef.current
    if (!el || !content) return

    const onScroll = () => {
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight
      const bottom = distance <= THRESHOLD
      if (bottom) stick.current = true
      else if (el.scrollTop < lastTop.current - 1) stick.current = false
      lastTop.current = el.scrollTop
      setAtBottom(bottom)
    }
    const release = () => {
      stick.current = false
    }
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) release()
    }
    const onKey = (event: KeyboardEvent) => {
      if (['PageUp', 'ArrowUp', 'Home'].includes(event.key)) release()
    }
    const onPointerDown = (event: PointerEvent) => {
      // Grabbing the scrollbar (outside the content box) is an explicit scroll.
      if (event.target === el) release()
      pointerDown.current = true
    }
    const onPointerUp = () => {
      pointerDown.current = false
    }

    const follow = () => {
      if (stick.current && !isPaused()) pin()
      else {
        const distance = el.scrollHeight - el.scrollTop - el.clientHeight
        setAtBottom(distance <= THRESHOLD)
      }
    }
    const observer = new ResizeObserver(follow)
    observer.observe(content)
    observer.observe(el)

    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('wheel', onWheel, { passive: true })
    el.addEventListener('keydown', onKey)
    el.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('keydown', onKey)
      el.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
    }
  }, [scrollRef, contentRef, isPaused, pin])

  return { atBottom, scrollToBottom, stick }
}
