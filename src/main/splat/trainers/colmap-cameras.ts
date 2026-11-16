/**
 * Where COLMAP placed each photo (`sparse/0/images.bin`), in COLMAP's world
 * frame, which is also the frame of the splat Brush trains from it. Saved
 * next to the splat as `<name>.cameras.json` so the editor first shows the
 * splat from where a photo was taken (a captured place is meant to be seen
 * from inside, not from outside its shell of sky), and `view_splat` and the
 * level tools know where people stood.
 *
 * images.bin layout (COLMAP's read_write_model.py, still written by 4.2.1):
 * uint64 count; per image: uint32 id, double qw qx qy qz, double tx ty tz,
 * uint32 camera id, name (zero-terminated), uint64 n, n x (double x, double y, int64 id).
 * World to camera: X_cam = R(q) X + t; the camera centre is -R^T t and it
 * looks along R^T (0, 0, 1) (OpenCV: +Z forward, +Y down).
 */

export interface PhotoCamera {
  name: string
  /** Camera centre in the splat file's frame. */
  position: [number, number, number]
  /** Unit direction it looks. */
  forward: [number, number, number]
  /** Unit direction of the photo's "up" (minus the camera's +Y). */
  up: [number, number, number]
}

export function readColmapImages(bytes: Uint8Array): PhotoCamera[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let o = 0
  const count = Number(view.getBigUint64(o, true)); o += 8
  if (count > 1e6) throw new Error('This does not look like a COLMAP images.bin.')
  const out: PhotoCamera[] = []
  for (let k = 0; k < count; k++) {
    o += 4 // image id
    const qw = view.getFloat64(o, true), qx = view.getFloat64(o + 8, true), qy = view.getFloat64(o + 16, true), qz = view.getFloat64(o + 24, true)
    const tx = view.getFloat64(o + 32, true), ty = view.getFloat64(o + 40, true), tz = view.getFloat64(o + 48, true)
    o += 56 + 4 // pose, camera id
    let end = o
    while (end < bytes.length && bytes[end] !== 0) end++
    const name = new TextDecoder().decode(bytes.subarray(o, end))
    o = end + 1
    const points = Number(view.getBigUint64(o, true)); o += 8 + points * 24
    if (o > bytes.length) throw new Error('COLMAP images.bin ended early.')
    // Rotation matrix of q (world to camera), rows r0..r2.
    const R = [
      1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qw * qz), 2 * (qx * qz + qw * qy),
      2 * (qx * qy + qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qw * qx),
      2 * (qx * qz - qw * qy), 2 * (qy * qz + qw * qx), 1 - 2 * (qx * qx + qy * qy),
    ]
    // C = -R^T t; columns of R^T are rows of R.
    const position: [number, number, number] = [
      -(R[0]! * tx + R[3]! * ty + R[6]! * tz),
      -(R[1]! * tx + R[4]! * ty + R[7]! * tz),
      -(R[2]! * tx + R[5]! * ty + R[8]! * tz),
    ]
    const forward: [number, number, number] = [R[6]!, R[7]!, R[8]!]
    const up: [number, number, number] = [-R[3]!, -R[4]!, -R[5]!]
    out.push({ name, position, forward, up })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}
