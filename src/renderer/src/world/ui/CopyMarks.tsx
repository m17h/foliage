/**
 * Inspector marks for copies of reusable objects: a quiet bar under the
 * object's name ("Copy of Crate", what it changed, Edit original and the
 * copy's menu) and a small dot on every field where this copy differs from
 * its original, with "Use the original's value" and "Apply to the original".
 */
import { useCallback, useMemo, type ReactNode } from 'react'
import { ArrowUpToLine, Ellipsis, Link2, Link2Off, PencilRuler, RotateCcw, SquareStack, TriangleAlert } from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FieldMarks,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  type FieldMarker,
} from '@/components/ui'
import { splitChangeKey } from '@shared/objects/link'
import { useSceneStore } from '@/store/scene'
import { useObjectLibrary } from '../library'
import { applyToOriginal, copiesOf, copyChanges, copyInfo, editOriginal, originalValue, selectAllCopies, settingLabel, unlinkCopies, revertAllToOriginal, revertToOriginal, type CopyInfo } from '../actions'

/** Inspector labels -> component fields, per section (labels are the sections' own words). */
const LABEL_FIELDS: Record<string, Record<string, string[]>> = {
  transform: { Position: ['position'], Rotation: ['rotation'], Scale: ['scale'] },
  mesh: { Shape: ['shape'], Material: ['material'], Color: ['color'], Metalness: ['metalness'], Roughness: ['roughness'], Shadows: ['castShadow', 'receiveShadow'] },
  light: { Type: ['kind'], Color: ['color'], Intensity: ['intensity'], Range: ['range'], Angle: ['angle'], Shadows: ['castShadow'] },
  camera: { Projection: ['projection'], FOV: ['fov'], Size: ['orthoSize'], 'Pixel art': ['pixelPerfect'], 'Pixels / unit': ['pixelsPerUnit'], 'Clip planes': ['near', 'far'] },
  body: { Motion: ['kind'], Upright: ['lockRotation'], Mass: ['mass'], Gravity: ['gravityScale'], 'Air drag': ['linearDamping'], 'Spin drag': ['angularDamping'] },
  collider: { Shape: ['shape'], Size: ['size'], Diameter: ['size'], Height: ['size'], Trigger: ['trigger'], Offset: ['offset'], Friction: ['friction'], Bounciness: ['bounciness'] },
  model: { Model: ['file'], Animation: ['animation'], Height: ['height'], Autoplay: ['autoplay'], Repeat: ['loop'], Speed: ['speed'], Origin: ['anchor'], Tint: ['color'], Shadows: ['castShadow', 'receiveShadow'], 'In place': ['inPlace'] },
  sprite: { Image: ['image'], Animation: ['animation'], Direction: ['direction'], Frame: ['frame'], Flip: ['flipX', 'flipY'], Autoplay: ['autoplay'], Speed: ['speed'], Tint: ['color'], Opacity: ['opacity'], 'Draw order': ['order'], Lighting: ['lit'], Facing: ['billboard'] },
}

function formatValue(value: unknown): string {
  if (value === undefined || value === null) return 'none'
  if (typeof value === 'number') return String(Math.round(value * 1000) / 1000)
  if (typeof value === 'boolean') return value ? 'on' : 'off'
  if (typeof value === 'string' && value.startsWith('builtin:')) return value.slice(8)
  if (typeof value === 'string') return value.length > 28 ? `${value.slice(0, 27)}…` : value || 'empty'
  if (Array.isArray(value) && value.every((v) => typeof v === 'number')) return value.map((v) => Math.round((v as number) * 100) / 100).join(', ')
  return 'set'
}

/** Settings of one entity that differ from its original: setting -> true. */
function useEntityChanges(id: string | null): { info: CopyInfo | null; settings: Set<string>; removed: string[]; count: number } {
  const doc = useSceneStore((s) => s.doc)
  const version = useObjectLibrary((s) => s.version)
  return useMemo(() => {
    const info = id ? copyInfo(doc, id) : null
    if (!info || !doc) return { info, settings: new Set<string>(), removed: [], count: 0 }
    const all = copyChanges(doc, info.rootId)
    const settings = new Set<string>()
    let count = 0
    for (const key of Object.keys(all?.changes ?? {})) {
      const { part, setting } = splitChangeKey(key)
      count++
      if (part === info.path) settings.add(setting)
    }
    return { info, settings, removed: all?.removed ?? [], count: count + (all?.removed.length ?? 0) }
    // `version`: the original changed.
  }, [doc, id, version]) // eslint-disable-line react-hooks/exhaustive-deps
}

function ChangeDot({ id, setting, info }: { id: string; setting: string; info: CopyInfo }) {
  const original = originalValue(info, setting)
  return (
    <Popover>
      <Tooltip content={`Changed on this copy. The original ${info.name} has ${formatValue(original)}.`}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Changed from the original (${settingLabel(setting)})`}
            data-testid={`copy-change-${setting}`}
            className="group/mark -mr-0.5 flex size-4 shrink-0 items-center justify-center rounded-sm hover:bg-hover"
          >
            <span aria-hidden className="size-1.5 rounded-full bg-info ring-2 ring-info/25 transition-transform group-hover/mark:scale-125" />
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent className="w-64" align="start" side="bottom">
        <p className="text-sm text-fg">This copy changed its {settingLabel(setting)}.</p>
        <p className="mt-0.5 text-xs text-fg-subtle">The original {info.name} has {formatValue(original)}. Other copies keep following the original.</p>
        <div className="mt-2.5 flex flex-col gap-1">
          <Button size="sm" variant="secondary" icon={RotateCcw} fullWidth onClick={() => revertToOriginal(id, setting)}>
            Use the original's value
          </Button>
          <Button size="sm" variant="ghost" icon={ArrowUpToLine} fullWidth onClick={() => void applyToOriginal(id, [setting])}>
            Apply to the original
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** Puts change marks on the fields of the selected copy (one selected object). */
export function CopyFieldMarks({ ids, children }: { ids: readonly string[]; children: ReactNode }) {
  const id = ids.length === 1 ? ids[0]! : null
  const { info, settings } = useEntityChanges(id)
  const marker = useCallback<FieldMarker>(
    (scope, label, field) => {
      if (!info || !id || !scope || !settings.size) return null
      let candidates: string[] = []
      if (scope.startsWith('behaviors.')) {
        if (!field) return null
        candidates = [`${scope}.${field}`, scope]
      } else if (scope === 'transform') {
        const fields = typeof label === 'string' ? LABEL_FIELDS.transform![label] : undefined
        candidates = (fields ?? []).map((f) => `transform.${f}`)
      } else {
        const fields = field ? [field] : typeof label === 'string' ? (LABEL_FIELDS[scope]?.[label] ?? [label.charAt(0).toLowerCase() + label.slice(1).replace(/\s+(\w)/g, (_, c: string) => c.toUpperCase())]) : []
        candidates = [...fields.map((f) => `${scope}.${f}`), scope]
      }
      const hit = candidates.find((c) => settings.has(c))
      return hit ? <ChangeDot id={id} setting={hit} info={info} /> : null
    },
    [info, id, settings],
  )
  if (!info) return <>{children}</>
  return <FieldMarks.Provider value={marker}>{children}</FieldMarks.Provider>
}

/** "Copy of Crate · 2 changes" under the object's name, with Edit original and the copy's menu. */
/** "Copy of Crate" when the object is a copy of a reusable object (its top object), else null. The inspector header's kind line. */
export function useCopyKind(id: string | null): string | null {
  const doc = useSceneStore((s) => s.doc)
  useObjectLibrary((s) => s.version)
  if (!id) return null
  const info = copyInfo(doc, id)
  return info && info.rootId === id ? `Copy of ${info.name}` : null
}

export function CopyBar({ ids }: { ids: readonly string[] }) {
  const id = ids.length === 1 ? ids[0]! : null
  const { info, count } = useEntityChanges(id)
  const doc = useSceneStore((s) => s.doc)
  if (!info || !id || !doc) return null
  const isRoot = info.rootId === id
  const copies = copiesOf(doc, info.file).length
  if (!info.template) {
    return (
      <div className="flex min-h-7 items-center gap-1.5 border-b border-line bg-warning-soft px-3 py-1 text-xs text-warning" data-testid="copy-bar">
        <TriangleAlert size={12} strokeWidth={2} aria-hidden className="shrink-0" />
        <span className="min-w-0 flex-1 truncate" title={info.file}>
          Original not found: {info.file}
        </span>
      </div>
    )
  }
  return (
    <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-line px-3 text-xs text-fg-subtle" data-testid="copy-bar">
      <Link2 size={12} strokeWidth={1.75} aria-hidden className="shrink-0 text-info" />
      <span className="min-w-0 flex-1 truncate" title={info.file}>
        {isRoot ? (
          // The header above already says "Copy of <name>": here, how this copy differs.
          count ? `${count} ${count === 1 ? 'change' : 'changes'} from the original` : 'Same as the original'
        ) : (
          <>
            {'Part of '}
            <button type="button" className="font-medium text-fg hover:underline" onClick={() => void editOriginal(id)} title={`Edit the original (${info.file})`}>
              {info.name}
            </button>
            {count ? <span className="text-fg-subtle">{` · ${count} ${count === 1 ? 'change' : 'changes'}`}</span> : null}
          </>
        )}
      </span>
      <Button size="sm" variant="ghost" icon={PencilRuler} onClick={() => void editOriginal(id)} data-testid="copy-edit-original">
        Edit original
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label="Copy options" icon={Ellipsis} data-testid="copy-menu" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-60">
          <DropdownMenuItem icon={SquareStack} onSelect={selectAllCopies}>
            Select all copies{copies > 1 ? ` (${copies})` : ''}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem icon={RotateCcw} disabled={!count} onSelect={() => revertAllToOriginal(info.rootId)}>
            Use the original for everything
          </DropdownMenuItem>
          <DropdownMenuItem icon={ArrowUpToLine} disabled={!count} onSelect={() => void applyToOriginal(isRoot ? info.rootId : id)}>
            {isRoot ? 'Apply all changes to the original' : 'Apply this part’s changes to the original'}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem icon={Link2Off} disabled={!isRoot} onSelect={() => unlinkCopies([info.rootId])}>
            Unlink (make ordinary objects)
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
