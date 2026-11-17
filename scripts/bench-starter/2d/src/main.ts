import { input } from './input'

// Gameplay numbers: keep them here, named, so they are easy to tune by hand.
const PLAYER_SPEED = 260 // pixels per second
const PLAYER_SIZE = 32
const PLAYER_COLOR = '#4f8cff'
const BACKGROUND_COLOR = '#24303f'

const canvas = document.querySelector<HTMLCanvasElement>('#game')!
const ctx = canvas.getContext('2d')!

const player = { x: 200, y: 200 }

// Automated play tests read the player's position here: keep it updated every frame.
const debug = { player: { x: player.x, y: player.y } }
;(window as unknown as { __game: typeof debug }).__game = debug

function resize(): void {
  const ratio = Math.min(devicePixelRatio, 2)
  canvas.width = Math.round(innerWidth * ratio)
  canvas.height = Math.round(innerHeight * ratio)
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
}
addEventListener('resize', resize)
resize()

let last = performance.now()
function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 1 / 30)
  last = now
  const { x, y } = input.axis()
  player.x += x * PLAYER_SPEED * dt
  player.y -= y * PLAYER_SPEED * dt
  debug.player = { x: player.x, y: player.y }

  ctx.fillStyle = BACKGROUND_COLOR
  ctx.fillRect(0, 0, innerWidth, innerHeight)
  ctx.fillStyle = PLAYER_COLOR
  ctx.fillRect(player.x - PLAYER_SIZE / 2, player.y - PLAYER_SIZE / 2, PLAYER_SIZE, PLAYER_SIZE)

  input.endFrame()
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
