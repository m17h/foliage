/**
 * The sounds effects carry (system.ts `effectSpawned`): a spawned effect's
 * sound starts at the frame's end, and when a behavior plays the same sound
 * that frame (Pickup's coin with the coin-pickup effect, Health's hurt with
 * the hurt effect) it is heard once. No audio here: the voice is a spy.
 */
import { describe, expect, it, vi } from 'vitest'
import { Group, PerspectiveCamera } from 'three'
import type { Environment } from '@shared/scene'
import { SoundSystem, type SoundSystemHost } from './system'

function system(effectSound: Record<string, string> = {}) {
  const host: SoundSystemHost = {
    url: (p) => p,
    warn: () => undefined,
    camera: () => new PerspectiveCamera(),
    mode: () => '2d',
    environment: () => ({ sound: { automatic: true } }) as unknown as Environment,
    quality: () => 'high',
    player: () => null,
    terrain: () => null,
    raycast: () => null,
    effectCarriers: () => [],
    effectSound: (ref) => effectSound[ref] ?? null,
    on: () => () => undefined,
  }
  const sys = new SoundSystem(host)
  // Sound is on (no audio device in tests): what starts is recorded instead.
  Object.assign(sys, { engine: {} })
  const started: string[] = []
  const internal = sys as unknown as { playSound(name: string): unknown; startEffectSounds(): void }
  vi.spyOn(internal, 'playSound').mockImplementation((name: string) => {
    started.push(name)
    return null
  })
  return { sys, started, endFrame: () => internal.startEffectSounds() }
}

describe('sounds effects carry', () => {
  it("a built-in's sound plays when it is spawned; the same sound played by a behavior that frame is heard once", () => {
    const { sys, started, endFrame } = system()
    const at = new Group()
    // Pickup: its own coin, then the coin-pickup effect (which carries the coin too).
    sys.play('builtin:coin')
    sys.effectSpawned('builtin:coin-pickup', at, () => true)
    endFrame()
    expect(started).toEqual(['builtin:coin'])
    // Health: the hurt effect first, its own hurt sound after it.
    started.length = 0
    sys.effectSpawned('builtin:hurt', at, () => true)
    sys.play('hurt')
    endFrame()
    expect(started).toEqual(['hurt'])
    // An effect with a sound nobody else plays.
    started.length = 0
    sys.effectSpawned('builtin:explosion', at, () => true)
    endFrame()
    expect(started).toEqual(['builtin:explosion'])
  })

  it("a project effect plays its own sound field (a copy of a built-in keeps the built-in's)", () => {
    const { sys, started, endFrame } = system({ 'effects/my-hit.effect.json': 'builtin:hit' })
    sys.effectSpawned('effects/my-hit.effect.json', new Group(), () => true)
    sys.effectSpawned('effects/silent.effect.json', new Group(), () => true)
    endFrame()
    expect(started).toEqual(['builtin:hit'])
  })
})
