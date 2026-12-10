import type { ComponentProps } from 'react'
import { Popover as PopoverPrimitive } from 'radix-ui'
import { cn } from '@/lib/cn'
import { useMotionRef } from './Appear'
import { LayerOpen, useHeldInLayer, useLayerOpen } from './held'
import { floatingSurface, keepOpenForEditingEscape } from './styles'
import './ui.css'

/** Popover root. Controlled via `open` / `onOpenChange` or uncontrolled. */
export function Popover(props: ComponentProps<typeof PopoverPrimitive.Root>) {
  const [open, setOpen] = useLayerOpen(props)
  return (
    <LayerOpen value={open}>
      <PopoverPrimitive.Root {...props} open={open} onOpenChange={setOpen} />
    </LayerOpen>
  )
}
/** Use with `asChild` around a Button / IconButton. */
export const PopoverTrigger = PopoverPrimitive.Trigger
/** Positions the popover against an element other than the trigger. */
export const PopoverAnchor = PopoverPrimitive.Anchor
export const PopoverClose = PopoverPrimitive.Close

export interface PopoverContentProps extends ComponentProps<typeof PopoverPrimitive.Content> {
  /** Adds 12px padding. Default true. */
  padded?: boolean
}

/** Floating panel (`bg-overlay`, strong border, popover shadow). Rendered in a portal. */
export function PopoverContent({
  className,
  sideOffset = 6,
  align = 'start',
  collisionPadding = 8,
  padded = true,
  onEscapeKeyDown,
  ref,
  children,
  ...rest
}: PopoverContentProps) {
  const motionRef = useMotionRef(ref)
  const shown = useHeldInLayer(children)
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        ref={motionRef}
        data-motion="pop"
        sideOffset={sideOffset}
        align={align}
        collisionPadding={collisionPadding}
        className={cn(
          'z-50 text-sm text-fg outline-none',
          'origin-(--radix-popover-content-transform-origin)',
          floatingSurface,
          padded && 'p-3',
          className,
        )}
        onEscapeKeyDown={(event) => {
          keepOpenForEditingEscape(event)
          onEscapeKeyDown?.(event)
        }}
        {...rest}
      >
        {shown}
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  )
}
