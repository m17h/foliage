import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import type { ComponentProps, Ref } from 'react'
import { cn } from '@/lib/cn'
import { fieldClass } from './styles'

export interface TextareaProps extends Omit<ComponentProps<'textarea'>, 'rows'> {
  /** Minimum visible rows. Default 2. */
  minRows?: number
  /** Rows before the textarea starts scrolling. Default 8. */
  maxRows?: number
  invalid?: boolean
  /** No border/background, for composing inside a custom container (e.g. the chat composer). */
  bare?: boolean
  mono?: boolean
}

const LINE_HEIGHT = 16 // text-sm line height
const PADDING_Y = 6 // py-1.5

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') ref(value)
  else if (ref) ref.current = value
}

/** Multi-line text field that grows with its content between `minRows` and `maxRows`. */
export function Textarea({
  minRows = 2,
  maxRows = 8,
  invalid,
  bare,
  mono,
  className,
  ref,
  value,
  onInput,
  style,
  ...rest
}: TextareaProps) {
  const innerRef = useRef<HTMLTextAreaElement | null>(null)

  const resize = useCallback(() => {
    const el = innerRef.current
    if (!el) return
    const pad = bare ? 0 : PADDING_Y * 2
    const border = bare ? 0 : 2
    const min = minRows * LINE_HEIGHT + pad + border
    const max = maxRows * LINE_HEIGHT + pad + border
    el.style.height = 'auto'
    const next = Math.min(max, Math.max(min, el.scrollHeight + border))
    el.style.height = `${next}px`
    el.style.overflowY = el.scrollHeight + border > max ? 'auto' : 'hidden'
  }, [bare, minRows, maxRows])

  useLayoutEffect(resize, [resize, value])

  // Text wraps differently at another width: measure again when the width changes (a panel shown
  // again or resized; one that mounts while its dock is still settling measured a sliver).
  useEffect(() => {
    const el = innerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let width = el.offsetWidth
    const observer = new ResizeObserver(() => {
      if (el.offsetWidth === width) return
      width = el.offsetWidth
      resize()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [resize])

  return (
    <textarea
      ref={(node) => {
        innerRef.current = node
        assignRef(ref, node)
      }}
      value={value}
      rows={minRows}
      spellCheck={false}
      aria-invalid={invalid || undefined}
      onInput={(event) => {
        onInput?.(event)
        resize()
      }}
      style={style}
      className={cn(
        'block w-full resize-none bg-transparent text-sm text-fg outline-none placeholder:text-fg-faint',
        !bare && cn('px-2 py-1.5', fieldClass(invalid ? 'invalid' : 'default')),
        mono && 'font-mono text-xs',
        'disabled:pointer-events-none disabled:opacity-40',
        className,
      )}
      {...rest}
    />
  )
}
