/**
 * Controls over the viewport while a character is tried ("Try it" in the
 * Model section): a stick to move it (or WASD / arrows), sprint, jump,
 * attack, dodge and hit buttons (Shift, Space, F, R, H), what it is doing,
 * and Done (Esc). Shown only while trying.
 */
import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { ArrowBigUpDash, Footprints, Sword, Undo2, Zap } from 'lucide-react'
import { Button, IconButton, motionRef } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useSceneStore } from '@/store/scene'
import { characterTryStore, type TryAction } from './character-try'

const STICK = 88
const KNOB = 32

const KEYS: Record<string, TryAction> = { Space: 'jump', KeyF: 'attack', KeyR: 'roll', KeyH: 'hit' }

export function CharacterTryOverlay() {
  const id = characterTryStore((s) => s.id)
  const status = characterTryStore((s) => s.status)
  const sprint = characterTryStore((s) => s.sprint)
  const name = useSceneStore((s) => (id ? (s.doc?.entities.find((e) => e.id === id)?.name ?? '') : ''))
  const [knob, setKnob] = useState({ x: 0, y: 0 })
  const dragging = useRef<number | null>(null)
  const base = useRef<HTMLDivElement>(null)

  // Keys: movement, sprint and the actions; Esc ends. They don't reach the editor's shortcuts meanwhile.
  useEffect(() => {
    if (!id) return
    const held = new Set<string>()
    const apply = () => {
      const x = (held.has('KeyD') || held.has('ArrowRight') ? 1 : 0) - (held.has('KeyA') || held.has('ArrowLeft') ? 1 : 0)
      const y = (held.has('KeyW') || held.has('ArrowUp') ? 1 : 0) - (held.has('KeyS') || held.has('ArrowDown') ? 1 : 0)
      if (dragging.current === null) {
        characterTryStore.getState().setStick(x, y)
        setKnob({ x, y })
      }
      characterTryStore.getState().setSprint(held.has('ShiftLeft') || held.has('ShiftRight'))
    }
    const typing = (e: KeyboardEvent) => e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))
    const down = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.code === 'Escape') {
        characterTryStore.getState().stop()
      } else if (KEYS[e.code]) {
        if (!e.repeat) characterTryStore.getState().press(KEYS[e.code]!)
      } else if (/^(Key[WASD]|Arrow(Up|Down|Left|Right)|Shift(Left|Right))$/.test(e.code)) {
        held.add(e.code)
        apply()
      } else return
      e.preventDefault()
      e.stopPropagation()
    }
    const up = (e: KeyboardEvent) => {
      if (!held.delete(e.code)) return
      apply()
      e.stopPropagation()
    }
    const blur = () => {
      held.clear()
      apply()
    }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', blur)
    }
  }, [id])

  // The selection moving to another object, or the object going away, ends trying.
  const exists = useSceneStore((s) => (id ? !!s.doc?.entities.some((e) => e.id === id) : true))
  useEffect(() => {
    if (id && !exists) characterTryStore.getState().stop()
  }, [id, exists])

  if (!id) return null

  const moveTo = (event: ReactPointerEvent) => {
    const rect = base.current!.getBoundingClientRect()
    const r = STICK / 2
    let x = (event.clientX - rect.left - r) / r
    let y = -(event.clientY - rect.top - r) / r
    const l = Math.hypot(x, y)
    if (l > 1) {
      x /= l
      y /= l
    }
    setKnob({ x, y })
    characterTryStore.getState().setStick(x, y)
  }
  const release = () => {
    dragging.current = null
    setKnob({ x: 0, y: 0 })
    characterTryStore.getState().setStick(0, 0)
  }
  const press = (action: TryAction) => () => characterTryStore.getState().press(action)

  return (
    <div ref={motionRef} data-motion="fade" className="pointer-events-none absolute inset-0 z-20" data-testid="character-try">
      <div className="pointer-events-auto absolute top-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line-strong bg-overlay/90 py-1 pr-1 pl-3.5 text-sm text-fg-muted shadow-popover backdrop-blur-sm">
        <span className="max-w-48 truncate font-medium text-fg">{name || 'Character'}</span>
        <span className="tabular">{status.state ? `${status.state}${status.action ? ` · ${status.action}` : ''}` : '…'}</span>
        {status.clips ? <span className="max-w-72 truncate text-xs text-fg-subtle">{status.clips}</span> : null}
        <Button size="sm" variant="secondary" onClick={() => characterTryStore.getState().stop()}>
          Done
        </Button>
      </div>
      <div
        ref={base}
        role="slider"
        aria-label="Move (or WASD, arrow keys)"
        aria-valuetext={`${Math.round(knob.x * 100)} right, ${Math.round(knob.y * 100)} forward`}
        tabIndex={-1}
        className="pointer-events-auto absolute bottom-4 left-4 touch-none rounded-full border border-line-strong bg-overlay/70 backdrop-blur-sm"
        style={{ width: STICK, height: STICK }}
        onPointerDown={(e) => {
          dragging.current = e.pointerId
          e.currentTarget.setPointerCapture(e.pointerId)
          moveTo(e)
        }}
        onPointerMove={(e) => dragging.current === e.pointerId && moveTo(e)}
        onPointerUp={release}
        onPointerCancel={release}
      >
        <div
          className={cn('absolute rounded-full bg-fg-muted/80 shadow-popover', dragging.current === null && 'transition-transform duration-100')}
          style={{ width: KNOB, height: KNOB, left: STICK / 2 - KNOB / 2, top: STICK / 2 - KNOB / 2, transform: `translate(${(knob.x * (STICK - KNOB)) / 2}px, ${(-knob.y * (STICK - KNOB)) / 2}px)` }}
        />
      </div>
      <div className="pointer-events-auto absolute right-4 bottom-4 flex items-center gap-1 rounded-full border border-line-strong bg-overlay/80 p-1 backdrop-blur-sm">
        <IconButton label="Sprint" shortcut="Shift" icon={Zap} pressed={sprint} onClick={() => characterTryStore.getState().setSprint(!sprint)} />
        <IconButton label="Jump" shortcut="Space" icon={ArrowBigUpDash} onClick={press('jump')} />
        <IconButton label="Attack" shortcut="F" icon={Sword} onClick={press('attack')} />
        <IconButton label="Dodge" shortcut="R" icon={Footprints} onClick={press('roll')} />
        <IconButton label="Get hit" shortcut="H" icon={Undo2} onClick={press('hit')} />
      </div>
    </div>
  )
}
