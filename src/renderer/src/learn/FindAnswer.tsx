/**
 * An answer in Find: what the thing is, where it lives, and the three ways
 * on (make it now, go to where it lives, or have the AI do it). Esc or Back
 * returns to the list with the question still typed.
 */
import { ArrowLeft, MapPin, Sparkles, Wand2 } from 'lucide-react'
import { Button } from '@/components/ui'
import type { HowTo } from './howto'
import { HowToPicture } from './Preview'
import { askAI, makeIt, showMe, showWhere } from './run'

export function FindAnswer({ entry, onBack, onDone }: { entry: HowTo; onBack(): void; onDone(): void }) {
  const run = (action: () => void) => {
    onDone()
    // After the dialog has closed, so focus and menus behave as if clicked.
    requestAnimationFrame(action)
  }
  const tour = !!entry.tour?.length && !entry.group
  return (
    <div className="flex flex-col gap-3 px-2 pt-1 pb-1" data-testid="find-answer">
      <button type="button" onClick={onBack} className="flex items-center gap-1 self-start rounded-sm text-xs text-fg-subtle transition-colors hover:text-fg">
        <ArrowLeft size={12} strokeWidth={2} aria-hidden /> Back to results
      </button>
      <div className="flex gap-3">
        <HowToPicture preview={entry.preview} className="aspect-video w-[168px] shrink-0 rounded-md border border-line" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className="text-md font-semibold text-fg">{entry.title}</h3>
          <p className="text-sm text-fg-muted">{entry.sentence}</p>
          <p className="mt-1 flex items-start gap-1.5 text-xs text-fg-subtle">
            <MapPin size={12} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" />
            <span>
              <span className="text-fg-muted">Where: </span>
              {entry.where}
            </span>
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-2.5">
        {entry.make ? (
          <Button size="sm" variant="primary" icon={Wand2} autoFocus onClick={() => run(() => makeIt(entry))}>
            Make it
          </Button>
        ) : null}
        {tour ? (
          <Button size="sm" variant="secondary" autoFocus={!entry.make} onClick={() => run(() => showMe(entry))}>
            Show me
          </Button>
        ) : entry.go ? (
          <Button size="sm" variant="secondary" onClick={() => run(() => showWhere(entry))}>
            Show me where
          </Button>
        ) : null}
        <Button size="sm" variant="accent" icon={Sparkles} autoFocus={!entry.make && !tour} onClick={() => run(() => askAI(entry))}>
          Ask the AI
        </Button>
        <span className="ml-auto text-2xs text-fg-faint">The AI’s request goes in the chat box for you to read first.</span>
      </div>
    </div>
  )
}
