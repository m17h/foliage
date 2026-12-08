/**
 * The live side of the document-diff bridge (design §1.6): turns each change
 * of the open scene into messages for the running game (entity-changes.ts),
 * with three things a plain diff cannot know:
 *
 * - during a drag (a scene gesture), moves are coalesced per object and sent
 *   once per animation frame (`final: false`); when the drag ends, a `final`
 *   move of every channel it touched follows, so bodies wake and colliders
 *   settle once;
 * - undoing a step made on the paused game sends where the object was in the
 *   game before that step (undo-memory.ts), not the file's old value;
 * - every move sent also updates the known pose of the object, so the
 *   handles follow without waiting for the game to answer.
 */
import type { HostMessage } from '@shared/play'
import type { SceneDoc, Vec3 } from '@shared/scene'
import { entityChanges, mergeTransform, type SetTransform } from '../entity-changes'
import { rememberedChannels, type LocalPose } from './undo-memory'

type Channels = { position?: true; rotation?: true; scale?: true }

export interface BridgeHost {
  post(message: HostMessage): void
  /** A move was sent (the pose cache follows it). */
  moved?(change: SetTransform): void
  /** Schedules `run` once before the next frame (tests pass a manual scheduler). */
  schedule?(run: () => void): () => void
}

const defaultSchedule = (run: () => void): (() => void) => {
  if (typeof requestAnimationFrame === 'function') {
    const id = requestAnimationFrame(run)
    return () => cancelAnimationFrame(id)
  }
  const id = setTimeout(run, 16)
  return () => clearTimeout(id)
}

export class LiveBridge {
  private readonly queue = new Map<string, SetTransform>()
  private cancelFlush: (() => void) | null = null
  private readonly touched = new Map<string, Channels>()
  private overrides: ReadonlyMap<string, LocalPose> | null = null

  constructor(private readonly host: BridgeHost) {}

  /** The scene changed (`gesture`: a drag goes on now; `wasGesture`: one went on before this change). */
  sceneChanged(before: SceneDoc, after: SceneDoc, gesture: boolean, wasGesture: boolean): void {
    const overrides = this.overrides
    this.overrides = null
    const messages = before.entities === after.entities ? [] : entityChanges(before, after, { final: !gesture })
    for (const message of messages) {
      if (message.type !== 'set-transform') {
        this.flush()
        this.host.post(message)
        continue
      }
      const change = overrides ? rememberedChannels(message, overrides.get(message.entityId)) : message
      this.host.moved?.(change)
      if (gesture) {
        const touched = this.touched.get(change.entityId) ?? {}
        if (change.position) touched.position = true
        if (change.rotation) touched.rotation = true
        if (change.scale) touched.scale = true
        this.touched.set(change.entityId, touched)
        const queued = this.queue.get(change.entityId)
        this.queue.set(change.entityId, queued ? mergeTransform(queued, change) : change)
        this.cancelFlush ??= (this.host.schedule ?? defaultSchedule)(() => {
          this.cancelFlush = null
          this.flush()
        })
      } else {
        this.flush()
        this.host.post(change)
      }
    }
    if (wasGesture && !gesture) this.endGesture(after)
  }

  /** Sends the moves waiting for the next frame. */
  flush(): void {
    this.cancelFlush?.()
    this.cancelFlush = null
    if (!this.queue.size) return
    const queued = [...this.queue.values()]
    this.queue.clear()
    for (const change of queued) this.host.post(change)
  }

  /** The drag ended: the touched channels once more, `final`, as the scene has them now. */
  private endGesture(after: SceneDoc): void {
    this.flush()
    if (!this.touched.size) return
    const byId = new Map(after.entities.map((e) => [e.id, e]))
    for (const [id, channels] of this.touched) {
      const entity = byId.get(id)
      if (!entity) continue
      const change: SetTransform = { type: 'set-transform', entityId: id, final: true }
      if (channels.position) change.position = [...entity.transform.position] as Vec3
      if (channels.rotation) change.rotation = [...entity.transform.rotation] as Vec3
      if (channels.scale) change.scale = [...entity.transform.scale] as Vec3
      this.host.post(change)
    }
    this.touched.clear()
  }

  /** The next change is the undo of a step made on the paused game: these poses go instead of the file's values. */
  undoing(poses: ReadonlyMap<string, LocalPose> | undefined): void {
    this.overrides = poses ?? null
  }

  /** Play stopped or the scene went: nothing more is sent. */
  reset(): void {
    this.cancelFlush?.()
    this.cancelFlush = null
    this.queue.clear()
    this.touched.clear()
    this.overrides = null
  }
}
