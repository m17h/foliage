import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { damp, ownMaterial, whenReady } from '../lib/world'
import { glow } from '../lib/setdress'
import { story, wish } from '../lib/town'

export default defineBehavior({
  name: 'PencilLight',
  description: 'The lighthouse: when its keeper gets his coffee he wakes up and the beam goes round.',
  params: {
    keeper: { type: 'entity', label: 'Keeper' },
    turn: { type: 'number', default: 34, min: 0, max: 180, step: 1, unit: '°/s', label: 'Beam turns' },
    beamColor: { type: 'color', default: '#ffe6a6', label: 'Beam color' },
  },
  setup({ entity, params, game }) {
    let bulbs: THREE.MeshStandardMaterial[] = []
    let on = 0
    let woke = false
    const ready = whenReady(entity, (r) => {
      bulbs = [...ownMaterial(r, 'Bulb'), ...ownMaterial(r, 'Window')]
    })
    const g = new THREE.Group()
    const cone = new THREE.CylinderGeometry(0.22, 2.1, 13, 20, 1, true).rotateZ(Math.PI / 2).translate(6.7, 0, 0)
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { c: { value: new THREE.Color() }, a: { value: 0 } },
      vertexShader:
        'varying float x; varying vec3 n, e; void main() { x = position.x / 13.0; vec4 p = modelViewMatrix * vec4(position, 1.0); n = normalMatrix * normal; e = -p.xyz; gl_Position = projectionMatrix * p; }',
      fragmentShader:
        'uniform vec3 c; uniform float a; varying float x; varying vec3 n, e; void main() { float f = pow(abs(dot(normalize(n), normalize(e))), 1.6); gl_FragColor = vec4(c * a * f * pow(1.0 - clamp(x, 0.0, 1.0), 1.5), 1.0); }',
    })
    g.add(new THREE.Mesh(cone, mat))
    const back = new THREE.Mesh(cone, mat)
    back.rotation.y = Math.PI
    g.add(back)
    g.rotation.z = -0.05
    g.position.y = 4.45
    entity.object3D.add(g)
    return {
      update(dt) {
        if (!ready()) return
        const w = params.keeper ? wish(params.keeper) : null
        if (w?.done && !woke) {
          woke = true
          ;(params.keeper!.get('TinyPerson') as unknown as { wake(): void })?.wake()
        }
        on = damp(on, w?.done ? 1 : 0, 1.8, dt)
        glow(bulbs, params.beamColor, on * 2.2)
        g.visible = on > 0.02
        g.rotation.y += THREE.MathUtils.degToRad(params.turn) * dt
        mat.uniforms.c!.value.set(params.beamColor)
        mat.uniforms.a!.value = on * (story(game)?.dark ? 0.75 : 0.3)
      },
    }
  },
})
