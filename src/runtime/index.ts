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
// The engine's 2D characters' movement and animation helpers (builtin/PlatformerCharacter, TopDownCharacter...).
export * from './character2d'
export type {
  ActionKind,
  AnimationBlendOptions,
  AnimationEvent,
  AnimationLayer,
  AnimationMask,
  AnimationPlayOptions,
  CharacterAnimator,
  CharacterState,
  ActionName,
  AmountAction,
  Behavior,
  BehaviorApi,
  BehaviorConfig,
  BehaviorContext,
  BehaviorHooks,
  Body,
  BodyKind,
  ButtonAction,
  Character,
  CharacterMoveOptions,
  CharacterOptions,
  Collider,
  ColliderShape,
  DirectionAction,
  Entity,
  EntitySpec,
  Events,
  Game,
  GamepadLayout,
  GameSetup,
  Input,
  InputDevice,
  Model,
  ModelPlayOptions,
  ParamSpecInput,
  ParamSpecs,
  ParamValue,
  Params,
  Physics,
  QueryOptions,
  RaycastHit,
  SceneMode,
  SpawnOptions,
  Sprite,
  SpriteBillboard,
  SpritePlayOptions,
  SpriteRig,
  Time,
} from './api'
export type { Terrain, TerrainHit, TerrainObject } from './terrain/api'
export type { EffectPlayer, Effects, SpawnedEffect, SpawnEffectOptions, WindSettings } from './effects/api'
export type { AmbienceChoice, FootstepOptions, Music, MusicOptions, PlaySoundOptions, SoundGroup, SoundInstance, SoundPlace, SoundPlayer, Sounds, Surface } from './sound/api'
export type { BehaviorInfo, ParamSpec } from '@shared/behavior'
export type { SkyControl } from './sky-control'
export type { Layer2DControl, Layers2D } from './layers-control'
export type { Sliders, SliderInfo, SliderValue } from './sliders'
