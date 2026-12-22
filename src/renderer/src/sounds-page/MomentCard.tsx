/**
 * A marked moment of a song or sound: it goes round, says which parts are heard there and shows
 * their notes. What bothers someone is changed right here (a part softer just there, one note, how
 * often a sound comes), or handed to the AI with everything it needs to know about the place.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, Repeat, Sparkles, Trash2, Undo2, X } from 'lucide-react'
import { Button, Collapse, Field, IconButton, Spinner } from '@/components/ui'
import { cn } from '@/lib/cn'
import { tagForAi } from '@/tags/draft'
import { aiTag } from '@/tags/surfaces'
import { isRendered } from '@shared/program/any'
import { isProgram } from '@shared/program/format'
import { parseKey } from '@shared/music/engine/music/theory'
import { gainThere, momentName, partsAt, sectionAt, snapped, soundsIn, withFix, withGain, type Levels, type Moment, type PartThere } from '@shared/program/moment'
import { nextPitch, spell } from '@shared/program/notes'
import { comings, nameInFix, type TracedNote } from '@shared/program/score'
import { changeSong } from './actions'
import type { SoundItem } from './list'
import { momentLabel, noteName, partSet, placeOf, placeText, scoreSongOf, useLevels, type MomentPlace, type MomentRef, type TracedLine } from './moment-facts'
import { chooseNote, clearMoment, markMoment, momentOf, openPart, setLoop, useMoments } from './moments'
import { playerPosition, playSound, usePlayer } from './player'
import { SoloButton } from './SoloButton'
import { SongSlider } from './SongSlider'
import { useSoundFiles } from './store'

export function MomentCard({ item, seconds }: { item: SoundItem; seconds: number }) {
  const moment = useMoments((s) => momentOf(item.ref, s))
  return <Collapse open={!!moment && seconds > 0}>{moment && seconds > 0 ? <Card item={item} seconds={seconds} moment={moment} /> : null}</Collapse>
}

/** Parts shown before the quieter ones are asked for. */
const LOUDEST = 4

const place = (name: string, index: number): string => (name.includes('/') && index >= 0 ? String(index + 1) : name)

function Card({ item, seconds, moment }: { item: SoundItem; seconds: number; moment: Moment }) {
  const { ref } = item
  const doc = useSoundFiles((s) => s.files[ref]?.doc) ?? null
  const where = useMemo(() => placeOf(ref, doc), [ref, doc])
  const made = !!doc && isRendered(ref, doc)
  // While a slider is dragged the levels wait.
  const busy = useSoundFiles((s) => s.gesture === ref)
  const levels = useLevels(ref, made && !busy, doc)
  const { loop, part, note } = useMoments()
  const [all, setAll] = useState(false)
  const there = useMemo(() => (levels ? partsAt(levels, moment) : []), [levels, moment])
  // One that was turned down to nothing here stays in the list, to be turned up again.
  const silent = (levels?.parts ?? []).filter(({ name }) => !there.some((t) => t.name === name) && (name === part || gainThere(partSet(doc, name).set?.moments, moment, where.bar) < 0)).map(({ name }): PartThere => ({ name, db: -99, under: 99 }))
  // They keep their places while one is turned up or down.
  const order = useRef<{ moment: Moment; names: string[] }>({ moment, names: [] })
  if (order.current.moment !== moment) order.current = { moment, names: [] }
  const heard = [...there, ...silent]
  for (const { name } of heard) if (!order.current.names.includes(name)) order.current.names.push(name)
  const rows = heard.toSorted((a, b) => order.current.names.indexOf(a.name) - order.current.names.indexOf(b.name))
  const shown = all ? rows : rows.filter((r, i) => i < LOUDEST || r.name === part || r.under === 99)
  const section = sectionAt(moment, where)
  const line = where.lines.find((l) => part !== null && same(l.name, part)) ?? null
  const noted = note ? where.lines.find((l) => l.name === note.line) : undefined
  const chosen = note ? noted?.notes[note.index] : undefined
  // The program plays this line in parts of other names: its notes are changed by themselves.
  const loose = noted && !rows.some((r) => same(r.name, noted.name)) ? noted : null
  const tag = (): void => {
    const to: MomentRef = { sound: ref, from: moment.from, to: moment.to, ...(part ? { part } : {}), ...(chosen && noted ? { note: `${noteName(chosen.note, noted)} of ${noted.name} at ${placeText(chosen.note, scoreSongOf(where))}` } : {}) }
    tagForAi({ kind: 'moment', ref: to, name: momentLabel(to) })
  }
  return (
    <div
      data-testid="moment"
      className="flex flex-col gap-2 rounded-lg border border-accent-line bg-raised p-3"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.stopPropagation()
        clearMoment()
      }}
      {...aiTag('moment', { sound: ref, from: moment.from, to: moment.to }, momentLabel({ sound: ref, from: moment.from, to: moment.to }))}
    >
      <div className="flex items-center gap-1">
        <IconButton
          label={loop ? 'Play on after it' : 'Play it round and round'}
          icon={Repeat}
          pressed={loop}
          onClick={() => {
            setLoop(ref, !loop)
            if (!loop && usePlayer.getState().ref !== ref) void playSound(ref, { from: moment.from })
          }}
        />
        <p className="min-w-0 flex-1 truncate pl-1 text-sm font-medium text-fg" title={`${moment.from.toFixed(2)} to ${moment.to.toFixed(2)} s`}>
          {momentName(moment, where)}
          {section ? <span className="font-normal text-fg-subtle"> · {section}</span> : null}
        </p>
        <Button size="sm" variant="accent" icon={Sparkles} title="Put this moment into your next message" onClick={tag}>
          Ask AI
        </Button>
        <IconButton label="Close" icon={X} onClick={clearMoment} />
      </div>

      <CloseUp item={item} seconds={seconds} moment={moment} where={where} levels={levels ?? null} line={line} />

      {!made ? (
        <p className="text-xs text-fg-subtle">This is one recording, so its parts cannot be told apart.</p>
      ) : levels === undefined ? (
        <span className="flex h-6 items-center gap-1.5 text-xs text-fg-subtle">
          <Spinner size={11} label="Finding out which parts are heard here" />
          Finding out which parts are heard here
        </span>
      ) : rows.length ? (
        <div className="flex flex-col" role="group" aria-label="Parts heard here">
          {shown.map((row) => (
            <Row key={row.name} item={item} row={row} open={part === row.name} moment={moment} where={where} doc={doc!} line={part === row.name ? line : null} chosen={part === row.name && note?.line === line?.name ? chosen : undefined} />
          ))}
          {rows.length > shown.length || (all && rows.length > LOUDEST) ? (
            <Button size="sm" variant="ghost" className="mt-0.5 self-start" onClick={() => setAll(!all)}>
              {all ? 'Only the loudest' : `${rows.length - shown.length} quieter`}
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-fg-subtle">Nothing is heard here.</p>
      )}
      <Collapse open={!!loose}>
        {loose ? (
          <div className="flex flex-col gap-1 border-t border-line pt-2">
            <p className="text-sm text-fg">Notes of {loose.name}</p>
            <LineChanges path={ref} where={where} line={loose} moment={moment} chosen={chosen} />
          </div>
        ) : null}
      </Collapse>
    </div>
  )
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

interface RowProps {
  item: SoundItem
  row: PartThere
  open: boolean
  moment: Moment
  where: MomentPlace
  doc: Record<string, unknown>
  line: TracedLine | null
  chosen: TracedNote | undefined
}

/** dB under the loudest at which a bar is empty. */
const EMPTY = 36
/** Where the slider for a moment says "silent". */
const FLOOR = -40
const SILENT = -60

function Row({ item, row, open, ...rest }: RowProps) {
  const { ref } = item
  const { set } = partSet(rest.doc, row.name)
  const here = gainThere(set?.moments, rest.moment, rest.where.bar)
  return (
    <div data-moment-part={row.name}>
      <div className="flex h-7 items-center gap-1">
        <SoloButton path={ref} name={row.name} />
        <button type="button" aria-expanded={open} title={row.under >= 99 ? 'Silent here' : row.under ? `${row.under} dB under the loudest here` : 'The loudest here'} onClick={() => openPart(ref, open ? null : row.name)} className="group/part flex h-6 min-w-0 flex-1 items-center gap-2 rounded-sm px-1 text-left hover:bg-hover">
          <span className="min-w-0 flex-1 truncate text-sm text-fg">{row.name}</span>
          {here ? <span className="shrink-0 text-2xs text-accent tabular-nums">{here <= SILENT ? 'silent here' : `${here > 0 ? '+' : ''}${here} dB here`}</span> : null}
          <span aria-hidden className="h-1 w-16 shrink-0 overflow-hidden rounded-full bg-active">
            <span className="block h-full rounded-full bg-fg-subtle" style={{ width: `${Math.max(0, 1 - row.under / EMPTY) * 100}%` }} />
          </span>
          <ChevronDown size={12} strokeWidth={1.75} aria-hidden className={cn('shrink-0 text-fg-faint transition-transform duration-200 ease-out group-hover/part:text-fg-muted', open && 'rotate-180')} />
        </button>
      </div>
      <Collapse open={open}>{open ? <Changes item={item} name={row.name} {...rest} /> : null}</Collapse>
    </div>
  )
}

/** What can be changed about one part at this moment. */
function Changes({ item, name, moment, where, doc, line, chosen }: Omit<RowProps, 'row' | 'open'> & { name: string }) {
  const { ref } = item
  if (!isProgram(doc)) return <p className="mb-1.5 ml-7 text-xs text-fg-subtle">Its volume and instrument are set below, for whole sections. For just this moment, ask the AI.</p>
  const { set, index } = partSet(doc, name)
  const gain = gainThere(set?.moments, moment, where.bar)
  // A sound that plays once is played again, so the change is heard.
  const again = item.source !== 'song' && !doc.loop && !useMoments.getState().loop ? { onDone: () => void playSound(ref, { from: moment.from }) } : {}
  return (
    <div className="mb-2 ml-3 flex flex-col gap-1 border-l border-line pt-0.5 pl-4">
      <Field label="Volume here" data-control="volume" hint="Louder or softer in this moment only">
        <SongSlider
          path={ref}
          at={`parts/${place(set?.name ?? name, index)}/moments`}
          label={`${name} in this moment`}
          value={Math.max(FLOOR, gain)}
          made={(v) => withGain(set?.moments, moment, v <= FLOOR ? SILENT : v, where.bar)}
          min={FLOOR}
          max={12}
          step={0.5}
          precision={1}
          reset={0}
          unit=" dB"
          withInput
          {...again}
        />
      </Field>
      {line ? <LineChanges path={ref} where={where} line={line} moment={moment} chosen={chosen} /> : null}
    </div>
  )
}

function LineChanges({ path, where, line, moment, chosen }: { path: string; where: MomentPlace; line: TracedLine; moment: Moment; chosen: TracedNote | undefined }) {
  const song = scoreSongOf(where)
  const at = `score/${place(line.name, where.lines.indexOf(line))}`
  const written = useMemo(() => comings(line.notes.map((n) => n.written), song.beat).length, [line, song.beat])
  const often = line.line.often ?? 1
  const comes = Math.max(1, Math.round(written * often))
  const here = line.notes.some((n) => soundsIn(n, moment))
  return (
    <>
      {written > 1 ? (
        <Field label="How often" data-control="often" hint="Fewer keeps the first one, the start of each section and the strongest, spread over the song">
          <SongSlider path={path} at={`${at}/often`} label={`How often ${line.name} comes`} value={comes} made={(n) => (n >= written ? null : Math.round((n / written) * 1000) / 1000)} min={1} max={written} step={1} precision={0} reset={written} unit={` of ${written}`} withInput />
        </Field>
      ) : null}
      {chosen ? <OneNote path={path} where={where} line={line} at={`${at}/fixes`} traced={chosen} /> : here ? <p className="text-xs text-fg-subtle">Click a note above to change just that one.</p> : <p className="text-xs text-fg-subtle">It has no notes of its own here: what you hear is still ringing.</p>}
    </>
  )
}

/** Another pitch for one note, or null: left out; undefined: as written again. */
function useNoteChange(path: string, where: MomentPlace, line: TracedLine, at: string): (traced: TracedNote, to: number | null | undefined) => void {
  return (traced, to) => changeSong(path, to === null ? `Leave a note out of ${line.name}` : to === undefined ? `A note of ${line.name} as written` : `A note of ${line.name}`, [{ at, to: withFix(line.line.fixes, traced, to, scoreSongOf(where)) }])
}

/** The written pitch a note has now, some steps of the key up or down. */
function stepped(where: MomentPlace, traced: TracedNote, steps: number, free: boolean): number | null {
  if (traced.note.midi === null) return null
  const key = where.program?.key && !free ? parseKey(where.program.key) : undefined
  return nextPitch(traced.note.midi - (where.program?.transpose ?? 0), steps, key)
}

function OneNote({ path, where, line, at, traced }: { path: string; where: MomentPlace; line: TracedLine; at: string; traced: TracedNote }) {
  const change = useNoteChange(path, where, line, at)
  const { state, note, written, fix } = traced
  const move = (steps: number, free: boolean): void => {
    const to = stepped(where, traced, steps, free)
    if (to !== null) change(traced, to)
  }
  const was = fix >= 0 && state === 'plays' ? nameInFix(written, 0) : null
  return (
    <div className="flex h-7 items-center gap-1 text-xs text-fg-subtle" data-testid="moment-note">
      <span className="min-w-0 flex-1 truncate">
        <span className={cn('font-medium text-fg', state !== 'plays' && 'line-through')}>{noteName(note, line)}</span>, {placeText(note, scoreSongOf(where))}
        {was !== null ? `, was ${typeof was === 'number' ? spell(was, JSON.stringify(line.line.parts)) : was}` : state === 'out' ? ', left out' : state === 'less' ? ', comes back when it comes more often' : ''}
      </span>
      {state === 'plays' ? (
        <>
          {note.midi === null ? null : (
            <>
              <IconButton label="Higher" icon={ArrowUp} onClick={(event) => move(1, event.altKey)} />
              <IconButton label="Lower" icon={ArrowDown} onClick={(event) => move(-1, event.altKey)} />
            </>
          )}
          <IconButton label="Leave this note out" icon={Trash2} onClick={() => change(traced, null)} />
        </>
      ) : null}
      {fix >= 0 ? <IconButton label={state === 'out' ? 'Put it back' : 'As written'} icon={Undo2} onClick={() => change(traced, undefined)} /> : null}
    </div>
  )
}

// --- the moment from close by --------------------------------------------------------------------

const TALL = 112
/** More notes than this are a blur: the shape is drawn instead. */
const MANY = 260

interface Lane {
  line: TracedLine
  index: number
  traced: TracedNote
}

function CloseUp({ item, seconds, moment, where, levels, line }: { item: SoundItem; seconds: number; moment: Moment; where: MomentPlace; levels: Levels | null; line: TracedLine | null }) {
  const { ref } = item
  const box = useRef<HTMLDivElement>(null)
  const [held, setHeld] = useState<Moment | null>(null)
  const { bar, beatsPerBar } = where
  const beat = beatsPerBar ? bar / beatsPerBar : 0
  // Some room around it, to hear what it is between.
  const room = Math.max((moment.to - moment.from) * 0.4, beat || 0.1)
  const from = Math.max(0, moment.from - room)
  const to = Math.min(seconds, moment.to + room)
  const at = (time: number): number => ((time - from) / (to - from)) * 100
  const now = held ?? moment
  const chosen = useMoments((s) => s.note)
  const around = useMemo((): Lane[] => where.lines.filter((l) => !l.line.mute || l === line).flatMap((l) => l.notes.flatMap((traced, index) => (traced.note.time < to && traced.note.time + traced.note.duration > from ? [{ line: l, index, traced }] : []))), [line, where, from, to])
  // Too many to draw: those of the part someone looks at.
  const lanes = around.length > MANY && line ? around.filter((l) => l.line === line) : around
  const drawn = lanes.length <= MANY ? lanes : []
  const pitches = drawn.flatMap(({ traced: { note } }) => (note.midi === null ? [] : [note.midi]))
  const pieces = [...new Set(drawn.flatMap(({ traced: { note } }) => (note.midi === null ? [note.piece] : [])))]
  const foot = pieces.length ? Math.min(30, pieces.length * 8 + 4) : 0
  const low = Math.min(...pitches, 200)
  const high = Math.max(...pitches, -1)
  const tall = Math.min(8, Math.max(4, (TALL - foot - 22) / Math.max(1, high - low + 1)))
  const topOf = ({ traced: { note } }: Lane): number => (note.midi === null ? TALL - foot + 2 + pieces.indexOf(note.piece) * ((foot - 4) / pieces.length) : 17 + (high === low ? 0.5 : (high - note.midi) / (high - low)) * (TALL - foot - 24 - tall))
  const { part } = useMoments()
  const shape = useMemo(() => shapeOf(levels, part, from, to), [levels, part, from, to])
  const every = bar ? Math.max(1, Math.ceil((to - from) / bar / 10)) : 0
  const bars = bar ? Array.from({ length: Math.ceil((to - from) / bar) + 1 }, (_, i) => Math.floor(from / bar) + i).filter((b) => b * bar >= from - 0.001 && b * bar < to - 0.001 && b % every === 0) : []
  const beats = beat && (to - from) / beat <= 40 ? Array.from({ length: Math.ceil((to - from) / beat) + 1 }, (_, i) => (Math.floor(from / beat) + i) * beat).filter((t) => t > from && t < to) : []

  const timeUnder = (event: PointerEvent): number => {
    const r = box.current!.getBoundingClientRect()
    return from + Math.min(1, Math.max(0, (event.clientX - r.left) / r.width)) * (to - from)
  }
  const moved = (edge: 'from' | 'to', time: number, free: boolean): Moment => {
    const least = 0.03
    return edge === 'from' ? snapped(Math.min(time, now.to - least), moment.to, where, seconds, free) : snapped(moment.from, Math.max(time, now.from + least), where, seconds, free)
  }
  const step = beat ? beat / 2 : Math.max(0.05, (to - from) / 40)
  const edge = (which: 'from' | 'to') => (
    <div
      role="slider"
      tabIndex={0}
      aria-label={which === 'from' ? 'Start of the moment' : 'End of the moment'}
      aria-valuemin={0}
      aria-valuemax={Math.round(seconds * 100) / 100}
      aria-valuenow={Math.round(now[which] * 100) / 100}
      aria-valuetext={`${now[which].toFixed(2)} s`}
      title={beat ? 'Drag to change where it begins and ends. Hold Alt for any place between the beats' : 'Drag to change where it begins and ends'}
      className="group/edge absolute inset-y-0 z-20 w-3 -translate-x-1/2 cursor-ew-resize touch-none outline-none"
      style={{ left: `${at(now[which])}%` }}
      onPointerDown={(event) => {
        if (event.button) return
        event.currentTarget.setPointerCapture(event.pointerId)
        setHeld(moment)
      }}
      onPointerMove={(event) => held && setHeld(moved(which, timeUnder(event), event.altKey))}
      onPointerUp={(event) => {
        if (!held) return
        setHeld(null)
        const next = moved(which, timeUnder(event), event.altKey)
        if (next.from !== moment.from || next.to !== moment.to) markMoment(ref, next, useMoments.getState().loop)
      }}
      onPointerCancel={() => setHeld(null)}
      onKeyDown={(event) => {
        const way = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
        if (!way) return
        event.preventDefault()
        markMoment(ref, moved(which, moment[which] + way * step, event.altKey), useMoments.getState().loop)
      }}
    >
      <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-accent" />
      <span className="absolute top-1/2 left-1/2 h-6 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent group-hover/edge:w-2 group-focus-visible/edge:ring-2 group-focus-visible/edge:ring-accent-line" />
    </div>
  )

  const picture = (
    <div ref={box} data-testid="close-up" className="relative overflow-hidden rounded-md border border-line bg-panel select-none" style={{ height: TALL }}>
      {beats.map((t) => (
        <span key={t} aria-hidden className="pointer-events-none absolute top-4 bottom-0 w-px bg-line opacity-50" style={{ left: `${at(t)}%` }} />
      ))}
      {bars.map((b) => (
        <span key={b} aria-hidden className="pointer-events-none absolute inset-y-0 border-l border-line-strong pl-1 text-2xs leading-4 text-fg-subtle tabular-nums" style={{ left: `${at(b * bar)}%` }}>
          {b + 1}
        </span>
      ))}
      {shape ? (
        <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className={cn('pointer-events-none absolute inset-x-0 top-4 bottom-0 h-[calc(100%-1rem)] w-full text-fg-faint', drawn.length ? 'opacity-25' : 'opacity-60')}>
          <path d={shape} fill="currentColor" />
        </svg>
      ) : null}
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 z-10 bg-panel opacity-60" style={{ width: `${at(now.from)}%` }} />
      <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 z-10 bg-panel opacity-60" style={{ width: `${100 - at(now.to)}%` }} />
      {drawn.map((lane) => (
        <Note key={`${lane.line.name} ${lane.index}`} path={ref} where={where} lane={lane} parts={levels?.parts.map((p) => p.name) ?? []} chosen={chosen?.line === lane.line.name && chosen.index === lane.index} lit={soundsIn(lane.traced, now)} aside={!!line && lane.line !== line} left={at(lane.traced.note.time)} wide={(lane.traced.note.duration / (to - from)) * 100} top={topOf(lane)} tall={lane.traced.note.midi === null ? 5 : tall} />
      ))}
      {edge('from')}
      {edge('to')}
      <Playhead sound={ref} at={at} />
    </div>
  )
  return lanes.length <= MANY ? (
    picture
  ) : (
    <div className="flex flex-col gap-1">
      {picture}
      <p className="text-xs text-fg-subtle">Mark a shorter moment to see and change its notes.</p>
    </div>
  )
}

function Note({ path, where, lane: { line, index, traced }, parts, chosen, lit, aside, left, wide, top, tall }: { path: string; where: MomentPlace; lane: Lane; parts: readonly string[]; chosen: boolean; lit: boolean; aside: boolean; left: number; wide: number; top: number; tall: number }) {
  const change = useNoteChange(path, where, line, `score/${place(line.name, where.lines.indexOf(line))}/fixes`)
  const { state, note } = traced
  const name = `${noteName(note, line)} of ${line.name}, ${placeText(note, scoreSongOf(where))}`
  const choose = (): void => {
    // The part of the same name opens with it.
    openPart(path, parts.find((p) => same(p, line.name)) ?? null)
    chooseNote(path, { line: line.name, index })
  }
  const onKey = (event: KeyboardEvent): void => {
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && state === 'plays') {
      const to = stepped(where, traced, event.key === 'ArrowUp' ? 1 : -1, event.altKey)
      if (to !== null) change(traced, to)
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && state === 'plays') change(traced, null)
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  return (
    <button
      type="button"
      aria-label={name}
      aria-pressed={chosen}
      title={state === 'plays' ? name : `${name}, left out`}
      data-lit={lit || undefined}
      onClick={choose}
      onKeyDown={onKey}
      className={cn('absolute rounded-[2px] outline-offset-1 before:absolute before:-inset-x-px before:-inset-y-1', aside && 'opacity-35 hover:opacity-100', state !== 'plays' ? cn('border border-dashed', chosen ? 'border-fg' : 'border-fg-subtle') : chosen ? 'z-10 bg-fg' : lit ? 'bg-accent' : 'bg-fg-faint')}
      style={{ left: `${left}%`, width: `max(4px, calc(${wide}% - 1px))`, top, height: tall }}
    />
  )
}

/** The line that moves through it while it plays. */
function Playhead({ sound, at }: { sound: string; at: (time: number) => number }) {
  const line = useRef<HTMLSpanElement>(null)
  const playing = usePlayer((s) => s.ref === sound && !s.loading)
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const move = (): void => {
      const now = playerPosition()
      if (line.current) {
        const x = now === null ? -1 : at(now)
        line.current.style.left = `${x}%`
        line.current.style.opacity = x < 0 || x > 100 ? '0' : '1'
      }
      frame = requestAnimationFrame(move)
    }
    move()
    return () => cancelAnimationFrame(frame)
  }, [playing, at])
  return playing ? <span ref={line} aria-hidden className="pointer-events-none absolute inset-y-0 z-10 w-px bg-fg" /> : null
}

/** How loud a part (or everything) is over the stretch, as a filled shape in a box of 100 by 100. */
function shapeOf(levels: Levels | null, part: string | null, from: number, to: number): string | null {
  if (!levels) return null
  const parts = levels.parts.filter((p) => part === null || p.name === part)
  if (!parts.length) return null
  const [a, b] = [Math.floor(from / levels.step), Math.ceil(to / levels.step)]
  const count = Math.min(120, b - a)
  if (count < 2) return null
  const heights = Array.from({ length: count }, (_, i) => {
    const [x, y] = [a + Math.floor((i * (b - a)) / count), a + Math.max(1, Math.floor(((i + 1) * (b - a)) / count))]
    let sum = 0
    for (const p of parts) for (let k = x; k < Math.max(x + 1, y); k++) sum = Math.max(sum, 10 ** ((p.db[k] ?? -120) / 20))
    return sum
  })
  const most = Math.max(...heights)
  if (most < 1e-4) return null
  const y = (h: number): string => (100 - (h / most) ** 0.6 * 92).toFixed(1)
  return `M0 100 ${heights.map((h, i) => `L${((i / (count - 1)) * 100).toFixed(2)} ${y(h)}`).join(' ')} L100 100 Z`
}
