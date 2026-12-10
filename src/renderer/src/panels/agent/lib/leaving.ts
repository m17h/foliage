/** A list whose removed entries stay a moment, marked `leaving`, so they can move out; `fresh` ones came after the list first showed. */
import { useEffect, useRef, useState } from 'react'
import { motionMs } from '@/components/ui'

export interface Entry<T> {
  item: T
  leaving: boolean
  fresh: boolean
}

/** The entries now, with the ones of `before` that are gone kept at their place. */
export function withLeaving<T extends { id: string }>(before: readonly Entry<T>[], items: readonly T[], first: ReadonlySet<string>): Entry<T>[] {
  const now = new Set(items.map((i) => i.id))
  const out: Entry<T>[] = items.map((item) => ({ item, leaving: false, fresh: !first.has(item.id) }))
  before.forEach((entry, index) => {
    if (!now.has(entry.item.id)) out.splice(Math.min(index, out.length), 0, { ...entry, leaving: true })
  })
  return out
}

export function useLeaving<T extends { id: string }>(items: readonly T[]): Entry<T>[] {
  const [first] = useState(() => new Set(items.map((i) => i.id)))
  const shown = useRef<Entry<T>[]>([])
  const [, settle] = useState(0)
  const entries = withLeaving(shown.current, items, first)
  const leaving = entries.filter((e) => e.leaving).map((e) => e.item.id).join('|')
  useEffect(() => {
    shown.current = entries
  })
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => {
      shown.current = shown.current.filter((e) => !e.leaving)
      settle((n) => n + 1)
    }, motionMs('--motion-close') + 20)
    return () => clearTimeout(timer)
  }, [leaving])
  return entries
}
