import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Circle, Square } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { Button, Spinner } from '@/components/ui'
import type { KeyRecorder } from './record-keys'

/** Keyboard-only surface above Play. The game sees the same synthetic input
 * as a check. Never listen to keys elsewhere in the editor or in the OS. */
export function Recorder({ recorder, ready, trial }: { recorder: KeyRecorder & { remaining?: () => number }; ready: boolean; trial?: boolean }) {
  const surface = useRef<HTMLDivElement>(null)
  const [seconds, setSeconds] = useState(Math.ceil(recorder.budget / 1000))
  const [focused, setFocused] = useState(false)
  useLayoutEffect(() => {
    // The game iframe normally takes focus when it starts.
    if (ready) {
      surface.current?.focus()
      setFocused(document.activeElement === surface.current)
    }
  }, [ready])
  useEffect(() => {
    if (!ready) return
    const end = performance.now() + recorder.budget
    const timer = setInterval(() => setSeconds(Math.max(0, Math.ceil((recorder.remaining?.() ?? end - performance.now()) / 1000))), 200)
    window.addEventListener('blur', recorder.release)
    return () => {
      window.removeEventListener('blur', recorder.release)
      clearInterval(timer)
    }
  }, [ready, recorder])

  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!ready || e.target !== surface.current || document.activeElement !== surface.current) return
    const down = e.type === 'keydown'
    if (e.code === 'Tab' || e.code === 'Escape' || e.nativeEvent.isComposing) return
    if (down && (e.repeat || e.ctrlKey || e.metaKey || e.altKey)) return
    e.preventDefault()
    e.stopPropagation()
    recorder.key(e.code, down)
  }

  return <Dialog.Root open onOpenChange={(open) => { if (!open) recorder.cancel() }}>
    <Dialog.Portal>
      <Dialog.Content ref={surface} data-testid="check-recorder" data-trial={trial} data-ready={ready} tabIndex={0}
        className="fixed inset-0 z-50 flex items-start justify-center pt-10 outline-none"
        onOpenAutoFocus={(e) => { e.preventDefault(); surface.current?.focus() }}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onKeyDown={key} onKeyUp={key}
        onFocus={(e) => setFocused(e.target === surface.current)}
        onBlur={() => { recorder.release(); setFocused(false) }}>
        <div className="flex items-center gap-3 rounded-lg border border-line-strong bg-overlay px-3 py-2 shadow-dialog">
          <Dialog.Title className="flex items-center gap-2 text-sm font-medium text-fg">
            {trial ? null : ready ? <Circle size={10} aria-hidden className="fill-danger text-danger" /> : <Spinner />}
            {trial ? 'Playing from here' : ready ? 'Recording keys' : 'Starting game…'}
          </Dialog.Title>
          <Dialog.Description className="text-xs text-fg-muted">
            {ready && !focused ? 'Click the game to play' : trial ? 'Private play · Original kept' : 'Esc cancels'}
          </Dialog.Description>
          <span className="w-7 text-right text-xs text-fg-muted tabular">{seconds}s</span>
          {!trial && <Button size="sm" variant="ghost" onClick={recorder.cancel}>Cancel</Button>}
          <Button size="sm" variant="primary" icon={Square} disabled={!ready} onClick={recorder.finish}>{trial ? 'Return to recording' : 'Finish recording'}</Button>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
