import { createContext, useContext } from 'react'
import type { FocusEvent, ReactNode } from 'react'
import { Tooltip as TooltipPrimitive } from 'radix-ui'
import { cn } from '@/lib/cn'
import { Kbd } from './Kbd'
import { motionRef } from './motion'
import './ui.css'

const ProviderPresent = createContext(false)

export interface TooltipProviderProps {
  children: ReactNode
  /** Delay before the first tooltip opens. Default 350ms. */
  delayDuration?: number
}

/**
 * Mount once near the app root. Tooltips share its delay: after one opens,
 * moving to another target shows the next one instantly.
 */
export function TooltipProvider({ children, delayDuration = 350 }: TooltipProviderProps) {
  return (
    <TooltipPrimitive.Provider delayDuration={delayDuration} skipDelayDuration={400}>
      <ProviderPresent.Provider value>{children}</ProviderPresent.Provider>
    </TooltipPrimitive.Provider>
  )
}

export interface TooltipProps {
  /** Tooltip text. When empty, the child renders without a tooltip. */
  content: ReactNode
  /** Optional shortcut shown as key caps after the text, e.g. `"W"` or `"Mod+D"`. */
  shortcut?: string
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  sideOffset?: number
  /** Disable without unmounting (e.g. while a menu owned by the trigger is open). */
  disabled?: boolean
  /** A single focusable element. It receives the trigger props (asChild). */
  children: ReactNode
}

/** Suppress tooltips that would open from programmatic or pointer focus (e.g. focus returning after a menu closes). */
function onTriggerFocus(event: FocusEvent<HTMLElement>) {
  if (!event.currentTarget.matches(':focus-visible')) event.preventDefault()
}

/** Compact tooltip: `<Tooltip content="Move" shortcut="W" side="bottom"><button/></Tooltip>`. */
export function Tooltip({ content, shortcut, side = 'top', align = 'center', sideOffset = 6, disabled, children }: TooltipProps) {
  const hasProvider = useContext(ProviderPresent)
  if (!content || disabled) return <>{children}</>

  const tooltip = (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild onFocus={onTriggerFocus}>
        {children}
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          ref={motionRef}
          data-motion="pop"
          side={side}
          align={align}
          sideOffset={sideOffset}
          collisionPadding={8}
          className={cn(
            'z-50 flex max-w-72 items-center gap-2 rounded-md border border-line-strong bg-overlay px-2 py-1 text-xs text-fg shadow-popover select-none',
            'origin-(--radix-tooltip-content-transform-origin)',
          )}
        >
          <span>{content}</span>
          {shortcut ? <Kbd keys={shortcut} /> : null}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  )

  // Works without a root provider too (each tooltip then has its own delay).
  return hasProvider ? tooltip : <TooltipProvider>{tooltip}</TooltipProvider>
}
