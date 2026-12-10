/**
 * Layers of a material, like layers in a drawing app: a short list (top
 * layer first) with a picture, a name, where it shows in plain words and
 * how much, plus the base at the bottom. "Add layer" offers ready recipes
 * (moss on top, dirt in crevices, puddles, paint by hand...). Clicking a
 * layer opens it: what it is made of, where it shows (chips), how much;
 * exact numbers are under its More. Hide, move and remove are on the row.
 *
 * Changing a built-in material makes the object's own copy first
 * (material-edit.ts); material files change in place.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronRight, Copy, Droplets, Ellipsis, Eye, EyeOff, FileJson, Layers, Paintbrush, Plus, Trash } from 'lucide-react'
import type { MaterialFields } from '@shared/material'
import { describeWhere, layerId, LAYER_DEFAULTS, MAX_SURFACE_LAYERS, normalizeRule, RULE_HINTS, RULE_LABELS, type SurfaceLayer, type SurfaceRule, type SurfaceRuleInput, type SurfaceRuleKind } from '@shared/surface/layers'
import { Button, ColorField, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Field, IconButton, More, NumberField, Slider, Switch, Tooltip, Collapse } from '@/components/ui'
import { cn } from '@/lib/cn'
import { MaterialField } from '@/panels/inspector/MaterialField'
import { refSwatch } from './swatches'
import { previewMaterialFields, saveMaterialFields, useMaterialFields, type EditableMaterial } from './material-edit'
import { SliderSource, type SettingAddress } from '@/sliders/MakeSlider'
import { startPainting } from './paint-mode'

interface Recipe {
  label: string
  layer: SurfaceLayer
}

const RECIPES: Recipe[] = [
  { label: 'Moss on top', layer: { name: 'Moss', material: 'builtin:moss', where: ['top'], amount: 0.6 } },
  { label: 'Snow on top', layer: { name: 'Snow', material: 'builtin:snow', where: ['top'], amount: 0.7, depth: 0.85 } },
  { label: 'Dirt in crevices', layer: { name: 'Dirt', material: 'builtin:dirt', where: ['crevices'], amount: 0.6, depth: 0.9 } },
  { label: 'Grime on edges', layer: { name: 'Grime', material: 'builtin:dirt', where: ['edges'], amount: 0.5, color: '#6b5a4a' } },
  { label: 'Rust in patches', layer: { name: 'Rust', material: 'builtin:rust', where: [{ on: 'patches', size: 1 }], amount: 0.6 } },
  { label: 'Leaves in patches', layer: { name: 'Leaves', material: 'builtin:leaves', where: [{ on: 'patches', size: 2.5 }], amount: 0.6 } },
  { label: 'Puddles', layer: { name: 'Puddles', wetness: 1, where: ['crevices'], amount: 0.6, depth: 1 } },
  { label: 'Wet all over', layer: { name: 'Wet', wetness: 0.6, amount: 1, depth: 0 } },
]

function paintChannelFree(layers: SurfaceLayer[]): number {
  const used = new Set<number>()
  for (const l of layers) for (const r of l.where ?? []) {
    const n = normalizeRule(r)
    if (n.on === 'painted') used.add(n.channel)
  }
  for (let c = 0; c < 4; c++) if (!used.has(c)) return c
  return 0
}

function LayerThumb({ layer, className }: { layer: SurfaceLayer; className?: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const ref = layer.material
  useEffect(() => {
    if (!ref) return
    const id = window.setTimeout(() => setUrl(refSwatch(ref, 48)), 0)
    return () => window.clearTimeout(id)
  }, [ref])
  const base = cn('flex shrink-0 items-center justify-center rounded-sm border border-line bg-raised bg-cover bg-center text-fg-subtle', className)
  if (!ref) return <span aria-hidden className={cn(base, 'bg-[#2a4a5e] text-[#a8d4f0]')}><Droplets size={12} strokeWidth={1.75} /></span>
  if (url) return <span aria-hidden className={base} style={{ backgroundImage: `url(${url})` }} />
  return <span aria-hidden className={base}><FileJson size={12} strokeWidth={1.75} /></span>
}

function layerName(layer: SurfaceLayer, index: number): string {
  if (layer.name) return layer.name
  if (!layer.material) return 'Wet'
  const m = layer.material.replace(/^builtin:/, '').replace(/^.*\//, '').replace(/\.material\.json$|\.[a-z]+$/i, '')
  return m ? m.charAt(0).toUpperCase() + m.slice(1) : `Layer ${index + 1}`
}

/** The rule kinds offered as chips, in reading order. */
const CHIP_KINDS: SurfaceRuleKind[] = ['top', 'crevices', 'edges', 'patches', 'painted', 'slope', 'height', 'bottom']

function hasRule(layer: SurfaceLayer, kind: SurfaceRuleKind): boolean {
  return (layer.where ?? []).some((r) => normalizeRule(r).on === kind)
}

function ruleOf<K extends SurfaceRuleKind>(layer: SurfaceLayer, kind: K): Extract<SurfaceRule, { on: K }> | null {
  const r = (layer.where ?? []).find((x) => normalizeRule(x).on === kind)
  return r ? (normalizeRule(r) as Extract<SurfaceRule, { on: K }>) : null
}

/** Replaces one rule's fields (keeps the others). */
function withRule(layer: SurfaceLayer, kind: SurfaceRuleKind, patch: Record<string, unknown> | null): SurfaceLayer {
  const where = (layer.where ?? []).filter((r) => normalizeRule(r).on !== kind) as SurfaceRuleInput[]
  if (patch) {
    const existing = (layer.where ?? []).find((r) => normalizeRule(r).on === kind)
    const base = existing && typeof existing === 'object' ? existing : { on: kind }
    const merged = { ...base, ...patch } as SurfaceRuleInput
    const at = (layer.where ?? []).findIndex((r) => normalizeRule(r).on === kind)
    if (at >= 0) where.splice(at, 0, merged)
    else where.push(merged)
  }
  return { ...layer, where }
}

/** A slider can drive a value written in a material file (built-ins have no file to write). */
function fileAddress(file: string | null, field: string, label: string, present: boolean, range = true): SettingAddress | null {
  if (!file || !present) return null
  return { on: [`material:${file}`], field, label, ...(range ? { min: 0, max: 1 } : {}) }
}

function LayerEditor({ layer, layers, file, onChange, onPaint }: { layer: SurfaceLayer; layers: SurfaceLayer[]; file: string | null; onChange: (next: SurfaceLayer, commit: boolean) => void; onPaint: (channel: number) => void }) {
  const amount = layer.amount ?? LAYER_DEFAULTS.amount
  const name = layer.name ?? 'Layer'
  const at = (field: 'amount' | 'wetness' | 'color', label: string) => fileAddress(file, `layers.${layer.id}.${field}`, `${name} ${label}`, !!layer.id && layer[field] !== undefined, field !== 'color')
  const set = (patch: Partial<SurfaceLayer>, commit = true) => onChange({ ...layer, ...patch }, commit)
  const toggle = (kind: SurfaceRuleKind) => {
    if (hasRule(layer, kind)) onChange(withRule(layer, kind, null), true)
    else onChange(withRule(layer, kind, kind === 'painted' ? { channel: paintChannelFree(layers) } : kind === 'slope' ? { min: 30 } : kind === 'height' ? { below: 1 } : {}), true)
  }
  const slope = ruleOf(layer, 'slope')
  const height = ruleOf(layer, 'height')
  const patches = ruleOf(layer, 'patches')
  const painted = ruleOf(layer, 'painted')
  return (
    <div className="flex flex-col gap-1.5 border-l-2 border-accent/40 pt-1 pb-2 pl-2">
      <Field label="Made of">
        <MaterialField
          value={layer.material}
          mixed={false}
          color="#4a7a9a"
          noneLabel="Water (wet only)"
          onChange={(ref) => set(ref ? { material: ref, wetness: undefined } : { material: undefined, wetness: layer.wetness ?? 1 })}
        />
      </Field>
      <Field label="Where" alignTop>
        <div className="flex flex-1 flex-wrap gap-1" role="group" aria-label="Where the layer shows">
          {CHIP_KINDS.map((kind) => {
            const on = hasRule(layer, kind)
            return (
              <Tooltip key={kind} content={RULE_HINTS[kind]} side="top">
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(kind)}
                  className={cn('h-5 rounded-full border px-2 text-2xs', on ? 'border-accent bg-accent-soft text-fg' : 'border-line text-fg-muted hover:border-line-strong hover:text-fg')}
                >
                  {RULE_LABELS[kind]}
                </button>
              </Tooltip>
            )
          })}
        </div>
      </Field>
      {painted ? (
        <Field label="Paint">
          <Button size="sm" variant="secondary" icon={Paintbrush} onClick={() => onPaint(painted.channel)}>
            Paint on the object
          </Button>
        </Field>
      ) : null}
      <Field label="Amount">
        <SliderSource address={at('amount', 'amount')}>
          <Slider value={amount} min={0} max={1} step={0.01} withInput className="flex-1" aria-label="Layer amount" onChange={(v) => set({ amount: v }, false)} onChangeEnd={(v) => set({ amount: v })} onCommit={(v) => set({ amount: v })} />
        </SliderSource>
      </Field>
      <More id="surfaces.layer" changed={layer.blend !== undefined || layer.depth !== undefined || layer.breakup !== undefined || !!layer.color || !!layer.tileSize}>
        <Field label="Soft edge" hint="0 crisp, 1 very soft">
          <Slider value={layer.blend ?? LAYER_DEFAULTS.blend} min={0} max={1} step={0.01} withInput className="flex-1" aria-label="Soft edge" onChange={(v) => set({ blend: v }, false)} onChangeEnd={(v) => set({ blend: v })} onCommit={(v) => set({ blend: v })} />
        </Field>
        <Field label="Into cracks" hint="How much it fills the low parts first instead of fading evenly">
          <Slider value={layer.depth ?? LAYER_DEFAULTS.depth} min={0} max={1} step={0.01} withInput className="flex-1" aria-label="Into cracks" onChange={(v) => set({ depth: v }, false)} onChangeEnd={(v) => set({ depth: v })} onCommit={(v) => set({ depth: v })} />
        </Field>
        <Field label="Ragged" hint="A broken, natural edge">
          <Slider value={layer.breakup ?? LAYER_DEFAULTS.breakup} min={0} max={1} step={0.01} withInput className="flex-1" aria-label="Ragged edge" onChange={(v) => set({ breakup: v }, false)} onChangeEnd={(v) => set({ breakup: v })} onCommit={(v) => set({ breakup: v })} />
        </Field>
        {layer.material ? (
          <Field label="Tint">
            <SliderSource address={at('color', 'tint')} color>
              <ColorField value={layer.color ?? '#ffffff'} aria-label="Layer tint" className="flex-1" onChange={() => {}} onChangeEnd={(c) => set({ color: c })} onCommit={(c) => set({ color: c })} />
            </SliderSource>
          </Field>
        ) : (
          <Field label="Wet">
            <SliderSource address={at('wetness', 'wetness')}>
              <Slider value={layer.wetness ?? 1} min={0} max={1} step={0.01} withInput className="flex-1" aria-label="Wetness" onChange={(v) => set({ wetness: v }, false)} onChangeEnd={(v) => set({ wetness: v })} onCommit={(v) => set({ wetness: v })} />
            </SliderSource>
          </Field>
        )}
        {layer.material ? (
          <Field label="Tile size" hint="Meters covered by one repeat of the layer's pictures">
            <NumberField value={layer.tileSize?.[0] ?? 2} min={0.05} step={0.25} precision={2} unit=" m" aria-label="Layer tile size" className="flex-1" onCommit={(v) => set({ tileSize: [v, v] })} onScrubEnd={(v) => set({ tileSize: [v, v] })} />
          </Field>
        ) : null}
        {patches ? (
          <Field label="Patch size" hint="Meters across a patch">
            <NumberField value={patches.size} min={0.05} step={0.25} precision={2} unit=" m" aria-label="Patch size" className="flex-1" onCommit={(v) => onChange(withRule(layer, 'patches', { size: v }), true)} onScrubEnd={(v) => onChange(withRule(layer, 'patches', { size: v }), true)} />
          </Field>
        ) : null}
        {slope ? (
          <Field label="Slope" hint="Between these angles (0 flat, 90 a wall)">
            <div className="flex flex-1 gap-1">
              <NumberField value={slope.min} min={0} max={180} step={1} precision={0} unit="°" aria-label="Slope from" className="flex-1" onCommit={(v) => onChange(withRule(layer, 'slope', { min: v }), true)} />
              <NumberField value={slope.max} min={0} max={180} step={1} precision={0} unit="°" aria-label="Slope to" className="flex-1" onCommit={(v) => onChange(withRule(layer, 'slope', { max: v }), true)} />
            </div>
          </Field>
        ) : null}
        {height ? (
          <Field label="Height" hint="Above and below these world heights (meters); leave one empty">
            <div className="flex flex-1 gap-1">
              <NumberField value={height.above ?? -1000} step={0.1} precision={2} unit=" m" aria-label="Above" className="flex-1" onCommit={(v) => onChange(withRule(layer, 'height', { above: v <= -1000 ? undefined : v }), true)} />
              <NumberField value={height.below ?? 1000} step={0.1} precision={2} unit=" m" aria-label="Below" className="flex-1" onCommit={(v) => onChange(withRule(layer, 'height', { below: v >= 1000 ? undefined : v }), true)} />
            </div>
          </Field>
        ) : null}
        {(layer.where ?? []).length ? (
          <Field label="Opposite" hint="Show everywhere except where the rules say">
            <Switch
              checked={(layer.where ?? []).every((r) => normalizeRule(r).not)}
              onCheckedChange={(on) => onChange({ ...layer, where: (layer.where ?? []).map((r) => ({ ...(typeof r === 'string' ? { on: r } : r), not: on || undefined }) as SurfaceRuleInput) }, true)}
              aria-label="Opposite"
            />
          </Field>
        ) : null}
      </More>
    </div>
  )
}

function BaseEditor({ fields, file, onChange }: { fields: MaterialFields; file: string | null; onChange: (next: MaterialFields, commit: boolean) => void }) {
  const set = (patch: Partial<MaterialFields>, commit = true) => onChange({ ...fields, ...patch }, commit)
  return (
    <div className="flex flex-col gap-1.5 border-l-2 border-accent/40 pt-1 pb-2 pl-2">
      <Field label="Tint">
        <SliderSource address={fileAddress(file, 'color', 'Base tint', fields.color !== undefined, false)} color>
          <ColorField value={fields.color ?? '#ffffff'} aria-label="Base tint" className="flex-1" onChange={() => {}} onChangeEnd={(c) => set({ color: c })} onCommit={(c) => set({ color: c })} />
        </SliderSource>
      </Field>
      <Field label="Roughness" hint="0 glossy, 1 matte">
        <Slider value={fields.roughness ?? 0.8} min={0} max={1} step={0.01} withInput className="flex-1" aria-label="Base roughness" onChange={(v) => set({ roughness: v }, false)} onChangeEnd={(v) => set({ roughness: v })} onCommit={(v) => set({ roughness: v })} />
      </Field>
      <More id="surfaces.base" changed={fields.detail !== undefined || fields.variation !== undefined || fields.noRepeat !== undefined || fields.metalness !== undefined || !!fields.tileSize}>
        <Field label="Close-up grain" hint="Fine detail that appears near the camera">
          <Slider value={fields.detail ?? 0} min={0} max={1} step={0.01} withInput className="flex-1" aria-label="Close-up grain" onChange={(v) => set({ detail: v }, false)} onChangeEnd={(v) => set({ detail: v })} onCommit={(v) => set({ detail: v })} />
        </Field>
        <Field label="Variation" hint="Large, slow changes in color across big surfaces">
          <Slider value={fields.variation ?? 0} min={0} max={1} step={0.01} withInput className="flex-1" aria-label="Variation" onChange={(v) => set({ variation: v }, false)} onChangeEnd={(v) => set({ variation: v })} onCommit={(v) => set({ variation: v })} />
        </Field>
        <Field label="Hide repeats" hint="Shifts each repeat a little so the pattern does not show">
          <Switch checked={!!fields.noRepeat} onCheckedChange={(on) => set({ noRepeat: on })} aria-label="Hide repeats" />
        </Field>
        <Field label="Metalness">
          <Slider value={fields.metalness ?? 0} min={0} max={1} step={0.01} withInput className="flex-1" aria-label="Base metalness" onChange={(v) => set({ metalness: v }, false)} onChangeEnd={(v) => set({ metalness: v })} onCommit={(v) => set({ metalness: v })} />
        </Field>
        <Field label="Tile size" hint="Meters covered by one repeat of the pictures">
          <NumberField value={fields.tileSize?.[0] ?? 2} min={0.05} step={0.25} precision={2} unit=" m" aria-label="Tile size" className="flex-1" onCommit={(v) => set({ tileSize: [v, v] })} onScrubEnd={(v) => set({ tileSize: [v, v] })} />
        </Field>
      </More>
    </div>
  )
}

/** The layers of the material `ref` used by one object. `retarget` switches the object to a new material file. */
export const LayersList = memo(function LayersList({ material: materialRef, entityId, retarget }: { material: string; entityId: string; retarget: (path: string) => void }) {
  const current = useMaterialFields(materialRef)
  const [draft, setDraft] = useState<MaterialFields | null>(null)
  const [open, setOpen] = useState<number | 'base' | null>(null)
  // A new version from disk (or another object) replaces the draft, except the echo of a drag's own live writes.
  const dragging = useRef(false)
  useEffect(() => {
    if (!dragging.current) setDraft(null)
  }, [current.fields])
  const fields = draft ?? current.fields
  const layers = useMemo(() => (fields?.layers ?? []) as SurfaceLayer[], [fields])
  if (current.error) return <p className="px-0.5 text-xs text-warning">{current.error}</p>
  if (!fields) return null

  const save = (next: MaterialFields, commit: boolean) => {
    setDraft(next)
    dragging.current = !commit
    if (commit) void saveMaterialFields(materialRef, current as EditableMaterial, next, retarget)
    else previewMaterialFields(current as EditableMaterial, next)
  }
  const setLayers = (next: SurfaceLayer[], commit = true) => save({ ...fields, layers: next.length ? next : undefined }, commit)
  const add = (layer: SurfaceLayer) => {
    if (layers.length >= MAX_SURFACE_LAYERS) return
    setLayers([...layers, { id: layerId(layer.name ?? 'layer', layers.map((l) => l.id)), ...layer }])
    setOpen(layers.length)
  }
  // Top layer first, like a drawing app.
  const order = layers.map((_, i) => i).reverse()

  return (
    <div className="flex flex-col gap-0.5 pt-0.5" data-testid="surface-layers">
      <div className="flex items-center gap-2">
        <span className="w-[var(--field-label-width,80px)] shrink-0 text-xs text-fg-muted">Layers</span>
        <span className="min-w-0 flex-1 truncate text-2xs text-fg-subtle">{layers.length ? `${layers.length} on top of the base` : 'Moss, dirt, snow, water…'}</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Add layer" icon={Plus} disabled={layers.length >= MAX_SURFACE_LAYERS} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {RECIPES.map((recipe) => (
              <DropdownMenuItem key={recipe.label} icon={recipe.layer.material ? Layers : Droplets} onSelect={() => add(structuredClone(recipe.layer))}>
                {recipe.label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem icon={Paintbrush} onSelect={() => add({ name: 'Painted moss', material: 'builtin:moss', where: [{ on: 'painted', channel: paintChannelFree(layers) }], amount: 1, depth: 0.5 })}>
              Paint it on by hand
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {order.map((index) => {
        const layer = layers[index]!
        const expanded = open === index
        const replace = (next: SurfaceLayer, commit: boolean) => setLayers(layers.map((l, i) => (i === index ? next : l)), commit)
        const move = (to: number) => {
          const next = layers.slice()
          const [item] = next.splice(index, 1)
          next.splice(to, 0, item!)
          setLayers(next)
          setOpen(to)
        }
        return (
          <div key={index} className="flex flex-col">
            <div className={cn('group flex h-8 items-center gap-2 rounded-md px-1', expanded ? 'bg-raised' : 'hover:bg-raised', layer.hidden && 'opacity-50')}>
              <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : index)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                <ChevronRight size={12} strokeWidth={2} aria-hidden className={cn('shrink-0 text-fg-subtle transition-transform', expanded && 'rotate-90')} />
                <LayerThumb layer={layer} className="size-6" />
                <span className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span className="truncate text-sm text-fg">{layerName(layer, index)}</span>
                  <span className="truncate text-2xs text-fg-subtle">{describeWhere(layer.where)} · {Math.round((layer.amount ?? LAYER_DEFAULTS.amount) * 100)}%</span>
                </span>
              </button>
              <span className={cn('flex items-center gap-0.5 transition-opacity duration-100 focus-within:opacity-100 group-hover:opacity-100 has-[[data-state=open]]:opacity-100', !layer.hidden && !expanded && 'opacity-0')}>
              <IconButton label={layer.hidden ? 'Show layer' : 'Hide layer'} icon={layer.hidden ? EyeOff : Eye} onClick={() => replace({ ...layer, hidden: layer.hidden ? undefined : true }, true)} />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton label={`${layerName(layer, index)} options`} icon={Ellipsis} />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem icon={ArrowUp} disabled={index === layers.length - 1} onSelect={() => move(index + 1)}>
                    Move up
                  </DropdownMenuItem>
                  <DropdownMenuItem icon={ArrowDown} disabled={index === 0} onSelect={() => move(index - 1)}>
                    Move down
                  </DropdownMenuItem>
                  <DropdownMenuItem icon={Copy} disabled={layers.length >= MAX_SURFACE_LAYERS} onSelect={() => setLayers([...layers.slice(0, index + 1), { ...structuredClone(layer), id: layerId(layer.name ?? 'layer', layers.map((l) => l.id)) }, ...layers.slice(index + 1)])}>
                    Duplicate
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem icon={Trash} danger onSelect={() => setLayers(layers.filter((_, i) => i !== index))}>
                    Remove layer
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              </span>
            </div>
            <Collapse open={expanded}>
              <LayerEditor layer={layer} layers={layers} file={current.file} onChange={replace} onPaint={(channel) => startPainting(entityId, channel)} />
            </Collapse>
          </div>
        )
      })}
      <div className={cn('flex h-7 items-center gap-2 rounded-md px-1', open === 'base' ? 'bg-raised' : 'hover:bg-raised')}>
        <button type="button" aria-expanded={open === 'base'} onClick={() => setOpen(open === 'base' ? null : 'base')} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <ChevronRight size={12} strokeWidth={2} aria-hidden className={cn('shrink-0 text-fg-subtle transition-transform', open === 'base' && 'rotate-90')} />
          <span className="truncate text-sm text-fg-muted">Base</span>
          <span className="min-w-0 flex-1 truncate text-2xs text-fg-subtle">{fields.base ? fields.base.charAt(0).toUpperCase() + fields.base.slice(1) : fields.map ? 'Image' : 'Color'}</span>
        </button>
      </div>
      <Collapse open={open === 'base'}>
        <BaseEditor fields={fields} file={current.file} onChange={save} />
      </Collapse>
    </div>
  )
})
