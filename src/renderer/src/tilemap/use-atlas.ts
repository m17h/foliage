/** The built-in atlas for a look and view in React: null while it is built (in a worker) or read back from an earlier session. */
import { useEffect, useState } from 'react'
import { builtinAtlas, builtinAtlasReady, type TileAtlas } from '@shared/tilemap/art/atlas'
import type { TilemapLook, TilemapView } from '@shared/tilemap/format'
import { requestBuiltinAtlas } from '@runtime/tilemap/atlas-cache'

export function useBuiltinAtlas(want: { look: TilemapLook; view: TilemapView } | null): TileAtlas | null {
  const [, arrived] = useState(0)
  const look = want?.look
  const view = want?.view
  const ready = !!look && !!view && builtinAtlasReady(look, view)
  useEffect(() => {
    if (!look || !view || ready) return
    let live = true
    void requestBuiltinAtlas(look, view).then(() => {
      if (live) arrived((n) => n + 1)
    })
    return () => {
      live = false
    }
  }, [look, view, ready])
  return ready ? builtinAtlas(look!, view!) : null
}
