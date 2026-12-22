import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { damp, middlePivot, ownMaterial, whenReady } from '../lib/world'

export default defineBehavior({
  name: 'DeskLamp',
  description: 'The sun, as far as the island knows. Goes out on the "lamp-out" event and comes back with "lamp-on".',
  params: {
    light: { type: 'entity', label: 'Its light' },
    nightAmbient: { type: 'number', default: 1.35, min: 0, max: 4, step: 0.05, label: 'Fill light when it is out' },
    window: { type: 'entity', label: 'Window light' },
    windowNight: { type: 'number', default: 1.9, min: 0, max: 6, step: 0.1, label: 'Window light when it is out' },
  },
  setup({ entity, params, game }) {
    let on = 1
    let target = 1
    let flicker = 0
    let burst = 0
    let base = -1
    let winBase = -1
    let ambient: THREE.AmbientLight | null = null
    let ambBase = 0
    let press = 0
    let inner: THREE.MeshStandardMaterial[] = []
    let bulb: THREE.MeshStandardMaterial[] = []
    let knob: THREE.MeshStandardMaterial[] = []
    let button: THREE.Group
    let innerGlow = 1
    let bulbGlow = 1
    const ready = whenReady(entity, (r) => {
      inner = ownMaterial(r, 'LampInner')
      bulb = ownMaterial(r, 'LampBulb')
      innerGlow = inner[0]?.emissiveIntensity ?? 1
      bulbGlow = bulb[0]?.emissiveIntensity ?? 1
      button = middlePivot(r, 'Button')
      button.traverse((o) => {
        const m = o as THREE.Mesh
        if (m.isMesh) {
          const c = (m.material as THREE.MeshStandardMaterial).clone()
          m.material = c
          knob.push(c)
        }
      })
    })
    game.events.on('lamp-out', () => {
      flicker = 1.7
      game.sound.play('sounds/lamp-out.sound.json')
    })
    game.events.on('lamp-on', () => {
      target = 1
      burst = 1
      press = 1
      game.sound.play('builtin:switch', { pitch: 0.6 })
      game.sound.play('builtin:power-up', { delay: 0.15 })
    })
    return {
      update(dt) {
        if (!ready()) return
        const l = params.light?.light
        const w = params.window?.light
        const t = game.time.elapsed
        if (l && base < 0) base = l.intensity
        if (w && winBase < 0) winBase = w.intensity
        if (!ambient)
          game.scene.traverse((o) => {
            if (!ambient && (o as THREE.AmbientLight).isAmbientLight) {
              ambient = o as THREE.AmbientLight
              ambBase = ambient.intensity
            }
          })
        let f = 1
        if (flicker > 0) {
          flicker -= dt
          f = Math.sin(t * 31) + Math.sin(t * 47) > 0.2 - (1.7 - flicker) * 0.5 ? 0.25 : 1
          if (flicker <= 0) {
            target = 0
            on = 0.3
          }
        }
        on = damp(on, target, target ? 9 : 14, dt)
        burst = Math.max(0, burst - dt * 0.7)
        press = Math.max(0, press - dt * 1.4)
        const k = on * f * (1 + burst * 0.9)
        if (l && base > 0) l.intensity = base * k
        if (w && winBase > 0) w.intensity = winBase + (params.windowNight - winBase) * (1 - on)
        if (ambient) ambient.intensity = ambBase + (params.nightAmbient - ambBase) * (1 - on)
        for (const m of inner) m.emissiveIntensity = innerGlow * k
        for (const m of bulb) m.emissiveIntensity = bulbGlow * k
        for (const m of knob)
          if (m.color.r > m.color.g * 3) {
            m.emissive.set('#ff3a2e')
            m.emissiveIntensity = (1 - on) * (0.9 + Math.sin(t * 4) * 0.7)
          }
        button.scale.y = 1 - Math.min(1, press * 2) * 0.35
      },
    }
  },
})
