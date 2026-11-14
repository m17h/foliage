/**
 * A behavior parameter of type "sound" on its card: the sound's name (or
 * None), a play button, and the sound picker on click. An audio file or a
 * sound recipe dragged from Assets onto it is used too.
 */
import { useState } from 'react'
import { X } from 'lucide-react'
import { isAudioPath, isSoundPath } from '@shared/sound/format'
import { buttonFieldSurface, IconButton } from '@/components/ui'
import { cn } from '@/lib/cn'
import { getAssetDrag, hasAssetDrag, peekAssetDrag } from '@/lib/asset-drag'
import { openSoundPicker, PlayButton } from './SoundPicker'
import { soundName } from './actions'

const isSoundFile = (path: string) => isAudioPath(path) || isSoundPath(path)

export function SoundParamPicker({ value, mixed, onChange, 'aria-label': ariaLabel }: { value: string; mixed: boolean; onChange: (value: string) => void; 'aria-label': string }) {
  const [over, setOver] = useState(false)
  return (
    <div
      className={cn('flex min-w-0 flex-1 items-center gap-1 rounded-md', over && 'ring-1 ring-accent')}
      onDragOver={(event) => {
        if (!hasAssetDrag(event.dataTransfer) || !isSoundFile(peekAssetDrag()?.path ?? '')) return
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false)
        const path = getAssetDrag(event.dataTransfer)?.path ?? peekAssetDrag()?.path
        if (path && isSoundFile(path)) {
          event.preventDefault()
          onChange(path)
        }
      }}
    >
      <button
        type="button"
        aria-label={ariaLabel}
        onClick={() => openSoundPicker((ref) => onChange(ref), { title: `Choose: ${ariaLabel}` })}
        className={cn(buttonFieldSurface, 'flex h-6 min-w-0 flex-1 items-center px-2 text-left text-xs')}
      >
        <span className={cn('truncate', value && !mixed ? 'text-fg' : 'text-fg-subtle')}>{mixed ? 'Mixed' : value ? soundName(value) : 'None'}</span>
      </button>
      {value && !mixed ? (
        <>
          <PlayButton sound={value} />
          <IconButton label="No sound" icon={X} onClick={() => onChange('')} />
        </>
      ) : null}
    </div>
  )
}
