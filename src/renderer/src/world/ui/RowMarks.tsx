/**
 * Quiet marks on an Objects panel row: a copy of a reusable object (link), a
 * brushed set's count ("Barrel × 52"), an object turned off in the game, a
 * locked object (lock, click to unlock), and the eye that hides an object in
 * the editor only (world/hidden.ts).
 */
import { CircleSlash, Eye, EyeOff, Link2, Lock } from 'lucide-react'
import { ICON_STROKE } from '@/components/ui'
import { cn } from '@/lib/cn'
import type { Entity } from '@shared/scene'
import { copyOfEntity, objectNameFromPath } from '@shared/objects/format'
import { useSceneStore } from '@/store/scene'
import { useObjectLibrary } from '../library'
import { toggleLock } from '../commands'
import { hiddenStore, setHiddenInEditor } from '../hidden'

export function RowMarks({ entity, selected, dimmed }: { entity: Entity; selected: boolean; dimmed?: boolean }) {
  const link = copyOfEntity(entity)
  const name = useObjectLibrary((s) => (link ? (s.docs[link.file]?.name ?? null) : null))
  const components = entity.components as Record<string, unknown>
  const locked = components.locked === true
  const painted = components.paintedGroup === true
  const count = useSceneStore((s) => {
    if (!painted || !s.doc) return 0
    let n = 0
    for (const e of s.doc.entities) if (e.parent === entity.id) n++
    return n
  })
  const off = !entity.enabled
  if (!link && !locked && !painted && !off) return null
  const tone = selected ? 'text-fg-subtle' : 'text-fg-faint'
  return (
    <>
      {painted ? (
        <span className={cn('ml-1 shrink-0 tabular-nums text-xs', tone, dimmed && 'opacity-45')} title={`${count} painted ${count === 1 ? 'object' : 'objects'}`} data-testid="painted-count">
          × {count}
        </span>
      ) : null}
      {link ? (
        <span role="img" aria-label={`Copy of ${name ?? objectNameFromPath(link.file)}`} title={`Copy of ${name ?? objectNameFromPath(link.file)}`} className={cn('ml-1 flex shrink-0 text-info/80', dimmed && 'opacity-45')}>
          <Link2 size={11} strokeWidth={ICON_STROKE} aria-hidden />
        </span>
      ) : null}
      {off ? (
        <span role="img" aria-label="Off in the game" title="Off in the game (the checkbox next to its name in the inspector)" className={cn('ml-1 flex shrink-0', tone)}>
          <CircleSlash size={11} strokeWidth={ICON_STROKE} aria-hidden />
        </span>
      ) : null}
      {locked ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Unlock ${entity.name}`}
          title="Locked: it cannot be picked in the viewport. Click to unlock."
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            toggleLock([entity.id])
          }}
          className={cn('ml-1 flex size-4 shrink-0 items-center justify-center rounded-sm hover:bg-active', tone)}
        >
          <Lock size={11} strokeWidth={ICON_STROKE} aria-hidden />
        </button>
      ) : null}
    </>
  )
}

/** The eye on a row: hides the object in the editor only (H); the game is not changed. */
export function HideToggle({ entity }: { entity: Entity }) {
  const hidden = hiddenStore((s) => s.ids.has(entity.id))
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={hidden ? `Show ${entity.name} in the editor` : `Hide ${entity.name} in the editor`}
      title={hidden ? 'Hidden in the editor (the game still has it). Click to show (H).' : 'Hide in the editor only (H)'}
      aria-pressed={hidden}
      data-testid="row-hide"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation()
        setHiddenInEditor([entity.id], !hidden)
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      className={cn(
        'ml-1 flex size-5 shrink-0 items-center justify-center rounded-sm text-fg-subtle hover:bg-active hover:text-fg',
        hidden ? 'opacity-100' : 'opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100',
      )}
    >
      {hidden ? <EyeOff size={13} strokeWidth={ICON_STROKE} aria-hidden /> : <Eye size={13} strokeWidth={ICON_STROKE} aria-hidden />}
    </button>
  )
}
