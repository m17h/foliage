import { memo, useMemo, useRef, useState } from 'react'
import { SliderSource, transformSliderChoices } from '@/sliders/MakeSlider'
import { HelpButton } from '@/learn/HelpButton'
import { Ellipsis, Move3d, RotateCcw } from 'lucide-react'
import { IDENTITY_TRANSFORM } from '@shared/scene'
import type { Transform, Vec3 } from '@shared/scene'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  IconButton,
  More,
  Section,
  VectorField,
  VectorLockToggle,
} from '@/components/ui'
import type { Vec3Tuple } from '@/components/ui'
import { useSceneStore } from '@/store/scene'
import { applyToEntities, commitEntities, describeEntities, makeGesture, useEntitySlice } from './edit'
import { MovedDuringPlay } from '@/play/edit/inspector'

type TransformKey = keyof Transform

const VERB: Record<TransformKey, string> = { position: 'Move', rotation: 'Rotate', scale: 'Scale' }
const LABEL: Record<TransformKey, string> = { position: 'Position', rotation: 'Rotation', scale: 'Scale' }

/**
 * Applies the axes of `next` that differ from `base` (the value shown when
 * the edit started) to `current`. With one entity this is just `next`; with
 * several, untouched axes keep each entity's own value.
 */
function mergeAxes(current: Vec3, next: readonly number[], base: readonly number[]): Vec3 | null {
  const out: Vec3 = [current[0], current[1], current[2]]
  let changed = false
  for (const i of [0, 1, 2] as const) {
    const v = next[i]!
    if (v !== base[i] && Number.isFinite(v) && v !== out[i]) {
      out[i] = v
      changed = true
    }
  }
  return changed ? out : null
}

const SCALE_LOCK_KEY = 'inspector.scaleLocked'

function readScaleLock(): boolean {
  try {
    return localStorage.getItem(SCALE_LOCK_KEY) === '1'
  } catch {
    return false
  }
}

type Axis = 0 | 1 | 2

const VectorRow = memo(function VectorRow({
  ids,
  field,
  locked,
  onLockedChange,
  axes,
  label,
  hint,
}: {
  ids: readonly string[]
  field: TransformKey
  locked?: boolean
  onLockedChange?: (locked: boolean) => void
  /** Components shown (2D scenes show X and Y, and turn around Z). */
  axes?: readonly Axis[]
  label?: string
  hint?: string
}) {
  const values = useEntitySlice(ids, (e) => e.transform[field])
  const value = values[values.length - 1] ?? IDENTITY_TRANSFORM[field]
  const mixed = useMemo(
    () => [0, 1, 2].map((axis) => values.some((v) => v[axis] !== value[axis])) as [boolean, boolean, boolean],
    [values, value],
  )
  const anyMixed = mixed.some(Boolean)

  // Value shown when the current edit started; decides which axes it touches.
  const base = useRef<readonly number[]>(value)
  const shown = useRef<readonly number[]>(value)
  shown.current = value
  const mixedRef = useRef(mixed)
  mixedRef.current = mixed
  // Axis whose input has focus: a value typed into a mixed axis applies to every
  // entity even when it equals the primary's own value.
  const focusedAxis = useRef<0 | 1 | 2 | null>(null)

  const gesture = useMemo(
    () =>
      makeGesture<readonly number[]>({
        ids,
        label: () => `${VERB[field]} ${describeEntities(ids)}`,
        apply: (doc, next) =>
          applyToEntities(doc, ids, (e) => {
            const merged = mergeAxes(e.transform[field], next, base.current)
            return merged ? { transform: { [field]: merged } } : null
          }),
      }),
    [ids, field],
  )

  return (
    <Field
      label={label ?? LABEL[field]}
      hint={hint}
      accessory={onLockedChange ? <VectorLockToggle locked={!!locked} onLockedChange={onLockedChange} /> : undefined}
    >
      <SliderSource address={{ on: ids.slice(0, 24).map((id) => `object:${id}`), field: `transform.${field}`, label: label ?? LABEL[field] }} choices={transformSliderChoices(ids, field, value, axes, label ?? LABEL[field])}>
      <div
        className="flex min-w-0 flex-1"
        onFocusCapture={(event) => {
          const match = / ([XYZ])$/.exec((event.target as HTMLElement).getAttribute('aria-label') ?? '')
          focusedAxis.current = match ? ('XYZ'.indexOf(match[1]!) as 0 | 1 | 2) : null
        }}
      >
        <VectorField
          value={value}
          mixed={anyMixed ? mixed : false}
          step={field === 'rotation' ? 1 : 0.1}
          scrubStep={field === 'rotation' ? 0.5 : field === 'scale' ? 0.01 : 0.02}
          precision={field === 'rotation' ? 2 : 3}
          unit={field === 'rotation' ? '°' : undefined}
          locked={locked}
          axes={axes}
          labels={axes?.length === 1 && field === 'rotation' && axes[0] === 2 ? ['X', 'Y', '↻'] : undefined}
          axisNames={['X', 'Y', 'Z']}
          aria-label={label ?? LABEL[field]}
          onScrubStart={() => {
            base.current = shown.current
            gesture.begin()
          }}
          onChange={(next: Vec3Tuple) => gesture.live(next)}
          onScrubEnd={(next: Vec3Tuple) => gesture.end(next)}
          onCommit={(next: Vec3Tuple) => {
            const axis = focusedAxis.current
            base.current = shown.current.map((v, i) => (i === axis && mixedRef.current[i] ? Number.NaN : v))
            gesture.commit(next)
          }}
        />
      </div>
      </SliderSource>
    </Field>
  )
})

const XY: readonly Axis[] = [0, 1]
const Z: readonly Axis[] = [2]

/** In a 2D scene: tilt or depth scale set on some selected object (axes the flat view hides). Primitive, so scrubs don't re-render the section. */
function selectTilted(ids: readonly string[]) {
  return (s: { doc: { entities: readonly { id: string; transform: { rotation: readonly number[]; scale: readonly number[] } }[] } | null }) =>
    ids.some((id) => {
      const t = s.doc?.entities.find((e) => e.id === id)?.transform
      return !!t && (t.rotation[0] !== 0 || t.rotation[1] !== 0 || t.scale[2] !== 1)
    })
}

/**
 * Position / rotation (degrees) / scale, editing every selected object. A 2D
 * scene shows what a flat world uses (X and Y, one turn); depth, tilt and
 * depth scale are under More.
 */
export function TransformSection({ ids }: { ids: readonly string[] }) {
  const flat = useSceneStore((s) => s.doc?.mode === '2d')
  const tilted = useSceneStore(useMemo(() => selectTilted(ids), [ids]))
  const [scaleLocked, setScaleLocked] = useState(readScaleLock)
  const onLockedChange = (locked: boolean) => {
    setScaleLocked(locked)
    try {
      localStorage.setItem(SCALE_LOCK_KEY, locked ? '1' : '0')
    } catch {
      /* storage unavailable */
    }
  }

  const reset = (keys: readonly TransformKey[]) => {
    const what = keys.length === 3 ? 'transform' : keys[0]!
    commitEntities(
      () => `Reset ${describeEntities(ids)} ${what}`,
      ids,
      () => ({ transform: Object.fromEntries(keys.map((k) => [k, [...IDENTITY_TRANSFORM[k]]])) }),
    )
  }

  return (
    <Section
      title="Transform"
      icon={Move3d}
      storageKey="inspector.transform"
      help={<HelpButton topic="place.transform" />}
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Transform options" icon={Ellipsis} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem icon={RotateCcw} onSelect={() => reset(['position'])}>
              Reset position
            </DropdownMenuItem>
            <DropdownMenuItem inset onSelect={() => reset(['rotation'])}>
              Reset rotation
            </DropdownMenuItem>
            <DropdownMenuItem inset onSelect={() => reset(['scale'])}>
              Reset scale
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem inset onSelect={() => reset(['position', 'rotation', 'scale'])}>
              Reset transform
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      {flat ? (
        <>
          <VectorRow ids={ids} field="position" axes={XY} />
          <VectorRow ids={ids} field="rotation" axes={Z} hint="Turn, in degrees" />
          <VectorRow ids={ids} field="scale" axes={XY} locked={scaleLocked} onLockedChange={onLockedChange} />
          <More id="inspector.transform2d" changed={tilted}>
            <VectorRow ids={ids} field="position" axes={Z} label="Depth" hint="Z: nearer the camera is drawn in front (see also Draw order)" />
            <VectorRow ids={ids} field="rotation" axes={XY} label="Tilt" hint="Turning around X and Y, out of the flat view" />
            <VectorRow ids={ids} field="scale" axes={Z} label="Depth scale" hint="Scale along Z" />
          </More>
        </>
      ) : (
        <>
          <VectorRow ids={ids} field="position" />
          <VectorRow ids={ids} field="rotation" />
          <VectorRow ids={ids} field="scale" locked={scaleLocked} onLockedChange={onLockedChange} />
        </>
      )}
      {/* The paused game: it is somewhere else in the game than where it starts (Start here). */}
      <MovedDuringPlay ids={ids} />
    </Section>
  )
}
