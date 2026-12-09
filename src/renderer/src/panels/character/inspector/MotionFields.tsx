/**
 * Self-motion in the character inspector: a part as a chain (tails,
 * tentacles, snakes, scarves), painted parts that bend at their joints, and
 * legs that step by themselves. Simple first (a preset, a count, one or two
 * sliders); the rest of each setting behind More. Every change is one undo
 * step (slider drags merge into one) and shows on the stage at once: play an
 * animation to see chains wave and trail and legs walk at its ground speed.
 */
import { Footprints, ImagePlus, Trash2 } from 'lucide-react'
import { Button, Checkbox, Field, FieldRow, IconButton, More, NumberField, Section, SegmentedControl, Select, Slider } from '@/components/ui'
import { sourcePath, type RigChain, type RigDoc, type RigFlex, type RigLegs } from '@shared/rig/format'
import { CHAIN_PRESETS, autoGroups, chainPreset, defaultLegs, footCandidates, presetChain, toggleMove, type ChainPreset } from '@shared/rig/motion-presets'
import { RigComposer } from '@shared/rig/compose'
import { commit, setPartField } from '../actions'
import { PartThumb } from '../parts/PartThumb'
import type { Session } from '../session'
import { ImageButton } from './ImageButton'
import { relativeTo } from '../model/paths'

const OFF = 'off'
const CUSTOM = 'custom'

/** Chain controls of one part. */
export function ChainFields({ s, name }: { s: Session; name: string }) {
  const part = s.doc.parts.find((p) => p.name === name)!
  const chain = part.chain
  const preset = chainPreset(chain)
  const set = (label: string, next: RigChain | undefined, merge?: string) => setPartField(s, name, label, next ? { chain: next, spring: undefined } : { chain: undefined }, merge ? `chain:${name}:${merge}` : undefined)
  const patch = <K extends 'follow' | 'wave' | 'hang'>(move: K, values: Partial<NonNullable<RigChain[K]>>, label: string, merge: string) => {
    if (!chain?.[move]) return
    set(label, { ...chain, [move]: { ...chain[move], ...values } }, merge)
  }
  return (
    <>
      <Field label="Chain" hint="Repeat this part as a row of segments that moves by itself: tails, tentacles, snakes, scarves, ropes of hair">
        <Select
          value={chain ? (preset ?? CUSTOM) : OFF}
          onValueChange={(v) => {
            if (v === OFF) set(`No chain on ${name}`, undefined)
            else if (v !== CUSTOM) set(`Make ${name} a ${CHAIN_PRESETS[v as ChainPreset].label.toLowerCase()}`, presetChain(v as ChainPreset, chain))
          }}
          options={[
            { value: OFF, label: 'Off (one piece)' },
            ...(Object.keys(CHAIN_PRESETS) as ChainPreset[]).map((id) => ({ value: id, label: CHAIN_PRESETS[id].label })),
            ...(chain && !preset ? [{ value: CUSTOM, label: 'Your own settings' }] : []),
          ]}
        />
      </Field>
      {chain ? (
        <>
          {preset ? <p className="-mt-1 mb-2 pl-[var(--field-label-width)] text-2xs text-fg-subtle">{CHAIN_PRESETS[preset].hint}</p> : null}
          <Field label="Segments" hint="How many times the part repeats, itself included">
            <Slider value={chain.count} min={2} max={24} step={1} withInput inputClassName="w-14" onChange={(v) => set(`Segments of ${name}`, { ...chain, count: Math.round(v) }, 'count')} />
          </Field>
          <Field label="Moves" hint="Follow: trails behind as it moves. Wave: a wave runs along it. Hang: weight and swing. Mix them.">
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {(['follow', 'wave', 'hang'] as const).map((m) => (
                <Checkbox key={m} checked={!!chain[m]} onCheckedChange={(v) => set(`${v ? 'Turn on' : 'Turn off'} ${m} on ${name}`, toggleMove(chain, m, v === true))} label={m[0]!.toUpperCase() + m.slice(1)} />
              ))}
            </div>
          </Field>
          {chain.wave ? (
            <Field label="Wave size" hint="How far each joint bends at the tip">
              <Slider value={chain.wave.amplitude} min={0} max={40} step={1} unit="°" withInput inputClassName="w-14" onChange={(v) => patch('wave', { amplitude: Math.round(v) }, `Wave size of ${name}`, 'amp')} />
            </Field>
          ) : null}
          {chain.hang ? (
            <Field label="Weight" hint="How strongly gravity pulls it down (0 for top-down games)">
              <Slider value={chain.hang.gravity} min={0} max={3} step={0.05} withInput inputClassName="w-14" onChange={(v) => patch('hang', { gravity: Math.round(v * 100) / 100 }, `Weight of ${name}`, 'gravity')} />
            </Field>
          ) : null}
          <More id="character.chain" count={4} changed={!preset}>
            <Field label="Spacing" hint="Pixels from one joint to the next (empty: the picture's length, less a pixel)">
              <NumberField value={chain.spacing ?? 0} min={0} step={0.5} unit="px" onChange={(v) => set(`Spacing of ${name}`, v > 0 ? { ...chain, spacing: v } : withoutKey(chain, 'spacing'), 'spacing')} />
            </Field>
            {chain.wave ? (
              <>
                <Field label="Wave length" hint="Segments per wave: short waves wiggle, long ones sway">
                  <Slider value={chain.wave.length} min={1} max={24} step={0.5} withInput inputClassName="w-14" onChange={(v) => patch('wave', { length: v }, `Wave length of ${name}`, 'length')} />
                </Field>
                <Field label="Wave speed" hint="Waves per second; below zero they run from the tip back">
                  <Slider value={chain.wave.speed} min={-4} max={4} step={0.1} withInput inputClassName="w-14" onChange={(v) => patch('wave', { speed: Math.round(v * 10) / 10 }, `Wave speed of ${name}`, 'speed')} />
                </Field>
              </>
            ) : null}
            {chain.follow ? (
              <>
                <Field label="Most bend" hint="How far one joint can bend while it follows">
                  <Slider value={chain.follow.maxBend} min={5} max={90} step={1} unit="°" withInput inputClassName="w-14" onChange={(v) => patch('follow', { maxBend: Math.round(v) }, `Most bend of ${name}`, 'bend')} />
                </Field>
                <Field label="Straighten" hint="How quickly it returns to its drawn shape (0 stays curved)">
                  <Slider value={chain.follow.straighten} min={0} max={1} step={0.01} withInput inputClassName="w-14" onChange={(v) => patch('follow', { straighten: Math.round(v * 100) / 100 }, `Straighten ${name}`, 'straighten')} />
                </Field>
              </>
            ) : null}
            {chain.hang ? (
              <>
                <Field label="Stiffness" hint="0 a limp rope, 1 keeps its drawn shape">
                  <Slider value={chain.hang.stiffness} min={0} max={1} step={0.01} withInput inputClassName="w-14" onChange={(v) => patch('hang', { stiffness: Math.round(v * 100) / 100 }, `Stiffness of ${name}`, 'stiff')} />
                </Field>
                <Field label="Damping" hint="0 keeps swinging, 1 settles at once">
                  <Slider value={chain.hang.damping} min={0} max={1} step={0.01} withInput inputClassName="w-14" onChange={(v) => patch('hang', { damping: Math.round(v * 100) / 100 }, `Damping of ${name}`, 'damp')} />
                </Field>
              </>
            ) : null}
            <Field label="Taper" hint="Size of the last segment compared with the first (painted art; pixel art looks cleaner with a tip picture)">
              <Slider value={chain.taper ?? 1} min={0.2} max={1.5} step={0.05} withInput inputClassName="w-14" onChange={(v) => set(`Taper ${name}`, Math.abs(v - 1) < 1e-3 ? withoutKey(chain, 'taper') : { ...chain, taper: Math.round(v * 100) / 100 }, 'taper')} />
            </Field>
            <Field label="Draw order">
              <Checkbox checked={!!chain.tipInFront} onCheckedChange={(v) => set(`Draw order of ${name}`, v ? { ...chain, tipInFront: true } : withoutKey(chain, 'tipInFront'))} label="Tip in front" />
            </Field>
            <Field label="Pictures" alignTop hint="Other pictures for the segments after this one (the last repeats) and for the tip">
              <div className="flex min-w-0 flex-col gap-1">
                {(chain.images ?? []).map((src, i) => (
                  <div key={`${sourcePath(src)}-${i}`} className="flex min-w-0 items-center gap-1.5">
                    <PartThumb s={s} source={src} size={16} />
                    <span className="min-w-0 flex-1 truncate text-xs text-fg-muted">Segment {i + 2}{i === (chain.images?.length ?? 0) - 1 ? ' on' : ''}</span>
                    <IconButton label="Remove this picture" icon={Trash2} onClick={() => set(`Remove a picture of ${name}`, (chain.images?.length ?? 0) > 1 ? { ...chain, images: chain.images!.filter((_, k) => k !== i) } : withoutKey(chain, 'images'))} />
                  </div>
                ))}
                {chain.tip ? (
                  <div className="flex min-w-0 items-center gap-1.5">
                    <PartThumb s={s} source={chain.tip} size={16} />
                    <span className="min-w-0 flex-1 truncate text-xs text-fg-muted">Tip</span>
                    <IconButton label="Remove the tip picture" icon={Trash2} onClick={() => set(`Remove the tip of ${name}`, withoutKey(chain, 'tip'))} />
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-1">
                  <ImageButton label="Add a segment picture…" icon={ImagePlus} onPick={(path) => set(`Add a picture to ${name}`, { ...chain, images: [...(chain.images ?? []), relativeTo(s.path, path)] })} />
                  {!chain.tip ? <ImageButton label="Tip picture…" icon={ImagePlus} onPick={(path) => set(`Tip picture of ${name}`, { ...chain, tip: relativeTo(s.path, path) })} /> : null}
                </div>
              </div>
            </Field>
          </More>
        </>
      ) : null}
    </>
  )
}

function withoutKey<T extends object, K extends keyof T>(o: T, key: K): T {
  const { [key]: _gone, ...rest } = o
  return rest as T
}

/** Bending for painted (smooth) parts. */
export function FlexFields({ s, name }: { s: Session; name: string }) {
  const part = s.doc.parts.find((p) => p.name === name)!
  const flex = part.flex
  if (s.doc.style !== 'smooth') return null
  const set = (label: string, next: RigFlex | undefined, merge?: string) => setPartField(s, name, label, { flex: next }, merge ? `flex:${name}:${merge}` : undefined)
  return (
    <>
      <Field label="Bends" hint="The picture curves near its joint instead of hinging, like a mesh in Spine (warm on the stage: where it bends). Give it to both parts of a joint for the smoothest bend.">
        <Checkbox checked={!!flex} onCheckedChange={(v) => set(v ? `Bend ${name} smoothly` : `Stop bending ${name}`, v ? { soft: 0.35 } : undefined)} label="Bends smoothly at its joint" />
      </Field>
      {flex ? (
        <>
          <Field label="Softness" hint="How much of the part near its joint curves">
            <Slider value={flex.soft} min={0.05} max={1} step={0.01} withInput inputClassName="w-14" onChange={(v) => set(`Softness of ${name}`, { ...flex, soft: Math.round(v * 100) / 100 }, 'soft')} />
          </Field>
          <Field label="Breathes" hint="Swells and shrinks gently (a chest, a belly)">
            <Slider value={flex.breathe?.amount ?? 0} min={0} max={0.12} step={0.005} withInput inputClassName="w-14" onChange={(v) => set(`Breathing of ${name}`, v > 0 ? { ...flex, breathe: { amount: Math.round(v * 1000) / 1000, speed: flex.breathe?.speed ?? 0.4 } } : withoutKey(flex, 'breathe'), 'breathe')} />
          </Field>
          {flex.breathe ? (
            <More id="character.flex" count={1}>
              <Field label="Breaths" hint="Breaths per second">
                <Slider value={flex.breathe.speed} min={0.05} max={2} step={0.05} withInput inputClassName="w-14" onChange={(v) => set(`Breathing speed of ${name}`, { ...flex, breathe: { ...flex.breathe!, speed: Math.round(v * 100) / 100 } }, 'breaths')} />
              </Field>
            </More>
          ) : null}
        </>
      ) : null}
    </>
  )
}

/** Legs that step by themselves (the whole character). */
export function LegsSection({ s }: { s: Session }) {
  const doc = s.doc
  const legs = doc.legs
  const candidates = footCandidates(doc)
  const settings = (label: string, change: (d: RigDoc) => RigDoc, merge?: string) => commit(s.path, label, change, merge ? `legs:${merge}` : undefined)
  const setLegs = (label: string, next: RigLegs | undefined, merge?: string) =>
    settings(label, (d) => {
      const { legs: _l, ...rest } = d
      return next ? { ...rest, legs: next } : rest
    }, merge)
  const groupsFor = (feet: string[]) => {
    const composer = new RigComposer(s.lookup)
    return autoGroups(feet, (f) => composer.restEnd(doc, doc.parts.find((p) => p.name === f)!))
  }
  const topDown = !!doc.views && Object.keys(doc.views).length > 0
  return (
    <Section title="Legs that step" icon={Footprints} storageKey="character.legs" defaultOpen={!!legs}>
      {!legs ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-fg-subtle">Creatures with legs (spiders, crabs, insects, animals) can step by themselves: each foot stays planted and steps when it gets too far behind, in turns.</p>
          {candidates.length ? (
            <div>
              <Button size="sm" variant="secondary" icon={Footprints} onClick={() => setLegs(`Legs that step (${candidates.length} feet)`, defaultLegs(candidates, doc.size[1], topDown ? 'top' : 'side', groupsFor(candidates)))}>
                Make {candidates.length === 1 ? '1 foot' : `${candidates.length} feet`} step
              </Button>
            </div>
          ) : (
            <p className="text-xs text-fg-subtle">Give each leg two parts first (an upper leg on the body and a lower leg under it): the lower one's end is the foot.</p>
          )}
        </div>
      ) : (
        <>
          <Field label="Feet" alignTop hint="Lower leg parts whose end is a foot (the leg bends at the joint above)">
            <div className="flex flex-col gap-1">
              {[...new Set([...legs.feet, ...candidates])].map((f) => {
                const on = legs.feet.includes(f)
                return (
                  <Checkbox
                    key={f}
                    checked={on}
                    onCheckedChange={(v) => {
                      const feet = v ? [...legs.feet, f] : legs.feet.filter((x) => x !== f)
                      if (!feet.length) return setLegs('No legs that step', undefined)
                      const groups = groupsFor(feet)
                      const { groups: _g, ...rest } = legs
                      setLegs(`${v ? 'Add' : 'Remove'} foot ${f}`, { ...rest, feet, ...(groups.some((g, i) => g !== i % 2) ? { groups } : {}) })
                    }}
                    label={f}
                  />
                )
              })}
            </div>
          </Field>
          <Field label="Seen from" hint="Side view: feet stand on the ground below. Top-down: feet stay where they were put.">
            <SegmentedControl<string>
              value={legs.ground}
              onValueChange={(v) => setLegs(v === 'top' ? 'Legs seen from above' : 'Legs seen from the side', { ...legs, ground: v as RigLegs['ground'] })}
              options={[
                { value: 'side', label: 'Side' },
                { value: 'top', label: 'Top-down' },
              ]}
            />
          </Field>
          <Field label="Stride" hint="How far a foot gets from its rest spot before it steps">
            <Slider value={legs.stride} min={0.5} max={Math.max(16, Math.round(doc.size[1] / 2))} step={0.5} unit="px" withInput inputClassName="w-14" onChange={(v) => setLegs('Stride', { ...legs, stride: v }, 'stride')} />
          </Field>
          <Field label="Lift" hint="How high a foot lifts while stepping">
            <Slider value={legs.lift} min={0} max={Math.max(8, Math.round(doc.size[1] / 4))} step={0.5} unit="px" withInput inputClassName="w-14" onChange={(v) => setLegs('Lift', { ...legs, lift: v }, 'lift')} />
          </Field>
          <p className="mb-2 text-2xs text-fg-subtle">Play an animation with a ground speed (a walk) to see the gait; in the game the legs follow the real movement.</p>
          <More id="character.legs" count={4}>
            <Field label="Step time" hint="Seconds one step takes">
              <Slider value={legs.stepTime} min={0.05} max={0.6} step={0.01} unit="s" withInput inputClassName="w-14" onChange={(v) => setLegs('Step time', { ...legs, stepTime: Math.round(v * 100) / 100 }, 'time')} />
            </Field>
            <Field label="Body bob" hint="How far the body rises while feet are in the air">
              <Slider value={legs.bob} min={0} max={8} step={0.5} unit="px" withInput inputClassName="w-14" onChange={(v) => setLegs('Body bob', { ...legs, bob: v }, 'bob')} />
            </Field>
            <Field label="Turns" alignTop hint="Feet in the same group step together; the two groups take turns">
              <div className="flex flex-col gap-1">
                {legs.feet.map((f, i) => (
                  <FieldRow key={f}>
                    <span className="min-w-0 flex-1 truncate text-xs text-fg-muted">{f}</span>
                    <SegmentedControl<string>
                      value={String(legs.groups?.[i] ?? i % 2)}
                      onValueChange={(v) => {
                        const groups = legs.feet.map((_, k) => (k === i ? Number(v) : (legs.groups?.[k] ?? k % 2)))
                        const { groups: _g, ...rest } = legs
                        setLegs(`Step group of ${f}`, groups.some((g, k) => g !== k % 2) ? { ...rest, groups } : rest)
                      }}
                      options={[
                        { value: '0', label: 'A' },
                        { value: '1', label: 'B' },
                      ]}
                    />
                  </FieldRow>
                ))}
              </div>
            </Field>
            <div className="flex justify-end">
              <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setLegs('No legs that step', undefined)}>
                Remove legs that step
              </Button>
            </div>
          </More>
        </>
      )}
    </Section>
  )
}

