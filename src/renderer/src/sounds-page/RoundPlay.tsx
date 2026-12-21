/** The play button of a sound on the Sounds page: the whole sound, loops until stopped. */
import { Play, Square } from 'lucide-react'
import { Spinner, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { togglePlayer, usePlayer } from './player'

export function RoundPlay({ sound, name, large = false }: { sound: string; name: string; large?: boolean }) {
  const on = usePlayer((s) => s.ref === sound && !s.original)
  const loading = usePlayer((s) => on && s.loading)
  const label = on ? 'Stop' : `Play ${name}`
  const Icon = on ? Square : Play
  return (
    <Tooltip content={on ? 'Stop' : 'Play'}>
      <button
        type="button"
        aria-label={label}
        data-play-sound={sound}
        onClick={() => togglePlayer(sound)}
        className={cn(
          'flex shrink-0 items-center justify-center rounded-full border transition-colors duration-100 ease-out',
          large ? 'size-10' : 'size-7',
          on ? 'border-accent text-accent' : large ? 'border-transparent bg-accent text-accent-fg hover:bg-accent-hover' : 'border-line text-fg-muted hover:border-line-strong hover:text-fg',
        )}
      >
        {loading ? <Spinner size={large ? 16 : 12} /> : <Icon size={(large ? 15 : 11) - (on ? 1 : 0)} strokeWidth={2.25} fill="currentColor" className={on ? undefined : 'translate-x-px'} />}
      </button>
    </Tooltip>
  )
}
