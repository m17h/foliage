import type { ComponentProps } from 'react'
import { cn } from '@/lib/cn'

/** Pulsing placeholder block. Size it with `className` (e.g. `h-3 w-24`). */
export function Skeleton({ className, ...rest }: ComponentProps<'div'>) {
  return <div aria-hidden className={cn('animate-pulse rounded-sm bg-hover', className)} {...rest} />
}
