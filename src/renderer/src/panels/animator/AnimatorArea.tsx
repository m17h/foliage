/**
 * The Model section's Animator area: what a character does in each
 * situation (standing, walking, running, jumping, attacking, getting hit),
 * each with its clip, a tiny moving preview and the animation picker, plain
 * warnings, getting missing animations from the installed packs, and "Try
 * it" (drive the character in the viewport without playing). The other
 * situations, blend time and gait speeds are one step away under More.
 *
 * A character model that is not a character yet shows one row instead:
 * "Make playable", which does what the agent's set_up_character does.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Gamepad2, Play, RotateCcw, Square, X } from 'lucide-react'
import { assignClips, labelOf, SITUATIONS, type Assignment, type SituationId } from '@shared/animator'
import type { CharacterKind } from '@shared/animator/rpc'
import { CharacterAnimator, ModelView, type ModelTemplate } from '@runtime/render/models'
import { ModelComponentSchema } from '@shared/scene'
import { editorModelAssets } from '@/lib/model-assets'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, IconButton, More, Popover, PopoverContent, PopoverTrigger, toast } from '@/components/ui'
import { cn } from '@/lib/cn'
import { characterTryStore } from '@/viewport/character-try'
import { AnimationPicker } from '../motion/AnimationPicker'
import { previewKey, watchPreview } from '../motion/clip-previews'
import { useEntitySlice } from '../inspector/edit'
import { SectionNote } from '../inspector/section-kit'
import { copyPackClips, KIND_SITUATIONS, modelCandidates, planAnimator, readAnimatorFile, writeAnimatorFile, type AnimatorPlan } from './animator-plan'

const KIND_OF: Record<string, CharacterKind> = { ThirdPersonCharacter: 'third-person', FirstPersonCharacter: 'first-person', Wanderer: 'npc' }

const HINTS: Partial<Record<SituationId, string>> = {
  idle: 'Plays when the character stands still',
  walk: 'Blended with running by speed; played faster or slower so the feet don’t slide',
  run: 'The usual movement speed',
  jump: 'Plays from the push-off when it jumps, then the fall',
  attack: 'Several clips play in turn (a combo). Over the upper body while moving',
  hit: 'A flinch over the upper body; the legs keep going',
}

/** Changes one situation in the model's animator file (null: back to automatic). */
async function setSituation(model: string, situation: string, value: string | string[] | null): Promise<void> {
  const { file, error } = await readAnimatorFile(model)
  if (error) throw new Error(`The animator file can’t be read (${error}); fix or delete it first.`)
  const clips = { ...(file.clips ?? {}) }
  if (value === null) delete clips[situation]
  else clips[situation] = value
  await writeAnimatorFile(model, { ...file, clips })
}

async function run(label: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn()
  } catch (error) {
    toast.error(label, { description: error instanceof Error ? error.message : String(error) })
  }
}

// --- tiny preview -----------------------------------------------------------------------------

const THUMB = 24

/** The clip's first frame; it moves while the pointer is over it. */
function ClipThumb({ model, version, template, clip }: { model: string; version: number; template: ModelTemplate; clip: string | undefined }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [frames, setFrames] = useState<readonly ImageBitmap[]>([])
  const [hover, setHover] = useState(false)
  const size = THUMB * 2
  useEffect(() => {
    setFrames([])
    if (!clip) return
    return watchPreview(previewKey(model, version, clip, size), template, clip, size, (f) => setFrames([...f]))
  }, [model, version, template, clip, size])
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    let i = 0
    const draw = () => {
      ctx.clearRect(0, 0, size, size)
      const f = frames[i % Math.max(1, frames.length)]
      if (f) ctx.drawImage(f, 0, 0, size, size)
    }
    draw()
    if (!hover || frames.length < 2) return
    const timer = setInterval(() => {
      i++
      draw()
    }, 110)
    return () => clearInterval(timer)
  }, [frames, hover, size])
  return (
    <canvas
      ref={canvas}
      width={size}
      height={size}
      aria-hidden
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      className={cn('size-6 shrink-0 rounded-sm bg-raised', !clip && 'opacity-40')}
    />
  )
}

// --- rows -------------------------------------------------------------------------------------

/** Situations that play several clips in turn (a combo, varied flinches). */
const VARIANT_SITUATIONS: readonly SituationId[] = ['attack', 'hit']

type Change = (situation: SituationId, value: string | string[] | null) => void

function SituationRow({ id, a, model, version, template, onChange }: { id: SituationId; a: Assignment; model: string; version: number; template: ModelTemplate; onChange: Change }) {
  const clips = a.clips[id]
  const how = a.how[id]
  const fallback = a.fallbacks[id]
  const shown = clips[0] ?? (fallback ? a.clips[fallback][0] : undefined)
  const empty = how === 'off' ? 'Nothing' : fallback ? `Nothing yet: uses ${labelOf(fallback).toLowerCase()}` : 'Nothing yet'
  const variants = VARIANT_SITUATIONS.includes(id)
  return (
    <Field label={labelOf(id)} hint={HINTS[id] ?? `What the character plays when ${labelOf(id).toLowerCase()}`}>
      <ClipThumb model={model} version={version} template={template} clip={shown} />
      <AnimationPicker
        template={template}
        value={clips[0] ?? ''}
        missing={false}
        emptyLabel="Nothing"
        emptyValueLabel={empty}
        // The first of several: the others stay.
        onPick={(name) => onChange(id, variants && clips.length > 1 && name ? [name, ...clips.slice(1).filter((c) => c !== name)] : name)}
      />
      {variants && clips.length > 0 ? <VariantList id={id} clips={clips} template={template} onChange={onChange} /> : null}
      {how === 'set' || how === 'off' ? <IconButton label="Back to the automatic choice" icon={RotateCcw} onClick={() => onChange(id, null)} /> : null}
    </Field>
  )
}

/** The clips a situation plays in turn: reorder, remove, add. One step away from the row (its "+N" button). */
function VariantList({ id, clips, template, onChange }: { id: SituationId; clips: string[]; template: ModelTemplate; onChange: Change }) {
  const [open, setOpen] = useState(false)
  const set = (next: string[]) => onChange(id, next.length ? next : '')
  const move = (i: number, d: -1 | 1) => {
    const next = [...clips]
    const [c] = next.splice(i, 1)
    next.splice(i + d, 0, c!)
    set(next)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${labelOf(id)}: ${clips.length} animation${clips.length === 1 ? '' : 's'} in turn`}
          title="Animations played in turn"
          className="h-6 shrink-0 rounded-sm px-1 text-xs text-fg-subtle tabular hover:bg-hover hover:text-fg-muted"
        >
          {clips.length > 1 ? `+${clips.length - 1}` : '+'}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-72 flex-col gap-1.5">
        <p className="text-xs text-fg-subtle">{labelOf(id)} plays these in turn{id === 'attack' ? ' (a combo: each press the next one)' : ''}.</p>
        <ol className="flex flex-col gap-0.5">
          {clips.map((clip, i) => (
            <li key={clip} className="flex h-6 items-center gap-1 text-sm">
              <span className="w-4 shrink-0 text-right text-xs text-fg-subtle tabular">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-fg">{clip}</span>
              <IconButton label="Earlier" icon={ArrowUp} disabled={i === 0} onClick={() => move(i, -1)} />
              <IconButton label="Later" icon={ArrowDown} disabled={i === clips.length - 1} onClick={() => move(i, 1)} />
              <IconButton label={`Remove ${clip}`} icon={X} onClick={() => set(clips.filter((c) => c !== clip))} />
            </li>
          ))}
        </ol>
        {clips.length < 12 ? (
          <AnimationPicker
            template={template}
            value=""
            missing={false}
            emptyLabel="Nothing"
            emptyValueLabel="Add another…"
            onPick={(name) => name && !clips.includes(name) && set([...clips, name])}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

// --- the area ---------------------------------------------------------------------------------

export const AnimatorArea = memo(function AnimatorArea({ ids, model, template, version }: { ids: readonly string[]; model: string; template: ModelTemplate; version: number }) {
  const behaviorSets = useEntitySlice(ids, (e) => e.components.behaviors)
  const kind = useMemo(() => {
    for (const set of behaviorSets) for (const name of Object.keys(set ?? {})) if (KIND_OF[name]) return KIND_OF[name]!
    return null
  }, [behaviorSets])
  const isCharacter = kind !== null || template.animatorFile !== null
  if (!isCharacter) return <MakePlayable ids={ids} />
  return <AnimatorList ids={ids} model={model} template={template} version={version} kind={kind ?? 'third-person'} />
})

function MakePlayable({ ids }: { ids: readonly string[] }) {
  const [busy, setBusy] = useState(false)
  const make = (as: CharacterKind) => {
    setBusy(true)
    void run('The character could not be set up', async () => {
      const { characterHandlers } = await import('@/engine-rpc/character-handlers')
      const results = []
      for (const id of ids) results.push(await characterHandlers['character.setup']({ entity: id, as }))
      const copied = results.reduce((n, r) => n + r.copied.length, 0)
      const warnings = results.flatMap((r) => r.warnings)
      toast.success(ids.length > 1 ? 'The characters are ready' : 'The character is ready', {
        description: `${copied ? `Added ${copied} animation${copied === 1 ? '' : 's'} from the animation packs. ` : ''}${warnings[0] ?? 'Press Play, or Try it here.'}`,
      })
    }).finally(() => setBusy(false))
  }
  return (
    <Field label="Character" hint="Turns this model into a character that moves and animates by itself">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="secondary" icon={Gamepad2} trailingIcon={ChevronDown} loading={busy}>
            Make playable
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={() => make('third-person')}>Player, seen from behind</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => make('first-person')}>Player, through its eyes</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => make('npc')}>Walks around on its own</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => make('none')}>Just its animations</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </Field>
  )
}

function AnimatorList({ ids, model, template, version, kind }: { ids: readonly string[]; model: string; template: ModelTemplate; version: number; kind: CharacterKind }) {
  const wanted = kind === 'none' || kind === 'platformer' || kind === 'top-down' ? KIND_SITUATIONS['third-person'] : KIND_SITUATIONS[kind]
  // What plays now (the model's own clips and its file), and what the packs could add.
  const now = useMemo(() => assignClips(modelCandidates(template), template.animatorFile, wanted), [template, wanted])
  const [plan, setPlan] = useState<AnimatorPlan | null>(null)
  const [getting, setGetting] = useState(false)
  const trying = characterTryStore((s) => s.id)
  const primary = ids[ids.length - 1]!
  useEffect(() => {
    let live = true
    setPlan(null)
    void planAnimator(model, template, wanted).then((p) => live && setPlan(p)).catch(() => {})
    return () => {
      live = false
    }
  }, [model, template, wanted])

  const change: Change = (situation, value) => void run('The animator file could not be changed', () => setSituation(model, situation, value))
  const first = SITUATIONS.filter((s) => s.first).map((s) => s.id)
  const rest = SITUATIONS.filter((s) => !s.first).map((s) => s.id)
  const missing = plan?.missing ?? []
  const missingCount = missing.reduce((n, m) => n + m.clips.length, 0)
  const warnings = now.warnings
  const getMissing = () => {
    setGetting(true)
    void run('The animations could not be added', async () => {
      const copied = await copyPackClips(model, missing.flatMap((m) => m.clips))
      toast.success(`Added ${copied.length} animation${copied.length === 1 ? '' : 's'}`, { description: 'Copied from the animation packs into assets/motion/.' })
    }).finally(() => setGetting(false))
  }
  const tryIt = () => {
    if (trying === primary) characterTryStore.getState().stop()
    else characterTryStore.getState().start(primary)
  }

  return (
    <div role="group" aria-label="Animator" className="mt-1 flex flex-col gap-1 border-t border-line pt-1.5">
      <div className="flex h-6 items-center justify-between">
        <h4 className="text-2xs font-semibold tracking-wide text-fg-subtle uppercase select-none">Animator</h4>
        <Button size="sm" variant={trying === primary ? 'secondary' : 'ghost'} icon={trying === primary ? Square : Play} onClick={tryIt}>
          {trying === primary ? 'Stop trying' : 'Try it'}
        </Button>
      </div>
      {first.map((id) => (
        <SituationRow key={id} id={id} a={now} model={model} version={version} template={template} onChange={change} />
      ))}
      {warnings.length ? <SectionNote tone="warning">{warnings.join(' ')}</SectionNote> : null}
      {missingCount > 0 ? (
        <div className="flex items-center justify-between gap-2 pl-[var(--field-label-width,80px)]">
          <span className="min-w-0 truncate text-xs text-fg-subtle">{missing.map((m) => labelOf(m.situation)).join(', ')} can come from the animation packs.</span>
          <Button size="sm" variant="secondary" loading={getting} onClick={getMissing}>
            Get {missingCount}
          </Button>
        </div>
      ) : null}
      <More id="animator.situations" count={rest.length}>
          {rest.map((id) => (
            <SituationRow key={id} id={id} a={now} model={model} version={version} template={template} onChange={change} />
          ))}
          {!now.clips.walkBack.length && !now.clips.strafeLeft.length && !now.clips.strafeRight.length ? (
            <SectionNote>No backward or sideways animations: the character turns to face where it moves. A model with clips like “Strafe_Left” or “Walk_Back” uses them by itself.</SectionNote>
          ) : null}
          <GaitNote model={model} template={template} a={now} />
          <SectionNote>Choices you make are saved in {model.replace(/\.(glb|gltf)$/i, '')}.animator.json; everything else is chosen from the clips’ names and motion.</SectionNote>
      </More>
    </div>
  )
}

/** The speeds at which the feet of walk, run and sprint don't slide (what the movement blends by), measured from the clips. */
function GaitNote({ model, template, a }: { model: string; template: ModelTemplate; a: Assignment }) {
  const speeds = useMemo(() => {
    const view = new ModelView(editorModelAssets())
    view.apply(ModelComponentSchema.parse({ file: model }))
    const anim = new CharacterAnimator(view)
    const out = (['walk', 'run', 'sprint'] as const).filter((g) => a.clips[g].length).map((g) => `${labelOf(g).toLowerCase()} ${anim.speedOf(g).toFixed(1)} m/s`)
    anim.dispose()
    view.dispose()
    return out
  }, [model, template, a])
  if (!speeds.length) return null
  return <SectionNote>Feet stay planted at {speeds.join(', ')} (at the model’s own size). Other speeds blend between them and play faster or slower.</SectionNote>
}
