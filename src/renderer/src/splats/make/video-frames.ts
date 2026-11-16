/**
 * Frames of a video for "Splat from photos", taken with Chromium's own video
 * decoder (a hidden <video> and a canvas: no ffmpeg, whose usual builds are
 * GPL/LGPL). The video is cut into `count` equal stretches; in each, three
 * moments are looked at and the sharpest (variance of the Laplacian on a small
 * grey copy) is kept, so motion blur is avoided and frames stay evenly spaced.
 */
import { projectFileUrl } from '@/lib/project-files'

/** Sharpness of a grey image: variance of its 4-neighbour Laplacian. */
export function sharpness(grey: Float32Array, w: number, h: number): number {
  let sum = 0, sq = 0, n = 0
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      const l = 4 * grey[i]! - grey[i - 1]! - grey[i + 1]! - grey[i - w]! - grey[i + w]!
      sum += l
      sq += l * l
      n++
    }
  }
  if (!n) return 0
  const mean = sum / n
  return sq / n - mean * mean
}

function seek(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => { video.removeEventListener('seeked', done); video.removeEventListener('error', fail); resolve() }
    const fail = () => { video.removeEventListener('seeked', done); video.removeEventListener('error', fail); reject(new Error('The video could not be read at that point.')) }
    video.addEventListener('seeked', done)
    video.addEventListener('error', fail)
    video.currentTime = t
  })
}

export async function videoFrames(file: string, count: number, maxSide = 1600, onProgress?: (f: number) => void): Promise<{ frames: string[]; width: number; height: number; seconds: number }> {
  const video = document.createElement('video')
  video.muted = true
  video.preload = 'auto'
  video.crossOrigin = 'anonymous'
  video.src = projectFileUrl(file, Date.now())
  await new Promise<void>((resolve, reject) => {
    video.addEventListener('loadeddata', () => resolve(), { once: true })
    video.addEventListener('error', () => reject(new Error(`"${file}" could not be opened as a video (mp4 with H.264, or webm, work best).`)), { once: true })
  })
  const seconds = video.duration
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('The video has no length.')
  const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight))
  const width = Math.round(video.videoWidth * scale), height = Math.round(video.videoHeight * scale)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const small = document.createElement('canvas')
  const sw = 160, sh = Math.max(1, Math.round((160 * height) / width))
  small.width = sw
  small.height = sh
  const sctx = small.getContext('2d', { willReadFrequently: true })!
  const grey = new Float32Array(sw * sh)
  const frames: string[] = []
  const n = Math.min(count, Math.max(8, Math.floor(seconds * 10)))
  for (let k = 0; k < n; k++) {
    const t0 = (k / n) * seconds, t1 = ((k + 1) / n) * seconds
    let best = -1, bestT = t0
    for (const f of [0.2, 0.5, 0.8]) {
      const t = Math.min(seconds - 0.01, t0 + (t1 - t0) * f)
      await seek(video, t)
      sctx.drawImage(video, 0, 0, sw, sh)
      const px = sctx.getImageData(0, 0, sw, sh).data
      for (let i = 0; i < sw * sh; i++) grey[i] = 0.299 * px[i * 4]! + 0.587 * px[i * 4 + 1]! + 0.114 * px[i * 4 + 2]!
      const s = sharpness(grey, sw, sh)
      if (s > best) { best = s; bestT = t }
    }
    await seek(video, bestT)
    ctx.drawImage(video, 0, 0, width, height)
    const url = canvas.toDataURL('image/jpeg', 0.92)
    frames.push(url.slice(url.indexOf(',') + 1))
    onProgress?.((k + 1) / n)
  }
  video.removeAttribute('src')
  video.load()
  return { frames, width, height, seconds }
}
