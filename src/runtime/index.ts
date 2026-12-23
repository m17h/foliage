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
// The same three.js as `import * as THREE from 'three'`, for code that asks the engine for it.
export * as THREE from 'three'
// The engine's 2D characters' movement and animation helpers (builtin/PlatformerCharacter, TopDownCharacter...).
export * from './character2d'
// The gameplay kit: health, damage, teams, fighting, the enemy brain, path finding, inventory, links, HUD (builtin/Health, Enemy, Pickup...).
export * from './gameplay'
// Scene transitions from a behavior's "Scene change" settings (builtin/GameRules).
export { sceneChangeTransition, type SceneChangeParams } from './transition/rules'
// Cameras that keep their view inside something, while a picture of the game is taken at another size (builtin/FollowCamera2D).
export type { DrawFrame, DrawRect } from './own-draw'
export { homeViewOf } from './picture'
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
  EditChange,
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
  ListItemInput,
  ParamSpecs,
  ParamValue,
  Params,
  PathApi,
  PathClosest,
  Physics,
  QueryOptions,
  RaycastHit,
  SaveData,
  GameSettings,
  SettingsControl,
  SettingsRebind,
  VolumeGroup,
  SceneLoadOptions,
  ScreenTransition,
  TransitionMoment,
  TransitionName,
  TransitionOptions,
  SceneMode,
  SpawnOptions,
  Sprite,
  SpriteBillboard,
  SpritePlayOptions,
  SpriteDissolveSettings,
  SpriteSwaySettings,
  BreakApartOptions,
  SpriteRig,
  Time,
} from './api'
export type { Terrain, TerrainHit, TerrainObject } from './terrain/api'
export type { Tilemap, TileInfo, MapPlace, FindSpotOptions as TilemapSpotOptions, PathOptions as TilemapPathOptions } from './tilemap/api'
export type { Water, WaterBodyApi, WaterLook, SplashOptions as WaterSplashOptions } from './water/api'
export type { EffectPlayer, Effects, SpawnedEffect, SpawnEffectOptions, WindSettings } from './effects/api'
export type { AmbienceChoice, FootstepOptions, Music, MusicOptions, PlaySoundOptions, SoundGroup, SoundInstance, SoundPlace, SoundPlayer, Sounds, Surface } from './sound/api'
export type { BehaviorInfo, ParamSpec } from '@shared/behavior'
export type { SkyControl } from './sky-control'
export type { Layer2DControl, Layers2D } from './layers-control'
export type { Sliders, SliderInfo, SliderValue } from './sliders'
export type { DataChange, DataFieldInfo, DataRow, DataTableInfo, GameData, GameDataTables, Inventories, InventoryEvent, InventoryPlace, ItemInventory, ItemRef, ItemStack, RowOf } from './data/types'
// Tweens (game.tween, chain, parallel) and the easing curves they use.
export type { Ease, EaseFunction, EaseName, Tween, TweenGroupOptions, TweenNumber, TweenOptions, TweenProps, TweenStep, TweenStopAt, TweenTo } from './tween-api'
export type { SequencePlayer, SequencePlayOptions, SequenceStopAt } from './sequence-api'
export { ease, EASE_NAMES } from '@shared/tween/ease'

// --- UI documents (game.screens; ui/<name>.ui.json) -------------------------------------------------
export type { ScreenEvent, ScreenNode, ScreenOpenOptions, Screens, ScreenStyleFields, ScreenWidgetContext, ScreenWidgetNode, ScreenWidgetRender } from './ui-doc/api'
export type { UiAction, UiDoc, UiNode, UiNodeType, UiPlace } from '@shared/ui-doc/format'
// GameRules' cards as documents (builtin/GameRules.ts).
export { openRulesScreen, setScreenRules } from './ui-doc/screens'
export type { ScreenRules } from './ui-doc/read'
