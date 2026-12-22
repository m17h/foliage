/**
 * Hand controls for words written in the game's code: a field as wide as the
 * inspector that grows with the text, what fills its holes ("{move} is filled
 * in by the game"), and where it is in the code. `CodeWordsCard` is the
 * selected bubble, hint or sign in the paused game.
 */
import { useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Type } from 'lucide-react'
import type { LiveNumber } from '@shared/live-numbers/format'
import { missingHoles } from '@shared/live-numbers/words'
import { More, Section, Textarea } from '@/components/ui'
import { InCodeMark, LiveNote } from './LiveControls'
import { commitLive, shownValue, useLiveNumbers } from './store'
import { linesBeside } from './words'

const list = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
const braces = (names: readonly string[]) => list([...new Set(names)].map((n) => `{${n}}`))

/** One text of the code: Enter keeps it (Shift+Enter: a new line), Esc goes back. */
export function LiveWords({ n, autoFocus }: { n: LiveNumber; autoFocus?: boolean }) {
  const value = String(useLiveNumbers((s) => shownValue(s, n)))
  const [draft, setDraft] = useState<string | null>(null)
  const gone = draft !== null ? missingHoles(draft, n.holes) : []
  const commit = () => {
    if (draft !== null && draft !== value) void commitLive(n, draft)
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

/** In the paused game: the words the selected piece of the screen shows, when the game's code wrote them. */
export function CodeWordsCard({ found }: { found: readonly LiveNumber[] }) {
  if (!found.length) return null
  const beside = found.length === 1 ? linesBeside(found[0]!) : []
  const holes = [...new Set(found.flatMap((n) => n.holes?.map((h) => h.name) ?? []))]
  const files = [...new Set(found.map((n) => n.file))]
  return (
    <Section title="Words" icon={Type} storageKey="inspector.code-words">
      <div className="flex flex-col gap-1.5" data-testid="code-words">
        {found.map((n) => (
          <LiveWordsRow key={n.id} n={n} />
        ))}
        <p className="text-2xs leading-4 text-fg-subtle">
          Said by the game’s code, in {list(files)}.{holes.length ? ` The game fills in ${braces(holes)}.` : ''}
        </p>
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
