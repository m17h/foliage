/**
 * An audio file or sound recipe in Assets: its waveform with a play button
 * (one click plays it; double-clicking the tile does too).
 */
import { Waveform } from './Waveform'
import { PlayButton } from './SoundPicker'

export function SoundThumb({ path, box }: { path: string; box: number }) {
  return (
    <span className="relative flex items-center justify-center rounded-md bg-raised" style={{ width: box, height: box }}>
      <Waveform sound={path} columns={48} className="h-[45%] w-[82%]" />
      <PlayButton sound={path} className="absolute right-1 bottom-1 size-5 bg-panel/80" />
    </span>
  )
}
