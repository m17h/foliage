/**
 * The workbench's stage: the effect playing on its own (stage.ts, the same
 * picture Claude's view_effect gets), with what to see it against and how,
 * above it, and the transport below it:
 *
 *   toolbar     2D pixel art or 3D, background (dark, light, the scene's),
 *               Move it (a line or a circle, to judge trails), Game size,
 *               Hold to see before (or hold B)
 *   transport   play and pause (Space), Play again for one-shots, the scrub
 *               bar (the same moment every time: fixed seed), speed 1×, ½×, ¼×
 *
 * An effect with an impact shakes and flashes the stage a little when it
 * starts (or bursts) and holds still for its freeze, so its feel can be
 * judged here; with reduced motion the stage does not shake and the flash
 * is faint.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Eye, Monitor, Move, Pause, Play, RotateCcw } from 'lucide-react'
import { validateEffect, type EffectDoc, type Impact } from '@shared/effects/format'
import { sameValue } from '@shared/effects/edit'
import { impactAmounts } from '@shared/effects/impact'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  SegmentedControl,
  Slider,
  Tooltip,
  motionRef,
  Collapse,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { useSceneStore } from '@/store/scene'
import { scenePixelsPerUnit } from '@/world/placed-art'
import { editorPictures } from '../pictures'
import { STAGE_BACKGROUNDS } from '../stage'
import { motionSpan, STAGE_STEP, stageMotionKind, SWING_SPEED } from '../stage-time'
import { gameSize } from '../game-size'
import { sceneLook, sceneSet } from './scene-set'
import { WorkbenchPlayer, type PlayerSetup } from './player'
import { hiddenSet, SPEEDS, useWorkbench, workbenchStore, type MotionChoice, type Speed, type StageBackgroundChoice, type StageViewChoice } from './store'
import type { WorkbenchEffect } from './edit'
import { TakesButton, TakesStrip } from './TakesStrip'
import { useTakes } from './takes'

/** Screen pixels the stage moves at full shake (a hint of the game's shake, kept small). */
const STAGE_SHAKE_PX = 10

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Shakes and flashes the stage for an impact (the game's own amounts, on the stage's scale). */
function playStageImpact(impact: Impact, shakeEl: HTMLElement | null, flashEl: HTMLElement | null): void {
  const a = impactAmounts(impact, 1)
  const reduced = reducedMotion()
  if (shakeEl && impact.shake > 0 && !reduced) {
    const frames = 10
    const amp = impact.shake * STAGE_SHAKE_PX
    const keyframes = Array.from({ length: frames + 1 }, (_, i) => {
      const k = i === frames ? 0 : (1 - i / frames) ** 2
      const x = Math.round((Math.random() * 2 - 1) * amp * k)
      const y = Math.round((Math.random() * 2 - 1) * amp * k)
      return { transform: `translate(${x}px, ${y}px)` }
    })
    shakeEl.animate(keyframes, { duration: Math.max(80, a.shakeSeconds * 1000), easing: 'linear' })
  }
  if (flashEl && a.flash > 0) {
    flashEl.style.background = a.flashColor
    flashEl.animate([{ opacity: reduced ? a.flash * 0.35 : a.flash }, { opacity: 0 }], { duration: Math.max(60, a.flashSeconds * 1000), easing: 'ease-out' })
  }
}

const SPEED_LABELS: Record<Speed, string> = { 1: '1×', 0.5: '½×', 0.25: '¼×' }
const MOTION_LABELS: Record<MotionChoice, string> = { still: 'Still', line: 'Along a line', circle: 'In a circle', swing: 'Swinging, like a blade' }
const MOTION_SPEEDS = [
  { value: '1.5', label: 'Slow (1.5 m/s)' },
  { value: '4', label: 'Walking pace (4 m/s)' },
  { value: '10', label: 'Fast (10 m/s)' },
  { value: '25', label: 'Like a projectile (25 m/s)' },
]

/** The settings the stage is drawn with, from the workbench's choices and the scene. */
function useSetup(doc: EffectDoc | null): (PlayerSetup & { auto: StageViewChoice }) | null {
  const scene = useSceneStore((s) => s.doc)
  const s = useWorkbench()
  return useMemo(() => {
    if (!doc) return null
    const auto: StageViewChoice = scene?.mode === '2d' ? 'pixel' : '3d'
    const pixel = (s.view ?? auto) === 'pixel'
    const pixelsPerUnit = doc.pixel.pixelsPerUnit ?? (scene?.mode === '2d' ? scenePixelsPerUnit(scene) : null) ?? 16
    const set = s.background === 'scene' ? sceneSet(scene) : STAGE_BACKGROUNDS[s.background]
    const look = sceneLook(scene, pixel, s.background === 'scene')
    // A swing at walking pace is a quick blade (14 radians a second), faster speeds swing faster.
    const speed = s.motion === 'swing' ? Math.min(40, (SWING_SPEED * s.motionSpeed) / 4) : s.motionSpeed
    const motion = s.motion === 'still' ? null : { path: s.motion, speed, span: motionSpan(doc.extent) }
    const names = doc.emitters.map((e) => e.name)
    const hidden = hiddenSet(names, s.hidden, s.solo)
    const framing = s.gameSize ? { pxPerMeter: gameSize(scene, { entityId: s.target?.ids[0] ?? null, pixel, pixelsPerUnit }).pxPerMeter } : {}
    const plane2d = scene?.mode === '2d' && Math.hypot(...scene.gravity) < 1e-6 ? 'top' : 'side'
    return { doc, pixel, pixelsPerUnit, set, look, motion, hidden, framing, auto, plane2d }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, scene?.mode, scene?.gravity, scene?.environment, scene?.entities, s.view, s.background, s.motion, s.motionSpeed, s.hidden, s.solo, s.gameSize, s.target?.ids])
}

export function WorkbenchStage({ effect }: { effect: WorkbenchEffect }) {
  const doc = effect.doc
  const setup = useSetup(doc)
  const playing = useWorkbench((s) => s.playing)
  const speed = useWorkbench((s) => s.speed)
  const before = useWorkbench((s) => s.target?.before ?? null)
  const player = useMemo(() => new WorkbenchPlayer(), [])
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const flashRef = useRef<HTMLDivElement>(null)
  const [, setTick] = useState(0)
  const [holding, setHolding] = useState(false)

  const beforeDoc = useMemo(() => {
    if (!before || (effect.raw && sameValue(before, effect.raw))) return null
    const checked = validateEffect(before)
    return checked.ok ? checked.doc : null
  }, [before, effect.raw])

  useEffect(() => () => player.dispose(), [player])
  useEffect(() => {
    if (setup) player.update(setup)
  }, [player, setup])
  useEffect(() => player.setBefore(beforeDoc), [player, beforeDoc])
  useEffect(() => {
    player.speed = speed
  }, [player, speed])
  useEffect(() => {
    player.setPlaying(playing)
  }, [player, playing])
  useEffect(() => {
    player.showBefore = holding && !!beforeDoc
    player.dirty = true
  }, [player, holding, beforeDoc])
  // Its own pictures load (and change when drawn): draw again when they do.
  useEffect(() => {
    if (doc) void editorPictures.load(doc)
    return editorPictures.subscribe(() => (player.dirty = true))
  }, [player, doc])

  // The transport follows the player at most once a frame.
  useEffect(() => {
    let queued = false
    player.onChange = () => {
      if (queued) return
      queued = true
      requestAnimationFrame(() => {
        queued = false
        setTick((n) => n + 1)
      })
    }
    return () => {
      player.onChange = null
    }
  }, [player])

  // The effect's impact on the stage: a little shake and a flash when it starts or bursts.
  useEffect(() => {
    player.onImpact = (impact) => playStageImpact(impact, canvasRef.current, flashRef.current)
    return () => {
      player.onImpact = null
    }
  }, [player])

  // The canvas fills the stage at the screen's pixel density (pixel art stays crisp).
  useEffect(() => {
    const host = hostRef.current
    const canvas = canvasRef.current
    if (!host || !canvas) return
    const fit = () => {
      const ratio = window.devicePixelRatio || 1
      const w = Math.max(2, Math.floor(host.clientWidth * ratio))
      const h = Math.max(2, Math.floor(host.clientHeight * ratio))
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
        canvas.style.width = `${w / ratio}px`
        canvas.style.height = `${h / ratio}px`
        player.dirty = true
      }
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(host)
    return () => observer.disconnect()
  }, [player])

  // One frame at a time while the screen shows; nothing is drawn when nothing changed.
  useEffect(() => {
    let frame = 0
    let last = performance.now()
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      player.tick(dt)
      const canvas = canvasRef.current
      if (canvas && player.dirty) {
        try {
          player.draw(canvas)
        } catch (error) {
          console.warn('The effect stage could not draw', error)
          player.dirty = false
        }
      }
      frame = requestAnimationFrame(loop)
    }
    frame = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(frame)
  }, [player])

  // Space plays and pauses; B held shows the effect as it was.
  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName) || t.getAttribute('role') === 'slider')
    const down = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return
      if (e.code === 'Space') {
        e.preventDefault()
        workbenchStore.getState().set({ playing: !workbenchStore.getState().playing })
      } else if (e.code === 'KeyB' && !e.repeat) setHolding(true)
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'KeyB') setHolding(false)
    }
    const blur = () => setHolding(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [])

  const span = player.span
  const once = !!doc && !doc.loop
  const takesOpen = useTakes((s) => s.open)
  // A trail of the object's path (or a blade's) shows only while it moves.
  const moves = doc && !setup?.motion ? stageMotionKind(doc) : null
  const stillTrail = !!moves
  return (
    <div className="flex min-w-0 flex-1 flex-col bg-app">
      <StageToolbar auto={setup?.auto ?? '3d'} canCompare={!!beforeDoc} holding={holding} setHolding={setHolding} />
      <div ref={hostRef} className="relative min-h-0 flex-1 overflow-hidden" data-testid="workbench-stage">
        <canvas ref={canvasRef} className={cn('absolute inset-0 block', setup?.pixel && '[image-rendering:pixelated]')} aria-label={doc ? `${doc.name}, playing on the stage` : 'The stage'} role="img" />
        <div ref={flashRef} aria-hidden className="pointer-events-none absolute inset-0 opacity-0" data-testid="workbench-flash" />
        {stillTrail ? (
          <div ref={motionRef} data-motion="drop" className="absolute top-2 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-md border border-line bg-panel/90 py-1 pr-1 pl-2.5 text-xs text-fg-muted shadow-sm" data-testid="workbench-trail-hint">
            Its trail shows while it moves
            <Button size="sm" variant="secondary" icon={Move} onClick={() => workbenchStore.getState().set({ motion: moves ?? 'line' })}>
              {moves === 'swing' ? 'Swing it' : 'Move it'}
            </Button>
          </div>
        ) : null}
        {holding && beforeDoc ? (
          <span ref={motionRef} data-motion="fade" className="pointer-events-none absolute top-2 left-2 rounded-md border border-warning/40 bg-warning-soft px-2 py-0.5 text-xs text-warning" data-testid="workbench-before">
            Before your changes
          </span>
        ) : null}
        <span className="pointer-events-none absolute bottom-2 left-2 rounded-sm bg-black/40 px-1.5 py-0.5 text-2xs text-white/80 tabular" data-testid="workbench-alive">
          {player.alive} particle{player.alive === 1 ? '' : 's'}
          {setup?.pixel ? ` · ${setup.pixelsPerUnit} px a meter${player.zoom ? `, ${player.zoom}× on screen` : ''}` : ''}
        </span>
      </div>
      <div className="flex h-10 shrink-0 items-center gap-2 border-t border-line bg-panel px-2">
        <IconButton label={playing ? 'Pause' : 'Play'} icon={playing ? Pause : Play} shortcut="Space" onClick={() => workbenchStore.getState().set({ playing: !playing })} data-testid="workbench-play" />
        {once ? <IconButton label="Play again" icon={RotateCcw} onClick={() => player.restart()} data-testid="workbench-replay" /> : null}
        <Scrubber player={player} span={span} />
        <span className="w-[88px] shrink-0 text-right text-xs text-fg-muted tabular" aria-live="off">
          {player.time.toFixed(2)} / {span.toFixed(2)} s
        </span>
        <SegmentedControl<string>
          value={String(speed)}
          options={SPEEDS.map((v) => ({ value: String(v), label: SPEED_LABELS[v], tooltip: v === 1 ? 'Real speed' : `${v === 0.5 ? 'Two' : 'Four'} times slower` }))}
          aria-label="Speed"
          onValueChange={(v) => workbenchStore.getState().set({ speed: Number(v) as Speed })}
        />
      </div>
      <Collapse open={takesOpen}>
        <TakesStrip effect={effect} setup={setup} />
      </Collapse>
    </div>
  )
}

/** The scrub bar: dragging it pauses and shows that moment (the same every time). */
function Scrubber({ player, span }: { player: WorkbenchPlayer; span: number }) {
  const resume = useRef(false)
  return (
    <Slider
      value={Math.min(player.time, span)}
      min={0}
      max={span}
      step={STAGE_STEP}
      className="min-w-0 flex-1"
      aria-label="Time"
      onChangeStart={() => {
        resume.current = workbenchStore.getState().playing
        workbenchStore.getState().set({ playing: false })
      }}
      onChange={(v) => player.seek(v)}
      onChangeEnd={(v) => {
        player.seek(v)
        if (resume.current) workbenchStore.getState().set({ playing: true })
      }}
      onCommit={(v) => player.seek(v)}
    />
  )
}

function StageToolbar({ auto, canCompare, holding, setHolding }: { auto: StageViewChoice; canCompare: boolean; holding: boolean; setHolding: (on: boolean) => void }) {
  const view = useWorkbench((s) => s.view) ?? auto
  const background = useWorkbench((s) => s.background)
  const motion = useWorkbench((s) => s.motion)
  const motionSpeed = useWorkbench((s) => s.motionSpeed)
  const gameSizeOn = useWorkbench((s) => s.gameSize)
  const set = workbenchStore.getState().set
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line bg-panel px-2" role="toolbar" aria-label="How the stage shows the effect">
      <SegmentedControl<StageViewChoice>
        value={view}
        options={[
          { value: 'pixel', label: '2D pixel art', tooltip: 'Drawn as a 2D game draws it: pixel art at the scene’s pixels per meter' },
          { value: '3d', label: '3D', tooltip: 'Drawn as a 3D game draws it, with glow (bloom)' },
        ]}
        aria-label="2D or 3D"
        onValueChange={(v) => set({ view: v === auto ? null : v })}
      />
      <SegmentedControl<StageBackgroundChoice>
        value={background}
        options={[
          { value: 'dark', label: 'Dark', tooltip: 'A dark background: glows read best' },
          { value: 'light', label: 'Light', tooltip: 'A light background: smoke, dust and dark parts read best' },
          { value: 'scene', label: 'Scene', tooltip: 'The scene’s own background and look' },
        ]}
        aria-label="Background"
        onValueChange={(v) => set({ background: v })}
      />
      <DropdownMenu>
        <Tooltip content="Move the effect while it plays, to see its trails and what it leaves behind">
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant={motion === 'still' ? 'ghost' : 'secondary'} icon={Move} data-testid="workbench-move">
              {motion === 'still' ? 'Move it' : MOTION_LABELS[motion]}
            </Button>
          </DropdownMenuTrigger>
        </Tooltip>
        <DropdownMenuContent align="start" className="min-w-56">
          <DropdownMenuRadioGroup value={motion} onValueChange={(v) => set({ motion: v as MotionChoice })}>
            {(['still', 'line', 'circle', 'swing'] as const).map((m) => (
              <DropdownMenuRadioItem key={m} value={m}>
                {MOTION_LABELS[m]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Speed</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={String(motionSpeed)} onValueChange={(v) => set({ motionSpeed: Number(v), motion: motion === 'still' ? 'line' : motion })}>
            {MOTION_SPEEDS.map((o) => (
              <DropdownMenuRadioItem key={o.value} value={o.value}>
                {o.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Tooltip content={gameSizeOn ? 'Back to fitting the effect to the stage' : 'As big as it is on the player’s screen (a 1080p window, from the scene’s camera)'}>
        <Button size="sm" variant={gameSizeOn ? 'secondary' : 'ghost'} icon={Monitor} aria-pressed={gameSizeOn} onClick={() => set({ gameSize: !gameSizeOn })} data-testid="workbench-game-size">
          Game size
        </Button>
      </Tooltip>
      <TakesButton />
      <span className="flex-1" />
      {canCompare ? (
        <Tooltip content="Hold to see the effect as it was when you opened it" shortcut="B">
          <Button
            size="sm"
            variant={holding ? 'secondary' : 'ghost'}
            icon={Eye}
            data-testid="workbench-before-button"
            onPointerDown={(e) => {
              e.preventDefault()
              setHolding(true)
            }}
            onPointerUp={() => setHolding(false)}
            onPointerLeave={() => setHolding(false)}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') setHolding(true)
            }}
            onKeyUp={() => setHolding(false)}
          >
            Hold to see before
          </Button>
        </Tooltip>
      ) : null}
    </div>
  )
}
