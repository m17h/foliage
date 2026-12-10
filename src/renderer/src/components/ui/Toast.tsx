import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CircleCheck, CircleX, Info, TriangleExclamationPoint, X } from 'lucide-react'
import { create } from 'zustand'
import { cn } from '@/lib/cn'
import { Button } from './Button'
import { Collapse } from './Collapse'
import { ICON_STROKE } from './styles'
import './ui.css'

export type ToastKind = 'info' | 'success' | 'warning' | 'error'

export interface ToastAction {
  label: string
  onClick: () => void
}

export interface ToastOptions {
  description?: ReactNode
  /** One action button (e.g. Undo, Open). Clicking it also dismisses the toast. */
  action?: ToastAction
  /** Auto-dismiss delay in ms. Default 4000 (errors 7000). `Infinity` keeps it until dismissed. */
  duration?: number
  /** Reusing an id replaces the existing toast (e.g. progress updates). */
  id?: string
}

interface ToastItem {
  id: string
  kind: ToastKind
  message: ReactNode
  description?: ReactNode
  action?: ToastAction
  duration: number
  open: boolean
}

const MAX_TOASTS = 4
/** A little longer than --motion-close. */
const EXIT_MS = 200

const useToastStore = create<{ toasts: ToastItem[] }>(() => ({ toasts: [] }))

let counter = 0

function push(kind: ToastKind, message: ReactNode, options: ToastOptions = {}): string {
  const id = options.id ?? `toast-${++counter}`
  const item: ToastItem = {
    id,
    kind,
    message,
    description: options.description,
    action: options.action,
    duration: options.duration ?? (kind === 'error' ? 7000 : 4000),
    open: true,
  }
  useToastStore.setState((state) => {
    const others = state.toasts.filter((t) => t.id !== id)
    return { toasts: [...others, item].slice(-MAX_TOASTS) }
  })
  return id
}

function dismiss(id?: string) {
  useToastStore.setState((state) => ({
    toasts: state.toasts.map((t) => (id === undefined || t.id === id ? { ...t, open: false } : t)),
  }))
  window.setTimeout(() => {
    useToastStore.setState((state) => ({ toasts: state.toasts.filter((t) => t.open) }))
  }, EXIT_MS)
}

/**
 * Show a notification from anywhere (no hook needed). Returns the toast id.
 *
 *   toast.success('Scene saved')
 *   toast.error('Build failed', { description: err.message, action: { label: 'Retry', onClick: build } })
 */
export const toast = Object.assign((message: ReactNode, options?: ToastOptions) => push('info', message, options), {
  info: (message: ReactNode, options?: ToastOptions) => push('info', message, options),
  success: (message: ReactNode, options?: ToastOptions) => push('success', message, options),
  warning: (message: ReactNode, options?: ToastOptions) => push('warning', message, options),
  error: (message: ReactNode, options?: ToastOptions) => push('error', message, options),
  /** Dismiss one toast, or all when called without an id. */
  dismiss,
})

const icons = {
  info: { Icon: Info, className: 'text-info' },
  success: { Icon: CircleCheck, className: 'text-success' },
  warning: { Icon: TriangleExclamationPoint, className: 'text-warning' },
  error: { Icon: CircleX, className: 'text-danger' },
} as const

function ToastView({ item, paused }: { item: ToastItem; paused: boolean }) {
  const remaining = useRef(item.duration)

  useEffect(() => {
    remaining.current = item.duration
  }, [item.duration, item.message])

  useEffect(() => {
    if (paused || !item.open || !Number.isFinite(remaining.current)) return
    const started = Date.now()
    const timer = window.setTimeout(() => dismiss(item.id), remaining.current)
    return () => {
      window.clearTimeout(timer)
      remaining.current -= Date.now() - started
    }
  }, [paused, item.open, item.id, item.message])

  const { Icon, className } = icons[item.kind]
  return (
    <div
      role={item.kind === 'error' ? 'alert' : 'status'}
      data-state={item.open ? 'open' : 'closed'}
      className="ui-toast group/toast pointer-events-auto relative flex w-full gap-2.5 rounded-lg border border-line-strong bg-overlay py-2.5 pr-9 pl-3 shadow-popover"
    >
      <Icon size={16} strokeWidth={ICON_STROKE} aria-hidden className={cn('mt-px shrink-0', className)} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-sm font-medium break-words text-fg">{item.message}</p>
        {item.description ? <div className="text-xs break-words whitespace-pre-line text-fg-muted">{item.description}</div> : null}
        {item.action ? (
          <div className="mt-1.5">
            <Button
              size="sm"
              onClick={() => {
                item.action?.onClick()
                dismiss(item.id)
              }}
            >
              {item.action.label}
            </Button>
          </div>
        ) : null}
      </div>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={() => dismiss(item.id)}
        className="absolute top-2 right-2 flex size-5 items-center justify-center rounded-sm text-fg-subtle opacity-0 transition-opacity duration-100 group-hover/toast:opacity-100 hover:bg-hover hover:text-fg focus-visible:opacity-100"
      >
        <X size={12} strokeWidth={ICON_STROKE} aria-hidden />
      </button>
    </div>
  )
}

/** How many toasts are showing (floating panels in the bottom right step over them). */
export function useToastsShown(): number {
  return useToastStore((state) => state.toasts.filter((t) => t.open).length)
}

/** Mount once at the app root. Toasts stack bottom-right; hovering pauses auto-dismiss. */
export function Toaster() {
  const toasts = useToastStore((state) => state.toasts)
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    if (toasts.length === 0) setPaused(false)
  }, [toasts.length])

  return createPortal(
    <section
      aria-label="Notifications"
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className={cn(
        'fixed right-3 bottom-3 z-[60] flex w-80 flex-col gap-2 [--collapse-bleed:32px]',
        toasts.some((t) => t.open) ? '' : 'pointer-events-none',
      )}
    >
      {toasts.map((item) => (
        <Collapse key={item.id} open={item.open} appear gap={8}>
          <ToastView item={item} paused={paused} />
        </Collapse>
      ))}
    </section>,
    document.body,
  )
}
