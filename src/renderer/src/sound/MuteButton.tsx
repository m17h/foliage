/**
 * The one always-visible sound control: a speaker in the status bar that
 * mutes the editor (sound previews and Play). It earns its place: when a
 * game suddenly makes noise (a call, a quiet room), the way to silence it
 * must be instant and where app state already lives; the game's own volumes
 * stay as they are.
 */
import { Volume2, VolumeX } from 'lucide-react'
import { Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useSoundSettings } from './preview'

export function SoundMuteItem() {
  const muted = useSoundSettings((s) => s.muted)
  const toggle = useSoundSettings((s) => s.toggle)
  return (
    <Tooltip content={muted ? 'Sound is off in the editor and in Play. Click to turn it on.' : 'Mute the editor and Play'} side="top">
      <button
        type="button"
        aria-label={muted ? 'Turn sound on' : 'Mute sound'}
        aria-pressed={muted}
        data-testid="sound-mute"
        onClick={toggle}
        className={cn('flex h-full items-center px-2 transition-colors duration-100 hover:bg-hover hover:text-fg-muted', muted && 'text-warning')}
      >
        {muted ? <VolumeX size={12} strokeWidth={2} aria-hidden /> : <Volume2 size={12} strokeWidth={2} aria-hidden />}
      </button>
    </Tooltip>
  )
}
