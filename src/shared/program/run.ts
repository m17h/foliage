/**
 * Runs a program and makes parts of what it gives back. Used by the sandbox's worker
 * (../music/code/sandbox-worker.ts) and, for code of this repository only, straight in Node.
 *
 * What rings on after the end of a loop is laid over its start (after an intro: over the loop's
 * start, which is then played once more with it). Samples are taken as they are: nothing is turned
 * up or down, faded or cut here unless the answer says so.
 */
import { AudioNode, BLOCK } from '../music/code/graph'
import { seeded } from '../music/code/play'
import type { SoundShelf } from '../music/code/sounds'
import { ProgramAudio } from './audio'
import { makeDsp } from './dsp'
import { PROGRAM_LIMITS } from './format'
import type { ProgramJob, RunInfo } from './job'
import { called, cleanPart, layParts, listed, QUIET, type PartSound, type Rendered } from './lay'
import { channelsOf, readSound } from './sound'

export type ProgramRun = Omit<RunInfo, 'parts' | 'ms' | 'logs'> & { parts: PartSound[] }

export interface ProgramModule {
  default?: unknown
  master?: unknown
}

/** Seconds after the end in which a graph may ring out. */
const RING = 60
/** Seconds after which something as loud as at the end is taken for endless. */
const ENDLESS = 6
const PLAIN_SHAPES = 'a Float32Array, [left, right], an AudioBuffer, a node of the graph, or an object of those by part name ({ drums, bass })'

type Given = { name: string; node: AudioNode } | { name: string; channels: Float32Array[] }

function givenParts(value: unknown, audio: ProgramAudio, file: string): Given[] {
  const one = (name: string, x: unknown): Given | null => {
    if (x instanceof AudioNode) {
      if (x.context !== audio) throw new Error(`${file}: ${called(name)} is a node of another context. Render that one (await context.startRendering()) and return the buffer.`)
      return { name, node: x }
    }
    return readSound(x) ? { name, channels: channelsOf(x, audio.sampleRate, called(name)) } : null
  }
  const connected = audio.destination.begins < Infinity
  if (value === undefined || value === null) {
    if (connected) return [{ name: '', node: audio.out }]
    throw new Error(`${file} gives no sound. Return ${PLAIN_SHAPES}, or connect nodes to audio.out.`)
  }
  const whole = value === audio ? { name: '', node: audio.out } : one('', value)
  if (whole) return connected && !('node' in whole && whole.node === audio.out) ? [whole, { name: 'Other', node: audio.out }] : [whole]
  const entries = value instanceof Map ? [...value.entries()] : typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : null
  if (!entries?.length) throw new Error(`${file} returned something that is not sound (${Array.isArray(value) ? `a list of ${value.length}` : typeof value}). Return ${PLAIN_SHAPES}.`)
  const out = entries.map(([key, x]): Given => {
    const name = String(key).trim().slice(0, 60)
    const part = one(name, x)
    if (!part) throw new Error(`${file}: the part "${name}" is not sound (${x === null ? 'null' : Array.isArray(x) ? `a list of ${x.length}` : typeof x}). A part is a Float32Array, [left, right], an AudioBuffer or a node.`)
    return part
  })
  if (connected) out.push({ name: out.some((p) => p.name === 'Other') ? 'Connected to out' : 'Other', node: audio.out })
  return out
}

/** Sound that grows as it is rendered. */
class Tape {
  private readonly pieces: [Float32Array, Float32Array][] = []
  private wide = false
  length = 0
  /** Where the last sample over QUIET is. */
  loud = 0

  add(L: Float32Array, R: Float32Array | null): void {
    const at = this.length % 65536
    if (at === 0) this.pieces.push([new Float32Array(65536), new Float32Array(65536)])
    const [l, r] = this.pieces.at(-1)!
    l.set(L, at)
    r.set(R ?? L, at)
    if (R) this.wide = true
    for (let i = BLOCK - 1; i >= 0; i--) {
      if (Math.abs(L[i]!) > QUIET || (R && Math.abs(R[i]!) > QUIET)) {
        this.loud = this.length + i + 1
        break
      }
    }
    this.length += BLOCK
  }

  skip(): void {
    this.add(SILENT_BLOCK, null)
  }

  take(length: number): Float32Array[] {
    return (this.wide ? [0, 1] : [0]).map((side) => {
      const out = new Float32Array(length)
      this.pieces.forEach((piece, i) => {
        const at = i * 65536
        if (at < length) out.set(piece[side as 0 | 1].subarray(0, length - at), at)
      })
      return out
    })
  }
}
const SILENT_BLOCK = new Float32Array(BLOCK)

/** Renders nodes until they have died away after `samples` (null: until all is quiet). */
function render(audio: ProgramAudio, parts: { name: string; node: AudioNode }[], samples: number | null, file: string): Rendered[] {
  const rate = audio.sampleRate
  const most = PROGRAM_LIMITS.seconds * rate
  const tapes = parts.map(() => new Tape())
  /** Loudness of the seconds after the end. */
  const after: number[][] = parts.map(() => [])
  const silent = parts.filter(({ node }) => node.begins === Infinity).map((p) => p.name)
  if (silent.length === parts.length) throw new Error(`${file}: ${listed(silent)} would be silent: no source was started (source.start(time)).`)
  while (true) {
    const at = audio.frame
    const signals = audio.nextOf(parts.map((p) => p.node))
    signals.forEach((s, i) => (s.channels ? tapes[i]!.add(s.L, s.channels === 2 ? s.R : null) : tapes[i]!.skip()))
    const end = audio.frame
    if (samples === null) {
      const more = parts.some(({ node }) => !node.finished && node.begins > audio.currentTime && node.begins < Infinity)
      if (!more && tapes.every((t) => end - t.loud > rate * 2)) break
      if (end >= most) throw new Error(`${file}: the sound does not end by itself within ${PROGRAM_LIMITS.seconds} s. Stop its sources, or write "length" (seconds) into the file.`)
      continue
    }
    if (end <= samples) continue
    const second = Math.floor((at - samples) / rate)
    if (second >= 0) {
      signals.forEach((s, i) => {
        let power = 0
        if (s.channels) for (let k = 0; k < BLOCK; k += 4) power += s.L[k]! ** 2 + (s.channels === 2 ? s.R[k]! ** 2 : 0)
        after[i]![second] = (after[i]![second] ?? 0) + power
      })
    }
    const over = end - samples
    const goesOn = tapes.some((t, i) => {
      if (end - t.loud > rate * 0.5) return false
      return !endless(after[i]!)
    })
    if (!goesOn || over > RING * rate) break
  }
  return parts.map(({ name }, i) => {
    const t = tapes[i]!
    return { name, channels: t.take(Math.max(samples ?? 0, t.loud)), endless: samples !== null && t.length - t.loud <= rate * 0.5 }
  })
}

/** Whether what goes on after the end is about as loud as it was right after it. */
const endless = (seconds: readonly number[]): boolean => seconds.length > ENDLESS + 1 && seconds[ENDLESS]! + seconds[ENDLESS - 1]! > (seconds[0]! + seconds[1]!) * 0.1

export async function runProgram(job: ProgramJob, load: (globals: { audio: ProgramAudio }) => ProgramModule | Promise<ProgramModule>, shelf: SoundShelf | null): Promise<ProgramRun> {
  const { file, sampleRate } = job
  const audio = new ProgramAudio(job, shelf)
  const dsp = makeDsp(sampleRate, audio.random)
  const faults: string[] = []
  // Everything random comes out the same every time.
  const chance = Math.random
  Math.random = seeded(job.seed ^ 0x5bd1e995)
  try {
    const program = await load({ audio })
    const master = typeof program.master === 'function'
    if (job.kind === 'master') {
      const mix = shelf?.take({ id: job.mix ?? '', from: 0, to: job.samples! })
      if (!master || !mix) throw new Error(`${file}: the mix for its master did not arrive.`)
      const sides = [mix.left, mix.right ?? mix.left].map((c) => Float32Array.from(c, (v) => v * mix.scale)) as [Float32Array, Float32Array]
      const [given, ...others] = givenParts(await (program.master as (mix: unknown, audio: unknown, dsp: unknown) => unknown)(sides, audio, dsp) ?? undefined, audio, `${file}, master`)
      if (others.length) throw new Error(`${file}: master must return one sound, not parts.`)
      const channels = 'node' in given! ? render(audio, [given], job.samples!, `${file}, master`)[0]!.channels : given!.channels
      const part = { name: '', channels: job.loops ? channels.map((c) => fit(c, job.samples!)) : channels }
      cleanPart(part, sampleRate, faults)
      return { parts: [part], samples: part.channels[0]!.length, again: 0, tail: 0, master, faults, notes: [...audio.remarks] }
    }
    if (typeof program.default !== 'function') throw new Error(`${file} exports no function to run. Write: export default function (audio, dsp) { … return sound }`)
    const given = givenParts(await (program.default as (audio: unknown, dsp: unknown) => unknown)(audio, dsp), audio, file)
    const double = given.map((p) => p.name).find((n, i, all) => all.indexOf(n) !== i)
    if (double !== undefined) throw new Error(`${file} returns two parts called "${double}".`)

    const nodes = given.filter((p): p is { name: string; node: AudioNode } => 'node' in p)
    const played = new Map(nodes.length ? render(audio, nodes, job.samples, file).map((r) => [r.name, r]) : [])
    const raw = given.map((p): Rendered => ('node' in p ? played.get(p.name)! : { name: p.name, channels: p.channels, endless: false }))
    const laid = layParts(raw, { samples: job.samples, loops: job.loops, intro: job.intro, sampleRate, least: master ? 6 * sampleRate : 0, file })
    return { ...laid, master, faults: laid.faults, notes: [...laid.notes, ...audio.remarks] }
  } finally {
    Math.random = chance
  }
}

function fit(x: Float32Array, length: number): Float32Array {
  if (x.length === length) return x
  const out = new Float32Array(length)
  out.set(x.subarray(0, length))
  return out
}
