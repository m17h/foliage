/** A recipe, audio file or built-in sound loaded without playing it, measured and drawn: a spectrogram over its waveform. */
import type { EngineCapture } from '@shared/engine-rpc'
import { loudest } from '@shared/program/loudness'
import { analyzeSound, describeAnalysis, spectrogram, spectrogramRgba, waveform } from '@shared/sound/analysis'
import { isBuiltinSound } from '@shared/sound/format'
import { BUILTIN_SOUND_IDS } from '@shared/sound/library'
import { SoundAssets, type LoadedSound } from '@runtime/sound/assets'
import { projectFileUrl } from '@/lib/project-files'

const W = 520
const SPEC_H = 150
const WAVE_H = 46
const PAD_L = 38
const PAD_B = 16

function draw(channels: Float32Array[], sampleRate: number, seconds: number): EngineCapture {
  const width = PAD_L + W + 8
  const height = SPEC_H + WAVE_H + PAD_B + 10
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const g = canvas.getContext('2d')!
  g.fillStyle = '#14161b'
  g.fillRect(0, 0, width, height)
  const spec = spectrogram(channels, sampleRate, W, SPEC_H)
  const rgba = spectrogramRgba(spec)
  g.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, spec.width, spec.height), PAD_L, 4)
  // Frequency marks (log scale).
  g.font = '10px system-ui, sans-serif'
  g.fillStyle = '#9aa3b5'
  g.strokeStyle = 'rgba(255,255,255,0.15)'
  for (const hz of [100, 300, 1000, 3000, 10000]) {
    const t = Math.log(hz / spec.minHz) / Math.log(spec.maxHz / spec.minHz)
    const y = 4 + SPEC_H * (1 - t)
    g.beginPath()
    g.moveTo(PAD_L, y)
    g.lineTo(PAD_L + W, y)
    g.stroke()
    g.fillText(hz >= 1000 ? `${hz / 1000}k` : String(hz), 4, y + 3)
  }
  // Waveform.
  const top = 4 + SPEC_H + 6
  const peaks = waveform(channels, W)
  let max = 1e-6
  for (let i = 0; i < peaks.length; i++) max = Math.max(max, Math.abs(peaks[i]!))
  g.fillStyle = '#7fb0ff'
  for (let i = 0; i < W; i++) {
    const lo = peaks[i * 2]!
    const hi = peaks[i * 2 + 1]!
    const y0 = top + WAVE_H / 2 - hi * (WAVE_H / 2)
    const y1 = top + WAVE_H / 2 - lo * (WAVE_H / 2)
    g.fillRect(PAD_L + i, y0, 1, Math.max(1, y1 - y0))
  }
  g.fillStyle = '#9aa3b5'
  g.fillText('wave', 4, top + WAVE_H / 2 + 3)
  // Time marks.
  const step = seconds > 6 ? 1 : seconds > 2 ? 0.5 : seconds > 0.6 ? 0.1 : 0.05
  for (let t = 0; t <= seconds + 1e-6; t += step) {
    const x = PAD_L + (t / Math.max(1e-6, seconds)) * W
    g.fillRect(x, top + WAVE_H + 1, 1, 3)
    if (Math.round(t / step) % (step < 0.1 ? 4 : 2) === 0) g.fillText(`${Math.round(t * 100) / 100}s`, Math.min(width - 28, x - 6), top + WAVE_H + 13)
  }
  const base64 = canvas.toDataURL('image/png').split(',')[1] ?? ''
  return { mimeType: 'image/png', base64, width, height }
}

const builtins = (ref: string): string => (isBuiltinSound(ref) ? ` Built-ins: ${BUILTIN_SOUND_IDS.join(', ')}.` : '')

/** Loads a sound fresh: the AI may have just written the file. `text`: a sound file that is not on disk. */
export async function loadFresh(ref: string, text?: string): Promise<LoadedSound> {
  const context = new OfflineAudioContext(1, 1, 48000)
  let problem = ''
  const assets = new SoundAssets({ url: projectFileUrl, context: () => context, warn: (m) => (problem ||= m) })
  const sound = await (text === undefined ? assets.load(ref) : assets.fromText(ref, text))
  if (!sound) throw new Error(problem || `Sound "${ref}" could not be loaded.${builtins(ref)}`)
  return sound
}

export interface MeasuredSound {
  summary: string
  picture: EngineCapture
  /** Its loudest moment, LUFS. */
  loudness: number
  seconds: number
}

/** `note`: said after the measurements. */
export function describeLoaded(ref: string, sound: LoadedSound, note = ''): MeasuredSound {
  if (sound.streamUrl) throw new Error(`"${ref}" is a long file that plays by streaming (music); it is not measured here. Short sounds (under 4 MB) are.`)
  const doc = sound.doc
  const buffers = sound.buffers
  const first = buffers[0]!
  const channels = Array.from({ length: first.numberOfChannels }, (_, i) => first.getChannelData(i))
  const a = analyzeSound(channels, first.sampleRate, { loop: doc.loop })
  const variants = buffers.length > 1
    ? `Variants (${buffers.length}, one plays at random): average ${buffers.map((b) => analyzeSound([b.getChannelData(0)], b.sampleRate, { loop: doc.loop }).rmsDb).join(', ')} dBFS.`
    : ''
  const kind = doc.layers ? `a recipe of ${doc.layers.length} layer${doc.layers.length > 1 ? 's' : ''} (${doc.layers.map((l) => l.source.type).join(', ')})` : `${doc.files?.length ?? 1} file${(doc.files?.length ?? 1) > 1 ? 's' : ''}`
  const head = `Sound "${doc.name}" (${ref}): ${kind}; group ${doc.group}, volume ${doc.volume}, ${doc.loop ? 'loops' : 'plays once'}, heard within ${doc.radius} m, random pitch ±${doc.variation.pitch} semitones and volume ±${doc.variation.volume} dB per play. Renders are leveled (one-shots by their loudest 50 ms, loops by their average), so "volume" sets how loud it plays.`
  const lines = [head, ...describeAnalysis(a, doc.loop), variants, note, ...sound.warnings.map((w) => `Note: ${w}`), 'Picture: spectrogram (time across, 40 Hz to 16 kHz up, brighter is louder) over the waveform of the first variant.'].filter(Boolean)
  const audio = { sampleRate: first.sampleRate, L: channels[0]!, R: channels.at(-1)! }
  return { summary: lines.join('\n'), picture: draw(channels, first.sampleRate, first.duration), loudness: loudest(audio, doc.loop ? 3 : 0.1), seconds: first.duration }
}
