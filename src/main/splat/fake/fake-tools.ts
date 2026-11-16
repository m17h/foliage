/**
 * Stand-ins for Brush and COLMAP (tests, and the development seam
 * `FOLIAGE_SPLAT_FAKE=1`): a `SpawnLike` that acts out their command lines
 * in-process. "Brush" prints "Refine iter" lines as 0.3.0 does and writes
 * `export_{iter}.ply` files of a splat made by our own code; "COLMAP" prints
 * its progress and writes `sparse/0/*.bin`. Nothing outside the engine runs.
 */
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChildProcess } from 'node:child_process'
import { writeSplat } from '../../../shared/splat/io'
import { splatRoom, splatStatue } from '../../../shared/splat/synthetic'
import { transformCloud } from '../../../shared/splat/data'
import type { SpawnLike } from '../train'

export interface FakeOptions {
  /** Ms between steps of output (default 30). */
  tick?: number
  /** Make the run fail with this message. */
  failWith?: string
}

function fakeChild(script: (out: PassThrough, signal: AbortSignal) => Promise<number>): ChildProcess {
  const child = new EventEmitter() as ChildProcess & EventEmitter
  const stdout = new PassThrough(), stderr = new PassThrough()
  const controller = new AbortController()
  Object.assign(child, { stdout, stderr, pid: 4242, exitCode: null, signalCode: null, kill: () => { controller.abort(); return true } })
  void (async () => {
    let code = 0
    try { code = await script(stdout, controller.signal) } catch { code = controller.signal.aborted ? 1 : 3 }
    stdout.end(); stderr.end()
    ;(child as { exitCode: number | null }).exitCode = code
    child.emit('exit', code, null)
  })()
  return child
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const t = setTimeout(resolve, ms)
  signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('killed')) }, { once: true })
})

function arg(args: string[], name: string): string | null {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] ?? null : null
}

/** The fake "processes"; `seen` records every command line for tests. */
export function fakeSpawn(options: FakeOptions = {}, seen: string[][] = []): SpawnLike {
  const tick = options.tick ?? 30
  return (command, args) => {
    seen.push([command, ...args])
    if (args[0] === 'automatic_reconstructor') {
      return fakeChild(async (out, signal) => {
        const ws = arg(args, '--workspace_path')!
        const n = 24
        for (let i = 1; i <= n; i++) { out.write(`I1115 22:19:27 feature_extraction.cc:270] Processed file [${i}/${n}]\n`); await sleep(tick / 4, signal) }
        out.write('I1115 pairing.cc:214] Processing block [1/1, 1/1]\n')
        for (let i = 2; i <= n; i++) { out.write(`I1115 incremental_pipeline.cc:620] Registering image #${i} (num_reg_frames=${i})\n`); await sleep(tick / 4, signal) }
        if (options.failWith) return 1
        mkdirSync(join(ws, 'sparse', '0'), { recursive: true })
        for (const f of ['cameras.bin', 'images.bin', 'points3D.bin']) writeFileSync(join(ws, 'sparse', '0', f), 'fake')
        return 0
      })
    }
    // Brush: <dataset> --total-steps N ... --export-every K --export-path DIR
    return fakeChild(async (out, signal) => {
      const steps = Number(arg(args, '--total-steps') ?? arg(args, '--total-train-iters') ?? 3000)
      const every = Number(arg(args, '--export-every') ?? steps)
      const dir = arg(args, '--export-path') ?? '.'
      mkdirSync(dir, { recursive: true })
      out.write('[2026-11-16T03:17:06Z INFO  brush_cli] Starting up\n')
      if (options.failWith) { out.write(`Error: ${options.failWith}\n`); return 1 }
      const dataset = args[0] ?? ''
      // A COLMAP dataset gives a y-down splat (as Brush exports one); our own datasets keep Y up.
      const base = /splat-jobs/.test(dataset) && !/dataset$/.test(dataset) ? transformCloud(splatRoom({ spacing: 0.12 }), [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1]) : splatStatue({ spacing: 0.05 })
      for (let s = 200; s <= steps; s += 200) {
        out.write(`[2026-11-16T03:17:07Z INFO  brush_train::train] Refine iter ${s + 1}, ${Math.round(base.count * Math.min(1, s / steps + 0.3))} splats\n`)
        await sleep(tick, signal)
        if (s % every < 200 || s + 200 > steps) writeFileSync(join(dir, `export_${Math.min(steps, s)}.ply`), writeSplat(base, 'ply'))
      }
      writeFileSync(join(dir, `export_${steps}.ply`), writeSplat(base, 'ply'))
      out.write('[2026-11-16T03:17:19Z INFO  brush_cli] Done training! Took FormattedDuration(13s).\n')
      return 0
    })
  }
}
