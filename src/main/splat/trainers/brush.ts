/**
 * Brush (github.com/ArthurBrussee/brush, Apache 2.0): trains Gaussian splats
 * from photos with camera data on NVIDIA, AMD and Intel GPUs. This file knows
 * its command line, built from its documentation and source (checked
 * 2026-11-15; NOT run on a real install yet):
 *
 *   brush <DATASET> [options]           (0.2.0 notes: "brush PATH --args")
 *   --total-train-iters N                (newer; 0.3.0 examples use --total-steps)
 *   --max-splats N  --sh-degree 0..4  --max-resolution PX
 *   --export-every N  --export-path DIR  --export-name "export_{iter}.ply"
 *   --eval-every N  --eval-save-to-disk  --eval-split-every N  --seed N
 *
 * The dataset is a COLMAP folder (images/ + sparse/0/) or a Nerfstudio folder
 * (transforms.json + images). Brush does not find camera positions itself:
 * plain photos need COLMAP first (./colmap.ts).
 *
 * Progress on its output (formats as GS_Server parses them): "Refine iter
 * {i}, {n} splats", "Eval iter {i}: PSNR {p}, ssim {s}", an indicatif bar
 * "{i}/{total} ... Steps". Which flag names exist is read from `--help`, so
 * either generation of the command line works.
 *
 * Checked for real with the official 0.3.0 Windows build (2026-11-15):
 * `--version` prints "brush-cli 0.3.0"; `--total-steps`; it prints nothing
 * unless RUST_LOG=info, then "Refine iter N, M splats" lines; a Nerfstudio
 * export is in the dataset's own frame. Two traps (handled by the dataset
 * writer, src/shared/splat/dataset.ts): images under 16,387 bytes fail with
 * "early eof", and without starting points (a PLY) it only seeds random
 * splats near the cameras, which misses content seen from afar.
 */
import type { TrainerAdapter, TrainerFlags, TrainerProgress, TrainRequest } from './types'

/** What the command line looks like when the help could not be read (0.3.0's names). */
export const BRUSH_DEFAULT_FLAGS: TrainerFlags = { steps: '--total-steps', exportEvery: true, exportPath: true, exportName: true, maxSplats: true, shDegree: true, maxResolution: true, evalSave: true, evalSplit: true }

export const BRUSH: TrainerAdapter = {
  id: 'brush',
  name: 'Brush',
  executableNames: { win32: ['brush_app.exe', 'brush.exe', 'brush-app.exe'], darwin: ['brush_app', 'brush'], linux: ['brush_app', 'brush'] },
  folderHints: ['brush', 'Brush', 'brush-app-x86_64-pc-windows-msvc', 'brush-app-aarch64-apple-darwin', 'brush-app-x86_64-unknown-linux-gnu'],
  probeArgs: ['--help'],
  versionArgs: ['--version'],
  parseProbe(stdout, stderr) {
    const text = `${stdout}\n${stderr}`
    if (!/brush/i.test(text) && !/--export-every|--total-(train-iters|steps)/.test(text)) return null
    const version = /brush(?:[_ -](?:app|cli))?\s+v?(\d+\.\d+(?:\.\d+)?)/i.exec(text)?.[1] ?? null
    const flags: TrainerFlags = {
      steps: /--total-train-iters\b/.test(text) ? '--total-train-iters' : /--total-steps\b/.test(text) ? '--total-steps' : null,
      exportEvery: /--export-every\b/.test(text),
      exportPath: /--export-path\b/.test(text),
      exportName: /--export-name\b/.test(text),
      maxSplats: /--max-splats\b/.test(text),
      shDegree: /--sh-degree\b/.test(text),
      maxResolution: /--max-resolution\b/.test(text),
      evalSave: /--eval-save-to-disk\b/.test(text),
      evalSplit: /--eval-split-every\b/.test(text),
    }
    return { version, flags }
  },
  buildArgs(request: TrainRequest, flags: TrainerFlags): string[] {
    const args = [request.dataset]
    const steps = flags.steps ?? '--total-steps'
    args.push(steps, String(request.steps))
    if (flags.maxSplats) args.push('--max-splats', String(request.maxSplats))
    if (flags.shDegree) args.push('--sh-degree', String(request.shDegree))
    if (flags.maxResolution) args.push('--max-resolution', String(request.maxResolution))
    // A few exports along the way: the editor shows them as preview pictures.
    const every = Math.max(500, Math.round(request.steps / request.previews / 500) * 500)
    if (flags.exportEvery) args.push('--export-every', String(every))
    if (flags.exportPath) args.push('--export-path', request.outputDir)
    if (flags.exportName) args.push('--export-name', 'export_{iter}.ply')
    if (request.evalEvery && flags.evalSplit && flags.evalSave && flags.exportEvery) args.push('--eval-split-every', String(request.evalEvery), '--eval-every', String(every), '--eval-save-to-disk')
    if (request.seed !== undefined) args.push('--seed', String(request.seed))
    return args
  },
  environment: { TERM: 'dumb', NO_COLOR: '1', CI: '1', RUST_BACKTRACE: '1' },
  parseLine(raw: string, total: number): TrainerProgress | null {
    const line = raw.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/\r/g, '').trim()
    if (!line) return null
    let m = /Refine iter (\d+),\s*(\d+)\s*splats/i.exec(line)
    if (m) return { step: Number(m[1]), splats: Number(m[2]) }
    m = /Eval iter (\d+):\s*PSNR\s*([\d.]+),?\s*ssim\s*([\d.]+)/i.exec(line)
    if (m) return { step: Number(m[1]), psnr: Number(m[2]), ssim: Number(m[3]) }
    m = /\b(\d+)\/(\d+)\b.*steps?/i.exec(line)
    if (m && Number(m[2]) === total) return { step: Number(m[1]) }
    m = /(\d[\d,]*)\s*splats?\b/i.exec(line)
    if (m && /splat/i.test(line)) return { splats: Number(m[1]!.replace(/,/g, '')) }
    if (/\b(error|panicked|failed)\b/i.test(line)) return { problem: line.slice(0, 300) }
    return null
  },
  /** export_7000.ply -> 7000 */
  exportStep(fileName: string): number | null {
    const m = /^export_(\d+)\.ply$/i.exec(fileName)
    return m ? Number(m[1]) : null
  },
  downloadUrl: 'https://github.com/ArthurBrussee/brush/releases',
  homeUrl: 'https://github.com/ArthurBrussee/brush',
}
