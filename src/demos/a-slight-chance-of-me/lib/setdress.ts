// Small shared helpers for the things on the island.
import * as THREE from 'three'
import type { Game } from 'engine'

/** A warm light in the scene that a behavior owns. */
export function warmLight(game: Game, x: number, y: number, z: number, range = 9, color = '#ffc070') {
  const l = new THREE.PointLight(color, 0, range, 1.7)
  l.position.set(x, y, z)
  game.scene.add(l)
  return l
}
export const glow = (list: THREE.MeshStandardMaterial[], color: string, amount: number) => {
  for (const m of list) {
    m.emissive.set(color)
    m.emissiveIntensity = amount
  }
}
