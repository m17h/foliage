/** Ready-made part motions as animation specs for the core's `animateParts`. */
import { motionPreset, type AnimateSpec } from '@shared/pixel/animate'

export type MotionPreset = Parameters<typeof motionPreset>[0]

/** Every chosen layer gets the same motion; new frames are appended and named as a looping clip. */
export function presetSpec(preset: MotionPreset, layers: string[], options: { from: number; frames: number; amount: number; name: string; duration: number }): AnimateSpec {
  return {
    from: options.from,
    frames: options.frames,
    name: options.name,
    loop: true,
    duration: options.duration,
    tracks: layers.map((layer) => ({ layer, keys: motionPreset(preset, options.frames, options.amount) })),
  }
}
