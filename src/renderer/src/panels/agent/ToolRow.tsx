/**
 * One tool call: a compact, expandable activity row. While the call waits for
 * approval it renders as an inline approval card instead.
 */
import { memo } from 'react'
import { Check, ChevronRight, X } from 'lucide-react'
import { Collapse, Icon, Spinner } from '@/components/ui'
import { cn } from '@/lib/cn'
import { PermissionCard } from './PermissionCard'
import { DiffStat, ToolDetails } from './ToolDetails'
import { editPreview, endedWithoutResult, engineAction, firstLine, splitPath, splitTitle, toolIcon } from './lib/tools'
import type { ToolItem } from './lib/tools'
import { useAgentUi } from './lib/ui-store'

function Title({ item }: { item: ToolItem }) {
  if (item.toolKind === 'engine' && engineAction(item.name) === 'capture_viewport') {
    return <span className="min-w-0 truncate text-fg-muted">Looked at the viewport</span>
  }
  const { verb, target, targetStyle } = splitTitle(item)
  if (!target) return <span className="min-w-0 flex-1 truncate text-fg-muted">{verb}</span>
  return (
    <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
      <span className="shrink-0 text-fg-muted">{verb}</span>
      {target && targetStyle === 'path' ? (
        <PathTarget path={target} />
      ) : target ? (
        <span className={cn('min-w-0 truncate text-fg-subtle', targetStyle === 'code' && 'font-mono text-xs')}>
          {target}
        </span>
      ) : null}
    </span>
  )
}

function PathTarget({ path }: { path: string }) {
  const { dir, base } = splitPath(path)
  return (
    <span className="flex min-w-0 font-mono text-xs" title={path}>
      {dir ? <span className="min-w-0 truncate text-fg-subtle">{dir}</span> : null}
      <span className="max-w-full shrink-0 truncate text-fg-muted">{base}</span>
    </span>
  )
}

function PermissionMarker({ item }: { item: ToolItem }) {
  const state = item.permission?.state
  if (!state || state === 'pending') return null
  // The 3D tools question is a choice, not a refusal: "Get them" / "Not now".
  const download = !!item.permission?.connection?.download
  const label = download ? (state === 'deny' ? 'Not now' : 'Got them')
    : state === 'allow' ? 'Allowed' : state === 'allow-always' ? (item.permission?.connection ? 'Allowed for this chat' : 'Always allowed') : 'Denied'
  return (
    <span className={cn('text-2xs select-none', state === 'deny' && !download ? 'text-danger' : 'text-fg-subtle')}>{label}</span>
  )
}

/** A change the editor held back because it touched what the user protected (a request's limit, an approval, a lock). */
const leftAlone = (item: ToolItem): boolean => item.status === 'error' && /\bLeft alone: /.test(item.output ?? '')

/** The conversation this change was held for (main/agent/conversations.ts `clash`), or null. */
function heldForOther(item: ToolItem): string | null {
  return item.status === 'error' ? (/Not done yet: the conversation "(.+?)" is working on /.exec(item.output)?.[1] ?? null) : null
}

function StatusMark({ item }: { item: ToolItem }) {
  if (item.status === 'running') return <Spinner size={12} label="Running" className="text-fg-subtle" />
  if (item.status === 'ok') return <Icon icon={Check} size={13} className="text-success/70" />
  if (leftAlone(item)) return <span className="text-2xs text-fg-subtle select-none" title="Claude tried to change something you protected; it was kept as it was">Left alone</span>
  if (heldForOther(item)) return <span className="text-2xs text-fg-subtle select-none" title="Another conversation is working on the same thing: Claude looks at it again before changing it">Looks again first</span>
  if (item.permission?.state === 'deny') return null
  if (endedWithoutResult(item)) return <span className="text-2xs text-fg-faint select-none">Not run</span>
  return <Icon icon={X} size={13} className="text-danger" />
}

export interface ToolRowProps {
  item: ToolItem
  /** This approval card owns the panel's keyboard shortcuts (first pending request). */
  shortcuts: boolean
}

export const ToolRow = memo(function ToolRow({ item, shortcuts }: ToolRowProps) {
  const explicit = useAgentUi((s) => s.expanded[item.id])
  const setExpanded = useAgentUi((s) => s.setExpanded)

  if (item.permission?.state === 'pending') return <PermissionCard item={item} shortcuts={shortcuts} />

  const isCapture = item.toolKind === 'engine' && engineAction(item.name) === 'capture_viewport'
  const expandable = !isCapture
  const open = expandable && (explicit ?? false)
  const failed = item.status === 'error' && !endedWithoutResult(item)
  const guarded = leftAlone(item)
  const other = heldForOther(item)
  const reason = other ? (open ? '' : `“${other}” is working on this too.`) : failed && !open ? firstLine(item.output).replace(/^.*?\bLeft alone: /, 'Kept as it was: ').replace(/\. Nothing was changed\..*$/, '.') : ''
  const edit = item.toolKind === 'edit' ? editPreview(item) : null
  const KindIcon = toolIcon(item)

  return (
    <div className="-mx-1.5">
      <button
        type="button"
        aria-expanded={expandable ? open : undefined}
        disabled={!expandable}
        onClick={() => setExpanded(item.id, !open)}
        className={cn(
          'group/row flex h-6 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-sm',
          'transition-colors duration-100 ease-out',
          expandable ? 'hover:bg-hover' : 'cursor-default',
        )}
      >
        <span className="relative flex size-3.5 shrink-0 items-center justify-center text-fg-subtle">
          <Icon
            icon={KindIcon}
            size={14}
            className={cn('transition-opacity duration-100', expandable && 'group-hover/row:opacity-0', open && 'opacity-0')}
          />
          {expandable ? (
            <Icon
              icon={ChevronRight}
              size={14}
              className={cn(
                'absolute inset-0 opacity-0 transition-[opacity,transform] duration-150 ease-out group-hover/row:opacity-100',
                open && 'rotate-90 opacity-100',
              )}
            />
          ) : null}
        </span>
        <Title item={item} />
        <span className="ml-auto flex shrink-0 items-center gap-2 pl-1">
          {edit && (edit.diff.added || edit.diff.removed) ? (
            <DiffStat added={edit.diff.added} removed={edit.diff.removed} />
          ) : null}
          <PermissionMarker item={item} />
          <StatusMark item={item} />
        </span>
      </button>
      {reason ? (
        <p className={cn('selectable truncate pr-1.5 pb-0.5 pl-7 text-xs', guarded || other ? 'text-fg-subtle' : 'text-danger/90')} title={reason}>
          {reason}
        </p>
      ) : null}
      <Collapse open={open}>
        <div className="pt-1 pr-1.5 pb-2 pl-7">
          <ToolDetails item={item} />
        </div>
      </Collapse>
    </div>
  )
})
