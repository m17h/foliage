/**
 * Find anything (Mod+K): one searchable list of every command, everything
 * the Add menu can make, what can be added to the selected object and every
 * screen. Each row teaches its shortcut and where it also lives, so the
 * palette is a way in to the app's depth, never the only way to a feature.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Command as CommandIcon, Lightbulb, Plus } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { BUILTIN_COMPONENT_KEYS } from '@shared/scene'
import { Dialog, DialogContent, SearchList, formatShortcut } from '@/components/ui'
import type { SearchListItem } from '@/components/ui'
import { sceneStore, useSceneStore } from '@/store/scene'
import { BUILTIN_META, addComponent } from '@/panels/inspector/section-kit'
import { allAddItems } from './add-items'
import { addItemIcon, chooseAdd, useSceneKind } from './AddMenu'
import { COMMANDS, canRun, getCommand, runCommand, type CommandCategory, type CommandId } from './commands'
import type { PaletteEntry } from './palette'
import { worldPaletteRows } from '@/world/palette'
import { useShellStore } from './shell-store'
// How-to answers to questions ("dead cells", "make it rain"): learn/find.ts.
import { findAll } from '@/learn/find'
import { allHowTos, howTo, type HowTo } from '@/learn/howto'
import { FindAnswer } from '@/learn/FindAnswer'
import '@/learn/entries'

/** Where each kind of command also lives, taught on every row. */
const WHERE: Record<CommandCategory, string> = {
  File: 'File menu',
  Edit: 'Edit menu',
  Tools: 'Toolbar',
  View: 'View menu',
  Play: 'Play menu and toolbar',
  Screens: 'Title bar',
  Panels: 'View menu and title bar',
  Agent: 'View menu',
  Help: 'Help menu',
}

/** Words people may type for a command, beyond its label. */
const KEYWORDS: Partial<Record<CommandId, string>> = {
  'panel.hierarchy': 'hierarchy tree scene list objects panel',
  'panel.bottom': 'files project folder browser',
  'panel.console': 'log errors output messages',
  'panel.inspector': 'properties settings details',
  'panel.agent': 'agent chat claude assistant',
  'agent.focus': 'agent chat claude prompt',
  'view.plan': 'board story quests ideas cards',
  'view.make': 'make create build gallery features everything possible what can i start new ideas',
  'view.controls': 'keys input bindings controller gamepad keyboard',
  'view.data': 'database items weapons armor enemies stats table spreadsheet inventory equipment slots values music sounds songs audio soundtrack',
  'view.sliders': 'sliders slider toggles switches controls knobs tweak tune buttons filters custom panel',
  'view.world': 'scene editor viewport',
  'app.settings': 'preferences 3d tools blender connections pixellab token download',
  'app.updates': 'update upgrade new newest latest version release',
  'tool.toggleSpace': 'world local space transform axes',
  'tool.toggleSnap': 'grid magnet',
  'play.toggle': 'run start test game',
  'play.frameTime': 'fps frame rate performance speed slow lag stutter profiler cpu gpu draw calls',
  'play.replay': 'record keyboard debug inspect rewind timeline collision gameplay compare',
  'play.checks': 'test game playtest steps input events score health inventory check result',
  'play.lessShaking': 'screen shake flash flashing accessibility motion sickness photosensitive calm hit stop',
  'play.walkable': 'navmesh navigation walkable path finding enemy cannot reach stuck route ai debug',
  'edit.duplicate': 'copy another one more of the same clone',
  'file.reveal': 'explorer finder file manager',
  'file.import': 'bring in images models',
  'view.toggle2d': 'flat',
  'view.hidePanels': 'focus the world fullscreen full screen maximize bigger viewport zen distraction free show panels',
}

const PALETTE_SKIP = new Set<CommandId>(['help.palette', 'panel.console.show'])

interface Row extends PaletteEntry {
  icon?: LucideIcon
  group: string
  run: () => void
}

/** Headings of the list before anything is typed, in this order. */
const GROUP_ORDER = ['Play', 'Screens', 'Add to the scene', 'Add to the selection', 'Edit', 'Tools', 'View', 'Panels', 'AI', 'Project', 'Help']
const GROUP_OF: Record<CommandCategory, string> = {
  Play: 'Play',
  Screens: 'Screens',
  Edit: 'Edit',
  Tools: 'Tools',
  View: 'View',
  Panels: 'Panels',
  Agent: 'AI',
  File: 'Project',
  Help: 'Help',
}

function useRows(open: boolean): Row[] {
  const kind = useSceneKind()
  const hasScene = useSceneStore((s) => s.doc !== null)
  const selection = useSceneStore((s) => s.selection)
  const components = useSceneStore((s) => (s.selection.length ? s.doc?.entities.find((e) => e.id === s.selection[s.selection.length - 1])?.components : undefined))
  return useMemo(() => {
    if (!open) return []
    const rows: Row[] = []
    if (hasScene) {
      for (const item of allAddItems(kind)) {
        rows.push({
          id: `add:${item.id}`,
          label: item.preset ? `Add ${item.label.charAt(0).toLowerCase()}${item.label.slice(1)}` : item.label,
          where: 'Add menu',
          keywords: `add new create ${item.keywords}`,
          icon: addItemIcon(item.id),
          group: 'Add to the scene',
          run: () => chooseAdd(item.id),
        })
      }
      // Starter kit pieces and the project's reusable objects (world/palette.ts).
      if (kind === '3d') rows.push(...worldPaletteRows())
      if (selection.length && components) {
        for (const key of BUILTIN_COMPONENT_KEYS) {
          if (components[key]) continue
          const meta = BUILTIN_META[key]
          rows.push({
            id: `component:${key}`,
            label: `Add ${meta.noun} to the selection`,
            where: 'Inspector, Add',
            keywords: `${key} component ${meta.description}`,
            icon: meta.icon,
            group: 'Add to the selection',
            run: () => addComponent(key, sceneStore.getState().selection),
          })
        }
      }
    }
    for (const id of Object.keys(COMMANDS) as CommandId[]) {
      // What can't run right now is left out: the palette lists what you can do.
      if (PALETTE_SKIP.has(id) || !canRun(id)) continue
      const command = getCommand(id)
      rows.push({
        id,
        label: command.label,
        where: (command as { where?: string }).where ?? WHERE[command.category],
        keywords: KEYWORDS[id] ?? (command as { keywords?: string }).keywords,
        shortcut: command.keys?.[0],
        group: GROUP_OF[command.category],
        run: command.run,
      })
    }
    return rows.sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group))
  }, [open, kind, hasScene, selection, components])
}

/** Commands ranked as before, with how-to answers among them (learn/find.ts). */
const rankWithAnswers = (kind: '2d' | '3d' | null) => (items: readonly SearchListItem[], needle: string) => {
  const byId = new Map(items.map((item) => [item.value, item]))
  const entries = items.map((item) => ({ id: item.value, label: item.label, where: item.description ?? '', keywords: item.keywords, disabled: item.disabled }))
  return findAll(entries, allHowTos(), needle, kind).map((found): SearchListItem =>
    found.kind === 'command'
      ? byId.get(found.row.id)!
      : { value: `howto:${found.entry.id}`, label: found.entry.title, description: `How to · ${found.entry.where}`, icon: Lightbulb, iconClassName: 'text-accent', hint: 'Answer' },
  )
}

/**
 * Where focus was when the palette opened (a field, the game's frame...),
 * read synchronously as the store changes, before the dialog takes focus.
 */
let focusBeforeOpen: HTMLElement | null = null
useShellStore.subscribe((state, prev) => {
  if (!state.paletteOpen || prev.paletteOpen) return
  const active = document.activeElement
  focusBeforeOpen = active instanceof HTMLElement && active !== document.body ? active : null
})

export function CommandPalette() {
  const open = useShellStore((s) => s.paletteOpen)
  const setOpen = useShellStore((s) => s.setPaletteOpen)
  const rows = useRows(open)
  const ran = useRef(false)
  const [answer, setAnswer] = useState<HowTo | null>(null)
  const kind = useSceneStore((s) => (s.doc ? (s.doc.mode === '2d' ? '2d' : '3d') : null))
  const rank = useCallback((list: readonly SearchListItem[], needle: string) => rankWithAnswers(kind)(list, needle), [kind])
  useEffect(() => {
    if (open) ran.current = false
    else setAnswer(null)
  }, [open])
  const items: SearchListItem[] = rows.map((row) => ({
    value: row.id,
    label: row.label,
    description: row.where,
    keywords: row.keywords,
    hint: row.shortcut ? formatShortcut(row.shortcut) : undefined,
    icon: row.icon ?? (row.id.startsWith('add:') ? Plus : CommandIcon),
    group: row.group,
  }))
  const choose = (value: string) => {
    if (value.startsWith('howto:')) {
      setAnswer(howTo(value.slice(6)) ?? null)
      return
    }
    const row = rows.find((r) => r.id === value)
    ran.current = true
    setOpen(false)
    // After the dialog has closed, so focus and menus behave as if clicked.
    if (!row) return
    requestAnimationFrame(() => (row.id in COMMANDS ? runCommand(row.id as CommandId) : row.run()))
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        title="Find anything"
        size="md"
        hideClose
        bodyClassName="px-2 pb-2"
        onEscapeKeyDown={(event) => {
          // Esc on an answer goes back to the results, the question still typed.
          if (!answer) return
          event.preventDefault()
          setAnswer(null)
        }}
        onCloseAutoFocus={(event) => {
          // A command that ran decides where focus goes; closing without one returns it.
          const target = focusBeforeOpen
          if (ran.current || !target || !target.isConnected) return
          event.preventDefault()
          target.focus({ preventScroll: true })
        }}
      >
        {open && answer ? (
          <FindAnswer
            entry={answer}
            onBack={() => setAnswer(null)}
            onDone={() => {
              ran.current = true
              setOpen(false)
            }}
          />
        ) : null}
        {open ? (
          <div className={answer ? 'hidden' : undefined}>
          <SearchList
            items={items}
            rank={rank}
            onSelect={choose}
            placeholder="Type what you want to do, or ask: add a light, make it rain, 3D to sprite…"
            aria-label="Commands"
            empty={`Nothing matches. Try another word, or ask the AI (${formatShortcut('Mod+L')}).`}
            maxHeight={380}
          />
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
