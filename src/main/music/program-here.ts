/** Runs a program right here in Node: for tests and scripts of this repository, never for a project's code (that runs in the sandbox). */
import { PROGRAM_GLOBALS } from '@shared/program/audio'
import type { ProgramJob } from '@shared/program/job'
import { runProgram, type ProgramModule, type ProgramRun } from '@shared/program/run'
import type { SoundShelf } from '@shared/music/code/sounds'
import { bundleProgram } from './program-bundle'

let turn: Promise<unknown> = Promise.resolve()

/** One after the other: a program has `Math.random` to itself. */
export function runHere(job: ProgramJob, shelf: SoundShelf | null = null): Promise<ProgramRun> {
  const run = turn.then(() => runNow(job, shelf))
  turn = run.catch(() => undefined)
  return run
}

async function runNow(job: ProgramJob, shelf: SoundShelf | null): Promise<ProgramRun> {
  const { code } = await bundleProgram(job.file, job.files)
  const names = Object.keys(PROGRAM_GLOBALS)
  const make = new Function(...names, `"use strict";${code}\n;return __foliageProgram`)
  return runProgram(job, () => make(...names.map((n) => PROGRAM_GLOBALS[n])) as ProgramModule, shelf)
}
