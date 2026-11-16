/**
 * The editor viewport's splats: one runtime `SplatSystem` (the same drawing
 * code as Play) with one `SplatInstance` per object that has a `splat`
 * component. Files are read through the project's file URLs and decoded in a
 * worker (decoder.ts); the system's draw object is added to the viewport's
 * scene once.
 */
import { noteSplatFrame } from '@runtime/splats/lighting'
import type { Camera, Group, Object3D, Scene, WebGLRenderer } from 'three'
import { normalizeSplat, type SplatComponent } from '@shared/splat/component'
import { SplatSystem, type SplatInstance } from '@runtime/render/splats/system'
import { splatFrame } from '@runtime/render/splats/frame'
import type { WorldLook } from '@runtime/render/world/world-look'
import type { SplatQualityName } from '@runtime/render/splats/layout'
import { installSplatDecoder } from './decoder'

export interface EditorSplatsOptions {
  url(path: string): string
  onChange(): void
  warn?(message: string): void
}

/** Reads a project file through its URL (null when missing). */
export async function readProjectFile(url: string): Promise<Uint8Array | null> {
  try {
    const r = await fetch(url, { cache: 'no-store' })
    if (!r.ok) return null
    return new Uint8Array(await r.arrayBuffer())
  } catch {
    return null
  }
}

export class EditorSplats {
  readonly system: SplatSystem
  private readonly entries = new Map<string, { instance: SplatInstance; source: unknown }>()
  private readonly start = performance.now()

  constructor(private readonly options: EditorSplatsOptions) {
    installSplatDecoder()
    this.system = new SplatSystem({
      read: (path) => readProjectFile(options.url(path)),
      onChange: () => options.onChange(),
      warn: (m) => options.warn?.(m),
    })
  }

  get size(): number {
    return this.entries.size
  }

  /** Creates, updates or removes the splat of entity `id` (its group `group`). */
  apply(id: string, group: Group, component: unknown): void {
    const entry = this.entries.get(id)
    if (!component) {
      if (entry) this.remove(id)
      return
    }
    if (entry && entry.source === component) return
    const value = normalizeSplat(component)
    if (!value) {
      if (entry) this.remove(id)
      this.options.warn?.('A splat component needs a "file": the path of a .ply, .spz, .splat or .ksplat file in the project.')
      return
    }
    if (entry && entry.instance.owner === group) {
      entry.instance.apply(value)
      entry.source = component
      return
    }
    if (entry) this.remove(id)
    this.entries.set(id, { instance: this.system.add(group, value, id), source: component })
  }

  remove(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    entry.instance.dispose()
    this.entries.delete(id)
  }

  instance(id: string): SplatInstance | null {
    return this.entries.get(id)?.instance ?? null
  }

  component(id: string): SplatComponent | null {
    return this.entries.get(id)?.instance.settings ?? null
  }

  ids(): string[] {
    return [...this.entries.keys()]
  }

  /** Selection and hover outlines. Returns true when anything changed. */
  setHighlight(selected: ReadonlySet<string>, hovered: string | null): boolean {
    let changed = false
    for (const [id, { instance }] of this.entries) {
      const s = selected.has(id)
      const h = hovered === id
      if (instance.selected !== s || instance.hovered !== h) {
        instance.selected = s
        instance.hovered = h
        changed = true
      }
    }
    return changed
  }

  /** Adds the draw object to the scene (once) and prepares this frame's order. */
  prepare(scene: Scene, camera: Camera, renderer: WebGLRenderer, look: WorldLook | null, quality: SplatQualityName): void {
    if (this.system.object.parent !== scene) scene.add(this.system.object)
    if (!this.entries.size) {
      this.system.object.visible = false
      return
    }
    const frame = splatFrame(look, quality, (performance.now() - this.start) / 1000, renderer, camera)
    this.system.prepare(camera, frame)
    // Meshes in splats take the light the same way (runtime/splats/lighting.ts).
    noteSplatFrame(frame)
    if (this.system.animating) this.options.onChange()
  }

  fileChanged(path: string): void {
    this.system.fileChanged(path)
  }

  /** The object a splat belongs to, for code that walks parents. */
  owner(id: string): Object3D | null {
    return this.entries.get(id)?.instance.owner ?? null
  }

  dispose(): void {
    for (const id of [...this.entries.keys()]) this.remove(id)
    this.system.dispose()
  }
}
