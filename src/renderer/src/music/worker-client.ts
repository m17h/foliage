/**
 * The editor's song worker: renders songs for the game in the background, and answers what someone is
 * waiting for (hearing a change, checking a song) before that. It goes away when it has been idle for
 * a while: rendering keeps a lot of audio in memory. What it cannot do itself it asks for here:
 * playing instruments written as code (in the main process's sandbox) and keeping tracks on disk.
 */
import { bridge } from '@/lib/bridge'
import type { TrackJob } from '@shared/music/code/jobs'
import type { HandedSound } from '@shared/music/code/rpc'
import { decodeProjectSound } from './song-code'
import type { FromSongWorker, SongAsk, SongAskAnswer, SongAsks, SongJob, SongResult, ToSongWorker } from './protocol'

const IDLE_MS = 60_000

/** Decodes a bundled recording off the editor's main thread. */
type Decode = (name: string) => Promise<HandedSound | null>
const handing = new Map<string, Promise<void>>()

/** Gives the sandbox a sound it wants: a file of the project (its id says which version) or a bundled recording. */
function hand(id: string, decode: Decode): Promise<void> {
  let job = handing.get(id)
  if (!job) {
    job = (async () => {
      const sound = id.includes('#') ? await decodeProjectSound(id) : await decode(id)
      if (!sound) throw new Error(`The recording "${id}" could not be loaded.`)
      const answer = await bridge.invoke('song:handSound', id, sound)
      if (!answer.ok) throw new Error(answer.error)
    })().finally(() => handing.delete(id))
    handing.set(id, job)
  }
  return job
}

async function play({ key: _ours, ...job }: TrackJob, decode: Decode): Promise<SongAsks['play']['answer']> {
  // The sandbox forgets its sounds when it ends, which it may do between two tracks.
  for (let round = 0; ; round++) {
    const answer = await bridge.invoke('song:playInstrument', job)
    if (answer.ok) return answer
    if (!answer.wants || round >= 4) throw new Error(answer.error)
    await Promise.all(answer.wants.map((id) => hand(id, decode)))
  }
}

async function program({ job, fresh, mix }: SongAsks['program']['with'], decode: Decode): Promise<SongAsks['program']['answer']> {
  for (let round = 0; ; round++) {
    const answer = await bridge.invoke('song:runProgram', job, fresh)
    if (answer.ok) {
      const { ok: _ok, ...run } = answer
      return run
    }
    if (!answer.wants || round >= 4) throw new Error(answer.error)
    await Promise.all(answer.wants.map(async (id) => {
      if (id !== job.mix) return hand(id, decode)
      const taken = mix ? await bridge.invoke('song:handSound', id, mix) : { ok: false as const, error: 'The mix for the master is missing.' }
      if (!taken.ok) throw new Error(taken.error)
    }))
  }
}

/** Does what the worker asked for. `transfer`: memory that goes along with the answer. */
async function answerTo(ask: SongAsk, decode: Decode): Promise<{ answer: SongAskAnswer; transfer: Transferable[] }> {
  if (ask.what === 'play') {
    const answer = await play(ask.with, decode)
    return { answer, transfer: [...new Set([answer.L.buffer, answer.R.buffer])] }
  }
  if (ask.what === 'program') return { answer: await program(ask.with, decode), transfer: [] }
  if (ask.what === 'part') {
    const answer = await bridge.invoke('song:programPart', ask.with.key, ask.with.index)
    return { answer, transfer: answer ? [...new Set([answer.L.buffer, answer.R.buffer])] : [] }
  }
  if (ask.what === 'file') {
    const answer = await decodeProjectSound(ask.with)
    return { answer, transfer: [...new Set([answer.left.buffer, ...(answer.right ? [answer.right.buffer] : [])])] as Transferable[] }
  }
  if (ask.what === 'keep') return { answer: await bridge.invoke('song:keepTrack', ask.with.key, ask.with.track), transfer: [] }
  const answer = await bridge.invoke('song:readTrack', ask.with)
  return { answer, transfer: answer ? [answer.data.buffer] : [] }
}

class SongWorker {
  private worker: Worker | null = null
  private idle: ReturnType<typeof setTimeout> | undefined
  private nextId = 1
  private readonly checks = new Set<Promise<unknown>>()
  private readonly decoding = new Map<number, (sound: HandedSound | null) => void>()
  private readonly waiting = new Map<number, { resolve(result: SongResult): void; reject(error: Error): void }>()

  /** Resolves when no song is being checked: someone waits for that, and what was checked need not be made again. */
  async checked(): Promise<void> {
    while (this.checks.size) await Promise.allSettled(this.checks)
  }

  run<K extends SongJob['kind']>(job: Extract<SongJob, { kind: K }>): Promise<Extract<SongResult, { kind: K }>> {
    clearTimeout(this.idle)
    const worker = (this.worker ??= this.start())
    const id = this.nextId++
    const answer = new Promise<Extract<SongResult, { kind: K }>>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (result: SongResult) => void, reject })
      worker.postMessage({ type: 'job', id, job } satisfies ToSongWorker)
    })
    if (job.kind === 'check' || job.kind === 'report') {
      this.checks.add(answer)
      const over = (): boolean => this.checks.delete(answer)
      answer.then(over, over)
    }
    return answer
  }

  private readonly decode: Decode = (name) =>
    new Promise((resolve) => {
      if (!this.worker) return resolve(null)
      const id = this.nextId++
      this.decoding.set(id, resolve)
      this.worker.postMessage({ type: 'decode', id, name } satisfies ToSongWorker)
    })

  private start(): Worker {
    const worker = new Worker(new URL('./song.worker.ts', import.meta.url), { type: 'module', name: 'songs' })
    const tell = (message: ToSongWorker, transfer: Transferable[] = []): void => {
      if (this.worker === worker) worker.postMessage(message, transfer)
    }
    worker.onmessage = ({ data }: MessageEvent<FromSongWorker>) => {
      const { id } = data
      if (data.type === 'sound') {
        this.decoding.get(id)?.(data.sound)
        this.decoding.delete(id)
        return
      }
      if (data.type === 'ask') {
        void answerTo(data, this.decode).then(
          ({ answer, transfer }) => tell({ type: 'answer', id, answer }, transfer),
          (error: unknown) => tell({ type: 'refused', id, error: error instanceof Error ? error.message : String(error) }),
        )
        return
      }
      const job = this.waiting.get(id)
      this.waiting.delete(id)
      if (data.type === 'done') job?.resolve(data.result)
      else job?.reject(new Error(data.error))
      if (this.waiting.size === 0) this.idle = setTimeout(() => this.stop(new Error('stopped')), IDLE_MS)
    }
    worker.onerror = (event) => this.stop(new Error(event.message || 'The music renderer stopped.'))
    return worker
  }

  private stop(why: Error): void {
    clearTimeout(this.idle)
    this.worker?.terminate()
    this.worker = null
    for (const job of this.waiting.values()) job.reject(why)
    this.waiting.clear()
    for (const resolve of this.decoding.values()) resolve(null)
    this.decoding.clear()
  }
}

export const songWorker = new SongWorker()
