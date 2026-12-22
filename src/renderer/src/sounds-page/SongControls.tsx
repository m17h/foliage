/**
 * Changing a song by hand: its tempo, key and volume, each instrument, which sections play and
 * which layers start on. Every change is heard while it plays and is one undo step; the AI keeps
 * what was set here.
 */
import { useMemo, useState } from 'react'
import { ChevronDown, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react'
import { Collapse, Field, IconButton, More, Popover, PopoverContent, PopoverTrigger, SearchList, Select, Slider, Switch } from '@/components/ui'
import { cn } from '@/lib/cn'
import { transposeKey } from '@shared/music/compile'
import { instrumentLabel, instrumentList, kitPieces, validateSong, type SongDoc, type SongTrack } from '@shared/music/format'
import { needsCredit } from '@shared/music/sources'
import { changeSong, songGesture } from './actions'
import { Part } from './Part'
import { CreditSwitch, SongSourcesPart, useCreditFree } from './Sources'
import { useSoundFiles } from './store'

/** A track, section or layer in a change's place; one with a slash in its name goes by its number. */
const place = (name: string, index: number): string => (name.includes('/') ? String(index + 1) : name)

export function SongControls({ path }: { path: string }) {
  const raw = useSoundFiles((s) => s.files[path]?.doc)
  const parsed = useMemo(() => validateSong(raw), [raw])
  return parsed.ok ? <Controls path={path} song={parsed.doc} /> : null
}

interface Props {
  path: string
  song: SongDoc
}

interface SongSliderProps {
  path: string
  /** The place in the song it changes. */
  at: string
  label: string
  value: number
  /** Where a double-click goes back to. */
  reset?: number
  min: number
  max: number
  step: number
  precision?: number
  unit?: string
  withInput?: boolean
  dimmed?: boolean
}

function SongSlider({ path, at, label, value, reset, ...range }: SongSliderProps) {
  return (
    <Slider
      value={value}
      aria-label={label}
      inputClassName="w-16"
      {...(reset === undefined ? {} : { marks: [reset], onReset: () => changeSong(path, label, [{ at, to: reset }]) })}
      {...range}
      {...songGesture(path, label, at)}
    />
  )
}

function Controls({ path, song }: Props) {
  const shift = song.transpose ?? 0
  const keys = Array.from({ length: 12 }, (_, i) => i - 5).map((n) => ({ value: String(n), label: song.key ? transposeKey(song.key, n)! : n === 0 ? 'As written' : `${n > 0 ? '+' : ''}${n} semitones` }))
  // Written further away than the list goes: the same key, an octave off.
  const shown = String(((((shift + 5) % 12) + 12) % 12) - 5)
  return (
    <>
      <Part title="Song">
        <Field label="Tempo" hint="Beats per minute">
          <SongSlider path={path} at="tempo" label="Tempo" value={song.tempo} min={Math.min(50, song.tempo)} max={Math.max(200, song.tempo)} step={1} precision={0} withInput />
        </Field>
        <Field label="Key" hint="Moves every melody and chord together">
          <Select value={shown} options={keys} aria-label="Key" className="flex-1" onValueChange={(v) => changeSong(path, 'Key', [{ at: 'transpose', to: Number(v) }])} />
        </Field>
        <Field label="Volume" hint="How loud the song is in the game">
          <SongSlider path={path} at="volume" label="Volume" value={song.volume} min={0} max={1} step={0.01} precision={2} reset={0.8} withInput />
        </Field>
        <More id="sounds.song" changed={!song.loop || !!song.loopFrom || !!song.swing || !!song.humanize}>
          <Field label="Loops" hint="Off: it plays once and rings out">
            <Switch checked={song.loop} aria-label="Loops" onCheckedChange={(on) => changeSong(path, on ? 'Loop the song' : 'Play the song once', [{ at: 'loop', to: on }])} />
          </Field>
          {song.loop && song.sections && song.sections.length > 1 ? (
            <Field label="Goes round to" hint="Where it goes on after the end. What comes before plays once">
              <Select
                value={song.loopFrom ?? song.sections[0]!.name}
                options={song.sections.map((s, i) => ({ value: s.name, label: i ? s.name : `${s.name} (the start)` }))}
                aria-label="Goes round to"
                className="flex-1"
                onValueChange={(name) => changeSong(path, 'Where the song goes round', [{ at: 'loopFrom', to: name === song.sections![0]!.name ? null : name }])}
              />
            </Field>
          ) : null}
          <Field label="Swing" hint="0 is straight; more gives a lilt">
            <SongSlider path={path} at="swing" label="Swing" value={song.swing ?? 0} min={0} max={1} step={0.01} precision={2} reset={0} withInput />
          </Field>
          <Field label="Loose timing" hint="How far notes stray from the beat, in milliseconds, as when people play">
            <SongSlider path={path} at="humanize/timing" label="Loose timing" value={song.humanize?.timing ?? 0} min={0} max={30} step={1} precision={0} withInput />
          </Field>
        </More>
      </Part>
      <Part title="Instruments">
        {song.tracks.map((track, i) => (
          <Track key={track.name} path={path} song={song} track={track} index={i} />
        ))}
      </Part>
      {song.sections && song.sections.length > 1 ? <Sections path={path} song={song} /> : null}
      {song.layers?.length ? (
        <Part title="Layers">
          <p className="text-xs text-fg-subtle">The game brings these in when it needs them. On: heard from the start.</p>
          {song.layers.map((layer, i) => (
            <div key={layer.name} className="flex h-7 items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm text-fg-muted">{layer.name}</span>
              <Switch checked={layer.on !== false} aria-label={`${layer.name} from the start`} onCheckedChange={(on) => changeSong(path, `Layer ${layer.name} ${on ? 'on' : 'off'}`, [{ at: `layers/${place(layer.name, i)}/on`, to: on }])} />
            </div>
          ))}
        </Part>
      ) : null}
      <SongSourcesPart path={path} song={song} />
    </>
  )
}

function Sections({ path, song }: Props) {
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
              <span className="text-fg-subtle">
                {section.bars} {section.bars === 1 ? 'bar' : 'bars'}
              </span>
            </button>
          )
        })}
      </div>
    </Part>
  )
}

/** The quietest a track's slider goes, dB. */
const FLOOR = -36
const BUSES: Record<string, string> = { room: 'Small room', hall: 'Large hall', echo: 'Echo' }

function Track({ path, song, track, index }: Props & { track: SongTrack; index: number }) {
  const [open, setOpen] = useState(false)
  const at = `tracks/${place(track.name, index)}`
  const gain = typeof track.gain === 'number' ? track.gain : 0
  const muted = !!track.mute
  const set = (label: string, field: string, to: unknown): void => changeSong(path, `${track.name}: ${label}`, [{ at: `${at}/${field}`, to }])
  const slider = { path, precision: 2, withInput: true }
  // The rooms every song has, and those made for this one.
  const buses = Object.entries({ ...BUSES, ...Object.fromEntries(Object.keys(song.buses ?? {}).filter((b) => !BUSES[b] && !b.includes('/')).map((b) => [b, ownLabel(b)])) })
  return (
    <div className="flex flex-col" data-track={track.name}>
      <div className="flex h-9 items-center gap-1.5">
        <IconButton label={muted ? `Hear ${track.name}` : `Mute ${track.name}`} icon={muted ? VolumeX : Volume2} pressed={muted} onClick={() => set(muted ? 'on' : 'muted', 'mute', !muted)} />
        <InstrumentPicker song={song} track={track} muted={muted} onPick={(id) => set(song.instruments?.[id] ? ownLabel(id) : instrumentLabel(id), 'instrument', id)} />
        <div className="w-24 shrink-0">
          <SongSlider path={path} at={`${at}/gain`} label={`${track.name}: volume`} value={Math.max(FLOOR, Math.min(12, gain))} min={FLOOR} max={12} step={0.5} dimmed={muted} />
        </div>
        <IconButton label={`More for ${track.name}`} icon={SlidersHorizontal} pressed={open} onClick={() => setOpen(!open)} />
      </div>
      <Collapse open={open}>
        <div className="mb-2 ml-3 flex flex-col gap-1 border-l border-line pl-4">
          <Field label="Volume" hint="In decibels: 6 less is about half as strong">
            <SongSlider {...slider} at={`${at}/gain`} label={`${track.name}: volume`} value={gain} min={FLOOR} max={12} step={0.5} precision={1} reset={0} unit="dB" />
          </Field>
          <Field label="Left, right">
            <SongSlider {...slider} at={`${at}/pan`} label={`${track.name}: left, right`} value={typeof track.pan === 'number' ? track.pan : 0} min={-1} max={1} step={0.05} reset={0} />
          </Field>
          {kitPieces(song, track.instrument) ? null : (
            <Field label="Octave">
              <Select value={String(track.transpose ?? 0)} options={octaves(track.transpose ?? 0)} aria-label={`${track.name}: octave`} className="flex-1" onValueChange={(v) => set('octave', 'transpose', Number(v))} />
            </Field>
          )}
          <InstrumentKnobs path={path} song={song} track={track} />
          <PresetKnobs path={path} song={song} track={track} at={at} />
          {buses.map(([bus, label]) => (
            <Field key={bus} label={label} hint="How much of it is heard around the instrument">
              <SongSlider {...slider} at={`${at}/sends/${bus}`} label={`${track.name}: ${label.toLowerCase()}`} value={Math.max(FLOOR, track.sends?.[bus] ?? FLOOR)} min={FLOOR} max={0} step={1} precision={0} unit="dB" />
            </Field>
          ))}
          {song.sections && song.sections.length > 1 ? (
            <More id="sounds.track" changed={!!track.levels && Object.values(track.levels).some(Boolean)}>
              {song.sections.filter((s) => !s.name.includes('/')).map((section) => (
                <Field key={section.name} label={section.name} hint="Louder or softer in this section only">
                  <SongSlider {...slider} at={`${at}/levels/${section.name}`} label={`${track.name} in ${section.name}`} value={track.levels?.[section.name] ?? 0} min={-24} max={12} step={0.5} precision={1} reset={0} unit="dB" />
                </Field>
              ))}
            </More>
          ) : null}
        </div>
      </Collapse>
    </div>
  )
}

/** The values an instrument made for this song offers: drive, brightness, how wide it is. */
function InstrumentKnobs({ path, song, track }: Props & { track: SongTrack }) {
  const instrument = song.instruments?.[track.instrument]
  if (instrument?.type !== 'code' || !instrument.params || track.instrument.includes('/')) return null
  const others = song.tracks.filter((t) => t.instrument === track.instrument && t.name !== track.name).map((t) => t.name)
  return (
    <>
      {Object.entries(instrument.params).map(([name, param]) => {
        const knob = typeof param === 'number' ? { value: param, min: Math.min(0, param * 2), max: Math.max(1, param * 2) } : param
        const label = (typeof param === 'object' && param.label) || name
        const at = `instruments/${track.instrument}/params/${name}${typeof param === 'number' ? '' : '/value'}`
        const step = ('step' in knob && knob.step) || (knob.max - knob.min) / 100
        return (
          <Field key={name} label={label} hint={others.length ? `Also for ${others.join(', ')}` : undefined}>
            <SongSlider path={path} at={at} label={`${track.name}: ${label.toLowerCase()}`} value={knob.value} min={Math.min(knob.min, knob.value)} max={Math.max(knob.max, knob.value)} step={step} precision={step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3} withInput {...('unit' in knob && knob.unit ? { unit: knob.unit } : {})} />
          </Field>
        )
      })}
    </>
  )
}

/** The sliders of a ready instrument: an amp's drive and tone, a kit's room. Each track has its own. */
function PresetKnobs({ path, song, track, at }: Props & { track: SongTrack; at: string }) {
  const info = song.instruments?.[track.instrument] ? undefined : instrumentList().find((i) => i.id === track.instrument)
  return (
    <>
      {Object.entries(info?.knobs ?? {}).map(([name, knob]) => (
        <Field key={name} label={knob.label}>
          <SongSlider path={path} at={`${at}/knobs/${name}`} label={`${track.name}: ${knob.label.toLowerCase()}`} value={track.knobs?.[name] ?? knob.value} reset={knob.value} min={knob.min} max={knob.max} step={knob.step} precision={1} withInput />
        </Field>
      ))}
    </>
  )
}

function octaves(now: number): { value: string; label: string }[] {
  const list = [24, 12, 0, -12, -24].map((n) => ({ value: String(n), label: n === 0 ? 'As written' : `${Math.abs(n / 12)} ${n > 0 ? 'up' : 'down'}` }))
  return list.some((o) => o.value === String(now)) ? list : [...list, { value: String(now), label: `${now > 0 ? '+' : ''}${now} semitones` }]
}

/** "rhythm-guitars" as people read it: "Rhythm guitars". */
const ownLabel = (id: string): string => (id.charAt(0).toUpperCase() + id.slice(1)).replace(/[-_]+/g, ' ')

function InstrumentPicker({ song, track, muted, onPick }: { song: SongDoc; track: SongTrack; muted: boolean; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const free = useCreditFree()
  const kit = !!kitPieces(song, track.instrument)
  const own = useMemo(
    () => Object.keys(song.instruments ?? {}).filter((id) => !!kitPieces(song, id) === kit).map((id) => ({ value: id, label: ownLabel(id), description: 'Made for this song', group: 'Made for this song', keywords: 'own' })),
    [song, kit],
  )
  const items = useMemo(
    () => [
      ...own,
      ...instrumentList()
        .filter((i) => i.kit === kit && !(free && needsCredit(i.id)))
        .sort((a, b) => a.category.localeCompare(b.category) || a.label.localeCompare(b.label))
        .map((i) => ({ value: i.id, label: i.label, description: i.description, group: i.category, keywords: i.tags.join(' '), ...(needsCredit(i.id) ? { hint: 'Needs a credit' } : {}) })),
    ],
    [own, kit, free],
  )
  const now = song.instruments?.[track.instrument] ? `${ownLabel(track.instrument)}, made for this song` : instrumentLabel(track.instrument)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" title={`${track.name}: ${now}. Click for another instrument`} className={cn('group/instrument flex min-w-0 flex-1 items-center gap-1 rounded-sm px-1 py-0.5 text-left hover:bg-hover', muted && 'opacity-50')}>
          <span className="flex min-w-0 flex-1 flex-col leading-tight">
            <span className="truncate text-sm text-fg">{track.name}</span>
            <span className="truncate text-2xs text-fg-subtle">
              {now}
              {track.layer ? ` · ${track.layer}` : ''}
            </span>
          </span>
          <ChevronDown size={12} strokeWidth={1.75} aria-hidden className="shrink-0 text-fg-faint group-hover/instrument:text-fg-muted" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72">
        <SearchList
          items={items}
          selected={track.instrument}
          aria-label="Instruments"
          placeholder="Search instruments"
          onSelect={(id) => {
            setOpen(false)
            onPick(id)
          }}
        />
        <CreditSwitch className="border-t border-line px-3 py-2" />
      </PopoverContent>
    </Popover>
  )
}
