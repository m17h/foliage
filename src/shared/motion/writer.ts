/**
 * Writes motion-only glTF files: a skeleton (nodes, and a skin listing its
 * joints so tools see bones) plus animations, no meshes. Used to copy the
 * clips a project uses out of a big pack into the project's own library
 * file, and to add more clips to that file later.
 *
 * Tracks that never move from the rest pose are left out (packs often key
 * every bone's position, rotation and scale on every frame), so a copied
 * clip is a fraction of its size in the pack.
 */
import type { MotionClip, MotionTrack, Rig } from './glb'

const FLOAT = 5126

export interface MotionFile {
  rig: Rig
  /** Names of the skin's joints (default: every node marked as a bone). */
  joints?: string[]
  clips: MotionClip[]
  /** Stored in `asset.extras` (e.g. `{ agePack: "quaternius-ual1" }`). */
  extras?: Record<string, unknown>
}

/** Drops tracks that stay at the rest value; constant tracks keep one key. */
export function compactClip(clip: MotionClip, rig: Rig, epsilon = 1e-5): MotionClip {
  const rest = new Map(rig.nodes.map((n) => [n.name, n]))
  const tracks: MotionTrack[] = []
  for (const track of clip.tracks) {
    const node = rest.get(track.node)
    const size = track.path === 'quaternion' ? 4 : 3
    const v = track.values
    let constant = true
    for (let i = size; i < v.length && constant; i++) if (Math.abs(v[i]! - v[i % size]!) > epsilon) constant = false
    if (constant && node) {
      const restValue = track.path === 'position' ? node.t : track.path === 'quaternion' ? node.r : node.s
      let same = true
      for (let c = 0; c < size; c++) {
        const a = v[c]!
        const b = restValue[c]!
        // q and -q are the same rotation.
        if (Math.abs(a - b) > epsilon * 10 && !(track.path === 'quaternion' && Math.abs(a + b) <= epsilon * 10)) same = false
      }
      if (same) continue
    }
    if (constant) tracks.push({ node: track.node, path: track.path, times: track.times.slice(0, 1), values: v.slice(0, size), step: track.step })
    else tracks.push(track)
  }
  return { name: clip.name, duration: clip.duration, tracks }
}

/** GLB bytes of a motion file. */
export function writeMotionGlb(file: MotionFile): Uint8Array {
  const nodes = file.rig.nodes
  const index = new Map(nodes.map((n, i) => [n.name, i]))
  const chunks: Uint8Array[] = []
  let length = 0
  const bufferViews: { buffer: 0; byteOffset: number; byteLength: number }[] = []
  const accessors: Record<string, unknown>[] = []
  const add = (data: Float32Array, type: 'SCALAR' | 'VEC3' | 'VEC4', minmax: boolean): number => {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.byteLength })
    chunks.push(bytes)
    length += bytes.byteLength
    const pad = (4 - (length % 4)) % 4
    if (pad) {
      chunks.push(new Uint8Array(pad))
      length += pad
    }
    const accessor: Record<string, unknown> = { bufferView: bufferViews.length - 1, componentType: FLOAT, count: data.length / (type === 'SCALAR' ? 1 : type === 'VEC3' ? 3 : 4), type }
    if (minmax) {
      let min = Infinity
      let max = -Infinity
      for (const v of data) {
        if (v < min) min = v
        if (v > max) max = v
      }
      accessor.min = [min]
      accessor.max = [max]
    }
    accessors.push(accessor)
    return accessors.length - 1
  }
  const children: number[][] = nodes.map(() => [])
  const roots: number[] = []
  nodes.forEach((n, i) => (n.parent >= 0 ? children[n.parent]!.push(i) : roots.push(i)))
  const round = (v: number) => Math.round(v * 1e7) / 1e7
  const jsonNodes = nodes.map((n, i) => {
    const node: Record<string, unknown> = { name: n.name }
    if (n.t.some((v) => v !== 0)) node.translation = n.t.map(round)
    if (!(n.r[0] === 0 && n.r[1] === 0 && n.r[2] === 0 && n.r[3] === 1)) node.rotation = n.r.map(round)
    if (n.s.some((v) => v !== 1)) node.scale = n.s.map(round)
    if (children[i]!.length) node.children = children[i]
    return node
  })
  const animations = file.clips.map((clip) => {
    const samplers: { input: number; output: number; interpolation: string }[] = []
    const channels: { sampler: number; target: { node: number; path: string } }[] = []
    const inputs = new Map<Float32Array, number>()
    const inputKey = new Map<string, number>()
    for (const track of clip.tracks) {
      const node = index.get(track.node)
      if (node === undefined) continue
      let input = inputs.get(track.times)
      if (input === undefined) {
        const key = `${track.times.length}:${track.times[0]}:${track.times[track.times.length - 1]}:${track.times[track.times.length >> 1]}`
        input = inputKey.get(key)
        if (input === undefined) {
          input = add(new Float32Array(track.times), 'SCALAR', true)
          inputKey.set(key, input)
        }
        inputs.set(track.times, input)
      }
      const output = add(new Float32Array(track.values), track.path === 'quaternion' ? 'VEC4' : 'VEC3', false)
      samplers.push({ input, output, interpolation: track.step ? 'STEP' : 'LINEAR' })
      channels.push({ sampler: samplers.length - 1, target: { node, path: track.path === 'position' ? 'translation' : track.path === 'quaternion' ? 'rotation' : 'scale' } })
    }
    // A clip whose tracks were all dropped still needs its length: one key on the first bone.
    if (!channels.length && nodes.length) {
      const input = add(new Float32Array([0, clip.duration]), 'SCALAR', true)
      const r = nodes[0]!.r
      const output = add(new Float32Array([...r, ...r]), 'VEC4', false)
      samplers.push({ input, output, interpolation: 'LINEAR' })
      channels.push({ sampler: 0, target: { node: 0, path: 'rotation' } })
    } else if (channels.length) {
      // Keep the clip's full length even when every track ends early.
      const end = Math.max(...clip.tracks.map((t) => t.times[t.times.length - 1] ?? 0))
      if (end < clip.duration - 1e-4) {
        const input = add(new Float32Array([0, clip.duration]), 'SCALAR', true)
        const r = nodes[0]!.r
        const output = add(new Float32Array([...r, ...r]), 'VEC4', false)
        samplers.push({ input, output, interpolation: 'LINEAR' })
        channels.push({ sampler: samplers.length - 1, target: { node: 0, path: 'rotation' } })
      }
    }
    return { name: clip.name, samplers, channels }
  })
  const jointNames = file.joints ?? nodes.filter((n) => n.bone).map((n) => n.name)
  const joints = jointNames.map((n) => index.get(n)).filter((i): i is number => i !== undefined)
  const json: Record<string, unknown> = {
    asset: { version: '2.0', generator: 'Agentic Game Engine motion library', ...(file.extras ? { extras: file.extras } : {}) },
    scene: 0,
    scenes: [{ nodes: roots }],
    nodes: jsonNodes,
    ...(joints.length ? { skins: [{ joints }] } : {}),
    animations,
    accessors,
    bufferViews,
    buffers: [{ byteLength: length }],
  }
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json))
  const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4
  const total = 12 + 8 + jsonBytes.byteLength + jsonPad + 8 + length
  const out = new Uint8Array(total)
  const dv = new DataView(out.buffer)
  dv.setUint32(0, 0x46546c67, true)
  dv.setUint32(4, 2, true)
  dv.setUint32(8, total, true)
  dv.setUint32(12, jsonBytes.byteLength + jsonPad, true)
  dv.setUint32(16, 0x4e4f534a, true)
  out.set(jsonBytes, 20)
  out.fill(0x20, 20 + jsonBytes.byteLength, 20 + jsonBytes.byteLength + jsonPad)
  let at = 20 + jsonBytes.byteLength + jsonPad
  dv.setUint32(at, length, true)
  dv.setUint32(at + 4, 0x004e4942, true)
  at += 8
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.byteLength
  }
  return out
}
