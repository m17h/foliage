import { Slider } from '@/components/ui'
import { changeSong, songGesture } from './actions'

export interface SongSliderProps {
  path: string
  /** The place in the song or sound file it changes. */
  at: string
  label: string
  value: number
  /** Where a double-click goes back to. */
  reset?: number
  min: number
  max: number
  step: number
  precision?: number
  unit?: string
  withInput?: boolean
  dimmed?: boolean
  /** What the file gets for a value, when it is not the number itself. */
  made?: (value: number) => unknown
  /** After each change that is one step to undo. */
  onDone?: () => void
}

/** A slider for one number of a song or sound file: heard while it is dragged, one step to undo. */
export function SongSlider({ path, at, label, value, reset, made = (v) => v, onDone, ...range }: SongSliderProps) {
  const gesture = songGesture(path, label, at, made)
  const then = (change: (value: number) => void) => (to: number): void => {
    change(to)
    onDone?.()
  }
  return (
    <Slider
      value={value}
      aria-label={label}
      inputClassName="w-16"
      {...(reset === undefined ? {} : { marks: [reset], onReset: () => then((to) => changeSong(path, label, [{ at, to: made(to) }]))(reset) })}
      {...range}
      {...gesture}
      onChangeEnd={then(gesture.onChangeEnd)}
      onCommit={then(gesture.onCommit)}
    />
  )
}

/** Decimals that show a step of this size. */
export const decimalsFor = (step: number): number => (step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3)
