/**
 * The inspector section of a Water area (`components.water`): its size and
 * whether it is seen from the side or from above, then the water controls
 * (./WaterFields.tsx). Each change is one undo step; a drag is one step.
 */
import { memo, useMemo } from 'react'
import { Droplets, Ellipsis, Trash } from 'lucide-react'
import { resolveWater, WaterAreaSchema, type ResolvedWater, type WaterArea } from '@shared/water/format'
import type { Entity } from '@shared/scene'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, IconButton, NumberField, Section, SegmentedControl } from '@/components/ui'
import { applyToEntities, commitEntities, describeEntities, makeGesture, useEntitySlice, type Gesture } from '@/panels/inspector/edit'
import { SectionNote } from '@/panels/inspector/section-kit'
import { WaterFields, type WaterBinding } from './WaterFields'

/** A patch writing one field of a Water area (null when nothing changes or it would not be valid). */
function setArea(entity: Entity, patch: Partial<WaterArea>) {
  const current = entity.components.water as WaterArea | undefined
  if (!current || typeof current !== 'object') return null
  const next = { ...current, ...patch }
  const parsed = WaterAreaSchema.safeParse(next)
  if (!parsed.success || JSON.stringify(parsed.data) === JSON.stringify(current)) return null
  return { components: { water: parsed.data } }
}

export const WaterAreaSection = memo(function WaterAreaSection({ ids }: { ids: readonly string[] }) {
  // Read leniently: a component written by hand or by Claude may leave fields to their defaults.
  const raws = useEntitySlice(ids, (e) => e.components.water as WaterArea | undefined)
  const areas = raws.map((a) => (a ? WaterAreaSchema.safeParse(a) : null)).flatMap((p) => (p?.success ? [p.data] : []))
  const primary = areas[areas.length - 1]
  const label = () => `Edit ${describeEntities(ids)} water`
  const gestures = useMemo(() => new Map<string, Gesture<unknown>>(), [ids])
  if (!primary) return null
  const values = resolveWater(primary)
  const mixed: WaterBinding['mixed'] = {}
  for (const key of Object.keys(values) as (keyof ResolvedWater)[]) mixed[key] = areas.some((a) => resolveWater(a)[key] !== values[key])
  const binding: WaterBinding = {
    values,
    raw: primary,
    mixed,
    gesture<K extends keyof ResolvedWater>(key: K): Gesture<ResolvedWater[K]> {
      let g = gestures.get(key)
      if (!g) {
        g = makeGesture<unknown>({ label, apply: (doc, value) => applyToEntities(doc, ids, (e) => setArea(e, { [key]: value } as Partial<WaterArea>)) })
        gestures.set(key, g)
      }
      return g as Gesture<ResolvedWater[K]>
    },
  }
  const size = (axis: 0 | 1, value: number) =>
    commitEntities(label, ids, (e) => {
      const current = e.components.water as WaterArea | undefined
      if (!current) return null
      const next: [number, number] = [current.size[0], current.size[1]]
      next[axis] = value
      return setArea(e, { size: next })
    })
  const remove = () => commitEntities(() => `Remove water from ${describeEntities(ids)}`, ids, (e) => (e.components.water ? { components: { water: null } } : null))
  const sameView = areas.every((a) => a.view === primary.view)
  return (
    <Section
      title={<span title="A rectangle of water that reflects, waves and wobbles what is under it">Water</span>}
      icon={Droplets}
      storageKey="inspector.water"
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Water options" icon={Ellipsis} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem icon={Trash} danger onSelect={remove}>
              Remove water
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <Field label="Seen from" hint="The side (a surface at the top that waves) or above (a pond seen from overhead)">
        <SegmentedControl
          value={sameView ? primary.view : ''}
          onValueChange={(view) => commitEntities(label, ids, (e) => setArea(e, { view: view === 'top' ? 'top' : 'side' }))}
          options={[
            { value: 'side', label: 'Side' },
            { value: 'top', label: 'Above' },
          ]}
          fullWidth
        />
      </Field>
      <Field label="Size">
        <div className="flex min-w-0 flex-1 gap-1.5">
          <NumberField value={primary.size[0]} mixed={areas.some((a) => a.size[0] !== primary.size[0])} min={0.1} max={10000} step={0.5} precision={2} unit="m" label="W" aria-label="Water width" className="min-w-0 flex-1" onChange={(v) => size(0, v)} />
          <NumberField value={primary.size[1]} mixed={areas.some((a) => a.size[1] !== primary.size[1])} min={0.1} max={10000} step={0.5} precision={2} unit="m" label="H" aria-label="Water height" className="min-w-0 flex-1" onChange={(v) => size(1, v)} />
        </div>
      </Field>
      <WaterFields binding={binding} view={sameView ? primary.view : 'side'} moreId="inspector.water" />
      {primary.view === 'side' ? <SectionNote>Its top edge is the surface. Things that fall in make waves in Play.</SectionNote> : null}
    </Section>
  )
})
