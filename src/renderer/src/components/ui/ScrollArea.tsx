import type { ComponentProps } from 'react'
import { cn } from '@/lib/cn'

export interface ScrollAreaProps extends ComponentProps<'div'> {
  /** Scroll direction. Default `vertical`. */
  axis?: 'vertical' | 'horizontal' | 'both'
}

/**
 * Native scroll container with the editor's thin scrollbars (styled globally
 * in theme.css). Native scrolling keeps virtualized lists and text truncation simple.
 */
export function ScrollArea({ axis = 'vertical', className, ...rest }: ScrollAreaProps) {
  return (
    <div
      className={cn(
        'min-h-0 min-w-0',
        axis === 'vertical' && 'overflow-x-hidden overflow-y-auto',
        axis === 'horizontal' && 'overflow-x-auto overflow-y-hidden',
        axis === 'both' && 'overflow-auto',
        className,
      )}
      {...rest}
    />
  )
}
