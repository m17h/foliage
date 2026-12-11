/**
 * Gear on a 3D character (shared/gear/model.ts): each worn item's model is
 * copied onto the bone its slot rides on (the model's sidecar `gear`, else
 * guessed through the humanoid mapping), so it moves with every animation.
 * Items keep their own size in meters whatever the character is scaled to.
 *
 *   const gear = new ModelGearSet(assets)
 *   gear.set(instance, template, { 'main-hand': { item: 'weapons/axe', model: 'models/axe.glb', hint: 'main-hand' } })
 */
import { Euler, MathUtils, PropertyBinding, Quaternion, Skeleton, Vector3, type Bone, type Object3D, type Mesh, type SkinnedMesh } from 'three'
import { boneSpellings, guessModelMount, readModelGear, type ModelGearFit, type ModelGearMount } from '@shared/gear/model'
import type { ModelAsset, ModelAssets } from './assets'
import type { ModelTemplate } from './template'

export interface ModelWornSpec {
  item: string
  model: string
  hint: string
}

interface Attached {
  key: string
  asset: ModelAsset
  unsubscribe: () => void
  copies: Object3D[]
}

const _scale = new Vector3()
const _quat = new Quaternion()
const _pos = new Vector3()

export class ModelGearSet {
  private attached = new Map<string, Attached>()
  private hidden: Mesh[] = []
  private instance: Object3D | null = null
  private template: ModelTemplate | null = null
  private worn: Record<string, ModelWornSpec> = {}

  constructor(
    private readonly assets: ModelAssets,
    private readonly warn: (message: string) => void = () => {},
  ) {}

  /** The slots worn now (slot -> item). */
  get items(): Record<string, string> {
    return Object.fromEntries(Object.entries(this.worn).map(([s, w]) => [s, w.item]))
  }

  /** Shows `worn` on the model copy (again when the copy or the gear changed). */
  set(instance: Object3D | null, template: ModelTemplate | null, worn: Record<string, ModelWornSpec>): void {
    const copyChanged = instance !== this.instance
    this.instance = instance
    this.template = template
    this.worn = { ...worn }
    if (copyChanged) this.clear()
    for (const [slot, a] of [...this.attached]) {
      const w = worn[slot]
      if (!w || a.key !== this.keyOf(slot, w)) this.detach(slot)
    }
    for (const [slot, w] of Object.entries(worn)) if (!this.attached.has(slot)) this.attach(slot, w)
    this.applyHides()
  }

  dispose(): void {
    this.clear()
    this.instance = null
  }

  private clear(): void {
    for (const slot of [...this.attached.keys()]) this.detach(slot)
    for (const mesh of this.hidden) mesh.visible = true
    this.hidden = []
  }

  private mounts(): Record<string, ModelGearMount> {
    const sidecar = this.template?.motion?.sidecar as { gear?: unknown } | null | undefined
    return readModelGear(sidecar?.gear)
  }

  private mountFor(slot: string, hint: string): ModelGearMount | null {
    const own = this.mounts()[slot]
    if (own) return own.show === false ? null : own
    return guessModelMount(slot, hint)
  }

  private keyOf(slot: string, w: ModelWornSpec): string {
    return JSON.stringify([w.model, w.item, this.mountFor(slot, w.hint)])
  }

  private attach(slot: string, w: ModelWornSpec): void {
    const mount = this.mountFor(slot, w.hint)
    if (!mount || !this.instance) return
    const asset = this.assets.get(w.model)
    const entry: Attached = { key: this.keyOf(slot, w), asset, unsubscribe: () => {}, copies: [] }
    this.attached.set(slot, entry)
    const place = () => {
      for (const c of entry.copies) c.removeFromParent()
      entry.copies = []
      const data = asset.data
      if (!data || !this.instance) {
        if (asset.state === 'error') this.warn(`the worn model "${w.model}" of ${w.item} could not be loaded (${asset.error ?? 'unknown error'})`)
        return
      }
      entry.copies = wearItem(this.instance, this.template, slot, w.item, data, mount, (m) => this.warn(m))
    }
    entry.unsubscribe = asset.subscribe(place)
    place()
  }

  private detach(slot: string): void {
    const a = this.attached.get(slot)
    if (!a) return
    a.unsubscribe()
    for (const c of a.copies) c.removeFromParent()
    this.attached.delete(slot)
  }

  private applyHides(): void {
    for (const mesh of this.hidden) mesh.visible = true
    this.hidden = []
    const instance = this.instance
    if (!instance) return
    const hides = new Set<string>()
    const mounts = this.mounts()
    for (const slot of Object.keys(this.worn)) for (const h of mounts[slot]?.hides ?? []) hides.add(h.toLowerCase())
    if (!hides.size) return
    instance.traverse((o) => {
      const mesh = o as Mesh
      if (mesh.isMesh && hides.has(mesh.name.toLowerCase()) && mesh.visible) {
        mesh.visible = false
        this.hidden.push(mesh)
      }
    })
  }
}

/** A model's bone for a humanoid slot name (Head, hand_r: through its motion mapping) or its own bone name. */
export function findBone(instance: Object3D, template: Pick<ModelTemplate, 'motion'> | null, name: string): Object3D | null {
  const mapped = template?.motion?.mapping.slots[name]
  if (mapped) {
    const b = instance.getObjectByName(mapped)
    if (b) return b
  }
  // Loaders drop reserved characters from names ("Hand.R" is "HandR" once loaded).
  const exact = instance.getObjectByName(name) ?? instance.getObjectByName(PropertyBinding.sanitizeNodeName(name))
  if (exact) return exact
  const bones: Object3D[] = []
  instance.traverse((o) => {
    if ((o as { isBone?: boolean }).isBone && o.name) bones.push(o)
  })
  for (const re of boneSpellings(name)) {
    const hit = bones.find((b) => re.test(b.name))
    if (hit) return hit
  }
  return null
}

/** Whether an item model bends with the body (a skinned mesh bound to the character's own bones). */
export function isSkinnedItem(root: Object3D): boolean {
  let skinned = false
  root.traverse((o) => {
    if ((o as SkinnedMesh).isSkinnedMesh) skinned = true
  })
  return skinned
}

/**
 * Puts an item on a character's model copy (shared by 3D characters and the
 * pixel-art bake of gear): a rigid item is copied onto each bone its slot
 * rides on, at its own size in meters, turned and moved by the mount and the
 * item's fit; a skinned item (armor, trousers, a cape made on the same
 * skeleton) is bound to the character's own bones by name, so it bends with
 * the body. Returns the copies added.
 */
export function wearItem(
  instance: Object3D,
  template: Pick<ModelTemplate, 'motion'> | null,
  slot: string,
  item: string,
  data: { instantiate(): Object3D },
  mount: ModelGearMount,
  warn: (message: string) => void = () => {},
): Object3D[] {
  const fit: ModelGearFit = mount.fits?.[item] ?? {}
  const probe = data.instantiate()
  if (isSkinnedItem(probe)) {
    const moved = bindToSkeleton(instance, template, probe, warn)
    if (!moved) return []
    probe.name = `gear:${slot}`
    probe.userData.gear = { slot, item }
    markMeshes(probe)
    instance.add(probe)
    return [probe, ...moved]
  }
  const copies: Object3D[] = []
  let first = true
  for (const boneName of mount.bone) {
    const bone = findBone(instance, template, boneName)
    if (!bone) {
      warn(`"${slot}" rides on the bone "${boneName}", which this model doesn't have`)
      continue
    }
    const copy = first ? probe : data.instantiate()
    first = false
    copy.name = `gear:${slot}`
    copy.userData.gear = { slot, item }
    const at = mount.at ?? [0, 0, 0]
    const add = fit.at ?? [0, 0, 0]
    const rot = mount.rot ?? [0, 0, 0]
    const rot2 = fit.rot ?? [0, 0, 0]
    // Meters and turns in the bone's frame, the item at its own size whatever the bone's scale.
    bone.updateWorldMatrix(true, false)
    bone.matrixWorld.decompose(_pos, _quat, _scale)
    const s = (mount.scale ?? 1) * (fit.scale ?? 1)
    const inv = 1 / Math.max(1e-6, _scale.x)
    copy.position.set((at[0] + add[0]) * inv, (at[1] + add[1]) * inv, (at[2] + add[2]) * inv)
    copy.quaternion.setFromEuler(new Euler(MathUtils.degToRad(rot[0] + rot2[0]), MathUtils.degToRad(rot[1] + rot2[1]), MathUtils.degToRad(rot[2] + rot2[2])))
    copy.scale.setScalar(s * inv)
    markMeshes(copy)
    bone.add(copy)
    copies.push(copy)
  }
  return copies
}

function markMeshes(root: Object3D): void {
  root.traverse((o) => {
    const mesh = o as Mesh
    if (mesh.isMesh) {
      mesh.castShadow = true
      mesh.userData.modelMesh = true
      mesh.frustumCulled = false
    }
  })
}

/**
 * Binds every skinned mesh of an item copy to the character's bones of the
 * same names (or humanoid spellings). Bones the character lacks (a cape's own
 * chain) stay the item's, hung under the character's bone their parent maps
 * to (returned, so taking the item off takes them too). Null when no bone
 * matches (the item was made on another skeleton).
 */
function bindToSkeleton(instance: Object3D, template: Pick<ModelTemplate, 'motion'> | null, item: Object3D, warn: (message: string) => void): Object3D[] | null {
  const meshes: SkinnedMesh[] = []
  item.traverse((o) => {
    if ((o as SkinnedMesh).isSkinnedMesh) meshes.push(o as SkinnedMesh)
  })
  const mapped = new Map<Object3D, Object3D | null>()
  const mapBone = (bone: Object3D): Object3D | null => {
    if (mapped.has(bone)) return mapped.get(bone)!
    const own = bone.name ? findBone(instance, template, bone.name) : null
    mapped.set(bone, own)
    return own
  }
  let matched = 0
  let total = 0
  const moved: Object3D[] = []
  for (const mesh of meshes) {
    const bones = mesh.skeleton.bones.map((b) => {
      total++
      const own = mapBone(b)
      if (own) matched++
      return (own as Bone | null) ?? b
    })
    // The item's own bones (not on the character): hang the top of each chain under the mapped parent.
    for (const b of mesh.skeleton.bones) {
      if (mapBone(b)) continue
      let parent = b.parent
      while (parent && !(parent as { isBone?: boolean }).isBone) parent = parent.parent
      const target = parent ? mapBone(parent) : null
      if (target && b.parent !== target && parent && mapBone(parent)) {
        const local = { p: b.position.clone(), q: b.quaternion.clone(), s: b.scale.clone() }
        target.add(b)
        moved.push(b)
        b.position.copy(local.p)
        b.quaternion.copy(local.q)
        b.scale.copy(local.s)
      }
    }
    mesh.bind(new Skeleton(bones as Bone[], mesh.skeleton.boneInverses), mesh.bindMatrix)
  }
  if (!matched) {
    warn(`the worn model's skeleton shares no bone names with this character (${[...mapped.keys()].slice(0, 4).map((b) => b.name).join(', ')}...): make it on the character's skeleton, or without a skeleton to ride on one bone`)
    return null
  }
  if (matched < total) warn(`${total - matched} bones of the worn model are not on this character; they hang from their parent`)
  return moved
}
