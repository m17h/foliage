import type { ReactNode } from 'react'

/** A titled part of the detail beside the list. */
export function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-1.5 border-t border-line px-4 py-3">
      <h3 className="flex h-6 items-center text-sm font-medium text-fg">{title}</h3>
      {children}
    </section>
  )
}
