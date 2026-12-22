import * as THREE from 'three'
import { defineBehavior } from 'engine'
import { ground, overSea, SHORE } from '../lib/world'
import { storm } from '../lib/town'

export default defineBehavior({
  name: 'DishSea',
  description: 'The sea in the dish: shallows, foam round the island, lamp glints, and rings where it rains.',
  params: {
    deep: { type: 'color', default: '#1b6f80', label: 'Deep water' },
    shallow: { type: 'color', default: '#63c9b8', label: 'Shallows' },
    foam: { type: 'color', default: '#f4fff4', label: 'Foam' },
    waves: { type: 'number', default: 0.5, min: 0, max: 1.5, step: 0.05, label: 'Waves' },
  },
  setup({ entity, params, game }) {
    const rings = Array.from({ length: 12 }, () => new THREE.Vector3(0, 0, 9))
    const u = {
      uT: { value: 0 },
      uDepth: { value: null as THREE.Texture | null },
      uSize: { value: new THREE.Vector2(28, 23) },
      uDeep: { value: new THREE.Color() },
      uShallow: { value: new THREE.Color() },
      uFoam: { value: new THREE.Color() },
      uWaves: { value: 0.5 },
      uRings: { value: rings },
    }
    let next = 0
    let owed = 0
    let dressed = false
    const dress = () => {
      const m = entity.mesh!.material as THREE.MeshStandardMaterial
      m.transparent = true
      m.depthWrite = true
      m.roughness = 0.2
      m.metalness = 0
      m.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, u)
        s.vertexShader = s.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vSea;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSea = (modelMatrix * vec4(position, 1.0)).xyz;')
        s.fragmentShader = s.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
varying vec3 vSea; uniform float uT, uWaves; uniform sampler2D uDepth; uniform vec2 uSize; uniform vec3 uDeep, uShallow, uFoam; uniform vec3 uRings[12];
float sh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float sn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(sh(i), sh(i + vec2(1, 0)), f.x), mix(sh(i + vec2(0, 1)), sh(i + vec2(1, 1)), f.x), f.y); }
float swell(vec2 p) { return sn(p * 0.55 + uT * vec2(0.16, 0.10)) + 0.55 * sn(p * 1.35 - uT * vec2(0.22, 0.14)) + 0.25 * sn(p * 3.1 + uT * vec2(0.3, -0.35)); }`,
          )
          .replace(
            '#include <map_fragment>',
            `#include <map_fragment>
vec2 sp = vSea.xz; float ground = texture2D(uDepth, sp / uSize + 0.5).r * 2.4 - 1.6;
if (any(greaterThan(abs(sp / uSize), vec2(0.497)))) ground = -1.6;
float dep = clamp(-ground, 0.0, 1.6), sw = swell(sp);
float deepness = smoothstep(0.05, 1.25, dep + (sw - 0.9) * 0.12);
diffuseColor.rgb = mix(uShallow, uDeep, deepness) * (0.93 + 0.14 * smoothstep(0.7, 1.25, sw));
diffuseColor.a = mix(0.42, 1.0, smoothstep(0.0, 0.8, dep));
float edge = dep - 0.05 - 0.05 * sin(uT * 0.9 + sn(sp * 0.8) * 5.0);
float foamy = smoothstep(0.07, 0.0, edge) + smoothstep(0.035, 0.0, abs(edge - 0.17 - 0.05 * sin(uT * 0.7))) * step(0.42, sn(sp * 2.4 + uT * 0.2)) * 0.8;
float rim = smoothstep(16.05, 16.3, length(sp) + sn(sp * 1.5 + uT * 0.3) * 0.25); foamy += rim * 0.55;
float ringy = 0.0; for (int i = 0; i < 12; i++) { float a = uRings[i].z; if (a < 1.0) ringy += smoothstep(0.09, 0.0, abs(length(sp - uRings[i].xy) - a * 1.7)) * (1.0 - a); }
foamy = clamp(foamy + ringy * 0.6, 0.0, 1.0);
float glint = smoothstep(1.32, 1.5, sw) * 0.16; diffuseColor.rgb += glint;
diffuseColor.rgb = mix(diffuseColor.rgb, uFoam, foamy); diffuseColor.a = max(diffuseColor.a, foamy * 0.92);`,
          )
          .replace(
            '#include <normal_fragment_maps>',
            `#include <normal_fragment_maps>
{ float e = 0.12; vec2 g = vec2(swell(vSea.xz + vec2(e, 0.0)) - swell(vSea.xz - vec2(e, 0.0)), swell(vSea.xz + vec2(0.0, e)) - swell(vSea.xz - vec2(0.0, e))) / (2.0 * e);
normal = normalize((viewMatrix * vec4(normalize(vec3(-g.x * uWaves * 0.35, 1.0, -g.y * uWaves * 0.35)), 0.0)).xyz); }`,
          )
      }
      m.customProgramCacheKey = () => 'dish-sea'
      m.needsUpdate = true
      entity.object3D.renderOrder = 1
    }
    return {
      update(dt) {
        const g = ground(game)
        if (g && !dressed && entity.mesh) {
          u.uDepth.value = g.texture
          u.uSize.value.set(g.size[0], g.size[1])
          dress()
          dressed = true
        }
        u.uT.value += dt
        u.uWaves.value = params.waves
        u.uDeep.value.set(params.deep)
        u.uShallow.value.set(params.shallow)
        u.uFoam.value.set(params.foam)
        for (const r of rings) r.z += dt * 0.8
        const s = storm(game)
        if (s && overSea(game, s.x, s.z) && (s.raining || s.drinking)) {
          owed += dt * (s.raining ? 7 : 3)
          while (owed > 1) {
            owed--
            const a = Math.random() * 6.283
            const r = Math.sqrt(Math.random()) * s.rainRadius
            const ring = rings[(next = (next + 1) % 12)]!.set(s.x + Math.cos(a) * r, s.z + Math.sin(a) * r, 0)
            const out = Math.hypot(ring.x, ring.y) / SHORE
            if (out > 1) ring.set(ring.x / out, ring.y / out, 0)
          }
        }
      },
    }
  },
})
