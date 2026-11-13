import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { renderIcon } from './icon'
import type { IconSource } from './icon'

/** Docked panel: full-height flex column on `bg-panel`. Compose PanelHeader / PanelToolbar / PanelBody / PanelFooter. */
export function Panel({ className, ...rest }: ComponentProps<'section'>) {
  return <section className={cn('flex h-full min-h-0 min-w-0 flex-col bg-panel', className)} {...rest} />
}

export interface PanelHeaderProps extends Omit<ComponentProps<'header'>, 'title'> {
  title: ReactNode
  /**
   * Tab strip shown instead of the icon and title, for docks that host several
   * panels (see the bottom dock). `title` stays the accessible name.
   */
  tabs?: ReactNode
  icon?: IconSource
  /** Muted count after the title (e.g. number of entities). */
  count?: ReactNode
  /** Badge after the title (e.g. `<Badge>Beta</Badge>`). */
  badge?: ReactNode
  /** Right-aligned actions, usually IconButtons. */
  actions?: ReactNode
}

/** 32px panel title row with a bottom divider. */
export function PanelHeader({ title, icon, count, badge, actions, tabs, className, children, ...rest }: PanelHeaderProps) {
  return (
    <header
      className={cn('flex h-8 shrink-0 items-center gap-2 border-b border-line pr-1 pl-3 select-none', className)}
      {...rest}
    >
      {tabs ? (
        <>
          <h2 className="sr-only">{title}</h2>
          {tabs}
        </>
      ) : (
        <>
          {icon ? <span className="flex text-fg-subtle">{renderIcon(icon, 14)}</span> : null}
          <h2 className="truncate text-sm font-semibold text-fg">{title}</h2>
        </>
      )}
      {count != null ? <span className="text-xs text-fg-subtle tabular">{count}</span> : null}
      {badge}
      {children}
      {actions ? <div className="ml-auto flex shrink-0 items-center gap-0.5">{actions}</div> : null}
    </header>
  )
}

/** Optional row under the header for search / filters (32px, divider below). */
export function PanelToolbar({ className, ...rest }: ComponentProps<'div'>) {
  return <div className={cn('flex h-8 shrink-0 items-center gap-2 border-b border-line px-3', className)} {...rest} />
}

export interface PanelBodyProps extends ComponentProps<'div'> {
  /** Adds 12px padding. */
  padded?: boolean
}

/** Scrollable panel content that fills the remaining height. */
export function PanelBody({ padded, className, ...rest }: PanelBodyProps) {
  return <div className={cn('min-h-0 flex-1 overflow-x-hidden overflow-y-auto', padded && 'p-3', className)} {...rest} />
}

/** Bottom row with a top divider (status, composer, actions). */
export function PanelFooter({ className, ...rest }: ComponentProps<'div'>) {
  return <div className={cn('shrink-0 border-t border-line', className)} {...rest} />
}
