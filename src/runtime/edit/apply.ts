/**
 * Live edits from the editor reach the running game: transforms, components,
 * objects added and removed, and a whole batch after a reload from disk. The
 * scene file as the editor had it (`known`, from the running scene and every
 * edit since) tells what changed in a batch, and which parent the editor's
 * values are relative to when the game hung an object somewhere else.
 *
 * The world does the work (SceneWorld.setTransform / setComponents /
 * addEntities / removeEntities); parts that only show the next time the game
 * starts are reported with `edit-applied {later}`. Unknown ids are skipped:
 * the object may be gone from the game (destroyed while playing).
 */
import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three'
import { copyOfEntity } from '@shared/objects/format'
import type { HostMessage } from '@shared/play'
import { EntitySchema, type Entity as SceneEntity, type SceneDoc, type Vec3 } from '@shared/scene'
import type { EditContext } from '../edit-link'
import type { EntityImpl } from '../world'

type SetTransform = Extract<HostMessage, { type: 'set-transform' }>
type SetComponents = Extract<HostMessage, { type: 'set-components' }>

const _m = new Matrix4()
const _docParent = new Matrix4()
const _holder = new Matrix4()
const _p = new Vector3()
const _q = new Quaternion()
const _s = new Vector3()
const _e = new Euler()

const isVec3 = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n))
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

export class LiveEdits {
  /** The scene file as the editor has it, by object id (for the running scene). */
  private readonly known = new Map<string, SceneEntity>()
  private knownScene: string | null = null

  constructor(private readonly ctx: EditContext) {}

  /** A new scene started: what was known is of the old one. */
  reset(): void {
    this.known.clear()
    this.knownScene = null
  }

  private ensureKnown(): void {
    const path = this.ctx.scenePath()
    if (this.knownScene === path) return
    this.known.clear()
    this.knownScene = path
    for (const e of this.ctx.sceneDoc()?.entities ?? []) this.known.set(e.id, e)
  }

  /** The parent the scene file gives an object (undefined: not known). */
  sceneParentOf(id: string): string | null | undefined {
    this.ensureKnown()
    return this.known.get(id)?.parent
  }

  /** An object was moved, turned or sized in the editor. */
  setTransform(message: SetTransform): void {
    this.ensureKnown()
    const id = message.entityId
    const doc = this.known.get(id)
    const docParentBefore = doc ? doc.parent : undefined
    const docParent = message.parent !== undefined ? message.parent : docParentBefore
    this.remember(id, (e) => {
      if (message.parent !== undefined) e.parent = message.parent
      if (isVec3(message.position)) e.transform.position = [...message.position]
      if (isVec3(message.rotation)) e.transform.rotation = [...message.rotation]
      if (isVec3(message.scale)) e.transform.scale = [...message.scale]
    })
    const entity = this.live(id)
    if (!entity) return
    const world = this.ctx.world
    // Hung from another object in the editor, where the game had kept it as the file said: the game follows.
    const gameParent = entity.parentEntity?.id ?? null
    if (message.parent !== undefined && docParentBefore !== undefined && message.parent !== docParentBefore && gameParent === docParentBefore) {
      const target = message.parent === null ? null : this.live(message.parent)
      if (message.parent === null || target) {
        try {
          world.reparent(entity, target, false)
        } catch (error) {
          this.ctx.warn(`"${entity.name}" could not be moved under its new parent while playing: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
    const position = isVec3(message.position) ? new Vector3(...message.position) : undefined
    const quaternion = isVec3(message.rotation) ? new Quaternion().setFromEuler(_e.set(...(message.rotation.map((d) => MathUtils.degToRad(d)) as Vec3), 'XYZ')) : undefined
    const scale = isVec3(message.scale) ? new Vector3(...message.scale) : undefined
    if (!position && !quaternion && !scale) {
      world.setTransform(entity, {}, message.final !== false)
      this.ctx.requestRender()
      return
    }
    let later: string[]
    const nowParent = entity.parentEntity?.id ?? null
    const docParentObject = docParent === undefined || docParent === nowParent ? undefined : docParent === null ? null : this.live(docParent)
    if (docParentObject !== undefined && (docParent === null || docParentObject)) {
      // The values are relative to the scene file's parent, but the game hangs it elsewhere: through the world.
      if (docParentObject) docParentObject.object3D.updateWorldMatrix(true, false)
      const docParentWorld = docParentObject ? _docParent.copy(docParentObject.object3D.matrixWorld) : _docParent.identity()
      entity.object3D.updateWorldMatrix(true, false)
      // Its pose relative to the file's parent now, with the channels the editor changed.
      _m.copy(docParentWorld).invert().multiply(entity.object3D.matrixWorld).decompose(_p, _q, _s)
      if (position) _p.copy(position)
      if (quaternion) _q.copy(quaternion)
      if (scale) _s.copy(scale)
      _m.compose(_p, _q, _s).premultiply(docParentWorld)
      const holder = entity.object3D.parent
      if (holder && !holder.userData.identityRoot) _m.premultiply(_holder.copy(holder.matrixWorld).invert())
      _m.decompose(_p, _q, _s)
      later = world.setTransform(entity, { position: _p.clone(), quaternion: _q.clone(), scale: _s.clone() }, message.final !== false).later
    } else {
      later = world.setTransform(entity, { position, quaternion, scale }, message.final !== false).later
    }
    // A behavior that kept its start could not start again from here: it does the next time the game starts.
    if (later.length) this.ctx.post({ type: 'edit-applied', entityId: id, later })
    this.ctx.requestRender()
  }

  /** An object's components (name, enabled, layer) changed in the editor. Returns what shows only next time. */
  setComponents(message: SetComponents): string[] {
    this.ensureKnown()
    const id = message.entityId
    const components = message.components && typeof message.components === 'object' ? message.components : {}
    const doc = this.known.get(id)
    const previous = doc ? Object.fromEntries(Object.keys(components).map((k) => [k, (doc.components as Record<string, unknown>)[k]])) : null
    this.remember(id, (e) => {
      const c = e.components as Record<string, unknown>
      for (const [key, value] of Object.entries(components)) {
        if (value === null || value === undefined) delete c[key]
        else c[key] = clone(value)
      }
      if (typeof message.name === 'string') e.name = message.name
      if (typeof message.enabled === 'boolean') e.enabled = message.enabled
      if (message.layer !== undefined) {
        if (typeof message.layer === 'string' && message.layer) e.layer = message.layer
        else delete e.layer
      }
    })
    const entity = this.live(id)
    if (!entity) return []
    const extra: { name?: string; enabled?: boolean; layer?: string | null } = {}
    if (typeof message.name === 'string') extra.name = message.name
    if (typeof message.enabled === 'boolean') extra.enabled = message.enabled
    if (message.layer !== undefined) extra.layer = typeof message.layer === 'string' ? message.layer : null
    const { later } = this.ctx.world.setComponents(entity, components, previous, extra)
    if (later.length) this.ctx.post({ type: 'edit-applied', entityId: id, later })
    this.ctx.requestRender()
    return later
  }

  /** Objects added in the editor: made in the game (copies of reusable objects expanded, their images loaded first). */
  async addEntities(list: readonly unknown[]): Promise<void> {
    this.ensureKnown()
    const entities: SceneEntity[] = []
    for (const raw of list.slice(0, 5000)) {
      const parsed = EntitySchema.safeParse(raw)
      if (parsed.success) entities.push(parsed.data)
    }
    if (!entities.length) return
    for (const e of entities) this.known.set(e.id, clone(e))
    const made = await this.expanded(entities)
    const fresh = made.filter((e) => !this.ctx.world.getEntity(e.id))
    if (!fresh.length) return
    // Sprites show (and `auto` colliders fit them) from the start, as when the scene loads.
    await this.ctx.world.preload({ entities: fresh } as SceneDoc).catch(() => undefined)
    this.ctx.world.addEntities(fresh)
    this.ctx.requestRender()
  }

  /** Objects removed in the editor (with what hangs from them). */
  removeEntities(ids: readonly unknown[]): void {
    this.ensureKnown()
    const valid = ids.filter((id): id is string => typeof id === 'string' && !!id).slice(0, 5000)
    const gone = new Set(valid)
    // What hangs from them in the file goes too.
    let grew = true
    while (grew) {
      grew = false
      for (const e of this.known.values()) if (e.parent !== null && gone.has(e.parent) && !gone.has(e.id)) {
        gone.add(e.id)
        grew = true
      }
    }
    for (const id of gone) this.known.delete(id)
    this.ctx.world.removeEntities(valid)
    this.ctx.requestRender()
  }

  /** Many objects as the scene file has them now (a reload from disk): only what differs from before is applied. */
  async setEntities(list: readonly unknown[], removed: readonly unknown[] | undefined): Promise<void> {
    this.ensureKnown()
    const toAdd: SceneEntity[] = []
    for (const raw of list.slice(0, 20000)) {
      const parsed = EntitySchema.safeParse(raw)
      if (!parsed.success) continue
      const next = parsed.data
      const before = this.known.get(next.id)
      if (!this.ctx.world.getEntity(next.id)) {
        toAdd.push(next)
        continue
      }
      const t = next.transform
      const bt = before?.transform
      const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b)
      const move: SetTransform = { type: 'set-transform', entityId: next.id, final: true }
      if (!bt || differs(bt.position, t.position)) move.position = t.position
      if (!bt || differs(bt.rotation, t.rotation)) move.rotation = t.rotation
      if (!bt || differs(bt.scale, t.scale)) move.scale = t.scale
      if (!before || before.parent !== next.parent) move.parent = next.parent
      if (move.position || move.rotation || move.scale || move.parent !== undefined) this.setTransform(move)
      const components: Record<string, unknown> = {}
      const was = (before?.components ?? {}) as Record<string, unknown>
      const now = next.components as Record<string, unknown>
      for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
        if (!before || differs(was[key], now[key])) components[key] = now[key] ?? null
      }
      const change: SetComponents = { type: 'set-components', entityId: next.id, components }
      if (!before || before.name !== next.name) change.name = next.name
      if (!before || before.enabled !== next.enabled) change.enabled = next.enabled
      if (!before || before.layer !== next.layer) change.layer = next.layer ?? null
      if (Object.keys(components).length || change.name !== undefined || change.enabled !== undefined || change.layer !== undefined) this.setComponents(change)
    }
    if (toAdd.length) await this.addEntities(toAdd)
    if (removed?.length) this.removeEntities(removed)
  }

  /** Copies of reusable objects as their root and parts (the editor may send them already expanded). */
  private async expanded(entities: SceneEntity[]): Promise<SceneEntity[]> {
    const ids = entities.map((e) => e.id)
    const unexpanded = entities.filter((e) => copyOfEntity(e) && !ids.some((id) => id.startsWith(`${e.id}/`)))
    if (!unexpanded.length) return entities
    const doc = this.ctx.sceneDoc()
    const base = { ...(doc ?? ({} as SceneDoc)), entities: unexpanded } as SceneDoc
    let parts: SceneEntity[] = unexpanded
    try {
      parts = (await this.ctx.objects.expandScene(base)).entities
    } catch (error) {
      this.ctx.warn(`A copy of a reusable object could not be made while playing: ${error instanceof Error ? error.message : String(error)}`)
    }
    const set = new Set(unexpanded)
    return [...entities.filter((e) => !set.has(e)), ...parts]
  }

  /** A live object of the game, or null (unknown, or destroyed while playing). */
  private live(id: string): EntityImpl | null {
    const entity = this.ctx.world.getEntity(id)
    return entity && !entity.destroyed ? entity : null
  }

  /** Keeps the editor's version of an object up to date (made from the game's object when not known yet). */
  private remember(id: string, change: (entity: SceneEntity) => void): void {
    let entity = this.known.get(id)
    if (!entity) {
      const live = this.live(id)
      if (!live) return
      const o = live.object3D
      _e.setFromQuaternion(o.quaternion, 'XYZ')
      const transform = { position: o.position.toArray(), rotation: [_e.x, _e.y, _e.z].map((r) => MathUtils.radToDeg(r)), scale: o.scale.toArray() }
      entity = EntitySchema.parse({ id, name: live.name, parent: live.parentEntity?.id ?? null, enabled: live.enabled, transform, components: {} })
    } else entity = clone(entity)
    change(entity)
    this.known.set(id, entity)
  }
}
