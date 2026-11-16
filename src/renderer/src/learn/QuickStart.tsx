/**
 * The first time Foliage opens (no projects yet): three ways to something
 * moving on screen in under a minute, each one click. Play a demo (it opens
 * and plays), start a 2D game or a 3D game (a project is made in the usual
 * place, a playable character added and the game started). Each ends with a
 * note pointing at Make in the title bar.
 */
import { useState } from 'react'
import { Box, Gamepad2, Play, Square } from 'lucide-react'
import { Spinner, toast } from '@/components/ui'
import type { DemoId } from '@shared/demos'
import { cn } from '@/lib/cn'
import { bridge } from '@/lib/bridge'
import { chooseAdd } from '@/shell/AddMenu'
import { openDemo } from '@/shell/Demos'
import { togglePlay } from '@/shell/commands'
import { shellStore } from '@/shell/shell-store'
import { playStore } from '@/store/play'
import { projectStore, useProjectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { HowToPicture } from './Preview'

type Start = 'demo' | '2d' | '3d'

const KEYS: Record<Start, string> = {
  demo: 'Arrows or A and D run, Space jumps.',
  '2d': 'A and D (or the arrows) run, Space jumps.',
  '3d': 'WASD runs, Space jumps, the mouse looks around.',
}

/** Waits until a project's scene is open (or gives up after a while). */
async function sceneReady(ms = 20000): Promise<boolean> {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (projectStore.getState().project && sceneStore.getState().doc && !projectStore.getState().busy) return true
    await new Promise((r) => setTimeout(r, 120))
  }
  return false
}

/** Plays the open game and says how to play it, with Make one click away. */
async function playAndTell(start: Start) {
  await new Promise((r) => setTimeout(r, 400))
  if (playStore.getState().status === 'stopped') togglePlay()
  toast("You're playing", {
    id: 'quick-start',
    description: `${KEYS[start]} F5 stops. Then see everything you can make: Make, in the title bar.`,
    action: { label: 'Open Make', onClick: () => shellStore.getState().setScreen('make') },
    duration: 14000,
  })
}

/** Makes a project from a template in the usual place, under a free name. */
async function createQuick(template: '2d' | '3d'): Promise<boolean> {
  const parentDir = await bridge.invoke('project:getDefaultParentDir')
  const base = template === '2d' ? 'My 2D game' : 'My 3D game'
  for (let n = 1; n <= 40; n++) {
    const name = n === 1 ? base : `${base} ${n}`
    if (await projectStore.getState().create({ name, parentDir, template })) return true
    const error = projectStore.getState().error ?? ''
    if (!/already exists/i.test(error)) return false
    projectStore.getState().clearError()
  }
  return false
}

export async function quickStart(start: Start, demo: DemoId = 'lantern-hollow'): Promise<void> {
  if (start === 'demo') {
    await openDemo(demo)
    // A copy that exists already asks first (open it, or a fresh one); playing waits for that answer.
  } else if (!(await createQuick(start))) return
  if (!(await sceneReady())) return
  if (start !== 'demo') chooseAdd('playable-character')
  await playAndTell(start)
}

const CHOICES: { id: Start; title: string; line: string; icon: typeof Play }[] = [
  { id: 'demo', title: 'Play a demo', line: 'A finished little pixel platformer. Play it, then take it apart.', icon: Gamepad2 },
  { id: '2d', title: 'Start a 2D game', line: 'A new project with a character you can run and jump with.', icon: Square },
  { id: '3d', title: 'Start a 3D game', line: 'A new 3D project with a character to run around.', icon: Box },
]

export function QuickStart() {
  const busy = useProjectStore((s) => s.busy)
  const [starting, setStarting] = useState<Start | null>(null)
  const go = (id: Start) => {
    setStarting(id)
    void quickStart(id).finally(() => setStarting(null))
  }
  return (
    <section aria-label="Start here" className="flex flex-col">
      <h2 className="mb-2 px-1 text-xs font-semibold tracking-wide text-fg-subtle uppercase">Start here</h2>
      <div className="flex flex-col gap-2">
        {CHOICES.map((choice) => {
          const Icon = choice.icon
          return (
            <button
              key={choice.id}
              type="button"
              disabled={busy || starting !== null}
              onClick={() => go(choice.id)}
              data-testid={`quick-${choice.id}`}
              className={cn('group/quick flex items-center gap-3 rounded-lg border border-line bg-panel p-2 text-left transition-colors', 'hover:border-line-strong hover:bg-hover disabled:opacity-70')}
            >
              <HowToPicture
                preview={choice.id === 'demo' ? { kind: 'demo', id: 'lantern-hollow' } : choice.id === '2d' ? { kind: 'drawn', id: 'play' } : { kind: 'mood', id: 'golden-hour' }}
                className="aspect-video w-28 shrink-0 rounded-md border border-line"
              />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-center gap-1.5 text-sm font-medium text-fg">
                  <Icon size={14} strokeWidth={1.75} aria-hidden className="text-fg-subtle" />
                  {choice.title}
                </span>
                <span className="text-xs text-fg-subtle">{choice.line}</span>
              </span>
              {starting === choice.id ? <Spinner size={14} /> : <Play size={14} strokeWidth={1.75} aria-hidden className="mr-1 shrink-0 text-fg-faint group-hover/quick:text-accent" />}
            </button>
          )
        })}
      </div>
      <p className="mt-3 px-1 text-xs text-fg-faint">One click each; you can change everything after.</p>
    </section>
  )
}
