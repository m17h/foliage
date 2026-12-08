/**
 * The settings of one built-in UI part (or of the look of every screen):
 * ScreenStyle's rows for it and, on a card, its words (GameRules). Shared by
 * Preview screens and the inspector's card for a piece of UI picked in the
 * paused game (play/edit/inspector.tsx). Cards and the HUD can be made the
 * project's own from here ("Make this screen my own"): a UI document equal
 * to them, then moved, sized and retyped part by part.
 */
import { FileText, Sparkles } from 'lucide-react'
import type { PreviewScreen } from '@runtime/gameplay/ui-preview'
import type { UiPart } from '@runtime/gameplay/ui-style'
import type { ParamSpec } from '@shared/behavior'
import { OWN_FILES, type OwnScreen } from '@shared/ui-doc/own'
import { Button } from '@/components/ui'
import { ParamRow } from '@/panels/inspector/ParamControl'
import { paramShown } from '@/panels/inspector/behavior-model'
import { commitScene } from '@/panels/inspector/edit'
import { findBehavior, usePlayStore } from '@/store/play'
import { useSceneStore } from '@/store/scene'
import { canMakeOwn, makeScreenOwn, ownFileOf } from '@/ui-docs/own-actions'
import { LOOK_KEYS, SCREEN_STYLE, STYLE_INFO, holders, partKeys, writeStyle } from './model'

/** The Game rules card's words (and colors) for each screen, shown under the part's place. */
const SCREEN_WORDS: Partial<Record<PreviewScreen, readonly string[]>> = {
  title: ['titleText', 'subtitle', 'startText'],
  pause: ['pauseText', 'resumeText', 'restartText', 'helpLabel', 'settingsText', 'quitText'],
  settings: ['settingsText', 'backText'],
  help: ['helpLabel', 'helpText', 'backText'],
  win: ['winText', 'nextText', 'againText'],
  lose: ['loseText', 'tryAgainText', 'startOverText'],
}

/** Its picture and color (Game rules), under the words. */
const SCREEN_LOOKS: Partial<Record<PreviewScreen, readonly string[]>> = {
  title: ['titleImage', 'titleImageSize', 'titleColor'],
  pause: ['titleColor'],
  settings: ['titleColor'],
  help: ['titleColor'],
  win: ['winColor'],
  lose: ['loseColor'],
}

/** The screen a part can be made the project's own for (null: none, like Settings or the prompts). */
export function ownableScreen(screen: PreviewScreen | string | null | undefined, part: UiPart | null): OwnScreen | null {
  if (part === 'hud' || (screen === 'hud' && !part)) return 'hud'
  if (part && part !== 'card') return null
  return (['title', 'pause', 'win', 'lose'] as const).find((k) => k === screen) ?? null
}

/** "Make this screen my own" (or the file it already is), for a built-in card or the HUD. */
export function MakeOwnRow({ kind, onMade, onShow, piece, make }: { kind: OwnScreen; onMade?: (made: { path: string; node: string | null }) => void; onShow?: (path: string) => void; piece?: { part?: string; param?: string }; make?: (kind: OwnScreen) => Promise<unknown> }) {
  // Follows the scene: undo takes the file setting back, and the button returns.
  useSceneStore((s) => s.doc)
  const file = ownFileOf(kind)
  const own = OWN_FILES[kind]
  if (file) {
    return (
      <p className="flex items-start gap-1.5 rounded-md bg-raised px-2 py-1.5 text-xs leading-4 text-fg-muted" data-testid="make-own-done">
        <FileText size={13} aria-hidden className="mt-px shrink-0 text-accent-hover" />
        <span>
          {kind === 'hud' ? 'The HUD' : `The ${own.label.charAt(0).toLowerCase()}${own.label.slice(1)}`} is your own: <span className="font-mono text-[11px] text-fg">{file}</span>. {onShow ? null : 'Click a part of it to change it on its own.'}
          {onShow ? (
            <Button size="sm" variant="ghost" className="mt-1 -ml-1" onClick={() => onShow(file)}>
              Show it here
            </Button>
          ) : null}
        </span>
      </p>
    )
  }
  if (!canMakeOwn(kind)) return null
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-line px-2 py-2" data-testid="make-own">
      <p className="text-xs leading-4 text-fg-muted">
        {kind === 'hud' ? 'The built-in HUD moves and sizes as a whole.' : `The built-in ${own.label.charAt(0).toLowerCase()}${own.label.slice(1)} moves and sizes as a whole.`} Make it your own to move, size and retype each part.
      </p>
      <Button
        size="sm"
        variant="secondary"
        icon={Sparkles}
        className="self-start"
        onClick={() => void (make ? make(kind) : makeScreenOwn(kind, piece ?? { part: kind === 'hud' ? 'hud' : 'card' }).then((made) => made && onMade?.(made)))}
        data-testid="make-own-button"
      >
        {kind === 'hud' ? 'Make the HUD my own' : 'Make this screen my own'}
      </Button>
    </div>
  )
}

/**
 * ScreenStyle's rows for a part (its place and size; the look of every screen with no part) and the
 * card's words. `focusParam`: the words of the piece clicked (a button), shown first and marked.
 */
export function PartSettingsBody({ screen, part, look, focusParam, onMadeOwn, onShowOwn, makeOwn }: { screen: PreviewScreen; part: UiPart | null; look: string; focusParam?: string; onMadeOwn?: (made: { path: string; node: string | null }) => void; onShowOwn?: (path: string) => void; makeOwn?: (kind: OwnScreen) => Promise<unknown> }) {
  const doc = useSceneStore((s) => s.doc)
  const infos = usePlayStore((s) => s.behaviors)
  const h = holders(doc)
  const style = h.style
  const hasRules = !!h.rules
  const rulesId = h.rules?.id ?? null
  const overrides = style ? ((style.components.behaviors as Record<string, Record<string, unknown>>)[SCREEN_STYLE] ?? {}) : undefined
  const rulesInfo = findBehavior(infos, 'GameRules')
  const rulesOverrides = h.rules ? ((h.rules.components.behaviors as Record<string, Record<string, unknown>>).GameRules ?? {}) : undefined
  const specs = STYLE_INFO.params as Record<string, ParamSpec>
  const styleRow = (key: string) =>
    style && paramShown(specs[key]!, specs, overrides) ? <ParamRow key={key} ids={[style.id]} behavior={SCREEN_STYLE} behaviorTitle="Screen style" paramKey={key} spec={specs[key]!} overridesList={[overrides]} /> : null
  const words = SCREEN_WORDS[screen] ?? []
  const looks = SCREEN_LOOKS[screen] ?? []
  const own = ownableScreen(screen, part)
  return (
    <>
      {hasRules && rulesInfo && rulesId && focusParam && rulesInfo.params[focusParam] ? (
        <div className="-mx-1 mb-1 rounded-md bg-[color-mix(in_srgb,var(--color-accent)_9%,transparent)] px-1 py-1" role="group" aria-label="Its words" data-testid="part-focus-words">
          <ParamRow ids={[rulesId]} behavior="GameRules" behaviorTitle="Game rules" paramKey={focusParam} spec={rulesInfo.params[focusParam]!} overridesList={[rulesOverrides]} />
        </div>
      ) : null}
      {focusParam ? null : !style ? (
        <div className="flex flex-col gap-2 pb-2 text-xs text-fg-subtle">
          <p>Drag any part to move it, or its corner to size it. Fonts, colors and corners are set here.</p>
          <Button size="sm" variant="secondary" onClick={() => commitScene('Add screen style', (d) => writeStyle(d, {}))}>
            Style these screens
          </Button>
        </div>
      ) : part ? (
        partKeys(part).map(styleRow)
      ) : (
        <>
          <p className="pb-1 text-2xs text-fg-subtle">Over the {look} look. Click a part to place it; drag it or its corner.</p>
          {LOOK_KEYS.map(styleRow)}
        </>
      )}
      {hasRules && rulesInfo && rulesId && words.length && (!part || part === 'card') ? (
        <div className="mt-2 flex flex-col gap-1 border-t border-line pt-2" role="group" aria-label="Words on this screen">
          <span className="text-2xs font-medium tracking-wide text-fg-faint uppercase">Words (Game rules)</span>
          {words
            .filter((k) => k !== focusParam && rulesInfo.params[k] && paramShown(rulesInfo.params[k]!, rulesInfo.params, rulesOverrides))
            .map((k) => (
              <ParamRow key={k} ids={[rulesId]} behavior="GameRules" behaviorTitle="Game rules" paramKey={k} spec={rulesInfo.params[k]!} overridesList={[rulesOverrides]} />
            ))}
        </div>
      ) : null}
      {hasRules && rulesInfo && rulesId && looks.length && (!part || part === 'card') ? (
        <div className="mt-2 flex flex-col gap-1 border-t border-line pt-2" role="group" aria-label={screen === 'title' ? 'Picture and color' : 'Color'}>
          <span className="text-2xs font-medium tracking-wide text-fg-faint uppercase">{screen === 'title' ? 'Picture and color (Game rules)' : 'Color (Game rules)'}</span>
          {looks
            .filter((k) => k !== focusParam && rulesInfo.params[k] && paramShown(rulesInfo.params[k]!, rulesInfo.params, rulesOverrides))
            .map((k) => (
              <ParamRow key={k} ids={[rulesId]} behavior="GameRules" behaviorTitle="Game rules" paramKey={k} spec={rulesInfo.params[k]!} overridesList={[rulesOverrides]} />
            ))}
        </div>
      ) : null}
      {own ? (
        <div className="mt-2 border-t border-line pt-2">
          <MakeOwnRow kind={own} onMade={onMadeOwn} onShow={onShowOwn} make={makeOwn} />
        </div>
      ) : null}
    </>
  )
}
