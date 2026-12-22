/**
 * Entry of the worker that plays an instrument written as code, or runs a program that makes a whole
 * sound (../../program; bundled by the main process into
 * `runtime.js` of the sandbox page, src/main/music/instrument-sandbox.ts). The worker's first line
 * loads this file and holds the instrument's code as a function; the page then posts the job.
 *
 * What an instrument has no use for (network, storage, other workers, timers) leaves the worker's
 * scope before that code runs, on top of the page's CSP and the session that refuses every request.
 */
import { PROGRAM_GLOBALS } from '../../program/audio'
import type { ProgramJob } from '../../program/job'
import { runProgram, type ProgramModule } from '../../program/run'
import { shelfOf } from './shelf'
import { playCode, type CodeJob, type LoadCode } from './play'
import { inSixteenBits } from './rpc'
import { SoundsNeeded, type HandedSound, type SoundNeed, type SoundShelf } from './sounds'

declare const self: {
  __instrument?: (...globals: unknown[]) => Record<string, unknown>
  __program?: (...globals: unknown[]) => ProgramModule
  postMessage(message: unknown, transfer?: unknown[]): void
} & Record<string, unknown>

const BLOCKED = [
  'fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport', 'indexedDB', 'caches',
  'BroadcastChannel', 'Worker', 'SharedWorker', 'MessageChannel', 'importScripts', 'Request', 'Response',
  'FileReader', 'FileReaderSync', 'createImageBitmap', 'OffscreenCanvas', 'navigator',
  'setTimeout', 'setInterval', 'queueMicrotask', 'requestAnimationFrame', 'Atomics', 'SharedArrayBuffer',
]

for (const name of BLOCKED) {
  try {
    Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false })
  } catch {
    // Not removable: the CSP and the session still refuse what it would do.
  }
}

const post = self.postMessage.bind(self)
type Heard = (event: { data: unknown }) => void
const listen = (self.addEventListener as (type: string, fn: Heard) => void).bind(self)
const deaf = (self.removeEventListener as (type: string, fn: Heard) => void).bind(self)

/** The page's next message. */
const next = (): Promise<unknown> =>
  new Promise((resolve) => {
    const heard: Heard = (event) => {
      deaf('message', heard)
      resolve(event.data)
    }
    listen('message', heard)
  })

const keyOf = ({ id, from, to }: SoundNeed): string => `${id}/${from}/${to}`

async function play({ job, limitMs, lengths }: { job: CodeJob; limitMs: number; lengths: Record<string, number> }): Promise<void> {
  // A drum hit has no pitch; JSON has no word for that.
  for (const note of job.notes) note.midi ??= NaN
  const load: LoadCode = (_code, globals) => {
    if (typeof self.__instrument !== 'function') throw new Error('The instrument did not load.')
    return self.__instrument(...Object.values(globals))
  }
  const here = new Map<string, HandedSound>()
  const shelf: SoundShelf = { length: (id) => lengths[id] ?? null, take: (need) => here.get(keyOf(need)) ?? null }
  let asking = !!job.sounds
  const until = Date.now() + limitMs
  // Which recordings the code wants shows when it is asked: the page hands over only those.
  for (let round = 0; ; round++) {
    try {
      const { L, R, warnings } = playCode(job, load, { limitMs: Math.max(1000, until - Date.now()), shelf, asking })
      if (asking) {
        asking = false
        continue
      }
      const audio = inSixteenBits(L, R)
      return post({ ok: true, ...audio, warnings }, [audio.L.buffer, audio.R.buffer])
    } catch (error) {
      if (error instanceof SoundsNeeded && round < 60) {
        post({ needs: error.needs })
        const { sounds } = (await next()) as { sounds: (HandedSound | null)[] }
        for (const [i, need] of error.needs.entries()) {
          const sound = sounds[i]
          if (!sound) return post({ ok: false, error: `The recording "${need.id.split('#')[0]}" did not arrive.` })
          here.set(keyOf(need), sound)
        }
        asking = false
        continue
      }
      if (asking) {
        asking = false
        continue
      }
      return post({ ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }
}

/** The places in the program an error went through, as the script has them. */
function placesOf(error: unknown): { line: number; column: number }[] {
  const stack = error instanceof Error ? String(error.stack ?? '') : ''
  return [...stack.matchAll(/blob:[^\s)]+?:(\d+):(\d+)/g)].map((m) => ({ line: Number(m[1]), column: Number(m[2]) }))
}

async function run({ program: job, sounds }: { program: ProgramJob; sounds: Record<string, HandedSound> }): Promise<void> {
  const logs: string[] = []
  const write = (...all: unknown[]): void => {
    if (logs.length < 60) logs.push(all.map((x) => (typeof x === 'string' ? x : x instanceof Error ? x.message : ArrayBuffer.isView(x) ? `${x.constructor.name}(${(x as unknown as { length: number }).length})` : (JSON.stringify(x) ?? String(x)))).join(' ').slice(0, 300))
  }
  for (const name of ['log', 'info', 'warn', 'error', 'debug', 'table'] as const) console[name] = write
  try {
    const load = (): ProgramModule => {
      if (typeof self.__program !== 'function') throw new Error('The program did not load.')
      return self.__program(...Object.values(PROGRAM_GLOBALS))
    }
    const { parts, ...info } = await runProgram(job, load, shelfOf((id) => sounds[id] ?? null))
    const packed = parts.map(({ name, channels }) => {
      const [left, right] = channels as [Float32Array, Float32Array?]
      const { scale, L, R } = inSixteenBits(left, right ?? left)
      return { name, scale, L, R: right ? R : null }
    })
    post({ ok: true, ...info, logs, parts: packed }, packed.flatMap((p) => (p.R ? [p.L.buffer, p.R.buffer] : [p.L.buffer])))
  } catch (error) {
    post({ ok: false, error: error instanceof Error ? error.message : String(error), at: placesOf(error), logs })
  }
}

void next().then((data) => ('program' in (data as object) ? run(data as Parameters<typeof run>[0]) : play(data as Parameters<typeof play>[0])))
