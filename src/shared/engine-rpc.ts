/**
 * Engine RPC: calls from the main process into the live editor (renderer).
 *
 * This is how agent tools act on what the user is looking at. Calls go
 * through the same command path as the user's own edits, so everything an
 * agent does to the scene appears instantly and can be undone.
 */
import type { EntityPatch, EntityPreset } from './scene-ops'
import type { Entity, Environment, Transform } from './scene'

/** Compact view of an entity for listings. */
export interface EntitySummary {
  id: string
  name: string
  parent: string | null
  enabled: boolean
  /** Component keys present on the entity. */
  components: string[]
  position: [number, number, number]
}

export interface EngineRpcMethods {
  /** Overview of the open scene. */
  'scene.describe': {
    params: Record<string, never>
    result: {
      path: string | null
      name: string
      environment: Environment
      entityCount: number
      entities: EntitySummary[]
      selection: string[]
    }
  }
  'scene.getEntities': {
    params: { ids: string[] }
    result: { entities: Entity[]; missing: string[] }
  }
  'scene.createEntity': {
    params: {
      preset: EntityPreset
      name?: string
      parent?: string | null
      transform?: Partial<Transform>
      /** Merged over the preset's components; null removes a key. */
      components?: Record<string, unknown | null>
      select?: boolean
    }
    result: { entity: Entity }
  }
  'scene.updateEntity': {
    params: { id: string; patch: EntityPatch; parent?: string | null }
    result: { entity: Entity }
  }
  'scene.deleteEntities': {
    params: { ids: string[] }
    result: { deleted: string[] }
  }
  'scene.setEnvironment': {
    params: { environment: Partial<Environment> }
    result: { environment: Environment }
  }
  'editor.select': {
    params: { ids: string[]; focus?: boolean }
    result: { selection: string[] }
  }
  /** Screenshot of the scene viewport as the user currently sees it. */
  'viewport.capture': {
    params: { maxSize?: number }
    result: { mimeType: 'image/png' | 'image/jpeg'; base64: string; width: number; height: number }
  }
}

export type EngineRpcMethod = keyof EngineRpcMethods
export type EngineRpcParams<M extends EngineRpcMethod> = EngineRpcMethods[M]['params']
export type EngineRpcResult<M extends EngineRpcMethod> = EngineRpcMethods[M]['result']

export interface EngineRpcRequest {
  id: number
  method: EngineRpcMethod
  params: unknown
}

export type EngineRpcResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string }
