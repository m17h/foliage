/**
 * Hand controls for values written in the code (Live numbers): the same
 * controls as a behavior's settings (a slider with a typeable value, a
 * switch, a color, a text field, an x/y/z row), a quiet "in code" mark that
 * shows where the value is and opens it in the code view, "Make a slider for
 * this" on right-click, and a line when the running game needs a restart to
 * show a change. Used by behavior cards ("Numbers in its code") and the code
 * view's value editor.
 */
import { useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { CodeXml, RotateCcw } from 'lucide-react'
import { decimalsOf } from '@/components/ui/number'
import { ColorField, Field, Input, NumberField, Slider, Switch, Tooltip, VectorField } from '@/components/ui'
import { cn } from '@/lib/cn'
import { SliderSource, type SettingAddress } from '@/sliders/MakeSlider'
import { CODE_TARGET_PREFIX, type LiveNumber, type LiveValue } from '@shared/live-numbers/format'
import { openCodeView } from '@/panels/code/code-store'
import {
  beginLive,
  commitLive,
  endLive,
  gameStateOf,
  previewLive,
  rangeOf,
  restartBehaviorsFor,
  restartGameForLive,
  shownValue,
  useLiveNumbers,
} from './store'

/** Decimals a number is shown with: its step's, or its own (up to 4). */
export function precisionOf(n: LiveNumber, value: number): number {
  return Math.min(4, Math.max(decimalsOf(n.step ?? 0.1), decimalsOf(Number(value.toFixed(4)))))
}

/** The Tuning address of a live number (number, switch and color values can drive a slider). */
export function liveAddress(n: LiveNumber): SettingAddress | null {
  if (n.kind === 'text') return null
  const range = n.kind === 'number' ? { min: n.min, max: n.max, step: n.step, ...(n.unit ? { unit: n.unit } : {}) } : {}
  return { on: [`${CODE_TARGET_PREFIX}${n.file}`], field: n.anchor, label: n.label, ...range }
}

/** The control for one value, by its kind. */
export function LiveControl({ n, autoFocus, className }: { n: LiveNumber; autoFocus?: boolean; className?: string }) {
  const value = useLiveNumbers((s) => shownValue(s, n))
  switch (n.kind) {
    case 'number':
      return <LiveNumberControl n={n} value={value as number} autoFocus={autoFocus} className={className} />
    case 'boolean':
      return (
        <div className={cn('flex min-w-0 flex-1 items-center', className)}>
          <Switch checked={value === true} aria-label={n.label} onCheckedChange={(next) => void commitLive(n, next)} />
        </div>
      )
    case 'color':
      return (
        <ColorField
          value={value as string}
          className={cn('flex-1', className)}
          aria-label={n.label}
          onChangeStart={() => beginLive(n)}
          onChange={(v) => previewLive(n, v)}
          onChangeEnd={() => endLive()}
          onCommit={(v) => void commitLive(n, v)}
        />
      )
    case 'text':
      return <LiveText n={n} value={value as string} autoFocus={autoFocus} className={className} />
  }
}

function LiveNumberControl({ n, value, autoFocus, className }: { n: LiveNumber; value: number; autoFocus?: boolean; className?: string }) {
  const widened = useLiveNumbers((s) => s.ranges[n.id])
  const range = rangeOf({ ranges: widened ? { [n.id]: widened } : {} }, n)
  const shown = { min: Math.min(range.min, value), max: Math.max(range.max, value) }
  const precision = precisionOf(n, value)
  // The typed value is never held to the slider's ends: the range widens instead (commitLive).
  const field = (
    <NumberField
      value={value}
      step={range.step}
      scrubStep={range.step / 5}
      precision={precision}
      unit={n.unit === '°' ? '°' : n.unit ? ` ${n.unit}` : undefined}
      className="w-16 shrink-0 @max-[300px]:w-auto @max-[300px]:flex-1"
      aria-label={n.label}
      inputRef={autoFocus ? (el) => el?.focus() : undefined}
      onScrubStart={() => beginLive(n)}
      onChange={(v) => previewLive(n, v)}
      onScrubEnd={() => endLive()}
      onCommit={(v) => void commitLive(n, v)}
    />
  )
  return (
    <div className={cn('flex min-w-0 flex-1 items-center gap-2', className)}>
      <div className="flex min-w-0 flex-1 @max-[300px]:hidden">
        <Slider
          value={value}
          min={shown.min}
          max={shown.max}
          step={range.step}
          marks={[n.value as number]}
          aria-label={n.label}
          onChangeStart={() => beginLive(n)}
          onChange={(v) => previewLive(n, v)}
          onChangeEnd={() => endLive()}
          onCommit={(v) => void commitLive(n, v)}
        />
      </div>
      {field}
    </div>
  )
}

function LiveText({ n, value, autoFocus, className }: { n: LiveNumber; value: string; autoFocus?: boolean; className?: string }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft !== null && draft !== value) void commitLive(n, draft)
    setDraft(null)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation()
    if (event.key === 'Escape') {
      event.preventDefault()
      setDraft(null)
      event.currentTarget.blur()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      commit()
      event.currentTarget.blur()
    }
  }
  return (
    <Input
      value={draft ?? value}
      aria-label={n.label}
      autoFocus={autoFocus}
      maxLength={200}
      className={cn('flex-1', className)}
      data-ui-consume-escape={draft !== null ? '' : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={onKeyDown}
    />
  )
}

/** x/y/z parts of one vector in the code as one row. */
export function LiveVectorControl({ parts }: { parts: readonly LiveNumber[] }) {
  const values = useLiveNumbers((s) => parts.map((p) => shownValue(s, p) as number).join('\u0000'))
  const tuple = values.split('\u0000').map(Number)
  const v: [number, number, number] = [tuple[0] ?? 0, tuple[1] ?? 0, tuple[2] ?? 0]
  const byAxis = new Map(parts.map((p) => [p.vector!.axis, p]))
  const axes = [0, 1, 2].filter((a) => byAxis.has(a)) as (0 | 1 | 2)[]
  const first = parts[0]!
  const changedAxis = (next: readonly number[]) => axes.find((a) => next[a] !== v[a])
  const precision = Math.max(...parts.map((p) => precisionOf(p, v[p.vector!.axis] ?? 0)))
  const scrubbing = useRef<LiveNumber | null>(null)
  return (
    <VectorField
      value={v}
      axes={axes}
      step={first.step ?? 0.1}
      scrubStep={(first.step ?? 0.1) / 5}
      precision={precision}
      aria-label={first.vector?.label ?? first.label}
      className="flex-1"
      onScrubStart={() => {
        scrubbing.current = null
      }}
      onChange={(next) => {
        const axis = changedAxis(next)
        const p = axis === undefined ? null : byAxis.get(axis)
        if (!p) return
        if (scrubbing.current !== p) {
          if (scrubbing.current) endLive()
          scrubbing.current = p
          beginLive(p)
        }
        previewLive(p, next[axis!]!)
      }}
      onScrubEnd={() => {
        scrubbing.current = null
        endLive()
      }}
      onCommit={(next) => {
        const axis = changedAxis(next)
        const p = axis === undefined ? null : byAxis.get(axis)
        if (p) void commitLive(p, next[axis!]!)
      }}
    />
  )
}

/** Where the value is in the code, quietly; a click shows it there. */
export function InCodeMark({ n }: { n: LiveNumber }) {
  const text = `In the code: ${n.file}:${n.line}\n${n.context}\nClick to see it in the code.`
  return (
    <Tooltip content={<span className="whitespace-pre-line">{text}</span>}>
      <button
        type="button"
        aria-label={`See ${n.label} in the code (${n.file} line ${n.line})`}
        data-testid="in-code-mark"
        onClick={() => openCodeView(n.file, { line: n.line })}
        className="flex size-4 shrink-0 items-center justify-center rounded-sm text-fg-faint hover:bg-hover hover:text-fg-muted"
      >
        <CodeXml size={11} strokeWidth={2} aria-hidden />
      </button>
    </Tooltip>
  )
}

/** What the running game makes of a change: a restart to see it, or older code running. */
export function LiveNote({ n, className }: { n: LiveNumber; className?: string }) {
  const note = useLiveNumbers((s) => s.notes[n.id])
  const game = useLiveNumbers((s) => gameStateOf(s.session, n.file, s.scans[n.file]?.hash))
  let text: ReactNode = null
  let action: { label: string; run: () => void } | null = null
  if (game === 'stale') {
    text = 'The game runs older code of this file'
    action = { label: 'Restart game', run: restartGameForLive }
  } else if (game === 'running' && note?.reads === 'start') {
    if (note.behaviors.length) {
      const names = note.behaviors.join(', ')
      text = `Used when ${names} starts`
      action = { label: note.behaviors.length === 1 ? 'Start it again' : 'Start them again', run: () => restartBehaviorsFor(note.behaviors) }
    } else {
      text = 'Used when the game starts'
      action = { label: 'Restart game', run: restartGameForLive }
    }
  }
  if (!text) return null
  return (
    <div className={cn('flex min-w-0 items-center gap-1.5 text-2xs text-fg-subtle', className)} data-testid="live-note">
      <span className="min-w-0 truncate">{text}</span>
      {action ? (
        <button
          type="button"
          onClick={action.run}
          className="flex shrink-0 items-center gap-1 rounded-sm px-1 text-accent-hover hover:bg-hover hover:text-fg"
        >
          <RotateCcw size={10} strokeWidth={2} aria-hidden />
          {action.label}
        </button>
      ) : null}
    </div>
  )
}

/** One value as an inspector row: its name, the "in code" mark, the control; right-click makes a slider. */
export function LiveRow({ n }: { n: LiveNumber }) {
  const address = liveAddress(n)
  const control = <LiveControl n={n} />
  return (
    <div className="flex flex-col" data-live-number={n.id}>
      <Field label={n.label} hint={`${n.label} · ${n.context}`} accessory={<InCodeMark n={n} />}>
        {address ? (
          <SliderSource address={address} color={n.kind === 'color'}>
            {control}
          </SliderSource>
        ) : (
          control
        )}
      </Field>
      <LiveNote n={n} className="pl-[calc(var(--field-label-width,80px)+8px)]" />
    </div>
  )
}

/** A vector's parts as one inspector row. */
export function LiveVectorRow({ parts }: { parts: readonly LiveNumber[] }) {
  const first = parts[0]!
  return (
    <div className="flex flex-col" data-live-number={first.id}>
      <Field label={first.vector?.label ?? first.label} hint={`${first.vector?.label ?? first.label} · ${first.context}`} accessory={<InCodeMark n={first} />}>
        <LiveVectorControl parts={parts} />
      </Field>
      <LiveNote n={first} className="pl-[calc(var(--field-label-width,80px)+8px)]" />
    </div>
  )
}

/** Rows for a list of values: a vector's parts together, the rest one row each. */
export function groupLiveRows(numbers: readonly LiveNumber[]): LiveNumber[][] {
  const rows: LiveNumber[][] = []
  const vectors = new Map<string, LiveNumber[]>()
  for (const n of numbers) {
    if (n.vector && n.vector.size <= 3) {
      const key = `${n.file}|${n.vector.key}`
      const row = vectors.get(key)
      if (row) {
        row.push(n)
        continue
      }
      const fresh = [n]
      vectors.set(key, fresh)
      rows.push(fresh)
    } else rows.push([n])
  }
  return rows
}

/** The line of code a value is in, quietly (the value's editor in the code view). */
export function CodeContext({ n }: { n: LiveNumber }) {
  return (
    <code className="block min-w-0 truncate rounded-sm bg-sunken px-1.5 py-1 font-mono text-2xs text-fg-subtle" title={n.context}>
      {n.context}
    </code>
  )
}
