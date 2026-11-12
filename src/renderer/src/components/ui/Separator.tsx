import type { ComponentProps } from 'react'
import { Separator as SeparatorPrimitive } from 'radix-ui'
import { cn } from '@/lib/cn'

/** 1px divider (`bg-line`). Vertical separators stretch to the row height. */
export function Separator({ orientation = 'horizontal', className, ...rest }: ComponentProps<typeof SeparatorPrimitive.Root>) {
  return (
    <SeparatorPrimitive.Root
      orientation={orientation}
      className={cn('shrink-0 bg-line', orientation === 'horizontal' ? 'h-px w-full' : 'w-px self-stretch', className)}
      {...rest}
    />
  )
}
