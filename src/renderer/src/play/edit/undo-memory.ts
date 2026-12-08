/**
 * Undo while the game is paused (design §1.9). Undoing a drag made on the
 * paused game puts the object back where it was *in the game* before the
 * drag, not at the start the scene file had: a crate that fell over and was
 * then moved goes back to lying where it fell, as the person saw it.
 *
 * The handles record the pose before each step they make (relative to the
 * scene file's parent, the channels the step changed); the bridge asks this
 * memory when a step is undone. Redo needs nothing: the step's values are the
 * pose after the drag. Cleared when Play stops.
 */
import type { Vec3 } from '@shared/scene'

export interface LocalPose {
  position?: Vec3
  rotation?: Vec3
  scale?: Vec3
}

export class UndoMemory {
  private readonly steps = new Map<number, Map<string, LocalPose>>()
  /** Most steps remembered (the scene keeps 200). */
  constructor(private readonly limit = 200) {}

  /** The poses before step `stepId` (a `HistoryEntry.id`), by object id. */
  record(stepId: number, poses: ReadonlyMap<string, LocalPose>): void {
    if (!poses.size) return
    this.steps.delete(stepId)
    this.steps.set(stepId, new Map(poses))
    while (this.steps.size > this.limit) this.steps.delete(this.steps.keys().next().value as number)
  }

  /** What to send instead of the file's values when `stepId` is undone (undefined: nothing remembered). */
  before(stepId: number): ReadonlyMap<string, LocalPose> | undefined {
    return this.steps.get(stepId)
  }

  clear(): void {
    this.steps.clear()
  }

  get size(): number {
    return this.steps.size
  }
}

/**
 * A transform change with the remembered channels in place of the file's (only channels the
 * change sends; the others are left as they are in the game).
 */
export function rememberedChannels<T extends { position?: Vec3; rotation?: Vec3; scale?: Vec3 }>(change: T, pose: LocalPose | undefined): T {
  if (!pose) return change
  const out = { ...change }
  if (out.position && pose.position) out.position = [...pose.position] as Vec3
  if (out.rotation && pose.rotation) out.rotation = [...pose.rotation] as Vec3
  if (out.scale && pose.scale) out.scale = [...pose.scale] as Vec3
  return out
}
