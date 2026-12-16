import { cn } from '@/lib/cn'

export interface ProgressBarProps {
  /** 0 to 100; null while there is nothing to measure (the bar pulses). */
  value: number | null
  /** What is under way, for screen readers. */
  label: string
  /** Said instead of the bare percent ("120 MB of 387 MB"). */
  valueText?: string
  className?: string
}

/** A thin bar for a download or another long step. */
export function ProgressBar({ value, label, valueText, className }: ProgressBarProps) {
  return (
    <div
      className={cn('h-1 w-full overflow-hidden rounded-full bg-app', className)}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value ?? undefined}
      aria-valuetext={valueText}
    >
      <div
        className={cn('h-full rounded-full bg-accent transition-[width] duration-300 ease-out', value === null && 'animate-pulse')}
        style={{ width: value === null ? '100%' : `${Math.max(2, value)}%` }}
      />
    </div>
  )
}
