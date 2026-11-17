import * as THREE from 'three'
import RAPIER from '@dimforge/rapier3d-compat'
import { input } from './input'

// Gameplay numbers: keep them here, named, so they are easy to tune by hand.
const PLAYER_SPEED = 6
const JUMP_SPEED = 7
const PLAYER_COLOR = 0x4f8cff
const GROUND_COLOR = 0x6b8f4e
const GROUND_SIZE = 40

await RAPIER.init()
const world = new RAPIER.World({ x: 0, y: -20, z: 0 })

const canvas = document.querySelector<HTMLCanvasElement>('#game')!
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
renderer.shadowMap.enabled = true

const scene = new THREE.Scene()
scene.background = new THREE.Color(0x9fc6e8)
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500)

scene.add(new THREE.HemisphereLight(0xffffff, 0x445533, 1.2))
const sun = new THREE.DirectionalLight(0xffffff, 2)
sun.position.set(10, 20, 8)
sun.castShadow = true
scene.add(sun)

// Ground: a fixed physics box and its mesh.
const ground = new THREE.Mesh(new THREE.BoxGeometry(GROUND_SIZE, 1, GROUND_SIZE), new THREE.MeshStandardMaterial({ color: GROUND_COLOR }))
ground.position.set(0, -0.5, 0)
ground.receiveShadow = true
scene.add(ground)
world.createCollider(RAPIER.ColliderDesc.cuboid(GROUND_SIZE / 2, 0.5, GROUND_SIZE / 2).setTranslation(0, -0.5, 0))

// Player: a dynamic capsule that does not tip over.
const player = new THREE.Mesh(new THREE.CapsuleGeometry(0.4, 0.8), new THREE.MeshStandardMaterial({ color: PLAYER_COLOR }))
player.castShadow = true
scene.add(player)
const playerBody = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 2, 0).lockRotations())
world.createCollider(RAPIER.ColliderDesc.capsule(0.4, 0.4), playerBody)

// Automated play tests read the player's position here: keep it updated every frame.
const debug = { player: { x: 0, y: 0, z: 0 } }
;(window as unknown as { __game: typeof debug }).__game = debug

function resize(): void {
  renderer.setSize(innerWidth, innerHeight, false)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
addEventListener('resize', resize)
resize()

let last = performance.now()
renderer.setAnimationLoop((now) => {
  const dt = Math.min((now - last) / 1000, 1 / 30)
  last = now
  const { x, y } = input.axis()
  const v = playerBody.linvel()
  const grounded = Math.abs(v.y) < 0.05
  playerBody.setLinvel({ x: x * PLAYER_SPEED, y: input.jump() && grounded ? JUMP_SPEED : v.y, z: -y * PLAYER_SPEED }, true)
  world.timestep = dt
  world.step()

  const p = playerBody.translation()
  player.position.set(p.x, p.y, p.z)
  debug.player = { x: p.x, y: p.y, z: p.z }
  camera.position.set(p.x, p.y + 6, p.z + 10)
  camera.lookAt(p.x, p.y, p.z)

  renderer.render(scene, camera)
  input.endFrame()
})
