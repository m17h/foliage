import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import { isGameRunning, setGameRunning } from './keep-running'

function fakeContents() {
  const events = new EventEmitter()
  const calls: boolean[] = []
  const contents = Object.assign(events, {
    isDestroyed: () => false,
    setBackgroundThrottling: (allowed: boolean) => { calls.push(allowed) },
  }) as unknown as WebContents
  return { contents, calls, emit: (name: string, ...args: unknown[]) => events.emit(name, ...args) }
}

describe('keep running while a game plays', () => {
  it('turns throttling off while running and back on when play ends', () => {
    const { contents, calls } = fakeContents()
    setGameRunning(contents, true)
    setGameRunning(contents, true)
    expect(calls).toEqual([false])
    expect(isGameRunning(contents)).toBe(true)
    setGameRunning(contents, false)
    expect(calls).toEqual([false, true])
    expect(isGameRunning(contents)).toBe(false)
  })

  it('restores throttling when the editor page reloads or its renderer dies mid-game', () => {
    const a = fakeContents()
    setGameRunning(a.contents, true)
    a.emit('did-start-navigation', {}, 'about:blank', true, true) // in-page: no change
    expect(a.calls).toEqual([false])
    a.emit('did-start-navigation', {}, 'file:///index.html', false, true)
    expect(a.calls).toEqual([false, true])

    const b = fakeContents()
    setGameRunning(b.contents, true)
    b.emit('render-process-gone', {}, { reason: 'crashed' })
    expect(b.calls).toEqual([false, true])
    expect(isGameRunning(b.contents)).toBe(false)
  })
})
