import { createContext, useContext } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Tabs as TabsPrimitive } from 'radix-ui'
import { cn } from '@/lib/cn'
import { renderIcon } from './icon'
import type { IconSource } from './icon'

export type TabsVariant = 'underline' | 'pill'

const VariantContext = createContext<TabsVariant>('underline')

/** Tabs root (`value` / `onValueChange` or `defaultValue`). */
export const Tabs = TabsPrimitive.Root

export interface TabsListProps extends ComponentProps<typeof TabsPrimitive.List> {
  /** `underline` (default): panel tab strip with a bottom border. `pill`: compact rounded tabs. */
  variant?: TabsVariant
}

export function TabsList({ variant = 'underline', className, ...rest }: TabsListProps) {
  return (
    <VariantContext.Provider value={variant}>
      <TabsPrimitive.List
        className={cn(
          variant === 'underline'
            ? 'flex h-8 shrink-0 items-stretch gap-4 border-b border-line px-3'
            : 'inline-flex items-center gap-0.5',
          className,
        )}
        {...rest}
      />
    </VariantContext.Provider>
  )
}

export interface TabsTriggerProps extends ComponentProps<typeof TabsPrimitive.Trigger> {
  icon?: IconSource
  /** Small count after the label (e.g. number of errors). */
  count?: ReactNode
}

export function TabsTrigger({ icon, count, className, children, ...rest }: TabsTriggerProps) {
  const variant = useContext(VariantContext)
  return (
    <TabsPrimitive.Trigger
      className={cn(
        'group/tab flex items-center gap-1.5 text-sm whitespace-nowrap select-none',
        'transition-colors duration-100 ease-out disabled:pointer-events-none disabled:opacity-40',
        variant === 'underline'
          ? cn(
              'relative -mb-px border-y-2 border-transparent text-fg-subtle hover:text-fg-muted',
              'data-[state=active]:border-b-accent data-[state=active]:text-fg',
            )
          : 'h-6 rounded-md px-2.5 text-fg-subtle hover:bg-hover hover:text-fg data-[state=active]:bg-active data-[state=active]:text-fg',
        className,
      )}
      {...rest}
    >
      {renderIcon(icon, 14, 'shrink-0')}
      {children}
      {count != null ? (
        <span className="rounded-sm bg-active px-1 text-2xs leading-4 text-fg-muted tabular group-data-[state=active]/tab:text-fg">
          {count}
        </span>
      ) : null}
    </TabsPrimitive.Trigger>
  )
}

export function TabsContent({ className, ...rest }: ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn('ui-swap min-h-0 outline-none', className)} {...rest} />
}
