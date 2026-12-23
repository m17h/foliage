/**
 * Changing the paused game from the editor (BUILD-PLAN 4g; design in
 * docs/design/2026-12-08-pause-edit.md). Loaded by the running game when the
 * editor first sends an edit message, in Play in the editor only: the
 * generated bundle entry of Play builds passes `loadEditHost`, exported games
 * never reference this code.
 *
 * The game page picks (UI first, then the world), outlines what is hovered
 * and selected, draws from the editor's "Look around" camera when asked,
 * reports the camera it draws with (`edit-view`) and where objects are
 * (`poses`), and applies the editor's live edits (apply.ts). The editor owns
 * input, handles, undo and saving.
 */
import type { EditCamera, EditHover, HostMessage, UiHit, UiRef } from '@shared/play'
import { EDIT_POSES_MAX, PICK_MAX, UI_NODE_BOXES_MAX } from '@shared/play'
import type { AnyCamera, EditContext, EditHostApi } from '../edit-link'
import { EditCameras, editCameraOf } from './camera'
import { LiveEdits } from './apply'
import { EditOutlines } from './outline'
import { hitId, kindOf, pickHitOf, pickWorld, type WorldHit } from './pick'
import { effectDisplayName } from '@shared/effects/refs'
import { poseOf } from './pose'
import { domPickEnv, findUi, pickUi, sameRef, uiRectOf, type UiElementLike, type UiPickEnv } from './ui-pick'

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
const ids = (list: unknown, max: number): string[] => (Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 400).slice(0, max) : [])

/** How far (px) a click may miss something thin when there is only the sky or the ground right under it. */
const NEAR_PX = [4, 8, 12]

export class EditHost implements EditHostApi {
  /** Editing is on (the game is paused in the editor): hover, outlines and view reports. */
  private editing = false
  private locked = new Set<string>()
  private selected = new Set<string>()
  private hovered: string | null = null
  private uiRef: UiRef | null = null
  private uiRectKey = ''
  /** The editor's Look around camera (null: the game's own). */
  private freeCamera: EditCamera | null = null
  private readonly cameras = new EditCameras()
  private readonly outlines: EditOutlines
  private readonly edits: LiveEdits
  private uiEnv: UiPickEnv | null
  /** The last `edit-view` sent (a new one goes when it changes). */
  private viewKey = ''
  /** Edits that wait for something (objects being added) keep their order. */
  private chain: Promise<void> = Promise.resolve()
  private disposed = false

  constructor(private readonly ctx: EditContext) {
    this.outlines = new EditOutlines(ctx)
    this.edits = new LiveEdits(ctx)
    this.uiEnv = typeof document !== 'undefined' && ctx.ui && typeof (ctx.ui as Partial<HTMLElement>).getBoundingClientRect === 'function'
      ? domPickEnv(ctx.ui, (id) => ctx.world.getEntity(id)?.name ?? null)
      : null
    // A behavior that ignored a hand move was started again where the object was put: the editor notes it (and tells Claude).
    ctx.world.onSnapBack = (entity, behavior, source, restarted) =>
      ctx.post({ type: 'snapped-back', entityId: entity.id, entityName: entity.name, behavior, ...(source ? { source } : {}), restarted })
  }

  /** For tests: picks the game's UI through a stand-in page. */
  setUiEnv(env: UiPickEnv | null): void {
    this.uiEnv = env
  }

  get isEditing(): boolean {
    return this.editing
  }

  handle(message: HostMessage): void {
    if (this.disposed) return
    // Live edits keep their order behind ones that wait (objects being made); the rest answers at once.
    switch (message.type) {
      case 'set-transform':
      case 'set-components':
      case 'add-entities':
      case 'remove-entities':
      case 'set-entities':
        this.chain = this.chain.then(() => this.applyEdit(message)).catch((error) => this.ctx.warn(`A change from the editor could not be shown while playing: ${error instanceof Error ? error.message : String(error)}`))
        return
    }
    try {
      this.handleNow(message)
    } catch (error) {
      this.ctx.warn(`The editor's request (${message.type}) failed in the game: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private handleNow(message: HostMessage): void {
    switch (message.type) {
      case 'edit':
        this.setEditing(message.on === true, message.locked)
        break
      case 'pick': {
        if (!finite(message.requestId)) return
        const max = Math.min(PICK_MAX, Math.max(1, finite(message.max) ? Math.floor(message.max) : PICK_MAX))
        const at = finite(message.x) && finite(message.y) ? { x: message.x, y: message.y } : null
        const ui = at && message.ui !== false ? this.pickUiAt(at.x, at.y) : null
        const found = at ? this.pickAt(at.x, at.y, max) : []
        // Nothing but the sky or the ground right there: something thin a few pixels away is what was meant (a hook, a rope).
        const near = at && (!ui || ui.veil) && found.every((h) => h.backdrop) ? this.pickNear(at.x, at.y) : null
        const hits = [...(near ? [near] : []), ...found].map((hit) => pickHitOf(hit, this.ctx.world, hit.entity ? this.edits.sceneParentOf(hit.entity.id) : undefined))
        this.ctx.post({ type: 'pick', requestId: message.requestId, ui, hits })
        break
      }
      case 'edit-hover':
        this.hover(message.at)
        break
      case 'edit-highlight': {
        this.selected = new Set(ids(message.selected, 5000))
        const ref = message.ui && typeof message.ui === 'object' ? message.ui : null
        if (!ref || !this.uiRef || !sameRef(ref, this.uiRef)) this.uiRectKey = ''
        this.uiRef = ref
        this.reportUiRect()
        this.ctx.requestRender()
        break
      }
      case 'edit-camera':
        this.freeCamera = message.camera && typeof message.camera === 'object' ? message.camera : null
        this.useCamera()
        break
      case 'edit-poses': {
        if (!finite(message.requestId)) return
        this.ctx.post({ type: 'poses', requestId: message.requestId, poses: this.poses(ids(message.ids, EDIT_POSES_MAX)) })
        break
      }
      case 'edit-ui-boxes': {
        if (!finite(message.requestId) || typeof message.doc !== 'string') return
        const root = this.ctx.ui as unknown as UiElementLike & { querySelectorAll?(selector: string): ArrayLike<unknown> }
        const boxes = ids(message.nodes, UI_NODE_BOXES_MAX).map((node) => {
          const element = findUi(root, { doc: message.doc, node })
          return { node, rect: element ? uiRectOf(root, element) : null }
        })
        this.ctx.post({ type: 'ui-node-boxes', requestId: message.requestId, boxes })
        break
      }
    }
  }

  private async applyEdit(message: HostMessage): Promise<void> {
    if (this.disposed) return
    switch (message.type) {
      case 'set-transform':
        if (typeof message.entityId === 'string') this.edits.setTransform(message)
        break
      case 'set-components':
        if (typeof message.entityId === 'string') this.edits.setComponents(message)
        break
      case 'add-entities':
        if (Array.isArray(message.entities)) await this.edits.addEntities(message.entities)
        this.reportAdded(message.entities)
        break
      case 'remove-entities':
        if (Array.isArray(message.ids)) this.edits.removeEntities(message.ids)
        break
      case 'set-entities':
        if (Array.isArray(message.entities)) await this.edits.setEntities(message.entities, Array.isArray(message.removed) ? message.removed : undefined)
        this.reportAdded(message.entities)
        break
    }
    // The paused game shows every change at once.
    this.ctx.requestRender()
  }

  /**
   * Where selected objects that were just made are. They appear once their art has loaded, which can be
   * after the editor asked (a duplicate with new files, art dropped in): it was told "not in the game" then.
   */
  private reportAdded(entities: unknown): void {
    if (!this.editing || this.disposed || !Array.isArray(entities)) return
    const made = entities.map((e: { id?: unknown } | null) => e?.id).filter((id): id is string => typeof id === 'string' && this.selected.has(id)).slice(0, EDIT_POSES_MAX)
    if (made.length) this.ctx.post({ type: 'poses', requestId: null, poses: this.poses(made) })
  }

  /** Waits for the live edits sent so far (tests). */
  settled(): Promise<void> {
    return this.chain
  }

  // --- editing on and off ------------------------------------------------------------------------

  private setEditing(on: boolean, locked: unknown): void {
    this.locked = new Set(ids(locked, 20000))
    if (on === this.editing) {
      if (on && this.hovered && this.locked.has(this.hovered)) this.setHovered(null)
      return
    }
    this.editing = on
    if (on) {
      // Animated models are picked in the pose they paused in.
      this.ctx.world.root.traverse((object) => {
        const skinned = object as unknown as { isSkinnedMesh?: boolean; boundingSphere: unknown; boundingBox: unknown }
        if (skinned.isSkinnedMesh) {
          skinned.boundingSphere = null
          skinned.boundingBox = null
        }
      })
      this.viewKey = ''
    } else {
      this.hovered = null
      this.uiRef = null
      this.uiRectKey = ''
      this.freeCamera = null
      this.ctx.setEditCamera(null)
    }
    this.ctx.requestRender()
  }

  // --- picking and hover -------------------------------------------------------------------------

  /** The camera the game draws with now: the editor's when looking around, else the game's. */
  private camera(): AnyCamera {
    return this.freeCamera ? this.cameras.build(this.freeCamera, this.aspect()) : this.ctx.gameCamera()
  }

  private aspect(): number {
    const { width, height } = this.ctx.view
    return width > 0 && height > 0 ? width / height : 1
  }

  private pickAt(x: number, y: number, max: number): WorldHit[] {
    const { width, height } = this.ctx.view
    if (!(width > 0) || !(height > 0)) return []
    const ndcX = (x / width) * 2 - 1
    const ndcY = -(y / height) * 2 + 1
    return pickWorld(this.ctx.world, this.camera(), ndcX, ndcY, { max, locked: this.locked, flat2d: this.ctx.view.look?.flat2d ?? null, backdrops: true, viewHeight: height })
  }

  /** The nearest thing within a few pixels of a point where only backdrops are (the smallest circle that meets one, what most of it meets). */
  private pickNear(x: number, y: number): WorldHit | null {
    for (const radius of NEAR_PX) {
      const seen = new Map<string, { hit: WorldHit; times: number }>()
      for (let i = 0; i < 8; i++) {
        const hit = this.pickAt(x + Math.cos((i * Math.PI) / 4) * radius, y + Math.sin((i * Math.PI) / 4) * radius, 1)[0]
        if (!hit || hit.backdrop) continue
        const key = hitId(hit)
        const known = seen.get(key)
        if (known) known.times++
        else seen.set(key, { hit, times: 1 })
      }
      if (seen.size) return [...seen.values()].sort((a, b) => b.times - a.times || a.hit.distance - b.hit.distance)[0]!.hit
    }
    return null
  }

  private pickUiAt(x: number, y: number): UiHit | null {
    if (!this.uiEnv) return null
    const hit = pickUi(this.uiEnv, x, y)
    // A UI piece made by a locked object is passed over like the object.
    if (hit?.owner && this.locked.has(hit.owner)) return null
    return hit
  }

  private hover(at: { x: number; y: number } | null): void {
    if (!this.editing) return
    const point = at && finite(at.x) && finite(at.y) ? { x: at.x, y: at.y } : null
    const ui = point ? this.pickUiAt(point.x, point.y) : null
    let top = point && (!ui || ui.veil) ? (this.pickAt(point.x, point.y, 1)[0] ?? null) : null
    if (point && (!ui || ui.veil) && (!top || top.backdrop)) top = this.pickNear(point.x, point.y) ?? top
    // A soft shade is not in the way of what is behind it.
    const shownUi = ui?.veil && top && !top.backdrop ? null : ui
    if (shownUi) top = null
    // A backdrop (the sky, the ground) is not outlined: a click goes through it (Alt+click selects it).
    // (An effect code spawned has no object to outline; its pill still says what it is.)
    this.setHovered(top?.entity && !top.backdrop ? top.entity.id : null)
    const what = top ? (top.entity ? { id: top.entity.id, name: top.entity.name, kind: kindOf(top.entity), inScene: top.entity.origin === null } : { id: hitId(top), name: top.effect?.name?.trim() || effectDisplayName(top.effect?.ref ?? ''), kind: 'Effect', inScene: false }) : null
    const hit: EditHover | null = top && what ? { ...what, ...(top.backdrop ? { backdrop: true } : {}), ...(top.backdropWhy ? { backdropWhy: top.backdropWhy } : {}) } : null
    this.ctx.post({ type: 'edit-hovered', at: point, hit, ui: shownUi })
  }

  private setHovered(id: string | null): void {
    if (id === this.hovered) return
    this.hovered = id
    this.ctx.requestRender()
  }

  // --- cameras and reports -----------------------------------------------------------------------

  private useCamera(): void {
    this.ctx.setEditCamera(this.freeCamera ? this.cameras.build(this.freeCamera, this.aspect()) : null)
    this.ctx.requestRender()
  }

  afterRender(camera: AnyCamera): void {
    if (!this.editing || this.disposed) return
    this.outlines.render(camera, this.selected, this.hovered)
    this.reportView(camera)
  }

  /** Sends `edit-view` when the camera or the view's size changed since the last one. */
  private reportView(camera: AnyCamera): void {
    if (this.ctx.picturing?.()) return
    const state = editCameraOf(camera)
    const size = { width: Math.round(this.ctx.view.width), height: Math.round(this.ctx.view.height) }
    const flat = this.ctx.sceneMode() === '2d'
    const free = this.freeCamera !== null
    const key = JSON.stringify([state, size, flat, free])
    if (key === this.viewKey) return
    this.viewKey = key
    this.ctx.post({ type: 'edit-view', camera: state, size, flat, free })
  }

  frame(): void {
    if (this.editing && this.uiRef) this.reportUiRect()
  }

  /** Sends `edit-ui-rect` when the selected UI piece's box changed (it moved, resized, appeared or went). */
  private reportUiRect(): void {
    const ref = this.uiRef
    if (!ref || !this.editing || this.ctx.picturing?.()) return
    const root = this.ctx.ui as unknown as UiElementLike & { querySelectorAll?(selector: string): ArrayLike<unknown> }
    const element = findUi(root, ref)
    const rect = element ? uiRectOf(root, element) : null
    const key = JSON.stringify(rect)
    if (key === this.uiRectKey) return
    this.uiRectKey = key
    this.ctx.post({ type: 'edit-ui-rect', ui: ref, rect })
  }

  private poses(list: readonly string[]): { id: string; pose: ReturnType<typeof poseOf> | null }[] {
    return list.map((id) => {
      const entity = this.ctx.world.getEntity(id)
      return { id, pose: entity && !entity.destroyed ? poseOf(entity, this.ctx.world, this.edits.sceneParentOf(id)) : null }
    })
  }

  sceneStarted(): void {
    this.edits.reset()
    this.hovered = null
    this.uiRectKey = ''
    this.viewKey = ''
    this.ctx.requestRender()
  }

  resized(): void {
    if (this.freeCamera) this.useCamera()
    this.uiRectKey = ''
    this.ctx.requestRender()
  }

  stepped(): void {
    if (!this.editing) return
    // The handles follow what moved in the step.
    this.viewKey = ''
    this.ctx.requestRender()
    if (this.selected.size) this.ctx.post({ type: 'poses', requestId: null, poses: this.poses([...this.selected].slice(0, EDIT_POSES_MAX)) })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.editing = false
    this.ctx.world.onSnapBack = null
    this.outlines.dispose()
    this.ctx.setEditCamera(null)
  }
}

export { createPlayHands } from './hands'

/** Made by the running game on the first edit message (runtime/edit-link.ts). */
export function createEditHost(context: EditContext): EditHost {
  return new EditHost(context)
}
