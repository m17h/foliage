/**
 * The inspector section of a Path (shared/path): straight or smooth, open or
 * a loop, and its points: add one past the end, remove the picked one, and
 * under More each point's exact place. The points are dragged in the view
 * (viewport/engine/path-handles.ts); moving the object moves the whole path.
 */
import { memo, useMemo } from 'react'
import { ArrowLeftRight, Ellipsis, Plus, Route, Trash, X } from 'lucide-react'
import { pathOf, type PathComponent } from '@shared/path/format'
import { extendPoint, PATH_MIN_POINTS } from '@shared/path/edit'
import type { Entity } from '@shared/scene'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, IconButton, More, Section, SegmentedControl, VectorField } from '@/components/ui'
import { BoundCheckbox, type Apply } from '@/panels/inspector/bound-fields'
import { commitEntities, describeEntities, useEntitySlice } from '@/panels/inspector/edit'
import { SectionNote } from '@/panels/inspector/section-kit'
import { CustomSection } from '@/panels/inspector/CustomSection'
import { HelpButton } from '@/learn/HelpButton'
import { useSceneStore } from '@/store/scene'
import { addPathPointByHand, pathPointStore, removePathPointByHand } from './store'
import { useStore } from 'zustand'

const setPath = (update: (path: PathComponent) => PathComponent | null) => (entity: Entity) => {
  const path = pathOf(entity.components as Record<string, unknown>)
  if (!path) return null
  const next = update(path)
  return next && next !== path ? { components: { path: next } } : null
}

const setClosed: Apply<boolean> = (entity, closed) => setPath((p) => (p.closed === closed ? null : { ...p, closed }))(entity)

export const PathSection = memo(function PathSection({ ids }: { ids: readonly string[] }) {
  // The stored value keeps its identity while unchanged; it is read as a Path here.
  const raw = useEntitySlice(ids, (e) => (e.components as Record<string, unknown>).path)
  const paths = useMemo(() => raw.map((value) => pathOf({ path: value })).filter((p): p is PathComponent => !!p), [raw])
  const flat = useSceneStore((s) => s.doc?.mode === '2d')
  const picked = useStore(pathPointStore, (s) => s)
  const primary = paths[paths.length - 1]
  const id = ids[ids.length - 1]!
  // Old projects may keep their own data under "path": shown as any other custom data.
  if (!primary) return <CustomSection componentKey="path" ids={ids} />
  const label = () => `Edit ${describeEntities(ids)} path`
  const curve = new Set(paths.map((p) => p.curve)).size > 1 ? undefined : primary.curve
  const pickedIndex = picked.id === id && picked.index < primary.points.length ? picked.index : -1
  const remove = () => commitEntities(() => `Remove path from ${describeEntities(ids)}`, ids, (e) => (pathOf(e.components as Record<string, unknown>) ? { components: { path: null } } : null))
  const reverse = () => commitEntities(() => `Reverse ${describeEntities(ids)} path`, ids, setPath((p) => ({ ...p, points: [...p.points].reverse() })))
  const addPoint = () => {
    const at = extendPoint(primary, 'end', 1)
    if (at) addPathPointByHand(id, primary.points.length, at)
  }
  const movePoint = (index: number, value: readonly [number, number, number]) =>
    commitEntities(() => `Move path point ${index + 1}`, [id], setPath((p) => ({ ...p, points: p.points.map((q, i) => (i === index ? [value[0], value[1], value[2]] : q)) })))
  return (
    <Section
      title={<span title="A route that platforms and enemies follow">Path</span>}
      icon={Route}
      storageKey="inspector.path"
      help={<HelpButton topic="world.path" />}
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Path options" icon={Ellipsis} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem icon={ArrowLeftRight} onSelect={reverse}>
              Reverse direction
            </DropdownMenuItem>
            <DropdownMenuItem icon={Trash} danger onSelect={remove}>
              Remove path
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <Field label="Line">
        <SegmentedControl
          value={curve ?? ''}
          aria-label="Path line"
          fullWidth
          options={[
            { value: 'straight', label: 'Straight' },
            { value: 'smooth', label: 'Smooth' },
          ]}
          onValueChange={(value) => commitEntities(() => `Make ${describeEntities(ids)} path ${value}`, ids, setPath((p) => (p.curve === value ? null : { ...p, curve: value as PathComponent['curve'] })))}
        />
      </Field>
      <Field label="Loop">
        <BoundCheckbox ids={ids} values={paths.map((p) => p.closed)} label={label} apply={setClosed} text="Joins its ends" aria-label="Loop" />
      </Field>
      {ids.length === 1 ? (
        <Field label="Points">
          <div className="flex flex-1 items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate text-sm text-fg-muted">{pickedIndex >= 0 ? `Point ${pickedIndex + 1} of ${primary.points.length}` : primary.points.length}</span>
            {!primary.closed || primary.points.length <= 2 ? (
              <IconButton label="Add a point past the end" icon={Plus} onClick={addPoint} />
            ) : null}
            {pickedIndex >= 0 ? (
              <IconButton label={`Remove point ${pickedIndex + 1}`} icon={X} disabled={primary.points.length <= PATH_MIN_POINTS} onClick={() => removePathPointByHand(id, pickedIndex)} />
            ) : null}
          </div>
        </Field>
      ) : null}
      <SectionNote>Drag the points in the view; drag a + to add one. Click a point, then Delete to remove it.</SectionNote>
      {ids.length === 1 ? (
        <More id="inspector.path">
          {primary.points.map((point, index) => (
            <Field key={index} label={`Point ${index + 1}`}>
              <div className="flex flex-1 items-center gap-1">
                <VectorField
                  value={point}
                  axes={flat ? [0, 1] : [0, 1, 2]}
                  step={0.1}
                  precision={2}
                  size="sm"
                  className="min-w-0 flex-1"
                  aria-label={`Point ${index + 1}`}
                  onCommit={(value) => movePoint(index, value)}
                  onScrubEnd={(value) => movePoint(index, value)}
                />
                <IconButton
                  label={`Pick point ${index + 1}`}
                  icon={Route}
                  variant={pickedIndex === index ? 'subtle' : 'ghost'}
                  onClick={() => pathPointStore.getState().pick(id, index)}
                />
              </div>
            </Field>
          ))}
        </More>
      ) : null}
    </Section>
  )
})
