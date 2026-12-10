/**
 * What the gameplay kit gives a 2D kit item so it works on Play with no
 * setup: a coin is picked up, a chest opens, a door blocks until opened, a
 * slime chases and can be defeated. One source for the mapping: the 2D
 * kit's object builder calls `kitGameplay(id, tags)` when it makes a kit
 * object and adds what comes back; nothing else hard-codes behaviors.
 *
 * Matched on tags first (so items added later get behaviors without
 * another round), then on a few ids. The result is scene-file data: a
 * `behaviors` record (engine behavior -> settings that differ from the
 * defaults), and the body and collider settings the behaviors need
 * (`collider` holds only fields to merge into the item's own collider, such
 * as `trigger`). Open / on variants ("door-open", "chest-open", "lever-on")
 * get nothing: Door, Chest and Switch show them by themselves.
 */

export interface KitGameplay {
  behaviors: Record<string, Record<string, unknown>>
  /** Merged into the item's body (a moving character: kinematic). */
  body?: { kind: 'kinematic' | 'static' | 'dynamic' }
  /**
   * What the item's collider must be: `trigger` for things walked into, `solid` for things that block
   * or are used with interact (the player's interact touches colliders): the item needs one even when
   * its art has no footprint (a box over its base, else its frame). `whole`: a trigger over all of
   * the drawn thing (a door used from anywhere in front of it), not a small ball at its middle.
   */
  collider?: { trigger?: boolean; solid?: boolean; whole?: boolean }
  /** Tags to add ("enemy", "player"). */
  tags?: string[]
}

const has = (tags: ReadonlySet<string>, ...any: string[]) => any.some((t) => tags.has(t))

/**
 * Settings written onto a behavior when the editor or the kit makes it new (the 2D kit, Add >
 * Enemy, set_up_character, the card's Add): a new enemy gives the player a moment at the start
 * (`waitsAtStart` 4 s); a new side-view hero also jumps with ↑ / W (`upJumps`). The behavior's own
 * defaults stay as they were, so games made before keep playing the same.
 */
export const NEW_BEHAVIOR_SETTINGS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  Enemy: { waitsAtStart: 4 },
  PlatformerCharacter: { upJumps: true },
}

/** `settings` for a new `behavior`, with what a new one gets (explicit settings win). */
export function newBehaviorSettings(behavior: string, settings: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...(NEW_BEHAVIOR_SETTINGS[behavior] ?? {}), ...settings }
}

/** The behaviors (and body/collider settings) a kit item gets, or null when it is scenery. */
export function kitGameplay(id: string, tags: readonly string[] = []): KitGameplay | null {
  const t = new Set([...tags.map((x) => x.toLowerCase()), id.toLowerCase()])
  // States drawn as their own items: the closed / off item's behavior swaps to them.
  if (/-(open|on)$/.test(id)) return null

  // Characters and creatures.
  if (has(t, 'creature', 'enemy', 'monster') && !has(t, 'npc', 'townsfolk', 'player')) {
    // Bats, ghosts and birds fly in side view (top-down and 3D ignore it).
    const enemy = has(t, 'flying') ? { ...newBehaviorSettings('Enemy'), flies: true } : newBehaviorSettings('Enemy')
    return { behaviors: { Enemy: enemy, Health: { max: has(t, 'boss') ? 12 : 2 } }, body: { kind: 'kinematic' }, tags: ['enemy'] }
  }
  if (has(t, 'townsfolk', 'npc', 'villager')) {
    return { behaviors: { Companion: { does: 'stand' }, Talk: { text: 'Lovely day, isn’t it?' } }, body: { kind: 'kinematic' }, collider: { solid: true } }
  }
  // Heroes are made playable by Add > Playable character or set_up_character; placed as scenery they stand still.
  if (has(t, 'character', 'hero', 'player')) return null

  // Things in the world.
  if (has(t, 'checkpoint', 'respawn')) return { behaviors: { Checkpoint: {} }, collider: { trigger: true } }
  // An exit door with nowhere set ends the level ("Goes to" or "Scene" on its card make it lead on).
  // Used from anywhere in front of it: its shape covers the whole door (`whole`), not a small ball.
  if (has(t, 'exit') && has(t, 'door')) return { behaviors: { Teleport: { on: 'use', finish: true } }, collider: { trigger: true, whole: true } }
  if (has(t, 'chest')) return { behaviors: { Chest: {} }, collider: { solid: true } }
  if (has(t, 'door', 'gate') && !has(t, 'key', 'pickup')) return { behaviors: { Door: {} }, collider: { solid: true } }
  if (has(t, 'plate')) return { behaviors: { Switch: { kind: 'plate' } }, collider: { trigger: true } }
  if (has(t, 'lever', 'switch', 'button')) return { behaviors: { Switch: { kind: has(t, 'button') ? 'button' : 'lever' } }, collider: { solid: true } }
  if (has(t, 'spikes', 'hazard', 'lava', 'thorns')) return { behaviors: { Hazard: {} }, collider: { trigger: true } }
  if (has(t, 'breakable')) return { behaviors: { Breakable: {} }, collider: { solid: true } }
  if (has(t, 'sign', 'signpost', 'notice')) return { behaviors: { Sign: {} }, collider: { solid: true } }

  // Pickups: what they add to, by what they are.
  if (has(t, 'pickup', 'collectible') || has(t, 'coins')) {
    const pickup = (settings: Record<string, unknown>): KitGameplay => ({ behaviors: { Pickup: settings }, collider: { trigger: true } })
    if (has(t, 'key')) return pickup({ name: 'key', sound: 'builtin:gem', icon: 'key' })
    if (has(t, 'heart')) return pickup({ gives: 'health', heals: 1, sound: 'builtin:heal' })
    if (has(t, 'potion') && has(t, 'heal', 'health')) return pickup({ gives: 'health', heals: 2, sound: 'builtin:heal' })
    if (has(t, 'food')) return pickup({ gives: 'health', heals: 1, sound: 'builtin:pickup' })
    if (has(t, 'coins')) return pickup({ name: 'coins', amount: 5, icon: 'coin' })
    if (has(t, 'coin', 'money', 'gold')) return pickup({ name: 'coins', icon: 'coin' })
    if (has(t, 'gem', 'jewel', 'crystal')) return pickup({ name: 'gems', sound: 'builtin:gem', icon: 'gem' })
    if (has(t, 'star')) return pickup({ name: 'stars', sound: 'builtin:sparkle', icon: 'star' })
    if (has(t, 'potion')) return pickup({ name: id.replace(/-/g, ' '), sound: 'builtin:pickup', icon: 'potion' })
    if (has(t, 'scroll')) return pickup({ name: 'scrolls', sound: 'builtin:pickup', icon: 'scroll' })
    return pickup({ name: id.replace(/-/g, ' '), sound: 'builtin:pickup' })
  }
  if (has(t, 'arrow') && has(t, 'ammo')) return { behaviors: { Pickup: { name: 'arrows', amount: 5, icon: 'arrow', sound: 'builtin:pickup' } }, collider: { trigger: true } }
  return null
}
