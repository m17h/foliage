/**
 * Length and waveform of the project's sounds, worked out once per sound and kept until its file
 * changes: a few at a time, long files at a low sample rate so an album does not fill the memory.
 */
import { useEffect } from 'react'
import { create } from 'zustand'
import { measureLoudness } from '@shared/music/engine/analysis/loudness'
import { isAudioPath, isBuiltinSound } from '@shared/sound/format'
import { waveform } from '@shared/sound/analysis'
import { isSongRef } from '@shared/music/rendered'
import { projectFileUrl } from '@/lib/project-files'
import { useSongs } from '@/music/service'
import { projectStore } from '@/store/project'
import { previewPlayer, whenSoundFileChanges } from '@/sound/preview'

export interface SoundFacts {
  seconds: number
  /** Lowest and highest sample of each slice, -1..1. */
  peaks: ArrayLike<number>
}
const COLUMNS = 240
const RATE = 22050

const useFacts = create<{ facts: Record<string, SoundFacts | null> }>(() => ({ facts: {} }))
const wanted: string[] = []
let working = 0

interface Samples {
  channels: Float32Array[]
  sampleRate: number
}

/** The samples of a sound as it is itself, not of what it was replaced with. */
async function samples(ref: string): Promise<Samples | null> {
  if (isAudioPath(ref) && !isBuiltinSound(ref)) {
    const response = await fetch(projectFileUrl(ref), { cache: 'no-store' })
    if (!response.ok) {
      await response.body?.cancel()
      return null
    }
    const buffer = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await response.arrayBuffer())
    return { channels: Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)), sampleRate: RATE }
  }
  const buffer = (await previewPlayer()?.originals.load(ref))?.buffers[0]
  return buffer ? { channels: Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)), sampleRate: buffer.sampleRate } : null
}

async function work(): Promise<void> {
  if (working >= 2) return
  working++
  for (let ref = wanted.shift(); ref !== undefined; ref = wanted.shift()) {
    const path = ref
    const project = projectStore.getState().project?.path
    const found = await samples(path).catch(() => null)
    if (projectStore.getState().project?.path !== project) continue
    const facts = found ? { seconds: found.channels[0]!.length / found.sampleRate, peaks: waveform(found.channels, COLUMNS) } : null
    useFacts.setState((s) => ({ facts: { ...s.facts, [path]: facts } }))
  }
  working--
}

let watching = false
function watch(): void {
  if (watching) return
  watching = true
  whenSoundFileChanges((path) => useFacts.setState(({ facts: { [path]: _old, ...facts } }) => ({ facts })))
  projectStore.subscribe((state, before) => {
    if (state.project?.path === before.project?.path) return
    wanted.length = 0
    useFacts.setState({ facts: {} })
  })
}

/** undefined: not known yet; null: it cannot be read. */
export function useSoundFacts(ref: string): SoundFacts | null | undefined {
  const known = useFacts((s) => s.facts[ref])
  const render = useSongs((s) => s.songs[ref]?.render)
  // A sound made by a program is rendered like a song.
  const song = isSongRef(ref) || render !== undefined
  useEffect(() => {
    if (song || known !== undefined || wanted.includes(ref)) return
    watch()
    wanted.push(ref)
    void work()
  }, [ref, song, known])
  if (song) return render === undefined ? undefined : render
  return known
}

/** Loudest 50 ms, in dB: how loud a short sound seems. */
function loudestMoment({ channels, sampleRate }: Samples): number {
  const size = Math.max(1, Math.round(sampleRate * 0.05))
  const n = channels[0]!.length
  let best = 0
  for (let start = 0; start < n; start += size >> 1) {
    let sum = 0
    for (const channel of channels) for (let i = start; i < Math.min(n, start + size); i++) sum += channel[i]! ** 2
    best = Math.max(best, sum / size / channels.length)
  }
  return 10 * Math.log10(best + 1e-10)
}

/** Decibels that make `to` as loud as `from` (0 when either cannot be measured). */
export async function matchLoudness(from: string, to: string): Promise<number> {
  const measure = async (ref: string): Promise<{ moment: number; long: number | null }> => {
    if (isSongRef(ref)) {
      const loudness = useSongs.getState().songs[ref]?.render?.loudness
      if (loudness === undefined) throw new Error('not rendered')
      return { moment: loudness + 6, long: loudness }
    }
    const found = await samples(ref)
    if (!found) throw new Error('not readable')
    const [L, R = L] = found.channels as [Float32Array, Float32Array?]
    const long = L.length > found.sampleRate * 3 ? measureLoudness({ L, R, sampleRate: found.sampleRate }).integrated : null
    return { moment: loudestMoment(found), long: long !== null && Number.isFinite(long) ? long : null }
  }
  try {
    const [a, b] = await Promise.all([measure(from), measure(to)])
    // Two long sounds: as loud on the whole. Otherwise the loudest moment is what counts.
    const gain = a.long !== null && b.long !== null ? a.long - b.long : a.moment - b.moment
    return Number.isFinite(gain) ? Math.round(Math.max(-30, Math.min(18, gain)) * 10) / 10 : 0
  } catch {
    return 0
  }
}

/** "0.4 s", "12 s", "1:32". */
export function lengthText(seconds: number): string {
  if (seconds < 10) return `${Math.max(0.1, Math.round(seconds * 10) / 10)} s`
  if (seconds < 60) return `${Math.round(seconds)} s`
  const whole = Math.round(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
