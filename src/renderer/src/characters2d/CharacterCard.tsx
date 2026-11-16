/**
 * What the engine's 2D character behaviors add to their cards:
 *   - "Moves": platformer or top-down, one control (the behavior is swapped,
 *     its settings kept);
 *   - "Art": the built-in character, with "Use my own art…" (pick art from
 *     the project, start a layered character, or redraw the built-in one in
 *     Pixel Studio); the behavior stays;
 *   - "Which animation plays when": each situation with a little frame of
 *     what plays and a menu of the sprite's animations (Automatic finds them
 *     by name), the first few shown, the rest under More.
 */
import { memo, useMemo, useState } from 'react'
import { Brush, ImagePlus, PersonStanding, Sparkles, UserRoundPlus } from 'lucide-react'
import { startFlow } from '@/learn/flows/store'
import type { BehaviorInfo } from '@shared/behavior'
import { clipForFacing, NONE_CHOICE, planAnimations, SITUATION_LABELS, type Situation2D } from '@shared/character2d/animations'
import { builtinSpriteName, isBuiltinSprite } from '@shared/character2d/placeholder'
import { frameIndex } from '@shared/sprite'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Field,
  More,
  Popover,
  PopoverAnchor,
  PopoverContent,
  SegmentedControl,
  Select,
} from '@/components/ui'
import { commitEntities, describeEntities, useEntitySlice } from '@/panels/inspector/edit'
import { setParamPatch, type Overrides } from '@/panels/inspector/behavior-model'
import { SectionNote } from '@/panels/inspector/section-kit'
import { FrameView } from '@/panels/sprites/FrameView'
import { ImagePicker } from '@/panels/sprites/ImagePicker'
import { useSpriteSource } from '@/panels/sprites/sprite-assets'
import { characterKindOf, setCharacterKind } from './actions'
import { drawOverBuiltin, startLayeredCharacter, swapArt } from './art'

/** Behaviors whose cards get these parts. */
export const CHARACTER_2D_BEHAVIORS = ['PlatformerCharacter', 'TopDownCharacter', 'Patroller', 'Enemy', 'Companion'] as const
export const ANIMATIONS_GROUP = 'Which animation plays when'

/** Situation of each "play…" parameter. */
const PARAM_SITUATION: Record<string, Situation2D> = {
  playIdle: 'idle',
  playWalk: 'walk',
  playRun: 'run',
  playJump: 'jump',
  playFall: 'fall',
  playLand: 'land',
  playClimb: 'climb',
  playWallSlide: 'wallSlide',
  playDash: 'dash',
  playHurt: 'hurt',
  playInteract: 'interact',
  playDie: 'die',
  playAttack: 'attack',
  playShoot: 'shoot',
  playBlock: 'block',
}
/** Shown before More: what everyone sees the character do. */
const FIRST: readonly string[] = ['playIdle', 'playWalk', 'playRun', 'playJump', 'playFall', 'playAttack']

const AUTO = '\u0000auto'

/** "Moves" and "Art" rows at the top of a 2D character's card. */
export const Character2DCardTop = memo(function Character2DCardTop({ name, ids }: { name: string; ids: readonly string[] }) {
  const kinds = useEntitySlice(ids, (e) => characterKindOf(e.components.behaviors as Record<string, unknown> | undefined))
  const images = useEntitySlice(ids, (e) => e.components.sprite?.image ?? '')
  const kind = kinds[kinds.length - 1]
  const image = images[images.length - 1] ?? ''
  const isPlayer = name === 'PlatformerCharacter' || name === 'TopDownCharacter'
  return (
    <>
      {isPlayer && kind ? (
        // The whole width: the two words must read in a narrow inspector.
        <SegmentedControl
          aria-label="Moves like"
          size="sm"
          fullWidth
          value={kind}
          options={[
            { value: 'platformer', label: 'Platformer', tooltip: 'Runs and jumps, seen from the side. The scene’s things fall down' },
            { value: 'top-down', label: 'Top-down', tooltip: 'Walks every way, seen from above. Nothing falls in the scene' },
          ]}
          onValueChange={(next: 'platformer' | 'top-down') => next !== kind && setCharacterKind(ids, next)}
        />
      ) : null}
      {isBuiltinSprite(image) ? <ArtRow ids={ids} image={image} /> : null}
    </>
  )
})

/** The built-in character's row: what it is and "Use my own art…". */
function ArtRow({ ids, image }: { ids: readonly string[]; image: string }) {
  const [picking, setPicking] = useState(false)
  return (
    <Field label="Art" hint={`${builtinSpriteName(image)}: drawn by the engine, so it works before you have art`}>
      <Popover open={picking} onOpenChange={setPicking}>
        <DropdownMenu>
          <PopoverAnchor asChild>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="secondary" icon={ImagePlus} className="min-w-0 flex-1">
                Use my own art…
              </Button>
            </DropdownMenuTrigger>
          </PopoverAnchor>
          <DropdownMenuContent align="end" className="min-w-60" onCloseAutoFocus={(event: Event) => event.preventDefault()}>
            <DropdownMenuItem icon={ImagePlus} onSelect={() => window.setTimeout(() => setPicking(true), 60)}>
              Pick art from the project…
            </DropdownMenuItem>
            <DropdownMenuItem icon={PersonStanding} onSelect={() => startLayeredCharacter(ids)}>
              New layered character…
            </DropdownMenuItem>
            <DropdownMenuItem icon={Brush} onSelect={() => void drawOverBuiltin(ids, image)}>
              Redraw this one in Pixel Studio
            </DropdownMenuItem>
            <DropdownMenuItem icon={UserRoundPlus} onSelect={() => startFlow('pixel-from-3d', { characterIds: [...ids] })}>
              Bake it from a 3D model…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <PopoverContent align="end" className="w-72 p-0">
          <ImagePicker
            value={null}
            aria-label="Art for the character"
            onPick={(path) => {
              setPicking(false)
              if (path) void swapArt(ids, path)
            }}
          />
        </PopoverContent>
      </Popover>
    </Field>
  )
}

/** "Which animation plays when": the card's animation group, drawn as a list of situations. */
export const AnimationChoices = memo(function AnimationChoices({
  name,
  ids,
  info,
  keys,
  overridesList,
}: {
  name: string
  ids: readonly string[]
  info: BehaviorInfo
  keys: readonly string[]
  overridesList: readonly (Overrides | undefined)[]
}) {
  const images = useEntitySlice(ids, (e) => e.components.sprite?.image ?? '')
  const image = images[images.length - 1] ?? ''
  const sameImage = images.every((i) => i === image)
  const source = useSpriteSource(sameImage ? image : '')
  const primary = overridesList[overridesList.length - 1]
  const topDown = name === 'TopDownCharacter'
  const ready = source.status === 'ready' ? source : null
  const names = useMemo(() => (ready ? Object.keys(ready.sheet.animations) : []), [ready])
  const directions = useMemo(() => (ready ? [...new Set([...(ready.sheet.directions ?? []), ...Object.keys(ready.sheet.mirror ?? {})])] : []), [ready])
  const choices = useMemo(() => {
    const out: Partial<Record<Situation2D, string>> = {}
    for (const key of keys) {
      const s = PARAM_SITUATION[key]
      const v = primary?.[key]
      if (s && typeof v === 'string') out[s] = v
    }
    return out
  }, [keys, primary])
  const plan = useMemo(() => planAnimations(names, { directions, choices }), [names, directions, choices])
  const bases = useMemo(() => {
    const out = new Set<string>()
    for (const n of names) {
      if (n.startsWith('_')) continue
      const at = n.lastIndexOf('@')
      out.add(at > 0 && directions.includes(n.slice(at + 1)) ? n.slice(0, at) : n)
    }
    return [...out]
  }, [names, directions])

  const set = (key: string, value: string) => {
    const spec = info.params[key]
    if (!spec) return
    const label = SITUATION_LABELS[PARAM_SITUATION[key]!]
    commitEntities(() => `Play ${value === '' ? 'the automatic animation' : value === NONE_CHOICE ? 'nothing' : `“${value}”`} for ${label.toLowerCase()} on ${describeEntities(ids)}`, ids, (e) => setParamPatch(e, name, key, spec, value))
  }

  /** A clip's first frame, for the row's thumbnail. */
  const thumb = (s: Situation2D) => {
    if (!ready) return null
    const p = plan[s]
    if (!p.animation) return null
    const facing = topDown ? 'down' : 'right'
    const choice = p.facings ? clipForFacing(p.facings, facing) : null
    const clipName = choice?.clip ?? p.animation
    const anims = ready.sheet.animations
    const clip = anims[clipName] ?? anims[`${clipName}@${facing}`] ?? anims[`${clipName}@down`] ?? Object.entries(anims).find(([k]) => k.startsWith(`${clipName}@`))?.[1]
    const first = clip?.frames[0]
    if (first === undefined) return null
    const index = typeof first === 'number' ? first : frameIndex(ready.sheet, first, ready.frames.length)
    const rect = ready.frames[index]
    return rect ? { rect, flip: !!choice?.flip } : null
  }

  const row = (key: string) => {
    const s = PARAM_SITUATION[key]
    if (!s) return null
    const p = plan[s]
    const stored = typeof primary?.[key] === 'string' ? (primary[key] as string) : ''
    const value = stored === '' ? AUTO : stored
    // A fallback reads the same in the narrow field; the row's hint says where it comes from.
    const automatic = p.how === 'auto' || p.how === 'fallback' ? `Automatic: ${p.animation}` : 'Automatic: nothing yet'
    const t = thumb(s)
    const options = [
      { value: AUTO, label: automatic },
      'separator' as const,
      ...bases.map((b) => ({ value: b, label: b })),
      ...(stored && stored !== NONE_CHOICE && !bases.includes(stored) ? [{ value: stored, label: `${stored} (not in this art)` }] : []),
      'separator' as const,
      { value: NONE_CHOICE, label: 'Nothing (keep what plays)' },
    ]
    return (
      <Field key={key} label={info.params[key]?.label ?? SITUATION_LABELS[s]} hint={p.how === 'fallback' && p.from ? `The art has nothing for this yet, so it plays what ${SITUATION_LABELS[p.from].toLowerCase()} plays` : `What plays when it is ${SITUATION_LABELS[s].toLowerCase()}`}>
        <FrameView image={ready?.image.bitmap ?? null} rect={t?.rect ?? null} width={24} height={24} flipX={t?.flip} className="rounded-sm bg-raised" />
        <Select<string> size="sm" className="min-w-0 flex-1" aria-label={SITUATION_LABELS[s]} value={value} options={options} onValueChange={(v) => set(key, v === AUTO ? '' : v)} />
      </Field>
    )
  }

  const first = keys.filter((k) => FIRST.includes(k))
  const rest = keys.filter((k) => !FIRST.includes(k))
  const restChanged = rest.some((k) => typeof primary?.[k] === 'string' && primary[k] !== '')
  return (
    <div role="group" aria-label={ANIMATIONS_GROUP} className="mt-1 flex flex-col gap-1 border-t border-line pt-1.5">
      <h4 className="flex h-6 items-center text-2xs font-semibold tracking-wide text-fg-subtle uppercase select-none">{ANIMATIONS_GROUP}</h4>
      {ready && !bases.length ? (
        <SectionNote>
          <Sparkles size={12} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" />
          This art has no animations, so it just turns to face where it goes. Animations named idle, walk, run, jump… are used by themselves.
        </SectionNote>
      ) : (
        <>
          {first.map(row)}
          {rest.length ? (
            <More id={`character2d.animations.${name}`} count={rest.length} changed={restChanged}>
              {rest.map(row)}
              <SectionNote>Automatic picks animations by their names (walk, Walking, move_down, walk-s, run@left…); art drawn facing down, up and to one side turns by itself.</SectionNote>
            </More>
          ) : null}
        </>
      )}
    </div>
  )
})
