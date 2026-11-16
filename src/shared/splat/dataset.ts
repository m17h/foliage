/**
 * Training data for a splat trainer from pictures whose cameras we know
 * exactly (views the engine rendered of its own content): the Nerfstudio
 * layout Brush reads (its README: "Brush takes in posed image data. It can
 * load COLMAP data or datasets in the Nerfstudio format"):
 *
 *   <folder>/transforms.json   intrinsics + one camera-to-world matrix per frame
 *   <folder>/images/frame_0001.png ...
 *
 * Matrices are camera-to-world in the OpenGL convention (camera looks down
 * -Z, Y up), which is three.js's `camera.matrixWorld`, so no conversion.
 * Pixels nothing covers are transparent: the trainer then learns no sky or
 * background around the content (its "match alpha" loss).
 */

export interface PosedFrame {
  /** Relative to the dataset folder, e.g. "images/frame_0001.png". */
  file: string
  /** Camera to world, column-major (three.js `matrixWorld.elements`). */
  cameraMatrix: ArrayLike<number>
  /** This frame's vertical field of view, degrees, when it differs from the dataset's. */
  fov?: number
}

export interface PosedDataset {
  width: number
  height: number
  /** Vertical field of view, degrees (square pixels). */
  fov: number
  frames: PosedFrame[]
  /**
   * Starting splats (a PLY next to transforms.json). Brush otherwise starts
   * from random splats near the cameras, "up to" a depth it guesses from how
   * far apart the cameras are, which misses content seen from afar: the
   * engine's own direct sampling of the content is the right start.
   */
  init?: string
}

/** Row-major 4x4 rows from a column-major array. */
function rows(m: ArrayLike<number>): number[][] {
  return [0, 1, 2, 3].map((r) => [0, 1, 2, 3].map((c) => Math.round(m[c * 4 + r]! * 1e7) / 1e7))
}

/** The `transforms.json` text. */
export function transformsJson(data: PosedDataset): string {
  const fl = data.height / 2 / Math.tan((data.fov * Math.PI) / 360)
  const json = {
    camera_model: 'OPENCV',
    w: data.width,
    h: data.height,
    fl_x: fl,
    fl_y: fl,
    cx: data.width / 2,
    cy: data.height / 2,
    k1: 0, k2: 0, p1: 0, p2: 0,
    // Older readers (the Blender synthetic layout) take the horizontal angle instead.
    camera_angle_x: 2 * Math.atan(data.width / 2 / fl),
    ...(data.init ? { ply_file_path: data.init } : {}),
    frames: data.frames.map((f) => {
      const own = f.fov !== undefined && Math.abs(f.fov - data.fov) > 1e-6 ? data.height / 2 / Math.tan((f.fov * Math.PI) / 360) : null
      return { file_path: f.file, transform_matrix: rows(f.cameraMatrix), ...(own ? { fl_x: own, fl_y: own } : {}) }
    }),
  }
  return JSON.stringify(json, null, 1)
}

/** File name of frame `i` (1-based in the name). */
export function frameFile(i: number, ext = 'png'): string {
  return `images/frame_${String(i + 1).padStart(4, '0')}.${ext}`
}

/** RGBA with alpha 0 where nothing was drawn (depth 0), for one captured view. */
export function maskedColor(color: ArrayLike<number>, depth: ArrayLike<number>, pixels: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(pixels * 4)
  for (let i = 0; i < pixels; i++) {
    out[i * 4] = color[i * 4]!
    out[i * 4 + 1] = color[i * 4 + 1]!
    out[i * 4 + 2] = color[i * 4 + 2]!
    out[i * 4 + 3] = depth[i]! > 0 ? 255 : 0
  }
  return out
}

let crcTable: Uint32Array | null = null
function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/**
 * Brush 0.3.0 reads the first 16,387 bytes of every image to learn its size
 * and fails ("early eof") on smaller files, which clean renders with
 * transparent backgrounds often are. A text chunk after the header pads them;
 * every PNG reader skips it.
 */
export function padPng(png: Uint8Array, minBytes = 17_000): Uint8Array {
  if (png.length >= minBytes) return png
  const text = new TextEncoder().encode('Comment\0' + ' '.repeat(minBytes - png.length))
  const chunk = new Uint8Array(12 + text.length)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, text.length)
  chunk.set([0x74, 0x45, 0x58, 0x74], 4)
  chunk.set(text, 8)
  view.setUint32(8 + text.length, crc32(chunk.subarray(4, 8 + text.length)))
  // After the 8-byte signature and the 25-byte IHDR chunk.
  const out = new Uint8Array(png.length + chunk.length)
  out.set(png.subarray(0, 33), 0)
  out.set(chunk, 33)
  out.set(png.subarray(33), 33 + chunk.length)
  return out
}
