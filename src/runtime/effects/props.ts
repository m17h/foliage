/**
 * Small pieces of scenery an effect brings with it (generated, no files):
 * crossed logs with glowing coals for a campfire, a ring of stones, a torch
 * stick, a brazier bowl. Drawn in 3D only (pixel art effects stand alone),
 * lit like everything else, casting shadows; they belong to the effect's
 * object (clicking them selects it).
 */
import {
  BufferAttribute,
  Color,
  CylinderGeometry,
  DodecahedronGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshStandardMaterial,
  Vector2,
  type BufferGeometry,
  type Material,
} from 'three'
import type { EffectProp } from '@shared/effects/format'

function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Darkens a log's ends (charred) with vertex colors. */
function charEnds(geometry: BufferGeometry, length: number): void {
  const pos = geometry.getAttribute('position')
  const colors = new Float32Array(pos.count * 3)
  const wood = new Color('#6b4a32')
  const char = new Color('#1c1410')
  const c = new Color()
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / (length / 2)
    const k = Math.min(1, Math.max(0, (Math.abs(y) - 0.55) / 0.45))
    c.copy(wood).lerp(char, k)
    colors[i * 3] = c.r
    colors[i * 3 + 1] = c.g
    colors[i * 3 + 2] = c.b
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
}

export class EffectProps {
  readonly group = new Group()
  private readonly geometries: BufferGeometry[] = []
  private readonly materials: Material[] = []
  /** Coals' glow, flickering with the fire. */
  private coals: MeshStandardMaterial | null = null

  constructor(kinds: readonly EffectProp[], scale: number, seed = 3) {
    this.group.name = 'Effect props'
    this.group.userData.effectProp = true
    const rnd = random(seed)
    const wood = this.material(new MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }))
    const stone = this.material(new MeshStandardMaterial({ color: '#7d7a76', roughness: 0.95, flatShading: true }))
    for (const kind of kinds) {
      if (kind === 'logs') {
        // Five logs leaning into a low teepee, coals glowing at their feet.
        const count = 5
        for (let i = 0; i < count; i++) {
          const length = 0.62 + rnd() * 0.12
          const geometry = this.geometry(new CylinderGeometry(0.055 + rnd() * 0.015, 0.065 + rnd() * 0.015, length, 7, 1))
          charEnds(geometry, length)
          const log = new Mesh(geometry, wood)
          const a = (i / count) * Math.PI * 2 + rnd() * 0.3
          log.position.set(Math.cos(a) * 0.17, 0.12, Math.sin(a) * 0.17)
          log.rotation.order = 'YXZ'
          log.rotation.y = -a + Math.PI / 2
          log.rotation.x = 1.12
          this.add(log)
        }
        const coalsMaterial = this.material(new MeshStandardMaterial({ color: '#2a1810', emissive: new Color('#ff5a14'), emissiveIntensity: 1.6, roughness: 1, flatShading: true }))
        this.coals = coalsMaterial
        for (let i = 0; i < 9; i++) {
          const geometry = this.geometry(new DodecahedronGeometry(0.045 + rnd() * 0.035, 0))
          const coal = new Mesh(geometry, coalsMaterial)
          const r = rnd() * 0.2
          const a = rnd() * Math.PI * 2
          coal.position.set(Math.cos(a) * r, 0.025, Math.sin(a) * r)
          coal.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3)
          coal.scale.y = 0.6
          this.add(coal, false)
        }
      } else if (kind === 'stones') {
        const count = 10
        for (let i = 0; i < count; i++) {
          const geometry = this.geometry(new DodecahedronGeometry(0.11 + rnd() * 0.04, 0))
          const rock = new Mesh(geometry, stone)
          const a = (i / count) * Math.PI * 2 + rnd() * 0.15
          rock.position.set(Math.cos(a) * 0.5, 0.05, Math.sin(a) * 0.5)
          rock.scale.set(1 + rnd() * 0.3, 0.55 + rnd() * 0.2, 0.9 + rnd() * 0.3)
          rock.rotation.set(rnd(), rnd() * 6, rnd())
          this.add(rock)
        }
      } else if (kind === 'torch') {
        // A stick below the flame, wrapped at the top.
        const stick = new Mesh(this.geometry(new CylinderGeometry(0.028, 0.022, 0.75, 8)), this.material(new MeshStandardMaterial({ color: '#5a3d26', roughness: 0.9 })))
        stick.position.y = -0.4
        this.add(stick)
        const wrap = new Mesh(this.geometry(new CylinderGeometry(0.045, 0.04, 0.12, 8)), this.material(new MeshStandardMaterial({ color: '#3a2a1e', roughness: 1, emissive: new Color('#ff5014'), emissiveIntensity: 0.25 })))
        wrap.position.y = -0.05
        this.add(wrap)
      } else if (kind === 'brazier') {
        const points = [new Vector2(0, -0.02), new Vector2(0.18, 0), new Vector2(0.3, 0.12), new Vector2(0.34, 0.2), new Vector2(0.32, 0.2)]
        const bowl = new Mesh(this.geometry(new LatheGeometry(points, 16)), this.material(new MeshStandardMaterial({ color: '#3b3a3a', metalness: 0.7, roughness: 0.5, side: 2 })))
        bowl.position.y = -0.12
        this.add(bowl)
        const leg = new Mesh(this.geometry(new CylinderGeometry(0.05, 0.12, 0.7, 10)), this.material(new MeshStandardMaterial({ color: '#2e2d2d', metalness: 0.6, roughness: 0.55 })))
        leg.position.y = -0.48
        this.add(leg)
      }
    }
    this.group.scale.setScalar(scale)
  }

  private geometry<G extends BufferGeometry>(g: G): G {
    this.geometries.push(g)
    return g
  }

  private material<M extends Material>(m: M): M {
    this.materials.push(m)
    return m
  }

  private add(mesh: Mesh, shadows = true): void {
    mesh.castShadow = shadows
    mesh.receiveShadow = true
    mesh.userData.effectProp = true
    this.group.add(mesh)
  }

  /** Coals glow with the fire's light level (0..1). */
  setGlow(level: number): void {
    if (this.coals) this.coals.emissiveIntensity = 0.5 + 1.6 * level
  }

  dispose(): void {
    this.group.removeFromParent()
    for (const g of this.geometries) g.dispose()
    for (const m of this.materials) m.dispose()
  }
}
