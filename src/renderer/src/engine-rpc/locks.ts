/**
 * Locks for AI edits that change an object's own files rather than the scene
 * (a tilemap's tiles, a terrain's ground). Scene edits are checked by the
 * scene store itself (store/scene.ts); these handlers ask here first.
 */
import { describeProtected, entityProtection } from '@shared/scene-locks'
import { findEntity } from '@shared/scene-ops'
import { sceneStore } from '@/store/scene'
import { originOf } from './origin'

/** Throws when the AI (not the user) would change an object the user locked. `what` ends the message ("its tiles were not changed"). */
export function refuseLockedForAi(params: object, entityId: string, what: string): void {
  if (originOf(params) !== 'ai') return
  const doc = sceneStore.getState().doc
  const entity = doc ? findEntity(doc, entityId) : undefined
  if (!doc || !entity) return
  const protection = entityProtection(doc, entityId)
  if (!protection) return
  throw new Error(`Not done: ${describeProtected(entity.name, protection)} is protected, so ${what}. Ask the user to unlock it, or leave it alone.`)
}
