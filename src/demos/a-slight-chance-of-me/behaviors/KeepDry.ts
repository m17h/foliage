import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { clamp, whenReady } from '../lib/world'
import { folk, rainOn, story } from '../lib/town'

export default defineBehavior({
  name: 'KeepDry',
  description: 'Something somebody would rather you did not rain on: washing, a picnic. Wet it and a complaint goes in the post.',
  params: {
    owner: { type: 'entity', label: 'Belongs to' },
    radius: { type: 'number', default: 1.3, min: 0.2, max: 5, step: 0.1, unit: 'm', label: 'Size' },
    patience: { type: 'number', default: 1.3, min: 0.1, max: 6, step: 0.1, unit: 's', label: 'Rain it can take' },
    protests: { type: 'list', label: 'They protest', itemLabel: 'Line', item: { type: 'string', default: 'hey!' }, default: ['hey!'] },
    wetColor: { type: 'color', default: '#8b93b8', label: 'Wet color' },
  },
  setup({ entity, params, game }) {
    let wet = 0
    let told = 0
    let warned = 0
    const cloths: THREE.Object3D[] = []
    const white = new THREE.Color('#ffffff')
    const c = new THREE.Color()
    const at = new THREE.Vector3()
    const ready = whenReady(entity, (r) => {
      for (let i = 1; i < 5; i++) {
        const o = r.getObjectByName('Cloth' + i)
        if (o) {
          const p = new THREE.Group()
          p.position.set(0, 1.51, 0)
          o.parent!.add(p)
          p.add(o)
          o.position.y -= 1.51
          cloths.push(p)
        }
      }
    })
    return {
      update(dt) {
        if (!ready()) return
        entity.getWorldPosition(at)
        const r = rainOn(game, at.x, at.z, params.radius)
        const t = game.time.elapsed
        wet = clamp(wet + (r > 0.12 ? dt / params.patience : -dt * 0.05), 0, 1)
        told = Math.max(0, told - dt)
        warned = Math.max(0, warned - dt)
        if (r > 0.12 && wet > 0.2 && warned <= 0 && told <= 0) {
          warned = 12
          folk(params.owner)?.say(params.protests[0] ?? 'hey!', 1.6)
        }
        if (wet >= 1 && told <= 0 && story(game)?.playing) {
          told = 26
          const lines = params.protests
          folk(params.owner)?.say(lines[1 + Math.floor(Math.random() * Math.max(1, lines.length - 1))] ?? lines[0] ?? 'hey!', 2.6)
          game.events.emit('complaint', { who: entity.name, why: 'wet' })
        }
        cloths.forEach((p, i) => {
          p.rotation.x = Math.sin(t * 1.9 + i * 0.8) * 0.16 * (1 - wet * 0.85)
        })
        const hex = '#' + c.copy(white).lerp(new THREE.Color(params.wetColor), wet).getHexString()
        if (entity.model && entity.model.color !== hex) entity.model.color = hex
      },
    }
  },
})
