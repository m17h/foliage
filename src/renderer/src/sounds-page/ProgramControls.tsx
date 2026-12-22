/**
 * Changing a song or sound made by a program by hand: the sliders it was given, the level of every
 * part, its notes when it was written with a score, its takes. The code is never needed for that,
 * and one click away. What is set here is kept when the AI changes the sound.
 */
import { useMemo, useState } from 'react'
import { ChevronDown, Dices, FileCode2, Play, Sparkles, Volume2, VolumeX } from 'lucide-react'
import { Button, Collapse, Field, IconButton, More, Select, Slider, Switch } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useSongs } from '@/music/service'
import { codeFilesOf, knownCode } from '@/music/song-code'
import { openCodeView } from '@/panels/code/code-store'
import { shellStore } from '@/shell/shell-store'
import { transposeKey } from '@shared/music/compile'
import { isProgram, PROGRAM_LIMITS, type SoundPart, type SoundSlider } from '@shared/program/format'
import { followedBy } from '@shared/program/notes'
import { validateProgramSong, type ProgramSong } from '@shared/program/song'
import { validateSound, type SoundDoc } from '@shared/sound/format'
import { askAboutSound, changeSong } from './actions'
import type { SoundItem } from './list'
import { Part } from './Part'
import { playSound } from './player'
import { ScoreEditor } from './ScoreEditor'
import { SoloButton } from './SoloButton'
import { decimalsFor, SongSlider } from './SongSlider'
import { ProgramSourcesPart } from './Sources'
import { useSoundFiles } from './store'

const place = (name: string, index: number): string => (name.includes('/') ? String(index + 1) : name)

type Frame = { kind: 'song'; doc: ProgramSong } | { kind: 'sound'; doc: SoundDoc }
/** Called after a change of a sound that plays once: it plays again, so the change is heard. */
type OnDone = (() => void) | undefined
const andThen = (onDone: OnDone): { onDone?: () => void } => (onDone ? { onDone } : {})

export function ProgramControls({ item }: { item: SoundItem }) {
  const path = item.ref
  const raw = useSoundFiles((s) => s.files[path]?.doc)
  const render = useSongs((s) => s.songs[path]?.render)
  const frame = useMemo((): Frame | null => {
    if (!raw || !isProgram(raw)) return null
    if (item.source === 'song') {
      const read = validateProgramSong(raw)
      return read.ok ? { kind: 'song', doc: read.doc } : null
    }
    const read = validateSound(raw)
    return read.ok ? { kind: 'sound', doc: read.doc } : null
  }, [raw, item.source])
  if (!frame) return null
  const { doc } = frame
  const goesBy = followedBy(codeFilesOf(raw).map((file) => knownCode(file) ?? ''), frame.kind === 'song' && !!frame.doc.score?.length)
  const heard = frame.kind === 'sound' && !doc.loop ? () => void playSound(path) : undefined
  return (
    <>
      <Sliders path={path} sliders={doc.sliders ?? {}} live={frame.kind === 'sound' ? frame.doc.live?.slider : undefined} onDone={heard} />
      <Parts item={item} sections={frame.kind === 'song' ? sectionNames(frame.doc) : []} set={doc.parts ?? []} made={render?.parts ?? []} onDone={heard} noSliders={!Object.keys(doc.sliders ?? {}).length} />
      {frame.kind === 'song' ? (
        <>
          <SongSettings path={path} song={frame.doc} goesBy={goesBy} />
          {frame.doc.sections && frame.doc.sections.length > 1 && goesBy.sections ? <Sections path={path} song={frame.doc} /> : null}
          {frame.doc.layers?.length ? <Layers path={path} song={frame.doc} /> : null}
          {frame.doc.score?.length ? <ScoreEditor path={path} song={frame.doc} /> : null}
        </>
      ) : (
        <SoundSettings path={path} sound={frame.doc} onDone={heard} />
      )}
      <HowMade frame={frame} />
      <ProgramSourcesPart path={path} doc={raw!} song={frame.kind === 'song'} />
    </>
  )
}

/** The sections a part can have a level of its own in: none when there is only one. */
const sectionNames = (song: ProgramSong): string[] => (song.sections && song.sections.length > 1 ? song.sections.map((s) => s.name).filter((name) => !name.includes('/')) : [])

function SongSettings({ path, song, goesBy }: { path: string; song: ProgramSong; goesBy: ReturnType<typeof followedBy> }) {
  const shift = song.transpose ?? 0
  const keys = Array.from({ length: 12 }, (_, i) => i - 5).map((n) => ({ value: String(n), label: song.key ? transposeKey(song.key, n)! : n === 0 ? 'As written' : `${n > 0 ? '+' : ''}${n} semitones` }))
  return (
    <Part title="Song">
      {song.tempo && goesBy.tempo ? (
        <Field label="Tempo" hint="Beats per minute">
          <SongSlider path={path} at="tempo" label="Tempo" value={song.tempo} min={Math.min(50, song.tempo)} max={Math.max(200, song.tempo)} step={1} precision={0} withInput />
        </Field>
      ) : null}
      {goesBy.key ? (
        <Field label="Key" hint="Moves every note of the score together">
          <Select value={String(((((shift + 5) % 12) + 12) % 12) - 5)} options={keys} aria-label="Key" className="flex-1" onValueChange={(v) => changeSong(path, 'Key', [{ at: 'transpose', to: Number(v) }])} />
        </Field>
      ) : null}
      <Field label="Volume" hint="How loud the song is in the game">
        <SongSlider path={path} at="volume" label="Volume" value={song.volume} min={0} max={1} step={0.01} precision={2} reset={0.8} withInput />
      </Field>
      <Field label="Loops" hint="Off: it plays once and rings out">
        <Switch checked={song.loop} aria-label="Loops" onCheckedChange={(on) => changeSong(path, on ? 'Loop the song' : 'Play the song once', [{ at: 'loop', to: on }])} />
      </Field>
    </Part>
  )
}

function Sliders({ path, sliders, live, onDone }: { path: string; sliders: Record<string, SoundSlider>; live: string | undefined; onDone: OnDone }) {
  const list = Object.entries(sliders)
  if (!list.length) return null
  return (
    <Part title="Sliders">
      {list.map(([name, s]) => {
        const step = s.step ?? (s.max - s.min) / 100
        const label = s.label ?? nameOf(name)
        const moved = name !== live ? '' : name === 'distance' ? 'In the game it follows how far away the sound is.' : 'The game moves it while the sound plays; this is where it starts.'
        const about = [s.about ? sentence(s.about) : '', moved].filter(Boolean).join(' ')
        return (
          <div key={name} className="flex flex-col pb-1.5" data-slider={name}>
            <span className="text-sm text-fg-muted">{label}</span>
            <SongSlider path={path} at={`sliders/${name}/value`} label={label} value={s.value} min={s.min} max={s.max} step={step} precision={decimalsFor(step)} withInput {...(s.unit ? { unit: /^[%°]/.test(s.unit) ? s.unit : ` ${s.unit.trim()}` } : {})} {...andThen(onDone)} />
            {about ? <span className="text-xs text-fg-subtle">{about}</span> : null}
          </div>
        )
      })}
    </Part>
  )
}

const sentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1).replace(/[.\s]+$/, '')}.`
/** "engineRpm" as people read it: "Engine rpm". */
const nameOf = (id: string): string => {
  const words = id.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The quietest a part's slider goes, dB. */
const FLOOR = -36

function Parts({ item, sections, set, made, onDone, noSliders }: { item: SoundItem; sections: readonly string[]; set: readonly SoundPart[]; made: readonly string[]; onDone: OnDone; noSliders: boolean }) {
  const path = item.ref
  const [open, setOpen] = useState<string | null>(null)
  const isMade = (name: string): boolean => made.some((n) => n.toLowerCase() === name.toLowerCase())
  // Until it has been made, only what the file lists is known.
  const names = [...made.filter(Boolean), ...set.filter((p) => !isMade(p.name) && (p.file || !made.length)).map((p) => p.name)]
  if (!names.length) {
    if (!made.length) return null
    return (
      <Part title="Parts">
        <p className="text-xs text-fg-subtle">This was made in one piece, so there are no parts to set one by one{noSliders ? ', and it has no sliders' : ''}. The AI can add them and keep how it sounds.</p>
        <Button size="sm" variant="accent" icon={Sparkles} className="self-start" onClick={() => askAboutSound(item, `Keep how it sounds, but return its parts by name${noSliders ? ' and give it sliders for what I am most likely to change' : ''}.`)}>
          Ask AI for parts{noSliders ? ' and sliders' : ''}
        </Button>
      </Part>
    )
  }
  return (
    <Part title="Parts">
      {names.map((name) => {
        const index = set.findIndex((p) => p.name.toLowerCase() === name.toLowerCase())
        const part = set[index]
        const at = `parts/${place(part?.name ?? name, index)}`
        const muted = !!part?.mute
        return (
          <div key={name} data-part={name}>
            <div className="flex h-8 items-center gap-1.5">
              <IconButton
                label={muted ? `Hear ${name}` : `Mute ${name}`}
                icon={muted ? VolumeX : Volume2}
                pressed={muted}
                onClick={() => {
                  changeSong(path, `${name}: ${muted ? 'on' : 'muted'}`, [{ at: `${at}/mute`, to: !muted }])
                  onDone?.()
                }}
              />
              <SoloButton path={path} name={name} />
              <span className={cn('flex min-w-0 flex-1 flex-col leading-tight', muted && 'opacity-50')} title={part?.file ?? name}>
                <span className="truncate text-sm text-fg">{name}</span>
                {part?.layer ? <span className="truncate text-2xs text-fg-subtle">{part.layer}</span> : null}
              </span>
              <div className="w-40 shrink-0">
                <SongSlider path={path} at={`${at}/gain`} label={`${name}: volume`} value={Math.max(FLOOR, Math.min(12, part?.gain ?? 0))} min={FLOOR} max={12} step={0.5} precision={1} reset={0} unit=" dB" withInput dimmed={muted} {...andThen(onDone)} />
              </div>
              {sections.length ? <IconButton label={`${name}: volume in each section`} icon={ChevronDown} aria-expanded={open === name} className={cn('transition-transform duration-100', open === name && 'rotate-180', Object.values(part?.levels ?? {}).some(Boolean) && 'text-accent')} onClick={() => setOpen(open === name ? null : name)} /> : null}
            </div>
            {sections.length ? (
              <Collapse open={open === name}>
                <div className="mb-2 ml-3 flex flex-col gap-1 border-l border-line pl-4">
                  {sections.map((section) => (
                    <Field key={section} label={section} hint="Louder or softer in this section only" data-section={section}>
                      <SongSlider path={path} at={`${at}/levels/${section}`} label={`${name} in ${section}`} value={part?.levels?.[section] ?? 0} min={-24} max={12} step={0.5} precision={1} reset={0} unit=" dB" withInput dimmed={muted} />
                    </Field>
                  ))}
                </div>
              </Collapse>
            ) : null}
          </div>
        )
      })}
    </Part>
  )
}

function Sections({ path, song }: { path: string; song: ProgramSong }) {
  const sections = song.sections!
  const on = sections.filter((s) => s.on !== false).length
  return (
    <Part title="Sections">
      <div className="flex flex-wrap gap-1.5">
        {sections.map((section, i) => {
          const heard = section.on !== false
          const last = heard && on === 1
          return (
            <button
              key={section.name}
              type="button"
              aria-pressed={heard}
              disabled={last}
              title={last ? 'The last section stays on' : heard ? 'Leave this section out' : 'Play this section again'}
              onClick={() => changeSong(path, `Section ${section.name} ${heard ? 'off' : 'on'}`, [{ at: `sections/${place(section.name, i)}/on`, to: !heard }])}
              className={cn('flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors duration-100', heard ? 'border-accent-line bg-accent-soft text-fg' : 'border-line text-fg-subtle hover:text-fg-muted')}
            >
              <span className={heard ? undefined : 'line-through'}>{section.name}</span>
              <span className="text-fg-subtle">{section.bars ? `${section.bars} ${section.bars === 1 ? 'bar' : 'bars'}` : `${section.seconds} s`}</span>
            </button>
          )
        })}
      </div>
    </Part>
  )
}

function Layers({ path, song }: { path: string; song: ProgramSong }) {
  return (
    <Part title="Layers">
      <p className="text-xs text-fg-subtle">The game brings these in when it needs them. On: heard from the start.</p>
      {song.layers!.map((layer, i) => (
        <div key={layer.name} className="flex h-7 items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm text-fg-muted">{layer.name}</span>
          <Switch checked={layer.on !== false} aria-label={`${layer.name} from the start`} onCheckedChange={(on) => changeSong(path, `Layer ${layer.name} ${on ? 'on' : 'off'}`, [{ at: `layers/${place(layer.name, i)}/on`, to: on }])} />
        </div>
      ))}
    </Part>
  )
}

function SoundSettings({ path, sound, onDone }: { path: string; sound: SoundDoc; onDone: OnDone }) {
  const slider = { path, withInput: true, ...andThen(onDone) }
  return (
    <>
      {sound.loop || !sound.code ? null : <Takes path={path} takes={sound.takes ?? 1} onDone={onDone} />}
      <Part title="In the game">
        <Field label="Volume" hint="How loud it is in the game">
          <SongSlider {...slider} at="volume" label="Volume" value={sound.volume} min={0} max={1} step={0.01} precision={2} />
        </Field>
        <More id="sounds.program" changed={sound.near !== undefined}>
          <Field label="Heard within" hint="Further away than this it cannot be heard">
            <SongSlider {...slider} at="radius" label="Heard within" value={sound.radius} min={1} max={Math.max(100, sound.radius)} step={1} precision={0} unit=" m" />
          </Field>
          <Field label="Full until" hint="It keeps its full volume up to this distance, then fades">
            <SongSlider {...slider} at="near" label="Full volume until" value={sound.near ?? 1} min={0.1} max={Math.max(20, (sound.near ?? 1) * 2)} step={0.1} precision={1} unit=" m" />
          </Field>
        </More>
      </Part>
    </>
  )
}

function Takes({ path, takes, onDone }: { path: string; takes: number; onDone: OnDone }) {
  const set = (label: string, at: string, to: number): void => {
    changeSong(path, label, [{ at, to }])
    onDone?.()
  }
  const count = (n: number): void => {
    if (n !== takes) set('How many takes', 'takes', n)
  }
  return (
    <Part title="Takes">
      <p className="text-xs text-fg-subtle">{takes > 1 ? 'Versions of this sound. The game never plays the same one twice in a row.' : 'There is one version. With more, a sound that is heard often does not seem copied.'}</p>
      {takes > 1 ? (
        <div className="flex flex-wrap gap-1 py-0.5" role="group" aria-label="Hear one take">
          {Array.from({ length: takes }, (_, i) => (
            <button key={i} type="button" aria-label={`Play take ${i + 1}`} onClick={() => void playSound(path, { take: i })} className="flex h-6 items-center gap-1.5 rounded-sm border border-line px-2 text-xs text-fg-muted tabular-nums hover:bg-hover hover:text-fg">
              <Play size={9} strokeWidth={2} fill="currentColor" aria-hidden />
              {i + 1}
            </button>
          ))}
        </div>
      ) : null}
      <Field label="How many">
        <HowMany value={takes} onPick={count} />
      </Field>
      <Button size="sm" icon={Dices} className="mt-1 self-start" title="Everything the code leaves to chance falls another way" onClick={() => set('Other takes', 'seed', 1 + Math.floor(Math.random() * 99_999))}>
        Roll again
      </Button>
    </Part>
  )
}

function HowMany({ value, onPick }: { value: number; onPick: (n: number) => void }) {
  const [held, setHeld] = useState<number | null>(null)
  const pick = (n: number): void => {
    setHeld(null)
    onPick(n)
  }
  return <Slider value={held ?? value} min={1} max={PROGRAM_LIMITS.takes} step={1} precision={0} withInput inputClassName="w-16" aria-label="How many takes" onChange={setHeld} onChangeEnd={pick} onCommit={pick} />
}

/** Where it comes from, what that means for changing it, and the way into it. */
function HowMade({ frame: { doc, kind } }: { frame: Frame }) {
  const files = (doc.parts ?? []).filter((p) => p.file).length
  const open = doc.code ?? doc.script
  const written = kind === 'song' && !!doc.score?.length
  const text = !doc.code
    ? `This ${kind} is put together from ${files === 1 ? 'an audio file' : `${files} audio files`}${doc.script ? ' that a script made outside Foliage' : ''}. ${doc.script ? 'To change more than the levels, change the script and run it again, or ask the AI.' : 'For more than the levels, replace the files or ask the AI.'}`
    : kind === 'song' && !written
      ? 'This song was written as code without a score, so its melody and chords cannot be changed by hand. Everything above can. For the rest, ask the AI or open the code.'
      : `This ${kind} is made by code. What you set above stays when the AI changes the code.`
  return (
    <Part title="How it is made">
      <p className="text-xs text-fg-subtle">{text}</p>
      {open ? (
        <Button
          size="sm"
          icon={FileCode2}
          className="self-start"
          title={open}
          onClick={() => {
            shellStore.getState().setScreen('world')
            openCodeView(open)
          }}
        >
          {doc.code ? 'Open code' : 'Open the script'}
        </Button>
      ) : null}
    </Part>
  )
}
