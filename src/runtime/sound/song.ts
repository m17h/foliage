/**
 * A song that plays: one looping source per layer, started together and never out of step. Layers
 * fade in and out while it runs (`game.music.layer`), and the music can move to a section at the
 * next bar line and stay there (`game.music.section`). It feeds a Voice (./engine), which does
 * everything a song shares with other sounds: volume, fades, groups, pausing.
 */
import { loopSpan, type SongRender } from '@shared/music/rendered'

export interface SongAudio {
  render: SongRender
  /** One buffer per stem, in the order of `render.stems`. */
  buffers: AudioBuffer[]
  /** How loud each layer is when the song starts (0 or 1), by name. */
  layers: Record<string, number>
}

/** Seconds of the fade between the end of a section and its next round. */
const SEAM = 0.02
/** Seconds ahead the next round of a section is scheduled. */
const AHEAD = 1.5
/** Song seconds before a bar line in which it is too late to turn there: the next one is taken. */
const SOON = 0.06

interface Span {
  start: number
  end: number
}

/** The song playing on from one place: a source and a fade per stem. */
interface Pass {
  sources: AudioBufferSourceNode[]
  fades: GainNode[]
  /** Context time its `from` is heard at, and when it hands over (Infinity: plays on). */
  at: number
  until: number
  /** Song seconds it starts from, and the section it is in (null: the whole song). */
  from: number
  section: Span | null
}

/**
 * Makes a decoded loop seamless: its last moments glide into what the song holds just before it
 * starts, so the sample after the end is the first one of the loop. Lossy audio alone does not
 * guarantee that.
 */
export function smoothSeam(buffer: AudioBuffer, render: Pick<SongRender, 'lead' | 'seconds' | 'intro' | 'again'>, fade = 0.012): void {
  if (render.lead <= 0) return
  const span = loopSpan(render)
  const rate = buffer.sampleRate
  const start = Math.round(span.start * rate)
  const end = Math.round(span.end * rate)
  const n = Math.min(start, Math.round(fade * rate))
  if (end > buffer.length || n < 2) return
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 1; i <= n; i++) {
      const t = 1 - i / (n + 1)
      data[end - i] = data[end - i]! * (1 - t) + data[start - i]! * t
    }
  }
}

export class SongSource {
  /** The pass heard now, and at most one that takes over from it. */
  private passes: Pass[] = []
  private readonly layerNodes = new Map<string, GainNode>()
  private rate = 1
  private stopped = false
  onended: (() => void) | null = null

  constructor(private readonly context: BaseAudioContext, readonly song: SongAudio, out: AudioNode, private readonly loop: boolean, private readonly levels: Record<string, number> = { ...song.layers }) {
    for (const { layer } of song.render.stems) {
      if (this.layerNodes.has(layer)) continue
      const node = context.createGain()
      node.gain.value = layer ? (levels[layer] ?? 1) : 1
      node.connect(out)
      this.layerNodes.set(layer, node)
    }
  }

  /** Starts so that `position` (song seconds) is heard at context time `at`. */
  start(at: number, position: number, rate: number): void {
    this.rate = rate
    this.passes.push(this.begin(at, this.wrap(position), null, 0))
  }

  private wrap(position: number): number {
    const { seconds, intro = 0 } = this.song.render
    if (!this.loop || (intro && position < seconds)) return Math.max(0, position)
    // An intro is heard once.
    const round = seconds - intro
    return intro + ((((position - intro) % round) + round) % round)
  }

  private begin(at: number, from: number, section: Span | null, fade: number): Pass {
    const { context, song, rate } = this
    const { lead, seconds, intro } = song.render
    const loop = loopSpan(song.render)
    // The fade ends where the music lands, so the first note there is heard whole.
    const early = Math.max(0, Math.min(fade, (lead + from) / rate, at - context.currentTime))
    const pass: Pass = { sources: [], fades: [], at, until: section ? at + (section.end - from) / rate : Infinity, from, section }
    song.buffers.forEach((buffer, i) => {
      const source = context.createBufferSource()
      source.buffer = buffer
      source.playbackRate.value = rate
      if (this.loop && !section) {
        source.loop = true
        source.loopStart = loop.start
        source.loopEnd = loop.end
      }
      const gain = context.createGain()
      if (early > 0) {
        gain.gain.setValueAtTime(0, at - early)
        gain.gain.linearRampToValueAtTime(1, at)
      }
      source.connect(gain)
      gain.connect(this.layerNodes.get(song.render.stems[i]!.layer)!)
      const offset = lead + from - early * rate
      // Played once, a song with an intro ends before the loop's start comes again.
      if (!this.loop && intro) source.start(at - early, offset, lead + seconds - offset)
      else source.start(at - early, offset)
      pass.sources.push(source)
      pass.fades.push(gain)
    })
    if (!this.loop) {
      pass.sources[0]!.onended = () => {
        if (!this.stopped) this.onended?.()
      }
    }
    return pass
  }

  /** `pass` gives way at context time `at`. */
  private handOver(pass: Pass, at: number): void {
    pass.until = at
    for (const { gain } of pass.fades) {
      gain.cancelScheduledValues(Math.max(this.context.currentTime, at - SEAM))
      gain.setValueAtTime(1, Math.max(this.context.currentTime, at - SEAM))
      gain.linearRampToValueAtTime(0, at)
    }
    for (const source of pass.sources) source.stop(at + 0.01)
  }

  private drop(pass: Pass): void {
    for (const source of pass.sources) {
      source.onended = null
      try {
        source.stop()
      } catch {
        // Not started yet.
      }
      source.disconnect()
    }
    for (const fade of pass.fades) fade.disconnect()
  }

  /** Song seconds heard now. */
  get position(): number {
    const pass = this.passes[0]
    if (!pass) return 0
    const at = pass.from + Math.max(0, this.context.currentTime - pass.at) * this.rate
    return pass.section ? Math.min(at, pass.section.end) : this.wrap(at)
  }

  /** The section it stays in, or null while it plays through. */
  get section(): string | null {
    const span = this.passes.at(-1)?.section
    return span ? (this.song.render.sections.find((s) => s.start === span.start)?.name ?? null) : null
  }

  /** Each frame: goes round in a section, and lets go of what has finished. */
  update(): void {
    const now = this.context.currentTime
    while (this.passes.length > 1 && this.passes[0]!.until < now - 0.05) this.drop(this.passes.shift()!)
    const last = this.passes.at(-1)
    if (last?.section && last.until - now < AHEAD) {
      this.passes.push(this.begin(last.until, last.section.start, last.section, SEAM))
      this.handOver(last, last.until)
    }
  }

  /** Moves to a section at the next bar line and stays there; null plays on through the whole song. False: no such section. */
  goTo(name: string | null): boolean {
    if (!this.loop) return false
    const { sections, barSeconds } = this.song.render
    const span = name === null ? null : sections.find((s) => s.name.toLowerCase() === name.toLowerCase())
    if (span === undefined) return false
    if (this.section === (span as { name?: string } | null)?.name || (span === null && this.section === null)) return true
    const now = this.context.currentTime
    // A round already scheduled gives way to the new plan.
    while (this.passes.length > 1 && this.passes.at(-1)!.at >= now + SOON / this.rate) this.drop(this.passes.pop()!)
    const pass = this.passes.at(-1)
    if (!pass) return false
    const position = this.position
    const next = Math.ceil((position + SOON) / barSeconds) * barSeconds
    const at = now + (next - position) / this.rate
    const target = span ? { start: span.start, end: span.end } : null
    this.passes.push(this.begin(at, target ? target.start : this.wrap(next), target, SEAM))
    this.handOver(pass, at)
    return true
  }

  /** Raises or lowers a layer (0..1) over `seconds`. False: the song has no such layer. */
  setLayer(name: string, level: number, seconds: number): boolean {
    const key = [...this.layerNodes.keys()].find((k) => k && k.toLowerCase() === name.toLowerCase())
    if (key === undefined) return false
    this.levels[key] = level
    const { gain } = this.layerNodes.get(key)!
    const now = this.context.currentTime
    gain.cancelScheduledValues(now)
    gain.setValueAtTime(gain.value, now)
    gain.linearRampToValueAtTime(level, now + Math.max(0.02, seconds))
    return true
  }

  setRate(rate: number): void {
    // What was heard until now stays where it was.
    const pass = this.passes[0]
    if (!pass || rate === this.rate) return
    const position = this.position
    const now = this.context.currentTime
    for (const extra of this.passes.splice(1)) this.drop(extra)
    pass.from = position
    pass.at = now
    this.rate = rate
    pass.until = pass.section ? now + (pass.section.end - position) / rate : Infinity
    for (const source of pass.sources) source.playbackRate.setTargetAtTime(rate, now, 0.02)
  }

  stop(): void {
    this.stopped = true
    for (const pass of this.passes) this.drop(pass)
    this.passes = []
    for (const node of this.layerNodes.values()) node.disconnect()
  }
}
