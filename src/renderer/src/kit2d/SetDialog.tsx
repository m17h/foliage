/**
 * "Dress an area with a set…": picks a set (village square, forest edge,
 * farmyard, dungeon room, camp...) and lets it dress what the view shows,
 * by its rules, as one group of copies in one undo step.
 */
import { useState } from 'react'
import { create } from 'zustand'
import { Button, Dialog, DialogContent } from '@/components/ui'
import { cn } from '@/lib/cn'
import { KIT_SETS, dressMarks, type KitSet } from '@shared/kit2d/sets'
import type { Mark, MarkRect } from '@shared/kit2d/marks'
import { parseKitObjectPath } from '@shared/kit2d/catalog'
import { addEntity, generateEntityId } from '@shared/scene-ops'
import type { Entity } from '@shared/scene'
import { sceneStore } from '@/store/scene'
import { worldViewport } from '@/world/viewport-tools'
import { ensureObjects } from '@/world/library'
import { entitiesFor, materializeObject } from '@/world/actions'
import { KitThumb } from './KitPicker'
import { sceneKit } from './actions'
import { applyKitScenePlan, kitScenePlan } from '@shared/kit2d/catalog'

const useSetDialog = create<{ open: boolean; set(open: boolean): void }>((set) => ({ open: false, set: (open) => set({ open }) }))

export function openSetDialog(): void {
  useSetDialog.getState().set(true)
}

/** The part of the plane the view shows (world meters), a little inset. */
function visibleRect(): MarkRect {
  const vp = worldViewport()
  const center = vp?.placePoint().position ?? [0, 0, 0]
  const corner = vp?.placePoint({ x: 0, y: 0 }).position ?? [center[0] - 10, center[1] + 6, 0]
  const hw = Math.max(3, Math.abs(center[0] - corner[0]) * 0.85)
  const hh = Math.max(3, Math.abs(corner[1] - center[1]) * 0.85)
  return { x: center[0] - hw, y: center[1] - hh, w: hw * 2, h: hh * 2 }
}

/** A mark for a set over an area: areas fill it, lines cross its middle, points sit at its center. */
function markFor(set: KitSet, r: MarkRect): Mark {
  const kind = set.kinds[0]!
  const cx = r.x + r.w / 2
  const cy = r.y + r.h / 2
  if (kind === 'forest-edge') return { kind, points: [[r.x, cy], [r.x + r.w, cy]], side: 'left', set: set.id }
  if (kind === 'path' || kind === 'water-edge') return { kind, points: [[r.x, cy], [r.x + r.w, cy]], set: set.id }
  if (kind === 'camp' || kind === 'chest' || kind === 'item' || kind === 'enemy' || kind === 'prop' || kind === 'door') return { kind, at: [cx, cy], set: set.id }
  if (kind === 'building') return { kind, rect: { x: cx - 2.5, y: cy - 1.5, w: 5, h: 3 }, set: set.id }
  return { kind, rect: kind === 'plaza' || kind === 'room' ? { x: cx - Math.min(r.w, 16) / 2, y: cy - Math.min(r.h, 11) / 2, w: Math.min(r.w, 16), h: Math.min(r.h, 11) } : r, set: set.id }
}

/** Dresses the visible area with a set, one undo step. Returns how many things were placed. */
export async function dressVisibleArea(setId: string, seed = (Date.now() >>> 0) % 100000): Promise<number> {
  const set = KIT_SETS.find((s) => s.id === setId)
  const doc = sceneStore.getState().doc
  if (!set || !doc) return 0
  const kit = sceneKit()
  const rect = visibleRect()
  const placements = dressMarks([markFor(set, rect)], { look: kit.look, view: kit.view, seed })
  const files = new Map<string, string>()
  for (const p of placements) {
    if (files.has(p.source)) continue
    const ref = parseKitObjectPath(p.source, kit)
    if (!ref) continue
    const file = await materializeObject(`2D kit/${ref.look}/${ref.view}/${ref.id}.object.json`)
    if (file) files.set(p.source, file)
  }
  await ensureObjects([...files.values()])
  const groupId = generateEntityId()
  const group = { id: groupId, name: set.name, parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: {} } as unknown as Entity
  const made: Entity[][] = []
  for (const p of placements) {
    const file = files.get(p.source)
    if (!file) continue
    const entities = entitiesFor(file, { position: [p.x, p.y, 0] }, groupId)
    if (entities) made.push(entities)
  }
  if (!made.length) return 0
  sceneStore.getState().commit(`Dress with ${set.name.toLowerCase()} (${made.length})`, (d) => {
    let next = addEntity(applyKitScenePlan(d as never, kitScenePlan(d as never, kit.look)) as never, group)
    for (const [root, ...parts] of made) {
      const added = addEntity(next, root!)
      next = { ...added, entities: [...added.entities, ...parts] }
    }
    return next
  })
  return made.length
}

export function SetDialog() {
  const open = useSetDialog((s) => s.open)
  const setOpen = useSetDialog((s) => s.set)
  const [busy, setBusy] = useState(false)
  const kit = open ? sceneKit() : null
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent title="Dress an area with a set" description="The set fills what the view shows, by its rules, as one group you can undo, move or delete." size="md">
        <div className="grid grid-cols-2 gap-2" data-testid="kit-sets">
          {KIT_SETS.filter((s) => s.id !== 'loot').map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={busy}
              data-kit-set={s.id}
              onClick={async () => {
                setBusy(true)
                await dressVisibleArea(s.id)
                setBusy(false)
                setOpen(false)
              }}
              className={cn('flex items-start gap-2 rounded-md border border-line p-2 text-left transition-colors duration-100 hover:border-line-strong', busy && 'opacity-60')}
            >
              {kit ? <KitThumb kitRef={{ ...kit, id: s.items[0]! }} box={40} className="rounded bg-[#3d5a37] p-0.5" /> : null}
              <span className="min-w-0">
                <span className="block text-sm text-fg">{s.name}</span>
                <span className="block text-xs leading-4 text-fg-subtle">{s.description}</span>
              </span>
            </button>
          ))}
        </div>
        <div className="mt-3 flex justify-end">
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
