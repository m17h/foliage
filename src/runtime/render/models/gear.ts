/**
 * Gear on a 3D character (shared/gear/model.ts): each worn item's model is
 * copied onto the bone its slot rides on (the model's sidecar `gear`, else
 * guessed through the humanoid mapping), so it moves with every animation.
 * Items keep their own size in meters whatever the character is scaled to.
 *
 *   const gear = new ModelGearSet(assets)
 *   gear.set(instance, template, { 'main-hand': { item: 'weapons/axe', model: 'models/axe.glb', hint: 'main-hand' } })
 */
import { Euler, MathUtils, Quaternion, Vector3, type Object3D, type Mesh } from 'three'
import { boneSpellings, guessModelMount, readModelGear, type ModelGearMount } from '@shared/gear/model'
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

  /** The model's bone for a humanoid slot or bone name. */
  private bone(name: string): Object3D | null {
    const instance = this.instance
    if (!instance) return null
    const mapped = this.template?.motion?.mapping.slots[name]
    if (mapped) {
      const b = instance.getObjectByName(mapped)
      if (b) return b
    }
    const exact = instance.getObjectByName(name)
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
      const fit = mount.fits?.[w.item] ?? {}
      for (const boneName of mount.bone) {
        const bone = this.bone(boneName)
        if (!bone) {
          this.warn(`"${slot}" rides on the bone "${boneName}", which this model doesn't have`)
          continue
        }
        const copy = data.instantiate()
        copy.name = `gear:${slot}`
        copy.userData.gear = { slot, item: w.item }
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
        copy.traverse((o) => {
          const mesh = o as Mesh
          if (mesh.isMesh) {
            mesh.castShadow = true
            mesh.userData.modelMesh = true
          }
        })
        bone.add(copy)
        entry.copies.push(copy)
      }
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
