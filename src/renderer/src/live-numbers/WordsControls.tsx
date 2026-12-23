/**
 * Hand controls for words written in the game's code: a field as wide as the
 * inspector that grows with the text, what fills its holes ("{move} is filled
 * in by the game"), and where it is in the code. `CodeWordsCard` is the
 * selected bubble, hint or sign in the paused game, also when its words are a
 * setting of an object (a villager's lines).
 */
import { useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Crosshair, Palette, Type } from 'lucide-react'
import type { LiveNumber } from '@shared/live-numbers/format'
import { missingHoles } from '@shared/live-numbers/words'
import { More, Section, Textarea } from '@/components/ui'
import { useSceneStore } from '@/store/scene'
import { InCodeMark, LiveNote, LiveRow } from './LiveControls'
import { commitLive, shownValue, useLiveNumbers } from './store'
import { inOriginal, isSettingWords, type SettingWords } from './setting-words'
import { colorNames, commitWords, linesBeside, type ScreenWords } from './words'

const list = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
/** Colors shown before More. */
const SHOWN_COLORS = 6
const braces = (names: readonly string[]) => list([...new Set(names)].map((n) => `{${n}}`))

/** One text of the code: Enter keeps it (Shift+Enter: a new line), Esc goes back. */
export function LiveWords({ n, autoFocus }: { n: LiveNumber; autoFocus?: boolean }) {
  const value = String(useLiveNumbers((s) => shownValue(s, n)))
  return <WordsField value={value} holes={n.holes} autoFocus={autoFocus} onCommit={(text) => void commitLive(n, text)} />
}

function WordsField({ value, holes, autoFocus, onCommit }: { value: string; holes?: LiveNumber['holes']; autoFocus?: boolean; onCommit: (text: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const gone = draft !== null ? missingHoles(draft, holes) : []
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft)
    setDraft(null)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation()
    if (event.key === 'Escape') {
      event.preventDefault()
      setDraft(null)
      event.currentTarget.blur()
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      commit()
      event.currentTarget.blur()
    }
  }
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <Textarea
        value={draft ?? value}
        aria-label={`Words: ${value.slice(0, 60)}`}
        autoFocus={autoFocus}
        minRows={1}
        maxRows={10}
        maxLength={2000}
        data-ui-consume-escape={draft !== null ? '' : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={onKeyDown}
      />
      {gone.length ? (
        <span className="text-2xs text-warning">Without {braces(gone)}, the game no longer shows that value here.</span>
      ) : null}
    </div>
  )
}

/** One text as an inspector row of its own (no name beside it: the words say what they are). */
export function LiveWordsRow({ n }: { n: LiveNumber }) {
  return (
    <div className="flex flex-col" data-live-number={n.id} data-testid="live-words">
      <div className="flex items-start gap-1">
        <LiveWords n={n} />
        <span className="flex h-7 items-center">
          <InCodeMark n={n} />
        </span>
      </div>
      <LiveNote n={n} />
    </div>
  )
}

/** One text set on an object: whose it is and which setting, the words, and the way to that object. */
function SettingWordsRow({ words }: { words: SettingWords }) {
  const original = inOriginal(words)
  return (
    <div className="flex flex-col gap-0.5" data-setting-words={words.id} data-testid="setting-words">
      <div className="flex min-w-0 items-center gap-1 text-2xs text-fg-subtle">
        <span className="min-w-0 flex-1 truncate">
          {words.label} of <span className="text-fg-muted">{words.owner}</span>
          {original ? ' (reusable object)' : ''}
        </span>
        {original ? null : (
          <button
            type="button"
            className="flex shrink-0 items-center gap-1 rounded-sm px-1 text-accent-hover hover:bg-hover hover:text-fg"
            onClick={() => useSceneStore.getState().select(words.entity, 'replace')}
          >
            <Crosshair size={10} strokeWidth={2} aria-hidden />
            Select
          </button>
        )}
      </div>
      <WordsField value={words.value} onCommit={(text) => commitWords(words, text)} />
    </div>
  )
}

/** In the paused game: the colors the game's code gives the selected piece of the screen (its CSS). */
export function CodeColorsCard({ found }: { found: readonly LiveNumber[] }) {
  if (!found.length) return null
  const names = colorNames(found)
  const first = found.slice(0, SHOWN_COLORS)
  const rest = found.slice(SHOWN_COLORS)
  return (
    <Section title="Colors" icon={Palette} storageKey="inspector.code-colors">
      <div className="flex flex-col gap-1.5 [--field-label-width:112px]" data-testid="code-colors">
        {first.map((n, i) => (
          <LiveRow key={n.id} n={n} label={names[i]} />
        ))}
        {rest.length ? (
          <More id="inspector.code-colors" count={rest.length}>
            {rest.map((n, i) => (
              <LiveRow key={n.id} n={n} label={names[SHOWN_COLORS + i]} />
            ))}
          </More>
        ) : null}
      </div>
    </Section>
  )
}

/** In the paused game: the words the selected piece of the screen shows, when the game's code wrote them. */
export function CodeWordsCard({ found: all }: { found: readonly ScreenWords[] }) {
  if (!all.length) return null
  const found = all.filter((w): w is LiveNumber => !isSettingWords(w))
  const beside = found.length === 1 && all.length === 1 ? linesBeside(found[0]!) : []
  const holes = [...new Set(found.flatMap((n) => n.holes?.map((h) => h.name) ?? []))]
  const files = [...new Set(found.map((n) => n.file))]
  return (
    <Section title="Words" icon={Type} storageKey="inspector.code-words">
      <div className="flex flex-col gap-1.5" data-testid="code-words">
        {all.map((w) => (isSettingWords(w) ? <SettingWordsRow key={w.id} words={w} /> : <LiveWordsRow key={w.id} n={w} />))}
        {found.length ? (
          <p className="text-2xs leading-4 text-fg-subtle">
            Said by the game’s code, in {list(files)}.{holes.length ? ` The game fills in ${braces(holes)}.` : ''}
          </p>
        ) : null}
        {beside.length ? (
          <More id="inspector.code-words" count={beside.length}>
            <p className="pb-0.5 text-2xs text-fg-subtle">Said in the same places, picked by the game:</p>
            {beside.slice(0, 60).map((n) => (
              <LiveWordsRow key={n.id} n={n} />
            ))}
          </More>
        ) : null}
      </div>
    </Section>
  )
}
