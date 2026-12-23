// Cotton wool and cat fur: a mesh drawn as many thin shells, each keeping only the fibres that reach that far.
import * as THREE from 'three'

export interface FluffOptions {
  layers: number
  length: number
  density: number
  droop?: number
  cotton?: boolean
  wobble?: number
}
type FluffUniform = 'uLen' | 'uDensity' | 'uDroop' | 'uTime' | 'uWobble' | 'uDrag' | 'uTop' | 'uBelly' | 'uTint' | 'uFlash' | 'uGlow' | 'uWet'
export interface Fluff {
  mesh: THREE.InstancedMesh
  uniforms: Record<FluffUniform, THREE.IUniform>
  material: THREE.MeshStandardMaterial
}

export function fluff(source: THREE.Mesh, o: FluffOptions): Fluff {
  const geometry = source.geometry.clone()
  const layer = new Float32Array(o.layers)
  for (let i = 0; i < o.layers; i++) layer[i] = o.layers === 1 ? 0 : i / (o.layers - 1)
  geometry.setAttribute('aLayer', new THREE.InstancedBufferAttribute(layer, 1))
  const material = (source.material as THREE.MeshStandardMaterial).clone()
  const uniforms: Fluff['uniforms'] = {
    uLen: { value: o.length },
    uDensity: { value: o.density },
    uDroop: { value: o.droop ?? 0 },
    uTime: { value: 0 },
    uWobble: { value: o.wobble ?? 0 },
    uDrag: { value: new THREE.Vector3() },
    uTop: { value: new THREE.Color('#ffffff') },
    uBelly: { value: new THREE.Color('#ffffff') },
    uTint: { value: o.cotton ? 1 : 0 },
    uFlash: { value: 0 },
    uGlow: { value: new THREE.Color('#fff2b0') },
    uWet: { value: 0 },
  }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float aLayer; uniform float uLen, uDroop, uTime, uWobble; uniform vec3 uDrag; varying float vLay; varying vec3 vFur;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vLay = aLayer; vFur = position;
float wob = sin(position.x * 3.1 + uTime * 1.3) * sin(position.y * 3.7 - uTime * 1.1) * cos(position.z * 2.9 + uTime * 0.9);
float trim = ${o.cotton ? '1.0 - 0.8 * step(0.0, position.z) * (1.0 - smoothstep(0.3, 0.62, length((position.xy - vec2(0.0, 0.26)) * vec2(0.85, 1.0))))' : '1.0'}; // shaved short round the face
transformed += normal * (wob * uWobble + uLen * aLayer * trim);
transformed += (vec3(0.0, -uDroop, 0.0) + uDrag) * aLayer * aLayer * uLen;`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uDensity, uFlash, uTint, uTime, uWet; uniform vec3 uTop, uBelly, uGlow; varying float vLay; varying vec3 vFur;
float fHash(vec3 p) { p = fract(latticeCell(p) * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float fNoise(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(fHash(i), fHash(i + vec3(1,0,0)), f.x), mix(fHash(i + vec3(0,1,0)), fHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(fHash(i + vec3(0,0,1)), fHash(i + vec3(1,0,1)), f.x), mix(fHash(i + vec3(0,1,1)), fHash(i + vec3(1,1,1)), f.x), f.y), f.z); }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
${
  o.cotton
    ? `float wisps = fNoise(vFur * uDensity) * 0.55 + fNoise(vFur * uDensity * 2.3 + 7.0) * 0.45;
if (vLay > 0.001 && wisps < 0.22 + vLay * 0.52) discard;`
    : `float wisps = fNoise(vFur * uDensity);
if (vLay > 0.001 && wisps < 0.30 + vLay * 0.55) discard;`
}
float belly = smoothstep(-0.42, 0.62, vFur.y);
diffuseColor.rgb = mix(diffuseColor.rgb, mix(uBelly, uTop, belly), uTint);
diffuseColor.rgb *= mix(${o.cotton ? '0.80, 1.10' : '0.62, 1.14'}, vLay);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
${o.cotton ? 'totalEmissiveRadiance += diffuseColor.rgb * 0.3;' : ''}
totalEmissiveRadiance += uGlow * uFlash * (0.35 + 0.9 * fNoise(vFur * 2.6 + uTime * 5.0)) * (1.15 - vLay * 0.6);`,
      )
  }
  material.customProgramCacheKey = () => `fluff${o.cotton ? 'c' : 'f'}`
  const mesh = new THREE.InstancedMesh(geometry, material, o.layers)
  const id = new THREE.Matrix4()
  for (let i = 0; i < o.layers; i++) mesh.setMatrixAt(i, id)
  mesh.castShadow = false
  mesh.receiveShadow = source.receiveShadow
  mesh.frustumCulled = false
  mesh.name = source.name + 'Fluff'
  mesh.position.copy(source.position)
  mesh.quaternion.copy(source.quaternion)
  mesh.scale.copy(source.scale)
  source.parent?.add(mesh)
  source.visible = false
  return { mesh, uniforms, material }
}
