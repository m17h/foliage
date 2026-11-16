/**
 * The runtime's side of an object's splat in Play: the `SplatInstance` drawn
 * by the scene's `SplatSystem`, and `entity.splat` (./api.ts) for game code.
 */
import { Box3, type Object3D } from 'three'
import { normalizeSplat, type SplatComponent } from '@shared/splat/component'
import type { SplatPlayer, Vec3Like } from './api'
import type { SplatInstance, SplatSystem } from './system'

const _box = new Box3()
const toArray = (v: Vec3Like): [number, number, number] => (Array.isArray(v) ? [v[0], v[1], v[2]] : [v.x, v.y, v.z])

export class SplatImpl implements SplatPlayer {
  readonly instance: SplatInstance
  private component: SplatComponent

  constructor(
    private readonly system: SplatSystem,
    owner: Object3D,
    component: unknown,
    entityId: string,
    private readonly clock: () => number,
    warn: (message: string) => void,
  ) {
    const value = normalizeSplat(component)
    if (!value) warn('This object\'s splat component needs a "file": the path of a .ply, .spz, .splat or .ksplat file in the project.')
    this.component = value ?? normalizeSplat({ file: 'missing.spz', opacity: 0 })!
    this.instance = system.add(owner, this.component, entityId)
  }

  private set(patch: Partial<SplatComponent>): void {
    this.component = { ...this.component, ...patch }
    this.instance.apply(this.component)
  }

  get loaded(): boolean {
    const s = this.instance.cloud?.state
    return s === 'ready' || s === 'coarse'
  }

  get ready(): Promise<void> {
    return new Promise((resolve, reject) => {
      const check = () => {
        const cloud = this.instance.cloud
        if (!cloud) return reject(new Error('This splat was removed.'))
        if (cloud.state === 'ready' || cloud.state === 'coarse') return resolve()
        if (cloud.state === 'error') return reject(new Error(cloud.error ?? 'The splat could not be loaded.'))
        setTimeout(check, 50)
      }
      check()
    })
  }

  get visible(): boolean {
    return this.instance.visible
  }
  set visible(v: boolean) {
    this.instance.visible = !!v
    this.system.changed(true)
  }

  get opacity(): number {
    return this.component.opacity * this.instance.currentFade(this.clock())
  }
  set opacity(v: number) {
    this.instance.fadeTo_(1, 0, this.clock())
    this.set({ opacity: clamp(v, 0, 1) })
  }

  get brightness(): number {
    return this.component.brightness
  }
  set brightness(v: number) {
    this.set({ brightness: clamp(v, 0, 8) })
  }

  get tint(): string {
    return this.component.tint
  }
  set tint(v: string) {
    if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) this.set({ tint: v })
  }

  get saturation(): number {
    return this.component.saturation
  }
  set saturation(v: number) {
    this.set({ saturation: clamp(v, 0, 3) })
  }

  get followMood(): boolean {
    return this.component.followMood
  }
  set followMood(v: boolean) {
    this.set({ followMood: !!v })
  }

  get file(): string {
    return this.component.file
  }
  set file(v: string) {
    if (typeof v === 'string' && v) this.set({ file: v })
  }

  fadeTo(opacity: number, seconds = 0.6): Promise<void> {
    this.instance.fadeTo_(clamp(opacity, 0, 1), seconds, this.clock())
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, seconds) * 1000))
  }
  fadeIn(seconds = 0.6): Promise<void> {
    return this.fadeTo(1, seconds)
  }
  fadeOut(seconds = 0.6): Promise<void> {
    return this.fadeTo(0, seconds)
  }

  dissolve(amount: number): void {
    this.instance.effect = { kind: 'dissolve', amount: clamp(amount, 0, 1) }
    this.system.changed()
  }
  reveal(center: Vec3Like, radius: number): void {
    this.instance.effect = { kind: 'reveal', center: toArray(center), radius: Math.max(0.01, radius) }
    this.system.changed()
  }
  wind(strength: number): void {
    this.instance.effect = { kind: 'wind', strength: clamp(strength, 0, 2) }
    this.system.changed()
  }
  clearEffect(): void {
    this.instance.effect = { kind: 'none' }
    this.system.changed()
  }

  bounds(): { min: [number, number, number]; max: [number, number, number] } | null {
    const b = this.instance.worldBounds(_box)
    return b ? { min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z] } : null
  }

  get count(): number {
    return this.instance.cloud?.data?.originalCount ?? 0
  }

  /** The scene's component changed (editor live edits while playing). */
  applyComponent(component: unknown): void {
    const value = normalizeSplat(component)
    if (value) this.set(value)
  }

  dispose(): void {
    this.instance.dispose()
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo
}
