/**
 * What a person cannot reach by hand in the running game (Play in the editor
 * only): designs drawn by game code that no object accounts for, and UI
 * painted on a canvas or built as one block. The editor asks once
 * (`reach`), adds what the project's files say, and words it (shared/reach).
 *
 * Only what is really there counts, never how the code is written. Left out
 * on purpose, because code is the right place for them: effects, particles,
 * trails, projectiles and pools (few parts each), things that stand still
 * (a generated level), and makers whose things all differ (procedural).
 */
import { Box3, Object3D, Vector3, type Material, type Mesh, type Scene, type SkinnedMesh, type Sprite } from 'three'
import type { ReachFacts, ReachThing, ReachUi } from '@shared/reach'
import type { SpawnOrigin } from '@shared/play'
import { BehaviorInstance, type EntityImpl, type SceneWorld } from './world'
import { currentOwner } from './scope'
import { collectHudBoxes, type HudElement, type HudStyle } from './hud-boxes'

/** Drawn parts from which something is a design, not a bullet or a marker. */
const DESIGN_PARTS = 4
/** At most this many things made by code are followed. */
const MAX_FOLLOWED = 600
const MAX_PLACES = 300
/** Movement that counts (world units). */
const MOVED = 0.05
/** How long apart the two looks at what moves are. */
const LOOK_MS = 500
/** A text drawn at one spot of a canvas for this long is part of a HUD, not a floating number. */
const STAYS_MS = 700

interface Followed {
  object: Object3D
  origin: SpawnOrigin
  /** The object of the scene it was put on (null: straight into the scene). */
  on: EntityImpl | null
  first: Vector3 | null
  checks: number
}

const _v = new Vector3()

const skipped = (o: Object3D) => !!(o.userData.effectPart || o.userData.effectProp || o.userData.weatherPart || o.userData.gear || o.userData.crowd)
const seen = (material: Material | Material[]) => (Array.isArray(material) ? material : [material]).some((m) => m && m.visible !== false && !(m.transparent && m.opacity < 0.03))

/** What an object draws now: meshes shown under it (a skinned character counts as a design by itself). */
export function drawnParts(root: Object3D): number {
  let n = 0
  const visit = (o: Object3D) => {
    if (!o.visible || skipped(o) || (o !== root && o.userData.entityId !== undefined && !(o as Mesh).isMesh)) return
    const mesh = o as Mesh
    if ((mesh.isMesh || (o as Sprite).isSprite) && seen(mesh.material) && Math.abs(o.scale.x * o.scale.y * o.scale.z) > 1e-9) {
      n += (mesh as SkinnedMesh).isSkinnedMesh ? DESIGN_PARTS : 1
    }
    for (const child of o.children) visit(child)
  }
  visit(root)
  return n
}

/** The things inside something code put in the scene: itself, or what its holders hold (`enemies` with six enemies). */
export function thingsIn(root: Object3D, depth = 0): Object3D[] {
  if (depth > 3 || (root as Mesh).isMesh || !root.children.length || root.children.some((c) => (c as Mesh).isMesh)) return [root]
  const groups = root.children.filter((c) => !skipped(c))
  // One group inside another is one thing with a pivot.
  if (groups.length < 2 || root.position.lengthSq() > 1e-6) return [root]
  const boxes = groups.map((c) => new Box3().setFromObject(c)).filter((b) => !b.isEmpty())
  const touching = boxes.some((a, i) => boxes.some((b, k) => k > i && a.intersectsBox(b)))
  return touching ? [root] : groups.flatMap((c) => thingsIn(c, depth + 1))
}

/** How alike two designs are: the kinds of shape they are made of and how many. */
export function lookOf(root: Object3D): string {
  const kinds = new Map<string, number>()
  root.traverse((o) => {
    const mesh = o as Mesh
    if (mesh.isMesh && mesh.geometry) kinds.set(mesh.geometry.type, (kinds.get(mesh.geometry.type) ?? 0) + 1)
  })
  return [...kinds].sort().map(([k, n]) => `${k}${n}`).join()
}

/** Many things from one place in the code that all differ are generated: code is where they belong. */
export const generated = (looks: readonly string[]) => looks.length > 3 && new Set(looks).size > Math.max(3, looks.length / 2)

// --- text painted on canvases ---------------------------------------------------------------

interface Painted {
  /** Text by spot: when it was first and last drawn there. */
  spots: Map<string, { text: string; first: number; last: number }>
  calls: number
}
const painted = new WeakMap<object, Painted>()
let watchingText = false

/** Notes a text drawn on a canvas (cheap: a map entry per spot, at most 80). */
export function noteCanvasText(canvas: object, text: string, x: number, y: number, now: number): void {
  let p = painted.get(canvas)
  if (!p) painted.set(canvas, (p = { spots: new Map(), calls: 0 }))
  p.calls++
  const key = `${Math.round(x / 6)},${Math.round(y / 6)}`
  const spot = p.spots.get(key)
  if (spot) {
    // Drawn again after a pause: another text that happens to land there.
    if (now - spot.last > 1500) spot.first = now
    spot.last = now
    spot.text = text
    return
  }
  if (p.spots.size >= 80) p.spots.delete(p.spots.keys().next().value!)
  p.spots.set(key, { text, first: now, last: now })
}

/** The texts that stay on a canvas (a score, an ammo counter), not ones flying by. */
export function stayingTexts(canvas: object, now: number): string[] {
  const p = painted.get(canvas)
  if (!p) return []
  // Painted once and left there: every text on it stays.
  const once = p.calls <= 40
  return [...p.spots.values()].filter((s) => once || (now - s.last < 1000 && s.last - s.first >= STAYS_MS)).map((s) => s.text.replace(/\s+/g, ' ').trim()).filter(Boolean)
}

/** Words and values that stay on a canvas are a HUD; lone letters and numbers are a board, a card or a map. */
export const isHud = (texts: readonly string[]) => texts.filter((t) => t.length > 1).length >= 3 && texts.filter((t) => /\p{L}{2}/u.test(t)).length >= 2

/** How many pieces of a page stand for themselves: six or more of one size are a board, a grid or a hand of cards, which code deals. */
export function ownBoxes(boxes: readonly { width: number; height: number }[]): number {
  const alike = (a: { width: number; height: number }, b: { width: number; height: number }) => Math.abs(a.width - b.width) < 3 && Math.abs(a.height - b.height) < 3
  return boxes.filter((b) => boxes.filter((c) => alike(b, c)).length < 6).length
}

function watchCanvasText(): void {
  if (watchingText || typeof CanvasRenderingContext2D === 'undefined') return
  watchingText = true
  const proto = CanvasRenderingContext2D.prototype
  const fillText = proto.fillText
  proto.fillText = function (this: CanvasRenderingContext2D, text: string, x: number, y: number, ...rest: [number?]) {
    if (this.canvas instanceof HTMLCanvasElement) {
      const t = this.getTransform()
      noteCanvasText(this.canvas, String(text).slice(0, 40), t.a * x + t.c * y + t.e, t.b * x + t.d * y + t.f, performance.now())
    }
    return fillText.call(this, text, x, y, ...(rest as []))
  }
}

// --- the watch --------------------------------------------------------------------------------

export class ReachWatch {
  private followed: Followed[] = []
  private readonly fresh: Followed[] = []
  private readonly places: { file: string; at: [number, number, number] }[] = []
  private readonly restore: () => void

  constructor(
    private readonly scene: Scene,
    private readonly world: () => SceneWorld | null,
    private readonly ui: HTMLElement,
  ) {
    watchCanvasText()
    const add = Object3D.prototype.add
    const watch = this
    Object3D.prototype.add = function (this: Object3D, ...objects: Object3D[]) {
      if (this === watch.scene || this.userData.entityId !== undefined) watch.added(this, objects)
      return add.apply(this, objects)
    }
    this.restore = () => {
      Object3D.prototype.add = add
    }
  }

  dispose(): void {
    this.restore()
    this.followed = []
  }

  private added(to: Object3D, objects: readonly Object3D[]): void {
    const world = this.world()
    const owner = currentOwner()
    if (!world || !(owner instanceof BehaviorInstance) || !isProject(owner.behavior.info.source)) return
    if (this.followed.length >= MAX_FOLLOWED) this.followed = this.followed.filter((f) => f.object.parent).slice(-MAX_FOLLOWED / 2)
    const on = to === this.scene ? null : (world.getEntity(String(to.userData.entityId)) as EntityImpl | null)
    for (const object of objects) {
      if (!object?.isObject3D || object.userData.entityId !== undefined || skipped(object) || object === world.root) continue
      const entry: Followed = { object, origin: world.effectOrigin(''), on, first: null, checks: 0 }
      this.followed.push(entry)
      this.fresh.push(entry)
    }
  }

  /** An object game code made from a description in the code (not a copy of anything). */
  spawned(entity: EntityImpl): void {
    if (this.fresh.length > 200 || !byProject(entity.origin)) return
    this.fresh.push({ object: entity.object3D, origin: entity.origin!, on: null, first: null, checks: 0 })
  }

  /** Where new things stand once their code has placed them (two frames later). */
  frame(): void {
    for (let i = this.fresh.length - 1; i >= 0; i--) {
      const f = this.fresh[i]!
      if (++f.checks < 2) continue
      this.fresh.splice(i, 1)
      if (!f.object.parent) continue
      f.first = f.object.getWorldPosition(new Vector3())
      if (!f.on && this.places.length < MAX_PLACES) this.places.push({ file: f.origin.by!.source!, at: [round(f.first.x), round(f.first.y), round(f.first.z)] })
    }
  }

  /** Looks twice, half a second apart (what moves is only known then), and tells what was found. */
  async look(paused: boolean): Promise<ReachFacts> {
    const candidates = this.candidates()
    const before = candidates.map((c) => c.object.getWorldPosition(new Vector3()))
    if (!paused) await new Promise((resolve) => setTimeout(resolve, LOOK_MS))
    const groups = new Map<string, { thing: ReachThing; looks: string[] }>()
    candidates.forEach((c, i) => {
      if (!c.object.parent) return
      c.object.getWorldPosition(_v)
      const moves = _v.distanceTo(before[i]!) > MOVED || (!!c.first && _v.distanceTo(c.first) > MOVED * 4)
      if (!c.on && !moves) return
      const key = `${c.origin.by?.source}|${c.on?.id ?? ''}|${c.origin.stack ?? ''}`
      let g = groups.get(key)
      if (!g) groups.set(key, (g = { looks: [], thing: { origin: c.origin, count: 0, parts: 0, names: [], on: c.on ? { id: c.on.id, name: c.on.name, camera: !!c.on.camera } : null } }))
      g.looks.push(lookOf(c.object))
      g.thing.count++
      g.thing.parts = Math.max(g.thing.parts, c.parts)
      const name = c.object.name.trim()
      if (name && g.thing.names.length < 3 && !g.thing.names.includes(name)) g.thing.names.push(name)
    })
    return {
      things: [...groups.values()].filter((g) => !generated(g.looks)).map((g) => g.thing).sort((a, b) => b.count * b.parts - a.count * a.parts).slice(0, 12),
      ui: this.uiFound(),
      places: this.places,
    }
  }

  private candidates(): (Followed & { parts: number })[] {
    const world = this.world()
    if (!world) return []
    const out: (Followed & { parts: number })[] = []
    const consider = (f: Followed) => {
      const parts = drawnParts(f.object)
      if (parts >= DESIGN_PARTS) out.push({ ...f, parts })
    }
    this.followed = this.followed.filter((f) => f.object.parent)
    for (const f of this.followed) {
      if (f.on) {
        // Built under an object that shows nothing of its own, it IS that object: a person can click it.
        const e = f.on
        if (!e.destroyed && (e.camera || e.mesh || e.model || e.sprite)) consider(f)
        continue
      }
      const things = thingsIn(f.object)
      for (const object of things) consider(object === f.object ? f : { ...f, object, first: null })
    }
    for (const e of world.entities.values()) {
      // Described in code piece by piece: not a copy of a reusable object, a clone or a tile.
      if (!e.destroyed && e.parentEntity === null && byProject(e.origin) && !e.origin!.template && !e.origin!.clonedFrom && !e.origin!.tilemap) {
        const parts = drawnParts(e.object3D) + e.childEntities.reduce((n, c) => n + drawnParts(c.object3D), 0)
        if (parts >= DESIGN_PARTS && !e.model) out.push({ object: e.object3D, origin: e.origin!, on: null, first: null, checks: 0, parts })
      }
    }
    return out
  }

  private uiFound(): ReachUi[] {
    const view = this.ui.getBoundingClientRect()
    if (!(view.width > 0 && view.height > 0)) return []
    const out: ReachUi[] = []
    const now = performance.now()
    const world = this.world()
    const makerOf = (element: Element) => {
      const tagged = element.closest<HTMLElement>('[data-ui-owner]')
      const entity = tagged?.dataset.uiOwner ? (world?.getEntity(tagged.dataset.uiOwner) as EntityImpl | null) : null
      const behavior = entity?.instances.find((b) => b.name === tagged!.dataset.uiBehavior)
      const file = behavior?.behavior.info.source
      return { by: behavior?.name ?? null, file: isProject(file) ? file! : null, engine: !!file && !isProject(file) }
    }
    for (const canvas of document.querySelectorAll('canvas')) {
      const texts = stayingTexts(canvas, now)
      if (!isHud(texts) || !shown(canvas, view)) continue
      const maker = makerOf(canvas)
      if (!maker.engine) out.push({ kind: 'canvas', by: maker.by, file: maker.file, pieces: texts.length, texts: texts.slice(0, 4) })
    }
    for (const element of this.ui.querySelectorAll<HTMLElement>(':scope > [data-ui-owner]')) {
      const r = element.getBoundingClientRect()
      if (element.tagName === 'CANVAS' || element.querySelector('canvas') || r.width * r.height < view.width * view.height * 0.5 || !shown(element, view)) continue
      const maker = makerOf(element)
      if (!maker.file) continue
      const boxes = collectHudBoxes(element as unknown as HudElement, (e) => getComputedStyle(e as unknown as Element) as unknown as HudStyle)
      if (ownBoxes(boxes) >= 3) out.push({ kind: 'page', by: maker.by, file: maker.file, pieces: ownBoxes(boxes), texts: textsOf(element) })
    }
    return out.slice(0, 6)
  }
}

const round = (v: number) => Math.round(v * 100) / 100
const isProject = (source: string | undefined) => !!source && !source.startsWith('engine:')
const byProject = (origin: SpawnOrigin | null) => !!origin?.by && isProject(origin.by.source)

function shown(element: Element, view: DOMRect): boolean {
  const r = element.getBoundingClientRect()
  if (r.width < 4 || r.height < 4 || r.right < view.left || r.left > view.right || r.bottom < view.top || r.top > view.bottom) return false
  for (let e: Element | null = element; e; e = e.parentElement) {
    const s = getComputedStyle(e)
    if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < 0.05) return false
  }
  return true
}

function textsOf(element: Element): string[] {
  const out: string[] = []
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  while (out.length < 4 && walker.nextNode()) {
    const text = walker.currentNode.textContent?.trim()
    if (text) out.push(text.slice(0, 40))
  }
  return out
}
