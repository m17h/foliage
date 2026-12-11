/**
 * The pixel-art screen's Gear section (docs/design/2026-12-10-baked-gear.md):
 * the slots that show on characters, each with the items it takes (pick one to
 * wear it in the preview), the picked item's fit on the 3D skeleton in plain
 * numbers (saved in the model's sidecar `gear`, one undo step each, the item's
 * layer re-baked in the background), its bake state, every animation and
 * facing at once, and "Ask AI about this".
 */
import { useEffect, useMemo, useState } from 'react'
import { Eye, RotateCcw, Shirt, Sparkles } from 'lucide-react'
import { parseSidecar, sidecarText } from '@shared/motion'
import { readModelGear, type ModelGearFit, type ModelGearMount, type Vec3 } from '@shared/gear/model'
import { rowTitle, splitItemRef, type InventoryKind } from '@shared/game-data/format'
import type { PreparedBake } from '@/bake/engine'
import { bakeController } from '@/bake/controller'
import { mountFor } from '@/bake/gear-bake'
import { describeDressed, dressedSequences } from '@/bake/gear-view'
import { contactSheet, pictureDataUrl } from '@/bake/previews'
import { Badge, Button, Dialog, DialogContent, Field, NumberField, Section, Select, Spinner, Tooltip, VectorField, toast } from '@/components/ui'
import { inventoryEntries, tablesById, useGameData } from '@/game-data/store'
import { gearSlots, slotItems } from '@/panels/character/gear/model'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { shellStore } from '@/shell/shell-store'
import type { GearLayerStatus } from '@/store/bake'

const NOTHING = '__nothing__'

export interface GearSectionProps {
  prepared: PreparedBake | null
  recipePath: string | null
  modelPath: string
  /** Slot -> item shown in the preview. */
  wearing: Record<string, string>
  onWear(next: Record<string, string>): void
  /** The model's sidecar text (null: none yet), and a change to it (one undo step). */
  sidecar: string | null
  onSidecar(next: string, label: string): void
  layers: readonly GearLayerStatus[]
}

/** The sidecar with one item's fit in a slot (the guessed place is written too, so the fit has a bone). */
export function withFit(text: string | null, slot: string, item: string, mount: ModelGearMount, fit: ModelGearFit | null): string {
  const parsed = parseSidecar(text ?? '{}')
  // A sidecar that can't be read is never replaced (it may hold the model's animation libraries).
  if (!parsed.ok) throw new Error(`The model's motion file can't be read (${parsed.error}); fix it first.`)
  const sidecar = parsed.sidecar
  const gear = { ...(sidecar.gear ?? {}) } as Record<string, Record<string, unknown>>
  const own: Record<string, unknown> = gear[slot] && typeof gear[slot] === 'object' ? { ...gear[slot] } : { bone: mount.bone.length === 1 ? mount.bone[0] : mount.bone, ...(mount.at ? { at: mount.at } : {}), ...(mount.rot ? { rot: mount.rot } : {}), ...(mount.scale ? { scale: mount.scale } : {}) }
  const fits = { ...((own.fits as Record<string, unknown> | undefined) ?? {}) }
  if (fit && (fit.at || fit.rot || fit.scale !== undefined)) fits[item] = fit
  else delete fits[item]
  if (Object.keys(fits).length) own.fits = fits
  else delete own.fits
  gear[slot] = own
  return sidecarText({ ...sidecar, gear })
}

const cm = (v: Vec3 | undefined): Vec3 => (v ? [Math.round(v[0] * 1000) / 10, Math.round(v[1] * 1000) / 10, Math.round(v[2] * 1000) / 10] : [0, 0, 0])

export function GearSection({ prepared, recipePath, modelPath, wearing, onWear, sidecar, onSidecar, layers }: GearSectionProps) {
  const files = useGameData((s) => s.files)
  const slots = useMemo(() => gearSlots(inventoryEntries(files).map((e) => ({ id: e.id, doc: e.doc as InventoryKind | null })), {}).filter((s) => s.hint), [files])
  const tables = useMemo(() => tablesById(files), [files])
  const [picked, setPicked] = useState<string | null>(null)
  const [seeAll, setSeeAll] = useState(false)
  const slot = slots.find((s) => s.id === picked) ?? slots.find((s) => wearing[s.id]) ?? slots[0] ?? null
  const skinned = prepared?.base.skinned ?? true

  if (!skinned) return null
  const count = Object.values(wearing).filter(Boolean).length
  const title = (
    <>
      Gear {count ? <span className="ml-1 text-2xs font-normal text-fg-subtle tabular">{count} worn</span> : null}
    </>
  )
  if (!slots.length) {
    return (
      <Section title="Gear" storageKey="bake.gear" defaultOpen={false} contentClassName="flex flex-col gap-2 pb-2">
        <p className="text-sm text-fg-muted">Armor, weapons and clothes this character can wear show here once an inventory slot shows on characters.</p>
        <Button size="sm" variant="secondary" icon={Shirt} onClick={() => shellStore.getState().setScreen('data')}>
          Open Data
        </Button>
      </Section>
    )
  }
  return (
    <Section
      title={title}
      storageKey="bake.gear"
      contentClassName="flex flex-col gap-1.5 pb-2"
      actions={
        <Tooltip content="Every animation and facing wearing what is picked">
          <Button size="sm" variant="ghost" icon={Eye} disabled={!prepared || !count} onClick={() => setSeeAll(true)}>
            See all
          </Button>
        </Tooltip>
      }
    >
      {slots.map((s) => {
        const items = slotItems(s, tables)
        const item = wearing[s.id] ?? NOTHING
        const layer = layers.find((l) => l.slot === s.id && l.item === wearing[s.id])
        return (
          <Field key={s.id} label={s.name} hint={`Things in “${s.name}” show on the character (${s.hint})`}>
            <div className="flex min-w-0 flex-1 items-center gap-1" onFocusCapture={() => setPicked(s.id)} onPointerDownCapture={() => setPicked(s.id)}>
              <Select
                value={item}
                aria-label={s.name}
                className="min-w-0 flex-1"
                onValueChange={(v) => {
                  setPicked(s.id)
                  const next = { ...wearing }
                  if (v === NOTHING) delete next[s.id]
                  else next[s.id] = v
                  onWear(next)
                }}
                options={[
                  { value: NOTHING, label: 'Nothing' },
                  ...items.map((i) => {
                    const { table, id } = splitItemRef(i.ref)
                    const row = tables[table]?.rows.find((r) => r.id === id)
                    const model = row && typeof row.wornModel === 'string' && row.wornModel.trim()
                    return { value: i.ref, label: model ? i.name : `${i.name} (no 3D piece)`, disabled: !model }
                  }),
                ]}
              />
              <LayerBadge layer={layer} worn={item !== NOTHING} />
            </div>
          </Field>
        )
      })}
      {slot && wearing[slot.id] && prepared ? <Fit key={`${slot.id}|${wearing[slot.id]}`} prepared={prepared} recipePath={recipePath} modelPath={modelPath} slot={slot.id} hint={slot.hint} item={wearing[slot.id]!} sidecar={sidecar} onSidecar={onSidecar} name={itemName(tables, wearing[slot.id]!)} /> : null}
      <SeeAll open={seeAll} onOpenChange={setSeeAll} prepared={prepared} wearing={wearing} />
    </Section>
  )
}

function itemName(tables: ReturnType<typeof tablesById>, ref: string): string {
  const { table, id } = splitItemRef(ref)
  const t = tables[table]
  const row = t?.rows.find((r) => r.id === id)
  return t && row ? rowTitle(t, row) : ref
}

function LayerBadge({ layer, worn }: { layer: GearLayerStatus | undefined; worn: boolean }) {
  if (!worn) return null
  if (!layer) return <Badge variant="neutral">Not baked</Badge>
  if (layer.state === 'baking') return <Badge variant="neutral">Baking…</Badge>
  if (layer.state === 'waiting') return <Badge variant="neutral">Waiting</Badge>
  if (layer.state === 'error') {
    return (
      <Tooltip content={layer.error ?? 'It could not be baked'}>
        <span>
          <Badge variant="warning">Problem</Badge>
        </span>
      </Tooltip>
    )
  }
  return null
}

/** The picked item's fit on the skeleton: move (cm), turn (degrees), size (%). */
function Fit({ prepared, recipePath, modelPath, slot, hint, item, name, sidecar, onSidecar }: { prepared: PreparedBake; recipePath: string | null; modelPath: string; slot: string; hint: string; item: string; name: string; sidecar: string | null; onSidecar(next: string, label: string): void }) {
  // The place as saved now (the sidecar text is the truth; the loaded model may lag a moment behind).
  const parsed = sidecar ? parseSidecar(sidecar) : null
  const own = parsed?.ok ? readModelGear(parsed.sidecar.gear)[slot] : undefined
  const placed = own ? { mount: own, guessed: false } : mountFor(prepared.base, slot, hint, item)
  if (!placed) return <p className="text-sm text-fg-muted">This slot is set not to show on this character.</p>
  const fit: ModelGearFit = own?.fits?.[item] ?? {}
  const set = (next: ModelGearFit, label: string) => {
    try {
      onSidecar(withFit(sidecar, slot, item, placed.mount, next), label)
    } catch (error) {
      toast.error('The fit could not be saved', { description: error instanceof Error ? error.message : String(error) })
    }
  }
  return (
    <div className="mt-1 flex flex-col gap-1 rounded-md border border-line p-2">
      <div className="flex items-center gap-1.5 text-sm">
        <span className="min-w-0 truncate font-medium text-fg">{name}</span>
        <span className="min-w-0 truncate text-fg-subtle">on {placed.mount.bone.join(', ')}{placed.guessed ? ' (guessed)' : ''}</span>
      </div>
      <Field label="Move" hint="Centimeters along the bone's own axes">
        <VectorField value={cm(fit.at)} step={0.5} unit=" cm" aria-label="Move" onCommit={(v) => set({ ...fit, at: [v[0] / 100, v[1] / 100, v[2] / 100] }, `Move ${name}`)} />
      </Field>
      <Field label="Turn" hint="Degrees around the bone's own axes">
        <VectorField value={fit.rot ?? [0, 0, 0]} step={5} unit="°" aria-label="Turn" onCommit={(v) => set({ ...fit, rot: [v[0], v[1], v[2]] }, `Turn ${name}`)} />
      </Field>
      <Field label="Size">
        <NumberField value={Math.round((fit.scale ?? 1) * 100)} min={10} max={500} step={5} unit="%" onCommit={(v) => set({ ...fit, scale: v / 100 }, `Resize ${name}`)} />
      </Field>
      <div className="flex items-center gap-1 pt-0.5">
        <Button size="sm" variant="ghost" icon={RotateCcw} disabled={!fit.at && !fit.rot && fit.scale === undefined} onClick={() => set({}, `Reset ${name}`)}>
          Reset
        </Button>
        <Button
          size="sm"
          variant="accent"
          icon={Sparkles}
          className="ml-auto"
          onClick={() => draftAgentRequest(`The ${name} (${item}, slot "${slot}") on the pixel art ${recipePath ?? modelPath}, worn model on bone ${placed.mount.bone.join(', ')}: `)}
        >
          Ask AI about this
        </Button>
      </div>
    </div>
  )
}

/** Every animation (rows: facings) wearing what is picked. */
function SeeAll({ open, onOpenChange, prepared, wearing }: { open: boolean; onOpenChange(open: boolean): void; prepared: PreparedBake | null; wearing: Record<string, string> }) {
  const [state, setState] = useState<{ sheets: { animation: string; url: string }[]; notes: string[] } | null>(null)
  useEffect(() => {
    if (!open || !prepared) return
    const signal = { cancelled: false }
    setState(null)
    void dressedSequences(bakeController().engine, prepared, wearing, { signal })
      .then((d) => {
        if (signal.cancelled) return
        const scale = Math.max(2, Math.min(4, Math.floor(900 / (prepared.canvas.width * 12))))
        const sheets = prepared.animations.map((animation) => ({
          animation,
          url: pictureDataUrl(contactSheet(d.sequences.filter((s) => s.animation === animation).map((s) => ({ frames: s.rgba })), prepared.canvas.width, prepared.canvas.height, { scale })),
        }))
        setState({ sheets, notes: describeDressed(d) })
      })
      .catch((error) => {
        if (!signal.cancelled) toast.error('The gear could not be shown', { description: error instanceof Error ? error.message : String(error) })
      })
    return () => {
      signal.cancelled = true
    }
  }, [open, prepared, wearing])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl" title="Every animation and facing" description="Rows are facings; drawings left to right. Real size on top, enlarged below.">
        {!state ? (
          <div className="flex items-center gap-2 py-8 text-sm text-fg-muted">
            <Spinner size={14} /> Drawing every animation…
          </div>
        ) : (
          <div className="flex flex-col gap-4" data-testid="gear-see-all">
            {state.sheets.map((s) => (
              <figure key={s.animation} className="flex flex-col gap-1">
                <figcaption className="text-sm font-medium text-fg">{s.animation}</figcaption>
                <img src={s.url} alt={`${s.animation} wearing the gear`} className="max-w-full self-start [image-rendering:pixelated]" />
              </figure>
            ))}
            <ul className="text-xs text-fg-muted">
              {state.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
