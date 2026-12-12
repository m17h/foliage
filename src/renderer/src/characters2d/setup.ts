/**
 * `set_up_character` for a sprite (2D): the object becomes one of the
 * engine's 2D characters in one call (kinematic body, Collision fitted to
 * its art, PlatformerCharacter / TopDownCharacter / Patroller, the "player"
 * tag, FollowCamera2D on the scene's camera), and `clips` choose which
 * animation plays when (the behavior's play… settings). Reports what plays
 * in each situation, picked by the art's animation names.
 */
import { KIND_BEHAVIOR_2D, type CharacterSetupParams, type CharacterSetupResult } from '@shared/animator/rpc'
import { NONE_CHOICE, planAnimations, SITUATIONS_2D, type Situation2D } from '@shared/character2d/animations'
import { builtinSpriteSheet, isBuiltinSprite } from '@shared/character2d/placeholder'
import { builtinCharacterCollider } from '@shared/character2d/collider'
import { isRigPath } from '@shared/rig/format'
import { BodyComponentSchema, ColliderComponentSchema, type Entity } from '@shared/scene'
import { composeForEditor } from '@/lib/rig-source'
import { customizeBehavior } from '@/panels/animator/customize'
import { fileVersion, readSheet } from '@/panels/sprites/sprite-assets'
import { sceneStore } from '@/store/scene'
import { fitColliderToArt } from './art'
import { tilemapPlayerStart, withMapCameraBounds } from '@/tilemap/actions'
import { cameraOnPlayer } from './camera'
import { kindForGravity, playerStartFor, switchCharacterKind } from './playable'
import { newBehaviorSettings } from '@shared/gameplay/kit-defaults'
import { gameRulesEntity, gameRulesLine } from '@shared/gameplay/game-rules'

/** The situations each 2D behavior animates (its play… settings). */
export const BEHAVIOR_SITUATIONS: Record<string, readonly Situation2D[]> = {
  PlatformerCharacter: ['idle', 'walk', 'run', 'jump', 'fall', 'land', 'climb', 'wallSlide', 'dash', 'hurt', 'attack', 'shoot', 'block'],
  TopDownCharacter: ['idle', 'walk', 'run', 'attack', 'shoot', 'block', 'dash', 'interact', 'hurt', 'die'],
  Patroller: ['idle', 'walk', 'run', 'hurt', 'die'],
  Enemy: ['idle', 'walk', 'run', 'attack', 'shoot', 'hurt', 'die'],
  Companion: ['idle', 'walk', 'run'],
}

/** Words the AI may use for a situation (the 3D animator's names included). */
const ALIASES: Record<string, Situation2D> = { hit: 'hurt', death: 'die', sprint: 'run', wall: 'wallSlide', wallslide: 'wallSlide', roll: 'dash', dodge: 'dash', slash: 'attack', swing: 'attack', cast: 'shoot', fire: 'shoot', guard: 'block', use: 'interact' }

export const playParam = (s: Situation2D) => `play${s.charAt(0).toUpperCase()}${s.slice(1)}`

/** The animation names of a sprite's art and its own facing directions. */
export async function artAnimations(image: string): Promise<{ names: string[]; directions: string[] }> {
  const of = (sheet: { animations: Record<string, unknown>; directions?: string[]; mirror?: Record<string, string> }) => ({
    names: Object.keys(sheet.animations),
    directions: [...new Set([...(sheet.directions ?? []), ...Object.keys(sheet.mirror ?? {})])],
  })
  if (isBuiltinSprite(image)) return of(builtinSpriteSheet(image)!.sheet)
  if (isRigPath(image)) return of((await composeForEditor(image, fileVersion(image))).sheet)
  if (image.toLowerCase().endsWith('.sprite.json')) {
    const read = await readSheet(image)
    return read.ok ? of(read.sheet) : { names: [], directions: [] }
  }
  return { names: [], directions: [] }
}

export async function setUpCharacter2D(p: CharacterSetupParams, entity: Entity): Promise<CharacterSetupResult> {
  const started = performance.now()
  const store = sceneStore.getState()
  const doc = store.doc!
  const image = entity.components.sprite?.image ?? ''
  if (p.as === 'third-person' || p.as === 'first-person') throw new Error(`"${entity.name}" is a sprite (2D): make it "platformer", "top-down" or "npc" (a patrolling enemy); ${p.as} is for 3D models.`)
  const kind = p.as ?? kindForGravity(doc.gravity)
  const behavior = kind === 'none' ? null : KIND_BEHAVIOR_2D[kind]
  const warnings: string[] = []
  const changed: string[] = []
  if ((kind === 'platformer' || kind === 'top-down') && kindForGravity(doc.gravity) !== kind)
    warnings.push(kind === 'top-down' ? 'The scene gravity pulls down: the camera and enemies treat it as a side view. For top-down set the scene gravity to [0, 0, 0] (or editor_command add:playable-character switches both).' : 'Nothing falls in this scene (gravity [0, 0, 0]): the platformer falls by its own gravity, but enemies and the camera treat it as seen from above. Set gravity [0, -9.81, 0].')

  // The animation choices: situation -> animation name ("" none).
  const params: Record<string, unknown> = { ...(p.params ?? {}) }
  const situations = BEHAVIOR_SITUATIONS[behavior ?? 'PlatformerCharacter']!
  for (const [key, value] of Object.entries(p.clips ?? {})) {
    const s = (SITUATIONS_2D as readonly string[]).includes(key) ? (key as Situation2D) : ALIASES[key.toLowerCase()]
    if (!s || !situations.includes(s)) {
      warnings.push(`"${key}" is not a situation of ${behavior ?? 'a 2D character'} (${situations.join(', ')}).`)
      continue
    }
    params[playParam(s)] = value === '' ? NONE_CHOICE : value
  }

  const art = await artAnimations(image)
  if (!image) warnings.push(`${entity.name} has no art yet: give its sprite an image, a sprite sheet, a layered character or "builtin:sprout".`)
  // A collider it already has (set by hand) stays; built-in art gets its own size (2D kit: the kit item's), other art one fitted to it.
  let fitted: { shape: string; size: [number, number, number]; offset: [number, number, number]; kit: boolean } | null = null
  if (!entity.components.collider && isBuiltinSprite(image)) {
    const c = builtinCharacterCollider(image)
    fitted = { shape: c.shape, size: c.size, offset: c.offset, kit: c.from === 'kit' }
  } else if (!entity.components.collider && image) {
    const f = await fitColliderToArt(image)
    if (f) fitted = { shape: 'capsule', size: f.size, offset: f.offset, kit: false }
  }

  let cameraId: string | null = null
  if (behavior) {
    const player = kind !== 'npc'
    const camera = player && p.camera !== false ? doc.entities.find((e) => e.components.camera && e.id !== entity.id) ?? null : null
    cameraId = camera?.id ?? null
    // The player's hearts on screen (the gameplay kit's HUD rides on the camera), unless the scene has a HUD already.
    const hud = !!camera && !doc.entities.some((e) => (e.components.behaviors as Record<string, unknown> | undefined)?.Hud)
    // A finished game's loop with the player: Game rules beside the HUD (lives, a goal, win and game-over screens), unless the scene has them.
    const rules = !!camera && !gameRulesEntity(doc)
    // A player made after the tile map and never placed stands on the map's start, not in its middle.
    const had = (entity.components.behaviors as Record<string, unknown> | undefined) ?? {}
    const start = player ? playerStartFor(entity.transform.position, !!(had.PlatformerCharacter || had.TopDownCharacter), tilemapPlayerStart()) : null
    // The camera starts at the player (where FollowCamera2D puts it on the first frame), inside the map.
    const following = (camera?.components.behaviors as Record<string, Record<string, unknown>> | undefined)?.FollowCamera2D?.target === entity.id
    let cameraMoved: [number, number] | null = null
    store.commit(`Agent: make ${entity.name} a ${kind} character`, (d) => { const made = cameraOnPlayer(withMapCameraBounds({
      ...d,
      entities: d.entities.map((e) => {
        if (e.id === entity.id) {
          let next = e
          // Switching platformer <-> top-down keeps its settings.
          const behaviors0 = (next.components.behaviors as Record<string, Record<string, unknown>> | undefined) ?? {}
          if ((kind === 'platformer' && behaviors0.TopDownCharacter) || (kind === 'top-down' && behaviors0.PlatformerCharacter)) {
            next = switchCharacterKind(next, kind)
            changed.push(`switched to ${behavior}`)
          }
          const c = { ...next.components } as Record<string, unknown>
          const body = c.body as Record<string, unknown> | undefined
          if (!body || body.kind !== 'kinematic') {
            c.body = BodyComponentSchema.parse({ ...body, kind: 'kinematic' })
            changed.push('kinematic body')
          }
          if (!c.collider) {
            c.collider = ColliderComponentSchema.parse(fitted ? { shape: fitted.shape, size: fitted.size, offset: fitted.offset } : {})
            changed.push(fitted ? `${fitted.shape} collider ${fitted.kit ? 'from the 2D kit item' : 'fitted to the art'} (${fitted.size[0]} x ${fitted.size[1]} m)` : 'collider (fitted to the sprite)')
          }
          const behaviors = { ...((c.behaviors as Record<string, Record<string, unknown>> | undefined) ?? {}) }
          if (!behaviors[behavior]) changed.push(`${behavior} behavior`)
          behaviors[behavior] = behaviors[behavior] ? { ...behaviors[behavior], ...params } : newBehaviorSettings(behavior, params)
          // It can take hits (gameplay kit): the player three hearts, an enemy two.
          if (!behaviors.Health) {
            behaviors.Health = { max: player ? 3 : 2 }
            changed.push(`Health (${player ? 3 : 2}: hits hurt it, at zero ${player ? 'it comes back at the checkpoint' : 'it is removed'})`)
          }
          c.behaviors = behaviors
          if (player) {
            const tags = Array.isArray(c.tags) ? (c.tags as string[]) : []
            if (!tags.includes('player')) c.tags = [...tags, 'player']
          }
          // Side view flips; top-down faces a direction.
          const sprite = c.sprite as Record<string, unknown> | undefined
          if (sprite && kind === 'platformer' && sprite.direction) {
            const { direction: _facing, ...rest } = sprite
            c.sprite = rest
          }
          if (start) {
            next = { ...next, transform: { ...next.transform, position: [start[0], start[1], next.transform.position[2] ?? 0] } }
            changed.push(`moved to the tile map's player start [${start[0]}, ${start[1]}]`)
          }
          return { ...next, components: c as Entity['components'] }
        }
        if (camera && e.id === camera.id) {
          const behaviors: Record<string, Record<string, unknown>> = { ...((e.components.behaviors as Record<string, Record<string, unknown>> | undefined) ?? {}) }
          if (!behaviors.FollowCamera2D) changed.push(`${e.name} follows ${entity.name} (FollowCamera2D)`)
          behaviors.FollowCamera2D = { ...(behaviors.FollowCamera2D ?? {}), target: entity.id }
          if (hud) {
            behaviors.Hud = { counters: '' }
            changed.push('Hud on ' + e.name + ' (hearts)')
          }
          if (rules) {
            behaviors.GameRules = {}
            changed.push(`${gameRulesLine()} (on ${e.name}; set its goal on its card)`)
          }
          return { ...e, components: { ...e.components, behaviors } }
        }
        return e
      }),
    }), entity.id, camera?.id ?? null, !following); cameraMoved = made.moved; return made.doc })
    const movedTo = cameraMoved as [number, number] | null
    if (camera && movedTo) changed.push(`${camera.name} moved to [${movedTo[0]}, ${movedTo[1]}] (where it starts following ${entity.name} on the first frame)`)
    if (kind !== 'npc' && p.camera !== false && !camera) warnings.push('The scene has no camera to follow the character: add one (orthographic, pixelPerfect for pixel art) with FollowCamera2D.')
    if (kind === 'top-down') changed.push('fights: primary swings a 3-hit combo, dodge rolls (safe at its start), interact uses what is in front (TopDownCharacter attack/dodge/block; engine_reference("gameplay"))')
    if (kind === 'npc') changed.push('Enemy: patrols, sees within 6 m, chases around walls, attacks close up, hurts on touch (does/attack/sight on its card)')
    const others = Object.keys((entity.components.behaviors as Record<string, unknown> | undefined) ?? {}).filter((b) => b !== behavior && /controller|player|movement|character/i.test(b) && b !== 'PlatformerCharacter' && b !== 'TopDownCharacter')
    if (others.length) warnings.push(`${entity.name} also has ${others.join(', ')}; two controllers fight over the character, so remove one.`)
  } else if (Object.keys(params).length) warnings.push('"none" changes nothing on a sprite: choose platformer, top-down or npc to set its animations.')

  // What plays in each situation, by the art's names and the choices.
  const now = (sceneStore.getState().doc?.entities.find((e) => e.id === entity.id)?.components.behaviors as Record<string, Record<string, unknown>> | undefined)?.[behavior ?? ''] ?? {}
  const choices: Partial<Record<Situation2D, string>> = {}
  for (const s of situations) if (typeof now[playParam(s)] === 'string') choices[s] = now[playParam(s)] as string
  const plan = planAnimations(art.names, { directions: art.directions, choices })
  if (image && !art.names.length) warnings.push('The art has no animations: the character only turns to face where it goes. Name animations idle, walk, run, jump, fall… and they are used by themselves.')

  let ejected: string | null = null
  if (p.eject && behavior) {
    const r = await customizeBehavior(behavior)
    if (!r.created) warnings.push(`${r.path} already exists; it was left as it is.`)
    else {
      ejected = r.path
      changed.push(`copied the ${behavior} behavior into ${r.path} (it replaces the engine's)`)
    }
  }
  if (p.preview) warnings.push('preview is for 3D models; see a 2D character with play_game (capture: true).')
  if (p.fill === true) warnings.push('fill copies 3D animation packs; a sprite’s animations come from its own art.')

  return {
    entity: entity.id,
    model: image,
    behavior,
    camera: cameraId,
    clips: situations.map((s) => {
      const e = plan[s]
      const facings = e.facings ? Object.keys(e.facings).filter(Boolean) : []
      return { situation: s, clips: e.animation ? [facings.length ? `${e.animation} [${facings.join('/')}]` : e.animation] : [], how: e.how === 'fallback' ? 'missing' : e.how, fallback: e.how === 'fallback' ? e.from : null }
    }),
    copied: [],
    animatorFile: null,
    ejected,
    changed,
    warnings,
    seconds: Math.round((performance.now() - started) / 100) / 10,
  }
}
