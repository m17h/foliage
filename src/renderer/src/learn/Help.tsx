/**
 * The same small, quiet way to learn any place: a "?" that opens one
 * sentence, a little picture made by the engine, where it lives, "Show me"
 * (points at its controls in turn), "Make it" where it applies and "Ask the
 * AI about this". In a section it shows while the section is hovered or has
 * focus (`learn-reveal`), so the calm view stays calm; nothing opens by
 * itself and nothing nags.
 */
import { useState } from 'react'
import { CircleHelp, MapPin, Sparkles } from 'lucide-react'
import { Button, IconButton, Popover, PopoverContent, PopoverTrigger } from '@/components/ui'
import { cn } from '@/lib/cn'
import { howTo, type HowTo } from './howto'
import { HowToPicture } from './Preview'
import { askAI, makeIt, showMe } from './run'
import './entries'
import './learn.css'

export interface HelpButtonProps {
  /** A how-to id ("place.look", "look.weather"). */
  topic: string
  /** Shown only while its section is hovered or focused (default), or always (screen headers). */
  quiet?: boolean
  side?: 'top' | 'bottom' | 'left' | 'right'
  className?: string
}

export function HelpButton({ topic, quiet = true, side = 'bottom', className }: HelpButtonProps) {
  const entry = howTo(topic)
  const [open, setOpen] = useState(false)
  if (!entry) return null
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <span className={cn(quiet && 'learn-reveal', 'inline-flex', className)} data-state={open ? 'open' : 'closed'}>
        <PopoverTrigger asChild>
          <IconButton label={`About ${entry.title}`} icon={CircleHelp} data-help={topic} />
        </PopoverTrigger>
      </span>
      <PopoverContent side={side} align="end" className="w-[300px] p-0" onClick={(e) => e.stopPropagation()}>
        {open ? <HelpCard entry={entry} close={() => setOpen(false)} /> : null}
      </PopoverContent>
    </Popover>
  )
}

export function HelpCard({ entry, close }: { entry: HowTo; close(): void }) {
  const then = (action: () => void) => () => {
    close()
    requestAnimationFrame(action)
  }
  return (
    <div className="flex flex-col" data-testid="help-card">
      {entry.preview ? <HowToPicture preview={entry.preview} className="aspect-[2/1] w-full rounded-t-lg border-b border-line" /> : null}
      <div className="flex flex-col gap-1.5 p-3">
        <h3 className="text-sm font-semibold text-fg">{entry.title}</h3>
        <p className="text-sm text-fg-muted">{entry.sentence}</p>
        <p className="flex items-start gap-1.5 text-xs text-fg-subtle">
          <MapPin size={12} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" />
          {entry.where}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {entry.tour?.length ? (
            <Button size="sm" variant="secondary" onClick={then(() => showMe(entry))}>
              Show me
            </Button>
          ) : null}
          {entry.make && entry.group ? (
            <Button size="sm" variant="secondary" onClick={then(() => makeIt(entry))}>
              Make it
            </Button>
          ) : null}
          <Button size="sm" variant="accent" icon={Sparkles} onClick={then(() => askAI(entry))}>
            Ask the AI about this
          </Button>
        </div>
      </div>
    </div>
  )
}

