/**
 * A sprite's color cycles in the inspector (under the sprite section's More):
 * the sheet's own (from Pixel Studio) and the sprite's, picked from the frame
 * it shows. See color-cycles/CyclesField.tsx.
 */
import { useMemo } from 'react'
import type { SpriteComponent } from '@shared/scene'
import type { FrameRect } from '@shared/sprite'
import type { ColorCycle } from '@shared/color-cycle'
import { CyclesField, type PickerArt } from '@/color-cycles/CyclesField'
import type { LoadedImage } from '../sprites/sprite-assets'
import { useBoundGesture } from './bound-fields'
import { labelFor, setField } from './section-kit'

export function SpriteCyclesField({ ids, sprite, sheetCycles, image, frame }: { ids: readonly string[]; sprite: SpriteComponent; sheetCycles: readonly ColorCycle[]; image: LoadedImage; frame: FrameRect | null }) {
  const gesture = useBoundGesture<ColorCycle[] | undefined>(ids, labelFor(ids, 'sprite'), setField('sprite', 'cycles'))
  const rect = frame ?? { x: 0, y: 0, width: image.width, height: image.height }
  const art = useMemo<PickerArt | null>(() => {
    try {
      const canvas = new OffscreenCanvas(Math.max(1, rect.width), Math.max(1, rect.height))
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(image.bitmap, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height)
      const data = ctx.getImageData(0, 0, rect.width, rect.height)
      return { width: data.width, height: data.height, data: data.data }
    } catch {
      return null
    }
  }, [image, rect.x, rect.y, rect.width, rect.height])
  const list = (next: ColorCycle[]) => (next.length ? next : undefined)
  return (
    <CyclesField
      hint="Colors of the art that move along a ramp over time: flowing water, churning lava, pulsing runes"
      fixed={sheetCycles}
      fixedNote="Comes with the art: change it in Pixel Studio (the ramp’s Cycle colors)"
      own={sprite.cycles ?? []}
      art={art}
      edit={{
        commit: (next) => gesture.commit(list(next)),
        begin: gesture.begin,
        live: (next) => gesture.live(list(next)),
        end: (next) => gesture.end(list(next)),
      }}
    />
  )
}
