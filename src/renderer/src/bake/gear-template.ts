/**
 * The model a gear layer is baked from (docs/design/2026-12-10-baked-gear.md):
 * the character's own model with its meshes hidden (skeleton, animations,
 * cloak and held-blade poses intact) and the item put on it exactly as a 3D
 * character wears it (`wearItem`: rigid on a bone, or bound to the skeleton
 * when skinned). Bigger heads and hands (`chunky`) are applied after the
 * item is on, so a helmet grows with the head it sits on.
 */
import { Box3, Quaternion, Vector3, type Mesh, type Object3D } from 'three'
import { chunkyScale } from '@shared/bake'
import type { ModelGearMount } from '@shared/gear/model'
import { isSkinnedItem, wearItem, type ModelTemplate } from '@runtime/render/models'

export interface GearPiece {
  slot: string
  /** "table/id". */
  item: string
  /** The worn model's project path, its loaded template and version. */
  modelPath: string
  model: ModelTemplate
  modelVersion: number
  /** Where it sits (the sidecar's mount with the item's fit, or the guess). */
  mount: ModelGearMount
}

export interface GearMesh {
  /** Name of the item's mesh in the gear template (unique, `gear:<mesh>`). */
  name: string
  /** Its bounding box in its own space. */
  box: Box3
  /** Its size in the character's file space at rest (meters for most models). */
  size: Vector3
}

export interface BuiltGearTemplate {
  template: ModelTemplate
  meshes: GearMesh[]
  skinned: boolean
  problems: string[]
}

/** Builds the gear template of a piece (see the file comment). */
export function gearTemplate(base: ModelTemplate, piece: GearPiece, chunky: boolean): BuiltGearTemplate {
  const problems: string[] = []
  const build = (warn: (message: string) => void): Object3D => {
    const instance = base.instantiate()
    const own: Mesh[] = []
    instance.traverse((o) => {
      if ((o as Mesh).isMesh) own.push(o as Mesh)
    })
    for (const mesh of own) mesh.visible = false
    const copies = wearItem(instance, base, piece.slot, piece.item, piece.model, piece.mount, warn)
    const used = new Set<string>()
    for (const copy of copies) {
      copy.traverse((o) => {
        if (!(o as Mesh).isMesh) return
        const stem = `gear:${o.name || 'part'}`
        let name = stem
        for (let n = 2; used.has(name); n++) name = `${stem} ${n}`
        used.add(name)
        o.name = name
      })
    }
    if (chunky) {
      instance.traverse((o) => {
        if (!(o as { isBone?: boolean }).isBone) return
        const s = chunkyScale(o.name)
        if (s !== 1) o.scale.multiplyScalar(s)
      })
    }
    return instance
  }
  const probe = build((m) => problems.push(m))
  probe.updateMatrixWorld(true)
  const meshes: GearMesh[] = []
  probe.traverse((o) => {
    const mesh = o as Mesh
    if (!mesh.isMesh || !mesh.visible || !mesh.name.startsWith('gear:')) return
    mesh.geometry.computeBoundingBox()
    const box = mesh.geometry.boundingBox?.clone() ?? new Box3()
    const size = box.getSize(new Vector3())
    const scale = new Vector3()
    mesh.matrixWorld.decompose(new Vector3(), new Quaternion(), scale)
    meshes.push({ name: mesh.name, box, size: size.multiply(scale) })
  })
  const template = Object.create(base) as ModelTemplate
  template.instantiate = () => build(() => {})
  return { template, meshes, skinned: isSkinnedItem(piece.model.instantiate()), problems }
}
