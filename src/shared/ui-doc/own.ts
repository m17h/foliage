/**
 * "Make this screen my own": a built-in GameRules card (title, pause, win,
 * game over) or the Hud's hearts and counters as a UI document equal to what
 * the game draws now: the same texts, picture, buttons with the same words
 * and actions, colors and place. GameRules' `titleScreen` (and the others)
 * or Hud's `layout` then name the file, and the document is the screen:
 * the user moves, sizes, retypes and restyles it by hand from there.
 *
 * Pure: settings in (GameRules', Hud's and ScreenStyle's stored values; the
 * defaults below are theirs), a document out.
 */
import { UI_DOC_FORMAT, UI_DOC_VERSION, type UiAction, type UiDoc, type UiNode, type UiPlace } from './format'

export const OWN_SCREENS = ['title', 'pause', 'win', 'lose', 'hud'] as const
export type OwnScreen = (typeof OWN_SCREENS)[number]

/** The file each is written to by default, and the param that names it. */
export const OWN_FILES: Readonly<Record<OwnScreen, { file: string; behavior: 'GameRules' | 'Hud'; param: string; label: string }>> = {
  title: { file: 'ui/title.ui.json', behavior: 'GameRules', param: 'titleScreen', label: 'Title screen' },
  pause: { file: 'ui/pause.ui.json', behavior: 'GameRules', param: 'pauseScreen', label: 'Pause menu' },
  win: { file: 'ui/win.ui.json', behavior: 'GameRules', param: 'winScreen', label: 'Win screen' },
  lose: { file: 'ui/game-over.ui.json', behavior: 'GameRules', param: 'loseScreen', label: 'Game-over screen' },
  hud: { file: 'ui/hud.ui.json', behavior: 'Hud', param: 'layout', label: 'HUD' },
}

export interface OwnInputs {
  /** GameRules' stored values (null: none in the scene; its defaults then). */
  rules: Readonly<Record<string, unknown>> | null
  hud: Readonly<Record<string, unknown>> | null
  /** ScreenStyle's stored values (places and sizes of the cards and the HUD). */
  style: Readonly<Record<string, unknown>> | null
  projectName: string
}

type P = Readonly<Record<string, unknown>> | null
const str = (p: P, key: string, d: string): string => (p && typeof p[key] === 'string' ? (p[key] as string) : d)
const word = (p: P, key: string, d: string): string => str(p, key, d) || d
const bool = (p: P, key: string, d: boolean): boolean => (p && typeof p[key] === 'boolean' ? (p[key] as boolean) : d)
const num = (p: P, key: string, d: number): number => (p && typeof p[key] === 'number' && Number.isFinite(p[key]) ? (p[key] as number) : d)
const ANCHORS = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right']

/** A ScreenStyle part's place as a document place (`home`: where it sits when ScreenStyle says "auto"). */
function placeOf(style: P, part: 'card' | 'hud', home: string): UiPlace {
  const at = str(style, `${part}At`, 'auto')
  return {
    at: (ANCHORS.includes(at) ? at : home) as UiPlace['at'],
    x: Math.max(-50, Math.min(50, num(style, `${part}X`, 0))),
    y: Math.max(-50, Math.min(50, num(style, `${part}Y`, 0))),
    size: Math.max(0.4, Math.min(3, num(style, `${part}Size`, 100) / 100)),
  }
}

const button = (id: string, text: string, action: UiAction, visible?: string): UiNode => ({ id, type: 'button', text, action, ...(visible ? { visible } : {}) })

/**
 * The built-in card's spacing in em of the card's font (`gameplay/ui.ts` draws its parts with these
 * margins): the document puts the same space before each part, so it draws exactly like the card.
 */
const SPACE = { title: 0.5, subtitle: 0.4025, text: 0.6, how: 0.702, buttons: 1.2, hint: 0.825 } as const

const space = (id: string, height: number, visible?: string): UiNode => ({ id, type: 'spacer', height, ...(visible ? { visible } : {}) })

/** The hint under a card's buttons: its keys, "arrows choose" with more than one, and what Esc does. */
function hint(several: boolean, back?: string): UiNode {
  const children: UiNode[] = [{ id: 'hint-keys', type: 'keys', key: 'pick' }]
  if (several) children.push({ id: 'hint-arrows', type: 'text', role: 'line', text: '· arrows choose' })
  // The card's own gap before the Esc key (a spacer in a row adds its width and one more gap).
  if (back) children.push({ id: 'space-back', type: 'spacer', width: 0.15, height: 0 }, { id: 'hint-back', type: 'keys', key: 'back', text: back })
  return { id: 'hint', type: 'row', gap: 0.45, style: { textSize: 0.75 }, children }
}

/** The hint row at the foot of a card. */
function withHint(doc: UiDoc, row: UiNode): void {
  doc.nodes[0]!.children!.push(space('space-hint', SPACE.hint), row)
}

/** The card's parts with the card's space before each (none before the first). */
function spaced(parts: readonly UiNode[]): UiNode[] {
  const out: UiNode[] = []
  for (const part of parts) {
    if (out.length) {
      const gap = part.id === 'title' ? SPACE.title : part.id === 'subtitle' ? SPACE.subtitle : part.type === 'controls' ? SPACE.how : SPACE.text
      out.push(space(`space-${part.id}`, gap, part.visible))
    }
    out.push(part)
  }
  return out
}

function card(name: string, rules: P, style: P, accent: string, parts: UiNode[], buttons: UiNode[], extra: Partial<UiDoc> = {}): UiDoc {
  const width = num(style, 'cardWidth', 0)
  const look = str(rules, 'look', 'auto')
  const nodes: UiNode = {
    id: 'card',
    type: 'panel',
    frame: 'card',
    place: placeOf(style, 'card', 'center'),
    ...(width > 0 ? { width: `${width}%` } : {}),
    // The card's spacing is in its spacers (as the built-in card's margins), so a part that hides takes its space with it.
    gap: 0,
    children: [...spaced(parts), space('space-buttons', SPACE.buttons), { id: 'buttons', type: 'column', gap: 0.55, children: buttons }],
  }
  return {
    format: UI_DOC_FORMAT,
    version: UI_DOC_VERSION,
    name,
    layer: 'screen',
    pauses: false,
    backdrop: str(rules, 'backdrop', '#0b0814') || '#0b0814',
    look: (['pixel', 'clean', 'storybook'].includes(look) ? look : 'game') as UiDoc['look'],
    style: { accentColor: accent },
    nodes: [nodes],
    ...extra,
  }
}

/** A built-in GameRules card as a document (with the hint row its buttons have). */
function rulesCard(kind: Exclude<OwnScreen, 'hud'>, inputs: OwnInputs): UiDoc {
  const r = inputs.rules
  const s = inputs.style
  const titleColor = str(r, 'titleColor', '#8fd0ff') || '#8fd0ff'
  if (kind === 'title') {
    const image = str(r, 'titleImage', '')
    const title = str(r, 'titleText', '') || (image ? '' : inputs.projectName || 'Ready?')
    const parts: UiNode[] = []
    if (image) parts.push({ id: 'picture', type: 'image', image, height: `${Math.max(5, Math.min(80, num(r, 'titleImageSize', 28)))}%` })
    if (title) parts.push({ id: 'title', type: 'text', role: 'title', text: title })
    const subtitle = str(r, 'subtitle', '')
    if (subtitle) parts.push({ id: 'subtitle', type: 'text', role: 'subtitle', text: subtitle })
    parts.push({ id: 'goal', type: 'text', role: 'line', text: '{rules.goal}', visible: 'rules.goal' })
    if (bool(r, 'help', true)) parts.push({ id: 'how', type: 'controls' })
    const buttons = [
      button('continue', word(r, 'continueText', 'Continue'), { do: 'continue' }, 'rules.saved'),
      button('newGame', word(r, 'newGameText', 'New game'), { do: 'newGame' }, 'rules.saved'),
      button('start', word(r, 'startText', 'Start'), { do: 'start' }, '!rules.saved'),
    ]
    if (bool(r, 'settings', true)) buttons.push(button('settings', word(r, 'settingsText', 'Settings'), { do: 'open', screen: 'builtin:settings' }))
    const doc = card('Title', r, s, titleColor, parts, buttons, { focus: 'start' })
    withHint(doc, hint(true))
    return doc
  }
  if (kind === 'pause') {
    const resume = word(r, 'resumeText', 'Resume')
    const buttons = [button('resume', resume, { do: 'resume' })]
    const restart = str(r, 'restartText', 'Restart level')
    if (restart) buttons.push(button('restart', restart, { do: 'restart' }))
    const help = str(r, 'helpLabel', 'How to play')
    if (bool(r, 'help', true) && help) buttons.push(button('help', help, { do: 'open', screen: 'builtin:help' }))
    if (bool(r, 'settings', true)) buttons.push(button('settings', word(r, 'settingsText', 'Settings'), { do: 'open', screen: 'builtin:settings' }))
    const quit = str(r, 'quitText', 'Quit to title')
    if (bool(r, 'title', false) && quit) buttons.push(button('quit', quit, { do: 'quit' }))
    const doc = card('Pause menu', r, s, titleColor, [{ id: 'title', type: 'text', role: 'title', text: word(r, 'pauseText', 'Paused') }], buttons, { back: { do: 'resume' }, focus: 'resume' })
    withHint(doc, hint(buttons.length > 1, resume))
    return doc
  }
  if (kind === 'win') {
    const buttons = [button('next', word(r, 'nextText', 'Next level'), { do: 'next' }, 'rules.next'), button('again', word(r, 'againText', 'Play again'), { do: 'restart' })]
    const doc = card('Win screen', r, s, str(r, 'winColor', '#ffd34a') || '#ffd34a', [
      { id: 'title', type: 'text', role: 'title', text: word(r, 'winText', 'Level complete!') },
      { id: 'summary', type: 'text', role: 'line', text: '{rules.text}', visible: 'rules.text' },
    ], buttons, { focus: 'next' })
    withHint(doc, hint(true))
    return doc
  }
  const buttons = [
    button('continue', word(r, 'continueText', 'Continue'), { do: 'continue' }, 'rules.checkpoint'),
    button('startOver', word(r, 'startOverText', 'Start over'), { do: 'restart' }, 'rules.checkpoint'),
    button('tryAgain', word(r, 'tryAgainText', 'Try again'), { do: 'restart' }, '!rules.checkpoint'),
  ]
  const doc = card('Game-over screen', r, s, str(r, 'loseColor', '#ff6b6b') || '#ff6b6b', [
    { id: 'title', type: 'text', role: 'title', text: word(r, 'loseText', 'Game over') },
    { id: 'reason', type: 'text', role: 'line', text: '{rules.text}', visible: 'rules.text' },
  ], buttons, { focus: 'continue' })
  withHint(doc, hint(false))
  return doc
}

/** The Hud's hearts and counters as a document (in its corner, or where ScreenStyle put them). */
function hudDoc(inputs: OwnInputs): UiDoc {
  const h = inputs.hud
  const corner = str(h, 'corner', 'top-left')
  const place = placeOf(inputs.style, 'hud', ['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(corner) ? corner : 'top-left')
  const health = str(h, 'health', 'hearts')
  const counters = str(h, 'counters', 'coins, keys').split(',').map((c) => c.trim()).filter(Boolean)
  const children: UiNode[] = []
  if (health === 'hearts' || health === 'bar') children.push({ id: 'health', type: 'hearts', health, ...(health === 'hearts' && num(h, 'perHeart', 1) !== 1 ? { perHeart: num(h, 'perHeart', 1) } : {}) })
  if (counters.length) children.push({
    id: 'counters',
    type: 'counters',
    counters,
    ...(bool(h, 'totals', true) ? {} : { totals: false }),
    ...(bool(h, 'showNames', false) ? { showNames: true } : {}),
  })
  const right = place.at.endsWith('right')
  return {
    format: UI_DOC_FORMAT,
    version: UI_DOC_VERSION,
    name: 'HUD',
    layer: 'hud',
    // The game's look: the Hud card's Look keeps applying to it (and to everything else).
    look: 'game',
    nodes: [{ id: 'hud', type: 'column', place, gap: 0.45, align: right ? 'end' : place.at === 'top' || place.at === 'bottom' || place.at === 'center' ? 'center' : 'start', children }],
  }
}

/** A built-in screen as a document equal to it. */
export function ownScreen(kind: OwnScreen, inputs: OwnInputs): UiDoc {
  return kind === 'hud' ? hudDoc(inputs) : rulesCard(kind, inputs)
}

/** The GameRules setting whose words a node of an own card shows, by node id (the built-in card's `data-ui-param`). */
const NODE_PARAMS: Readonly<Record<string, readonly string[]>> = {
  continue: ['continueText'],
  newGame: ['newGameText'],
  start: ['startText'],
  settings: ['settingsText'],
  subtitle: ['subtitle'],
  resume: ['resumeText'],
  restart: ['restartText'],
  help: ['helpLabel'],
  quit: ['quitText'],
  next: ['nextText'],
  again: ['againText'],
  tryAgain: ['tryAgainText'],
  startOver: ['startOverText'],
  title: ['titleText', 'pauseText', 'winText', 'loseText'],
}

/** Which own screen a built-in piece belongs to (null: none can be made one's own, like Settings). */
export function ownScreenOf(piece: { part?: string; screen?: string }): OwnScreen | null {
  if (piece.part === 'hud') return 'hud'
  if (piece.part !== 'card') return null
  return (['title', 'pause', 'win', 'lose'] as const).find((k) => k === piece.screen) ?? null
}

/**
 * The node of the document `ownScreen` made that stands for a built-in piece, so the selection stays
 * on the same thing after "Make this screen my own": the card itself → "card", a button or a title by
 * its setting ("startText" → "start"), the HUD → "hud". Null when the document has no such node.
 */
export function ownNodeFor(doc: UiDoc, piece: { part?: string; param?: string }): string | null {
  const has = (id: string) => doc.nodes.some(function find(n): boolean { return n.id === id || (n.children ?? []).some(find) })
  if (piece.part === 'hud') return has('hud') ? 'hud' : null
  if (piece.param) {
    for (const [id, params] of Object.entries(NODE_PARAMS)) if (params.includes(piece.param) && has(id)) return id
  }
  // A button without a setting of its own: the card (which of its buttons show depends on the game).
  return has('card') ? 'card' : null
}
