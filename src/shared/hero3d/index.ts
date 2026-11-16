/**
 * Built-in 3D models: `builtin:hero` is a rigged, animated adventurer made
 * by the engine's own code (no file, no Blender), used by Add > Playable
 * character in 3D. A model component's `file` takes it like a .glb; colors
 * and gear ride in the path, which the Model section edits:
 *
 *   builtin:hero
 *   builtin:hero?cloth=3a6ea5&cloak=b0302f&hair=5a3420&skin=e9b48e&pants=4a3b30&boots=3a2a22&sword=0&cape=0&hairstyle=long
 *
 * `builtinModelBytes(path)` returns the .glb bytes (cached) the model loader
 * parses as if it had read a file, so the editor, Play and pixel-art bakes
 * all see the same model.
 */
import { GlbWriter, FLOAT, UNSIGNED_BYTE, UNSIGNED_SHORT, UNSIGNED_INT, linearColor, quatXYZ, round } from './glb'
import { HERO_BONES } from './skeleton'
import { BodyBuilder, buildBody, type HeroColors, type HeroLook } from './body'
import { HERO_CLIPS, type HeroClip } from './clips'

export { HERO_BONE_NAMES } from './skeleton'
export { HERO_CLIP_NAMES } from './clips'

export const BUILTIN_MODEL_PREFIX = 'builtin:'
export const HERO_MODEL = 'builtin:hero'
export const BUILTIN_MODELS = [HERO_MODEL] as const

export const HERO_DEFAULT_COLORS: HeroColors = {
  skin: '#e9b48e', hair: '#5a3420', cloth: '#3a6ea5', pants: '#4a3b30', boots: '#3a2a22',
  leather: '#7a5131', cloak: '#b0302f', metal: '#cfd6de', trim: '#d6a84a',
}
/** The colors a person can change on the Model card, with their labels. */
export const HERO_COLOR_FIELDS: readonly { key: keyof HeroColors; label: string }[] = [
  { key: 'cloth', label: 'Tunic' }, { key: 'cloak', label: 'Cloak' }, { key: 'hair', label: 'Hair' },
  { key: 'skin', label: 'Skin' }, { key: 'pants', label: 'Trousers' }, { key: 'boots', label: 'Boots' },
]

export function isBuiltinModel(path: string): boolean {
  return path.startsWith(BUILTIN_MODEL_PREFIX)
}

export interface HeroOptions {
  colors: HeroColors
  cape: boolean
  sword: boolean
  hairstyle: 'short' | 'long' | 'none'
}

/** Options of a `builtin:hero...` path; null when the path is not the hero. */
export function parseHeroPath(path: string): HeroOptions | null {
  const [name, query = ''] = path.split('?')
  if (name !== HERO_MODEL) return null
  const params = new URLSearchParams(query)
  const colors = { ...HERO_DEFAULT_COLORS }
  for (const key of Object.keys(colors) as (keyof HeroColors)[]) {
    const v = params.get(key)
    if (v && /^#?[0-9a-fA-F]{6}$/.test(v)) colors[key] = `#${v.replace('#', '').toLowerCase()}`
  }
  const style = params.get('hairstyle')
  return { colors, cape: params.get('cape') !== '0', sword: params.get('sword') !== '0', hairstyle: style === 'long' || style === 'none' ? style : 'short' }
}

/** The path for hero options (only what differs from the defaults, in a fixed order). */
export function heroPath(options: Partial<HeroOptions> & { colors?: Partial<HeroColors> }): string {
  const parts: string[] = []
  for (const key of Object.keys(HERO_DEFAULT_COLORS) as (keyof HeroColors)[]) {
    const v = options.colors?.[key]
    if (v && v.toLowerCase() !== HERO_DEFAULT_COLORS[key]) parts.push(`${key}=${v.replace('#', '').toLowerCase()}`)
  }
  if (options.cape === false) parts.push('cape=0')
  if (options.sword === false) parts.push('sword=0')
  if (options.hairstyle && options.hairstyle !== 'short') parts.push(`hairstyle=${options.hairstyle}`)
  return parts.length ? `${HERO_MODEL}?${parts.join('&')}` : HERO_MODEL
}

function animation(gltf: GlbWriter, clip: HeroClip, nodeOf: number[]): unknown {
  const FPS = 30
  const steps = Math.max(2, Math.round(clip.duration * FPS))
  const times = new Float32Array(steps + 1)
  for (let i = 0; i <= steps; i++) times[i] = round((clip.duration * i) / steps)
  // A looping clip ends exactly where it starts.
  const poses = [...times].map((t, i) => clip.pose(clip.loop && i === steps ? 0 : t / clip.duration))
  const input = gltf.accessor(times, 'SCALAR', FLOAT, { minmax: true })
  const samplers: unknown[] = []
  const channels: unknown[] = []
  HERO_BONES.forEach((bone, i) => {
    if (poses.some((p) => p[bone.name]?.r)) {
      const out = new Float32Array(times.length * 4)
      let prev: number[] | null = null
      poses.forEach((p, k) => {
        const q = quatXYZ(...(p[bone.name]?.r ?? [0, 0, 0]))
        // Same hemisphere as the previous key, so a full turn (the roll) interpolates the long way round.
        const pv: number[] | null = prev
        if (pv && q[0] * pv[0]! + q[1] * pv[1]! + q[2] * pv[2]! + q[3] * pv[3]! < 0) for (let j = 0; j < 4; j++) q[j] = -q[j]!
        prev = q
        out.set(q.map((v) => round(v, 1e6)), k * 4)
      })
      samplers.push({ input, output: gltf.accessor(out, 'VEC4', FLOAT), interpolation: 'LINEAR' })
      channels.push({ sampler: samplers.length - 1, target: { node: nodeOf[i], path: 'rotation' } })
    }
    if (poses.some((p) => p[bone.name]?.t)) {
      const parent = bone.parent ? HERO_BONES.find((b) => b.name === bone.parent)!.head : [0, 0, 0]
      const rest = bone.head.map((v, j) => v - parent[j]!)
      const out = new Float32Array(times.length * 3)
      poses.forEach((p, k) => {
        const t = p[bone.name]?.t ?? [0, 0, 0]
        out.set([rest[0]! + t[0], rest[1]! + t[1], rest[2]! + t[2]].map((v) => round(v)), k * 3)
      })
      samplers.push({ input, output: gltf.accessor(out, 'VEC3', FLOAT), interpolation: 'LINEAR' })
      channels.push({ sampler: samplers.length - 1, target: { node: nodeOf[i], path: 'translation' } })
    }
  })
  return { name: clip.name, samplers, channels }
}

/** The hero as .glb bytes (deterministic for the same options). */
export function buildHero(options: HeroOptions): Uint8Array {
  const gltf = new GlbWriter('Foliage built-in hero')
  const index = new Map(HERO_BONES.map((b, i) => [b.name, i]))
  const nodeOf = HERO_BONES.map((b) => {
    const parent = b.parent ? HERO_BONES[index.get(b.parent)!]!.head : [0, 0, 0]
    return gltf.node({ name: b.name, translation: b.head.map((v, j) => round(v - parent[j]!)) })
  })
  HERO_BONES.forEach((b, i) => {
    const children = HERO_BONES.map((c, j) => (c.parent === b.name ? nodeOf[j]! : -1)).filter((j) => j >= 0)
    if (children.length) gltf.json.nodes[nodeOf[i]!]!.children = children
  })
  const look: HeroLook = { colors: options.colors, cloak: options.cape, sword: options.sword, hair: options.hairstyle }
  const body = new BodyBuilder()
  buildBody(body, look)
  const materialIndex = new Map<string, number>()
  for (const [name, m] of body.materials) {
    const material: Record<string, unknown> = {
      name,
      pbrMetallicRoughness: { baseColorFactor: [...linearColor(m.color).map((v) => round(v, 1e4)), 1], metallicFactor: m.metalness, roughnessFactor: m.roughness },
    }
    if (m.doubleSided) material.doubleSided = true
    if (m.emissive) material.emissiveFactor = linearColor(m.emissive).map((v) => round(v, 1e4))
    gltf.json.materials.push(material)
    materialIndex.set(name, gltf.json.materials.length - 1)
  }
  const primitives: unknown[] = []
  for (const [name, part] of body.parts) {
    const big = part.count > 65535
    primitives.push({
      attributes: {
        POSITION: gltf.accessor(new Float32Array(part.positions), 'VEC3', FLOAT, { target: 34962, minmax: true }),
        NORMAL: gltf.accessor(new Float32Array(part.normals), 'VEC3', FLOAT, { target: 34962 }),
        JOINTS_0: gltf.accessor(new Uint8Array(part.joints), 'VEC4', UNSIGNED_BYTE, { target: 34962 }),
        WEIGHTS_0: gltf.accessor(new Float32Array(part.weights), 'VEC4', FLOAT, { target: 34962 }),
      },
      indices: gltf.accessor(big ? new Uint32Array(part.indices) : new Uint16Array(part.indices), 'SCALAR', big ? UNSIGNED_INT : UNSIGNED_SHORT, { target: 34963 }),
      material: materialIndex.get(name),
    })
  }
  gltf.json.meshes.push({ name: 'Hero', primitives })
  const ibm = new Float32Array(HERO_BONES.length * 16)
  HERO_BONES.forEach((b, i) => ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -b.head[0], -b.head[1], -b.head[2], 1], i * 16))
  gltf.json.skins = [{ name: 'Skeleton', inverseBindMatrices: gltf.accessor(ibm, 'MAT4', FLOAT), joints: nodeOf, skeleton: nodeOf[0] }]
  const meshNode = gltf.node({ name: 'Hero', mesh: 0, skin: 0 })
  gltf.json.scenes[0]!.nodes = [nodeOf[0]!, meshNode]
  gltf.json.animations = HERO_CLIPS.map((clip) => animation(gltf, clip, nodeOf))
  return gltf.glb()
}

const cache = new Map<string, Uint8Array>()

/** .glb bytes of a built-in model path, or null when there is no such built-in. */
export function builtinModelBytes(path: string): Uint8Array | null {
  const hit = cache.get(path)
  if (hit) return hit
  const hero = parseHeroPath(path)
  if (!hero) return null
  const bytes = buildHero(hero)
  if (cache.size > 24) cache.clear()
  cache.set(path, bytes)
  return bytes
}

// --- motion from the bundled packs ----------------------------------------------------------

/**
 * The bundled Quaternius animation packs (same skeleton as the hero), read in
 * place at load: no project file, no copying. When they can't be read (an
 * exported game, a build without packs) the hero keeps its own clips.
 */
export const HERO_MOTION_PACKS = ['pack:quaternius-ual1/UAL1_Standard.glb', 'pack:quaternius-ual2/UAL2_Standard.glb'] as const

/** Each of the hero's own clips and the pack clip that replaces it when the packs are there. */
export const HERO_PACK_REPLACES: Readonly<Record<string, string>> = {
  Idle_Loop: 'Idle_Loop', Walk_Loop: 'Walk_Loop', Run_Loop: 'Jog_Fwd_Loop', Sprint_Loop: 'Sprint_Loop',
  Jump_Start: 'Jump_Start', Jump_Loop: 'Jump_Loop', Jump_Land: 'Jump_Land',
  Sword_Attack: 'Sword_Regular_A', Roll: 'Roll', Hit_Chest: 'Hit_Chest', Death: 'Death01',
}

/**
 * Which pack clip plays for each situation and action (the first one the
 * packs have; the animator picks the rest by name). A sword hero: the
 * three-swing sword combo, the sword block, a simple spell for shots.
 */
const HERO_PACK_ANIMATOR: Readonly<Record<string, readonly string[]>> = {
  idle: ['Idle_Loop'], walk: ['Walk_Loop'], run: ['Jog_Fwd_Loop'], sprint: ['Sprint_Loop'],
  jump: ['Jump_Start'], fall: ['Jump_Loop'], land: ['Jump_Land'],
  attack: ['Sword_Regular_A', 'Sword_Regular_B', 'Sword_Regular_C'], hit: ['Hit_Chest', 'Hit_Head'], death: ['Death01'],
  roll: ['Roll'], cast: ['Spell_Simple_Shoot'], interact: ['Interact'],
  crouch: ['Crouch_Idle_Loop'], sneak: ['Crouch_Fwd_Loop'], swimIdle: ['Swim_Idle_Loop'], swim: ['Swim_Fwd_Loop'],
}
/** Actions that are not situations, played with `animator.do(name)`. */
const HERO_PACK_ACTIONS: Readonly<Record<string, readonly string[]>> = { block: ['Sword_Block'], dash: ['Sword_Dash'], throw: ['OverhandThrow'], heavy: ['Sword_Heavy_Combo'] }

/**
 * The hero's animator settings for the pack clips it can use (`has` tells
 * which names are there): only clips that exist, so a missing pack falls
 * back to the hero's own clips through the animator's automatic choice.
 */
export function heroPackAnimator(has: (clip: string) => boolean): { clips: Record<string, string[]>; actions: Record<string, { clips: string[] }> } {
  const clips: Record<string, string[]> = {}
  for (const [situation, names] of Object.entries(HERO_PACK_ANIMATOR)) {
    const found = names.filter(has)
    if (found.length) clips[situation] = found
  }
  const actions: Record<string, { clips: string[] }> = {}
  for (const [action, names] of Object.entries(HERO_PACK_ACTIONS)) {
    const found = names.filter(has)
    if (found.length) actions[action] = { clips: found }
  }
  return { clips, actions }
}
