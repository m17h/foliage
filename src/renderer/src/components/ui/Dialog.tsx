import { useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { X } from 'lucide-react'
import { AlertDialog as AlertPrimitive, Dialog as DialogPrimitive } from 'radix-ui'
import { cn } from '@/lib/cn'
import { useMotionRef } from './Appear'
import { Button } from './Button'
import { LayerOpen, useHeld, useHeldInLayer, useLayerOpen } from './held'
import { keepOpenForEditingEscape } from './styles'
import { IconButton } from './IconButton'
import { motionRef } from './motion'
import './ui.css'

/** `xl` is for pictures (contact sheets, previews), not forms. */
export type DialogSize = 'sm' | 'md' | 'lg' | 'xl'

const widths: Record<DialogSize, string> = {
  sm: 'max-w-96',
  md: 'max-w-120',
  lg: 'max-w-160',
  xl: 'max-w-272',
}

const overlayClass = 'fixed inset-0 z-50 bg-black/55'
const contentClass = cn(
  'fixed top-1/2 left-1/2 z-50 flex max-h-[85vh] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col',
  'rounded-lg border border-line-strong bg-overlay text-sm text-fg shadow-dialog outline-none',
)

/** Modal dialog root (`open` / `onOpenChange`). */
export function Dialog(props: ComponentProps<typeof DialogPrimitive.Root>) {
  const [open, setOpen] = useLayerOpen(props)
  return (
    <LayerOpen value={open}>
      <DialogPrimitive.Root {...props} open={open} onOpenChange={setOpen} />
    </LayerOpen>
  )
}
export const DialogTrigger = DialogPrimitive.Trigger
/** Wrap a Button with `asChild` to close the dialog on click. */
export const DialogClose = DialogPrimitive.Close

export interface DialogContentProps extends Omit<ComponentProps<typeof DialogPrimitive.Content>, 'title'> {
  /** Required for accessibility; rendered as the header title. */
  title: ReactNode
  description?: ReactNode
  /** Footer actions, right-aligned (e.g. Cancel + primary Button). */
  footer?: ReactNode
  /** `sm` 384px, `md` 480px (default), `lg` 640px. */
  size?: DialogSize
  /** Hide the close button in the header. */
  hideClose?: boolean
  bodyClassName?: string
}

const FIELDS = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not(:disabled):not([readonly]), textarea:not(:disabled):not([readonly])'

/**
 * Where focus goes when a dialog opens: its first text field (text selected,
 * so typing replaces it), else its primary button. False when it has neither
 * (the caller then keeps the usual first focusable control).
 */
export function focusDialogStart(root: HTMLElement): boolean {
  const shown = (el: HTMLElement) => el.getClientRects().length > 0
  const field = [...root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(FIELDS)].find(shown)
  if (field) {
    field.focus({ preventScroll: true })
    field.select()
    return true
  }
  const primary = [...root.querySelectorAll<HTMLButtonElement>('button[data-variant="primary"]:not(:disabled)')].find(shown)
  if (primary) {
    primary.focus({ preventScroll: true })
    return true
  }
  return false
}

/**
 * Dialog panel with header, scrollable body and footer. Escape and overlay
 * click close it; focus is trapped while open.
 */
export function DialogContent({
  size = 'md',
  hideClose,
  className,
  bodyClassName,
  title: titleNow,
  description: descriptionNow,
  footer: footerNow,
  children: childrenNow,
  onEscapeKeyDown,
  onOpenAutoFocus,
  ref,
  ...rest
}: DialogContentProps) {
  const contentRef = useMotionRef(ref)
  const { title, description, footer, children } = useHeldInLayer({ title: titleNow, description: descriptionNow, footer: footerNow, children: childrenNow })
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay ref={motionRef} data-motion="fade" className={overlayClass} />
      <DialogPrimitive.Content
        ref={contentRef}
        data-motion="dialog"
        className={cn(contentClass, widths[size], className)}
        {...(description ? {} : { 'aria-describedby': undefined })}
        onEscapeKeyDown={(event) => {
          keepOpenForEditingEscape(event)
          onEscapeKeyDown?.(event)
        }}
        // A dialog's own choice wins; otherwise its first field, else its primary button.
        onOpenAutoFocus={(event) => {
          onOpenAutoFocus?.(event)
          if (event.defaultPrevented) return
          const root = event.currentTarget as HTMLElement | null
          if (root && focusDialogStart(root)) event.preventDefault()
        }}
        {...rest}
      >
        <div className={cn('px-5 pt-4 pb-3', !hideClose && 'pr-12')}>
          <div className="min-w-0">
            <DialogPrimitive.Title className="text-md font-semibold text-fg">{title}</DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="mt-1 text-sm text-fg-muted">{description}</DialogPrimitive.Description>
            ) : null}
          </div>
        </div>
        {children ? <div className={cn('min-h-0 flex-1 overflow-y-auto px-5 pb-5', bodyClassName)}>{children}</div> : null}
        {footer ? <DialogFooter>{footer}</DialogFooter> : null}
        {/* Last in DOM order so initial focus lands on the first field, not on Close. */}
        {hideClose ? null : (
          <DialogPrimitive.Close asChild>
            <IconButton label="Close" icon={X} className="absolute top-3.5 right-3" tooltip={false} />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}

/** Right-aligned action row with a top divider. Used by `DialogContent footer`. */
export function DialogFooter({ className, ...rest }: ComponentProps<'div'>) {
  return (
    <div
      className={cn('flex shrink-0 items-center justify-end gap-2 rounded-b-lg border-t border-line bg-panel px-5 py-3', className)}
      {...rest}
    />
  )
}

// --- ConfirmDialog -----------------------------------------------------------

export interface ConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  /** Default "Confirm". */
  confirmLabel?: ReactNode
  /** Default "Cancel". */
  cancelLabel?: ReactNode
  /** Red confirm button for destructive actions. */
  danger?: boolean
  /** May return a promise: the button shows a spinner and the dialog closes when it resolves (stays open if it rejects). */
  onConfirm: () => void | Promise<unknown>
  /** Optional extra body content. */
  children?: ReactNode
}

/** Confirmation prompt. Overlay clicks do not dismiss it; Escape and Cancel do. */
export function ConfirmDialog(props: ConfirmDialogProps) {
  const { open, onOpenChange, onConfirm } = props
  const { title, description, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger, children } = useHeld(props, open)
  const [busy, setBusy] = useState(false)

  const confirm = async () => {
    try {
      const result = onConfirm()
      if (result instanceof Promise) {
        setBusy(true)
        await result
      }
      onOpenChange(false)
    } catch {
      /* keep the dialog open so the caller can show an error */
    } finally {
      setBusy(false)
    }
  }

  return (
    <AlertPrimitive.Root open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <AlertPrimitive.Portal>
        <AlertPrimitive.Overlay ref={motionRef} data-motion="fade" className={overlayClass} />
        <AlertPrimitive.Content
          ref={motionRef}
          data-motion="dialog"
          className={cn(contentClass, widths.sm)}
          onEscapeKeyDown={keepOpenForEditingEscape}
          {...(description ? {} : { 'aria-describedby': undefined })}
        >
          <div className="px-5 pt-4 pb-4">
            <AlertPrimitive.Title className="text-md font-semibold text-fg">{title}</AlertPrimitive.Title>
            {description ? (
              <AlertPrimitive.Description className="mt-1.5 text-sm text-fg-muted">{description}</AlertPrimitive.Description>
            ) : null}
            {children ? <div className="mt-3">{children}</div> : null}
          </div>
          <DialogFooter>
            <AlertPrimitive.Cancel asChild>
              <Button variant="ghost" disabled={busy}>
                {cancelLabel}
              </Button>
            </AlertPrimitive.Cancel>
            <Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={confirm}>
              {confirmLabel}
            </Button>
          </DialogFooter>
        </AlertPrimitive.Content>
      </AlertPrimitive.Portal>
    </AlertPrimitive.Root>
  )
}
