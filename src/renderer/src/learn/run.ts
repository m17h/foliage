/**
 * What the buttons of a how-to entry do: "Make it" starts it by hand,
 * "Show me where" goes to where it lives, "Ask the AI" puts its request in
 * the chat box (never sends it). Openers are named actions areas register
 * for things that are not a command, an Add item or a screen.
 */
import { toast } from '@/components/ui'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { chooseAdd } from '@/shell/AddMenu'
import { ADD_ITEMS } from '@/shell/add-items'
import { COMMANDS, canRun, runCommand, type CommandId } from '@/shell/commands'
import { openDemo } from '@/shell/Demos'
import { shellStore, type ScreenId } from '@/shell/shell-store'
import { editorStore } from '@/store/editor'
import { playStore } from '@/store/play'
import { commitEntities, describeEntities } from '@/panels/inspector/edit'
import { addBehaviorWithNeedsPatch, humanizeBehaviorName } from '@/panels/inspector/behavior-model'
import { sceneStore } from '@/store/scene'
import { useMotionBrowser } from '@/panels/motion/motion-store'
import { newTerrain } from '@/terrain/NewTerrainDialog'
import type { DemoId } from '@shared/demos'
import type { Entity } from '@shared/scene'
import { howTo, type HowTo, type HowToAction } from './howto'
import { learnMemory } from './memory'
import { findTarget, pointAt, startTour } from './Tour'
import { startFlow } from './flows/store'
import { screensPreviewStore } from '@/screens-preview/store'
import { hasScreens } from '@/screens-preview/model'
import { PREVIEW_SCREENS, type PreviewScreen } from '@runtime/gameplay/ui-preview'

export type Opener = (arg?: string) => void

const openers = new Map<string, Opener>()

/** Registers a named opener for `{ open: name }` actions (an area's own way in). */
export function registerOpener(name: string, open: Opener): void {
  openers.set(name, open)
}

/** Waits for a control to appear (a panel mounting, a menu opening), up to about a second. */
async function waitFor(target: string, ms = 1200): Promise<HTMLElement | null> {
  const until = performance.now() + ms
  for (;;) {
    const el = findTarget(target)
    if (el || performance.now() > until) return el
    await new Promise((r) => requestAnimationFrame(r))
  }
}

const press = (el: HTMLElement) => {
  const o = { bubbles: true, cancelable: true, pointerId: 1, button: 0, pointerType: 'mouse' }
  el.dispatchEvent(new PointerEvent('pointerdown', o))
  el.dispatchEvent(new PointerEvent('pointerup', o))
  el.click()
}

/** Types into the search field that has focus (the Add menu's, the inspector's Add list). */
function typeInto(input: HTMLInputElement, text: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  set.call(input, text)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

const toWorld = () => {
  if (shellStore.getState().screen !== 'world') shellStore.getState().setScreen('world')
}

/** Shows the inspector and selects these objects (or nothing, for the scene's own settings). */
function inspect(ids: string[]) {
  toWorld()
  editorStore.getState().setPanelVisible('inspector', true)
  sceneStore.getState().select(ids)
}

const entities = (): Entity[] => sceneStore.getState().doc?.entities ?? []
const withBehavior = (names: readonly string[]) => entities().find((e) => names.some((n) => (e.components.behaviors as Record<string, unknown> | undefined)?.[n]))
const PLAYER_BEHAVIORS = ['PlatformerCharacter', 'TopDownCharacter', 'ThirdPersonCharacter', 'FirstPersonCharacter']

async function openAddMenu(search?: string) {
  toWorld()
  const add = await waitFor('[role=toolbar][aria-label="Viewport"] [aria-label="Add"]')
  if (!add) return
  press(add)
  if (!search) return
  const field = await waitFor('[role=menu] input')
  if (field instanceof HTMLInputElement) {
    field.focus()
    typeInto(field, search)
  }
}

const LOOK_TARGETS: Record<string, { target: string; say: string }> = {
  mood: { target: '[aria-label="Mood"]', say: 'Pick a mood: it sets the sky, sun, fog and color at once.' },
  weather: { target: '[aria-label="Weather"]', say: 'Choose Rain (or snow, leaves, dust, mist) here; Strength appears next to it.' },
  fill: { target: '[aria-label="Fill light color"]', say: 'The Fill light lights everything evenly; 1 shows 2D art as drawn. Add › Light makes pools of light.' },
  light: { target: '[aria-label="Mood"]', say: 'A day mood brightens everything; the Fill light below it lifts the shadows.' },
}

registerOpener('look', (arg = 'mood') => {
  inspect([])
  const spot = LOOK_TARGETS[arg] ?? LOOK_TARGETS.mood!
  void waitFor(spot.target).then((el) => (el ? pointAt(spot.target, spot.say) : toast('Look is in the inspector when nothing is selected')))
})

registerOpener('add-menu', (arg) => void openAddMenu(arg))

// Preview screens (screens-preview): the title, pause and other screens and the HUD over the world.
registerOpener('screens-preview', (arg) => {
  if (!hasScreens(sceneStore.getState().doc)) return void toast('Add Game rules or a HUD first: Inspector › Add › Rules or HUD')
  screensPreviewStore.getState().openPreview((PREVIEW_SCREENS as readonly string[]).includes(arg ?? '') ? (arg as PreviewScreen) : undefined)
})

registerOpener('assets', () => {
  toWorld()
  editorStore.getState().showBottomTab('assets')
  void waitFor('[data-dock-region=bottom]').then(() => pointAt('[data-dock-region=bottom]', 'Right-click a 3D model here and choose “Turn into pixel art…”.'))
})

registerOpener('inspector-add', (arg) => {
  let selection = sceneStore.getState().selection
  if (!selection.length) {
    // Behaviors go on an object: the player if there is one, else offer to add one.
    const player = withBehavior(PLAYER_BEHAVIORS)
    if (!player) {
      toast('Behaviors go on an object', { description: 'Select one in the world or the Objects panel, or start with a character.', action: { label: 'Add a playable character', onClick: () => chooseAdd('playable-character') } })
      return
    }
    selection = [player.id]
  }
  inspect([...selection])
  void waitFor('[aria-label="Add a behavior, physics, a light…"]').then(async (button) => {
    if (!button) return
    press(button)
    if (!arg) return
    const field = await waitFor('[data-radix-popper-content-wrapper] input')
    if (field instanceof HTMLInputElement) {
      field.focus()
      typeInto(field, arg)
    }
  })
})

registerOpener('animations', () => {
  const scene = sceneStore.getState()
  const selected = scene.selection.map((id) => entities().find((e) => e.id === id)).find((e) => e?.components.model?.file)
  const any = selected ?? entities().find((e) => e.components.model?.file)
  const file = any?.components.model?.file
  if (any && file) {
    useMotionBrowser.getState().show({ ids: [any.id], model: file })
    return
  }
  toast('Add a 3D model first', { description: 'Animations go on a humanoid model: import a .glb, or start “Pixel character from a 3D model” for a built-in body.', action: { label: 'Start it', onClick: () => startFlow('pixel-from-3d') } })
})

registerOpener('material', () => {
  const scene = sceneStore.getState()
  const shape = scene.selection.find((id) => entities().find((e) => e.id === id)?.components.mesh)
  if (!shape) chooseAdd('box')
  else inspect([shape])
  void waitFor('[data-dock-region=inspector] [aria-label="Material"]').then((el) => el && pointAt('[data-dock-region=inspector] [aria-label="Material"]', 'Pick a material: the layered ones (Mossy stone, Wet cobbles…) are near the top.'))
})

/** "Make it" for a bigger 3D world ("world.bigger-3d"; 2D maps have "tilemap-size" in tilemap/learn.ts). */
registerOpener('bigger', () => {
  const terrain = entities().find((e) => e.components.terrain)
  if (terrain) {
    inspect([terrain.id])
    toast('A terrain’s size is set when it is made', { description: 'Ask the AI to grow this one, or make a larger one with Add › Terrain… (up to 4 km).' })
  } else newTerrain()
})

registerOpener('select-player', (arg) => {
  const player = withBehavior(PLAYER_BEHAVIORS)
  if (player) {
    inspect([player.id])
    // "Make my character attack": the card's Attacks setting (Gameplay kit), else the AI.
    if (arg === 'attack') {
      const target = '[data-dock-region=inspector] [aria-label="Attacks"]'
      void waitFor(target).then((el) =>
        el
          ? pointAt(target, 'Choose how it attacks: Close up swings, Shoots fires. Damage, reach and timing are just below.')
          : toast('This character’s card has no attack setting', { description: 'Ask the AI to give it one; the numbers will be on its card.' }),
      )
    }
  } else toast('Add a playable character first', { description: 'Add › Playable character; its card then holds how it moves.', action: { label: 'Add one', onClick: () => chooseAdd('playable-character') } })
})

/** What the engine's behaviors bring along, in case the behavior list has not loaded yet. */
type Needs = NonNullable<Parameters<typeof addBehaviorWithNeedsPatch>[2]>
const FALLBACK_NEEDS: Record<string, Needs> = {
  // as declared by src/runtime/builtin/Enemy.ts and Pickup.ts

  Enemy: { needs: { body: { kind: 'kinematic' }, collider: {}, behaviors: ['Health'] } } as Needs,
  Pickup: { needs: { collider: { trigger: true } } } as Needs,
}

/** Gives an object a behavior with the parts it needs (Physics, Collision, Health), as one undo step. */
function giveBehavior(id: string, name: string): void {
  const info = playStore.getState().behaviors.find((b) => b.name === name) ?? FALLBACK_NEEDS[name]
  commitEntities(() => `Add ${humanizeBehaviorName(name)} to ${describeEntities([id])}`, [id], (e) => addBehaviorWithNeedsPatch(e, name, info))
}

/** A ready-made 2D kit item ("coin", "skeleton"), placed where the view looks (2D scenes). */
registerOpener('kit-item', (arg = 'coin') => {
  if (sceneStore.getState().doc?.mode !== '2d') {
    toast('The 2D kit is for 2D scenes', { description: 'In a 3D scene the AI can make it for you.', action: { label: 'Ask the AI', onClick: () => draftAgentRequest(`Add ${arg}s to this scene that the player can interact with.`) } })
    return
  }
  toWorld()
  void import('@/kit2d/actions').then(({ placeKitItem }) => placeKitItem(arg)).then((id) => {
    if (!id) return
    // A coin, gem or heart is picked up on touch.
    if (/^(coin|coins|gem|gem-red|gem-green|key|heart|potion|potion-blue|potion-green|star)$/.test(arg)) giveBehavior(id, 'Pickup')
    inspect([id])
  })
})

/** An enemy: a ready-made one from the 2D kit, or (3D) a shape that wanders, on the selection or a new capsule. */
registerOpener('enemy', () => {
  const doc = sceneStore.getState().doc
  if (!doc) return
  toWorld()
  if (doc.mode === '2d') {
    void import('@/kit2d/actions').then(({ placeKitItem }) => placeKitItem('skeleton')).then((id) => {
      if (!id) return
      giveBehavior(id, 'Enemy')
      inspect([id])
      toast('An enemy is in the scene', { description: 'How it patrols, chases and hurts is on its card in the Inspector. Press Play to meet it.' })
    })
    return
  }
  // 3D: the selected object becomes an enemy (the gameplay kit's brain), or a new red capsule does.
  const selected = sceneStore.getState().selection[0]
  if (!selected) {
    chooseAdd('enemy')
    return
  }
  giveBehavior(selected, 'Enemy')
  inspect([selected])
  toast('It is an enemy now', { description: 'How it guards, chases and attacks is on its Enemy card. Give it a model to look the part.' })
})

registerOpener('demo', (arg) => void openDemo((arg ?? 'lantern-hollow') as DemoId))

function runAction(action: HowToAction): boolean {
  if ('command' in action) {
    const id = action.command as CommandId
    if (!(id in COMMANDS)) return false
    if (!canRun(id)) {
      if (id === 'world.saveReusable') {
        toast('Select the object to save first', { description: 'Pick it in the world or in the Objects panel, then Make it again.', action: { label: 'Show the Objects panel', onClick: () => { toWorld(); editorStore.getState().setPanelVisible('hierarchy', true); pointAt('[data-dock-region=hierarchy]', 'Select the object to save as reusable.') } } })
      } else {
        const twoD = sceneStore.getState().doc?.mode !== '2d'
        toast(twoD ? 'That works in a 2D scene' : 'That needs something selected first', { description: twoD ? 'Switch the scene to 2D in Scene settings, or ask the AI.' : 'Select what it acts on in the world or the Objects panel.' })
      }
      return false
    }
    toWorld()
    return runCommand(id)
  }
  if ('add' in action) {
    if (!sceneStore.getState().doc) return false
    toWorld()
    chooseAdd(action.add)
    return true
  }
  if ('flow' in action) {
    startFlow(action.flow)
    return true
  }
  if ('screen' in action) {
    shellStore.getState().setScreen(action.screen as ScreenId)
    return true
  }
  const open = openers.get(action.open)
  if (!open) return false
  open(action.arg)
  return true
}

/** "Make it". */
export function makeIt(entry: HowTo): void {
  if (!entry.make) return
  if (runAction(entry.make)) learnMemory.getState().markTried(entry.id)
}

/**
 * "Show me where": the place it lives. Things the Add menu makes are shown
 * in the Add menu (found by name), not added; everything else opens its place.
 */
export function showWhere(entry: HowTo): void {
  const action = entry.go ?? entry.make
  if (!action) return
  if ('add' in action) {
    const label = ADD_ITEMS[action.add as keyof typeof ADD_ITEMS]?.label.replace(/…$/, '') ?? entry.title
    void openAddMenu(label)
    return
  }
  runAction(action)
}

/** "Ask the AI": the entry's request goes into the chat box, for the person to read, change and send. */
export function askAI(entry: HowTo, request = entry.ask): void {
  learnMemory.getState().markTried(entry.id)
  draftAgentRequest(request)
}

/** "Show me" for a place: points at its controls in turn. */
export function showMe(entry: HowTo): void {
  if (!entry.tour?.length) return
  startTour(entry.tour, entry.title)
}

/** By id, for places that only know a topic id. */
export function entry(id: string): HowTo | undefined {
  return howTo(id)
}

/**
 * A model's menu, "Make it the playable character" (3D): places it and sets it
 * up as a third-person character with a following camera, the same path the
 * AI's set_up_character takes, as plain steps a person can undo.
 */
export async function makeModelPlayable(path: string): Promise<void> {
  const { placeObject } = await import('@/world/actions')
  const { characterHandlers } = await import('@/engine-rpc/character-handlers')
  const id = await placeObject(path)
  if (!id) return
  try {
    await characterHandlers['character.setup']({ entity: id, as: 'third-person', camera: true })
    sceneStore.getState().select([id])
    toast.success('It is the playable character now', { description: 'Press Play: WASD runs, Space jumps. How it moves is on its card: Inspector, Third Person Character.' })
  } catch (error) {
    toast.error('It could not be made playable', { description: error instanceof Error ? error.message : String(error) })
  }
}
