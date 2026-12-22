/**
 * The notes of a score, to change by hand: melodies as a small piano roll (drag a note up or down,
 * take it out, put one into a pause), drums as a grid, chords as text. Every change is one step.
 * What sounds in a marked moment is lit.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, Trash2, Volume2, VolumeX } from 'lucide-react'
import { Collapse, IconButton, Input, toast } from '@/components/ui'
import { cn } from '@/lib/cn'
import { changeSong as changed } from '@shared/music/edit'
import { parseKey } from '@shared/music/engine/music/theory'
import { partSections, type SongPart } from '@shared/music/format'
import { beatsIn } from '@shared/program/moment'
import { nextPitch, rollOf, spell, stepsOf, withNote, withStep, type Roll } from '@shared/program/notes'
import { songTimes, validateProgramSong, type ProgramSong, type ScoreLine } from '@shared/program/song'
import { changeSong } from './actions'
import { momentOf, useMoments } from './moments'
import { Part } from './Part'
import { soundDocument } from './store'

const place = (name: string, index: number): string => (name.includes('/') ? String(index + 1) : name)

export function ScoreEditor({ path, song }: { path: string; song: ProgramSong }) {
  return (
    <Part title="Notes">
      <p className="text-xs text-fg-subtle">Open a line to change its notes. The sound they are played with stays.</p>
      {song.score!.map((line, i) => (
        <Line key={line.name} path={path} song={song} line={line} at={`score/${place(line.name, i)}`} />
      ))}
    </Part>
  )
}

function Line({ path, song, line, at }: { path: string; song: ProgramSong; line: ScoreLine; at: string }) {
  const [open, setOpen] = useState(false)
  const muted = !!line.mute
  return (
    <div className="flex flex-col" data-score={line.name}>
      <div className="flex h-8 items-center gap-1.5">
        <IconButton label={muted ? `Play the notes of ${line.name}` : `Leave out the notes of ${line.name}`} icon={muted ? VolumeX : Volume2} pressed={muted} onClick={() => changeSong(path, `${line.name}: notes ${muted ? 'on' : 'off'}`, [{ at: `${at}/mute`, to: !muted }])} />
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn('flex h-7 min-w-0 flex-1 items-center gap-1 rounded-sm px-1 text-left text-sm text-fg hover:bg-hover', muted && 'opacity-50')}>
          <span className="min-w-0 flex-1 truncate">{line.name}</span>
          <ChevronDown size={12} strokeWidth={1.75} aria-hidden className={cn('shrink-0 text-fg-faint transition-transform duration-200 ease-out', open && 'rotate-180')} />
        </button>
      </div>
      <Collapse open={open}>
        <div className="mb-2 flex flex-col gap-2 pt-1">
          {line.parts.map((part, i) => (
            <Notes key={i} path={path} song={song} part={part} label={line.name} at={`${at}/parts/${i + 1}`} />
          ))}
        </div>
      </Collapse>
    </div>
  )
}

interface NotesProps {
  path: string
  song: ProgramSong
  part: SongPart
  label: string
  at: string
}

function Notes({ path, song, part, label, at }: NotesProps) {
  const sections = partSections(part)
  const roll = rollOf(part)
  const steps = part.kind === 'steps' ? Math.max(1, ...Object.values(part.rows).map((r) => stepsOf(r).length)) / (part.stepsPerBeat ?? 4) : 0
  const lit = useLit(path, song, part, roll?.beats ?? steps)
  const where = sections ? `In ${sections.join(', ')}` : song.sections && song.sections.length > 1 ? 'In every section' : null
  return (
    <div className="flex flex-col gap-1">
      {where ? <span className="text-xs text-fg-subtle">{where}</span> : null}
      {part.kind === 'chords' ? (
        <Chords path={path} text={part.progression} label={label} at={`${at}/progression`} />
      ) : part.kind === 'steps' ? (
        Object.entries(part.rows).filter(([name]) => !name.includes('/')).map(([name, row]) => <StepRow key={name} path={path} name={name} row={row} beat={part.stepsPerBeat ?? 4} lit={lit} at={`${at}/rows/${name}`} />)
      ) : roll ? (
        <PianoRoll path={path} song={song} part={part} roll={roll} lit={lit} label={label} at={`${at}/notes`} />
      ) : (
        <p className="text-xs text-fg-subtle">These are drum hits, each at its own moment. Ask the AI to change them.</p>
      )}
    </div>
  )
}

type Lit = (at: number, beats: number) => boolean
/** Which beats of a part are heard in the marked moment. */
function useLit(path: string, song: ProgramSong, part: SongPart, beats: number): Lit {
  const moment = useMoments((s) => momentOf(path, s))
  return useMemo(() => {
    const spans = moment ? beatsIn(moment, songTimes(song), partSections(part), beats) : []
    return (at, long) => spans.some((s) => at < s.to - 0.01 && at + long > s.from + 0.01)
  }, [moment, song, part, beats])
}

/** Whether the song can still be read with this in it. */
function fits(path: string, at: string, to: unknown): boolean {
  const doc = soundDocument(path)
  if (!doc || !to) return false
  try {
    return validateProgramSong(changed(doc, [{ at, to }])).ok
  } catch {
    return false
  }
}

function Chords({ path, text, label, at }: { path: string; text: string; label: string; at: string }) {
  const [draft, setDraft] = useState(text)
  useEffect(() => setDraft(text), [text])
  const wrong = draft.trim() !== text && !fits(path, at, draft.trim())
  const commit = (): void => {
    if (draft.trim() !== text && !wrong) changeSong(path, `Chords of ${label}`, [{ at, to: draft.trim() }])
  }
  return (
    <>
      <Input
        value={draft}
        aria-label={`Chords of ${label}`}
        invalid={wrong}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
          if (event.key === 'Escape') setDraft(text)
        }}
      />
      {wrong ? <span className="text-xs text-danger">Write chords like Am F C G, one per bar, or Am:2 for two beats.</span> : null}
    </>
  )
}

function StepRow({ path, name, row, beat, lit, at }: { path: string; name: string; row: string; beat: number; lit: Lit; at: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-14 shrink-0 truncate text-xs text-fg-muted" title={name}>
        {name}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap gap-y-1" role="group" aria-label={name}>
        {stepsOf(row).map((on, i) => (
          <button
            key={i}
            type="button"
            aria-pressed={on}
            aria-label={`${name}, step ${i + 1}`}
            data-lit={lit(i / beat, 1 / beat) || undefined}
            onClick={() => changeSong(path, `${name}, step ${i + 1}`, [{ at, to: withStep(row, i, !on) }])}
            className={cn('h-5 w-3.5 rounded-sm border transition-colors duration-100', i % beat === 0 && i ? 'ml-1.5' : 'ml-px', on ? 'border-accent bg-accent' : 'border-line bg-active hover:border-line-strong', lit(i / beat, 1 / beat) && LIT)}
          />
        ))}
      </div>
    </div>
  )
}

/** A note heard in the marked moment. */
const LIT = 'ring-2 ring-fg/60'

/** Pixels of a beat, at least. */
const WIDE = 20

function PianoRoll({ path, song, part, roll, lit, label, at }: NotesProps & { roll: Roll; lit: Lit }) {
  const [chosen, setChosen] = useState<string | null>(null)
  /** While a note is dragged: its pitch until it is let go. */
  const [held, setHeld] = useState<number | null>(null)
  const drag = useRef<{ y: number; from: number } | null>(null)
  const key = song.key ? parseKey(song.key) : undefined
  const pitches = roll.notes.map((n) => n.midi)
  const low = Math.min(...(pitches.length ? pitches : [60])) - 4
  const high = Math.max(...(pitches.length ? pitches : [72])) + 4
  const lane = Math.max(5, Math.min(9, 130 / (high - low + 1)))
  const bar = song.timeSignature ? (song.timeSignature[0] * 4) / song.timeSignature[1] : 4
  const like = part.kind === 'melody' ? part.notes : part.kind === 'notes' ? part.notes.map((n) => n.n).join(' ') : ''
  const note = roll.notes.find((n) => n.id === chosen)
  const share = (beats: number): string => `${(beats * 100) / roll.beats}%`

  const put = (id: string, midi: number | null): void => {
    changeSong(path, midi === null ? `Take a note out of ${label}` : `A note of ${label}`, [{ at, to: withNote(part, id, midi) }])
    if (midi !== null) return
    setChosen(null)
    if (part.kind === 'melody') toast.info('The note is a pause now', { description: 'Click the pause to put a note there again.', id: 'note-out' })
  }
  const move = (steps: number, free = false): void => {
    if (note) put(note.id, nextPitch(note.midi, steps, free ? undefined : key))
  }
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') move(event.key === 'ArrowUp' ? 1 : -1, event.altKey)
    else if ((event.key === 'Delete' || event.key === 'Backspace') && note) put(note.id, null)
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  /** The pitch under the pointer: the nearest of the key, unless Alt is held. */
  const dragged = (event: PointerEvent): number => {
    const { y, from } = drag.current!
    const wanted = Math.round(from + (y - event.clientY) / lane)
    if (wanted === from) return from
    return nextPitch(wanted > from ? wanted - 1 : wanted + 1, wanted > from ? 1 : -1, event.altKey ? undefined : key)
  }
  const letGo = (): void => {
    drag.current = null
    setHeld(null)
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="overflow-x-auto rounded-md border border-line bg-raised">
        <div role="group" aria-label={`Notes of ${label}`} className="relative" style={{ height: (high - low + 1) * lane, width: `max(100%, ${roll.beats * WIDE}px)` }} onPointerDown={(event) => event.target === event.currentTarget && setChosen(null)}>
          {Array.from({ length: Math.max(0, Math.ceil(roll.beats / bar) - 1) }, (_, i) => (
            <span key={i} aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-line" style={{ left: share((i + 1) * bar) }} />
          ))}
          {roll.rests.map((rest) => (
            <button
              key={rest.id}
              type="button"
              aria-label={`Put a note into the pause at beat ${rest.at + 1}`}
              title="A pause. Click to put a note here"
              className="absolute inset-y-0 rounded-sm hover:bg-hover"
              style={{ left: share(rest.at), width: share(rest.beats) }}
              onClick={(event) => {
                const box = event.currentTarget.getBoundingClientRect()
                // From the keyboard there is no place: the middle.
                const pointed = event.detail ? Math.round(high - (event.clientY - box.top) / lane) : Math.round((low + high) / 2)
                put(rest.id, nextPitch(pointed - 1, 1, key))
              }}
            />
          ))}
          {roll.notes.map((n) => {
            const mine = n.id === chosen
            const midi = mine && held !== null ? held : n.midi
            const name = spell(midi, like)
            return (
              <button
                key={n.id}
                type="button"
                aria-label={`${name}, beat ${Math.round(n.at * 100) / 100 + 1}`}
                aria-pressed={mine}
                title={name}
                data-lit={lit(n.at, n.beats) || undefined}
                onFocus={() => setChosen(n.id)}
                onKeyDown={onKey}
                onPointerDown={(event) => {
                  if (event.button) return
                  event.currentTarget.setPointerCapture(event.pointerId)
                  setChosen(n.id)
                  drag.current = { y: event.clientY, from: n.midi }
                }}
                onPointerMove={(event) => {
                  if (drag.current) setHeld(dragged(event))
                }}
                onPointerUp={(event) => {
                  if (!drag.current) return
                  const to = dragged(event)
                  letGo()
                  if (to !== n.midi) put(n.id, to)
                }}
                onPointerCancel={letGo}
                className={cn('absolute cursor-ns-resize touch-none rounded-sm border border-raised', mine ? 'z-10 bg-fg' : 'bg-accent', lit(n.at, n.beats) && LIT)}
                style={{ left: share(n.at), width: `max(6px, ${share(n.beats)})`, top: (high - midi) * lane, height: Math.max(6, lane), opacity: mine ? 1 : 0.45 + 0.55 * n.velocity }}
              />
            )
          })}
        </div>
      </div>
      <div className="flex h-6 items-center gap-1 text-xs text-fg-subtle">
        {note ? (
          <>
            <span className="min-w-0 flex-1 truncate">
              <span className="font-medium text-fg">{spell(held ?? note.midi, like)}</span>, {note.beats === 1 ? '1 beat' : `${Math.round(note.beats * 100) / 100} beats`}
            </span>
            <IconButton label="Higher" icon={ArrowUp} onClick={() => move(1)} />
            <IconButton label="Lower" icon={ArrowDown} onClick={() => move(-1)} />
            <IconButton label="Take this note out" icon={Trash2} onClick={() => put(note.id, null)} />
          </>
        ) : (
          <span className="truncate">Drag a note up or down{key ? '. It stays in the key; hold Alt for any note' : ''}.</span>
        )}
      </div>
    </div>
  )
}
