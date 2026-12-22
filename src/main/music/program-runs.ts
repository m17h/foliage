/**
 * Runs of programs, kept: a run is made once and its parts stay on disk beside the tracks of songs
 * (./track-store), so turning a slider back, undoing or opening the project tomorrow is instant.
 * What disk does not take stays in memory until it has been fetched.
 */
import type { PlayedAudio } from '@shared/music/code/rpc'
import { longHash } from '@shared/music/rendered'
import type { ProgramAnswer, ProgramJob, RunInfo } from '@shared/program/job'
import { jobKey } from '@shared/program/frame'
import type { TakenPart } from './instrument-sandbox'
import type { TrackStore } from './track-store'

export interface ProgramRuns {
  /** `fresh`: makes it again, whatever was kept. */
  run(job: ProgramJob, fresh?: boolean): Promise<ProgramAnswer>
  /** Part `index` of a run by its key; null when it is no longer there (run it again). */
  part(key: string, index: number): Promise<PlayedAudio | null>
}

type Runner = (job: ProgramJob, take: (index: number, part: TakenPart, info: RunInfo) => Promise<void>) => Promise<{ ok: true; info: RunInfo } | { ok: false; error: string; wants?: string[] }>

/** Bytes of parts that wait in memory to be fetched, besides those on disk. */
const MOST_WAITING = 384 * 2 ** 20

export function keepRuns(run: Runner, runtime: () => Promise<string>, store: TrackStore): ProgramRuns {
  let madeBy: Promise<string> | null = null
  const running = new Map<string, Promise<ProgramAnswer>>()
  const waiting = new Map<string, PlayedAudio>()
  const partKey = (key: string, index: number): string => longHash(`part ${index} ${key}`)
  const infoKey = (key: string): string => longHash(`run ${key}`)

  function wait(key: string, audio: PlayedAudio): void {
    waiting.set(key, audio)
    let bytes = 0
    for (const [old, { L, R }] of [...waiting].reverse()) {
      bytes += L.byteLength + (R === L ? 0 : R.byteLength)
      if (bytes > MOST_WAITING && old !== key) waiting.delete(old)
    }
  }

  async function known(key: string): Promise<RunInfo | null> {
    const kept = await store.read(infoKey(key))
    if (!kept) return null
    try {
      return JSON.parse(Buffer.from(kept.data).toString('utf8')) as RunInfo
    } catch {
      return null
    }
  }

  async function make(key: string, job: ProgramJob, fresh: boolean): Promise<ProgramAnswer> {
    const found = fresh ? null : await known(key)
    if (found) return { ok: true, key, ...found }
    const done = await run(job, async (index, { L, R }, info) => {
      const { scale } = info.parts[index]!
      const data = new Uint8Array(L.byteLength + (R?.byteLength ?? 0))
      data.set(new Uint8Array(L.buffer, L.byteOffset, L.byteLength))
      if (R) data.set(new Uint8Array(R.buffer, R.byteOffset, R.byteLength), L.byteLength)
      wait(partKey(key, index), { scale, L, R: R ?? L })
      // A full disk must not stop a sound: it is in memory for whoever asked.
      await store.keep(partKey(key, index), { sampleRate: job.sampleRate, scale, warnings: [R ? 'stereo' : 'mono'], data }).catch(() => undefined)
    })
    if (!done.ok) return done
    await store.keep(infoKey(key), { sampleRate: job.sampleRate, scale: null, warnings: [], data: new Uint8Array(Buffer.from(JSON.stringify(done.info))) }).catch(() => undefined)
    return { ok: true, key, ...done.info }
  }

  return {
    async run(job, fresh = false) {
      madeBy ??= runtime().then(longHash)
      madeBy.catch(() => (madeBy = null))
      let key: string
      try {
        key = longHash(`${await madeBy} ${jobKey(job)}`)
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
      let answer = running.get(key)
      if (!answer) {
        answer = make(key, job, fresh).finally(() => running.delete(key))
        running.set(key, answer)
      }
      return answer
    },
    async part(key, index) {
      const at = partKey(key, index)
      const here = waiting.get(at)
      if (here) {
        waiting.delete(at)
        return here
      }
      const kept = await store.read(at)
      if (!kept?.scale) return null
      const bytes = kept.data.byteOffset % 2 ? kept.data.slice() : kept.data
      const all = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2)
      if (kept.warnings[0] !== 'stereo') return { scale: kept.scale, L: all, R: all }
      return { scale: kept.scale, L: all.subarray(0, all.length / 2), R: all.subarray(all.length / 2) }
    },
  }
}
