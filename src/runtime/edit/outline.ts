/**
 * Selection and hover outlines over the paused game, drawn with the editor
 * viewport's own outline pass (render/selection-outline.ts) right after the
 * game's frame, so a selected object looks the same in both. Meshes of the
 * highlighted objects (and what hangs from them) opt into the outline's
 * render layers only while it is drawn: the game's own picture never changes.
 */
import { Vector2, type Mesh, type Object3D, type Scene } from 'three'
import { LAYER_HOVER, LAYER_SELECTED, OutlinePass, outlineRect } from '../render/selection-outline'
import { shiftToDrawn } from '../render/layers2d/shift'
import type { AnyCamera, EditContext } from '../edit-link'
import type { EntityImpl } from '../world'

const _size = new Vector2()

export class EditOutlines {
  private pass: OutlinePass | null = null
  /** Meshes given an outline layer for the outline being drawn. */
  private marked: Mesh[] = []

  constructor(private readonly ctx: EditContext) {}

  /** Draws the outlines of `selected` and `hovered` over the frame just drawn with `camera`. */
  render(camera: AnyCamera, selected: ReadonlySet<string>, hovered: string | null): void {
    const world = this.ctx.world
    const meshes: Mesh[] = []
    const grounds = new Set<Object3D>()
    for (const e of world.terrainEntities) if (e.terrain) grounds.add(e.terrain.object)
    for (const id of selected) {
      const entity = world.getEntity(id)
      if (entity && !entity.destroyed) collectMeshes(entity, meshes, grounds)
    }
    for (const mesh of meshes) mesh.layers.enable(LAYER_SELECTED)
    const selectedCount = meshes.length
    if (hovered && !selected.has(hovered)) {
      const entity = world.getEntity(hovered)
      if (entity && !entity.destroyed) collectMeshes(entity, meshes, grounds)
      for (let i = selectedCount; i < meshes.length; i++) if (!meshes[i]!.layers.isEnabled(LAYER_SELECTED)) meshes[i]!.layers.enable(LAYER_HOVER)
    }
    this.marked = meshes
    try {
      if (meshes.length) this.draw(camera, meshes)
    } finally {
      this.unmark()
    }
  }

  private draw(camera: AnyCamera, meshes: readonly Mesh[]): void {
    const world = this.ctx.world
    const view = this.ctx.view
    const renderer = view.renderer
    const size = renderer.getDrawingBufferSize(_size)
    if (!(size.x > 0) || !(size.y > 0)) return
    const pass = (this.pass ??= pausedOutlinePass())
    pass.setSize(size.x, size.y)
    const ratio = renderer.getPixelRatio()
    const scene = view.scene as Scene
    // Only the world's objects take part in the outline's masks (the sky's screen triangle, weather and lights stay out).
    const hidden: Object3D[] = []
    for (const child of scene.children) {
      if (child !== world.root && child.visible) {
        child.visible = false
        hidden.push(child)
      }
    }
    const background = scene.background
    scene.background = null
    // 2D layers: outlines follow where objects are drawn (their layer's parallax).
    const unshift = shiftToDrawn(world.root, camera, view.look?.flat2d)
    try {
      const rect = outlineRect(meshes, camera, size.x, size.y, pass.reach(ratio))
      if (rect !== 'offscreen') pass.render(renderer, scene, camera, ratio, rect)
    } finally {
      unshift()
      scene.background = background
      for (const object of hidden) object.visible = true
    }
  }

  /** Takes the outline layers off the meshes that had them. */
  private unmark(): void {
    for (const mesh of this.marked) {
      mesh.layers.disable(LAYER_SELECTED)
      mesh.layers.disable(LAYER_HOVER)
    }
    this.marked = []
  }

  dispose(): void {
    this.unmark()
    this.pass?.dispose()
    this.pass = null
  }
}

/**
 * The paused game's outline: the editor's selection, and a clearer hover (a dark band and a 2 px light
 * stroke, still lighter than the selection), since the game's own picture may be busy, dark or bright.
 */
function pausedOutlinePass(): OutlinePass {
  const pass = new OutlinePass()
  pass.hoverWidth = 2
  pass.hoverGapWidth = 1
  pass.hoverAlpha = 0.9
  return pass
}

/** Visible meshes of an object and what hangs from it, leaving out particles and the ground of terrains (too big to outline). */
export function collectMeshes(entity: EntityImpl, out: Mesh[], grounds: ReadonlySet<Object3D>): void {
  const visit = (o: Object3D) => {
    if (!o.visible || o.userData.effectPart || grounds.has(o)) return
    const mesh = o as Mesh
    if (mesh.isMesh) out.push(mesh)
    for (const child of o.children) visit(child)
  }
  visit(entity.object3D)
}
