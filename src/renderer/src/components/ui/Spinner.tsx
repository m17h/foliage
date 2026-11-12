import { cn } from '@/lib/cn'

export interface SpinnerProps {
  /** Pixel size. Default 14. */
  size?: number
  className?: string
  /** Accessible label. Default "Loading". Pass `null` when a parent already announces the busy state. */
  label?: string | null
}

/** Small circular activity indicator in the current text color. */
export function Spinner({ size = 14, className, label = 'Loading' }: SpinnerProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={cn('shrink-0 animate-spin', className)}
      role={label ? 'status' : undefined}
      aria-label={label ?? undefined}
      aria-hidden={label ? undefined : true}
    >
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path d="M14 8a6 6 0 0 0-6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}
