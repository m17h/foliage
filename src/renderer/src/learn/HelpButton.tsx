/**
 * The "?" of a section or screen, loaded on first show: the help card brings
 * the pictures and the actions (stores, the AI hand-off) with it, which
 * sections should not pull in when they load (or when their pure parts are
 * tested). Same props as `Help.tsx`'s HelpButton.
 */
import { lazy, Suspense } from 'react'
import type { HelpButtonProps } from './Help'

const Lazy = lazy(() => import('./Help').then((m) => ({ default: m.HelpButton })))

export function HelpButton(props: HelpButtonProps) {
  return (
    <Suspense fallback={null}>
      <Lazy {...props} />
    </Suspense>
  )
}
