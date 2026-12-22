/**
 * A component whose code is loaded the first time it shows (a screen, a dialog). Used instead of
 * React's `lazy` with `Suspense`: React shows a suspended part again at its lowest priority, which
 * any part of the editor that updates every frame can hold back without end ("Opening..." forever).
 * This one shows as soon as its code is there, whatever else is going on.
 *
 * Code that cannot be loaded is thrown to the error boundary around it; showing it again tries again.
 */
import { createElement, useState, useSyncExternalStore, type ComponentProps, type ComponentType, type ReactNode } from 'react'

// Any component, as in React's own `lazy`: its props are taken from it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyView<C extends ComponentType<any>>(load: () => Promise<{ default: C }>, fallback: ReactNode = null): (props: ComponentProps<C>) => ReactNode {
  let view: C | null = null
  let failed: { error: unknown } | null = null
  let loading = false
  const listeners = new Set<() => void>()
  const say = () => {
    for (const fn of [...listeners]) fn()
  }

  const start = () => {
    if (view || loading) return
    loading = true
    load().then(
      (m) => {
        view = m.default
        loading = false
        say()
      },
      (error: unknown) => {
        failed = { error }
        loading = false
        say()
      },
    )
  }
  const subscribe = (fn: () => void) => {
    listeners.add(fn)
    start()
    return () => void listeners.delete(fn)
  }
  const snapshot = () => view ?? failed

  return function LazyView(props: ComponentProps<C>) {
    useState(() => (failed = null))
    const now = useSyncExternalStore(subscribe, snapshot, snapshot)
    if (now === null) return fallback
    if (now === failed) throw failed.error
    return createElement(now as C, props)
  }
}
