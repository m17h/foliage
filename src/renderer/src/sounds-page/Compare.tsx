/**
 * Comparing versions of a sound by ear: the song before and after the last changes, versions the AI
 * offers (of any sound file), or a sound and what replaced it. Switching goes on from the same place, all are equally
 * loud, and one is kept. One quiet line until it is opened; nothing at all when there is nothing to compare.
 */
import { useEffect, useState } from 'react'
import { ArrowLeftRight, CircleAlert, Play, Square, X } from 'lucide-react'
import { Button, Collapse, ICON_STROKE, IconButton, Input, Spinner, Switch, toast } from '@/components/ui'
import { cn } from '@/lib/cn'
import { putBack } from './actions'
import { hearSide, useCompareSides, useHeardSide, useReadySides, type ReadySide } from './sides'
import type { SoundItem } from './list'
import { stopPlayer } from './player'
import { BEFORE, keepVersion, lostWith, NOW, noteAnswer, undoLast, useVersions, whenWords, type VersionSide } from './versions'

const WHO = { ai: 'The AI changed this', you: 'You changed this', file: 'This changed' }

/** 0 to n-1 in a random order. */
function shuffled(n: number): number[] {
  const order = Array.from({ length: n }, (_, i) => i)
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[order[i], order[j]] = [order[j]!, order[i]!]
  }
  return order
}

export function Compare({ item }: { item: SoundItem }) {
  const sides = useCompareSides(item)
  const entry = useVersions((s) => s.entries[item.ref])
  const offer = item.swap ? undefined : entry?.offer
  const [open, setOpen] = useState(false)
  // Something to choose from opens by itself; a change only says that it can be compared.
  useEffect(() => setOpen(!!offer), [offer?.at])
  const some = sides.length > 1
  const title = offer ? (offer.ask ?? `${sides.length} versions to choose from`) : item.swap ? 'Compare with the original' : entry?.before ? `${WHO[entry.before.by]} ${whenWords(entry.before.at)}` : ''
  const close = (): void => {
    if (open) stopSide(item.ref)
    setOpen(false)
  }
  return (
    <Collapse open={some} gap={12}>
      <div data-testid="compare" className={cn('flex flex-col rounded-lg border p-3', offer ? 'border-accent-line bg-accent-soft' : 'border-line')}>
        <div className="flex min-h-6 items-center gap-2">
          <ArrowLeftRight size={14} strokeWidth={ICON_STROKE} aria-hidden className={cn('shrink-0', offer ? 'text-accent' : 'text-fg-subtle')} />
          <p className={cn('min-w-0 flex-1 text-sm', open ? 'text-fg' : 'truncate text-fg-muted')}>{open && !offer ? 'Which one is better?' : title}</p>
          {open ? (
            <IconButton label="Close" icon={X} onClick={close} />
          ) : (
            <Button size="sm" onClick={() => setOpen(true)}>
              Compare
            </Button>
          )}
        </div>
        <Collapse open={open && some}>
          <Sides item={item} sides={sides} open={open && some} onKept={() => setOpen(false)} />
        </Collapse>
      </div>
    </Collapse>
  )
}

/** Stops the sound when it is one of the versions compared. */
const stopSide = (ref: string): void => stopPlayer(0.08, ref)

function Sides({ item, sides, open, onKept }: { item: SoundItem; sides: VersionSide[]; open: boolean; onKept: () => void }) {
  const { ready, error } = useReadySides(item, sides, open)
  const heard = useHeardSide(item.ref)
  const [order, setOrder] = useState<number[] | null>(null)
  const [note, setNote] = useState('')
  const hidden = !!order && order.length === sides.length
  const shown = hidden ? order.map((i) => sides[i]!) : sides
  // The version playing was changed: go on with the new one.
  const playing = heard === null ? undefined : ready?.[heard]?.sound
  useFollow(playing, () => ready && heard !== null && hearSide(item, sides, ready, heard, !hidden))
  useEffect(() => () => stopSide(item.ref), [item.ref])

  const keep = (side: VersionSide): void => {
    stopSide(item.ref)
    onKept()
    keepSide(item, side, sides, note)
  }
  return (
    <div className="flex flex-col gap-2 pt-2">
      {shown.map((side, i) => (
        <SideRow
          key={hidden ? `hidden ${i}` : side.id}
          name={hidden ? `Version ${i + 1}` : side.name}
          about={hidden ? null : side.about}
          lost={hidden || item.swap ? [] : lostWith(item.ref, side.version)}
          on={heard === side.id}
          ready={!!ready}
          failed={!!error}
          onPlay={() => (heard === side.id ? stopSide(item.ref) : ready && hearSide(item, sides, ready, side.id, !hidden))}
          onKeep={() => keep(side)}
        />
      ))}
      {error ? (
        <p role="alert" className="flex items-start gap-1.5 text-xs whitespace-pre-line text-danger">
          <CircleAlert size={12} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </p>
      ) : null}
      <div className="flex h-6 items-center justify-between">
        <Switch
          label="Hide which is which"
          checked={hidden}
          onCheckedChange={(on) => {
            stopSide(item.ref)
            setOrder(on ? shuffled(sides.length) : null)
          }}
        />
      </div>
      <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Say why, for the AI (optional)" aria-label="A note for the AI" />
    </div>
  )
}

/** Calls `fn` when a sound that is there becomes another one. */
function useFollow(sound: ReadySide['sound'] | undefined, fn: () => void): void {
  const [last, setLast] = useState(sound)
  useEffect(() => {
    if (sound === last) return
    setLast(sound)
    if (sound && last && sound.ref === last.ref) fn()
  })
}

interface SideRowProps {
  name: string
  about?: string | null | undefined
  /** What the person set by hand that this version does not have. */
  lost: string[]
  on: boolean
  ready: boolean
  failed: boolean
  onPlay: () => void
  onKeep: () => void
}

function SideRow({ name, about, lost, on, ready, failed, onPlay, onKeep }: SideRowProps) {
  const Icon = on ? Square : Play
  return (
    <div data-side={name} className={cn('flex items-center gap-2 rounded-md border bg-raised py-1.5 pr-2 pl-1.5 transition-colors duration-100', on ? 'border-accent' : 'border-line')}>
      <button type="button" aria-label={on ? `Stop ${name}` : `Play ${name}`} aria-pressed={on} disabled={!ready} onClick={onPlay} className="group/side flex min-w-0 flex-1 items-center gap-2.5 rounded-sm text-left">
        <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-full transition-colors duration-100', on ? 'bg-accent text-accent-fg' : 'bg-active text-fg-muted group-hover/side:text-fg')}>
          {ready || failed ? <Icon size={13} strokeWidth={2.25} fill="currentColor" className={on ? undefined : 'translate-x-px'} /> : <Spinner size={13} label="Getting it ready" />}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium text-fg">{name}</span>
          {about ? <span className="line-clamp-2 text-xs text-fg-subtle">{about}</span> : null}
          {lost.length ? <span className="line-clamp-3 text-xs text-warning">Without what you set since: {lost.join(', ')}</span> : null}
        </span>
      </button>
      <Button size="sm" aria-label={`Keep ${name}`} onClick={onKeep}>
        Keep this one
      </Button>
    </div>
  )
}

/** Keeps a side, says what that did and offers to undo it. */
function keepSide(item: SoundItem, side: VersionSide, sides: readonly VersionSide[], note: string): void {
  const hears = 'The AI hears about it with your next message.'
  const undo = (take: () => boolean) => ({ label: 'Undo', onClick: () => void (take() || toast.info('Something was changed since', { description: 'Undo at the top goes back step by step.' })) })
  if (item.swap) {
    const back = side.id === BEFORE
    if (back) putBack(item.ref)
    noteAnswer(item.ref, `the user compared it by ear with its replacement (${item.swap.to}) and kept ${back ? 'the original' : 'the replacement'}.${note.trim() ? ` Their note: ${JSON.stringify(note.trim())}` : ''}`)
    toast.success(back ? `${item.name} plays itself again` : `${item.name} keeps playing ${item.swapName}`, { description: hears, ...(back ? { action: undo(undoLast()) } : {}) })
    return
  }
  const offered = !sides.some((s) => s.id === BEFORE)
  const { lost, undo: takeBack } = keepVersion(item.ref, side, sides, { note })
  const what = item.source === 'song' ? 'song' : 'sound'
  const title = side.id === NOW ? `The ${what} stays as it is now` : offered ? `“${side.name}” is the ${what} now` : `The ${what} is back to how it was before`
  toast.success(title, { description: [lost.length ? `Gone with it, set by you since: ${lost.join(', ')}.` : '', hears].filter(Boolean).join(' '), action: undo(takeBack) })
}
