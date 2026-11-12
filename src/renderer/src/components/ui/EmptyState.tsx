import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { renderIcon } from './icon'
import type { IconSource } from './icon'

export interface EmptyStateProps {
  icon?: IconSource
  title: ReactNode
  description?: ReactNode
  /** Usually a `<Button size="sm">`. */
  action?: ReactNode
  className?: string
}

/** Centered placeholder for empty panels and lists. */
export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex h-full min-h-40 flex-col items-center justify-center gap-3 px-6 py-8 text-center', className)}>
      {icon ? (
        <div className="flex size-9 items-center justify-center rounded-lg border border-line bg-raised text-fg-subtle">
          {renderIcon(icon, 16)}
        </div>
      ) : null}
      <div className="flex max-w-64 flex-col gap-1">
        <p className="text-sm font-medium text-fg">{title}</p>
        {description ? <p className="text-xs text-fg-subtle">{description}</p> : null}
      </div>
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  )
}
