/**
 * The inspector while the game is paused (BUILD-PLAN 4g, design §4): the
 * usual cards, plus what only the paused game knows:
 *
 * - a slim note that changes made now are kept;
 * - Transform: "Moved during play · now at …" with Start here, when the
 *   object is somewhere else in the game than its saved start;
 * - "Not in the game right now" for an object the game destroyed;
 * - "Next play" on a section whose change shows only when the game starts again;
 * - for an object the game made while running: what made it ("Made while playing");
 * - for a piece of the game's UI: its settings (Preview screens' own rows) or who made it.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Code2, Copy, Crosshair, Flame, FolderOpen, LayoutTemplate, MapPin, MousePointerClick, Move, PencilRuler, RotateCcw, ScanSearch, Sparkles, SquareDashed } from 'lucide-react'
import type { PickHit, UiHit } from '@shared/play'
import { Badge, Button, Field, ICON_STROKE, IconButton, NumberField, Section, SectionBadges, Slider, Tooltip } from '@/components/ui'
import { HelpButton } from '@/learn/HelpButton'
import { findEntity } from '@shared/scene-ops'
import { projectStore } from '@/store/project'
import { useSceneStore } from '@/store/scene'
import { PartSettingsBody, ownableScreen } from '@/screens-preview/PartSettings'
import { uiPlaceKey, uiPlaceOf } from '@shared/gameplay/ui-place'
import { OWN_FILES, type OwnScreen } from '@shared/ui-doc/own'
import { makeGesture } from '@/panels/inspector/edit'
import { findBehavior, usePlayStore } from '@/store/play'
import { loadUiDoc, useUiDocs } from '@/ui-docs/store'
import { AnchorPicker, NodeSettings } from '@/ui-docs/NodeSettings'
import { codeAnchor, writeCodePlace } from '@/ui-docs/ui-edit'
import { previewLook } from '@runtime/gameplay/ui-preview'
import { previewInputs } from '@/screens-preview/model'
import { UI_PARTS, type UiPart } from '@runtime/gameplay/ui-style'
import { effectSetting, formatPoint, madeAt, makerLine, movedTo, ownSpawnedEffect, selectMaker, showEffectFile, spawnedEffect, startHere, viewCodeAt } from './actions'
import { isBuiltinEffect } from '@shared/effects/format'
import { openOwnCopy } from '@/effects/actions'
import { openEffectWorkbench } from '@/effects/workbench/store'
import { CodeColorsCard, CodeWordsCard } from '@/live-numbers/WordsControls'
import { inOriginal, isSettingWords } from '@/live-numbers/setting-words'
import { useColorsOnScreen, useWordsOnScreen } from '@/live-numbers/words'
import { getPauseEditHandle } from './handle'
import { OriginalSettings } from './OriginalSettings'
import { originalRootId, useOriginals } from '@/world/originals'
import { editOriginal } from '@/world/actions'
import { objectNameFromPath } from '@shared/objects/format'

import { noteSaved, sceneName, usePauseEdit } from './store'
import { makeOwnInGame, ownAndChange } from './own-in-game'
import { tagSelection } from '@/tags/selection'

/** The game is paused in the editor and plays the open scene: the inspector changes it live. */
export function usePausedHere(): boolean {
  const editing = usePauseEdit((s) => s.editing)
  const live = usePauseEdit((s) => s.gameScene)
  const path = useSceneStore((s) => s.path)
  return editing && !!path && path === live
}

/** "Changing the paused game · changes are kept", at the top of the inspector while paused. */
export function PausedNote() {
  const here = usePausedHere()
  if (!here) return null
  return (
    <div className="flex min-h-7 shrink-0 items-center gap-2 border-b border-line bg-[color-mix(in_srgb,var(--color-warning)_6%,transparent)] py-1 pr-1.5 pl-3 text-xs leading-4 text-fg-muted" data-testid="pause-inspector-note">
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
      <span className="min-w-0 flex-1">
        Changing the paused game <span className="text-fg-subtle">·</span> changes are kept
      </span>
      <HelpButton topic="play.pauseEdit" />
    </div>
  )
}

/** Transform's last row while paused: the object is elsewhere in the game than where it starts. */
export function MovedDuringPlay({ ids }: { ids: readonly string[] }) {
  const here = usePausedHere()
  const id = ids.length === 1 ? ids[0]! : null
  // Follows the object's pose and its saved transform (both change while it is dragged).
  const pose = usePauseEdit((s) => (id ? s.poses[id] : undefined))
  const transform = useSceneStore((s) => (id && s.doc ? findEntity(s.doc, id)?.transform : undefined))
  const moved = useMemo(() => (here && id && pose && transform ? movedTo(id) : null), [here, id, pose, transform])
  if (!moved || !id) return null
  return (
    <div className="mt-1 flex items-center gap-2 rounded-md bg-[color-mix(in_srgb,var(--color-warning)_8%,transparent)] py-1 pr-1 pl-2 text-xs" data-testid="pause-moved">
      <span className="min-w-0 flex-1 leading-4 text-fg-muted">
        Moved during play <span className="text-fg-subtle">·</span> now at <span className="font-mono text-[11px] text-fg tabular-nums">{formatPoint(moved.position)}</span>
      </span>
      <Tooltip content="Make where it is in the game its start (kept after Stop)">
        <Button size="sm" variant="secondary" icon={MapPin} onClick={() => startHere([id])} data-testid="pause-start-here" className="shrink-0">
          Start here
        </Button>
      </Tooltip>
    </div>
  )
}

/** The game destroyed this object while playing: it is selectable and editable, but not in the game now. */
export function NotInGame({ ids }: { ids: readonly string[] }) {
  const here = usePausedHere()
  const id = ids[ids.length - 1]
  const gone = usePauseEdit((s) => (id ? s.poses[id] === null : false))
  if (!here || !gone) return null
  return (
    <p className="flex items-center gap-1.5 border-b border-line px-3 py-1.5 text-xs text-fg-subtle" data-testid="pause-not-in-game">
      <SquareDashed size={13} strokeWidth={ICON_STROKE} aria-hidden className="shrink-0" />
      Not in the game right now (gone while playing). Changes are kept for the next play.
    </p>
  )
}

/** "Next play" badges: sections whose change shows only the next time the game starts. */
export function NextPlayBadges({ ids, children }: { ids: readonly string[]; children: ReactNode }) {
  const here = usePausedHere()
  const id = ids[ids.length - 1]
  const later = usePauseEdit((s) => (id ? s.later[id] : undefined))
  const badger = useMemo(() => {
    if (!here || !later?.length) return null
    const keys = new Set(later)
    return (scope: string | null) => {
      if (!scope) return null
      const hit = keys.has(scope) || (scope.startsWith('behaviors.') && keys.has('behaviors'))
      return hit ? (
        <Tooltip content="This change shows the next time you play (it is saved)">
          <Badge variant="info" className="ml-1" data-testid="pause-next-play">
            Next play
          </Badge>
        </Tooltip>
      ) : null
    }
  }, [here, later])
  return <SectionBadges.Provider value={badger}>{children}</SectionBadges.Provider>
}

// --- what the game made while running -----------------------------------------------------------------

function Card({ title, kind, badge, children, testId }: { title: string; kind: string; badge?: string; children: ReactNode; testId: string }) {
  return (
    <div className="flex flex-col gap-3 border-b border-line px-3 py-3" data-testid={testId}>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="truncate text-sm font-semibold text-fg">{title}</span>
        <span className="flex items-center gap-1.5 text-xs text-fg-subtle">
          {badge ? (
            <Badge variant="warning" dot>
              {badge}
            </Badge>
          ) : null}
          {kind}
        </span>
      </div>
      {children}
    </div>
  )
}

const ask = (
  <Button size="sm" variant="accent" icon={Sparkles} onClick={() => void tagSelection()} data-testid="pause-card-ask">
    Ask AI about this
  </Button>
)

/** An object the game made while running (a shot, a spawned enemy): what made it, and the way to it. */
export function MadeWhilePlaying({ hit }: { hit: PickHit }) {
  const [where, setWhere] = useState<string | null>(hit.madeBy?.by?.source ?? null)
  useEffect(() => {
    let alive = true
    void madeAt(hit.madeBy).then((found) => alive && setWhere(found))
    return () => {
      alive = false
    }
  }, [hit])
  const scene = useSceneStore((s) => s.path)
  const doc = useSceneStore((s) => s.doc)
  // The original's file was read, or changed.
  useOriginals((s) => s.version)
  const otherScene = usePauseEdit((s) => s.gameScene)
  if (hit.inScene) {
    // An object of the scene the game is in, which is not the one open here.
    return (
      <Card title={hit.name} kind={`In ${sceneName(otherScene)} · ${hit.kind}`} testId="pause-other-scene">
        <p className="text-xs leading-4 text-fg-muted">The game moved on to another scene. Open it here to change this object; the game keeps running.</p>
        <div className="flex flex-wrap gap-1.5">
          {otherScene && otherScene !== scene ? (
            <Button size="sm" variant="secondary" onClick={() => void projectStore.getState().openScene(otherScene)}>
              Open {sceneName(otherScene)}
            </Button>
          ) : null}
          {ask}
        </div>
      </Card>
    )
  }
  if (spawnedEffect(hit)) return <EffectMadeWhilePlaying hit={hit} where={where} />
  const by = hit.madeBy?.by
  const from = hit.madeBy?.template
  // Part of another scene the game added beside this one (game.addScene): that scene is where it is changed.
  const added = from?.endsWith('.scene.json') ? from : null
  const template = added ? null : from
  const original = template ? originalRootId(template) : null
  const source = hit.madeBy?.clonedFrom && doc ? findEntity(doc, hit.madeBy.clonedFrom) : undefined
  return (
    <>
    <Card title={hit.name} kind={hit.kind} badge="Made while playing" testId="pause-made">
      <div className="flex flex-col gap-0.5 rounded-md bg-raised px-2 py-1.5 text-xs leading-4">
        <span className="text-fg">{makerLine(hit).replace(/^./, (c) => c.toUpperCase())}</span>
        {where ? <span className="truncate font-mono text-[11px] text-fg-muted">{where}</span> : null}
      </div>
      {template ? (
        <p className="text-xs leading-4 text-fg-subtle">
          Made from <span className="text-fg">{objectNameFromPath(template)}</span> (reusable object). {original ? 'Its settings are below: change them and every one the game makes follows, this one too.' : 'Change the original to change every one the game makes.'}
        </p>
      ) : (
        <p className="text-xs leading-4 text-fg-subtle">{added ? `It belongs to the scene ${sceneName(added)}, which the game added here. Open that scene to change it.` : source ? <>A copy of <span className="text-fg">{source.name}</span>: change that one to change every copy the game makes.</> : 'It is not part of the scene, so it has no handles: change what makes it, or ask the AI to.'}</p>
      )}
      <div className="flex flex-wrap gap-1.5">
        {added ? (
          <Button size="sm" variant="secondary" onClick={() => void projectStore.getState().openScene(added)} data-testid="pause-open-added">
            Open {sceneName(added)}
          </Button>
        ) : null}
        {source ? (
          <Button size="sm" variant="secondary" icon={Crosshair} onClick={() => useSceneStore.getState().select(source.id, 'replace')} data-testid="pause-select-source">
            Select {source.name}
          </Button>
        ) : null}
        {template ? (
          <Tooltip content="Open the original on its own, with handles for its parts">
            <Button size="sm" variant="secondary" icon={PencilRuler} onClick={() => void editOriginal(template)} data-testid="pause-edit-original">
              Edit original
            </Button>
          </Tooltip>
        ) : null}
        {by ? (
          <Button size="sm" variant="secondary" icon={Crosshair} onClick={() => selectMaker(hit)} data-testid="pause-select-maker">
            Select {by.entityName || 'its maker'}
          </Button>
        ) : null}
        {where ? (
          <Button size="sm" variant="ghost" icon={Code2} onClick={() => viewCodeAt(where)}>
            View code
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" icon={ScanSearch} onClick={() => getPauseEditHandle()?.frameSelection()}>
          Look at it
        </Button>
        {ask}
      </div>
    </Card>
    {original ? <OriginalSettings key={hit.id} file={template!} part={hit.madeBy?.part ?? null} /> : null}
    </>
  )
}

/**
 * An effect game code spawned (a pickup's sparkle, a hit spark): what played it, the setting that
 * chose it, and the effect itself: its file in Assets, or for a built-in "Make my own from this" (the
 * maker's setting then plays the copy, opened in the effect workbench over the paused game to change it).
 */
function EffectMadeWhilePlaying({ hit, where }: { hit: PickHit; where: string | null }) {
  const ref = spawnedEffect(hit)!
  const by = hit.madeBy?.by
  const setting = effectSetting(hit)
  const builtin = isBuiltinEffect(ref)
  const [made, setMade] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const makeOwn = async () => {
    setBusy(true)
    const path = await ownSpawnedEffect(hit).catch(() => null)
    setBusy(false)
    setMade(path)
    // Changed in the workbench, over the paused game (Close comes back here).
    if (path) openOwnCopy(path)
  }
  return (
    <Card title={hit.name} kind="Effect" badge="Made while playing" testId="pause-made-effect">
      <div className="flex flex-col gap-0.5 rounded-md bg-raised px-2 py-1.5 text-xs leading-4">
        <span className="text-fg">{makerLine(hit).replace(/^./, (c) => c.toUpperCase())}</span>
        {where ? <span className="truncate font-mono text-[11px] text-fg-muted">{where}</span> : null}
      </div>
      <p className="text-xs leading-4 text-fg-subtle">
        {builtin && setting ? (
          <>
            A built-in effect, chosen in {by?.behavior}’s <span className="text-fg">{setting.label}</span> setting. Make your own copy to change how it looks.
          </>
        ) : builtin ? (
          <>A built-in effect started by game code. To change how it looks, ask the AI to play your own copy here.</>
        ) : (
          <>
            Plays <span className="font-mono text-[11px] text-fg-muted">{ref}</span>
            {setting ? <>, chosen in {by?.behavior}’s <span className="text-fg">{setting.label}</span> setting</> : null}.
          </>
        )}
      </p>
      {made ? (
        <p className="text-xs leading-4 text-fg-muted" data-testid="pause-effect-made">
          {by?.entityName ?? 'Its maker'} now plays your copy, <span className="font-mono text-[11px]">{made}</span>. Change it in the workbench, or ask the AI to.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        {by ? (
          <Button size="sm" variant="secondary" icon={Crosshair} onClick={() => selectMaker(hit)} data-testid="pause-select-maker">
            Select {by.entityName || 'its maker'}
          </Button>
        ) : null}
        {builtin && setting && !made ? (
          <Button size="sm" variant="secondary" icon={Copy} loading={busy} onClick={() => void makeOwn()} data-testid="pause-effect-own">
            Make my own from this
          </Button>
        ) : null}
        {!builtin || made ? (
          <Button size="sm" variant="secondary" icon={Flame} onClick={() => openEffectWorkbench(made ?? ref)} data-testid="pause-effect-workbench">
            Open in workbench
          </Button>
        ) : null}
        {!builtin || made ? (
          <Button size="sm" variant="ghost" icon={FolderOpen} onClick={() => showEffectFile(made ?? ref)}>
            Show in Assets
          </Button>
        ) : null}
        {where ? (
          <Button size="sm" variant="ghost" icon={Code2} onClick={() => viewCodeAt(where)}>
            View code
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" icon={ScanSearch} onClick={() => getPauseEditHandle()?.frameSelection()}>
          Look at it
        </Button>
        {ask}
      </div>
    </Card>
  )
}

// --- the game's own UI -------------------------------------------------------------------------------

const asPart = (part: string | undefined): UiPart | null => (part && (UI_PARTS as readonly string[]).includes(part) ? (part as UiPart) : null)

/** A piece of the game's UI picked in the paused game: its settings, or what made it. */
export function GameUiCard({ ui }: { ui: UiHit }) {
  const doc = useSceneStore((s) => s.doc)
  const infos = usePlayStore((s) => s.behaviors)
  const label = ui.label.charAt(0).toUpperCase() + ui.label.slice(1)
  const words = useWordsOnScreen(ui)
  const colors = useColorsOnScreen(ui)
  if (ui.kind === 'code') {
    const owner = ui.owner && doc ? findEntity(doc, ui.owner) : undefined
    const source = ui.behavior ? findBehavior(infos, ui.behavior)?.source : undefined
    const file = source && !source.startsWith('engine:') ? source : null
    // A bubble in a layer everyone shares: the object whose words it shows is the one meant, not the one that made the layer.
    const said = ui.spot ? words.find((w) => isSettingWords(w) && !inOriginal(w)) : undefined
    const teller = said && isSettingWords(said) && doc ? findEntity(doc, said.entity) : undefined
    const meant = teller ?? owner
    return (
      <div className="flex flex-col" data-testid="pause-ui-code">
        <Card title={ui.spot && ui.said?.[0] ? `“${ui.said[0]}”` : label} kind="Drawn by the game’s code" testId="pause-ui-code-head">
          <div className="flex flex-col gap-0.5 rounded-md bg-raised px-2 py-1.5 text-xs leading-4">
            <span className="text-fg">
              {teller ? <>Said by <span className="font-medium">{teller.name}</span>, in a layer made by </> : ui.spot ? 'In a layer made by ' : 'Made by '}
              <span className="font-medium">{ui.behavior ?? 'the game’s code'}</span>
              {owner ? <> on <span className="font-medium">{owner.name}</span></> : null}
            </span>
            {file ? <span className="truncate font-mono text-[11px] text-fg-muted">{file}</span> : null}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {meant ? (
              <Button size="sm" variant="secondary" icon={Crosshair} onClick={() => useSceneStore.getState().select(meant.id, 'replace')}>
                Select {meant.name}
              </Button>
            ) : null}
            {file ? (
              <Button size="sm" variant="ghost" icon={Code2} onClick={() => viewCodeAt(file)}>
                View code
              </Button>
            ) : null}
            {ask}
          </div>
        </Card>
        <CodeWordsCard found={words} />
        <CodeColorsCard found={colors} />
        {owner && ui.behavior && ui.index !== undefined && !ui.spot ? <CodePlaceFields owner={owner.id} keyName={uiPlaceKey(ui.behavior, ui.index)} /> : null}
      </div>
    )
  }
  if (ui.kind === 'node' && ui.doc && ui.node) return <NodeCard ui={ui} path={ui.doc} node={ui.node} label={label} />
  const part = asPart(ui.part)
  const screen = (ui.screen ?? 'title') as Parameters<typeof PartSettingsBody>[0]['screen']
  const inner = part === 'card' && (ui.choice !== undefined || ui.param !== undefined)
  // The dialog box speaks for an object (Talk, Sign): its words are set there.
  const speaker = part === 'dialog' && ui.source && doc ? (findEntity(doc, ui.source) ?? null) : null
  const own = inner ? ownableScreen(ui.screen, 'card') : null
  const kind = inner ? `On the built-in ${own ? OWN_FILES[own].label.toLowerCase() : 'card'}` : part === 'card' ? 'A screen of the game' : 'A part of the game’s screen'
  return (
    <div className="flex flex-col" data-testid="pause-ui-part">
      <Card title={inner && ui.text ? `“${ui.text}”` : label} kind={kind} testId="pause-ui-part-head">
        {inner ? <p className="text-xs leading-4 text-fg-muted">It moves with its card. Double-click it in the game to retype it.</p> : null}
        {inner && own ? (
          <Field label="Size" hint={`Sizing it on its own makes the ${OWN_FILES[own].label.toLowerCase()} your own (one undo)`}>
            <NumberField
              aria-label="Size on its own"
              value={100}
              min={30}
              max={400}
              step={5}
              precision={0}
              unit="%"
              onCommit={(v) => {
                if (v === 100) return
                const what = ui.text ? `“${ui.text}”` : 'the words'
                void ownAndChange(own, ui, `Size ${what}`, (node) => [{ node, style: { textSize: Math.round(v) / 100 } }]).then((made) => {
                  if (made) noteSaved(`Made the ${OWN_FILES[own].label} your own so ${what} can change on its own · ${made.path}`, { undo: true })
                })
              }}
            />
          </Field>
        ) : null}
        <div className="flex flex-wrap gap-1.5">
          {speaker ? (
            <Tooltip content="What they say is on their Talk or Sign card">
              <Button size="sm" variant="secondary" icon={Crosshair} onClick={() => useSceneStore.getState().select(speaker.id, 'replace')} data-testid="pause-ui-speaker">
                Select {speaker.name}
              </Button>
            </Tooltip>
          ) : null}
          {ask}
        </div>
      </Card>
      <CodeWordsCard found={words} />
      <div className="flex flex-col gap-1 border-b border-line px-3 py-2 [--field-label-width:104px]">
        <PartSettingsBody screen={screen} part={part} look={previewLook(previewInputs(doc, {}, ''))} focusParam={inner ? ui.param : undefined} makeOwn={(kind) => madeOwnNote(kind, ui)} />
      </div>
    </div>
  )
}

/** "Make this screen my own" from the card: the same piece stays selected, now a part of the file. */
async function madeOwnNote(kind: OwnScreen, ui: UiHit): Promise<void> {
  const made = await makeOwnInGame(kind, ui)
  if (made) noteSaved(`${OWN_FILES[kind].label} is yours now · ${made.path}`, { undo: true })
}

/** A part of a UI document: what it is, its file, and its "Screen part" settings. */
function NodeCard({ ui, path, node, label }: { ui: UiHit; path: string; node: string; label: string }) {
  useEffect(() => {
    void loadUiDoc(path)
  }, [path])
  const name = useUiDocs((s) => {
    const d = s.docs[path]?.doc
    return d ? (d.name || null) : null
  })
  const error = useUiDocs((s) => s.docs[path]?.error ?? null)
  const loaded = useUiDocs((s) => !!s.docs[path]?.loaded)
  const words = useWordsOnScreen(ui)
  return (
    <div className="flex flex-col" data-testid="pause-ui-node">
      <Card title={label} kind={`Part of ${name ?? 'a screen'} · ${path}`} testId="pause-ui-node-head">
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="ghost" icon={Code2} onClick={() => viewCodeAt(path)}>
            Open file
          </Button>
          {ask}
        </div>
      </Card>
      <CodeWordsCard found={words} />
      {error ? <p className="border-b border-line px-3 py-2 text-xs text-danger">{path} can’t be read now: {error}</p> : null}
      {loaded ? (
        <Section title="Screen part" icon={LayoutTemplate} storageKey="inspector.ui-node">
          <NodeSettings path={path} id={node} saidByCode={words.length > 0} key={`${path}#${ui.node}`} />
        </Section>
      ) : null}
    </div>
  )
}

/** Where code-made UI sits, set by hand (`uiPlace` on its object): the same handles in the game, these fields here. */
function CodePlaceFields({ owner, keyName }: { owner: string; keyName: string }) {
  // The stored component (its identity stays while unchanged), read as places below.
  const stored = useSceneStore((s) => (s.doc ? (findEntity(s.doc, owner)?.components as Record<string, unknown> | undefined)?.uiPlace : undefined))
  const place = useMemo(() => uiPlaceOf({ uiPlace: stored })?.[keyName] ?? null, [stored, keyName])
  const uiRect = usePauseEdit((s) => s.uiRect)
  const view = usePauseEdit((s) => s.view?.size ?? null)
  // Not chosen yet: it grows from the corner or edge of the view it is nearest to (as its handle does).
  const p = place ?? { at: 'auto' as const, x: 0, y: 0, size: 1 }
  const growsFrom = p.at === 'auto' ? codeAnchor({ kind: 'code', owner, key: keyName }, uiRect, view) : p.at
  const what = keyName.replace(/#\d+$/, '')
  const label = `Place ${what}’s UI`
  const gesture = makeGesture<typeof p>({ label: () => label, apply: (d, value) => writeCodePlace(d, owner, keyName, value) })
  return (
    <Section title="Place and size" icon={Move} storageKey="inspector.ui-code-place" actions={place ? <IconButton label="As the code made it" icon={RotateCcw} size="sm" onClick={() => gesture.commit({ ...p, x: 0, y: 0, size: 1 })} /> : undefined}>
      <div className="flex flex-col gap-1 [--field-label-width:84px]">
        <p className="pb-1 text-2xs text-fg-subtle">Drag it in the game, or its corner to size it. The code is not changed.</p>
        <Field label="Grows from">
          <AnchorPicker value={growsFrom} onChange={(at) => gesture.commit({ ...p, at })} />
        </Field>
        <Field label="Shift">
          <div className="flex min-w-0 flex-1 gap-1">
            <NumberField aria-label="Shift right" label="X" value={p.x} min={-100} max={100} step={0.5} unit="%" onScrubStart={() => gesture.begin()} onChange={(x) => gesture.live({ ...p, x })} onScrubEnd={(x) => gesture.end({ ...p, x })} onCommit={(x) => gesture.commit({ ...p, x })} />
            <NumberField aria-label="Shift up" label="Y" value={p.y} min={-100} max={100} step={0.5} unit="%" onScrubStart={() => gesture.begin()} onChange={(y) => gesture.live({ ...p, y })} onScrubEnd={(y) => gesture.end({ ...p, y })} onCommit={(y) => gesture.commit({ ...p, y })} />
          </div>
        </Field>
        <Field label="Size">
          <Slider aria-label="Size" value={p.size} min={0.2} max={4} step={0.05} withInput unit="×" marks={[1]} onReset={() => gesture.commit({ ...p, size: 1 })} onChangeStart={() => gesture.begin()} onChange={(size) => gesture.live({ ...p, size })} onChangeEnd={(size) => gesture.end({ ...p, size })} onCommit={(size) => gesture.commit({ ...p, size })} />
        </Field>
      </div>
    </Section>
  )
}

/** With nothing of the scene selected: the paused game's own selection, or null. */
export function PausedSelection() {
  const spawned = usePauseEdit((s) => s.spawned)
  const ui = usePauseEdit((s) => s.ui)
  const editing = usePauseEdit((s) => s.editing)
  if (!editing) return null
  if (ui) return <GameUiCard ui={ui} />
  if (spawned) return <MadeWhilePlaying hit={spawned} />
  return null
}

/** Nothing selected while paused: one line saying how to pick something. */
export function PausedEmptyHint() {
  const here = usePausedHere()
  if (!here) return null
  return (
    <p className="flex items-start gap-2 border-b border-line px-3 py-2 text-xs leading-4 text-fg-subtle">
      <MousePointerClick size={13} strokeWidth={ICON_STROKE} aria-hidden className="mt-px shrink-0 text-warning" />
      <span>Click anything in the paused game to change it, or pick it in the Objects panel.</span>
    </p>
  )
}
