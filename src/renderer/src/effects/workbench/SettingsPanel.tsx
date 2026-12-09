/**
 * The workbench's right column: every setting of the selected part, or of the
 * whole effect. Simple first: a part's common settings on top (how many,
 * lifetime, speed, size, colors, fade, picture...), then named groups that
 * open when needed (How many with its bursts, Where they start, Movement,
 * Look, Colors, Trail, Hits the ground, Starts other parts). The rows come
 * from particle-fields.ts, so a setting added there shows here by itself.
 */
import { useMemo, useRef } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { CornerDownRight, Link2, Plus, Sparkles, Trash2 } from 'lucide-react'
import { partKind, SUB_EVENTS, type EffectDoc, type Emitter, type SubEvent } from '@shared/effects/format'
import { pairToRange, rangeToPair, type EffectRaw } from '@shared/effects/edit'
import { addBurstOps, addChainOps, CHAIN_EVENT_LABELS, chainTargets, MAX_BURSTS, MAX_CHAINS, removeBurstOps, removeChainOps, setBurstOps, setChainOps } from '@shared/effects/parts'
import { Button, Field, ICON_STROKE, IconButton, NumberField, Section, Select, Tooltip } from '@/components/ui'
import { effectGesture } from '../effect-files'
import { EffectViewContext, FieldRowFor } from '../field-controls'
import { useSceneStore } from '@/store/scene'
import { ImpactFields } from '../ImpactFields'
import { GroupPin, RowPin, TargetPin } from './pins'
import { GROUP_TITLES, groupFields, type FieldGroup, type ParticleField } from '../particle-fields'
import { changeWorkbenchFields, workbenchPath, type WorkbenchEffect } from './edit'
import { useWorkbench, workbenchStore } from './store'

const PART_GROUPS: readonly FieldGroup[] = ['start', 'motion', 'look', 'color', 'trail', 'ground']
const EFFECT_GROUPS: readonly FieldGroup[] = ['effect', 'light', 'pixel', 'plane']

const panelStyle = { '--field-label-width': '100px' } as CSSProperties
const NO_IDS: string[] = []

/** A setting's row with its pin (takes and Claude leave a pinned setting as it is). */
function Row({ effect, field, doc, emitter }: { effect: WorkbenchEffect; field: ParticleField; doc: EffectDoc; emitter: Emitter }) {
  return <FieldRowFor resolve={workbenchPath} effect={effect.ref} field={field} doc={doc} emitter={emitter} accessory={<RowPin raw={effect.raw} field={field} emitter={emitter} />} />
}

export function SettingsPanel({ effect }: { effect: WorkbenchEffect }) {
  const doc = effect.doc!
  const part = useWorkbench((s) => s.part)
  const emitter = part ? doc.emitters.find((e) => e.name === part) : undefined
  // As the stage shows it: 2D pixel art (from the side unless the scene is top-down) or 3D.
  const mode = useSceneStore((s) => s.doc?.mode)
  const gravity = useSceneStore((s) => s.doc?.gravity)
  const chosen = useWorkbench((s) => s.view)
  const pixel = (chosen ?? (mode === '2d' ? 'pixel' : '3d')) === 'pixel'
  const topDown = mode === '2d' && !!gravity && Math.hypot(...gravity) < 1e-6
  const view = useMemo(() => ({ pixel, side2d: pixel && !topDown }), [pixel, topDown])
  return (
    <aside aria-label="Settings" className="flex w-[352px] shrink-0 flex-col border-l border-line bg-panel" style={panelStyle} data-testid="workbench-settings">
      <EffectViewContext.Provider value={view}>{emitter ? <PartSettings key={emitter.name} effect={effect} doc={doc} emitter={emitter} /> : <EffectSettings effect={effect} doc={doc} />}</EffectViewContext.Provider>
    </aside>
  )
}

function Header({ icon, title, line, swatch }: { icon?: typeof Sparkles; title: string; line?: ReactNode; swatch?: string }) {
  const Icon = icon
  return (
    <div className="flex min-h-12 shrink-0 items-center gap-2 border-b border-line px-3 py-2">
      {swatch ? <span aria-hidden className="size-4 shrink-0 rounded-sm border border-black/30" style={{ background: swatch }} /> : Icon ? <Icon size={16} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-accent" /> : null}
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-md font-semibold text-fg">{title}</h3>
        {line ? <div className="truncate text-xs text-fg-subtle">{line}</div> : null}
      </div>
    </div>
  )
}

function EffectSettings({ effect, doc }: { effect: WorkbenchEffect; doc: EffectDoc }) {
  const first = doc.emitters[0]!
  const ids = useWorkbench((s) => s.target?.ids ?? NO_IDS)
  const impact = doc.impact
  const impactOn = !!impact && (impact.shake > 0 || (impact.flash?.strength ?? 0) > 0 || impact.hitStop > 0)
  // Impact (shake, flash, freeze) comes right after the effect's own settings: how it hits in the game.
  const impactSection = (
    <Section key="impact" title="Impact" storageKey="workbench.impact" defaultOpen={impactOn}>
      <p className="pb-1 text-xs text-fg-subtle">How it hits when it plays in the game. The stage shows it when the effect starts{impact?.when === 'bursts' ? ' and bursts' : ''}.</p>
      <ImpactFields ids={ids} effect={effect.ref} doc={doc} resolve={workbenchPath} heading={false} />
    </Section>
  )
  return (
    <>
      <Header icon={Sparkles} title="The whole effect" line={`${doc.emitters.length} part${doc.emitters.length === 1 ? '' : 's'} · ${doc.loop ? `repeats every ${doc.duration} s` : `plays once over ${doc.duration} s`}`} />
      <div className="min-h-0 flex-1 overflow-y-auto pb-6">
        {EFFECT_GROUPS.map((group) => {
          const fields = groupFields(doc, first, group)
          return [
            <Section key={group} title={GROUP_TITLES[group]} storageKey={`workbench.${group}`} actions={<GroupPin raw={effect.raw} title={GROUP_TITLES[group]} fields={fields} emitter={first} />}>
              {fields.map((f) => (
                <Row key={f.id} effect={effect} field={f} doc={doc} emitter={first} />
              ))}
            </Section>,
            group === 'effect' ? impactSection : null,
          ]
        })}
      </div>
    </>
  )
}

/** What a bending part shows as its swatch (it draws no color of its own). */
const BEND_SWATCH = 'repeating-conic-gradient(#9aa1ad 0% 25%, #4a505c 0% 50%) 50% / 6px 6px'

const swatchOf = (e: Emitter): string => {
  // A bend draws no color: a small checker it would bend.
  if (e.distort) return BEND_SWATCH
  const c = e.color
  if (typeof c === 'string') return c
  const list = (c as unknown[]).map((v) => (Array.isArray(v) ? (v[1] as string) : (v as string)))
  return list.length === 1 ? list[0]! : `linear-gradient(90deg, ${list.join(', ')})`
}

const num = (v: number) => String(Math.round(v * 100) / 100)
const range = (r: number | readonly [number, number]) => (typeof r === 'number' ? num(r) : r[0] === r[1] ? num(r[0]) : `${num(r[0])}–${num(r[1])}`)

/** What a part does, in a line: "30 a second · lives 0.55–0.95 s". */
function partSummary(e: Emitter): string {
  if (e.ribbon) return `a trail of its path · ${num(e.ribbon.length)} s long${e.ribbon.minSpeed > 0 ? ` · from ${num(e.ribbon.minSpeed)} m/s` : ''}`
  if (e.shape.type === 'picture' && e.shape.breakTime) return `the object's picture breaks off over ${num(e.shape.breakTime)} s · lives ${range(e.lifetime)} s`
  const amount = [e.rate > 0 ? `${num(e.rate)} a second` : '', e.bursts.length ? `${e.bursts.length === 1 ? `a burst of ${e.bursts[0]!.count}` : `${e.bursts.length} bursts`}` : '', e.ratePerMeter > 0 ? `${num(e.ratePerMeter)} a meter moved` : '']
  const shown = amount.filter(Boolean).join(', ') || 'nothing comes out'
  return `${e.beam ? `beams: ${shown}` : e.distort ? `bends: ${shown}` : e.shape.type === 'picture' ? `pieces of its picture: ${shown}` : shown} · lives ${range(e.lifetime)} s${e.subEmitters.length ? ` · starts ${e.subEmitters.map((s) => s.emitter).join(', ')}` : ''}`
}

function PartSettings({ effect, doc, emitter }: { effect: WorkbenchEffect; doc: EffectDoc; emitter: Emitter }) {
  const starters = doc.emitters.filter((p) => p.subEmitters.some((s) => s.emitter === emitter.name))
  const line = starters.length ? (
    <span className="flex items-center gap-1">
      <CornerDownRight size={11} strokeWidth={2} aria-hidden />
      Started by{' '}
      {starters.map((p, i) => (
        <span key={p.name}>
          {i ? ', ' : ''}
          <button type="button" className="text-fg-muted underline decoration-fg-faint underline-offset-2 hover:text-fg" onClick={() => workbenchStore.getState().set({ part: p.name })}>
            {p.name}
          </button>
        </span>
      ))}
    </span>
  ) : (
    partSummary(emitter)
  )
  const common = groupFields(doc, emitter, 'common')
  const kind = partKind(emitter)
  // A beam or a trail has its own group first; groups with nothing for this kind of part stay out.
  const own = kind === 'beam' ? (['beam'] as const) : kind === 'ribbon' ? (['ribbon'] as const) : kind === 'distort' ? (['bend'] as const) : []
  const groups = PART_GROUPS.filter((g) => groupFields(doc, emitter, g).length > 0)
  const amount = groupFields(doc, emitter, 'amount')
  return (
    <>
      <Header title={emitter.name} line={line} swatch={swatchOf(emitter)} />
      <div className="min-h-0 flex-1 overflow-y-auto pb-6" data-testid="workbench-part-settings">
        <div className="flex flex-col gap-1 px-3 py-2">
          {common.map((f) => (
            <Row key={f.id} effect={effect} field={f} doc={doc} emitter={emitter} />
          ))}
        </div>
        {own.map((group) => (
          <Section key={group} title={GROUP_TITLES[group]} storageKey={`workbench.${group}`} actions={<GroupPin raw={effect.raw} title={GROUP_TITLES[group]} fields={groupFields(doc, emitter, group)} emitter={emitter} />}>
            {groupFields(doc, emitter, group).map((f) => (
              <Row key={f.id} effect={effect} field={f} doc={doc} emitter={emitter} />
            ))}
          </Section>
        ))}
        {kind !== 'ribbon' ? (
          <Section title={GROUP_TITLES.amount} storageKey="workbench.amount" actions={<GroupPin raw={effect.raw} title={GROUP_TITLES.amount} fields={amount} emitter={emitter} extra={[{ emitter: emitter.name, path: ['bursts'] }]} />}>
            <BurstList effect={effect} emitter={emitter} />
            {amount.map((f) => (
              <Row key={f.id} effect={effect} field={f} doc={doc} emitter={emitter} />
            ))}
          </Section>
        ) : amount.length ? (
          <Section title="When" storageKey="workbench.when" actions={<GroupPin raw={effect.raw} title="When" fields={amount} emitter={emitter} />}>
            {amount.map((f) => (
              <Row key={f.id} effect={effect} field={f} doc={doc} emitter={emitter} />
            ))}
          </Section>
        ) : null}
        {groups.map((group) => (
          <Section key={group} title={GROUP_TITLES[group]} storageKey={`workbench.${group}`} defaultOpen={false} actions={<GroupPin raw={effect.raw} title={GROUP_TITLES[group]} fields={groupFields(doc, emitter, group)} emitter={emitter} />}>
            {groupFields(doc, emitter, group).map((f) => (
              <Row key={f.id} effect={effect} field={f} doc={doc} emitter={emitter} />
            ))}
          </Section>
        ))}
        {kind !== 'ribbon' ? (
          <Section title="Starts other parts" storageKey="workbench.chains" defaultOpen={emitter.subEmitters.length > 0}>
            <ChainList effect={effect} doc={doc} emitter={emitter} />
          </Section>
        ) : null}
      </div>
    </>
  )
}

// --- bursts ------------------------------------------------------------------------------------

/** A number of one burst or chain, live while scrubbed, one undo step when let go. */
function useListGesture(label: string, toOps: (value: number, raw: EffectRaw) => ReturnType<typeof setBurstOps>) {
  // The newest values (the other end of a range) are read when the change is made.
  const latest = useRef(toOps)
  latest.current = toOps
  return useMemo(() => effectGesture<number>(workbenchPath, () => label, (value, raw) => latest.current(value, raw)), [label])
}

function BurstNumber({ part, index, field, value, label, unit, min, max, step, precision, scale = 1, testId }: { part: string; index: number; field: 'time' | 'count' | 'cycles' | 'interval' | 'chance'; value: number; label: string; unit?: string; min: number; max: number; step: number; precision: number; scale?: number; testId?: string }) {
  const gesture = useListGesture(`Effect ${part}: burst ${index + 1} ${label.toLowerCase()}`, (v, raw) => setBurstOps(raw, part, index, { [field]: field === 'count' || field === 'cycles' ? Math.max(1, Math.round(v / scale)) : Math.round((v / scale) * 1000) / 1000 }))
  return (
    <NumberField
      value={value * scale}
      unit={unit}
      min={min}
      max={max}
      step={step}
      precision={precision}
      className="min-w-0 flex-1"
      aria-label={`Burst ${index + 1} ${label.toLowerCase()}`}
      data-testid={testId}
      onScrubStart={gesture.begin}
      onChange={(v) => gesture.live(v)}
      onScrubEnd={(v) => gesture.end(v)}
      onCommit={(v) => gesture.commit(v)}
    />
  )
}

const BURST_GRID = 'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1fr)_minmax(0,1fr)_24px] items-center gap-1'

function BurstList({ effect, emitter }: { effect: WorkbenchEffect; emitter: Emitter }) {
  const part = emitter.name
  const chained = effect.doc!.emitters.some((p) => p.subEmitters.some((s) => s.emitter === part))
  if (chained) return <p className="pb-1 text-xs text-fg-subtle">This part comes out when another part starts it, so it has no bursts of its own.</p>
  return (
    <div className="flex flex-col gap-1 pb-1.5" data-testid="workbench-bursts">
      <Field label="Bursts" hint="Particles all at once, at a time in the cycle; a burst can come several times, and only by chance" className="group/row" accessory={<TargetPin raw={effect.raw} target={{ emitter: part, path: ['bursts'] }} name="Bursts" what={`${part} bursts`} testId="pin-bursts" />}>
        <span className="text-xs text-fg-subtle">{emitter.bursts.length ? '' : 'None: only per second'}</span>
      </Field>
      {emitter.bursts.length ? (
        <div className="flex flex-col gap-1 rounded-md border border-line bg-raised/40 p-1.5">
          <div className={`${BURST_GRID} text-2xs text-fg-subtle`} aria-hidden>
            <span title="Seconds into the cycle">At</span>
            <span title="How many particles">Count</span>
            <span title="How many times it comes">Times</span>
            <span title="Seconds between the times">Every</span>
            <span title="The chance it comes each cycle">Chance</span>
            <span />
          </div>
          {emitter.bursts.map((b, i) => (
            <div key={i} className={BURST_GRID} data-testid={`workbench-burst-${i}`}>
              <BurstNumber part={part} index={i} field="time" value={b.time} label="At" unit=" s" min={0} max={600} step={0.05} precision={2} />
              <BurstNumber part={part} index={i} field="count" value={b.count} label="Count" min={1} max={5000} step={1} precision={0} testId={`workbench-burst-${i}-count`} />
              <BurstNumber part={part} index={i} field="cycles" value={b.cycles} label="Times" min={1} max={100} step={1} precision={0} />
              {b.cycles > 1 ? <BurstNumber part={part} index={i} field="interval" value={b.interval} label="Every" unit=" s" min={0.01} max={60} step={0.05} precision={2} /> : <span className="pl-2 text-xs text-fg-faint">–</span>}
              <BurstNumber part={part} index={i} field="chance" value={b.chance} label="Chance" unit="%" min={0} max={100} step={5} precision={0} scale={100} />
              <IconButton label={`Remove burst ${i + 1}`} icon={Trash2} onClick={() => changeWorkbenchFields(`Effect ${part}: remove burst ${i + 1}`, (raw) => removeBurstOps(raw, part, i))} />
            </div>
          ))}
        </div>
      ) : null}
      {emitter.bursts.length < MAX_BURSTS ? (
        <Button size="sm" variant="ghost" icon={Plus} className="self-start" data-testid="workbench-add-burst" onClick={() => changeWorkbenchFields(`Effect ${part}: add a burst`, (raw) => addBurstOps(raw, part))}>
          {emitter.bursts.length ? 'Add another burst' : 'Add a burst'}
        </Button>
      ) : null}
    </div>
  )
}

// --- chains ------------------------------------------------------------------------------------

const EVENT_OPTIONS = SUB_EVENTS.map((e) => ({ value: e, label: CHAIN_EVENT_LABELS[e] }))

function ChainNumber({ part, index, label, value, min, max, step, precision, unit, write, testId }: { part: string; index: number; label: string; value: number; min: number; max: number; step: number; precision: number; unit?: string; write: (v: number) => Record<string, unknown>; testId?: string }) {
  const gesture = useListGesture(`Effect ${part}: chain ${index + 1} ${label.toLowerCase()}`, (v, raw) => setChainOps(raw, part, index, write(v)))
  return (
    <NumberField
      value={value}
      unit={unit}
      min={min}
      max={max}
      step={step}
      precision={precision}
      className="min-w-0 flex-1"
      aria-label={`Chain ${index + 1} ${label.toLowerCase()}`}
      data-testid={testId}
      onScrubStart={gesture.begin}
      onChange={(v) => gesture.live(v)}
      onScrubEnd={(v) => gesture.end(v)}
      onCommit={(v) => gesture.commit(v)}
    />
  )
}

function ChainList({ effect, doc, emitter }: { effect: WorkbenchEffect; doc: EffectDoc; emitter: Emitter }) {
  const part = emitter.name
  const raw = effect.raw
  const free = raw ? chainTargets(raw, part) : []
  const others = doc.emitters.length > 1
  return (
    <div className="flex flex-col gap-1.5 pb-1" data-testid="workbench-chains">
      {emitter.subEmitters.length === 0 ? <p className="text-xs text-fg-subtle">A part can start other parts: sparks when a rocket’s particle ends, a splash when a drop hits the ground.</p> : null}
      {emitter.subEmitters.map((link, i) => {
        const [lo, hi] = rangeToPair(link.count)
        const targets = raw ? [link.emitter, ...chainTargets(raw, part, link.emitter).filter((n) => n !== link.emitter)] : [link.emitter]
        const set = (patch: Record<string, unknown>, label: string) => changeWorkbenchFields(`Effect ${part}: ${label}`, (r) => setChainOps(r, part, i, patch))
        return (
          <div key={i} className="flex flex-col gap-1 rounded-md border border-line bg-raised/50 p-1.5" data-testid={`workbench-chain-${i}`}>
            <div className="flex items-center gap-1">
              <Link2 size={12} strokeWidth={2} aria-hidden className="shrink-0 text-accent" />
              <Select value={link.on} options={EVENT_OPTIONS} className="min-w-0 flex-1" aria-label={`Chain ${i + 1}: when`} onValueChange={(v) => set({ on: v as SubEvent }, `chain when ${CHAIN_EVENT_LABELS[v as SubEvent].toLowerCase()}`)} />
              <IconButton label={`Remove this chain`} icon={Trash2} onClick={() => changeWorkbenchFields(`Effect ${part}: remove a chain`, (r) => removeChainOps(r, part, i))} />
            </div>
            <Field label="Start part">
              <Select value={link.emitter} options={targets.map((n) => ({ value: n, label: n }))} className="min-w-0 flex-1" aria-label={`Chain ${i + 1}: part it starts`} onValueChange={(v) => set({ emitter: v }, `chain starts ${v}`)} />
            </Field>
            <Field label="Particles">
              <div className="flex min-w-0 flex-1 items-center gap-1">
                <ChainNumber part={part} index={i} label="From" value={lo} min={0} max={1000} step={1} precision={0} write={(v) => ({ count: pairToRange(Math.round(v), Math.max(Math.round(v), hi)) })} testId={`workbench-chain-${i}-count`} />
                <span className="text-xs text-fg-subtle" aria-hidden>
                  to
                </span>
                <ChainNumber part={part} index={i} label="To" value={hi} min={0} max={1000} step={1} precision={0} write={(v) => ({ count: pairToRange(Math.min(lo, Math.round(v)), Math.round(v)) })} />
              </div>
            </Field>
            <Field label="Chance" hint="The chance each particle starts it">
              <ChainNumber part={part} index={i} label="Chance" value={Math.round(link.chance * 100)} min={0} max={100} step={5} precision={0} unit="%" write={(v) => ({ chance: v >= 100 ? undefined : Math.round(v) / 100 })} />
            </Field>
            <Field label="Takes speed" hint="How much of the ending particle’s speed the new particles take (0 none, 1 all)">
              <ChainNumber part={part} index={i} label="Speed" value={link.inherit} min={0} max={1} step={0.05} precision={2} write={(v) => ({ inherit: v > 0 ? Math.round(v * 100) / 100 : undefined })} />
            </Field>
          </div>
        )
      })}
      {emitter.subEmitters.length < MAX_CHAINS ? (
        <Tooltip content={free.length ? 'When this part’s particles end, hit the ground or start, another part comes out there' : others ? 'Every other part already starts this one, or is started by it: chains must end' : 'Add another part first: a part can start another part'}>
          <span className="self-start">
            <Button size="sm" variant="ghost" icon={Plus} disabled={!free.length} data-testid="workbench-add-chain" onClick={() => changeWorkbenchFields(`Effect ${part}: start another part`, (r) => addChainOps(r, part))}>
              Start another part
            </Button>
          </span>
        </Tooltip>
      ) : null}
    </div>
  )
}
