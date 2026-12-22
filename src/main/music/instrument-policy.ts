/**
 * The page of the instrument sandbox and the checks on what it answers, without Electron so they
 * can be tested. Its isolation (own process, own session, CSP, no network) is the paint sandbox's:
 * see ../pixel/policy.ts and ../pixel/sandbox.ts.
 */
import { NODES } from '@shared/music/code/graph'
import { scriptOf, type CodeJob } from '@shared/music/code/play'
import { MOST_SAMPLES, type HandedSound, type PlayedInstrument } from '@shared/music/code/rpc'
import { SANDBOX_RUNTIME } from '../pixel/policy'

export const INSTRUMENT_LIMITS = {
  /** How long one track may take to play. */
  timeoutMs: 120_000,
  /** Working set of the sandbox process (all tracks playing at once live in it). */
  memoryLimitMb: 3072,
  /** Tracks played side by side, on a machine with enough processors; `smallParallel` where memory is short. */
  parallel: 8,
  smallParallel: 5,
  maxCodeLength: 400_000,
  /** Sound the sandbox keeps to play from. */
  handedMb: 384,
  /** Longest audio of one track, in samples: 12 minutes. */
  maxSamples: 48_000 * 60 * 12,
} as const

export const INSTRUMENT_PARTITION = 'foliage-instrument-sandbox'

/**
 * Each call plays one track, or runs one program (src/shared/program), in a fresh worker and ends that
 * worker with the answer or the time limit. A program's parts stay here until they are taken one by one.
 * The page keeps the sounds that were handed over and gives a worker the stretches it asks for, only
 * of the sounds its own job names.
 */
export const INSTRUMENT_PAGE_SCRIPT = `
"use strict";
const sounds = new Map();
window.__takeSound = async ({ id, address, samples, scale, stereo }) => {
  const response = await fetch(address);
  if (!response.ok) return false;
  const all = new Int16Array(await response.arrayBuffer());
  if (all.length !== samples * (stereo ? 2 : 1)) return false;
  sounds.set(id, { scale, left: all.subarray(0, samples), right: stereo ? all.subarray(samples) : null });
  return true;
};
window.__dropSounds = (ids) => { for (const id of ids) sounds.delete(id); };
const inWorker = (code, ids, timeoutMs, message) => new Promise((resolve) => {
  const mine = new Map(ids.filter((id) => sounds.has(id)).map((id) => [id, sounds.get(id)]));
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  let worker;
  const finish = (result) => {
    clearTimeout(timer);
    try { worker && worker.terminate(); } catch (e) {}
    URL.revokeObjectURL(url);
    resolve(result);
  };
  const timer = setTimeout(() => finish({ ok: false, error: 'timeout' }), timeoutMs);
  const cut = (x, need) => x.slice(Math.max(0, need.from | 0), Math.max(0, need.to | 0));
  const give = (needs) => {
    const list = needs.slice(0, 20000).map((need) => {
      const sound = mine.get(String(need && need.id));
      return sound ? { scale: sound.scale, left: cut(sound.left, need), right: sound.right && cut(sound.right, need) } : null;
    });
    worker.postMessage({ sounds: list }, list.flatMap((s) => (s ? (s.right ? [s.left.buffer, s.right.buffer] : [s.left.buffer]) : [])));
  };
  try { worker = new Worker(url); } catch (e) { finish({ ok: false, error: 'The sandbox could not start a worker: ' + e }); return; }
  worker.onmessage = (event) => {
    const data = event.data;
    if (data && Array.isArray(data.needs)) { try { give(data.needs); } catch (e) { finish({ ok: false, error: String(e) }); } }
    else finish(data && typeof data === 'object' ? data : { ok: false, error: 'The instrument gave no sound.' });
  };
  worker.onerror = (event) => { event.preventDefault(); finish({ ok: false, error: String(event.message || 'Script error'), line: event.lineno | 0 }); };
  worker.onmessageerror = () => finish({ ok: false, error: 'The sound could not be read.' });
  worker.postMessage(message(mine));
});
window.__playInstrument = ({ code, job, limitMs, timeoutMs }) =>
  inWorker(code, Object.values(job.sounds || {}), timeoutMs, (mine) => ({ job, limitMs, lengths: Object.fromEntries([...mine].map(([id, s]) => [id, s.left.length])) }));
const runs = new Map();
window.__runProgram = async ({ token, code, job, timeoutMs }) => {
  const done = await inWorker(code, [...Object.values(job.sounds || {}), ...(job.mix ? [job.mix] : [])], timeoutMs, (mine) => ({ program: job, sounds: Object.fromEntries(mine) }));
  if (done.ok !== true || !Array.isArray(done.parts)) return done;
  runs.set(token, done.parts);
  return { ...done, parts: done.parts.map((p) => ({ name: String(p.name), scale: Number(p.scale), samples: p.L.length, stereo: !!p.R })) };
};
window.__takePart = (token, index) => {
  const parts = runs.get(token);
  const part = parts && parts[index];
  if (part) parts[index] = null;
  return part ? { L: part.L, R: part.R || null } : null;
};
window.__dropRun = (token) => { runs.delete(token); };
`

/** The worker's script: the player, then the instrument's code as a function. Its line numbers are the file's own. */
export function instrumentScript(job: Pick<CodeJob, 'code' | 'file' | 'play'>): string {
  const { text, names } = scriptOf(job.code, job.file)
  if (!/^[A-Za-z_$][\w$]*$/.test(job.play)) throw new Error(`"${job.play}" is not a function name.`)
  const found = [...new Set([job.play, ...names])].map((n) => `${n}: typeof ${n} === "undefined" ? undefined : ${n}`).join(',')
  return `importScripts(${JSON.stringify(SANDBOX_RUNTIME)});self.__instrument=function(${Object.keys(NODES).join(',')}){"use strict";${text}\n;return {${found}}}`
}

/** What came back, checked: it was made by code we do not trust. */
export function readPlayed(raw: unknown, job: Pick<CodeJob, 'file' | 'track' | 'code'>): PlayedInstrument {
  const answer = (raw ?? {}) as { ok?: unknown; scale?: unknown; L?: unknown; R?: unknown; warnings?: unknown; error?: unknown; line?: unknown }
  if (answer.ok !== true) {
    if (answer.error === 'timeout') return { ok: false, error: `${job.file}: "${job.track}" takes too long to play and was stopped. Look for an endless loop, stop every source, and build shared parts once instead of per note.` }
    const line = Number(answer.line)
    const message = String(answer.error ?? 'The instrument gave no sound.').replace(/^Uncaught /, '').slice(0, 1000)
    return { ok: false, error: line > 0 && line <= job.code.split('\n').length ? `${job.file}:${line}: ${message}` : message }
  }
  const { L, R } = answer
  const scale = Number(answer.scale)
  if (!(L instanceof Int16Array) || !(R instanceof Int16Array) || !(scale > 0 && scale < 1) || L.length !== R.length || !L.length || L.length > INSTRUMENT_LIMITS.maxSamples) return { ok: false, error: `${job.file}: "${job.track}" gave something that is not sound.` }
  return { ok: true, scale, L: L as Int16Array<ArrayBuffer>, R: R as Int16Array<ArrayBuffer>, warnings: Array.isArray(answer.warnings) ? answer.warnings.slice(0, 20).map((w) => String(w).slice(0, 500)) : [] }
}

/** Whether something is sound that may be handed to the sandbox. */
export function isHandedSound(id: unknown, sound: unknown): sound is HandedSound {
  const { left, right, scale } = (sound ?? {}) as Partial<HandedSound>
  return typeof id === 'string' && id.length > 0 && id.length < 600 && left instanceof Int16Array && left.length > 0 && left.length <= MOST_SAMPLES && (right === null || (right instanceof Int16Array && right.length === left.length)) && typeof scale === 'number' && scale > 0 && scale <= 1
}
