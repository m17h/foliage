/**
 * Listening for the next key, mouse button, controller button or stick
 * movement. While a slot listens, every key goes to it (editor shortcuts
 * cannot fire), Escape cancels, and the click that binds a mouse button
 * does not reach whatever is under the pointer.
 */
import { useEffect, useRef } from 'react'
import { capturePad, captureKey, captureMouseButton, rebase, type CaptureResult, type PadCaptureOptions, type PadSnapshot } from './input-model'
import { onFrame } from './gamepad'
import type { Device } from './model'

export interface CaptureOptions extends PadCaptureOptions {
  /** Keyboard slots: also take mouse buttons (default true). */
  mouse?: boolean
  /** Controller only, without taking over the keyboard and mouse (pickers that stay usable while they listen). */
  passive?: boolean
}

function swallow(event: Event) {
  event.preventDefault()
  event.stopImmediatePropagation()
}

/** Drops the click (and context menu) that follows a mouse press used as a binding. */
function swallowFollowingClick() {
  const off = () => {
    window.removeEventListener('click', drop, true)
    window.removeEventListener('auxclick', drop, true)
    window.removeEventListener('contextmenu', drop, true)
  }
  const drop = (event: Event) => {
    swallow(event)
    if (event.type !== 'contextmenu') setTimeout(off, 0)
  }
  window.addEventListener('click', drop, true)
  window.addEventListener('auxclick', drop, true)
  window.addEventListener('contextmenu', drop, true)
  setTimeout(off, 1000)
}

/**
 * While `active`, calls `onResult` once with what the user pressed (or
 * `{ type: 'cancel' }`). `device` decides what counts: keys and mouse
 * buttons, or controller input (keys other than Escape are ignored then).
 */
export function useCapture(
  active: boolean,
  device: Device,
  onResult: (result: CaptureResult) => void,
  options: CaptureOptions = {},
): void {
  const onResultRef = useRef(onResult)
  onResultRef.current = onResult
  const { mouse = true, sticks = false, dpadAsWhole = false, passive = false } = options

  useEffect(() => {
    if (!active) return
    let done = false
    const finish = (result: CaptureResult) => {
      if (done) return
      done = true
      onResultRef.current(result)
    }
    // Ignore the click that started listening; take effect from the next press.
    let armed = false
    const arm = requestAnimationFrame(() => {
      armed = true
    })

    const onKey = (event: KeyboardEvent) => {
      swallow(event)
      const result = captureKey(event)
      if (!result) return
      if (result.type === 'cancel' || device === 'keyboard') finish(result)
    }
    const onMouse = (event: MouseEvent) => {
      if (!armed) return
      if (device === 'controller' || !mouse) {
        // Clicking elsewhere while waiting for a controller button cancels (and still works as a click).
        finish({ type: 'cancel' })
        return
      }
      swallow(event)
      swallowFollowingClick()
      const result = captureMouseButton(event.button)
      finish(result ?? { type: 'cancel' })
    }
    const onBlur = () => finish({ type: 'cancel' })

    let base: PadSnapshot[] | null = null
    const stopFrames =
      device === 'controller'
        ? onFrame((pads) => {
            if (!base) {
              base = pads
              return
            }
            for (const pad of pads) {
              const before = base.find((b) => b.index === pad.index) ?? { ...pad, buttons: pad.buttons.map(() => 0), axes: [0, 0, 0, 0] as PadSnapshot['axes'] }
              const result = capturePad(before, pad, { sticks, dpadAsWhole })
              if (result) {
                finish(result)
                return
              }
            }
            base = pads.map((pad) => {
              const before = base!.find((b) => b.index === pad.index)
              return before ? rebase(before, pad) : pad
            })
          })
        : () => {}

    if (passive) {
      return () => {
        cancelAnimationFrame(arm)
        stopFrames()
      }
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', swallow, true)
    window.addEventListener('mousedown', onMouse, true)
    window.addEventListener('blur', onBlur)
    return () => {
      cancelAnimationFrame(arm)
      stopFrames()
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', swallow, true)
      window.removeEventListener('mousedown', onMouse, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [active, device, mouse, sticks, dpadAsWhole, passive])
}
