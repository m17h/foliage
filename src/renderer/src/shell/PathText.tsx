import { cn } from '@/lib/cn'

/**
 * A file path that truncates at the start ("…\Projects\My Game") so the most
 * specific part stays visible. The full path is in the native tooltip.
 */
export function PathText({ path, className }: { path: string; className?: string }) {
  return (
    <span dir="rtl" title={path} className={cn('block truncate text-left', className)}>
      <bdi dir="ltr">{path}</bdi>
    </span>
  )
}
