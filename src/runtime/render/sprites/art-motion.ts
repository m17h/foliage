/**
 * "Pixel-art motion" (a pixel-perfect camera's retro style, `pixelArtMotion`):
 * pixel-art sprites are drawn in whole art pixels of the world, so a walking
 * character never sits between the pixels of the ground behind it; it steps
 * one art pixel at a time, like old consoles. The camera still scrolls in
 * screen pixels.
 *
 * Only the drawing moves: right before a frame is drawn, each pixel-art
 * sprite's quad is shifted so its corner lands on the art pixel grid (its
 * children follow), and put back right after. Game code, physics and the
 * editor see the real positions.
 */
import { Matrix4, Vector3, type Object3D } from 'three'
import type { SpriteView } from './view'

/** World shift that puts a quad's corner on the art grid (`ppu` art pixels per world unit). */
export function artSnapOffset(x: number, y: number, ppu: number): [number, number] {
  if (!(ppu > 0)) return [0, 0]
  return [Math.round(x * ppu) / ppu - x, Math.round(y * ppu) / ppu - y]
}

/** Bottom-left corner of a sprite quad in the world (what the sprite shaders snap: local -0.5, -0.5). */
export function quadCorner(object: Object3D): [number, number] {
  const e = object.matrixWorld.elements
  return [e[12]! - 0.5 * e[0]! - 0.5 * e[4]!, e[13]! - 0.5 * e[1]! - 0.5 * e[5]!]
}

const _inverse = new Matrix4()
const _a = new Vector3()
const _b = new Vector3()

export class ArtMotion {
  private readonly moved: [Object3D, number, number, number][] = []

  /** Shifts the quads of pixel-art sprites onto the art grid. World matrices must be up to date. */
  snap(views: Iterable<SpriteView>, ppu: number): void {
    if (!(ppu > 0)) return
    for (const view of views) {
      const mesh = view.object
      if (!mesh.visible || !mesh.parent || view.sheet?.sheet.filter !== 'pixel' || view.component.billboard !== 'none') continue
      const [x, y] = quadCorner(mesh)
      const [dx, dy] = artSnapOffset(x, y, ppu)
      if (Math.abs(dx) < 1e-7 && Math.abs(dy) < 1e-7) continue
      // The shift in the parent's space (it may be scaled or flipped).
      _inverse.copy(mesh.parent.matrixWorld).invert()
      _a.set(0, 0, 0).applyMatrix4(_inverse)
      _b.set(dx, dy, 0).applyMatrix4(_inverse).sub(_a)
      mesh.position.add(_b)
      mesh.updateMatrixWorld(true)
      this.moved.push([mesh, _b.x, _b.y, _b.z])
    }
  }

  /** Puts every shifted quad back. */
  restore(): void {
    for (let i = this.moved.length - 1; i >= 0; i--) {
      const [mesh, x, y, z] = this.moved[i]!
      mesh.position.x -= x
      mesh.position.y -= y
      mesh.position.z -= z
      mesh.updateMatrixWorld(true)
    }
    this.moved.length = 0
  }
}
