/**
 * Where instruments written as code play: a hidden page in its own process, set up like the paint
 * sandbox (../pixel/sandbox.ts has the layers of its isolation). A project's code never runs in the
 * editor, the game or the main process, and has no files, network or Node to reach. Each track gets
 * its own worker; a few play side by side. The process ends when it has been idle, when it takes
 * too much memory, or when a worker does not stop.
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
let idle: ReturnType<typeof setTimeout> | undefined
let watch: ReturnType<typeof setInterval> | undefined
/** Why the process was ended, for the tracks that were playing in it. */
let ended: string | null = null

function end(why: string): void {
  ended = why
  sandbox.destroy()
}

function watchMemory(contents: WebContents): void {
  clearInterval(watch)
  const pid = contents.getOSProcessId()
  watch = setInterval(() => {
    const metric = app.getAppMetrics().find((m) => m.pid === pid)
    if (metric && metric.memory.workingSetSize / 1024 > INSTRUMENT_LIMITS.memoryLimitMb) end(`The song's instruments used more than ${INSTRUMENT_LIMITS.memoryLimitMb} MB of memory and were stopped. Build shared parts (noise, rooms, amps) once, and stop every source.`)
  }, 250)
}

/** What the page that runs now holds: bytes by id, the ones used last at the end. */
let held: { page: WebContents; sounds: Map<string, number> } | null = null
/** Sounds of the tracks that play or wait. */
const inUse = new Map<string, number>()
const idsOf = (job: CodeJob): string[] => (job?.sounds && typeof job.sounds === 'object' ? Object.values(job.sounds).map(String) : [])

function soundsOn(page: WebContents): Map<string, number> {
  if (held?.page !== page) held = { page, sounds: new Map() }
  return held.sounds
}

const missing = (job: CodeJob): string[] => {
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
  let contents: WebContents
  try {
    contents = await sandbox.contents()
  } catch (error) {
    return { ok: false, error: `The instrument sandbox could not start: ${error instanceof Error ? error.message : String(error)}` }
  }
  soundsOn(contents)
  const wants = missing(job)
  if (wants.length) return { ok: false, error: `The recordings of "${job.track}" are not there.`, wants }
  watchMemory(contents)
  ended = null
  const { timeoutMs } = INSTRUMENT_LIMITS
  return await new Promise<PlayedInstrument>((resolve) => {
    const done = (result: PlayedInstrument): void => {
      clearTimeout(hard)
      contents.removeListener('render-process-gone', gone)
      resolve(result)
    }
    const gone = (_event: unknown, details: { reason: string }): void => done({ ok: false, error: ended ?? `The instrument sandbox stopped (${details.reason}).` })
    contents.on('render-process-gone', gone)
    const hard = setTimeout(() => {
      end(`${job.file}: "${job.track}" did not stop at the time limit.`)
      done(readPlayed({ ok: false, error: 'timeout' }, job))
    }, timeoutMs + 5000)
    contents.executeJavaScript(`window.__playInstrument(${JSON.stringify({ code, job: { ...job, notes: job.notes.map((n) => ({ ...n, midi: Number.isFinite(n.midi) ? n.midi : null })) }, limitMs: timeoutMs - 5000, timeoutMs })})`, false).then(
      (raw: unknown) => done(readPlayed(raw, job)),
      (error: unknown) => done({ ok: false, error: ended ?? `The instrument sandbox failed: ${error instanceof Error ? error.message : String(error)}` }),
    )
  })
}

/** Plays one track of a song. Never throws: what went wrong comes back as `{ ok: false, error }`. */
export async function playInstrument(job: CodeJob): Promise<PlayedInstrument> {
  clearTimeout(idle)
  const ids = idsOf(job)
  for (const id of ids) inUse.set(id, (inUse.get(id) ?? 0) + 1)
  if (playing >= parallel) await new Promise<void>((go) => waiting.push(go))
  else playing++
  try {
    return await playNow(job)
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

/** Ends the sandbox (app quit, tests). */
export function shutdownInstrumentSandbox(): void {
  clearTimeout(idle)
  clearInterval(watch)
  end('Foliage is closing.')
}
