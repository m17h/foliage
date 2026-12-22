/** One sound of the Sounds page: hear it, rename it, replace it everywhere, see where it plays; a song's hand controls (SongControls). */
import { useEffect, useState } from 'react'
import { ArrowUpRight, ChevronDown, CircleAlert, FolderOpen, Library, MapPin, Music2, Replace, Sparkles, Undo2, Upload } from 'lucide-react'
import { Button, Collapse, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, ICON_STROKE, IconButton, InlineText, Slider, Spinner, toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { cn } from '@/lib/cn'
import { playInScene } from '@/music/compose'
import { useSongs } from '@/music/service'
import { fileManagerName, useAppInfo } from '@/shell/platform'
import { openSoundPicker } from '@/sound/SoundPicker'
import { useSceneStore } from '@/store/scene'
import { isSongRef } from '@shared/music/rendered'
import { justHeard, snapped, type Moment } from '@shared/program/moment'
import { askAboutSound, canShowUse, pickReplacement, putBack, renameSound, replaceSound, setSwapVolume, showUse } from './actions'
import { Compare } from './Compare'
import { lengthText, useSoundFacts } from './facts'
import { KIND_LABELS, textOfUse, type SoundItem } from './list'
import { MomentCard } from './MomentCard'
import { placeOf } from './moment-facts'
import { markMoment, momentOf, useMoments } from './moments'
import { Part } from './Part'
import { playerPosition, playSound, seekPlayer, usePlayer } from './player'
import { RoundPlay } from './RoundPlay'
import { ProgramControls } from './ProgramControls'
import { SoloNote } from './SoloButton'
import { SongControls } from './SongControls'
import { soundDocument, undoSounds } from './store'
import { Wave } from './Wave'

export function SoundDetail({ item, mayPlay }: { item: SoundItem; mayPlay: boolean }) {
  const platform = useAppInfo((s) => s.platform)
  const scene = useSceneStore((s) => s.doc)
  const music = item.kind === 'music' && scene && scene.environment.sound?.music !== item.ref
  return (
    <aside aria-label={item.name} data-testid="sound-detail" className="flex w-[380px] shrink-0 flex-col overflow-y-auto border-l border-line">
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <InlineText value={item.name} required maxLength={80} aria-label="Name" className="-ml-1 text-md font-semibold text-fg" onCommit={(name) => renameSound(item.ref, name)} />
            <p className="truncate text-xs text-fg-subtle" title={item.ref}>
              {KIND_LABELS[item.kind]} · {item.source === 'builtin' ? 'comes with Foliage' : item.ref}
            </p>
          </div>
          {item.source === 'builtin' ? null : <IconButton label={`Show in ${fileManagerName(platform)}`} icon={FolderOpen} onClick={() => void bridge.invoke('project:reveal', item.ref)} />}
        </div>

        <Player item={item} heard={item.swap?.to ?? item.ref} />

        <Collapse open={!!item.swap}>
          {item.swap ? (
            <div className="flex flex-col gap-2 rounded-lg border border-accent-line bg-accent-soft p-3" data-testid="sound-swap">
              <div className="flex items-center gap-2">
                <Replace size={14} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-accent" />
                <p className="min-w-0 flex-1 truncate text-sm text-fg" title={item.swap.to}>
                  Plays {item.swapName}
                </p>
                <Button size="sm" icon={Undo2} onClick={() => putBack(item.ref)}>
                  Put back
                </Button>
              </div>
              <SwapVolume path={item.ref} volume={item.swap.volume} />
            </div>
          ) : null}
        </Collapse>

        <Compare item={item} />

        <div className="flex flex-wrap items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" icon={Replace} trailingIcon={ChevronDown} data-testid="replace-sound">
                Replace
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-64">
              <DropdownMenuItem icon={Upload} description="Or drop the file on the sound in the list" onSelect={() => void pickReplacement(item.ref)}>
                With my own file…
              </DropdownMenuItem>
              <DropdownMenuItem
                icon={Library}
                description={item.kind === 'music' ? 'Another piece from this project' : 'Built-in, or one from this project'}
                onSelect={() => openSoundPicker((ref) => void replaceSound(item.ref, ref), { title: `Play something else for ${item.name}`, ...(item.kind === 'music' ? { only: 'music' as const } : {}) })}
              >
                With another sound…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {music ? (
            <Button size="sm" icon={Music2} onClick={() => toast.success(playInScene(item.ref))}>
              Use in scene
            </Button>
          ) : null}
          <Button size="sm" variant="accent" icon={Sparkles} onClick={() => askAboutSound(item)}>
            Ask AI
          </Button>
        </div>
      </div>

      {item.source === 'song' && !item.swap ? <SongControls path={item.ref} /> : null}
      {(item.source === 'song' || item.source === 'recipe') && !item.swap ? <ProgramControls item={item} /> : null}
      <Uses item={item} mayPlay={mayPlay} />
    </aside>
  )
}

function Player({ item, heard }: { item: SoundItem; heard: string }) {
  const facts = useSoundFacts(heard)
  const playing = usePlayer((s) => s.ref === item.ref && !s.loading)
  const updating = usePlayer((s) => s.updating && s.ref === item.ref)
  const playError = usePlayer((s) => (s.ref === null || s.ref === item.ref ? s.error : null))
  const song = useSongs((s) => s.songs[heard])
  const problem = item.error ?? song?.error ?? playError
  // While versions are compared, the one heard is drawn.
  const shape = usePlayer((s) => (s.ref === item.ref ? s.shape : null))
  const drawn = shape ?? song?.render
  const sections = drawn && 'sections' in drawn ? drawn.sections : []
  const { seconds, peaks } = shape ?? facts ?? { seconds: 0, peaks: null }
  // A moment is one of the sound itself, not of what plays instead or of a version of it.
  const own = heard === item.ref && !shape
  const moment = useMoments((s) => (own ? momentOf(item.ref, s) : null))
  const mark = (a: number, b: number, { free, done }: { free: boolean; done: boolean }): Moment => {
    const next = snapped(a, b, placeOf(item.ref, soundDocument(item.ref)), seconds, free)
    if (done) markMoment(item.ref, next)
    return next
  }
  return (
    <>
    <div className="flex flex-col gap-2 rounded-lg border border-line bg-raised p-3">
      <div className="flex items-center gap-3">
        <RoundPlay sound={item.ref} name={item.name} large />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <Wave peaks={peaks} seconds={seconds} position={playerPosition} playing={playing} onSeek={(at) => (playing ? seekPlayer(at) : void playSound(item.ref, { from: at }))} stretch={moment} {...(own ? { onStretch: mark } : {})} className="h-12" />
          {sections.length > 1 ? (
            <div className="flex gap-px" role="group" aria-label="Play from a section">
              {sections.map((s) => (
                <button
                  key={s.start}
                  type="button"
                  title={`Play from ${s.name}`}
                  onClick={() => (playing ? seekPlayer(s.start) : void playSound(item.ref, { from: s.start }))}
                  style={{ flexGrow: s.end - s.start }}
                  className="h-5 min-w-0 basis-0 truncate rounded-sm bg-active px-1 text-2xs text-fg-muted hover:text-fg"
                >
                  {s.name}
                </button>
              ))}
            </div>
          ) : null}
          <div className="flex h-4 items-center justify-between text-xs text-fg-subtle tabular-nums">
            <Clock playing={playing} />
            {updating || song?.rendering ? (
              <span className="flex items-center gap-1.5">
                <Spinner size={11} label={updating ? 'Making your change' : `Preparing the ${isSongRef(heard) ? 'music' : 'sound'}`} />
                {updating ? 'Making your change' : 'Preparing'}
              </span>
            ) : own && !moment && seconds > 0 ? (
              playing ? (
                <Button size="sm" variant="ghost" icon={MapPin} className="-my-1" title="Marks what you just heard, to listen to it closely and change it" onClick={() => markMoment(item.ref, justHeard(playerPosition() ?? 0, placeOf(item.ref, soundDocument(item.ref)), seconds))}>
                  Mark this moment
                </Button>
              ) : (
                <span className="text-fg-faint">Drag to mark a moment</span>
              )
            ) : null}
            <span>{facts ? lengthText(facts.seconds) : facts === null ? 'Length unknown' : ''}</span>
          </div>
        </div>
      </div>
      {problem ? (
        <p role="alert" className="flex items-start gap-1.5 text-xs whitespace-pre-line text-danger">
          <CircleAlert size={12} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{problem}</span>
        </p>
      ) : null}
      {song?.error ? (
        <div className="flex gap-2">
          <Button size="sm" icon={Undo2} onClick={undoSounds}>
            Undo
          </Button>
          <Button size="sm" variant="accent" icon={Sparkles} onClick={() => askAboutSound(item, `This ${isSongRef(heard) ? 'song' : 'sound'} has a mistake and cannot be played:\n${song.error}\nFix it and keep the rest as it is.`)}>
            Fix with AI
          </Button>
        </div>
      ) : null}
      <SoloNote path={item.ref} />
    </div>
    {own ? <MomentCard item={item} seconds={seconds} /> : null}
    </>
  )
}

function Clock({ playing }: { playing: boolean }) {
  const [now, setNow] = useState(0)
  useEffect(() => {
    if (!playing) {
      setNow(0)
      return
    }
    const timer = setInterval(() => setNow(playerPosition() ?? 0), 200)
    return () => clearInterval(timer)
  }, [playing])
  return <span data-testid="sound-clock">{`${Math.floor(now / 60)}:${String(Math.floor(now % 60)).padStart(2, '0')}`}</span>
}

function SwapVolume({ path, volume }: { path: string; volume: number }) {
  const [live, setLive] = useState<number | null>(null)
  return (
    <Field label="Volume" hint="1 is as loud as the original">
      <Slider
        value={live ?? volume}
        min={0}
        max={2}
        step={0.05}
        marks={[1]}
        withInput
        precision={2}
        aria-label="Volume of the replacement"
        onReset={() => setSwapVolume(path, 1)}
        onChange={setLive}
        onChangeEnd={(v) => {
          setLive(null)
          setSwapVolume(path, v)
        }}
        onCommit={(v) => setSwapVolume(path, v)}
      />
    </Field>
  )
}

/** Places shown before "Show more". */
const PLACES = 6

function Uses({ item, mayPlay }: { item: SoundItem; mayPlay: boolean }) {
  const [all, setAll] = useState(false)
  // What cannot follow a replacement comes first.
  const uses = [...item.uses].sort((a, b) => Number(!!b.direct) - Number(!!a.direct))
  const direct = uses.filter((u) => u.direct)
  const fix = (): void =>
    askAboutSound(item, `Play it through the engine (game.sound, game.music) instead of opening the file in ${direct.map((u) => `${u.file}${u.line ? `:${u.line}` : ''}`).join(', ')}, so it can be replaced on the Sounds page. It must sound the same.`)
  return (
    <Part title={uses.length ? `Used in ${uses.length} ${uses.length === 1 ? 'place' : 'places'}` : 'Where it is used'}>
      {item.standsInFor.length ? <p className="text-xs text-fg-muted">Plays in place of {item.standsInFor.join(', ')}.</p> : null}
      {direct.length ? (
        <div className="flex flex-col items-start gap-2 rounded-md bg-warning-soft px-2.5 py-2 text-xs text-fg-muted" data-testid="direct-uses">
          <p>{direct.length === 1 ? 'One place in the code opens this file by itself' : `${direct.length} places in the code open this file by themselves`}, so replacing it is not heard there.</p>
          <Button size="sm" variant="accent" icon={Sparkles} onClick={fix}>
            Fix with AI
          </Button>
        </div>
      ) : null}
      {(all ? uses : uses.slice(0, PLACES)).map((use) => {
        const text = textOfUse(use)
        const shows = canShowUse(use)
        return (
          <button
            key={`${use.file}:${use.line ?? ''}:${use.entity ?? ''}:${text}`}
            type="button"
            disabled={!shows}
            title={shows ? `Go to it: ${text}` : text}
            onClick={() => void showUse(use)}
            className={cn('group/use -mx-1.5 flex h-6 min-w-0 items-center gap-1.5 rounded-sm px-1.5 text-left text-xs text-fg-muted', shows && 'hover:bg-hover hover:text-fg')}
          >
            <span className="min-w-0 flex-1 truncate">{text}</span>
            {use.direct ? <span className="shrink-0 text-warning">not replaced</span> : null}
            {shows ? <ArrowUpRight size={12} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 opacity-0 group-hover/use:opacity-100" /> : null}
          </button>
        )
      })}
      {uses.length > PLACES && !all ? (
        <Button size="sm" variant="ghost" className="self-start" onClick={() => setAll(true)}>
          Show {uses.length - PLACES} more
        </Button>
      ) : null}
      {!uses.length && !item.standsInFor.length ? (
        <p className="text-xs text-fg-subtle">{mayPlay ? 'No use was found, but some code picks its sounds while the game runs, so it may still play.' : 'Nothing in the game plays it.'}</p>
      ) : null}
    </Part>
  )
}
