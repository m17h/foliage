/**
 * Whose recordings a song plays, and the project's choice to use only those that need no credit.
 * The credits themselves write themselves: every export carries them (main/export).
 */
import { useEffect, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { ICON_STROKE, Switch, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { loadSongCode } from '@/music/song-code'
import { useSongs } from '@/music/service'
import type { SongDoc } from '@shared/music/format'
import { songSources, type SongSources } from '@shared/music/sources'
import { setCreditFree } from './actions'
import { Part } from './Part'
import { soundBook, useSoundFiles } from './store'

export const useCreditFree = (): boolean => useSoundFiles((s) => !!soundBook(s.files).creditFree)

/** The project-wide switch: hides instruments whose makers ask for a credit, from the person and from the AI. */
export function CreditSwitch({ className }: { className?: string }) {
  const free = useCreditFree()
  return (
    <div className={cn('flex min-h-7 items-center gap-2', className)}>
      <Tooltip content="Hides instruments whose makers want to be named, for you and for the AI, in this whole project">
        <span className="min-w-0 flex-1 text-xs text-fg-muted">Only instruments that need no credit</span>
      </Tooltip>
      <Switch checked={free} aria-label="Only instruments that need no credit" onCheckedChange={setCreditFree} />
    </div>
  )
}

export function SongSourcesPart({ path, song }: { path: string; song: SongDoc }) {
  const free = useCreditFree()
  // Made again when the song was rendered again, which it is when its code changes.
  const key = useSongs((s) => s.songs[path]?.render?.key)
  const [found, setFound] = useState<SongSources>(() => songSources(song))
  useEffect(() => {
    let mine = true
    void loadSongCode(song).then((whole) => mine && setFound(songSources(whole)))
    return () => {
      mine = false
    }
  }, [song, key])
  const { sources, files } = found
  const asked = sources.some((s) => s.credit)
  return (
    <Part title="Sources">
      {sources.length || files.length ? null : <p className="text-xs text-fg-subtle">Every sound in this song is made by Foliage. Nothing to credit.</p>}
      {sources.map((s) => (
        <div key={s.id} className="flex flex-col py-0.5" data-source={s.id}>
          <a href={s.url} target="_blank" rel="noreferrer" className="group/source flex w-fit max-w-full items-center gap-1 text-sm text-fg hover:text-accent">
            <span className="truncate">{s.name}</span>
            <ExternalLink size={11} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-faint group-hover/source:text-accent" />
          </a>
          <p className="text-xs text-fg-subtle">Recorded by {s.by}</p>
          <p className={cn('text-xs', s.credit ? 'text-warning' : 'text-fg-subtle')}>{s.credit ? `Needs a credit: “${s.credit}”` : 'No credit needed'}</p>
        </div>
      ))}
      {files.map((file) => (
        <p key={file} className="truncate text-xs text-fg-subtle" title={file}>
          {file}, a file of this project
        </p>
      ))}
      {asked ? <p className="text-xs text-fg-muted">{free ? 'This song still plays an instrument that needs a credit. Pick another one above, or ask the AI to.' : 'Exported games carry this credit in CREDITS.txt. Keep that file with the game, or show the line in its credits.'}</p> : null}
      <CreditSwitch />
    </Part>
  )
}
