/**
 * The 3D scene viewport. A thin React shell around `ViewportEngine`, which
 * does all the work imperatively (plain three.js, render on demand). The
 * engine registers itself as the global `ViewportHandle` while mounted.
 *
 * StrictMode-safe: every mount creates a fresh engine (with its own canvas)
 * and every unmount disposes it completely.
 */
import { useEffect, useRef } from 'react'
import { ViewportEngine } from './engine/ViewportEngine'
import { registerViewportHandle } from './handle'

export function Viewport() {
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const engine = new ViewportEngine(container)
    const unregister = registerViewportHandle(engine)
    return () => {
      unregister()
      engine.dispose()
    }
  }, [])

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full min-h-0 min-w-0 overflow-hidden bg-app select-none"
      data-testid="viewport"
    />
  )
}
