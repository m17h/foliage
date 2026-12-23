/**
 * Where instruments written as code play: a hidden page in its own process, set up like the paint
 * sandbox (../pixel/sandbox.ts has the layers of its isolation). A project's code never runs in the
 * editor, the game or the main process, and has no files, network or Node to reach. Each track gets
 * its own worker; a few play side by side. Programs that make a whole sound (src/shared/program) run
 * here too, fewer at a time and with more time and memory. The process ends when it has been idle,
 * when it takes too much memory, or when a worker does not stop.
 *
 * Recordings the code plays are handed in: the editor decodes them and gives the samples to
 * `handSound`, which puts them aside in memory for the page to pick up once. The page's session
 * answers that one address from memory; there is still no way to a file or to the network.
 */
import { app, type WebContents } from 'electron'
import { randomBytes } from 'node:crypto'
import { availableParallelism, totalmem } from 'node:os'
import type { CodeJob, HandedSound, PlayedInstrument } from '@shared/music/code/rpc'
import { SANDBOX_HANDED, SANDBOX_ORIGIN } from '../pixel/policy'
import { createSandbox } from '../pixel/sandbox'
import { PROGRAM_LIMITS } from '@shared/program/format'
import { isPackage } from '@shared/program/packages'
import type { ProgramJob, RunInfo } from '@shared/program/job'
import { bundleProgram, type BundledProgram } from './program-bundle'
import { programScript, readRun } from './program-policy'
import { INSTRUMENT_LIMITS, isHandedSound, INSTRUMENT_PAGE_SCRIPT, INSTRUMENT_PARTITION, instrumentScript, readPlayed } from './instrument-policy'

const IDLE_MS = 15_000

/** Sound on its way to the page. */
const aside = new Map<string, Uint8Array<ArrayBuffer>>()
const pickUp = (name: string): Uint8Array<ArrayBuffer> | null => {
  const bytes = aside.get(name) ?? null
  aside.delete(name)
  return bytes
}

const sandbox = createSandbox({ handed: pickUp, partition: INSTRUMENT_PARTITION, pageScript: INSTRUMENT_PAGE_SCRIPT, runtime: ['music', 'code', 'sandbox-worker.ts'] })
const parallel = Math.max(1, Math.min(totalmem() < 15 * 2 ** 30 ? INSTRUMENT_LIMITS.smallParallel : INSTRUMENT_LIMITS.parallel, availableParallelism() - 2))

const waiting: (() => void)[] = []
let playing = 0
/** Programs running now, and those that wait: they need far more memory than a track. */
let programs = 0
const programsAtOnce = totalmem() < 15 * 2 ** 30 ? 1 : 3
const programsWaiting: (() => void)[] = []
let idle: ReturnType<typeof setTimeout> | undefined
let watch: ReturnType<typeof setInterval> | undefined
/** Why the process was ended, for the tracks that were playing in it. */
let ended: string | null = null

function end(why: string): void {
  ended = why
  sandbox.destroy()
}

/** A machine with little memory cannot give a program all it may have. */
const programMemoryMb = Math.min(PROGRAM_LIMITS.memoryMb, Math.round(totalmem() / 2 ** 20 / 3))

function watchMemory(contents: WebContents): void {
  clearInterval(watch)
  const pid = contents.getOSProcessId()
  watch = setInterval(() => {
    const metric = app.getAppMetrics().find((m) => m.pid === pid)
    const used = metric ? metric.memory.workingSetSize / 1024 : 0
    if (programs > 0 && used > Math.max(programMemoryMb, INSTRUMENT_LIMITS.memoryLimitMb)) end(`The program used more than ${programMemoryMb} MB of memory and was stopped. Make shared material once, return fewer or shorter parts (a part is one channel when it needs no two), and let go of buffers that are no longer used.`)
    else if (programs === 0 && used > INSTRUMENT_LIMITS.memoryLimitMb) end(`The song's instruments used more than ${INSTRUMENT_LIMITS.memoryLimitMb} MB of memory and were stopped. Build shared parts (noise, rooms, amps) once, and stop every source.`)
  }, 250)
}

/** What the page that runs now holds: bytes by id, the ones used last at the end. */
let held: { page: WebContents; sounds: Map<string, number> } | null = null
/** Sounds of the tracks that play or wait. */
const inUse = new Map<string, number>()
type Playable = Pick<CodeJob, 'sounds'> & { mix?: string }
const idsOf = (job: Playable): string[] => [...(job?.sounds && typeof job.sounds === 'object' ? Object.values(job.sounds).map(String) : []), ...(typeof job?.mix === 'string' ? [job.mix] : [])]

function soundsOn(page: WebContents): Map<string, number> {
  if (held?.page !== page) held = { page, sounds: new Map() }
  return held.sounds
}

const missing = (job: Playable): string[] => {
  const on = held && !held.page.isDestroyed() ? held.sounds : null
  return idsOf(job).filter((id) => !on?.has(id))
}

/** Gives the sandbox a decoded sound to play from. */
export async function handSound(id: string, sound: HandedSound): Promise<{ ok: boolean; error?: string }> {
  if (!isHandedSound(id, sound)) return { ok: false, error: 'That is not sound.' }
  clearTimeout(idle)
  const { left, right, scale } = sound
  const bytes = new Uint8Array(left.byteLength + (right?.byteLength ?? 0))
  if (bytes.length > INSTRUMENT_LIMITS.handedMb * 2 ** 20) return { ok: false, error: `"${id.split('#')[0]}" is too long to play from.` }
  bytes.set(new Uint8Array(left.buffer, left.byteOffset, left.byteLength))
  if (right) bytes.set(new Uint8Array(right.buffer, right.byteOffset, right.byteLength), left.byteLength)
  const name = randomBytes(16).toString('hex')
  try {
    const page = await sandbox.contents()
    const on = soundsOn(page)
    if (on.has(id)) return { ok: true }
    let total = bytes.length + [...on.values()].reduce((a, b) => a + b, 0)
    const drop: string[] = []
    for (const [old, size] of on) {
      if (total <= INSTRUMENT_LIMITS.handedMb * 2 ** 20) break
      if (inUse.has(old)) continue
      total -= size
      drop.push(old)
      on.delete(old)
    }
    if (total > INSTRUMENT_LIMITS.handedMb * 2 ** 20) return { ok: false, error: `The recordings of this song take more than ${INSTRUMENT_LIMITS.handedMb} MB. Use fewer of them, or shorter sound files.` }
    if (drop.length) await page.executeJavaScript(`window.__dropSounds(${JSON.stringify(drop)})`, false)
    aside.set(name, bytes)
    const taken: unknown = await page.executeJavaScript(`window.__takeSound(${JSON.stringify({ id, address: `${SANDBOX_ORIGIN}${SANDBOX_HANDED}${name}`, samples: left.length, scale, stereo: !!right })})`, false)
    if (taken !== true) return { ok: false, error: `"${id.split('#')[0]}" could not be handed to the instrument sandbox.` }
    on.set(id, bytes.length)
    return { ok: true }
  } catch (error) {
    return { ok: false, error: `The instrument sandbox could not start: ${error instanceof Error ? error.message : String(error)}` }
  } finally {
    aside.delete(name)
    if (playing === 0) rest()
  }
}

/** The process ends when nothing has been asked of it for a while. */
function rest(): void {
  clearTimeout(idle)
  idle = setTimeout(() => sandbox.destroy(), IDLE_MS)
}

/** Has the page run something to its end. The answer is as the page gave it, or why there is none. */
async function inPage(contents: WebContents, script: string, timeoutMs: number, late: string): Promise<{ raw: unknown } | { error: string }> {
  watchMemory(contents)
  ended = null
  return await new Promise((resolve) => {
    const done = (result: { raw: unknown } | { error: string }): void => {
      clearTimeout(hard)
      contents.removeListener('render-process-gone', gone)
      resolve(result)
    }
    const gone = (_event: unknown, details: { reason: string }): void => done({ error: ended ?? `The instrument sandbox stopped (${details.reason}).` })
    contents.on('render-process-gone', gone)
    const hard = setTimeout(() => {
      end(late)
      done({ raw: { ok: false, error: 'timeout' } })
    }, timeoutMs + 5000)
    contents.executeJavaScript(script, false).then(
      (raw: unknown) => done({ raw }),
      (error: unknown) => done({ error: ended ?? `The instrument sandbox failed: ${error instanceof Error ? error.message : String(error)}` }),
    )
  })
}

/** The page, holding every sound the job names; or the answer that says why not. */
async function pageFor(job: Playable, what: string): Promise<WebContents | { ok: false; error: string; wants?: string[] }> {
  let contents: WebContents
  try {
    contents = await sandbox.contents()
  } catch (error) {
    return { ok: false, error: `The instrument sandbox could not start: ${error instanceof Error ? error.message : String(error)}` }
  }
  soundsOn(contents)
  const wants = missing(job)
  return wants.length ? { ok: false, error: `The recordings of ${what} are not there.`, wants } : contents
}

async function playNow(job: CodeJob): Promise<PlayedInstrument> {
  let code: string
  try {
    if (typeof job?.code !== 'string' || !Array.isArray(job.notes)) throw new Error('Not an instrument to play.')
    if (job.code.length > INSTRUMENT_LIMITS.maxCodeLength) throw new Error(`${job.file} is too long (over ${INSTRUMENT_LIMITS.maxCodeLength} characters).`)
    if (!(job.samples > 0 && job.samples <= INSTRUMENT_LIMITS.maxSamples)) throw new Error('The song is too long to play.')
    code = instrumentScript(job)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
  const contents = await pageFor(job, `"${job.track}"`)
  if ('ok' in contents) return contents
  const { timeoutMs } = INSTRUMENT_LIMITS
  const answer = await inPage(contents, `window.__playInstrument(${JSON.stringify({ code, job: { ...job, notes: job.notes.map((n) => ({ ...n, midi: Number.isFinite(n.midi) ? n.midi : null })) }, limitMs: timeoutMs - 5000, timeoutMs })})`, timeoutMs, `${job.file}: "${job.track}" did not stop at the time limit.`)
  return 'raw' in answer ? readPlayed(answer.raw, job) : { ok: false, error: answer.error }
}

/** Takes a turn in the sandbox, with the sounds of the job kept there meanwhile. */
async function inTurn<T>(job: Playable, work: () => Promise<T>): Promise<T> {
  clearTimeout(idle)
  const ids = idsOf(job)
  for (const id of ids) inUse.set(id, (inUse.get(id) ?? 0) + 1)
  if (playing >= parallel) await new Promise<void>((go) => waiting.push(go))
  else playing++
  try {
    return await work()
  } finally {
    for (const id of ids) {
      const users = (inUse.get(id) ?? 1) - 1
      if (users) inUse.set(id, users)
      else inUse.delete(id)
    }
    const next = waiting.shift()
    if (next) next()
    else if (--playing === 0) {
      clearInterval(watch)
      rest()
    }
  }
}

/** Plays one track of a song. Never throws: what went wrong comes back as `{ ok: false, error }`. */
export const playInstrument = (job: CodeJob): Promise<PlayedInstrument> => inTurn(job, () => playNow(job))

/** The part `index` of a run, in 16 bits. */
export interface TakenPart {
  L: Int16Array<ArrayBuffer>
  /** Null: one channel. */
  R: Int16Array<ArrayBuffer> | null
}

/** What makes a sound besides its job: this app's way of running programs. */
export const programRuntime = (): Promise<string> => sandbox.runtime()

/**
 * Runs a program and hands its parts to `take` one after the other, so they are never in memory all
 * at once on their way. Never throws.
 */
export async function runProgramJob(job: ProgramJob, take: (index: number, part: TakenPart, info: RunInfo) => Promise<void>): Promise<{ ok: true; info: RunInfo } | { ok: false; error: string; wants?: string[] }> {
  let bundled: BundledProgram
  try {
    const { files, file } = job
    const length = Object.entries(files).reduce((sum, [path, text]) => sum + (isPackage(path) ? 0 : text.length), 0)
    if (length > PROGRAM_LIMITS.codeLength) throw new Error(`${file} and what it imports are too long (over ${PROGRAM_LIMITS.codeLength} characters).`)
    bundled = await bundleProgram(file, files)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
  if (programs >= programsAtOnce) await new Promise<void>((go) => programsWaiting.push(go))
  else programs++
  try {
    return await inTurn(job, async () => {
      const contents = await pageFor(job, job.file)
      if ('ok' in contents) return contents
      const token = randomBytes(16).toString('hex')
      const timeoutMs = PROGRAM_LIMITS.minutes * 60_000
      // Its files are in the script already.
      const { files: _files, ...rest } = job
      const started = Date.now()
      const answer = await inPage(contents, `window.__runProgram(${JSON.stringify({ token, code: programScript(bundled), job: { ...rest, files: {} }, timeoutMs })})`, timeoutMs, `${job.file} did not stop at the time limit.`)
      if (!('raw' in answer)) return { ok: false, error: answer.error }
      const run = readRun(answer.raw, job, bundled, Date.now() - started)
      if (!run.ok) return run
      try {
        for (const [i, { samples, stereo }] of run.info.parts.entries()) {
          const part = (await contents.executeJavaScript(`window.__takePart(${JSON.stringify(token)}, ${i})`, false)) as { L?: unknown; R?: unknown } | null
          const good = (x: unknown): x is Int16Array<ArrayBuffer> => x instanceof Int16Array && x.length === samples
          if (!part || !good(part.L) || (stereo && !good(part.R))) return { ok: false, error: `${job.file} gave something that is not sound.` }
          await take(i, { L: part.L, R: stereo ? (part.R as Int16Array<ArrayBuffer>) : null }, run.info)
        }
      } catch (error) {
        return { ok: false, error: ended ?? `The sound of ${job.file} could not be taken over: ${error instanceof Error ? error.message : String(error)}` }
      } finally {
        if (!contents.isDestroyed()) void contents.executeJavaScript(`window.__dropRun(${JSON.stringify(token)})`, false).catch(() => undefined)
      }
      return run
    })
  } finally {
    const next = programsWaiting.shift()
    if (next) next()
    else programs--
  }
}

/** Ends the sandbox (app quit, tests). */
export function shutdownInstrumentSandbox(): void {
  clearTimeout(idle)
  clearInterval(watch)
  end('Foliage is closing.')
}
