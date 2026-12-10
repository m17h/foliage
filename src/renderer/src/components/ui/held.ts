/**
 * What a closing layer shows. Closing often clears what the content was about
 * in the same step (`open={!!target}`, `{open ? <Card /> : null}`), so a
 * dialog, popover or menu would empty or change its words before it has left.
 * The kit's roots say whether they are open; their content keeps what it last
 * showed while closing.
 */
import { createContext, useContext, useEffect, useRef, useState } from 'react'

/** Whether the nearest dialog, popover or menu is open. */
export const LayerOpen = createContext(true)

/** The open state of a Radix root, controlled or not; give `open` and `onOpenChange` to the root. */
export function useLayerOpen(props: { open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void }): [boolean, (open: boolean) => void] {
  const [own, setOwn] = useState(props.defaultOpen ?? false)
  const set = (open: boolean) => {
    if (props.open === undefined) setOwn(open)
    props.onOpenChange?.(open)
  }
  return [props.open ?? own, set]
}

/** `value` while `open`, else what it last was while open. */
export function useHeld<T>(value: T, open: boolean): T {
  const last = useRef(value)
  useEffect(() => {
    if (open) last.current = value
  })
  return open ? value : last.current
}

/** `useHeld` for what is shown inside a kit dialog, popover or menu. */
export const useHeldInLayer = <T,>(value: T): T => useHeld(value, useContext(LayerOpen))
