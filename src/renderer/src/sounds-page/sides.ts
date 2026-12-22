/** The versions of a sound made ready to be heard side by side: all rendered, all equally loud. */
import { useEffect, useRef, useState } from 'react'
import type { LoadedSound } from '@runtime/sound/assets'
import { anyAudioKey } from '@shared/program/any'
import type { AnyRender } from '@shared/program/rendered'
import { songVersion, songWithCode } from '@/music/song-code'
import { useSongs } from '@/music/service'
import { previewPlayer } from '@/sound/preview'
import type { SoundItem } from './list'
import { playSide, renderSound, usePlayer } from './player'
import { soundDocument, useSoundFiles } from './store'
import { BEFORE, NOW, sidesOf, useVersions, type VersionSide } from './versions'

export interface ReadySide {
  /** Changes with what is heard. */
  key: string
  sound: LoadedSound
  /** LUFS; null for a sound and what replaced it, which are matched when it is replaced. */
  loudness: number | null
  render: AnyRender | null
  /** Makes a replacement as loud as the original, whatever its volume slider says. */
  volume: number
}

/** What there is to compare for a sound: versions of it, or a sound and what replaced it. */
export function useCompareSides(item: SoundItem): VersionSide[] {
  const entry = useVersions((s) => s.entries[item.ref])
  const doc = useSoundFiles((s) => s.files[item.ref]?.doc ?? null)
  // Its code was read (again).
  useSongs((s) => s.songs[item.ref])
  if (item.swap) return [{ id: BEFORE, name: 'Original', about: item.name, version: null }, { id: NOW, name: 'Replacement', about: item.swapName ?? item.swap.to, version: null }]
  return item.source === 'song' || item.source === 'recipe' ? sidesOf(item.ref, entry, doc) : []
}

const keyOf = (item: SoundItem, side: VersionSide): string =>
  item.swap ? `${side.id} ${item.swap.to} ${item.swap.gain} ${item.swap.volume}` : anyAudioKey(item.ref, side.version ? songVersion(side.version.song, side.version.code) : songWithCode(soundDocument(item.ref)))

async function load(item: SoundItem, side: VersionSide): Promise<Omit<ReadySide, 'key'>> {
  if (item.swap) {
    const player = previewPlayer()
    const sound = await (side.id === BEFORE ? player?.originals : player?.assets)?.load(item.ref)
    if (!sound) throw new Error(side.id === BEFORE ? 'The original cannot be played.' : 'The replacement cannot be played.')
    return { sound, loudness: null, render: null, volume: side.id === BEFORE ? 1 : 1 / Math.max(0.05, item.swap.volume) }
  }
  const { sound, loudness, render } = await renderSound(item.ref, side.version)
  return { sound, loudness, render, volume: 1 }
}

/** Every side, ready (null: not yet), while `open`. A side that changes is made again; the rest stays. */
export function useReadySides(item: SoundItem, sides: readonly VersionSide[], open: boolean): { ready: Record<string, ReadySide> | null; error: string | null } {
  const [made, setMade] = useState<Record<string, ReadySide>>({})
  const [error, setError] = useState<string | null>(null)
  const dragging = useSoundFiles((s) => s.gesture === item.ref)
  const keys = open && !dragging ? sides.map((s) => keyOf(item, s)) : null
  const wanted = keys?.join('|')
  const latest = useRef({ item, sides, keys, made })
  latest.current = { item, sides, keys, made }
  useEffect(() => {
    if (wanted === undefined) return
    let stale = false
    void (async () => {
      const now = latest.current
      setError(null)
      try {
        for (const [i, side] of now.sides.entries()) {
          const key = now.keys![i]!
          if (latest.current.made[side.id]?.key === key) continue
          const next = { key, ...(await load(now.item, side)) }
          if (stale) return
          setMade((all) => ({ ...all, [side.id]: next }))
        }
      } catch (e) {
        if (!stale) setError(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => {
      stale = true
    }
  }, [wanted])
  useEffect(() => {
    // The samples of a few songs are large: they go when nothing is compared.
    if (!open) setMade({})
  }, [open])
  const ready = open && sides.every((s) => made[s.id]) ? made : null
  return { ready, error }
}

/** Plays a side as loud as the quietest of them, from the place the sound is at. */
export function hearSide(item: SoundItem, sides: readonly VersionSide[], ready: Record<string, ReadySide>, id: string, shape: boolean): void {
  const side = ready[id]!
  const levels = sides.map((s) => ready[s.id]?.loudness ?? null).filter((l): l is number => l !== null && Number.isFinite(l))
  const quieter = side.loudness !== null && Number.isFinite(side.loudness) && levels.length ? 10 ** ((Math.min(...levels) - side.loudness) / 20) : 1
  // A sound's own volume is for the game: here all of them have the one it has now.
  const now = ready[NOW]?.sound.doc ?? side.sound.doc
  const sound = item.swap ? side.sound : { ...side.sound, doc: { ...side.sound.doc, volume: now.volume } }
  const drawn = shape ? side.render : null
  playSide(item.ref, id, sound, side.volume * quieter, drawn)
}

/** The side playing now, if this sound's versions are being compared. */
export const useHeardSide = (ref: string): string | null => usePlayer((s) => (s.ref === ref ? s.side : null))
