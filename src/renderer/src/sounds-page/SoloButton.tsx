import { Headphones } from 'lucide-react'
import { Button, Collapse, ICON_STROKE, IconButton } from '@/components/ui'
import { hearAll, momentOf, soloOf, toggleSolo, useMoments } from './moments'
import { playSound, usePlayer } from './player'
import { soundDocument } from './store'

/** Hears one part of a song or sound alone. Beside its mute, and unlike that only for listening: nothing is changed. */
export function SoloButton({ path, name }: { path: string; name: string }) {
  const on = useMoments((s) => soloOf(path, s).includes(name))
  return (
    <IconButton
      label={on ? `Stop hearing only ${name}` : `Hear only ${name}`}
      icon={Headphones}
      pressed={on}
      onClick={(event) => {
        toggleSolo(path, name, event.shiftKey || event.ctrlKey || event.metaKey)
        if (!soloOf(path).length) return
        // One that loops takes over where it is; a short one is played again.
        const goesOn = usePlayer.getState().ref === path && (/\.song\.json$/i.test(path) || soundDocument(path)?.loop || momentOf(path))
        if (!goesOn) void playSound(path, { from: momentOf(path)?.from ?? 0 })
      }}
    />
  )
}

const listed = (names: readonly string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}` : (names[0] ?? ''))

/** Says that not everything is heard, and ends it. */
export function SoloNote({ path }: { path: string }) {
  const solo = useMoments((s) => soloOf(path, s))
  return (
    <Collapse open={solo.length > 0}>
      {solo.length ? (
        <div className="flex h-7 items-center gap-1.5 rounded-md bg-accent-soft pr-0.5 pl-2 text-xs text-fg" data-testid="solo-note">
          <Headphones size={12} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1 truncate" title="Shift-click the headphones of another part to hear it too">
            Only {listed(solo)} {solo.length > 1 ? 'play' : 'plays'}
          </span>
          <Button size="sm" variant="ghost" onClick={() => hearAll(path)}>
            Hear all
          </Button>
        </div>
      ) : null}
    </Collapse>
  )
}
