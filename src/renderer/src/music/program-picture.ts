/**
 * The picture of a song or sound made by a program, for someone who cannot hear it. A song: sections,
 * loudness, the notes of its score, the level of every part, and its spectrum over time. A sound:
 * the spectrum and level of each of its takes (or steps of its live slider), on one time scale.
 */
import type { ProgramDrawing } from '@shared/program/report'
import type { EngineCapture } from '@shared/engine-rpc'
import { spectrogramRgba } from '@shared/sound/analysis'
import { COLORS } from './picture'

const WIDTH = 900
const LEFT = 118
const RIGHT = 8
const DARK = '#14161b'
const LANE = '#1b1f27'
const WORDS = '#9aa3b5'

const png = (canvas: HTMLCanvasElement): EngineCapture => ({ mimeType: 'image/png', base64: canvas.toDataURL('image/png').split(',')[1] ?? '', width: canvas.width, height: canvas.height })

function sheet(width: number, height: number): { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const g = canvas.getContext('2d')!
  g.fillStyle = DARK
  g.fillRect(0, 0, width, height)
  g.font = '11px system-ui, sans-serif'
  return { canvas, g }
}

type Heard = ProgramDrawing['sounds'][number]

function drawSpectrum(g: CanvasRenderingContext2D, sound: Heard, x: number, y: number, width: number, height: number): void {
  const picture = document.createElement('canvas')
  picture.width = sound.width
  picture.height = sound.height
  picture.getContext('2d')!.putImageData(new ImageData(spectrogramRgba(sound) as Uint8ClampedArray<ArrayBuffer>, sound.width, sound.height), 0, 0)
  g.drawImage(picture, x, y, width, height)
}

function drawPitches(g: CanvasRenderingContext2D, { minHz, maxHz }: Heard, x: number, y: number, height: number, width: number): void {
  for (const hz of [100, 1000, 10000]) {
    const at = y + height * (1 - Math.log(hz / minHz) / Math.log(maxHz / minHz))
    g.fillStyle = 'rgba(255,255,255,0.14)'
    g.fillRect(x, at, width, 1)
    g.fillStyle = WORDS
    g.textAlign = 'right'
    g.fillText(hz >= 1000 ? `${hz / 1000}k` : String(hz), x - 5, at + 4)
    g.textAlign = 'left'
  }
}

/** Seconds between marks, so there are about as many as fit. */
const marks = (seconds: number, most: number): number => [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 30, 60].find((s) => seconds / s <= most) ?? 60

function drawSong(d: ProgramDrawing): EngineCapture {
  const [whole] = d.sounds
  const noteLane = d.score.length ? Math.max(26, Math.min(52, Math.floor(260 / d.score.length))) : 0
  const partLane = d.parts.length ? Math.max(14, Math.min(30, Math.floor(360 / d.parts.length))) : 0
  const spectrum = 120
  const top = 76
  const height = top + d.score.length * (noteLane + 3) + d.parts.length * (partLane + 3) + spectrum + 30
  const { canvas, g } = sheet(WIDTH, height)
  const width = WIDTH - LEFT - RIGHT
  const x = (s: number): number => LEFT + (s / d.seconds) * width
  d.sections.forEach((s, i) => {
    g.fillStyle = i % 2 ? '#262b36' : '#303747'
    g.fillRect(x(s.start), 4, x(s.end) - x(s.start) - 1, 16)
    g.fillStyle = '#d5dae5'
    g.fillText(s.name, x(s.start) + 4, 16, Math.max(8, x(s.end) - x(s.start) - 8))
  })
  // Loudness, -45 to -5 LUFS.
  g.fillStyle = '#5a6a88'
  const bar = Math.max(1, width / d.curve.length)
  d.curve.forEach((l, i) => {
    const h = Math.max(1, Math.min(1, Math.max(0, ((Number.isFinite(l) ? l : -70) + 45) / 40)) * 44)
    g.fillRect(LEFT + (i / d.curve.length) * width, 24 + 44 - h, bar, h)
  })
  g.fillStyle = WORDS
  g.fillText('Loudness', 6, 50)
  let y = top
  d.score.forEach((line, t) => {
    g.fillStyle = LANE
    g.fillRect(LEFT, y, width, noteLane)
    g.fillStyle = COLORS[t % COLORS.length]!
    g.fillText(`${line.name} (notes)`, 6, y + noteLane / 2 + 4, LEFT - 12)
    const pitches = line.notes.map((n) => n.midi).filter((m) => m >= 0)
    const low = Math.min(...pitches, 127)
    const high = Math.max(...pitches, low + 12)
    for (const n of line.notes) {
      g.globalAlpha = 0.35 + 0.65 * Math.min(1, n.velocity)
      const row = n.midi < 0 ? 0.5 : (n.midi - low) / (high - low)
      const h = n.midi < 0 ? noteLane * 0.5 * Math.min(1, n.velocity) : 2.5
      g.fillRect(x(n.time), y + (noteLane - h - 4) * (1 - row) + 2, n.midi < 0 ? 2 : Math.max(2, (n.seconds / d.seconds) * width - 1), h)
    }
    g.globalAlpha = 1
    y += noteLane + 3
  })
  d.parts.forEach((part, t) => {
    g.fillStyle = LANE
    g.fillRect(LEFT, y, width, partLane)
    g.fillStyle = COLORS[(d.score.length + t) % COLORS.length]!
    g.fillText(part.name || 'Whole', 6, y + partLane / 2 + 4, LEFT - 12)
    const w = width / part.levels.length
    part.levels.forEach((l, i) => {
      const h = Math.min(1, Math.max(0, (l + 60) / 54)) * partLane
      g.fillRect(LEFT + i * w, y + partLane - h, Math.max(1, w), h)
    })
    y += partLane + 3
  })
  if (whole) {
    drawSpectrum(g, whole, LEFT, y, width, spectrum)
    drawPitches(g, whole, LEFT, y, spectrum, width)
    g.fillStyle = WORDS
    g.fillText('Spectrum', 6, y + 14)
    y += spectrum
  }
  const step = d.bar ? d.bar * ([1, 2, 4, 8, 16, 32].find((n) => (n * d.bar * width) / d.seconds > 34) ?? 64) : marks(d.seconds, 20)
  for (let at = 0; at < d.seconds - 1e-6; at += step) {
    g.fillStyle = 'rgba(255,255,255,0.12)'
    g.fillRect(x(at), 22, 1, y - 22)
    g.fillStyle = WORDS
    g.fillText(d.bar ? String(Math.round(at / d.bar) + 1) : `${Math.round(at * 10) / 10} s`, x(at) + 2, height - 8)
  }
  if (d.intro) {
    g.fillStyle = '#ffd166'
    g.fillRect(x(d.intro), 0, 2, y)
    g.fillText('goes round to here', x(d.intro) + 5, 72)
  }
  return png(canvas)
}

/** One sound under a title: what is heard over time. */
export function drawSounds(sounds: readonly Heard[]): EngineCapture {
  const columns = Math.min(sounds.length, sounds.length > 4 ? 4 : sounds.length > 1 ? 2 : 1)
  const seconds = Math.max(...sounds.map((s) => s.seconds))
  const [padLeft, spectrum, level] = [32, sounds.length > 4 ? 80 : 120, 34]
  const cell = { width: Math.floor(WIDTH / columns), height: 18 + spectrum + 4 + level + 20 }
  const { canvas, g } = sheet(WIDTH, Math.ceil(sounds.length / columns) * cell.height + 4)
  sounds.forEach((sound, i) => {
    const left = (i % columns) * cell.width + padLeft
    const top = Math.floor(i / columns) * cell.height + 4
    const most = cell.width - padLeft - 10
    const width = Math.max(4, (sound.seconds / seconds) * most)
    g.fillStyle = '#d5dae5'
    g.fillText(sound.label, left, top + 12, most)
    const y = top + 18
    g.fillStyle = LANE
    g.fillRect(left, y, most, spectrum + 4 + level)
    drawSpectrum(g, sound, left, y, width, spectrum)
    drawPitches(g, sound, left, y, spectrum, most)
    g.fillStyle = '#7fb0ff'
    const w = width / sound.levels.length
    sound.levels.forEach((l, k) => {
      const h = Math.min(1, Math.max(0, (l + 60) / 60)) * level
      g.fillRect(left + k * w, y + spectrum + 4 + level - h, Math.max(1, w), h)
    })
    g.fillStyle = WORDS
    const step = marks(seconds, most / 48)
    for (let at = 0; at <= seconds + 1e-9; at += step) {
      const x = left + (at / seconds) * most
      g.fillRect(x, y + spectrum + 4 + level, 1, 3)
      if (x < left + most - 24) g.fillText(`${Math.round(at * 100) / 100} s`, x + 2, y + spectrum + 4 + level + 13)
    }
  })
  return png(canvas)
}

export const drawProgram = (d: ProgramDrawing): EngineCapture => (d.curve.length ? drawSong(d) : drawSounds(d.sounds))
