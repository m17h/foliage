/**
 * Public API of the engine runtime. Project game code imports it as "engine":
 *
 *   import { defineBehavior } from 'engine'
 *   import * as THREE from 'three'
 *
 * At runtime angles are in RADIANS and vectors are THREE.Vector3 (scene files
 * use degrees and arrays). Units: meters, seconds, kilograms. Y is up, -Z is
 * forward.
 */
export { defineBehavior, defineGame } from './behaviors'
export type {
  Behavior,
  BehaviorApi,
  BehaviorConfig,
  BehaviorContext,
  BehaviorHooks,
  Body,
  BodyKind,
  Character,
  CharacterOptions,
  Collider,
  ColliderShape,
  Entity,
  EntitySpec,
  Events,
  Game,
  GameSetup,
  Input,
  ParamSpecInput,
  ParamSpecs,
  ParamValue,
  Params,
  Physics,
  QueryOptions,
  RaycastHit,
  SpawnOptions,
  Time,
} from './api'
export type { BehaviorInfo, ParamSpec } from '@shared/behavior'
