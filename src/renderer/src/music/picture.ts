/** The picture of a song for someone who cannot hear it: sections, loudness per bar and every track's notes. */
import type { SongReport } from '@shared/music/check'
import type { EngineCapture } from '@shared/engine-rpc'
import type { SongLanes } from './protocol'

const WIDTH = 900
const LEFT = 118
export const COLORS = ['#7fb0ff', '#ffb86b', '#8fdc9a', '#ff8fa3', '#c9a2ff', '#6fd6d6', '#ffe07a', '#e59bdc']

export function drawSong({ report, lanes }: { report: SongReport; lanes: SongLanes }): EngineCapture {
  const tracks = lanes.tracks.filter((t) => t.notes.length)
  const laneHeight = Math.max(30, Math.min(64, Math.floor(620 / Math.max(1, tracks.length))))
  const top = 74
  const height = top + tracks.length * (laneHeight + 4) + 22
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = height
  const g = canvas.getContext('2d')!
  const x = (seconds: number): number => LEFT + (seconds / report.seconds) * (WIDTH - LEFT - 8)
  g.fillStyle = '#14161b'
  g.fillRect(0, 0, WIDTH, height)
  g.font = '11px system-ui, sans-serif'
  const barSeconds = report.seconds / report.bars
  report.sections.forEach((s, i) => {
    const from = x(s.startBar * barSeconds)
    const to = x((s.startBar + s.bars) * barSeconds)
    g.fillStyle = i % 2 ? '#262b36' : '#303747'
    g.fillRect(from, 4, to - from - 1, 16)
    g.fillStyle = '#d5dae5'
    g.fillText(s.name || 'song', from + 4, 16, Math.max(8, to - from - 8))
  })
  // Loudness per bar, -45 to -5 LUFS.
  report.barLoudness.forEach((level, i) => {
    const h = Math.max(1, Math.min(1, Math.max(0, (level + 45) / 40)) * 44)
    g.fillStyle = '#5a6a88'
    g.fillRect(x(i * barSeconds), 24 + 44 - h, Math.max(1, x((i + 1) * barSeconds) - x(i * barSeconds) - 1), h)
  })
  g.fillStyle = '#9aa3b5'
  g.fillText('Loudness', 6, 50)
  tracks.forEach((track, t) => {
    const y = top + t * (laneHeight + 4)
    g.fillStyle = '#1b1f27'
    g.fillRect(LEFT, y, WIDTH - LEFT - 8, laneHeight)
    g.fillStyle = COLORS[t % COLORS.length]!
    g.fillText(track.name, 6, y + laneHeight / 2 + 4, LEFT - 12)
    const pitches = track.notes.map((n) => n.midi).filter((m) => m >= 0)
    const low = Math.min(...pitches, 127)
    const high = Math.max(...pitches, low + 12)
    for (const note of track.notes) {
      g.globalAlpha = 0.35 + 0.65 * Math.min(1, note.velocity)
      const row = note.midi < 0 ? 0.5 : (note.midi - low) / (high - low)
      const h = note.midi < 0 ? laneHeight * 0.5 * Math.min(1, note.velocity) : Math.max(2, laneHeight / 18)
      g.fillRect(x(note.time), y + (laneHeight - h - 4) * (1 - row) + 2, note.midi < 0 ? 2 : Math.max(2, x(note.seconds) - LEFT - 1), h)
    }
    g.globalAlpha = 1
  })
  const step = [1, 2, 4, 8, 16, 32].find((n) => (n * (WIDTH - LEFT)) / report.bars > 34) ?? 64
  for (let bar = 0; bar < report.bars; bar += step) {
    g.fillStyle = 'rgba(255,255,255,0.12)'
    g.fillRect(x(bar * barSeconds), 22, 1, height - 42)
    g.fillStyle = '#9aa3b5'
    g.fillText(String(bar + 1), x(bar * barSeconds) + 2, height - 6)
  }
  return { mimeType: 'image/png', base64: canvas.toDataURL('image/png').split(',')[1] ?? '', width: WIDTH, height }
}
