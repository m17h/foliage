/**
 * The right side of the character screen: the game-size preview on top, then
 * the selected part's values on this frame (or at rest) as exact numbers,
 * the part's setup (image, looks, follow-through, outline), the animation's
 * settings, the motion checks and the character's own settings.
 */
import { useMemo } from 'react'
import { Brush, CircleCheck, Clapperboard, Diamond, ImagePlus, PersonStanding, Settings2, Shirt, Sparkles, Stethoscope, Trash2, X, Footprints, Repeat2, Copy as CopyIcon, Hourglass, Wrench } from 'lucide-react'
import {
  Button,
  Checkbox,
  ColorField,
  Field,
  FieldRow,
  IconButton,
  NumberField,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Section,
  SegmentedControl,
  Select,
  Slider,
  Spinner,
  Tooltip,
  toast,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { ImagePicker } from '@/panels/sprites/ImagePicker'
import { useProjectStore } from '@/store/project'
import { getFileIndex } from '@/panels/assets/file-index'
import type { MotionCheck } from '@shared/rig/checks'
import { RIG_OUTLINES, RIG_VIEWS, isRigPath, sourcePath, type RigAnimation, type RigDoc, type RigOutlineMode, type RigPartPose, type RigView } from '@shared/rig/format'
import { keyAt, propsKeyedAt, deleteKeys } from '@shared/rig/keys'
import { SPRING_PRESETS, springPreset, type SpringPreset } from '@shared/rig/craft'
import { characterStore, useCharacter } from '../character-store'
import { commit, editAnimation, editRest, poseParts, restFacing, restOf, setPartField } from '../actions'
import { defaultView } from '@shared/rig/views'
import { useChecks } from '../hooks'
import { reachChain } from '../model/pose-math'
import { fixChecksRequest, redrawFilledRequest } from '../model/requests'
import { relativeTo, partNameFromFile } from '../model/paths'
import { RealSizePreview } from '../Playback'
import { applySpring } from '../parts/PartsPanel'
import { PartThumb } from '../parts/PartThumb'
import { drawTarget, openDrawTarget } from '../parts/studio-link'
import { keySelected } from '../keyboard'
import { useSession, type Session } from '../session'
import { EASE_INFO, EASE_ORDER, EaseIcon } from '../timeline/ease'

export function Inspector({ onClose }: { onClose?: () => void }) {
  const s = useSession()
  const sel = s.ui.selection
  const part = sel.length === 1 ? s.doc.parts.find((p) => p.name === sel[0]) : undefined
  return (
    <aside aria-label="Character inspector" className="flex w-[300px] shrink-0 flex-col border-l border-line bg-panel [--field-label-width:76px]">
      <div className="flex shrink-0 items-center gap-2 border-b border-line p-3">
        <RealSizePreview className="min-w-0 flex-1" />
        {onClose ? <IconButton label="Close the inspector" icon={X} onClick={onClose} /> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {sel.length === 0 ? (
          <p className="px-3 py-3 text-xs text-fg-subtle">{s.doc.parts.length ? 'Click a part on the stage or in the parts list to see and set its values.' : 'Add parts on the left: images become pieces you place here and animate.'}</p>
        ) : sel.length > 1 ? (
          <MultiSection s={s} names={sel} />
        ) : part ? (
          <>
            {s.mode === 'animate' ? <PoseSection s={s} name={part.name} /> : <RestSection s={s} name={part.name} />}
            <PartSection s={s} name={part.name} />
          </>
        ) : null}
        {s.mode === 'animate' && s.anim ? <AnimationSection s={s} /> : null}
        {s.names.length ? <ChecksSection s={s} /> : null}
        <CharacterSection s={s} />
      </div>
    </aside>
  )
}

function MultiSection({ s, names }: { s: Session; names: string[] }) {
  return (
    <Section title={`${names.length} parts selected`} icon={PersonStanding}>
      <p className="text-xs text-fg-subtle">{names.join(', ')}</p>
      {s.mode === 'animate' ? (
        <div className="flex gap-2 pt-1">
          <Button size="sm" variant="secondary" icon={Diamond} onClick={() => keySelected(s)}>
            Key them on frame {s.frame}
          </Button>
        </div>
      ) : null}
    </Section>
  )
}

const USUAL = '__usual__'
const NOTHING = '__none__'

/** A key mark: filled when the value is keyed on this frame, hollow when it comes from keys around it. */
function KeyMark({ keyed }: { keyed: boolean }) {
  return (
    <Tooltip content={keyed ? 'Keyed on this frame' : 'Comes from the keys around this frame; changing it adds a key'}>
      <span aria-label={keyed ? 'keyed' : 'not keyed'} className={cn('inline-block size-2 shrink-0 rotate-45 rounded-[1px] border', keyed ? 'border-danger bg-danger' : 'border-fg-faint')} />
    </Tooltip>
  )
}

function PoseSection({ s, name }: { s: Session; name: string }) {
  const frame = s.frames.frame(s.view, s.anim, s.animation ?? '', s.tick)
  const st = frame.pose[name]
  const part = s.doc.parts.find((p) => p.name === name)!
  const anim = s.target ? s.animations[s.target.key] : null
  const keyed = anim ? propsKeyedAt(anim, name, s.frame) : []
  const has = (...props: string[]) => props.some((p) => keyed.includes(p as never))
  const chain = reachChain(s.doc, name)
  const lower = chain?.lower ?? null
  const lowerState = lower ? frame.pose[lower] : null
  const set = (values: RigPartPose, label: string, target = name) => poseParts(s, label, { [target]: values }, `inspector:${target}:${Object.keys(values).join(',')}:${s.frame}`)
  if (!st) return null
  const variants = Object.keys(part.variants)
  return (
    <Section
      title={<span className="flex items-center gap-1.5">{name} <span className="font-normal text-fg-subtle">on frame {s.frame}</span></span>}
      icon={Clapperboard}
      actions={
        <span className="flex items-center gap-0.5">
          <IconButton label={`Key ${name} on this frame`} shortcut="K" icon={Diamond} onClick={() => keySelected(s)} />
          <IconButton
            label={`Remove the keys of ${name} on this frame`}
            icon={Trash2}
            disabled={!keyed.length}
            onClick={() => editAnimation(s, `Remove the key of ${name} on frame ${s.frame}`, (a) => deleteKeys(a, [{ part: name, frame: s.frame }]))}
          />
        </span>
      }
    >
      <Field label="Move" accessory={<KeyMark keyed={has('x', 'y')} />}>
        <FieldRow>
          <NumberField label="X" labelClassName="text-axis-x" value={st.x} step={1} precision={2} onChange={(v) => set({ x: v, y: st.y }, `Move ${name}`)} />
          <NumberField label="Y" labelClassName="text-axis-y" value={st.y} step={1} precision={2} onChange={(v) => set({ x: st.x, y: v }, `Move ${name}`)} />
        </FieldRow>
      </Field>
      {st.worldRot !== null ? (
        <Field label="Level" hint="Turned this way on screen whatever its parents do (keeps a foot flat)" accessory={<KeyMark keyed={has('worldRot')} />}>
          <NumberField value={st.worldRot} step={1} precision={1} unit="°" onChange={(v) => set({ worldRot: Math.round(v) }, `Turn ${name}`)} />
        </Field>
      ) : (
        <Field label="Turn" accessory={<KeyMark keyed={has('rot')} />}>
          <NumberField value={st.rot} step={1} precision={1} unit="°" onChange={(v) => set({ rot: Math.round(v) }, `Turn ${name}`)} />
        </Field>
      )}
      {lower && lowerState ? (
        <>
          <Field label="Reach" hint={`Where the end of ${lower} goes (from its rest place); the limb bends to follow`} accessory={<KeyMark keyed={!!anim && !!keyAt(anim, lower, 'reach', s.frame)} />}>
            <FieldRow>
              <NumberField label="X" labelClassName="text-axis-x" value={lowerState.reach?.[0] ?? 0} step={1} onChange={(v) => set({ reach: [Math.round(v), lowerState.reach?.[1] ?? 0] }, `Reach with ${lower}`, lower)} />
              <NumberField label="Y" labelClassName="text-axis-y" value={lowerState.reach?.[1] ?? 0} step={1} onChange={(v) => set({ reach: [lowerState.reach?.[0] ?? 0, Math.round(v)] }, `Reach with ${lower}`, lower)} />
            </FieldRow>
          </Field>
          <Field label="Bends">
            <SegmentedControl<string>
              value={lowerState.bend >= 0 ? '1' : '-1'}
              onValueChange={(v) => set({ bend: Number(v), ...(lowerState.reach ? {} : { reach: [0, 0] }) }, `Flip the bend of ${lower}`, lower)}
              options={[
                { value: '1', label: 'One way', tooltip: 'The middle joint (knee, elbow) bends this way' },
                { value: '-1', label: 'Other way', tooltip: 'The middle joint bends the other way' },
              ]}
            />
          </Field>
        </>
      ) : null}
      <Field label="Squash" hint="Flatter and wider (right) or taller and thinner (left), keeping its size" accessory={<KeyMark keyed={has('squash')} />}>
        <Slider value={st.squash} min={-0.6} max={0.6} step={0.05} withInput inputClassName="w-14" onChange={(v) => set({ squash: Math.round(v * 100) / 100 }, `Squash ${name}`)} />
      </Field>
      {variants.length ? (
        <Field label="Look" accessory={<KeyMark keyed={has('variant')} />}>
          <Select value={st.variant || USUAL} onValueChange={(v) => set({ variant: v === USUAL ? '' : v }, `Show ${v === USUAL ? 'the usual look' : v} on ${name}`)} options={[{ value: USUAL, label: 'Usual image' }, ...variants.map((v) => ({ value: v, label: v }))]} />
        </Field>
      ) : null}
      <Field label="In front" hint="Draw order on this frame (higher is in front)" accessory={<KeyMark keyed={has('order')} />}>
        <NumberField value={st.order} step={1} onChange={(v) => set({ order: Math.round(v) }, `Draw order of ${name}`)} />
      </Field>
      <Field label="Shown" accessory={<KeyMark keyed={has('visible')} />}>
        <Checkbox checked={st.visible} onCheckedChange={(v) => set({ visible: v === true }, `${v ? 'Show' : 'Hide'} ${name}`)} label={st.visible ? 'Visible on this frame' : 'Hidden on this frame'} />
      </Field>
      <Field label="Flash" hint="Mix towards white, for a hit (its children flash too)" accessory={<KeyMark keyed={has('flash')} />}>
        <Slider value={st.flash} min={0} max={1} step={0.05} withInput inputClassName="w-14" onChange={(v) => set({ flash: Math.round(v * 100) / 100 }, `Flash ${name}`)} />
      </Field>
      <Field label="Opacity" accessory={<KeyMark keyed={has('opacity')} />}>
        <Slider value={st.opacity} min={0} max={1} step={0.05} withInput inputClassName="w-14" onChange={(v) => set({ opacity: Math.round(v * 100) / 100 }, `Opacity of ${name}`)} />
      </Field>
    </Section>
  )
}

function RestSection({ s, name }: { s: Session; name: string }) {
  const part = restOf(s.doc, name, s.view)!
  const image = part.image ? s.lookup(part.image) : null
  const pivot = part.pivot ?? (image ? ([image.width / 2, image.height / 2] as [number, number]) : ([0, 0] as [number, number]))
  const merge = `rest:${name}`
  const facing = s.view && s.views.length ? ` (${s.view})` : ''
  return (
    <Section title={<span className="flex items-center gap-1.5">{name} <span className="font-normal text-fg-subtle">at rest{facing}</span></span>} icon={PersonStanding}>
      <Field label="Position" hint="Where its joint sits, from its parent's joint">
        <FieldRow>
          <NumberField label="X" labelClassName="text-axis-x" value={part.at[0]} step={1} precision={2} onChange={(v) => editRest(s, name, `Move ${name}`, { at: [v, part.at[1]] }, merge)} />
          <NumberField label="Y" labelClassName="text-axis-y" value={part.at[1]} step={1} precision={2} onChange={(v) => editRest(s, name, `Move ${name}`, { at: [part.at[0], v] }, merge)} />
        </FieldRow>
      </Field>
      <Field label="Turn">
        <NumberField value={part.rotation} step={1} unit="°" onChange={(v) => editRest(s, name, `Turn ${name}`, { rotation: Math.round(v) }, merge)} />
      </Field>
      <Field label="Scale" hint="-1 mirrors">
        <FieldRow>
          <NumberField label="X" labelClassName="text-axis-x" value={part.scale[0]} step={0.1} precision={2} onChange={(v) => editRest(s, name, `Scale ${name}`, { scale: [v, part.scale[1]] }, merge)} />
          <NumberField label="Y" labelClassName="text-axis-y" value={part.scale[1]} step={0.1} precision={2} onChange={(v) => editRest(s, name, `Scale ${name}`, { scale: [part.scale[0], v] }, merge)} />
        </FieldRow>
      </Field>
      <Field label="In front" hint="Draw order: higher is in front">
        <NumberField value={part.order} step={1} onChange={(v) => editRest(s, name, `Draw order of ${name}`, { order: Math.round(v) }, merge)} />
      </Field>
      <Field label="Joint" hint="The point it turns around, in its own image pixels (drag the yellow dot on the stage)">
        <FieldRow>
          <NumberField label="X" labelClassName="text-axis-x" value={pivot[0]} step={0.5} precision={1} onChange={(v) => editRest(s, name, `Move the joint of ${name}`, { pivot: [v, pivot[1]] }, merge)} />
          <NumberField label="Y" labelClassName="text-axis-y" value={pivot[1]} step={0.5} precision={1} onChange={(v) => editRest(s, name, `Move the joint of ${name}`, { pivot: [pivot[0], v] }, merge)} />
        </FieldRow>
      </Field>
      <Field label="Shown">
        <Checkbox checked={part.visible} onCheckedChange={(v) => editRest(s, name, `${v ? 'Show' : 'Hide'} ${name}`, { visible: v === true })} label="Visible at rest" />
      </Field>
    </Section>
  )
}

function useExists(): (path: string) => boolean {
  const files = useProjectStore((st) => st.files)
  return useMemo(() => {
    const index = getFileIndex(files)
    return (path: string) => index.byPath.has(path)
  }, [files])
}

function PartSection({ s, name }: { s: Session; name: string }) {
  const part = s.doc.parts.find((p) => p.name === name)!
  const exists = useExists()
  const facingPart = restOf(s.doc, name, s.view) ?? part
  const draw = drawTarget(s.path, facingPart, null, facingPart.variants, exists)
  const filled = part.filled?.reduce((n, r) => n + r[2] * r[3], 0) ?? 0
  const preset = springPreset(part.spring)
  const image = sourcePath(facingPart.image)
  return (
    <Section title="Part" icon={Shirt} storageKey="character.part">
      <Field label="Image" alignTop>
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <PartThumb s={s} part={facingPart} size={28} />
            <span className="min-w-0 flex-1 truncate text-xs text-fg-muted selectable" title={image}>{image || 'No image (a joint)'}</span>
          </div>
          <div className="flex gap-1">
            <ImageButton label="Replace…" onPick={(path) => replaceImage(s, name, relativeTo(s.path, path))} />
            <Tooltip content={draw.ok ? `Open ${draw.image} in the Pixel Studio, then come back here` : draw.reason}>
              <span>
                <Button size="sm" variant="ghost" icon={Brush} disabled={!draw.ok} onClick={() => draw.ok && openDrawTarget(draw, s.path, s.doc.name || name)}>
                  Draw
                </Button>
              </span>
            </Tooltip>
          </div>
        </div>
      </Field>
      {filled ? (
        <div className="mb-2 flex flex-col gap-1.5 rounded-md border border-[#f055c8]/40 bg-[#f055c8]/10 p-2 text-xs text-fg-muted">
          <span>
            <b className="font-medium text-fg">{filled} pixels were invented</b> by the automatic split to fill places hidden behind other parts (striped on the stage). Check them as the part turns; redraw if they look wrong.
          </span>
          <span className="flex gap-1">
            <Button size="sm" variant="ghost" icon={Sparkles} onClick={() => draftAgentRequest(redrawFilledRequest({ path: s.path, doc: s.doc }, [{ name, pixels: filled }]))}>
              Ask AI to redraw
            </Button>
            <Button size="sm" variant="ghost" icon={CircleCheck} onClick={() => setPartField(s, name, `Mark the pixels of ${name} as checked`, { filled: undefined })}>
              They look fine
            </Button>
          </span>
        </div>
      ) : null}
      <Field label="Looks" alignTop hint="Other images this part can show: open hand / fist, another sword. Animations and game code switch them.">
        <div className="flex min-w-0 flex-col gap-1">
          {Object.entries(part.variants).map(([v, src]) => (
            <div key={v} className="group flex min-w-0 items-center gap-1.5">
              <PartThumb s={s} source={src} size={16} />
              <span className="min-w-0 flex-1 truncate text-xs text-fg-muted">{v}</span>
              <Tooltip content={part.variant === v ? 'Shown at rest' : 'Show this look at rest'}>
                <button type="button" className={cn('rounded-sm px-1 text-2xs', part.variant === v ? 'bg-accent-soft text-accent-hover' : 'text-fg-subtle hover:bg-hover hover:text-fg')} onClick={() => setPartField(s, name, `Show ${v} at rest`, { variant: part.variant === v ? undefined : v })}>
                  at rest
                </button>
              </Tooltip>
              <IconButton
                label={`Remove the look ${v}`}
                icon={Trash2}
                onClick={() => {
                  const { [v]: _gone, ...rest } = part.variants
                  setPartField(s, name, `Remove look ${v} of ${name}`, { variants: rest, ...(part.variant === v ? { variant: undefined } : {}) })
                }}
              />
            </div>
          ))}
          <ImageButton
            label="Add a look…"
            icon={ImagePlus}
            onPick={(path) => {
              let v = partNameFromFile(path)
              for (let i = 2; part.variants[v]; i++) v = `${partNameFromFile(path)}${i}`
              setPartField(s, name, `Add look ${v} to ${name}`, { variants: { ...part.variants, [v]: relativeTo(s.path, path) } })
            }}
          />
        </div>
      </Field>
      <Field label="Trails" hint="Follow-through: it lags behind, overshoots and settles by itself (scarves, tails, capes)">
        <SegmentedControl<string>
          value={preset ?? 'off'}
          onValueChange={(v) => applySpring(s, [name], v === 'off' ? null : (v as SpringPreset))}
          options={[{ value: 'off', label: 'Off' }, ...(Object.keys(SPRING_PRESETS) as SpringPreset[]).map((id) => ({ value: id, label: SPRING_PRESETS[id].label, tooltip: SPRING_PRESETS[id].hint }))]}
        />
      </Field>
      {part.spring ? (
        <Field label="Stiffness">
          <Slider value={part.spring.stiffness} min={0.05} max={1} step={0.01} withInput inputClassName="w-14" onChange={(v) => setPartField(s, name, `Stiffness of ${name}`, { spring: { ...part.spring!, stiffness: v } }, `spring:${name}`)} />
        </Field>
      ) : null}
      <Field label="Outline">
        <Checkbox checked={part.outline} onCheckedChange={(v) => setPartField(s, name, `${v ? 'Outline' : 'No outline on'} ${name}`, { outline: v === true })} label="Part of the drawn outline" />
      </Field>
      <Field label="Tint">
        <ColorField value={part.tint ?? '#ffffff'} onChange={(v) => setPartField(s, name, `Tint ${name}`, { tint: v === '#ffffff' ? undefined : v }, `tint:${name}`)} />
      </Field>
    </Section>
  )
}

/** Replaces a part's image: for the shown facing when it has its own look, else the part's own (clearing invented-pixel marks). */
function replaceImage(s: Session, name: string, image: string): void {
  const facing = s.view && s.views.length ? restFacing(s.doc, s.view) : null
  const own = s.doc.parts.find((p) => p.name === name)
  if (facing && (own?.views?.[facing]?.image !== undefined || facing !== defaultView(s.doc))) editRest(s, name, `Replace the ${facing} image of ${name}`, { image })
  else setPartField(s, name, `Replace the image of ${name}`, { image, filled: undefined })
}

function ImageButton({ label, icon = ImagePlus, onPick }: { label: string; icon?: typeof ImagePlus; onPick(path: string): void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost" icon={icon}>
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <ImagePicker
          value={null}
          sheets={false}
          aria-label="Pick an image"
          onPick={(path) => {
            if (!path) return
            if (isRigPath(path)) return toast.info('Pick an image', { description: 'A part shows a PNG image, not another character.' })
            onPick(path)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

function AnimationSection({ s }: { s: Session }) {
  const anim = s.anim!
  const others = s.names.filter((n) => n !== s.animation)
  const edit = (label: string, change: (a: RigAnimation) => RigAnimation, merge?: string) => editAnimation(s, label, change, { merge })
  return (
    <Section title={`Animation “${s.target?.key ?? s.animation}”`} icon={Clapperboard} storageKey="character.animation" defaultOpen={false}>
      <Field label="Eases" hint="How parts travel between keys unless a key says otherwise">
        <Select value={anim.ease} onValueChange={(v) => edit('Change easing', (a) => ({ ...a, ease: v as RigAnimation['ease'] }))} options={EASE_ORDER.map((e) => ({ value: e, label: EASE_INFO[e].label }))} />
      </Field>
      <div className="mb-2 flex items-center gap-1 pl-[var(--field-label-width)] text-fg-subtle">
        <EaseIcon ease={anim.ease} size={22} />
        <span className="text-2xs">{EASE_INFO[anim.ease].hint}</span>
      </div>
      <Field label="Plays over" hint="A layer: this animation moves only the parts it keys; the rest keep playing the other one (an attack over a run)">
        <Select value={anim.over?.animation ?? NOTHING} onValueChange={(v) => edit(v !== NOTHING ? `Play over ${v}` : 'Play on its own', (a) => { const { over: _o, ...rest } = a; return v !== NOTHING ? { ...rest, over: { animation: v } } : rest })} options={[{ value: NOTHING, label: 'Nothing (plays alone)' }, ...others.map((n) => ({ value: n, label: n }))]} />
      </Field>
      <Field label="Ground speed" hint="Pixels per second the character moves while this plays: keeps planted feet from sliding and blows trailing parts back">
        <NumberField value={anim.speed ?? 0} min={0} step={1} unit="px/s" onChange={(v) => edit('Change ground speed', (a) => ({ ...a, speed: v || undefined }), 'speed')} />
      </Field>
      <Field label="Events" alignTop>
        {anim.events.length ? (
          <div className="flex flex-col gap-0.5">
            {anim.events.map(([f, n], i) => (
              <button key={`${f}-${n}-${i}`} type="button" className="flex items-center gap-2 rounded-sm px-1 py-0.5 text-left text-xs text-fg-muted hover:bg-hover hover:text-fg" onClick={() => characterStore.getState().patchUi(s.path, { frame: f })}>
                <span className="w-6 text-fg-subtle tabular">{f}</span>
                <span className="truncate text-warning">{n}</span>
              </button>
            ))}
          </div>
        ) : (
          <span className="text-xs text-fg-subtle">None. Add one in the timeline’s Events lane (a footstep, the hit of an attack).</span>
        )}
      </Field>
    </Section>
  )
}

const CHECK_TITLE: Record<MotionCheck['kind'], { title: string; icon: typeof Footprints }> = {
  'feet-slide': { title: 'The feet slide on the ground', icon: Footprints },
  'feet-forward': { title: 'Planted feet slide forward', icon: Footprints },
  'no-speed': { title: 'No ground speed set', icon: Footprints },
  'loop-jump': { title: 'The loop jumps when it repeats', icon: Repeat2 },
  alike: { title: 'Key poses are too alike to read', icon: CopyIcon },
  'even-timing': { title: 'Even timing makes the hit weak', icon: Hourglass },
}

function ChecksSection({ s }: { s: Session }) {
  const checks = useChecks(s)
  const count = checks?.length ?? 0
  return (
    <Section
      title={
        <span className="flex items-center gap-1.5">
          Motion checks
          {checks === null ? <Spinner size={12} label="Checking" /> : count ? <span className="rounded-full bg-warning-soft px-1.5 text-2xs text-warning tabular">{count}</span> : <CircleCheck size={13} strokeWidth={2} className="text-success" aria-label="All good" />}
        </span>
      }
      icon={Stethoscope}
      storageKey="character.checks"
    >
      {checks === null ? (
        <p className="text-xs text-fg-subtle">Watching the animations…</p>
      ) : !count ? (
        <p className="text-xs text-fg-subtle">Nothing to flag: feet stay planted, loops join up, poses read and attacks have uneven timing.</p>
      ) : (
        <ul className="-mx-1 flex flex-col gap-0.5" data-testid="checks">
          {checks.map((c, i) => (
            <CheckItem key={`${c.animation}-${c.kind}-${i}`} s={s} check={c} />
          ))}
          <li className="pt-1">
            <Button size="sm" variant="accent" icon={Sparkles} onClick={() => draftAgentRequest(fixChecksRequest({ path: s.path, doc: s.doc }, checks))}>
              Fix them with AI
            </Button>
          </li>
        </ul>
      )}
    </Section>
  )
}

function CheckItem({ s, check }: { s: Session; check: MotionCheck }) {
  const info = CHECK_TITLE[check.kind]
  const Icon = info.icon
  const base = check.animation.split('@')[0]!
  const jump = () => {
    characterStore.getState().setMode('animate')
    characterStore.getState().patchUi(s.path, { animation: base, frame: check.frames[0] ?? 0, ...(check.animation.includes('@') ? { view: check.animation.split('@')[1] as RigView } : {}) })
    characterStore.getState().set({ keys: [] })
  }
  const fix = () => {
    if (!check.fix) return
    const f = check.fix
    if (editAnimation(s, 'speed' in f ? `Set the ground speed of ${check.animation} to ${f.speed}` : `Uneven timing for ${check.animation}`, (a) => ('speed' in f ? { ...a, speed: f.speed } : { ...a, holds: f.holds }), { key: check.animation }))
      toast.success('Fixed', { id: 'character-check' })
  }
  const detail = check.text.replace(/^animation "[^"]+"[:]?\s*/, '')
  return (
    <li>
      <div role="button" tabIndex={0} onClick={jump} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), jump())} className="group flex cursor-default gap-2 rounded-md px-1 py-1.5 hover:bg-hover">
        <Icon size={14} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0 text-warning" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-xs text-fg">
            {info.title} <span className="text-fg-subtle">in {check.animation}</span>
          </span>
          <span className="line-clamp-2 text-2xs text-fg-subtle" title={detail}>
            {detail}
          </span>
          {check.frames.length ? <span className="text-2xs text-accent-hover tabular">frames {check.frames.slice(0, 6).join(', ')}{check.frames.length > 6 ? '…' : ''}</span> : null}
        </span>
        {check.fix ? (
          <Tooltip content={'speed' in check.fix ? `Set its ground speed to ${check.fix.speed} px/s` : `Hold its key poses: ${check.fix.holds.join(', ')}`}>
            <Button
              size="sm"
              variant="ghost"
              icon={Wrench}
              onClick={(e) => {
                e.stopPropagation()
                fix()
              }}
            >
              Fix
            </Button>
          </Tooltip>
        ) : null}
      </div>
    </li>
  )
}

type Facings = 'side' | 'four' | 'eight' | 'iso'
const FACINGS: Record<Facings, { label: string; views: RigDoc['views'] }> = {
  side: { label: 'Side view (one facing)', views: undefined },
  four: { label: '4 directions (top-down)', views: { down: {}, up: {}, right: {}, left: { mirror: 'right' } } },
  eight: { label: '8 directions', views: { down: {}, 'down-right': {}, right: {}, 'up-right': {}, up: {}, 'down-left': { mirror: 'down-right' }, left: { mirror: 'right' }, 'up-left': { mirror: 'up-right' } } },
  iso: { label: 'Isometric (4 diagonals)', views: { 'down-right': {}, 'up-right': {}, 'down-left': { mirror: 'down-right' }, 'up-left': { mirror: 'up-right' } } },
}

function facingsOf(doc: RigDoc): Facings {
  const v = RIG_VIEWS.filter((x) => doc.views?.[x])
  if (!v.length) return 'side'
  if (v.length >= 8) return 'eight'
  if (v.every((x) => x.includes('-'))) return 'iso'
  return 'four'
}

function CharacterSection({ s }: { s: Session }) {
  const doc = s.doc
  const origin = doc.origin ?? [doc.size[0] / 2, doc.size[1]]
  const settings = (label: string, change: (d: RigDoc) => RigDoc, merge?: string) => commit(s.path, label, change, merge)
  return (
    <Section title="Character" icon={Settings2} storageKey="character.settings" defaultOpen={false}>
      <Field label="Frame size" hint="Size of every frame the game shows, in pixels">
        <FieldRow>
          <NumberField label="W" value={doc.size[0]} min={1} max={512} step={1} onChange={(v) => settings('Change frame size', (d) => ({ ...d, size: [Math.round(v), d.size[1]] }), 'size')} />
          <NumberField label="H" value={doc.size[1]} min={1} max={512} step={1} onChange={(v) => settings('Change frame size', (d) => ({ ...d, size: [d.size[0], Math.round(v)] }), 'size')} />
        </FieldRow>
      </Field>
      <Field label="Feet at" hint="The point of the frame that stands on the object's position (the yellow cross)">
        <FieldRow>
          <NumberField label="X" labelClassName="text-axis-x" value={origin[0]} step={0.5} onChange={(v) => settings('Move the origin', (d) => ({ ...d, origin: [v, origin[1]] }), 'origin')} />
          <NumberField label="Y" labelClassName="text-axis-y" value={origin[1]} step={0.5} onChange={(v) => settings('Move the origin', (d) => ({ ...d, origin: [origin[0], v] }), 'origin')} />
        </FieldRow>
      </Field>
      <Field label="Pixels / m" hint="How many art pixels make one meter in the game">
        <NumberField value={doc.pixelsPerUnit} min={0.01} step={1} onChange={(v) => settings('Change pixels per meter', (d) => ({ ...d, pixelsPerUnit: v }), 'ppu')} />
      </Field>
      <Field label="Outline" hint="Drawn by the engine after turning parts, so lines stay one pixel wide">
        <Select
          value={doc.outline.mode}
          onValueChange={(v) => settings('Change outline', (d) => ({ ...d, outline: { ...d.outline, mode: v as RigOutlineMode } }))}
          options={RIG_OUTLINES.map((m) => ({ value: m, label: m === 'none' ? 'None (parts carry their own)' : m === 'character' ? 'Around the whole character' : 'Around each part' }))}
        />
      </Field>
      {doc.outline.mode !== 'none' ? (
        <Field label="Line color">
          <ColorField value={doc.outline.color} onChange={(v) => settings('Change outline color', (d) => ({ ...d, outline: { ...d.outline, color: v } }), 'outline-color')} />
        </Field>
      ) : null}
      <Field label="Directions" hint="The ways the character can face; some are drawn by mirroring others">
        <Select
          value={facingsOf(doc)}
          onValueChange={(v) =>
            settings(`Facings: ${FACINGS[v as Facings].label}`, (d) => {
              const views = FACINGS[v as Facings].views
              const { views: _v, defaultView: _d, ...rest } = d
              return views ? { ...rest, views } : rest
            })
          }
          options={(Object.keys(FACINGS) as Facings[]).map((f) => ({ value: f, label: FACINGS[f].label }))}
        />
      </Field>
    </Section>
  )
}

