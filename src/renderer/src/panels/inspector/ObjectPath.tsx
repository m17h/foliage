/**
 * The way up and down from the selected object, under its name: what it is a
 * part of ("The Dunnock › Body"), each a click away, and a menu of the parts
 * inside it. Clicking a thing in the view picks the whole of it first
 * (world/structure `selectTargetFor`); this is the same path without aiming.
 */
import { Fragment, useMemo } from 'react'
import { ChevronRight, CornerLeftUp, Shapes } from 'lucide-react'
import { descendantsOf, findEntity } from '@shared/scene-ops'
import type { Entity, SceneDoc } from '@shared/scene'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui'
import { cn } from '@/lib/cn'
import { sceneStore, useSceneStore } from '@/store/scene'
import { componentsVisual } from '../hierarchy/entity-kind'

/** The menu lists this many; the rest are in the Objects panel. */
const MOST_LISTED = 60
/** Steps of the path shown in full; more fold into a menu, keeping the outermost thing and the nearest. */
const SHOWN_STEPS = 2

const step = 'min-w-0 truncate rounded-sm text-fg-muted hover:text-fg hover:underline'

const selectIt = (id: string) => sceneStore.getState().select(id, 'replace')

function PartItem({ entity, depth = 0, pick }: { entity: Entity; depth?: number; pick: (id: string) => void }) {
  const visual = componentsVisual(entity.components)
  return (
    <DropdownMenuItem icon={visual.icon} onSelect={() => pick(entity.id)}>
      <span style={depth ? { paddingLeft: depth * 12 } : undefined}>{entity.name}</span>
    </DropdownMenuItem>
  )
}

/** `doc`, `pick`: for parts of something other than the open scene (a reusable object's own file). */
export function ObjectPath({ ids, doc: other, pick = selectIt }: { ids: readonly string[]; doc?: SceneDoc; pick?: (id: string) => void }) {
  const id = ids.length === 1 ? ids[0]! : null
  const open = useSceneStore((s) => (other ? null : s.doc))
  const doc = other ?? open
  const { name, above, parts } = useMemo(() => {
    const above: Entity[] = []
    const self = doc && id ? findEntity(doc, id) : undefined
    if (!doc || !self) return { name: '', above, parts: [] as { entity: Entity; depth: number }[] }
    for (let e = self.parent ? findEntity(doc, self.parent) : undefined; e && above.length < 32; e = e.parent ? findEntity(doc, e.parent) : undefined) above.unshift(e)
    const byId = new Map(doc.entities.map((e) => [e.id, e]))
    const depths = new Map([[self.id, -1]])
    const parts = descendantsOf(doc, self.id).map((part) => {
      const entity = byId.get(part)!
      const depth = (depths.get(entity.parent!) ?? 0) + 1
      depths.set(part, depth)
      return { entity, depth }
    })
    return { name: self.name, above, parts }
  }, [doc, id])
  if (!above.length && !parts.length) return null
  const folded = above.length > SHOWN_STEPS + 1 ? above.slice(0, -SHOWN_STEPS) : []
  const shown = above.slice(folded.length)
  return (
    <div className="flex h-7 shrink-0 items-center gap-1 border-b border-line pr-1.5 pl-3 text-xs text-fg-subtle" data-testid="object-path">
      {above.length ? (
        <nav aria-label="Part of" className="flex min-w-0 flex-1 items-center gap-0.5">
          <CornerLeftUp size={12} strokeWidth={1.75} aria-hidden className="mr-0.5 shrink-0" />
          {folded.length ? (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label="Further up" className={cn(step, 'shrink-0 px-0.5')}>
                    …
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {folded.map((e) => (
                    <PartItem key={e.id} entity={e} pick={pick} />
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <ChevronRight size={11} aria-hidden className="shrink-0 text-fg-faint" />
            </>
          ) : null}
          {shown.map((e, i) => (
            <Fragment key={e.id}>
              {i ? <ChevronRight size={11} aria-hidden className="shrink-0 text-fg-faint" /> : null}
              <button type="button" className={step} title={`Select ${e.name}, which this is part of`} onClick={() => pick(e.id)} data-testid="object-path-up">
                {e.name}
              </button>
            </Fragment>
          ))}
        </nav>
      ) : (
        <span className="flex-1" />
      )}
      {parts.length ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="flex h-5.5 shrink-0 items-center gap-1 rounded-sm px-1.5 text-fg-muted hover:bg-hover hover:text-fg" title="Pick something inside it" data-testid="object-path-parts">
              <Shapes size={12} strokeWidth={1.75} aria-hidden />
              {parts.length} {parts.length === 1 ? 'part' : 'parts'}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
            <DropdownMenuLabel>Inside {name}</DropdownMenuLabel>
            {parts.slice(0, MOST_LISTED).map(({ entity, depth }) => (
              <PartItem key={entity.id} entity={entity} depth={depth} pick={pick} />
            ))}
            {parts.length > MOST_LISTED ? <DropdownMenuLabel>{parts.length - MOST_LISTED} more in the Objects panel</DropdownMenuLabel> : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  )
}
