/** Running programs (src/shared/program) in the instrument sandbox: the worker's script, and the checks on what comes back. Without Electron, so it can be tested. */
import { MOST_SAMPLES } from '@shared/music/code/rpc'
import { PROGRAM_GLOBALS } from '@shared/program/audio'
import { PROGRAM_LIMITS } from '@shared/program/format'
import type { ProgramJob, RunInfo } from '@shared/program/job'
import { printedLines } from '@shared/program/printed'
import { SANDBOX_RUNTIME } from '../pixel/policy'
import type { BundledProgram } from './program-bundle'

/** The worker's script: the player, then the program as a function. The program starts on its second line. */
export const programScript = ({ code }: BundledProgram): string => `importScripts(${JSON.stringify(SANDBOX_RUNTIME)});self.__program=function(${Object.keys(PROGRAM_GLOBALS).join(',')}){"use strict";\n${code}\n;return __foliageProgram}`
const FIRST_LINE = 2

const words = (list: unknown, most: number): string[] => (Array.isArray(list) ? list.slice(0, most).map((w) => String(w).slice(0, 600)) : [])

/** What a run gave back, checked: it was made by code we do not trust. */
export function readRun(raw: unknown, job: ProgramJob, { where }: BundledProgram, ms: number): { ok: true; info: RunInfo } | { ok: false; error: string } {
  const answer = (raw ?? {}) as Record<string, unknown>
  if (answer.ok !== true) {
    const logs = printedLines(answer.logs)
    const said = logs.length ? `\nIt printed before that:\n${logs.join('\n')}` : ''
    if (answer.error === 'timeout') return { ok: false, error: `${job.file} did not finish within ${PROGRAM_LIMITS.minutes} minutes and was stopped. Look for an endless loop, and make shared material (noise, rooms, recordings) once instead of per note.${said}` }
    const message = String(answer.error ?? 'It gave no sound.').replace(/^Uncaught /, '').slice(0, 2000)
    for (const place of Array.isArray(answer.at) ? answer.at.slice(0, 30) : []) {
      const { line, column } = (place ?? {}) as { line?: number; column?: number }
      const found = where(Number(line) - FIRST_LINE + 1, Number(column))
      if (found) return { ok: false, error: `${found.file}:${found.line}: ${message}${said}` }
    }
    return { ok: false, error: `${message.startsWith(job.file) ? '' : `${job.file}: `}${message}${said}` }
  }
  const parts = Array.isArray(answer.parts) ? answer.parts.map((p) => {
    const { name, scale, samples, stereo } = (p ?? {}) as Record<string, unknown>
    return { name: String(name ?? '').slice(0, 60), scale: Number(scale), samples: Number(samples), stereo: stereo === true }
  }) : []
  if (!parts.length || parts.some((p) => !(p.scale > 0 && p.scale < 1) || !(p.samples > 0 && p.samples <= MOST_SAMPLES))) return { ok: false, error: `${job.file} gave something that is not sound.` }
  if (parts.length > PROGRAM_LIMITS.parts) return { ok: false, error: `${job.file} returned ${parts.length} parts; ${PROGRAM_LIMITS.parts} is the most there can be. Add up what belongs together.` }
  return {
    ok: true,
    info: {
      parts,
      samples: Math.max(1, Number(answer.samples) || parts[0]!.samples),
      again: Math.max(0, Number(answer.again) || 0),
      tail: Math.max(0, Number(answer.tail) || 0),
      master: answer.master === true,
      faults: words(answer.faults, 20),
      notes: words(answer.notes, 20),
      logs: printedLines(answer.logs),
      ms,
    },
  }
}
