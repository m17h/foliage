/**
 * The editor viewport's tilemaps: one `TilemapView` (the same drawing code
 * as the game) per entity with a `tilemap` component, fed from the tilemap
 * store, so painting and AI edits show as they happen.
 */
import type { Camera, Group } from 'three'
import type { TilemapComponent, TilemapDoc } from '@shared/tilemap/format'
import { TilemapData } from '@shared/tilemap/data'
import { TilemapView } from '@runtime/tilemap/view'
import type { SwayField } from '@runtime/sway'
import { TERRAIN_PART } from '@/terrain/terrain-views'
import { projectFileUrl } from '@/lib/project-files'

/** Project files as bytes (outside tilesets). */
export async function readProjectBytes(path: string): Promise<Uint8Array | null> {
  try {
    const r = await fetch(projectFileUrl(path), { cache: 'no-store' })
    return r.ok ? new Uint8Array(await r.arrayBuffer()) : null
  } catch {
    return null
  }
}

export interface OpenTilemapLike {
  path: string
  doc: TilemapDoc
  data: TilemapData
}

export interface TilemapSource {
  open(path: string): Promise<OpenTilemapLike | null>
  get(path: string): OpenTilemapLike | null
  subscribe(fn: () => void): () => void
}

interface Entry {
  view: TilemapView
  file: string
  map: OpenTilemapLike | null
  doc: TilemapDoc | null
  /** What the view was last given (the description changes in place, so compare a copy). */
  sig: string
  /** Its file was asked for and is not there. */
  missing?: boolean
}

export class EditorTilemaps {
  private readonly entries = new Map<string, Entry>()
  private readonly unsubscribe: () => void
  private readonly timer: ReturnType<typeof setInterval>
  private readonly started = performance.now()

  constructor(private readonly options: { onChange(): void; source: TilemapSource | null }) {
    this.unsubscribe = options.source?.subscribe(() => this.refresh()) ?? (() => {})
    // Water, torches and grass keep moving in the editor (a few redraws a second, only while some are in view);
    // color cycles redraw when their colors step (render/color-cycle.ts).
    let lastAnimated = 0
    this.timer = setInterval(() => {
      const now = performance.now()
      const time = (now - this.started) / 1000
      let redraw = false
      for (const e of this.entries.values()) {
        if (e.view.object.parent?.visible === false) continue
        if (e.view.animating && now - lastAnimated >= 120) redraw = true
        if (e.view.cyclingColors && e.view.stepCycles(time)) redraw = true
      }
      if (!redraw) return
      lastAnimated = now
      this.options.onChange()
    }, 1000 / 30)
  }

  apply(id: string, group: Group, component: TilemapComponent | undefined): void {
    const entry = this.entries.get(id)
    const source = this.options.source
    if (!component?.file || !source) {
      if (entry) this.remove(id)
      return
    }
    if (entry && entry.file === component.file) return
    if (entry) this.remove(id)
    const view = new TilemapView({ onChange: () => this.options.onChange(), read: readProjectBytes })
    view.object.userData.entityId = id
    // Like terrains: never outlined as a whole, never grabbed by a box selection.
    view.object.userData[TERRAIN_PART] = true
    group.add(view.object)
    const next: Entry = { view, file: component.file, map: null, doc: null, sig: '' }
    this.entries.set(id, next)
    void source.open(component.file).then((map) => {
      if (this.entries.get(id) !== next) return
      if (map) this.show(next, map)
      else next.missing = true
    }, () => { next.missing = true })
  }

  private show(entry: Entry, map: OpenTilemapLike): void {
    entry.map = map
    entry.doc = map.doc
    entry.sig = docSignature(map.doc)
    entry.view.setMap(map.doc, map.data)
    this.options.onChange()
  }

  private refresh(): void {
    const source = this.options.source
    if (!source) return
    for (const entry of this.entries.values()) {
      const map = source.get(entry.file)
      if (!map) {
        if (entry.map) {
          entry.map = null
          const doc = entry.doc
          void source.open(entry.file).then((m) => {
            if (m) this.show(entry, m)
            else if (doc && !entry.map) {
              // The file is gone (deleted, or an undo of Claude's changes took it away): show nothing.
              entry.view.setMap(doc, TilemapData.forDoc(doc))
              this.options.onChange()
            }
          })
        }
        continue
      }
      // Only its water settings changed (a slider being dragged): the water follows, the tiles stay.
      if (map === entry.map && entry.doc && map.doc !== entry.doc && onlyWaterChanged(entry.doc, map.doc)) {
        entry.doc = map.doc
        entry.view.setWaterDoc(map.doc)
        continue
      }
      // A new map object, or its description changed (terrains added, layers shown or hidden).
      if (map !== entry.map || map.doc !== entry.doc || docSignature(map.doc) !== entry.sig) this.show(entry, map)
    }
  }

  view(id: string): TilemapView | null {
    return this.entries.get(id)?.view ?? null
  }

  file(id: string): string | null {
    return this.entries.get(id)?.file ?? null
  }

  /** The map shown for an object (description and cells), once loaded. */
  loaded(id: string): OpenTilemapLike | null {
    return this.entries.get(id)?.map ?? null
  }

  ids(): string[] {
    return [...this.entries.keys()]
  }

  /** Maps shown, and how many have their tiles (or never will). */
  loadProgress(): { done: number; total: number } {
    let done = 0
    for (const e of this.entries.values()) if (e.missing || (e.map && !e.view.loadingPictures)) done++
    return { done, total: this.entries.size }
  }

  get size(): number {
    return this.entries.size
  }

  remove(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    entry.view.dispose()
    this.entries.delete(id)
  }

  /** Wind, movers and time for the plants of maps with `sway` (the editor's "Play effects"). */
  setSwayField(field: SwayField): void {
    for (const e of this.entries.values()) e.view.swayField = field
  }

  /** Some map shown has plants that move with the wind. */
  hasSway(): boolean {
    for (const e of this.entries.values()) if (e.doc?.sway && e.view.object.parent?.visible !== false) return true
    return false
  }

  prepare(camera: Camera): void {
    const time = (performance.now() - this.started) / 1000
    for (const e of this.entries.values()) if (e.view.object.parent?.visible !== false) e.view.prepare(camera, time)
  }

  dispose(): void {
    clearInterval(this.timer)
    this.unsubscribe()
    for (const e of this.entries.values()) e.view.dispose()
    this.entries.clear()
  }
}

/** The parts of a description that change how chunks draw. */
/** Two descriptions that differ only in their `water` settings. */
function onlyWaterChanged(a: TilemapDoc, b: TilemapDoc): boolean {
  const { water: _a, ...restA } = a
  const { water: _b, ...restB } = b
  return JSON.stringify(restA) === JSON.stringify(restB)
}

function docSignature(doc: TilemapDoc): string {
  return `${JSON.stringify(doc.layers)}|${JSON.stringify(doc.terrains)}|${JSON.stringify(doc.tiles ?? null)}|${doc.look}|${doc.seed}`
}
