import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { damp, ownMaterial } from '../lib/world'
import { glow, warmLight } from '../lib/setdress'
import { story, wish } from '../lib/town'

export default defineBehavior({
  name: 'TownPower',
  description: 'When this battery gets its lightning, every window and fairy light on the island comes on.',
  params: {
    windowColor: { type: 'color', default: '#ffc765', label: 'Window glow' },
    bulbColor: { type: 'color', default: '#ffe0a0', label: 'Fairy light glow' },
    strength: { type: 'number', default: 30, min: 0, max: 120, step: 1, label: 'Light on the square' },
  },
  setup({ entity, params, game }) {
    const windows: THREE.MeshStandardMaterial[] = []
    const bulbs: THREE.MeshStandardMaterial[] = []
    const waiting = new Set(['die-house', 'bakery', 'tin-hall', 'lab', 'reel', 'fairy-lights'])
    const lights = [warmLight(game, 0.4, 2.7, 0.6, 9, '#ffb766'), warmLight(game, 1.8, 2.6, -2.9, 8, '#ffb766')]
    let on = 0
    return {
      update(dt) {
        for (const id of [...waiting]) {
          const e = game.getEntity(id)
          if (!e) {
            waiting.delete(id)
            continue
          }
          if (!e.model?.ready || !e.model.object) continue
          waiting.delete(id)
          windows.push(...ownMaterial(e.model.object, 'Window'))
          bulbs.push(...ownMaterial(e.model.object, 'Bulb'))
        }
        const w = wish(entity)
        const t = game.time.elapsed
        const dark = story(game)?.dark ? 1 : 0
        const was = on
        on = damp(on, w?.done ? 1 : 0, 2.2, dt)
        const f = on > was + 0.002 && on < 0.8 ? (Math.sin(t * 45) > 0 ? 1.4 : 0.2) : 1
        glow(windows, params.windowColor, on * f * (0.85 + dark * 0.5))
        glow(bulbs, params.bulbColor, on * f * (1.5 + dark + Math.sin(t * 2) * 0.12))
        for (const l of lights) l.intensity = on * f * params.strength * (0.4 + dark * 1.2)
      },
      destroy() {
        for (const l of lights) l.removeFromParent()
      },
    }
  },
})
