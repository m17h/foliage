/**
 * The editor viewport's terrains: one `TerrainView` (the same drawing code
 * as the game) per entity with a `terrain` component, fed from the terrain
 * store, so brush strokes and agent edits show up as they happen.
 */
import type { Camera, Group, Object3D, WebGLRenderer } from 'three'
import type { TerrainComponent } from '@shared/terrain/format'
import type { ModelAssets } from '@runtime/render/models'
import { TerrainView } from '@runtime/terrain/view'
import type { TerrainDoc } from '@shared/terrain/format'
import type { TerrainData } from '@shared/terrain/data'

/** An open terrain as the views need it. */
export interface OpenTerrainLike {
  path: string
  doc: TerrainDoc
  data: TerrainData
}

/**
 * Where terrains come from (the editor's terrain store). Injected, so the
 * viewport's scene sync does not load the store (and the bridge) itself.
 */
export interface TerrainSource {
  open(path: string): Promise<OpenTerrainLike | null>
  get(path: string): OpenTerrainLike | null
  /** Calls `fn` when any terrain's description changed or a terrain was reloaded. */
  subscribe(fn: () => void): () => void
  /** Calls `fn` with project files that changed (materials, images, models used by terrains). */
  subscribeFiles?(fn: (path: string) => void): () => void
}

interface Entry {
  view: TerrainView
  file: string
  terrain: OpenTerrainLike | null
  component: TerrainComponent
  /** Its file was asked for and is not there. */
  missing?: boolean
}

/** Marks a terrain's root object (outlines and framing leave terrains out). */
export const TERRAIN_PART = 'terrainPart'

/** True for objects drawn by a terrain (ground, water, scattered things). */
export function isTerrainPart(object: Object3D | null): boolean {
  for (let o = object; o; o = o.parent) if (o.userData[TERRAIN_PART]) return true
  return false
}

export class EditorTerrains {
  private readonly entries = new Map<string, Entry>()
  private readonly unsubscribe: () => void

  constructor(
    private readonly options: { url(path: string): string; models: ModelAssets; onChange(): void; source: TerrainSource | null },
  ) {
    const a = options.source?.subscribe(() => this.refresh()) ?? (() => {})
    const b = options.source?.subscribeFiles?.((path) => {
      for (const entry of this.entries.values()) entry.view.reloadFile(path)
    }) ?? (() => {})
    this.unsubscribe = () => {
      a()
      b()
    }
  }

  /** Shows (or updates, or removes) the terrain of an entity. */
  apply(id: string, group: Group, component: TerrainComponent | undefined): void {
    const entry = this.entries.get(id)
    const source = this.options.source
    if (!component || !component.file || !source) {
      if (entry) this.remove(id)
      return
    }
    if (entry && entry.file === component.file) {
      entry.component = component
      entry.view.setShadows(component.castShadow, component.receiveShadow)
      return
    }
    if (entry) this.remove(id)
    const view = this.makeView(id, component)
    group.add(view.object)
    const next: Entry = { view, file: component.file, terrain: null, component }
    this.entries.set(id, next)
    void source.open(component.file).then((terrain) => {
      if (!terrain) next.missing = true
      if (this.entries.get(id) !== next || !terrain) return
      next.terrain = terrain
      view.setTerrain(terrain.doc, terrain.data)
      view.object.userData[TERRAIN_PART] = true
      view.ground.userData.entityId = id
      this.options.onChange()
    })
  }

  /** Terrains shown, and how many are there (or never will be). */
  loadProgress(): { done: number; total: number } {
    let done = 0
    for (const e of this.entries.values()) if (e.terrain || e.missing) done++
    return { done, total: this.entries.size }
  }

  /** An empty view (nothing drawn until a terrain is set) for an entity. */
  private makeView(id: string, component: TerrainComponent): TerrainView {
    const view = new TerrainView({ url: this.options.url, models: this.options.models, onChange: () => this.options.onChange() })
    view.ground.userData.entityId = id
    view.object.userData[TERRAIN_PART] = true
    view.setShadows(component.castShadow, component.receiveShadow)
    return view
  }

  /** The terrain's file is gone: draw nothing (an empty view in its place), never the last picture of it. */
  private clear(id: string, entry: Entry): void {
    const group = entry.view.object.parent
    entry.view.dispose()
    entry.view = this.makeView(id, entry.component)
    group?.add(entry.view.object)
    this.options.onChange()
  }

  /** A terrain store change (description, a reloaded or closed terrain): show it. */
  private refresh(): void {
    const source = this.options.source
    if (!source) return
    for (const [id, entry] of this.entries) {
      const terrain = source.get(entry.file)
      if (!terrain) {
        // Closed: reloaded from scratch (size changed on disk) or its file was removed. Open it again.
        if (entry.terrain) {
          entry.terrain = null
          void source.open(entry.file).then((t) => {
            if (this.entries.get(id) !== entry) return
            // The file is gone: stop showing it (the scene may keep the object until it is removed too).
            if (!t) return this.clear(id, entry)
            entry.terrain = t
            entry.view.setTerrain(t.doc, t.data)
            this.options.onChange()
          }, () => {
            if (this.entries.get(id) === entry) this.clear(id, entry)
          })
        }
        continue
      }
      if (terrain !== entry.terrain || terrain.doc !== entry.view.terrainDoc) {
        entry.terrain = terrain
        entry.view.setTerrain(terrain.doc, terrain.data)
        entry.view.object.userData[TERRAIN_PART] = true
      }
    }
    this.options.onChange()
  }

  remove(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    entry.view.dispose()
    this.entries.delete(id)
  }

  view(id: string): TerrainView | null {
    return this.entries.get(id)?.view ?? null
  }

  file(id: string): string | null {
    return this.entries.get(id)?.file ?? null
  }

  get size(): number {
    return this.entries.size
  }

  ids(): string[] {
    return [...this.entries.keys()]
  }

  /** Picks levels of detail for the camera and uploads changes. Call right before rendering. */
  prepare(camera: Camera, renderer: WebGLRenderer): void {
    for (const entry of this.entries.values()) if (entry.view.object.parent?.visible !== false) entry.view.prepare(camera, renderer)
  }

  dispose(): void {
    this.unsubscribe()
    for (const entry of this.entries.values()) entry.view.dispose()
    this.entries.clear()
  }
}
