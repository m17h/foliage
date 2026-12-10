/**
 * A behavior attached to the selection, shown as a card: its name, what it
 * does, and one plain control per parameter (grouped as the code declares).
 * The card is the user's whole view of the behavior's code.
 *
 * When the code is not available the card keeps the stored values safe and
 * offers the next step: wait (loading), see the problem (the code does not
 * build right now) or ask the AI to create the behavior (no such behavior).
 */
import { memo, useState } from 'react'
import { HelpButton } from '@/learn/HelpButton'
import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronRight, Ellipsis, FileCode, MessageSquareText, RotateCcw, Trash, TriangleAlert, WandSparkles, Zap } from 'lucide-react'
import { ENGINE_BEHAVIORS, isEngineSource } from '@shared/animator/rpc'
import { customizeBehavior } from '../animator/customize'
import type { BehaviorInfo } from '@shared/behavior'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  ICON_STROKE,
  IconButton,
  Section,
  Skeleton,
  Spinner,
  More,
  toast,
  Collapse,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { showConsole } from '@/shell/commands'
import { findBehavior, playStore, usePlayStore } from '@/store/play'
import { sceneStore } from '@/store/scene'
import { fixWithAi } from '../console'
import {
  cardState,
  formatStoredValue,
  groupParams,
  humanizeBehaviorName,
  isMoreGroup,
  moreHeading,
  paramShown,
  moveBehaviorPatch,
  removeBehaviorPatch,
  removeParamsPatch,
  unusedKeys,
} from './behavior-model'
import type { Overrides } from './behavior-model'
import { commitEntities, describeEntities, entityById, useEntitySlice } from './edit'
import { ParamRow } from './ParamControl'
import { LinksList } from './LinksList'
import { ANIMATIONS_GROUP, AnimationChoices, CHARACTER_2D_BEHAVIORS, Character2DCardTop } from '@/characters2d/CharacterCard'
import { PreviewScreensButton, SCREENS_BEHAVIORS } from '@/screens-preview/PreviewScreensButton'
import { CodeXml } from 'lucide-react'
import { behaviorCode, viewBehaviorCode } from '../code/code-actions'
import { CodeNumbersBlock, CodeNumbersMore, useCodeNumbers } from '@/live-numbers/CodeNumbers'

/** `"Player" (id player)` for each entity, for requests to the agent. */
export function describeForAgent(ids: readonly string[]): string {
  const doc = sceneStore.getState().doc
  const parts = ids.map((id) => {
    const entity = entityById(doc, id)
    return `"${entity?.name || id}" (id ${id})`
  })
  if (parts.length <= 1) return `the entity ${parts[0] ?? ''}`.trim()
  return `these entities: ${parts.join(', ')}`
}

function scenePath(): string {
  return sceneStore.getState().path ?? 'the open scene'
}

function GroupHeading({ children }: { children: ReactNode }) {
  return <h4 className="pt-2 pb-0.5 text-2xs font-semibold tracking-wide text-fg-subtle uppercase select-none">{children}</h4>
}

/** Values stored for parameters the code no longer declares: kept, out of the way, removable on purpose. */
function UnusedValues({ ids, name, keys, overrides }: { ids: readonly string[]; name: string; keys: string[]; overrides: Overrides | undefined }) {
  const [open, setOpen] = useState(false)
  if (!keys.length) return null
  const remove = () =>
    commitEntities(
      () => `Remove unused values of ${humanizeBehaviorName(name)} on ${describeEntities(ids)}`,
      ids,
      (e) => removeParamsPatch(e, name, keys),
    )
  return (
    <div className="mt-1.5 border-t border-line pt-1.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-6 w-full min-w-0 items-center gap-1 rounded-sm text-left text-xs text-fg-subtle hover:text-fg-muted"
      >
        <ChevronRight size={12} strokeWidth={2} aria-hidden className={cn('shrink-0 transition-transform duration-100', open && 'rotate-90')} />
        <span className="truncate">
          {keys.length === 1 ? '1 saved value isn’t used' : `${keys.length} saved values aren’t used`} by this behavior anymore
        </span>
      </button>
      <Collapse open={open}>
        <div className="flex flex-col gap-1.5 pt-1 pl-4">
          <p className="text-xs text-fg-subtle">
            The behavior’s code no longer has these settings. They are kept in case it gets them back.
          </p>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 rounded-md border border-line bg-raised px-2 py-1.5 font-mono text-2xs leading-4">
            {keys.map((key) => (
              <div key={key} className="contents">
                <dt className="truncate text-fg-subtle">{key}</dt>
                <dd className="truncate text-fg-muted selectable" title={formatStoredValue(overrides?.[key])}>
                  {ids.length > 1 ? '…' : formatStoredValue(overrides?.[key])}
                </dd>
              </div>
            ))}
          </dl>
          <div>
            <Button size="sm" variant="ghost" icon={Trash} onClick={remove}>
              Remove {keys.length === 1 ? 'it' : 'them'}
            </Button>
          </div>
        </div>
      </Collapse>
    </div>
  )
}

function StatusBox({ tone, icon, children, actions }: { tone: 'muted' | 'warning'; icon: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <div
      className={cn(
        'flex flex-col gap-2 rounded-md border px-2.5 py-2',
        tone === 'warning' ? 'border-[color-mix(in_srgb,var(--color-warning)_30%,transparent)] bg-warning-soft' : 'border-line bg-raised',
      )}
    >
      <div className="flex gap-2">
        <span className={cn('mt-0.5 flex shrink-0', tone === 'warning' ? 'text-warning' : 'text-fg-subtle')}>{icon}</span>
        <div className="flex min-w-0 flex-col gap-0.5 text-xs text-fg-muted">{children}</div>
      </div>
      {actions ? <div className="flex flex-wrap gap-1.5 pl-5.5">{actions}</div> : null}
    </div>
  )
}

function keptNote(count: number): string | null {
  if (!count) return null
  return count === 1 ? 'Its 1 saved setting is kept.' : `Its ${count} saved settings are kept.`
}

function askToCreate(name: string, ids: readonly string[], overrides: Overrides | undefined) {
  const settings = overrides && Object.keys(overrides).length ? ` It already has these saved settings: ${JSON.stringify(overrides)}.` : ''
  draftAgentRequest(
    `Create a behavior named "${name}" for my game. It is already attached to ${describeForAgent(ids)} in ${scenePath()}.${settings}\n\nWhat it should do: `,
  )
}

function fixBuild() {
  const entry = [...playStore.getState().console].reverse().find((e) => e.source === 'build' && e.level === 'error')
  if (entry) fixWithAi(entry)
  else draftAgentRequest("My game's code doesn't build right now. Please find the problem and fix it.")
}

export const BehaviorCard = memo(function BehaviorCard({
  name,
  ids,
  index,
  count,
}: {
  name: string
  ids: readonly string[]
  /** Position among the primary entity's behaviors (execution order). */
  index: number
  count: number
}) {
  const info = usePlayStore((s) => findBehavior(s.behaviors, name))
  const loaded = usePlayStore((s) => s.behaviorsLoaded)
  const buildStatus = usePlayStore((s) => s.buildStatus)
  const overridesList = useEntitySlice(ids, (e) => e.components.behaviors?.[name])
  const state = cardState(info, loaded, buildStatus)
  const title = humanizeBehaviorName(name)
  const primary = overridesList[overridesList.length - 1]
  const storedCount = primary ? Object.keys(primary).length : 0

  const declared = info ? Object.keys(info.params) : []
  const changedCount = info ? declared.filter((k) => overridesList.some((o) => o && Object.hasOwn(o, k))).length : 0
  const unused = info ? unusedKeys(info, primary) : []

  const resetAll = () =>
    commitEntities(() => `Reset ${title} on ${describeEntities(ids)}`, ids, (e) => removeParamsPatch(e, name, declared))
  const remove = () => commitEntities(() => `Remove ${title} from ${describeEntities(ids)}`, ids, (e) => removeBehaviorPatch(e, name))
  const move = (direction: -1 | 1) =>
    commitEntities(() => `Move ${title} ${direction < 0 ? 'up' : 'down'}`, ids, (e) => moveBehaviorPatch(e, name, direction))
  const fromEngine = isEngineSource(info?.source)
  const customized = !!info && !fromEngine && (ENGINE_BEHAVIORS as readonly string[]).includes(name)
  const customize = () =>
    void customizeBehavior(name).then(
      (r) =>
        r.created
          ? toast.success(`${title} now belongs to this project`, { description: `Its code is in ${r.path}. Change it there (or ask the AI); this project uses it instead of the engine’s.` })
          : toast.info(`${r.path} already exists`, { description: 'The project’s own version is used; it was left as it is.' }),
      (error: unknown) => toast.error('The behavior could not be copied', { description: error instanceof Error ? error.message : String(error) }),
    )
  const askToChange = () =>
    draftAgentRequest(
      `Change the ${name} behavior${info?.source ? ` (${info.source})` : ''}, used by ${describeForAgent(ids)} in ${scenePath()}.\n\nWhat I want: `,
    )

  return (
    <Section
      title={title}
      icon={<Zap size={14} strokeWidth={ICON_STROKE} className="text-accent-hover" aria-hidden />}
      storageKey={`inspector.behavior.${name}`}
      help={<HelpButton topic="place.behavior" />}
      actions={
        <>
          {changedCount > 0 ? (
            <span className="mr-0.5 hidden text-2xs text-fg-subtle tabular @min-[300px]:inline" title="Settings changed from the behavior's defaults">
              {changedCount} changed
            </span>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label={`${title} options`} icon={Ellipsis} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuItem icon={RotateCcw} disabled={changedCount === 0} onSelect={resetAll}>
                Reset all to defaults
              </DropdownMenuItem>
              <DropdownMenuItem icon={MessageSquareText} disabled={state !== 'ready'} onSelect={askToChange}>
                Ask AI to change it…
              </DropdownMenuItem>
              {behaviorCode(info?.source, name) ? (
                <DropdownMenuItem icon={CodeXml} onSelect={() => viewBehaviorCode(info?.source, name)}>
                  View code
                </DropdownMenuItem>
              ) : null}
              {fromEngine ? (
                <DropdownMenuItem icon={FileCode} onSelect={customize}>
                  Customize this behavior
                </DropdownMenuItem>
              ) : null}
              {count > 1 && ids.length === 1 ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem icon={ArrowUp} disabled={index === 0} onSelect={() => move(-1)}>
                    Run earlier
                  </DropdownMenuItem>
                  <DropdownMenuItem icon={ArrowDown} disabled={index === count - 1} onSelect={() => move(1)}>
                    Run later
                  </DropdownMenuItem>
                </>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem icon={Trash} danger onSelect={remove}>
                Remove behavior
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
      // Behavior labels come from code and run longer than built-in ones ("Mouse sensitivity").
      contentClassName="[--field-label-width:clamp(80px,38%,112px)] @max-[300px]:[--field-label-width:42%]"
    >
      {state === 'ready' && info ? (
        <>
          {customized ? (
            <p className="text-2xs text-fg-subtle" title={`${info.source} replaces the ${name} that comes with the engine`}>
              Customized in this project · {info.source}
            </p>
          ) : null}
          <ReadyBody info={info} name={name} title={title} ids={ids} overridesList={overridesList} unused={unused} />
        </>
      ) : state === 'loading' ? (
        <div className="flex flex-col gap-2 py-0.5" aria-busy>
          <div className="flex items-center gap-2 text-xs text-fg-subtle">
            <Spinner size={12} label={null} />
            Loading this behavior’s settings…
          </div>
          <Skeleton className="h-3 w-3/4" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ) : state === 'broken' ? (
        <StatusBox
          tone="warning"
          icon={<TriangleAlert size={13} strokeWidth={2} aria-hidden />}
          actions={
            <>
              <Button size="sm" variant="accent" icon={WandSparkles} onClick={fixBuild}>
                Fix with AI
              </Button>
              <Button size="sm" variant="ghost" onClick={showConsole}>
                Show problem
              </Button>
            </>
          }
        >
          <p className="font-medium text-fg">The game’s code has a problem right now</p>
          <p>
            This behavior’s settings come back once it’s fixed. {keptNote(storedCount)}
          </p>
        </StatusBox>
      ) : (
        <StatusBox
          tone="muted"
          icon={<TriangleAlert size={13} strokeWidth={2} aria-hidden />}
          actions={
            <>
              <Button size="sm" variant="accent" icon={WandSparkles} onClick={() => askToCreate(name, ids, primary)}>
                Ask AI to create it
              </Button>
              <Button size="sm" variant="ghost" icon={Trash} onClick={remove}>
                Remove
              </Button>
            </>
          }
        >
          <p className="font-medium text-fg">No behavior called “{name}” exists</p>
          <p>
            It may have been renamed or deleted from the game’s code. {keptNote(storedCount)}
          </p>
        </StatusBox>
      )}
    </Section>
  )
})

function ReadyBody({
  info,
  name,
  title,
  ids,
  overridesList,
  unused,
}: {
  info: BehaviorInfo
  name: string
  title: string
  ids: readonly string[]
  overridesList: readonly (Overrides | undefined)[]
  unused: string[]
}) {
  const primary = overridesList[overridesList.length - 1]
  // Settings that don't apply now (their `when`) are hidden; groups named "More: …" go inside the one More.
  const groups = groupParams(info.params)
    .map((g) => ({ ...g, keys: g.keys.filter((k) => paramShown(info.params[k]!, info.params, primary)) }))
    .filter((g) => g.keys.length > 0)
  const moreGroups = groups.filter((g) => isMoreGroup(g.title))
  const moreCount = moreGroups.reduce((n, g) => n + g.keys.length, 0)
  const firstMore = groups.findIndex((g) => isMoreGroup(g.title))
  const shown = groups.filter((g, i) => !isMoreGroup(g.title) || i === firstMore)
  const row = (key: string) => <ParamRow key={key} ids={ids} behavior={name} behaviorTitle={title} paramKey={key} spec={info.params[key]!} overridesList={overridesList} />
  // Values written in its code (Live numbers): after its settings; the rest in the same More.
  const code = useCodeNumbers(info.source, name)
  const codeCount = code.rows.length + code.extra.length
  const more =
    moreGroups.length || code.extra.length ? (
      // Groups the code names "More" (and "More: Fighting"...) and the rest of its code's values: the app's one disclosure, remembered per behavior.
      <More key="more-settings" id={`behavior.${name}`} count={moreCount + code.extra.length}>
        {[...moreGroups].sort((a, b) => Number(a.title !== 'More') - Number(b.title !== 'More')).map((g) =>
          g.title === 'More' ? (
            g.keys.map(row)
          ) : (
            <div key={g.title} role="group" aria-label={moreHeading(g.title) ?? undefined} className="flex flex-col gap-1 pt-1">
              <GroupHeading>{moreHeading(g.title)}</GroupHeading>
              {g.keys.map(row)}
            </div>
          ),
        )}
        <CodeNumbersMore numbers={code} />
      </More>
    ) : null
  return (
    <>
      {info.description ? <p className="pb-1 text-xs text-fg-subtle">{info.description}</p> : null}
      {groups.length === 0 && codeCount === 0 ? <p className="text-xs text-fg-faint">This behavior has no settings to tune.</p> : null}
      {/* The engine's 2D characters: how they move, their art, which animation plays when (characters2d). */}
      {(CHARACTER_2D_BEHAVIORS as readonly string[]).includes(name) && info.source.startsWith('engine:') ? <Character2DCardTop name={name} ids={ids} /> : null}
      {/* The game rules' screens, the HUD and their style: see and arrange them over the world (screens-preview). */}
      {SCREENS_BEHAVIORS.includes(name) ? <PreviewScreensButton behavior={name} file={name === 'UiScreen' ? primary?.file : name === 'Hud' ? primary?.layout : undefined} /> : null}
      {[...shown].filter((g) => !isMoreGroup(g.title)).sort((a, b) => Number(a.title === ANIMATIONS_GROUP) - Number(b.title === ANIMATIONS_GROUP)).map((group) => {
        if (group.title === ANIMATIONS_GROUP && (CHARACTER_2D_BEHAVIORS as readonly string[]).includes(name))
          return <AnimationChoices key="animations" name={name} ids={ids} info={info} keys={group.keys} overridesList={overridesList} />
        const rows = group.keys.map((key) => (
          <ParamRow
            key={key}
            ids={ids}
            behavior={name}
            behaviorTitle={title}
            paramKey={key}
            spec={info.params[key]!}
            overridesList={overridesList}
          />
        ))
        return (
          <div key={group.title ?? ''} role={group.title ? 'group' : undefined} aria-label={group.title ?? undefined} className="flex flex-col gap-1">
            {group.title ? <GroupHeading>{group.title}</GroupHeading> : null}
            {rows}
          </div>
        )
      })}
      <CodeNumbersBlock numbers={code} />
      {more}
      <LinksList ids={ids} info={info} />
      <UnusedValues ids={ids} name={name} keys={unused} overrides={primary} />
    </>
  )
}
