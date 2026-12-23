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
import { programSongSources } from '@shared/program/sources'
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
  return <Sources found={useSources(path, song, songSources)} what="song" />
}

/** The same for a song or sound made by a program. */
export function ProgramSourcesPart({ path, doc, song }: { path: string; doc: Record<string, unknown>; song: boolean }) {
  return <Sources found={useSources(path, doc, programSongSources)} what={song ? 'song' : 'sound'} />
}

function useSources<T>(path: string, doc: T, find: (whole: T) => SongSources): SongSources {
  // Made again when the song was rendered again, which it is when its code changes.
  const key = useSongs((s) => s.songs[path]?.render?.key)
  const [found, setFound] = useState<SongSources>(() => find(doc))
  useEffect(() => {
    let mine = true
    void loadSongCode(doc).then((whole) => mine && setFound(find(whole)))
    return () => {
      mine = false
    }
  }, [doc, key, find])
  return found
}

function Sources({ found, what }: { found: SongSources; what: 'song' | 'sound' }) {
  const free = useCreditFree()
  const { sources, files } = found
  const asked = sources.some((s) => s.credit)
  return (
    <Part title="Sources">
      {sources.length || files.length ? null : <p className="text-xs text-fg-subtle">{what === 'song' ? 'Every sound in this song is made by Foliage.' : 'Made without recordings.'} Nothing to credit.</p>}
      {sources.map((s) => (
        <div key={s.id} className="flex flex-col py-0.5" data-source={s.id}>
          <a href={s.url} target="_blank" rel="noreferrer" className="group/source flex w-fit max-w-full items-center gap-1 text-sm text-fg hover:text-accent">
            <span className="truncate">{s.name}</span>
            <ExternalLink size={11} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0 text-fg-faint group-hover/source:text-accent" />
          </a>
          <p className="text-xs text-fg-subtle">{s.id.startsWith('npm:') ? `Package by ${s.by} · licence: ${s.licence}` : `Recorded by ${s.by}`}</p>
          <p className={cn('text-xs', s.credit ? 'text-warning' : 'text-fg-subtle')}>{s.credit ? `Needs a credit: “${s.credit}”` : 'No credit needed'}</p>
        </div>
      ))}
      {files.map((file) => (
        <p key={file} className="truncate text-xs text-fg-subtle" title={file}>
          {file}, a file of this project
        </p>
      ))}
      {asked ? <p className="text-xs text-fg-muted">{free ? what === 'song' ? 'This song still plays an instrument that needs a credit. Pick another one above, or ask the AI to.' : 'This sound still plays a recording that needs a credit. Ask the AI to use another one.' : 'Exported games carry this credit in CREDITS.txt. Keep that file with the game, or show the line in its credits.'}</p> : null}
      <CreditSwitch />
    </Part>
  )
}
