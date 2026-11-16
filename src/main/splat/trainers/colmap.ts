/**
 * COLMAP (colmap.github.io, BSD): finds where each photo was taken from, which
 * Brush needs and cannot do itself. Used only when the photos come without
 * camera data. One command does it (documented CLI, COLMAP 3.x):
 *
 *   colmap automatic_reconstructor --workspace_path W --image_path W/images
 *     --data_type individual|video --quality low|medium|high
 *     --sparse 1 --dense 0 --single_camera 1 [--use_gpu 0]
 *
 * which writes W/sparse/0/{cameras,images,points3D}.bin: exactly the layout
 * Brush reads. Progress lines: "Processed file [12/85]" (features),
 * "Matching image [3/85]" or "Matching block [1/3, 2/3]" (matching),
 * "Registering image #12 (num_reg_frames=25)" (reconstruction; 3.x printed "(25)").
 * Checked with the official 4.2.1 Windows build (no CUDA: SIFT features and
 * matching run on the CPU).
 */

export type ColmapQuality = 'low' | 'medium' | 'high'

export interface ColmapRequest {
  workspace: string
  images: string
  /** Frames of one video: neighbouring frames are matched (faster, steadier). */
  video: boolean
  quality: ColmapQuality
  gpu: boolean
}

export const COLMAP_NAMES: Partial<Record<NodeJS.Platform, string[]>> = {
  win32: ['colmap.exe', 'COLMAP.bat'],
  darwin: ['colmap'],
  linux: ['colmap'],
}

export function colmapArgs(r: ColmapRequest): string[] {
  return [
    'automatic_reconstructor',
    '--workspace_path', r.workspace,
    '--image_path', r.images,
    '--data_type', r.video ? 'video' : 'individual',
    '--quality', r.quality,
    '--sparse', '1',
    '--dense', '0',
    '--single_camera', '1',
    ...(r.gpu ? [] : ['--use_gpu', '0']),
  ]
}

/** Reads "COLMAP 3.9.1 -- Structure-from-Motion and Multi-View Stereo". */
export function parseColmapProbe(stdout: string, stderr: string): { version: string | null } | null {
  const text = `${stdout}\n${stderr}`
  if (!/colmap/i.test(text)) return null
  return { version: /COLMAP\s+(\d+\.\d+(?:\.\d+)?)/i.exec(text)?.[1] ?? null }
}

/** Fraction of the camera search done, from one output line (features 0..0.3, matching 0.3..0.6, reconstruction 0.6..1). */
export function parseColmapLine(raw: string, photos: number): { fraction: number; step: string } | null {
  const line = raw.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim()
  let m = /Processed file \[(\d+)\/(\d+)\]/i.exec(line)
  if (m) return { fraction: (0.3 * Number(m[1])) / Math.max(1, Number(m[2])), step: `Finding features: photo ${m[1]} of ${m[2]}` }
  m = /(?:Matching|Processing) (?:image|block) \[(\d+)\/(\d+)/i.exec(line)
  if (m) return { fraction: 0.3 + (0.3 * Number(m[1])) / Math.max(1, Number(m[2])), step: 'Matching photos' }
  m = /Registering image #(\d+) \((?:num_reg_frames=)?(\d+)\)/i.exec(line)
  if (m) return { fraction: 0.6 + (0.4 * Math.min(Number(m[2]), photos)) / Math.max(1, photos), step: `Placing cameras: ${m[2]} of ${photos} photos` }
  return null
}
