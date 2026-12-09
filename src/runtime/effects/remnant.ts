/**
 * What is left of a picture while it breaks apart after its object is gone:
 * a behavior's defeat or break effect (`effects.spawn(..., { source })`)
 * keeps a copy of the sprite as it was and draws it where it was, dissolving
 * in step with the pieces that leave it. A crumble then eats the sprite away
 * piece by piece even though the object was removed the moment it was
 * defeated; a burst takes it all at once, so it never shows.
 */
import { BufferAttribute, DataTexture, Mesh, NearestFilter, LinearFilter, PlaneGeometry, RGBAFormat, SRGBColorSpace, UnsignedByteType, type Material } from 'three'
import { DEFAULT_DISSOLVE } from '@shared/sprite-dissolve'
import { createSpriteMaterial } from '../render/sprites/assets'
import { addDissolveAttributes, writeDissolve } from '../render/sprites/dissolve'
import type { PictureGrab } from './sprite-source'

export class PictureRemnant {
  readonly mesh: Mesh<PlaneGeometry, Material>
  private readonly texture: DataTexture
  private share = -1

  constructor(private readonly grab: PictureGrab) {
    const { width, height } = grab
    const data = new Uint8Array(width * height * 4)
    const px = [0, 0, 0, 0]
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        grab.read(x, y, px)
        data.set(px, (y * width + x) * 4)
      }
    }
    this.texture = new DataTexture(data, width, height, RGBAFormat, UnsignedByteType)
    this.texture.colorSpace = SRGBColorSpace
    const filter = grab.smooth ? LinearFilter : NearestFilter
    this.texture.magFilter = filter
    this.texture.minFilter = filter
    this.texture.generateMipmaps = false
    this.texture.needsUpdate = true
    const geometry = new PlaneGeometry(1, 1)
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(16).fill(1), 4))
    addDissolveAttributes(geometry, (size) => new BufferAttribute(new Float32Array(4 * size), size))
    this.mesh = new Mesh(geometry, createSpriteMaterial(this.texture, null, false, false))
    this.mesh.name = 'What is left of the picture'
    this.mesh.raycast = () => {}
    this.mesh.userData.effectPart = true
    // Where the picture was, as it was (its world matrix).
    this.mesh.matrixAutoUpdate = false
    this.mesh.matrixWorldAutoUpdate = false
    const m = grab.matrix()
    if (m) this.mesh.matrixWorld.fromArray(Array.from(m))
    this.setBroken(0)
  }

  /** How much has broken off (0..1): that much of it is gone, in the order the pieces left. */
  setBroken(share: number): void {
    const s = Math.min(1, Math.max(0, share))
    if (s === this.share) return
    this.share = s
    this.mesh.visible = s < 1
    writeDissolve(this.mesh.geometry, { ...DEFAULT_DISSOLVE, pattern: this.grab.pattern, amount: s }, this.grab.width, this.grab.height, this.grab.smooth)
  }

  dispose(): void {
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.texture.dispose()
  }
}
