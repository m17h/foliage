import * as THREE from 'three'
import { defineBehavior, ScreenShake } from 'engine'

export default defineBehavior({
  name: 'SeaCamera',
  description: 'Follows the submarine, looks ahead, stays inside the city, and lets the light go as it sinks.',
  params: {
    target: { type: 'entity', label: 'Follows' },
    lookAhead: { type: 'number', default: 2.4, min: 0, max: 8, unit: 'm', label: 'Look ahead', description: 'How far it looks where she is going.' },
    softness: { type: 'number', default: 2.4, min: 0.5, max: 12, label: 'Quickness', description: 'Higher follows tighter.' },
    left: { type: 'number', default: -58, min: -300, max: 300, unit: 'm', label: 'Left edge', group: 'Edges' },
    right: { type: 'number', default: 87, min: -300, max: 300, unit: 'm', label: 'Right edge', group: 'Edges' },
    bottom: { type: 'number', default: -50, min: -300, max: 0, unit: 'm', label: 'Bottom edge', group: 'Edges' },
    top: { type: 'number', default: 9.5, min: 0, max: 100, unit: 'm', label: 'Top edge', group: 'Edges' },
    light: { type: 'entity', label: 'Water light', description: 'The light that fades with depth.' },
    lightTop: { type: 'number', default: 1.05, min: 0, max: 3, label: 'Light at the surface', group: 'Light' },
    lightDeep: { type: 'number', default: 0.74, min: 0, max: 3, label: 'Light at the bottom', group: 'Light' },
    deep: { type: 'number', default: 40, min: 5, max: 200, unit: 'm', label: 'Bottom depth', group: 'Light' },
    colorTop: { type: 'color', default: '#eaf6e6', label: 'Color at the surface', group: 'Light' },
    colorDeep: { type: 'color', default: '#86bcc6', label: 'Color at the bottom', group: 'Light' },
    morning: { type: 'color', default: '#ffe2bc', label: 'Morning color', group: 'Light' },
  },
  setup({ entity, params, game }) {
    const ahead = new THREE.Vector2()
    const at = new THREE.Vector2()
    const shake = new ScreenShake()
    const a = new THREE.Color()
    const b = new THREE.Color()
    const c = new THREE.Color()
    let snap = true
    let last = -1
    return {
      start() {
        at.set(entity.position.x, entity.position.y)
        game.events.on('camera-shake', (e: any) => shake.add(e?.strength ?? 0.2, e?.seconds ?? 0.25))
        game.events.on('camera-snap', () => {
          snap = true
        })
      },
      lateUpdate(dt) {
        const t = params.target
        if (!t) return
        const v = t.body?.velocity
        const cam = entity.camera as THREE.OrthographicCamera
        const halfH = (cam.top - cam.bottom) / 2 / cam.zoom
        const halfW = (cam.right - cam.left) / 2 / cam.zoom
        if (v) {
          ahead.x += (THREE.MathUtils.clamp(v.x * 0.55, -params.lookAhead, params.lookAhead) - ahead.x) * (1 - Math.exp(-1.6 * dt))
          ahead.y += (THREE.MathUtils.clamp(v.y * 0.45, -params.lookAhead * 0.8, params.lookAhead * 0.8) - ahead.y) * (1 - Math.exp(-1.6 * dt))
        }
        // near the surface she sits low in the picture, so the boat and the sky show
        const near = THREE.MathUtils.smoothstep(t.position.y, -7, -0.8)
        const x = THREE.MathUtils.clamp(t.position.x + ahead.x, params.left + halfW, params.right - halfW)
        const y = THREE.MathUtils.clamp(t.position.y + ahead.y + near * 0.9, params.bottom + halfH, params.top - halfH)
        if (snap) {
          at.set(x, y)
          snap = false
        } else {
          const k = 1 - Math.exp(-params.softness * dt)
          at.x += (x - at.x) * k
          at.y += (y - at.y) * k
        }
        shake.step(dt)
        entity.position.x = at.x + shake.x * 1.2
        entity.position.y = at.y + shake.y * 1.2
        const d = THREE.MathUtils.clamp(-at.y / params.deep, 0, 1)
        const dawn = game.findByBehavior('Salvage')[0]?.get('Salvage')?.dawn() ?? 0
        const l = params.light?.light
        if (l) {
          a.set(params.colorTop).lerp(c.set(params.morning), dawn * 0.8)
          b.set(params.colorDeep)
          l.color.copy(a.lerp(b, d))
          l.intensity = THREE.MathUtils.lerp(params.lightTop * (1 + dawn * 0.18), params.lightDeep * (1 + dawn * 0.35), Math.pow(d, 0.8))
        }
        const step = Math.round((d - dawn * 0.3) * 40)
        if (step !== last) {
          last = step
          const k = 1 - Math.max(0, d - dawn * 0.25) * 0.1
          const tint = '#' + c.setRGB(k * 0.98, k, k, THREE.SRGBColorSpace).getHexString()
          for (const id of ['far', 'mid']) {
            const layer = game.layers.get(id)
            if (layer) layer.tint = tint
          }
        }
      },
    }
  },
})
