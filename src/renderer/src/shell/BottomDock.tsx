/**
 * Bottom dock: Assets and Console as tabs, and Code while a file is open in the code view. The tab strip sits in the header
 * row of whichever panel is showing, so the dock spends no extra height on
 * it. Both panels stay mounted (the hidden one keeps its folder, scroll
 * position and filters); only the visible one receives the tab strip.
 */
import { useEffect, useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { Clapperboard, FileCode, FolderTree, SquareTerminal } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { ICON_STROKE, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { AssetsPanel } from '@/panels/assets'
import { ConsolePanel } from '@/panels/console'
import { CodePanel } from '@/panels/code/CodePanel'
import { useCodeView } from '@/panels/code/code-store'
import { useUnreadErrors } from '@/panels/console/console-store'
import { SequencePanel } from '@/sequences/SequencePanel'
import { useSequenceView } from '@/sequences/store'
import { BOTTOM_TABS, useEditorStore, type BottomTab } from '@/store/editor'
import { shortcutOf, type CommandId } from './commands'

const TAB_META: Record<BottomTab, { label: string; icon: LucideIcon; command?: CommandId }> = {
  assets: { label: 'Assets', icon: FolderTree, command: 'panel.bottom' },
  console: { label: 'Console', icon: SquareTerminal, command: 'panel.console' },
  code: { label: 'Code', icon: FileCode },
  sequence: { label: 'Sequence', icon: Clapperboard },
}

/** The dock's tabs now: Code only while a file is open in the code view, Sequence while a sequence is open. */
function useDockTabs(): readonly BottomTab[] {
  const codeOpen = useCodeView((s) => s.target !== null)
  const sequenceOpen = useSequenceView((s) => s.id !== null)
  return BOTTOM_TABS.filter((id) => (id !== 'code' || codeOpen) && (id !== 'sequence' || sequenceOpen))
}

/** The tab showing: a "code" tab with no file open (or "sequence" with none open) shows Assets. */
function useShownTab(): BottomTab {
  const tab = useEditorStore((s) => s.bottomTab)
  const codeOpen = useCodeView((s) => s.target !== null)
  const sequenceOpen = useSequenceView((s) => s.id !== null)
  return (tab === 'code' && !codeOpen) || (tab === 'sequence' && !sequenceOpen) ? 'assets' : tab
}

/** Set when the user switches tabs from the strip, so the strip in the newly shown panel takes focus. */
let refocusTab = false

function DockTabs() {
  const tab = useShownTab()
  const shown = useDockTabs()
  const setTab = useEditorStore((s) => s.setBottomTab)
  const unread = useUnreadErrors()
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!refocusTab) return
    refocusTab = false
    listRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus()
  }, [])

  const select = (next: BottomTab, fromKeyboard: boolean) => {
    if (next === tab) return
    refocusTab = fromKeyboard || listRef.current?.contains(document.activeElement) === true
    setTab(next)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = shown.indexOf(tab)
    let next: number | null = null
    if (event.key === 'ArrowRight') next = (index + 1) % shown.length
    else if (event.key === 'ArrowLeft') next = (index - 1 + shown.length) % shown.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = shown.length - 1
    if (next === null) return
    event.preventDefault()
    select(shown[next]!, true)
  }

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label="Bottom panel"
      onKeyDown={onKeyDown}
      className="-mb-px flex shrink-0 items-stretch gap-4 self-stretch"
    >
      {shown.map((id) => {
        const meta = TAB_META[id]
        const active = id === tab
        const Icon = meta.icon
        const badge = id === 'console' && unread > 0 ? unread : null
        return (
          <Tooltip key={id} content={meta.label} shortcut={meta.command ? shortcutOf(meta.command) : undefined} side="top">
            <button
              type="button"
              role="tab"
              id={`dock-tab-${id}`}
              aria-selected={active}
              aria-controls={`dock-panel-${id}`}
              aria-label={badge ? `${meta.label}, ${badge} new ${badge === 1 ? 'error' : 'errors'}` : meta.label}
              tabIndex={active ? 0 : -1}
              onClick={() => select(id, false)}
              className={cn(
                'flex items-center gap-1.5 border-y-2 border-transparent text-sm whitespace-nowrap select-none',
                'transition-colors duration-100 ease-out',
                active ? 'border-b-accent text-fg' : 'text-fg-subtle hover:text-fg-muted',
              )}
            >
              <Icon size={14} strokeWidth={ICON_STROKE} aria-hidden className={active ? 'text-fg-subtle' : undefined} />
              {meta.label}
              {badge ? (
                <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-2xs leading-none font-semibold text-white tabular">
                  {badge > 99 ? '99+' : badge}
                </span>
              ) : null}
            </button>
          </Tooltip>
        )
      })}
    </div>
  )
}

export function BottomDock() {
  const tab = useShownTab()
  const codeOpen = useCodeView((s) => s.target !== null)
  const sequenceOpen = useSequenceView((s) => s.id !== null)
  return (
    <div className="h-full min-h-0">
      <div id="dock-panel-assets" role="tabpanel" aria-labelledby="dock-tab-assets" hidden={tab !== 'assets'} className="dock-tab h-full min-h-0">
        <AssetsPanel tabs={tab === 'assets' ? <DockTabs /> : undefined} />
      </div>
      <div id="dock-panel-console" role="tabpanel" aria-labelledby="dock-tab-console" hidden={tab !== 'console'} className="dock-tab h-full min-h-0">
        <ConsolePanel tabs={tab === 'console' ? <DockTabs /> : undefined} active={tab === 'console'} />
      </div>
      {codeOpen ? (
        <div id="dock-panel-code" role="tabpanel" aria-labelledby="dock-tab-code" hidden={tab !== 'code'} className="dock-tab h-full min-h-0">
          <CodePanel tabs={tab === 'code' ? <DockTabs /> : undefined} />
        </div>
      ) : null}
      {sequenceOpen ? (
        <div id="dock-panel-sequence" role="tabpanel" aria-labelledby="dock-tab-sequence" hidden={tab !== 'sequence'} className="dock-tab h-full min-h-0">
          <SequencePanel tabs={tab === 'sequence' ? <DockTabs /> : undefined} />
        </div>
      ) : null}
    </div>
  )
}
