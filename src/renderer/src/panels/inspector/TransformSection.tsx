import { memo, useMemo, useRef, useState } from 'react'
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
  Section,
  VectorField,
  VectorLockToggle,
} from '@/components/ui'
import type { Vec3Tuple } from '@/components/ui'
import { applyToEntities, commitEntities, describeEntities, makeGesture, useEntitySlice } from './edit'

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

const VectorRow = memo(function VectorRow({
  ids,
  field,
  locked,
  onLockedChange,
}: {
  ids: readonly string[]
  field: TransformKey
  locked?: boolean
  onLockedChange?: (locked: boolean) => void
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
      label={LABEL[field]}
      accessory={onLockedChange ? <VectorLockToggle locked={!!locked} onLockedChange={onLockedChange} /> : undefined}
    >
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
          aria-label={LABEL[field]}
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
    </Field>
  )
})

/** Position / rotation (degrees) / scale, editing every selected entity. */
export function TransformSection({ ids }: { ids: readonly string[] }) {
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
      <VectorRow ids={ids} field="position" />
      <VectorRow ids={ids} field="rotation" />
      <VectorRow ids={ids} field="scale" locked={scaleLocked} onLockedChange={onLockedChange} />
    </Section>
  )
}
