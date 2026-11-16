/**
 * A local splat trainer (Brush today). Another trainer (gsplat, OpenSplat,
 * Nerfstudio's splatfacto, Postshot's CLI...) is a new `TrainerAdapter` and an
 * entry in `TRAINERS` (./index.ts); detection, jobs, progress, previews and
 * placing the result are shared.
 */

export interface TrainerFlags {
  /** The flag that sets the number of steps, as this version names it. */
  steps: string | null
  exportEvery: boolean
  exportPath: boolean
  exportName: boolean
  maxSplats: boolean
  shDegree: boolean
  maxResolution: boolean
  evalSave: boolean
  evalSplit: boolean
}

export interface TrainRequest {
  /** Folder with photos and camera data (COLMAP or Nerfstudio layout). */
  dataset: string
  /** Where exports go. */
  outputDir: string
  steps: number
  maxSplats: number
  shDegree: number
  maxResolution: number
  /** How many exports along the way (preview pictures). */
  previews: number
  /** Hold back every n-th photo and save the trainer's pictures of those views (true previews, from where a photo was taken). */
  evalEvery?: number
  seed?: number
}

export interface TrainerProgress {
  step?: number
  splats?: number
  psnr?: number
  ssim?: number
  /** A line that reads like an error. */
  problem?: string
}

export interface TrainerAdapter {
  id: string
  name: string
  /** Executable file names per platform, most likely first. */
  executableNames: Partial<Record<NodeJS.Platform, string[]>>
  /** Folder names people unpack it into. */
  folderHints: string[]
  /** Arguments that make it print its help or version and exit (verification). */
  probeArgs: string[]
  /** Prints the version (when the probe does not). */
  versionArgs?: string[]
  /** Reads the probe's output; null when it is not this trainer. */
  parseProbe(stdout: string, stderr: string): { version: string | null; flags: TrainerFlags } | null
  buildArgs(request: TrainRequest, flags: TrainerFlags): string[]
  environment: Record<string, string>
  /** One line of output (`total`: steps asked for). */
  parseLine(line: string, total: number): TrainerProgress | null
  /** Step number of an exported file, null when the file is not an export. */
  exportStep(fileName: string): number | null
  downloadUrl: string
  homeUrl: string
}
