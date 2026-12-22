/**
 * Recordings of single sounds a program can play or bend (`audio.sample('sword-clash')`,
 * `audio.recording('thunder')`), cut into takes by scripts/sound-recordings, which says where each
 * one comes from. The audio lives with the editor (src/renderer/src/music/recorded-effects) and is
 * handed to the sandbox when a program names it; a game only carries what was made with it.
 */
import list from './recordings.json'

export interface EffectRecording {
  about: string
  tags: string
  /** [start, end] of each take in the file, in seconds. */
  takes: [number, number][]
}

export const RECORDINGS: Readonly<Record<string, EffectRecording>> = list as unknown as Record<string, EffectRecording>

const seconds = (n: number): string => (n < 1 ? n.toFixed(2) : n.toFixed(1)).replace(/^0/, '')

/** One line per recording for whoever chooses one: name, takes, length, character. */
export function recordingTable(): string {
  const rows = Object.entries(RECORDINGS).map(([name, { takes, about, tags }]) => {
    const lengths = takes.map(([a, b]) => b - a)
    const [low, high] = [Math.min(...lengths), Math.max(...lengths)]
    return `${name} | ${takes.length} | ${seconds(low)}${high - low > 0.05 ? `-${seconds(high)}` : ''} | ${about} | ${tags}`
  })
  return ['name | takes | seconds | what it is | for', ...rows].join('\n')
}
