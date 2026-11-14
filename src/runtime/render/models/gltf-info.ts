/**
 * Reads what a glTF file contains without three.js and without decoding any
 * geometry: names and durations of its animations, its bones, triangle
 * counts, the external files it needs, and the extensions it uses. Pure and
 * cheap, so the editor's Assets panel, the agent tools (in the main
 * process) and the loader's early checks all use it.
 *
 * Node and bone names are reported the way three.js names objects (`sanitizeName`): glTF
 * allows any characters, three removes `.`, `:`, `/`, `[`, `]` and turns
 * spaces into `_` ("UpperArm.L" becomes "UpperArmL"). Lookups in the engine
 * accept both spellings.
 */

/** Same rule as three's PropertyBinding.sanitizeNodeName. */
export function sanitizeName(name: string): string {
  return name.replace(/\s/g, '_').replace(/[[\]\.:\/]/g, '')
}

export interface GltfClipInfo {
  name: string
  /** Seconds (the largest keyframe time of its channels). */
  duration: number
  /** Number of channels (animated properties). */
  channels: number
}

/** Extensions the loader handles; anything else in `extensionsRequired` stops loading. */
export const SUPPORTED_EXTENSIONS = new Set([
  'KHR_materials_unlit',
  'KHR_materials_emissive_strength',
  'KHR_materials_clearcoat',
  'KHR_materials_ior',
  'KHR_materials_specular',
  'KHR_materials_transmission',
  'KHR_materials_volume',
  'KHR_materials_sheen',
  'KHR_materials_iridescence',
  'KHR_materials_anisotropy',
  'KHR_materials_dispersion',
  'KHR_materials_bump',
  'KHR_texture_transform',
  'KHR_mesh_quantization',
  'KHR_lights_punctual',
  'KHR_animation_pointer',
  'EXT_texture_webp',
  'EXT_texture_avif',
  'EXT_mesh_gpu_instancing',
])

/** Compression extensions and how they are named for people. */
export const COMPRESSION_EXTENSIONS: Record<string, string> = {
  KHR_draco_mesh_compression: 'Draco mesh compression',
  EXT_meshopt_compression: 'meshopt compression',
  KHR_meshopt_compression: 'meshopt compression',
  KHR_texture_basisu: 'KTX2 (Basis) texture compression',
}

export interface GltfInfo {
  /** glTF version from the asset header ("2.0"). */
  version: string
  generator: string | null
  /** Animations in file order. */
  clips: GltfClipInfo[]
  /** Joint names of every skin (three's spelling), without duplicates. */
  bones: string[]
  /** Names of all named nodes (three's spelling). */
  nodes: string[]
  meshes: number
  /** Triangles drawn (instanced meshes count once per node using them). */
  triangles: number
  /** Vertices of all primitives. */
  vertices: number
  materials: number
  textures: number
  skins: number
  /** Primitives with morph targets (blend shapes). */
  morphTargets: number
  /** Cameras and lights stored in the file (the engine ignores them). */
  cameras: number
  lights: number
  scenes: number
  /** Project-relative-to-the-file URIs of external buffers and images (not data: URIs). */
  externalFiles: string[]
  extensionsUsed: string[]
  extensionsRequired: string[]
  /** Required extensions the engine cannot read: the file cannot be shown. */
  unsupported: string[]
  /** Plain-language notes (things that are ignored or approximated). */
  notes: string[]
}

export type GltfReadResult = { ok: true; json: GltfJson; info: GltfInfo } | { ok: false; error: string }

// The parts of the glTF JSON schema this module reads.
interface GltfJson {
  asset?: { version?: string; generator?: string }
  scenes?: unknown[]
  nodes?: { name?: string; mesh?: number; children?: number[]; camera?: number; extensions?: Record<string, unknown> }[]
  meshes?: { primitives?: { attributes?: Record<string, number>; indices?: number; mode?: number; targets?: unknown[] }[] }[]
  accessors?: { count?: number; max?: number[] }[]
  animations?: { name?: string; channels?: unknown[]; samplers?: { input?: number }[] }[]
  skins?: { joints?: number[] }[]
  materials?: unknown[]
  textures?: unknown[]
  images?: { uri?: string }[]
  buffers?: { uri?: string }[]
  cameras?: unknown[]
  extensions?: Record<string, { lights?: unknown[] }>
  extensionsUsed?: string[]
  extensionsRequired?: string[]
}

const GLB_MAGIC = 0x46546c67
const JSON_CHUNK = 0x4e4f534a

/** The JSON part of a .glb or .gltf file. */
export function gltfJsonText(bytes: Uint8Array): { ok: true; text: string; binary: boolean } | { ok: false; error: string } {
  if (bytes.byteLength >= 20) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (dv.getUint32(0, true) === GLB_MAGIC) {
      const version = dv.getUint32(4, true)
      if (version !== 2) return { ok: false, error: `it is a glTF ${version}.0 binary file; only glTF 2.0 is supported` }
      const length = dv.getUint32(12, true)
      const type = dv.getUint32(16, true)
      if (type !== JSON_CHUNK || 20 + length > bytes.byteLength) return { ok: false, error: 'the .glb file is damaged (its JSON part is missing)' }
      return { ok: true, text: new TextDecoder().decode(bytes.subarray(20, 20 + length)), binary: true }
    }
  }
  // .gltf text (allow a UTF-8 byte order mark).
  let text = new TextDecoder().decode(bytes)
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  if (!text.trimStart().startsWith('{')) return { ok: false, error: 'it is not a glTF file (neither .glb data nor glTF JSON)' }
  return { ok: true, text, binary: false }
}

/** Reads a .glb or .gltf file's description. Never throws. */
export function readGltfInfo(bytes: Uint8Array): GltfReadResult {
  const part = gltfJsonText(bytes)
  if (!part.ok) return part
  let json: GltfJson
  try {
    json = JSON.parse(part.text) as GltfJson
  } catch (error) {
    return { ok: false, error: `its glTF JSON is not valid (${error instanceof Error ? error.message : String(error)})` }
  }
  if (!json || typeof json !== 'object') return { ok: false, error: 'its glTF JSON is not an object' }
  const version = String(json.asset?.version ?? '')
  if (!version.startsWith('2.')) {
    return { ok: false, error: version ? `it is glTF ${version}; only glTF 2.0 is supported (re-export it as glTF 2.0)` : 'it has no glTF version; only glTF 2.0 is supported' }
  }
  return { ok: true, json, info: describeGltf(json) }
}

function describeGltf(json: GltfJson): GltfInfo {
  const nodes = json.nodes ?? []
  const accessors = json.accessors ?? []
  const count = (index: number | undefined) => (index === undefined ? 0 : (accessors[index]?.count ?? 0))

  // Triangles: per mesh, then times the nodes that use it.
  const meshTriangles = (json.meshes ?? []).map((mesh) => {
    let triangles = 0
    let vertices = 0
    for (const primitive of mesh.primitives ?? []) {
      const verts = count(primitive.attributes?.POSITION)
      vertices += verts
      const mode = primitive.mode ?? 4
      const n = primitive.indices !== undefined ? count(primitive.indices) : verts
      if (mode === 4) triangles += Math.floor(n / 3)
      else if (mode === 5 || mode === 6) triangles += Math.max(0, n - 2)
    }
    return { triangles, vertices }
  })
  let triangles = 0
  let vertices = 0
  const used = new Set<number>()
  for (const node of nodes) {
    if (node.mesh === undefined) continue
    const m = meshTriangles[node.mesh]
    if (!m) continue
    triangles += m.triangles
    if (!used.has(node.mesh)) vertices += m.vertices
    used.add(node.mesh)
  }

  const clips: GltfClipInfo[] = (json.animations ?? []).map((animation, i) => {
    let duration = 0
    for (const sampler of animation.samplers ?? []) {
      const max = sampler.input !== undefined ? accessors[sampler.input]?.max?.[0] : undefined
      if (typeof max === 'number' && Number.isFinite(max)) duration = Math.max(duration, max)
    }
    // three keeps animation names as written (only node names are sanitized).
    return { name: animation.name || `animation_${i}`, duration: Math.round(duration * 1000) / 1000, channels: animation.channels?.length ?? 0 }
  })

  const bones: string[] = []
  const seen = new Set<string>()
  for (const skin of json.skins ?? []) {
    for (const joint of skin.joints ?? []) {
      const name = sanitizeName(nodes[joint]?.name ?? '')
      if (name && !seen.has(name)) {
        seen.add(name)
        bones.push(name)
      }
    }
  }

  const external = new Set<string>()
  for (const item of [...(json.buffers ?? []), ...(json.images ?? [])]) {
    const uri = item?.uri
    if (typeof uri === 'string' && uri && !uri.startsWith('data:')) external.add(decodeUriSafe(uri))
  }

  const used2 = json.extensionsUsed ?? []
  const required = json.extensionsRequired ?? []
  const unsupported = required.filter((name) => !SUPPORTED_EXTENSIONS.has(name))
  const lights = json.extensions?.KHR_lights_punctual?.lights?.length ?? 0
  const morphTargets = (json.meshes ?? []).reduce((n, mesh) => n + (mesh.primitives ?? []).filter((p) => (p.targets?.length ?? 0) > 0).length, 0)
  const notes: string[] = []
  const cameras = json.cameras?.length ?? 0
  if (cameras) notes.push(`its ${cameras === 1 ? 'camera is' : `${cameras} cameras are`} ignored (use a camera entity)`)
  if (lights) notes.push(`its ${lights === 1 ? 'light is' : `${lights} lights are`} ignored (use light entities)`)
  const scenes = json.scenes?.length ?? 0
  if (scenes > 1) notes.push(`it has ${scenes} scenes; only its default scene is shown`)
  for (const name of used2) {
    if (!required.includes(name) && COMPRESSION_EXTENSIONS[name]) notes.push(`it uses ${COMPRESSION_EXTENSIONS[name]} with an uncompressed fallback`)
  }

  return {
    version: String(json.asset?.version ?? ''),
    generator: json.asset?.generator ?? null,
    clips,
    bones,
    nodes: nodes.map((n) => sanitizeName(n.name ?? '')).filter(Boolean),
    meshes: json.meshes?.length ?? 0,
    triangles,
    vertices,
    materials: json.materials?.length ?? 0,
    textures: json.textures?.length ?? 0,
    skins: json.skins?.length ?? 0,
    morphTargets,
    cameras,
    lights,
    scenes,
    externalFiles: [...external],
    extensionsUsed: used2,
    extensionsRequired: required,
    unsupported,
    notes,
  }
}

function decodeUriSafe(uri: string): string {
  try {
    return decodeURIComponent(uri)
  } catch {
    return uri
  }
}

/**
 * Why a file with these required extensions cannot be shown, in plain words
 * with what to do about it; null when every required extension is supported.
 * `supported` adds extensions the current loader can decode (compression).
 */
export function unsupportedMessage(path: string, required: readonly string[], supported: ReadonlySet<string> = new Set()): string | null {
  const missing = required.filter((name) => !SUPPORTED_EXTENSIONS.has(name) && !supported.has(name))
  if (missing.length === 0) return null
  const compression = missing.filter((name) => COMPRESSION_EXTENSIONS[name])
  const other = missing.filter((name) => !COMPRESSION_EXTENSIONS[name])
  const parts: string[] = []
  if (compression.length) {
    const kinds = [...new Set(compression.map((name) => COMPRESSION_EXTENSIONS[name]))].join(' and ')
    parts.push(`"${path}" uses ${kinds}, which the engine can't read yet. Export it again without compression (in Blender's glTF export, turn off "Compression" and use PNG or JPEG images) and replace the file.`)
  }
  if (other.length) parts.push(`"${path}" needs glTF features the engine doesn't support (${other.join(', ')}). Export it again as plain glTF 2.0 (.glb).`)
  return parts.join(' ')
}

/** Short summary for lists: "1,204 triangles · 52 bones · 6 animations". */
export function gltfSummary(info: Pick<GltfInfo, 'triangles' | 'bones' | 'clips'>): string {
  const n = (value: number, one: string, many: string) => `${value.toLocaleString('en-US')} ${value === 1 ? one : many}`
  const parts = [n(info.triangles, 'triangle', 'triangles')]
  if (info.bones.length) parts.push(n(info.bones.length, 'bone', 'bones'))
  parts.push(info.clips.length ? n(info.clips.length, 'animation', 'animations') : 'no animations')
  return parts.join(' · ')
}
